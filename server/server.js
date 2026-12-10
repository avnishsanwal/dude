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
// links in emails use PUBLIC_URL. Without it, the first address the server was opened on is remembered, so a
// forged Host header can't make a reset or invite email point somewhere else
const absUrl = (req, p) => {
  if (PUBLIC_URL) return PUBLIC_URL + p;
  if (!C.DIR.host) { C.DIR.host = String(req.headers.host || 'localhost').replace(/[^\w.:-]/g, ''); C.saveDir(); }
  return 'http://' + C.DIR.host + p;
};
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

// ---------- sign-up: a pending sign-up waits for the email check, then the person picks an invite or a new organization ----------
const signups = () => (C.DIR.signups = C.DIR.signups || {});
function newSignup(data, hours) {
  for (const [h, x] of Object.entries(signups())) if (x.email === data.email) delete signups()[h];
  const t = rnd();
  signups()[sha(t)] = Object.assign({ exp: Date.now() + hours * 36e5 }, data);
  C.saveDir();
  return t;
}
const findSignup = t => { const x = signups()[sha(String(t || ''))]; return x && x.exp > Date.now() ? x : null; };
// every open invite for this email, in any workspace
function invitesFor(email) {
  const out = [];
  for (const w of C.WS.values()) {
    C.enter(w.id);
    for (const k of C.keysOf('invites/')) {
      const iv = item(k);
      if (iv && iv.email === email) out.push({ id: w.id + ':' + iv.id, ws: C.wsName(), role: iv.role, team: iv.team, by: ((item('users/' + iv.by) || {}).name) || '' });
    }
  }
  return out;
}
// tells the person who invited someone (and the owners) that they joined
function notifyJoined(u, inv) {
  const to = new Set(users().filter(x => x.status === 'Active' && x.role === 'Owner' && x.id !== u.id).map(x => x.email));
  const by = inv && item('users/' + inv.by);
  if (by && by.status === 'Active' && by.id !== u.id) to.add(by.email);
  for (const e of to) mail.send({ to: e, subject: `${u.name} joined ${C.wsName()} on Dude`, title: `${u.name} joined your team`,
    html: `<p><b>${P.esc(u.name)}</b> (${P.esc(u.email)}) accepted the invite and joined <b>${P.esc(C.wsName())}</b> as ${u.role === 'Lead' ? 'a team lead' : u.role === 'Owner' ? 'an owner' : 'a member'} of ${P.esc(u.team)}.</p>`,
    button: ['Open Members & teams', (PUBLIC_URL || '') + '/#members'] });
}
// joins an invited workspace; the request ends up in that workspace
function joinInvite(choice, email, o) {
  const [wid, iid] = String(choice).split(':');
  if (!C.enter(wid)) return null;
  const inv = item('invites/' + iid);
  if (!inv || inv.email !== email) return null;
  const u = makeUser({ name: clean(o.name, 60) || inv.name, email, role: inv.role, team: inv.team, title: inv.title, google: o.google, ob: true });
  if (o.pw) C.D().creds[u.id] = o.pw;
  put('invites/' + iid, null, true);
  C.dropTokens(t => t.invite === iid);
  save(true);
  notifyJoined(u, inv);
  return u;
}
function sendVerify(req, email, t) {
  return mail.send({ to: email, subject: 'Confirm your email for Dude', title: 'Confirm your email',
    html: `<p>Welcome to Dude! Confirm that this is your email address to finish creating your account. The link works for 24 hours.</p><p>If you didn’t sign up for Dude, ignore this email.</p>`,
    text: 'Confirm your email to finish creating your Dude account: ' + absUrl(req, `/verify?t=${t}`), button: ['Confirm my email', absUrl(req, `/verify?t=${t}`)] });
}
// creates one invite and emails it; used by the Members page and by the setup steps
async function createInvite(req, me, b) {
  const email = clean(b.email, 120).toLowerCase();
  if (!validEmail(email)) return [400, { error: 'Enter a valid email.' }];
  if (userByEmail(email)) return [409, { error: 'That person is already in the workspace.' }];
  if (C.DIR.emails[email]) return [409, { error: 'That email already uses Dude in another workspace. They need a different email to join yours.' }];
  if (C.keysOf('invites/').find(k => item(k).email === email)) return [409, { error: 'That person is already invited. Use Copy link in Members.' }];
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
    html: `<p>Hi ${P.esc(inv.name)},</p><p>${P.esc(me.name)} invited you to <b>${P.esc(C.wsName())}</b> on Dude as ${inv.role === 'Lead' ? 'a team lead' : inv.role === 'Owner' ? 'an owner' : 'a member'} of ${P.esc(inv.team)}.</p><p>Open the link to set your password, or sign up with this email address (or Google) and choose ${P.esc(C.wsName())}. The link works for 14 days.</p>`,
    text: `${me.name} invited you to ${C.wsName()} on Dude.`, button: ['Accept invite', link], fromName: me.name, replyTo: me.email });
  return [200, { id, link: `/join?t=${t}`, emailed }];
}

// ---------- simple rate limit ----------
const hits = new Map();
function limited(req, key, max = 10, win = 15 * 6e4) {
  // the last X-Forwarded-For entry is the one the reverse proxy added itself; earlier entries can be typed in by anyone
  const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const viaProxy = /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|f[cd])/.test(sock); // only trust the header from a proxy on our own network
  const ip = (viaProxy && (req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || sock;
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
  // who-sees-whom rules are owner-only: a team lead could otherwise give themselves more access
  if (OWNER_ONLY.some(p => k.startsWith(p))) return r === 'Owner' || (r === 'Lead' && (k === 'ws/wa' || k === 'cfg/dotm' || k === 'cfg/past' || k === 'depts/' + u.team));
  if (k.startsWith('att/')) {
    const uid = k.split('|')[1], who = item('users/' + uid);
    if (del || !who) return false;
    if (r === 'Owner') return true;
    if (uid === u.id) return 'att-self';
    return r === 'Lead' && who.role === 'Member' && C.canSeeUser(u, uid) ? 'att-lead' : false; // leads correct their members, never owners or other leads
  }
  if (k.startsWith('proj/') || k.startsWith('pm/')) {
    if (r === 'Owner') return true;
    if (r !== 'Lead' || del) return false;
    const pk = k.slice(k.indexOf('/') + 1), meta = item('pm/' + pk);
    if (!meta) return k.startsWith('proj/') || (v && v.lead === u.id); // a lead may start a new project they lead
    if (meta.lead !== u.id) return false; // only the project's own lead
    if (k.startsWith('pm/') && v && v.lead !== u.id) return false; // and can't hand it to someone else
    return true;
  }
  if (k.startsWith('tasks/')) return taskWriteOk(u, k, v, del);
  if (k.startsWith('notifs/')) {
    const cur = item(k);
    if (cur) return cur.to === u.id || cur.from === u.id ? (del ? true : 'notif-edit') : false; // mark as read
    if (del || !v || !item('users/' + v.to)) return false;
    return 'notif-new';
  }
  return true; // teams, planner, action items, counters
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function taskWriteOk(u, k, v, del) {
  const cur = item(k), r = u.role;
  if (del) {
    if (!cur) return true;
    if (!C.canSeeTask(u, cur)) return false;
    if (r === 'Owner') return true;
    if (r === 'Lead') return ((item('users/' + cur.by) || {}).role) !== 'Owner';
    return cur.by === u.id;
  }
  if (!v || typeof v !== 'object' || !C.canSeeProj(u, v.p)) return false;
  if (!cur) return r !== 'Member' || v.by === u.id; // members create tasks as themselves
  if (!C.canSeeTask(u, cur)) return false;
  if (r !== 'Owner' && !same(cur.by, v.by)) return false; // nobody rewrites who created a task
  // members move tasks along and comment; title, assignee, due date and project stay with whoever created it
  if (r === 'Member' && cur.by !== u.id) for (const f of ['title', 'a', 'due', 'p', 'parent', 'est']) if (!same(cur[f], v[f])) return false;
  return true;
}
// attendance a person saves for themselves: new check-in, check-out and break times are stamped with the server's
// clock (so nobody can type in their own times), finished breaks can't be changed, past days are closed.
// returns the record to save, or null to refuse it
function attSelf(cur, v, k) {
  const now = Date.now(), D = { $d: now };
  let tz = item('ws/tz') || 'Asia/Kolkata', today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now); } catch (e) { today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now); }
  if (k.slice(4, 14) !== today) return null; // only today, in the workspace's time zone
  cur = cur || {}; v = Object.assign({}, v);
  if (!same(cur.leave || null, v.leave || null)) return null; // leave is approved by a lead or owner
  v.in = cur.in || (v.in ? D : v.in);
  v.out = cur.out || (v.out ? D : v.out);
  const ob = cur.breaks || [], nb = Array.isArray(v.breaks) ? v.breaks.slice() : [];
  if (nb.length < ob.length || !same(nb.slice(0, ob.length), ob)) return null; // finished breaks can't be edited or removed
  if (nb.length > ob.length + 1) return null;
  if (nb.length === ob.length + 1) { // the running break just ended
    if (!cur.onBreak) return null;
    nb[nb.length - 1] = Object.assign({}, cur.onBreak, { end: D });
  }
  v.breaks = nb;
  if (v.onBreak) v.onBreak = cur.onBreak && nb.length === ob.length ? cur.onBreak : Object.assign({}, v.onBreak, { start: D });
  return v;
}
const notifHits = new Map();
// ---------- daily break limit: all breaks together may not pass cfg/R.brkMax minutes (default 60; 0 = no limit) ----------
const brkMaxMs = () => { const r = item('cfg/R') || {}; return (r.brkMax == null ? 60 : Math.max(0, +r.brkMax || 0)) * 6e4; };
// returns a copy with the running break closed (and over-long breaks cut) at the limit, or null if nothing changes
function capBreaks(a, now = Date.now()) {
  const max = brkMaxMs();
  if (!max || !a || typeof a !== 'object') return null;
  const t = x => (x && typeof x === 'object' && '$d' in x) ? +x.$d : +new Date(x); // the app stores dates as {$d: ms}
  const d = ms => ({ $d: ms });
  let used = 0, changed = false;
  const breaks = (Array.isArray(a.breaks) ? a.breaks : []).map(b => {
    const st = t(b.start), en = t(b.end);
    if (!(st > 0) || !(en >= st)) return b;
    const left = Math.max(0, max - used);
    if (en - st > left) { changed = true; used = max; return Object.assign({}, b, { end: d(st + left), capped: true }); }
    used += en - st; return b;
  });
  let onBreak = a.onBreak, paused = a.paused;
  if (onBreak && t(onBreak.start) > 0) {
    const st = t(onBreak.start), left = Math.max(0, max - used);
    if (now - st >= left) { changed = true; breaks.push(Object.assign({}, onBreak, { end: d(st + left), capped: true })); onBreak = null; paused = []; }
  }
  return changed ? Object.assign({}, a, { breaks, onBreak, paused }) : null;
}
function sweepBreaks() {
  for (const w of C.WS.values()) {
    if (!C.enter(w.id)) continue;
    let n = 0;
    for (const k of C.keysOf('att/')) { const a = item(k); if (a && a.onBreak) { const v = capBreaks(a); if (v) { put(k, v); n++; } } }
    if (n) save();
  }
}
setInterval(() => { try { C.run(sweepBreaks); } catch (e) { console.error('break check failed:', e.message); } }, 30e3).unref();

function applyChange(u, c) {
  const k = String(c.k || '');
  if (!/^[a-z]+\/[\w.|:@-]{1,120}$/.test(k)) return false;
  if (!c.del && (c.v === undefined || JSON.stringify(c.v).length > 400000)) return false;
  const ok = mayWrite(u, k, c.v, !!c.del);
  if (!ok) return false;
  let v = c.del ? c.v : C.scrub(c.v);
  // an item's own id must match its key, so ids are always plain letters and numbers
  if (v && typeof v === 'object' && !Array.isArray(v) && 'id' in v && /^(tasks|users|squads|invites|joinreq|notifs|acts|plan)\//.test(k)) v.id = k.slice(k.indexOf('/') + 1);
  const before = item(k);
  if (ok === 'att-self') { v = attSelf(before, v, k); if (!v) return false; }
  if (ok === 'notif-new') v = Object.assign({}, v, { from: u.id, read: false });
  if (ok === 'notif-edit') v = Object.assign({}, before, { read: !!v.read }); // only the read mark changes
  if (ok === 'self' || ok === 'lead-edit' || ok === 'keep-owner') {
    v = Object.assign({}, v);
    for (const f of ['id', 'role', 'status', 'email']) v[f] = before[f]; // own profile yes; access, status and sign-in email no
    if (ok === 'self') v.team = before.team;
    v.reports = before.reports || ''; // only owners set who reports to whom
    if (ok === 'keep-owner') v.role = 'Owner';
  }
  if (k.startsWith('users/')) {
    // "reports to" must point at an active team lead or owner, never at themselves
    if (v.reports) { const boss = item('users/' + v.reports); if (!boss || boss.id === v.id || boss.status !== 'Active' || boss.role === 'Member' || v.role === 'Owner') v.reports = ''; }
    if (v.status !== 'Active') C.endSessionsOf(v.id);
    if (before && before.email !== v.email) {
      const e = String(v.email || '').toLowerCase();
      if (!validEmail(e) || (C.DIR.emails[e] && C.DIR.emails[e] !== C.wsId())) v.email = before.email; // taken by another workspace
      else if (userByEmail(e) && userByEmail(e).id !== v.id) v.email = before.email;
      else { delete C.DIR.emails[before.email]; C.DIR.emails[e] = C.wsId(); v.email = e; C.saveDir(); }
    }
  }
  if (k.startsWith('invites/') && c.del) C.dropTokens(t => t.invite === k.slice(8));
  if (k.startsWith('att/') && !c.del && u.role !== 'Owner') v = capBreaks(v) || v; // owners may correct records by hand
  put(k, v, !!c.del);
  if (!before && !c.del && k.startsWith('notifs/') && v && v.email && v.to !== u.id) {
    const to = item('users/' + v.to), hk = C.wsId() + u.id, hits2 = (notifHits.get(hk) || []).filter(x => x > Date.now() - 36e5);
    hits2.push(Date.now()); notifHits.set(hk, hits2);
    if (hits2.length > 40) return true; // at most 40 notification emails an hour from one person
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
    if (limited(req, 'signup', 8, 36e5)) return send(res, 429, { error: 'Too many sign-ups from your network. Try again in an hour.' });
    const email = clean(b.email, 120).toLowerCase(), pw = String(b.password || '');
    if (!validEmail(email)) return send(res, 400, { error: 'Enter a valid work email.' });
    if (pw.length < 8) return send(res, 400, { error: 'Use a password of at least 8 characters.' });
    if (C.DIR.emails[email]) return send(res, 409, { error: 'That email already has a Dude account. Sign in instead.' });
    if (!ALLOW_SIGNUP && !invitesFor(email).length) return send(res, 403, { error: 'New sign-ups are closed. Ask your workspace owner for an invite.' });
    if (!mail.ready()) return send(res, 200, { next: newSignup({ email, pw: hashPw(pw), verified: true }, 1) });
    const t = newSignup({ email, pw: hashPw(pw), verified: false }, 24);
    if (!(await sendVerify(req, email, t))) return send(res, 502, { error: 'We couldn’t send the confirmation email. Check the address and try again.' });
    return send(res, 200, { verify: true, email });
  }
  if (p === '/api/signup-resend' && m === 'POST') {
    if (limited(req, 'resend', 5, 36e5)) return send(res, 429, { error: 'Too many emails. Try again in an hour.' });
    const email = clean(b.email, 120).toLowerCase();
    const x = Object.values(signups()).find(v => v.email === email && !v.verified && v.exp > Date.now());
    if (x && mail.ready()) { const t = newSignup({ email, pw: x.pw, verified: false }, 24); await sendVerify(req, email, t); }
    return send(res, 200, {});
  }
  const sm = p.match(/^\/api\/signup\/([\w-]{20,60})$/);
  if (sm) {
    const x = findSignup(sm[1]);
    if (!x) return send(res, 404, { error: 'This link has expired or was already used. Sign up again.' });
    if (C.DIR.emails[x.email]) { delete signups()[sha(sm[1])]; C.saveDir(); return send(res, 409, { error: 'That email already has a Dude account. Sign in instead.' }); }
    if (!x.verified) { x.verified = true; x.exp = Date.now() + 36e5; C.saveDir(); } // opening the emailed link proves the address
    if (m === 'GET') return send(res, 200, { email: x.email, invites: invitesFor(x.email), canCreate: ALLOW_SIGNUP });
    if (m === 'POST') {
      let u;
      if (b.choice === 'new') {
        if (!ALLOW_SIGNUP) return send(res, 403, { error: 'New sign-ups are closed. Join a workspace you were invited to.' });
        u = C.createCompany({ email: x.email, pwHash: x.pw, google: x.google, name: x.name, onboard: true });
        console.log(`New workspace: ${C.wsName()} (${C.wsId()})`);
      } else {
        u = joinInvite(b.choice, x.email, { name: x.name, google: x.google, pw: x.pw });
        if (!u) return send(res, 404, { error: 'That invite was withdrawn. Pick another option.' });
      }
      delete signups()[sha(sm[1])]; C.saveDir();
      startSession(req, res, u.id);
      return send(res, 200, { me: u.id });
    }
  }
  // "Tell us about you": the step right after sign-up
  if (p === '/api/onboard' && m === 'POST') {
    const u = sessionUser(req);
    if (!u) return send(res, 401, { error: 'Sign in first.' });
    const name = clean(b.name, 60), phone = clean(b.phone, 20).replace(/[^\d+ ]/g, '');
    if (!name) return send(res, 400, { error: 'Enter your full name.' });
    if (phone.replace(/\D/g, '').length < 8) return send(res, 400, { error: 'Enter a valid phone number with country code.' });
    const nu = Object.assign({}, u, { name, title: clean(b.title, 60) || u.title, mobile: phone, loc: clean(b.city, 40) || u.loc || '' });
    delete nu.ob;
    put('users/' + u.id, nu);
    if (u.role === 'Owner' && b.company !== undefined) {
      const company = clean(b.company, 40);
      if (!company) return send(res, 400, { error: 'Enter your company name.' });
      put('ws/name', company);
      const size = clean(b.size, 12), prof = { industry: clean(b.industry, 40), website: clean(b.website, 120), country: clean(b.country, 40), city: clean(b.city, 40), address: clean(b.address, 200), taxId: clean(b.taxId, 30) };
      if (size) put('ws/size', size);
      put('ws/profile', prof);
      const TZS = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'Asia/Kathmandu', 'Asia/Dhaka', 'Asia/Colombo'];
      if (TZS.includes(b.tz)) put('ws/tz', b.tz);
      const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      if (Array.isArray(b.days) && b.days.length) put('ws/days', DAYS.filter(d => b.days.includes(d)));
      const hm = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : null;
      if (hm(b.start) && hm(b.end)) put('cfg/R', Object.assign({ grace: 10, early: 15 }, item('cfg/R') || {}, { start: b.start, end: b.end }));
      const w = C.DIR.workspaces[C.wsId()];
      if (w) Object.assign(w, { name: company, phone, size, ownerName: name, industry: prof.industry, city: prof.city, country: prof.country });
      C.saveDir();
      mail.send({ to: u.email, subject: `Welcome to Dude, ${name.split(' ')[0]}`, title: `${company} is ready`, html: `<p>Hi ${P.esc(name.split(' ')[0])},</p><p>Your workspace <b>${P.esc(company)}</b> is set up. Next, invite your team from Members & teams, create a project and start tracking tasks and attendance.</p>`, button: ['Open Dude', absUrl(req, '/')] });
    }
    save(true);
    return send(res, 200, { ok: true });
  }
  // the last setup step: departments and the first invites (owners only)
  if (p === '/api/setup-team' && m === 'POST') {
    const u = sessionUser(req);
    if (!u) return send(res, 401, { error: 'Sign in first.' });
    if (u.role !== 'Owner') return send(res, 403, { error: 'Only owners can set up the team.' });
    const depts = (Array.isArray(b.depts) ? b.depts : []).map(d => clean(d, 30)).filter(d => d && !/[\/|]/.test(d)).slice(0, 20);
    const teams = new Set(item('cfg/teams') || []);
    for (const d of depts) { if (!item('depts/' + d)) put('depts/' + d, { lead: null }); teams.add(d); }
    if (depts.length) put('cfg/teams', [...teams]);
    save(true);
    const out = [];
    for (const iv of (Array.isArray(b.invites) ? b.invites : []).slice(0, 25)) {
      if (!iv || !String(iv.email || '').trim()) continue;
      const [code, body] = await createInvite(req, u, { email: iv.email, name: iv.name, team: iv.team, role: iv.role === 'Lead' ? 'Lead' : 'Member' });
      out.push({ email: clean(iv.email, 120), ok: code === 200, emailed: !!body.emailed, error: body.error });
    }
    return send(res, 200, { invites: out });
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
        u = makeUser({ name: clean(b.name, 60) || inv.name, email: inv.email, role: inv.role, team: inv.team, title: inv.title, ob: true });
        put('invites/' + x.invite, null, true);
        notifyJoined(u, inv);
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
    const [code, body] = await createInvite(req, me, b);
    return send(res, code, body);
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
      list.push({ id, name: (w.d.items['ws/name'] || {}).v || info.name, created: info.created, owner: info.owner, ownerName: info.ownerName || '', phone: info.phone || '', size: info.size || '', industry: info.industry || '', city: [info.city, info.country].filter(Boolean).join(', '), setup: !info.phone ? 'Not finished' : '', people: us.filter(u => u.status === 'Active').length, tasks: Object.keys(w.d.items).filter(k => k.startsWith('tasks/') && !w.d.items[k].del).length, crm: !!w.d.crm, aiKeys: Object.values(w.d.keys || {}).filter(k => !k.revoked).length });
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
    const id = rnd(18), st = { state: rnd(24), nonce: rnd(24), verifier: rnd(48), t: Date.now(), company: clean(url.searchParams.get('company'), 40), signup: url.searchParams.get('signup') === '1', invite: url.searchParams.get('invite') === '1', next: safeNext(url.searchParams.get('next')) };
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
      // Google has proved the email. Invited somewhere? Let them choose (or join straight away from an invite link).
      const inv = invitesFor(email), name = clean(claims.name, 60);
      if (inv.length === 1 && st.invite) u = joinInvite(inv[0].id, email, { name, google: claims.sub });
      else if (inv.length) {
        const t = newSignup({ email, google: claims.sub, name, verified: true }, 1);
        return redirect(res, '/#v/' + t, { 'Set-Cookie': 'dude_g=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0' });
      }
    }
    if (!u) {
      if (!ALLOW_SIGNUP) return gFail(res, `There’s no Dude account for ${email}. Ask your workspace owner to invite you.`);
      // a brand-new person: one click makes their organization; they fill in the details on the next screens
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
  if (p === '/verify') return go(q('t') ? '#v/' + encodeURIComponent(q('t')) : '');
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
// one-time clean-up of text saved before stored text was made safe
C.run(() => { let n = 0; for (const w of C.WS.values()) { C.enter(w.id); const D = C.D(); let ch = false;
  for (const [k, it] of Object.entries(D.items || {})) { if (!it || it.del || it.v === undefined) continue; const j = JSON.stringify(it.v), v = C.scrub(it.v); if (JSON.stringify(v) !== j) { it.v = v; it.rev = ++D.rev; ch = true; n++; } }
  if (ch) C.saveWs(w, true); } if (n) console.log(`Made ${n} saved item(s) safe to display`); });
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
