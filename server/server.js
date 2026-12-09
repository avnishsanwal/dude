// Dude server: serves the app, lets companies sign up, signs people in, saves each company's workspace,
// and runs the MCP server for AI assistants. Data lives in DATA_DIR (a Docker volume).
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core');
const P = require('./pages');
const mail = require('./mail');
const MCP = require('./mcp');
const CRM = require('./crm');

const PORT = +process.env.PORT || 8080;
const APP_DIR = process.env.APP_DIR || path.join(__dirname, '..', 'app');
const MAX_BODY = 8 * 1024 * 1024; // profile photos are stored inline
const G_ID = process.env.GOOGLE_CLIENT_ID || '', G_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const ALLOW_SIGNUP = process.env.ALLOW_SIGNUP !== '0';
const PLATFORM_ADMINS = (process.env.PLATFORM_ADMINS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const absUrl = (req, p) => (PUBLIC_URL || `http://${req.headers.host}`) + p;
const googleReady = () => !!(G_ID && G_SECRET && PUBLIC_URL);
const { item, put, users, userByEmail, clean, validEmail, rnd, sha, hashPw, checkPw, makeUser, save } = C;
const teamNames = () => [...new Set([...C.keysOf('depts/').map(k => k.slice(6)), ...users().map(u => u.team)])].filter(Boolean);

// ---------- sessions ----------
function cookieOf(req, name) {
  const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
const secureReq = req => req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
function startSession(req, res, uid) {
  const t = C.newSession(uid);
  res.setHeader('Set-Cookie', `dude_sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${C.SESSION_DAYS * 86400}${secureReq(req) ? '; Secure' : ''}`);
}
const sessionUser = req => C.sessionFrom(cookieOf(req, 'dude_sid'));
// which workspace an email belongs to; switches the request into it
function enterByEmail(email) { const w = C.DIR.emails[String(email || '').trim().toLowerCase()]; return w && C.enter(w) ? w : null; }

// ---------- simple rate limit ----------
const hits = new Map();
function limited(req, key, max = 10, win = 15 * 6e4) {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  const k = key + '|' + ip, n = Date.now();
  const arr = (hits.get(k) || []).filter(x => x > n - win);
  arr.push(n); hits.set(k, arr);
  return arr.length > max;
}
setInterval(() => { const n = Date.now(); for (const [k, a] of hits) if (!a.some(x => x > n - 36e5)) hits.delete(k); }, 36e5).unref();

// ---------- http helpers ----------
function send(res, code, obj, headers = {}) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers));
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((ok, bad) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { bad(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { bad(e); } });
    req.on('error', bad);
  });
}

// ---------- file attachments ----------
const FILE_MAX = 25 * 1024 * 1024, WS_FILE_QUOTA = 2 * 1024 * 1024 * 1024;
const filesDir = () => path.join(C.DATA_DIR, 'files', C.wsId());
const dirSize = d => { try { return fs.readdirSync(d).reduce((n, f) => n + fs.statSync(path.join(d, f)).size, 0); } catch (e) { return 0; } };
function uploadFile(req, res, url) {
  const u = sessionUser(req);
  if (!u) return send(res, 401, { error: 'Sign in first.' });
  const len = +req.headers['content-length'] || 0;
  if (!len) return send(res, 400, { error: 'The file is empty.' });
  if (len > FILE_MAX) return send(res, 413, { error: 'Files can be up to 25 MB.' });
  const dir = filesDir();
  fs.mkdirSync(dir, { recursive: true });
  if (dirSize(dir) + len > WS_FILE_QUOTA) return send(res, 413, { error: 'This workspace has used its 2 GB of file storage. Remove old files first.' });
  const id = rnd(18), tmp = path.join(dir, id + '.part');
  const name = clean(url.searchParams.get('name'), 120).replace(/[\\/]/g, '_') || 'file';
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(req.headers['content-type'] || '') ? req.headers['content-type'] : 'application/octet-stream';
  let size = 0, failed = false;
  const out = fs.createWriteStream(tmp);
  req.on('data', c => { size += c.length; if (size > FILE_MAX && !failed) { failed = true; out.destroy(); fs.rm(tmp, { force: true }, () => {}); send(res, 413, { error: 'Files can be up to 25 MB.' }); req.destroy(); } });
  req.pipe(out);
  out.on('finish', () => {
    if (failed) return;
    fs.renameSync(tmp, path.join(dir, id));
    fs.writeFileSync(path.join(dir, id + '.meta'), JSON.stringify({ name, type, size, by: u.id, at: Date.now() }));
    send(res, 200, { id, name, size, type });
  });
  out.on('error', () => { if (!failed) { failed = true; send(res, 500, { error: 'Couldn’t save the file. Try again.' }); } });
}
function downloadFile(req, res, id, url) {
  const u = sessionUser(req);
  if (!u) return send(res, 401, { error: 'Sign in first.' });
  const f = path.join(filesDir(), id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(f + '.meta', 'utf8')); } catch (e) { return send(res, 404, { error: 'File not found.' }); }
  const inline = /^image\/(png|jpe?g|gif|webp)$|^application\/pdf$/.test(meta.type) && url.searchParams.get('dl') !== '1';
  res.writeHead(200, {
    'Content-Type': meta.type, 'Content-Length': meta.size, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
  });
  fs.createReadStream(f).pipe(res);
}

// ---------- who may see what ----------
function visibleItem(me, k, v) {
  if (k.startsWith('tasks/')) return !!v && C.canSeeTask(me, v);
  if (/^(proj|pm|seq)\//.test(k)) return C.canSeeProj(me, k.slice(k.indexOf('/') + 1));
  if (k.startsWith('att/')) return C.canSeeUser(me, k.split('|')[1]);
  if (k.startsWith('notifs/')) return !!v && v.to === me.id;
  if (k.startsWith('invites/') || k.startsWith('joinreq/')) return me.role !== 'Member';
  return true;
}

// ---------- who may change what ----------
const OWNER_ONLY = ['ws/', 'cfg/', 'depts/'];
function mayWrite(u, k, v, del) {
  const r = u.role;
  if (k.startsWith('users/')) {
    const cur = item(k);
    if (!cur || del) return false; // people are added by the server (sign-up, invites) and never deleted, only deactivated
    if (r === 'Owner') {
      if (cur.id === u.id && v.role !== 'Owner' && !users().some(x => x.id !== u.id && x.role === 'Owner' && x.status === 'Active')) return 'keep-owner';
      return true;
    }
    if (cur.id !== u.id) return r === 'Lead' && cur.role === 'Member' ? 'lead-edit' : false;
    return 'self';
  }
  if (k.startsWith('invites/') || k.startsWith('joinreq/')) return del && r !== 'Member';
  if (OWNER_ONLY.some(p => k.startsWith(p))) return r === 'Owner' || (r === 'Lead' && (k === 'ws/wa' || k === 'cfg/rules' || k === 'cfg/dotm' || k === 'cfg/past' || k === 'depts/' + u.team));
  if (k.startsWith('att/')) return k.endsWith('|' + u.id) || r !== 'Member';
  if (k.startsWith('proj/') || k.startsWith('pm/')) return r !== 'Member';
  return true; // tasks, notifications, teams, planner, action items, counters
}
function applyChange(u, c) {
  const k = String(c.k || '');
  if (!/^[a-z]+\/[\w.|:@-]{1,120}$/.test(k)) return false;
  const ok = mayWrite(u, k, c.v, !!c.del);
  if (!ok) return false;
  let v = c.v;
  const before = item(k);
  if (ok === 'self' || ok === 'lead-edit' || ok === 'keep-owner') {
    v = Object.assign({}, v);
    for (const f of ['id', 'role', 'status', 'email']) v[f] = before[f]; // own profile yes; access, status and sign-in email no
    if (ok === 'self') v.team = before.team;
    if (ok === 'keep-owner') v.role = 'Owner';
  }
  if (k.startsWith('users/')) {
    if (v.status !== 'Active') C.endSessionsOf(v.id);
    if (before && before.email !== v.email) {
      const e = String(v.email || '').toLowerCase();
      if (!validEmail(e) || (C.DIR.emails[e] && C.DIR.emails[e] !== C.wsId())) v.email = before.email; // taken by another workspace
      else if (userByEmail(e) && userByEmail(e).id !== v.id) v.email = before.email;
      else { delete C.DIR.emails[before.email]; C.DIR.emails[e] = C.wsId(); v.email = e; C.saveDir(); }
    }
  }
  if (k.startsWith('invites/') && c.del) C.dropTokens(t => t.invite === k.slice(8));
  put(k, v, !!c.del);
  if (!before && !c.del && k.startsWith('notifs/') && v && v.email && v.to !== u.id) {
    const to = item('users/' + v.to);
    if (to && to.status === 'Active') mail.send({ to: to.email, subject: v.title, title: v.title, html: `<p>${P.esc(v.body || '')}</p>`, text: v.body || '',
      button: ['Open in Dude', (PUBLIC_URL || '') + '/#board'], fromName: u.name, replyTo: u.email });
  }
  // a task linked to a CRM lead was finished in the app: note it on the lead
  if (k.startsWith('tasks/') && v && v.crm && v.s === 'done' && before && before.s !== 'done' && CRM.conn() && !CRM.status().readOnly) {
    const who = (item('users/' + v.a) || {}).name || 'someone';
    CRM.call('add_note', { lead: v.crm.id, text: `Dude task ${v.id} “${v.title}” was completed by ${who}.` }).catch(e => console.error('CRM note failed:', e.message));
  }
  return true;
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname, m = req.method;

  if (p === '/api/state' && m === 'GET') {
    const u = sessionUser(req);
    const out = { me: u ? u.id : null, ws: u ? C.wsName() : '', signup: ALLOW_SIGNUP, google: googleReady(), mail: mail.ready(), mailFrom: mail.FROM_EMAIL, setup: true };
    if (u) { out.wsId = C.wsId(); out.mcpUrl = absUrl(req, '/mcp'); out.platform = PLATFORM_ADMINS.includes(u.email); out.crm = !!CRM.conn(); }
    // the "ask to join" page for one workspace: /#ask/<id>
    const ask = url.searchParams.get('ws');
    if (!u && ask && C.enter(ask)) { const jo = item('ws/join') || {}; Object.assign(out, { ws: C.wsName(), join: !!jo.on, teams: teamNames() }); }
    if (u) out.join = !!(item('ws/join') || {}).on;
    return send(res, 200, out);
  }
  if (m !== 'GET') {
    const o = req.headers.origin; // CSRF guard: browsers send Origin on cross-site POSTs; it must match this host
    if (o && new URL(o).host !== req.headers.host) return send(res, 403, { error: 'Bad origin' });
  }
  // task attachments: stored on the server per workspace, readable by signed-in people of that workspace
  if (p === '/api/files' && m === 'POST') return uploadFile(req, res, url);
  const fm = p.match(/^\/api\/files\/([A-Za-z0-9_-]{16,40})$/);
  if (fm && m === 'GET') return downloadFile(req, res, fm[1], url);
  let b = {};
  if (m === 'POST') { try { b = await readBody(req); } catch (e) { return send(res, 400, { error: 'Bad request' }); } }

  if (p === '/api/signup' && m === 'POST') {
    if (!ALLOW_SIGNUP) return send(res, 403, { error: 'New sign-ups are closed. Ask for an invite.' });
    if (limited(req, 'signup', 5, 36e5)) return send(res, 429, { error: 'Too many sign-ups from your network. Try again in an hour.' });
    const email = clean(b.email, 120).toLowerCase(), pw = String(b.password || '');
    if (!validEmail(email)) return send(res, 400, { error: 'Enter a valid work email.' });
    if (pw.length < 8) return send(res, 400, { error: 'Use a password of at least 8 characters.' });
    if (C.DIR.emails[email]) return send(res, 409, { error: 'That email already has a Dude account. Sign in instead.' });
    const u = C.createCompany({ email, password: pw, onboard: true });
    startSession(req, res, u.id);
    console.log(`New workspace: ${C.wsName()} (${C.wsId()})`);
    return send(res, 200, { me: u.id });
  }
  // "Tell us about you": the step right after sign-up
  if (p === '/api/onboard' && m === 'POST') {
    const u = sessionUser(req);
    if (!u) return send(res, 401, { error: 'Sign in first.' });
    const company = clean(b.company, 40), name = clean(b.name, 60), phone = clean(b.phone, 20).replace(/[^\d+ ]/g, '');
    if (!company || !name) return send(res, 400, { error: 'Fill in your company and your name.' });
    if (phone.replace(/\D/g, '').length < 8) return send(res, 400, { error: 'Enter a valid phone number with country code.' });
    const nu = Object.assign({}, u, { name, title: clean(b.title, 60) || u.title, mobile: phone });
    delete nu.ob;
    put('users/' + u.id, nu);
    if (u.role === 'Owner') {
      put('ws/name', company);
      const size = clean(b.size, 12);
      if (size) put('ws/size', size);
      const w = C.DIR.workspaces[C.wsId()];
      if (w) Object.assign(w, { name: company, phone, size, ownerName: name });
      C.saveDir();
      mail.send({ to: u.email, subject: `Welcome to Dude, ${name.split(' ')[0]}`, title: `${company} is ready`, html: `<p>Hi ${P.esc(name.split(' ')[0])},</p><p>Your workspace <b>${P.esc(company)}</b> is set up. Next, invite your team from Members & teams, create a project and start tracking tasks and attendance.</p>`, button: ['Open Dude', absUrl(req, '/')] });
    }
    save(true);
    return send(res, 200, { ok: true });
  }
  if (p === '/api/login' && m === 'POST') {
    if (limited(req, 'login')) return send(res, 429, { error: 'Too many attempts. Wait 15 minutes and try again.' });
    const found = enterByEmail(b.email);
    const u = found ? userByEmail(b.email) : null;
    const ok = checkPw(String(b.password || ''), u && C.D().creds[u.id]);
    if (!u || !ok) return send(res, 401, { error: u && !C.D().creds[u.id] && u.google ? 'This account signs in with Google. Use Continue with Google.' : 'Wrong email or password.' });
    if (u.status !== 'Active') return send(res, 403, { error: 'This account is deactivated. Ask your workspace owner.' });
    startSession(req, res, u.id);
    return send(res, 200, { me: u.id });
  }
  if (p === '/api/logout' && m === 'POST') {
    const t = cookieOf(req, 'dude_sid'); if (t) { delete C.DIR.sessions[sha(t)]; C.saveDir(); }
    return send(res, 200, {}, { 'Set-Cookie': 'dude_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' });
  }
  if (p === '/api/join' && m === 'POST') {
    if (limited(req, 'join', 5, 36e5)) return send(res, 429, { error: 'Too many requests. Try again later.' });
    if (!C.enter(clean(b.ws, 20))) return send(res, 404, { error: 'That workspace link isn’t valid.' });
    const jo = item('ws/join') || {};
    if (!jo.on) return send(res, 403, { error: 'Join requests are turned off for this workspace.' });
    const name = clean(b.name, 60), email = clean(b.email, 120).toLowerCase();
    if (!name || !validEmail(email)) return send(res, 400, { error: 'Enter your name and work email.' });
    const dm = String(jo.domains || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
    if (dm.length && !dm.includes(email.split('@')[1])) return send(res, 400, { error: `Use an email ending in ${dm.map(d => '@' + d).join(' or ')}.` });
    if (C.DIR.emails[email]) return send(res, 409, { error: 'That email already has a Dude account. Sign in instead.' });
    const id = 'j' + rnd(6);
    put('joinreq/' + id, { id, name, email, team: clean(b.team, 30) || 'General', note: clean(b.note, 200), when: new Date().toISOString() });
    save();
    users().filter(u => u.status === 'Active' && u.role === 'Owner').forEach(o => mail.send({ to: o.email, subject: `${name} asked to join ${C.wsName()}`, title: 'New join request',
      html: `<p><b>${P.esc(name)}</b> (${P.esc(email)}) asked to join ${P.esc(clean(b.team, 30) || 'General')}.${b.note ? `<br>“${P.esc(clean(b.note, 200))}”` : ''}</p><p>Approve or decline it in Members & teams.</p>`, button: ['Open Members & teams', absUrl(req, '/#members')] }));
    return send(res, 200, {});
  }
  if (p === '/api/forgot' && m === 'POST') {
    if (limited(req, 'forgot', 5, 36e5)) return send(res, 429, { error: 'Too many requests. Try again in an hour.' });
    if (!mail.ready()) return send(res, 400, { error: 'Email isn’t set up yet. Ask your workspace owner for a reset link.' });
    if (enterByEmail(b.email)) {
      const u = userByEmail(b.email);
      if (u && u.status === 'Active') {
        C.dropTokens(t => t.kind === 'reset' && t.uid === u.id);
        const t = C.makeToken('reset', { uid: u.id }, 1); save();
        mail.send({ to: u.email, subject: 'Reset your Dude password', title: 'Reset your password', html: `<p>Hi ${P.esc(u.name.split(' ')[0])},</p><p>Someone asked to reset the password for your ${P.esc(C.wsName())} account on Dude. If it was you, open the link below. It works for 24 hours. If it wasn’t you, ignore this email.</p>`, button: ['Choose a new password', absUrl(req, `/reset?t=${t}`)] });
      }
    }
    return send(res, 200, {});
  }
  if (p.startsWith('/api/token/')) {
    const t = decodeURIComponent(p.slice(11)), x = C.findToken(t);
    if (!x) return send(res, 404, { error: 'This link has expired or was already used. Ask for a new one.' });
    if (m === 'GET') {
      const inv = x.invite ? item('invites/' + x.invite) : null, u = x.uid ? item('users/' + x.uid) : null;
      if (x.kind === 'invite' && !inv) return send(res, 404, { error: 'This invite was revoked.' });
      return send(res, 200, { kind: x.kind, name: (inv || u || {}).name || '', email: (inv || u || {}).email || '', ws: C.wsName() });
    }
    if (m === 'POST') {
      if (limited(req, 'token', 20)) return send(res, 429, { error: 'Too many attempts. Try again later.' });
      const pw = String(b.password || '');
      if (pw.length < 8) return send(res, 400, { error: 'Use at least 8 characters.' });
      let u;
      if (x.kind === 'invite') {
        const inv = item('invites/' + x.invite);
        if (!inv) return send(res, 404, { error: 'This invite was revoked.' });
        if (C.DIR.emails[inv.email]) return send(res, 409, { error: 'An account with this email already exists. Sign in instead.' });
        u = makeUser({ name: clean(b.name, 60) || inv.name, email: inv.email, role: inv.role, team: inv.team, title: inv.title });
        put('invites/' + x.invite, null, true);
      } else {
        u = item('users/' + x.uid);
        if (!u) return send(res, 404, { error: 'Account not found.' });
        C.endSessionsOf(u.id);
      }
      C.D().creds[u.id] = hashPw(pw);
      delete C.DIR.tokens[sha(t)];
      startSession(req, res, u.id); save(true);
      return send(res, 200, { me: u.id });
    }
  }

  // ----- everything below needs a signed-in person (and works in their workspace) -----
  const me = sessionUser(req);
  if (!me) return send(res, 401, { error: 'Please sign in.' });
  const D = C.D();

  if (p === '/api/sync' && m === 'GET') {
    // privacy is enforced here, not only on screen: each person gets only the tasks, projects,
    // attendance and notifications they're allowed to see
    let since = +url.searchParams.get('since') || 0;
    const VIS = /^(cfg\/(rules|deptPrivate|defScope|ownerAll)|pm\/|users\/)/;
    if (since && Object.entries(D.items).some(([k, x]) => x.rev > since && VIS.test(k))) since = 0; // access changed: resend everything
    const out = [];
    for (const [k, x] of Object.entries(D.items)) {
      if (x.rev <= since && since) continue;
      if (x.del) { if (since) out.push({ k, del: true }); continue; }
      if (visibleItem(me, k, x.v)) out.push({ k, v: x.v });
      else if (since) out.push({ k, del: true }); // tells an open app to drop what it may no longer see
    }
    return send(res, 200, { rev: D.rev, items: out, me: me.id });
  }
  if (p === '/api/sync' && m === 'POST') {
    const ch = Array.isArray(b.changes) ? b.changes.slice(0, 2000) : [];
    const rejected = [];
    for (const c of ch) if (!applyChange(me, c)) rejected.push(c.k);
    save();
    const fix = rejected.map(k => D.items[k] && !D.items[k].del ? { k, v: D.items[k].v } : { k, del: true }); // so the app can undo it
    return send(res, 200, { rev: D.rev, rejected: fix });
  }
  if (p === '/api/password' && m === 'POST') {
    if (limited(req, 'pw', 10)) return send(res, 429, { error: 'Too many attempts. Try again later.' });
    if (D.creds[me.id] && !checkPw(String(b.old || ''), D.creds[me.id])) return send(res, 400, { error: 'Your current password is wrong.' });
    const pw = String(b.password || '');
    if (pw.length < 8) return send(res, 400, { error: 'Use at least 8 characters.' });
    D.creds[me.id] = hashPw(pw);
    C.endSessionsOf(me.id, sha(cookieOf(req, 'dude_sid'))); save(true);
    return send(res, 200, {});
  }
  if (p === '/api/logout-others' && m === 'POST') {
    C.endSessionsOf(me.id, sha(cookieOf(req, 'dude_sid'))); save();
    return send(res, 200, {});
  }
  if (p === '/api/invite' && m === 'POST') {
    if (me.role === 'Member') return send(res, 403, { error: 'Only owners and team leads can invite people.' });
    const email = clean(b.email, 120).toLowerCase();
    if (!validEmail(email)) return send(res, 400, { error: 'Enter a valid email.' });
    if (userByEmail(email)) return send(res, 409, { error: 'That person is already in the workspace.' });
    if (C.DIR.emails[email]) return send(res, 409, { error: 'That email already uses Dude in another workspace. They need a different email to join yours.' });
    const existing = C.keysOf('invites/').find(k => item(k).email === email);
    if (existing) return send(res, 409, { error: 'That person is already invited. Use Copy link in Members.' });
    let role = ['Owner', 'Lead', 'Member'].includes(b.role) ? b.role : 'Member';
    if (me.role === 'Lead') role = 'Member';
    const id = 'i' + rnd(6);
    const inv = { id, name: clean(b.name, 60) || email.split('@')[0], email, title: clean(b.title, 60), team: clean(b.team, 30) || (me.role === 'Lead' ? me.team : 'General'), role, c: C.COLORS[users().length % C.COLORS.length], sent: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), by: me.id };
    if (me.role === 'Lead') inv.team = me.team;
    put('invites/' + id, inv);
    if (b.joinreq) put('joinreq/' + clean(b.joinreq, 40), null, true);
    const t = C.makeToken('invite', { invite: id }, 14);
    save();
    const link = absUrl(req, `/join?t=${t}`);
    const emailed = await mail.send({ to: inv.email, subject: `${me.name} invited you to ${C.wsName()} on Dude`, title: `Join ${C.wsName()}`,
      html: `<p>Hi ${P.esc(inv.name)},</p><p>${P.esc(me.name)} invited you to <b>${P.esc(C.wsName())}</b> on Dude as ${inv.role === 'Lead' ? 'a team lead' : inv.role === 'Owner' ? 'an owner' : 'a member'} of ${P.esc(inv.team)}.</p><p>Open the link to set your password, or use Continue with Google with this email address. The link works for 14 days.</p>`,
      text: `${me.name} invited you to ${C.wsName()} on Dude.`, button: ['Accept invite', link], fromName: me.name, replyTo: me.email });
    return send(res, 200, { id, link: `/join?t=${t}`, emailed });
  }
  if (p === '/api/mail-test' && m === 'POST') {
    if (me.role !== 'Owner') return send(res, 403, { error: 'Only owners can send a test email.' });
    if (limited(req, 'mailtest', 5, 36e5)) return send(res, 429, { error: 'Too many test emails. Try again later.' });
    const to = clean(b.to, 120);
    if (!validEmail(to)) return send(res, 400, { error: 'Enter a valid email.' });
    const ok = await mail.send({ to, subject: `Test email from ${C.wsName()}`, title: 'Email works', html: `<p>This is a test from ${P.esc(C.wsName())} on Dude. Invites, password resets and task emails will arrive like this.</p>`, button: ['Open Dude', absUrl(req, '/')] });
    return ok ? send(res, 200, {}) : send(res, 502, { error: 'The email server refused it. Check the SMTP settings on the server.' });
  }
  if (p === '/api/report-mail' && m === 'POST') {
    // a report the person is looking at, emailed to themselves only, as a CSV attachment
    if (!mail.ready()) return send(res, 503, { error: 'Email isn’t set up on this server yet.' });
    if (limited(req, 'reportmail', 10, 36e5)) return send(res, 429, { error: 'Too many report emails. Try again later.' });
    const csv = String(b.csv || ''), title = clean(b.title, 80) || 'Report', file = (clean(b.file, 80) || 'dude-report.csv').replace(/[^\w.-]/g, '-');
    if (!csv || csv.length > 2e6) return send(res, 400, { error: 'That report is empty or too large.' });
    const ok = await mail.send({ to: me.email, subject: `${title} · ${C.wsName()}`, title, html: `<p>Here’s the report you asked for from ${P.esc(C.wsName())}. It’s attached as a spreadsheet (CSV) that opens in Excel or Google Sheets.</p>`, button: ['Open Dude', absUrl(req, '/#reports')], attachments: [{ filename: file.endsWith('.csv') ? file : file + '.csv', content: csv, contentType: 'text/csv; charset=utf-8' }] });
    return ok ? send(res, 200, { to: me.email }) : send(res, 502, { error: 'The email server refused it. Try again in a minute.' });
  }
  if (p === '/api/invite-link' && m === 'POST') {
    if (me.role === 'Member') return send(res, 403, { error: 'Not allowed.' });
    const id = clean(b.id, 40), iv = item('invites/' + id);
    if (!iv) return send(res, 404, { error: 'Invite not found.' });
    C.dropTokens(t => t.invite === id);
    const t = C.makeToken('invite', { invite: id }, 14); save();
    const link = absUrl(req, `/join?t=${t}`);
    const emailed = await mail.send({ to: iv.email, subject: `Your invite to ${C.wsName()} on Dude`, title: `Join ${C.wsName()}`,
      html: `<p>Hi ${P.esc(iv.name)},</p><p>Here’s your invite link. It works for 14 days.</p>`, button: ['Accept invite', link], fromName: me.name, replyTo: me.email });
    return send(res, 200, { link: `/join?t=${t}`, emailed });
  }
  if (p === '/api/reset-link' && m === 'POST') {
    const u = item('users/' + clean(b.uid, 60));
    if (!u) return send(res, 404, { error: 'Person not found.' });
    if (!(me.role === 'Owner' || (me.role === 'Lead' && u.role === 'Member' && u.team === me.team))) return send(res, 403, { error: 'Not allowed.' });
    C.dropTokens(t => t.kind === 'reset' && t.uid === u.id);
    const t = C.makeToken('reset', { uid: u.id }, 2); save();
    return send(res, 200, { link: `/reset?t=${t}` });
  }

  // AI assistants (MCP): personal keys and connected apps
  if (p === '/api/ai' && m === 'GET') {
    return send(res, 200, { on: MCP.enabled(), url: absUrl(req, '/mcp'), mine: MCP.keyList(me), all: me.role === 'Owner' ? MCP.keyList(me, true) : undefined, tools: MCP.toolSpecs(), crm: !!CRM.conn() });
  }
  if (p === '/api/ai' && m === 'POST') {
    if (b.action === 'create') {
      if (!MCP.enabled()) return send(res, 403, { error: 'AI assistant access is switched off for this workspace.' });
      if (MCP.keyList(me).filter(k => k.kind === 'key').length >= 10) return send(res, 400, { error: 'You already have 10 keys. Revoke one you don’t use.' });
      return send(res, 200, { token: MCP.makeKey(me, b.name, !!b.readOnly) });
    }
    if (b.action === 'revoke') return MCP.revokeKey(me, clean(b.id, 20)) ? send(res, 200, {}) : send(res, 404, { error: 'Key not found.' });
    if (b.action === 'toggle') {
      if (me.role !== 'Owner') return send(res, 403, { error: 'Only owners can switch this.' });
      put('cfg/mcp', !MCP.enabled()); save(true);
      return send(res, 200, { on: MCP.enabled() });
    }
    return send(res, 400, { error: 'Unknown action.' });
  }

  // DudeHub CRM connection
  if (p === '/api/crm' && m === 'GET') return send(res, 200, CRM.status());
  if (p === '/api/crm' && m === 'POST') {
    if (b.action === 'connect' || b.action === 'disconnect') {
      if (me.role !== 'Owner') return send(res, 403, { error: 'Only owners can connect the CRM.' });
      if (b.action === 'disconnect') { CRM.disconnect(); return send(res, 200, CRM.status()); }
      try { return send(res, 200, await CRM.connect(clean(b.key, 200), clean(b.url, 200), me)); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (!CRM.conn()) return send(res, 400, { error: 'DudeHub CRM isn’t connected. An owner can connect it in Settings → Integrations.' });
    try {
      if (b.action === 'search') return send(res, 200, await CRM.call('search_leads', { query: clean(b.query, 100), status: 'all', limit: 10 }));
      if (b.action === 'lead') return send(res, 200, await CRM.call('get_lead', { lead: clean(b.lead, 40) }));
    } catch (e) { return send(res, 502, { error: e.message }); }
    return send(res, 400, { error: 'Unknown action.' });
  }

  // platform admin: every workspace (for the people listed in PLATFORM_ADMINS)
  if (p === '/api/workspace/delete' && m === 'POST') {
    if (me.role !== 'Owner') return send(res, 403, { error: 'Only owners can delete the workspace.' });
    if (clean(b.confirm, 60) !== C.wsName()) return send(res, 400, { error: 'Type the workspace name exactly to confirm.' });
    const cr = C.D().creds[me.id];
    if (cr && !checkPw(String(b.password || ''), cr)) return send(res, 403, { error: 'That password isn’t right.' });
    const id = C.wsId(), name = C.wsName();
    C.deleteWorkspace(id);
    console.log(`Workspace deleted by its owner: ${name} (${id})`);
    res.setHeader('Set-Cookie', 'dude_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return send(res, 200, { ok: true });
  }
  if (p === '/api/platform' && m === 'GET') {
    if (!PLATFORM_ADMINS.includes(me.email)) return send(res, 403, { error: 'Not allowed.' });
    const list = [];
    for (const [id, w] of C.WS) {
      const us = Object.values(w.d.items).filter(x => !x.del && x.v && x.v.id && x.v.email && x.v.role).map(x => x.v);
      const info = C.DIR.workspaces[id] || {};
      list.push({ id, name: (w.d.items['ws/name'] || {}).v || info.name, created: info.created, owner: info.owner, ownerName: info.ownerName || '', phone: info.phone || '', size: info.size || '', setup: !info.phone ? 'Not finished' : '', people: us.filter(u => u.status === 'Active').length, tasks: Object.keys(w.d.items).filter(k => k.startsWith('tasks/') && !w.d.items[k].del).length, crm: !!w.d.crm, aiKeys: Object.values(w.d.keys || {}).filter(k => !k.revoked).length });
    }
    list.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    return send(res, 200, { workspaces: list });
  }
  return send(res, 404, { error: 'Not found' });
}

// ---------- Google sign-in (OpenID Connect, code flow with PKCE, like DudeHub CRM) ----------
const gPending = new Map(); // short-lived: id -> { state, nonce, verifier, t, company, next }
function redirect(res, loc, headers = {}) { res.writeHead(302, Object.assign({ Location: loc, 'Cache-Control': 'no-store' }, headers)); res.end(); }
const gFail = (res, msg, where = '') => redirect(res, '/' + (where || '') + '#gerr=' + encodeURIComponent(msg), { 'Set-Cookie': 'dude_g=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0' });
function postForm(url, form) {
  return new Promise((ok, bad) => {
    const body = new URLSearchParams(form).toString();
    const rq = https.request(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }, timeout: 15000 }, r => {
      const ch = []; r.on('data', c => ch.push(c)); r.on('end', () => { try { ok({ status: r.statusCode, json: JSON.parse(Buffer.concat(ch).toString()) }); } catch (e) { bad(e); } });
    });
    rq.on('error', bad); rq.on('timeout', () => rq.destroy(new Error('timeout'))); rq.end(body);
  });
}
const safeNext = n => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%:+~]*$/.test(n) ? n : '');
async function google(req, res, url) {
  if (!googleReady()) return gFail(res, 'Google sign-in isn’t set up yet. Use your email and password.');
  const cb = PUBLIC_URL + '/auth/google/callback';
  if (url.pathname === '/auth/google') {
    const id = rnd(18), st = { state: rnd(24), nonce: rnd(24), verifier: rnd(48), t: Date.now(), company: clean(url.searchParams.get('company'), 40), signup: url.searchParams.get('signup') === '1', next: safeNext(url.searchParams.get('next')) };
    gPending.set(id, st);
    for (const [k, v] of gPending) if (Date.now() - v.t > 6e5) gPending.delete(k);
    const q = new URLSearchParams({ client_id: G_ID, response_type: 'code', scope: 'openid email profile', redirect_uri: cb, state: st.state, nonce: st.nonce,
      code_challenge: crypto.createHash('sha256').update(st.verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' });
    return redirect(res, 'https://accounts.google.com/o/oauth2/v2/auth?' + q, { 'Set-Cookie': `dude_g=${id}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${PUBLIC_URL.startsWith('https:') ? '; Secure' : ''}` });
  }
  if (url.pathname === '/auth/google/callback') {
    const id = cookieOf(req, 'dude_g'), st = gPending.get(id); gPending.delete(id);
    if (url.searchParams.get('error')) return gFail(res, 'Google sign-in was cancelled.');
    const state = String(url.searchParams.get('state') || '');
    if (!st || state.length !== st.state.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(st.state)) || Date.now() - st.t > 6e5) return gFail(res, 'That Google sign-in expired. Try again.');
    let claims;
    try {
      const r = await postForm('https://oauth2.googleapis.com/token', { code: url.searchParams.get('code') || '', client_id: G_ID, client_secret: G_SECRET, redirect_uri: cb, grant_type: 'authorization_code', code_verifier: st.verifier });
      if (r.status !== 200 || !r.json.id_token) throw new Error('token');
      // straight from Google's token endpoint over TLS with our secret, so (OIDC Core 3.1.3.7) we check the claims rather than the signature
      claims = JSON.parse(Buffer.from(r.json.id_token.split('.')[1], 'base64url').toString());
    } catch (e) { return gFail(res, 'Couldn’t reach Google to finish signing in. Try again.'); }
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || claims.aud !== G_ID || +claims.exp * 1000 < Date.now() || claims.nonce !== st.nonce)
      return gFail(res, 'Google’s answer didn’t check out. Try again.');
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || !(claims.email_verified === true || claims.email_verified === 'true')) return gFail(res, 'Your Google account’s email isn’t verified, so it can’t be used to sign in.');
    let u = enterByEmail(email) ? userByEmail(email) : null;
    if (u && u.status !== 'Active') return gFail(res, 'This account is deactivated. Ask your workspace owner.');
    if (!u) {
      // an invite for this email in any workspace counts: Google has proved the person owns it
      for (const w of C.WS.values()) {
        C.enter(w.id);
        const ik = C.keysOf('invites/').find(k => item(k).email === email);
        if (!ik) continue;
        const inv = item(ik);
        u = makeUser({ name: clean(claims.name, 60) || inv.name, email, role: inv.role, team: inv.team, title: inv.title, google: claims.sub });
        put(ik, null, true);
        C.dropTokens(t => t.invite === inv.id);
        break;
      }
    }
    if (!u) {
      if (!ALLOW_SIGNUP) return gFail(res, `There’s no Dude account for ${email}. Ask your workspace owner to invite you.`);
      // no account yet: Google proved the email, so make their workspace; they fill in the details on the next screen
      u = C.createCompany({ company: st.company, name: clean(claims.name, 60), email, google: claims.sub, onboard: true });
      console.log(`New workspace (Google): ${C.wsName()} (${C.wsId()})`);
    }
    if (!u.google) put('users/' + u.id, Object.assign({}, u, { google: claims.sub }));
    startSession(req, res, u.id);
    res.setHeader('Set-Cookie', [res.getHeader('Set-Cookie'), 'dude_g=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0']);
    save(true);
    return redirect(res, st.next || '/');
  }
  res.writeHead(404); res.end();
}

// ---------- legal pages, short addresses and the platform page ----------
function html(res, body, code = 200) { res.writeHead(code, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, SEC)); res.end(body); }
function servePage(req, res, url) {
  const p = url.pathname.replace(/\/+$/, '') || '/', q = k => url.searchParams.get(k) || '';
  const legal = P.legal(p.slice(1));
  if (legal) { html(res, legal); return true; }
  const go = h => { redirect(res, '/' + h); return true; };
  if (p === '/login') return go(q('e') ? '#gerr=' + encodeURIComponent(clean(q('e'), 200)) : '');
  if (p === '/signup' || p === '/setup') return go('?v=signup');
  if (p === '/reset' || p === '/join') return go(q('t') ? '#t/' + encodeURIComponent(q('t')) : '');
  if (p === '/forgot') return go('#forgot');
  return false;
}

// ---------- static files ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ico': 'image/x-icon' };
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Content-Security-Policy': CSP };
function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.join(APP_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(APP_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, SEC); return res.end('Not found'); }
    const ext = path.extname(file);
    const cache = ext === '.html' || rel === '/sw.js' ? 'no-cache' : 'public, max-age=86400';
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': cache }, SEC));
    res.end(data);
  });
}

C.load();
C.backup(); setInterval(() => C.backup(), 864e5).unref();
const server = http.createServer((req, res) => C.run(() => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const fail = e => { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }); else res.end(); };
  if (p === '/healthz') { res.writeHead(200); return res.end('ok\n'); }
  if (p === '/mcp' || p === '/mcp/') return MCP.endpoint(req, res).catch(fail);
  if (MCP.isOauthPath(p)) return MCP.oauth(req, res, url, sessionUser).catch(fail);
  if (p.startsWith('/auth/google')) return google(req, res, url).catch(e => { console.error(e); gFail(res, 'Something went wrong with Google sign-in. Try again.'); });
  if (p.startsWith('/api/')) return api(req, res, url).catch(fail);
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  if (servePage(req, res, url)) return;
  serveStatic(req, res, url);
}));
server.listen(PORT, () => console.log(`Dude listening on ${PORT}, ${C.WS.size} workspace(s), sign-up ${ALLOW_SIGNUP ? 'open' : 'closed'}, Google sign-in ${googleReady() ? 'on' : 'off'}, email ${mail.ready() ? 'on, from ' + mail.FROM_EMAIL : 'off'}, MCP at ${PUBLIC_URL || ''}/mcp`));
const stop = () => { C.saveAll(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
