// Dude server: serves the app, lets companies sign up, signs people in, saves each company's workspace,
// and runs the MCP server for AI assistants. Data lives in DATA_DIR (a Docker volume).
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const TASKS = require('./tasks');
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
const MAX_WORKSPACES = +process.env.MAX_WORKSPACES || 100; // most new workspaces this server will create; 0 removes the limit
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
  const u = makeUser({ name: clean(o.name, 60) || inv.name, email, role: inv.role, team: inv.team, title: inv.title, google: o.google, ob: true, reports: inv.reports });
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
  if (me.role === 'Lead') { inv.team = me.team; inv.reports = me.id; } // people a team lead invites report to them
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
function clientIp(req) {
  // the last X-Forwarded-For entry is the one the reverse proxy added itself; earlier entries can be typed in by anyone
  const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const viaProxy = /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1$|f[cd])/.test(sock); // only trust the header from a proxy on our own network
  return (viaProxy && (req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || sock;
}
function limited(req, key, max = 10, win = 15 * 6e4) {
  const ip = clientIp(req);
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
// a file belongs to whoever uploaded it, or to anyone who can see a task it's attached to
function canSeeFile(u, id) {
  for (const k of C.keysOf('tasks/')) {
    const t = item(k);
    if (!t || !C.canSeeTask(u, t)) continue;
    if ((t.files || []).some(f => f && f.id === id)) return true;
    if ((t.cmts || []).some(c => (c.files || []).some(f => f && f.id === id))) return true;
  }
  return false;
}
function downloadFile(req, res, id, url) {
  const u = sessionUser(req);
  if (!u) return send(res, 401, { error: 'Sign in first.' });
  const f = path.join(filesDir(), id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(f + '.meta', 'utf8')); } catch (e) { return send(res, 404, { error: 'File not found.' }); }
  if (meta.by !== u.id && !canSeeFile(u, id)) return send(res, 404, { error: 'File not found.' }); // not yours, and on no task you can see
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
  if (k.startsWith('req/')) return !!v && (v.by === me.id || mayDecide(me, v));
  if (k.startsWith('invites/') || k.startsWith('joinreq/')) return me.role !== 'Member';
  if (k.startsWith('ann/')) return !!v && annFor(me, v);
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
  if (OWNER_ONLY.some(p => k.startsWith(p))) return r === 'Owner' || (r === 'Lead' && (k === 'ws/wa' || k === 'cfg/dotm' || k === 'cfg/past' || (k === 'depts/' + u.team && !del && v && (item(k) || {}).lead === v.lead))); // a team lead can't hand their department to someone else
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
  if (k.startsWith('tpl/')) return u.role !== 'Member';
  if (k.startsWith('ann/')) {
    const cur = item(k);
    if (del) return !!cur && (cur.by === u.id || r === 'Owner');
    if (!v || typeof v !== 'object') return false;
    if (!cur) {
      if (r === 'Member') { WHY = 'Only team leads and owners can post announcements.'; return false; }
      if (r === 'Lead' && v.to !== u.team) { WHY = 'Team leads post to their own department.'; return false; }
      return 'ann-new';
    }
    if (!annFor(u, cur)) return false;
    if (cur.by === u.id || r === 'Owner') return 'ann-edit';
    return 'ann-read'; // everyone else can only mark it as read
  }
  if (k.startsWith('squads/') && r === 'Member') { // members join or leave teams; only team leads and owners make or remove them
    const cur = item(k);
    if (del || !cur || !v || typeof v !== 'object') { WHY = 'Only team leads and owners can create or remove teams.'; return false; }
    const was = new Set(cur.members || []), now = new Set(v.members || []);
    const changed = [...was, ...now].filter(id => was.has(id) !== now.has(id));
    return same({ ...cur, members: 0 }, { ...v, members: 0 }) && changed.every(id => id === u.id);
  }
  if (k.startsWith('req/')) {
    const cur = item(k);
    if (del || !v || typeof v !== 'object') return false; // requests are kept as a record, never deleted
    if (!cur) return 'req-new';
    if (cur.status === 'pending' && cur.by === u.id && v.status === 'canceled') return 'req-cancel';
    if (mayDecide(u, cur) && ((cur.status === 'pending' && ['approved', 'declined'].includes(v.status)) || (cur.status === 'approved' && v.status === 'canceled' && cur.kind !== 'fix'))) return 'req-decide';
    return false;
  }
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
  if (r === 'Member' && cur.by !== u.id) for (const f of ['title', 'a', 'due', 'p', 'parent', 'est', 'start', 'rep', 'ms']) if (!same(cur[f], v[f])) return false;
  // projects that need sign-off: only the project lead, an owner, or whoever handed the task out can mark it done
  if (v.s === 'done' && cur.s !== 'done' && !TASKS.maySignOff(u, cur)) { WHY = `${cur.id} needs sign-off from the project lead. It’s waiting in review.`; return false; }
  return true;
}
// attendance a person saves for themselves: new check-in, check-out and break times are stamped with the server's
// clock (so nobody can type in their own times), finished breaks can't be changed, past days are closed.
// returns the record to save, or null to refuse it
function attSelf(cur, v, k, u) {
  const now = Date.now(), D = { $d: now };
  let tz = item('ws/tz') || 'Asia/Kolkata', today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now); } catch (e) { today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now); }
  if (k.slice(4, 14) !== today) return null; // only today, in the workspace's time zone
  cur = cur || {}; v = Object.assign({}, v);
  for (const f of ['leave', 'halfLeave', 'fixed']) if (!same(cur[f] || null, v[f] || null)) return null; // leave and fixes are approved by a lead or owner
  if (!cur.in && v.in) { // a new check-in: note where it came from, and hold it to the office rule if there is one
    const W = (item('cfg/R') || {}).where || {}, loc = v.inLoc && typeof v.inLoc === 'object' ? { lat: +v.inLoc.lat, lng: +v.inLoc.lng, acc: Math.round(+v.inLoc.acc || 0) } : null;
    v.inLoc = loc && isFinite(loc.lat) && isFinite(loc.lng) && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180 ? loc : null;
    v.inIp = REQ_IP || '';
    const why = placeRefusal(W, v.inLoc, v.inIp);
    if (why) return why;
  } else { v.inLoc = cur.inLoc || null; v.inIp = cur.inIp || ''; }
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
  if (cur.onBreak && !v.onBreak && nb.length === ob.length) v.onBreak = cur.onBreak; // a running break ends only by being finished
  if (cur.autoOut) v.autoOut = true; else delete v.autoOut; // only the server marks an automatic check-out
  if (v.onBreak) v.onBreak = cur.onBreak && nb.length === ob.length ? cur.onBreak : Object.assign({}, v.onBreak, { start: D });
  return v;
}
// distance in metres between two points on Earth
function metres(a, b) {
  const r = x => x * Math.PI / 180, R = 6371e3, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// "only at the office": on the office internet connection, or near the office going by the device's location
function placeRefusal(W, loc, ip) {
  if (W.mode !== 'office') return '';
  const ips = Array.isArray(W.ips) ? W.ips : [];
  if (ip && ips.includes(ip)) return '';
  if (W.lat != null && W.lng != null && loc) {
    const d = metres(loc, { lat: +W.lat, lng: +W.lng }), slack = Math.min(loc.acc || 0, 150);
    if (d <= (+W.radius || 200) + slack) return '';
    return `You’re about ${d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m'} from the office. Check in when you’re there, or ask your team lead.`;
  }
  return W.lat != null ? 'Dude needs your location to check you in. Allow location for this site and try again.' : 'Check-in only works on the office internet connection.';
}
// every task keeps the same shape, whoever saved it (app, AI assistant or an older app version)
const REP = ['day', 'week', 'month'];
function normTask(v, before) {
  v = Object.assign({}, v);
  for (const f of ['labels', 'check', 'files', 'cmts', 'rel', 'log']) if (!Array.isArray(v[f])) v[f] = (before && Array.isArray(before[f])) ? before[f] : [];
  v.rel = v.rel.filter(r => r && ['blocks', 'blocked', 'related'].includes(r.k) && typeof r.id === 'string' && r.id !== v.id).slice(0, 50);
  if (typeof v.title !== 'string') v.title = before ? before.title : 'Untitled';
  if (typeof v.desc !== 'string') v.desc = '';
  if (!(+v.est > 0)) v.est = (before && before.est) || 1;
  if (!(+v.spent >= 0)) v.spent = 0;
  if (v.rep) {
    const r = v.rep;
    if (!r || !REP.includes(r.every) || v.parent) delete v.rep;
    else v.rep = { every: r.every, wd: Math.min(6, Math.max(0, +r.wd || 0)), dom: Math.min(31, Math.max(1, +r.dom || 1)), last: /^\d{4}-\d{2}-\d{2}$/.test(r.last) ? r.last : '' };
  }
  if (v.start != null && !/^[A-Z][a-z]{2} \d{1,2}$/.test(v.start)) delete v.start;
  if (!v.at) { if (before && before.at) v.at = before.at; else if (!before) v.at = Date.now(); }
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
    if (!(st > 0) || !(en >= st) || b.auto) return b; // automatic "away" breaks don't count towards the allowance
    const left = Math.max(0, max - used);
    if (en - st > left) { changed = true; used = max; return Object.assign({}, b, { end: d(st + left), capped: true }); }
    used += en - st; return b;
  });
  let onBreak = a.onBreak, paused = a.paused;
  if (onBreak && !onBreak.auto && t(onBreak.start) > 0) {
    const st = t(onBreak.start), left = Math.max(0, max - used);
    if (now - st >= left) { changed = true; breaks.push(Object.assign({}, onBreak, { end: d(st + left), capped: true })); onBreak = null; paused = []; }
  }
  return changed ? Object.assign({}, a, { breaks, onBreak, paused }) : null;
}
// ---------- automatic attendance: check-out after a full shift, and a break when the person's device goes away ----------
// "seen" is the last time each person's app talked to the server. An open Dude tab syncs every few seconds (about once a
// minute when the tab is in the background), so a long silence means the tab was closed, or the computer slept or its lid
// was shut. Kept in memory: after a restart everyone counts as seen at the restart, so nobody is put on a break by a deploy.
const SEEN = new Map(), BOOT = Date.now();
const seen = uid => Math.max(SEEN.get(C.wsId() + '|' + uid) || 0, BOOT);
const markSeen = uid => SEEN.set(C.wsId() + '|' + uid, Date.now());
const ms = x => (x && typeof x === 'object' && '$d' in x) ? +x.$d : (x ? +new Date(x) : 0);
// settings (Settings → Work hours): autoOut = hours of work after which people are checked out (default: the shift
// length; 0 turns it off); awayMin = minutes without the app before an automatic break (default 5; 0 turns it off)
function shiftOf(uid) {
  const u = uid && item('users/' + uid), list = item('cfg/shifts');
  return (u && u.shift && Array.isArray(list) && list.find(x => x && x.id === u.shift)) || null;
}
function autoRules(uid) {
  const r = item('cfg/R') || {}, sh = shiftOf(uid);
  const hm = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
  let st = hm(r.start || '09:30'), en = hm(r.end || '18:30');
  if (sh) { st = hm(sh.start); en = hm(sh.end); if (st != null && en != null && en <= st) en += 1440; } // a night shift ends the next morning
  const shiftH = st != null && en != null && en > st ? (en - st) / 60 : 9;
  const outH = sh ? (r.autoOut === 0 ? 0 : shiftH) : r.autoOut == null ? shiftH : Math.max(0, +r.autoOut || 0); // people on their own shift go by its length
  const away = r.awayMin == null ? 5 : Math.max(0, +r.awayMin || 0);
  return { outMs: outH * 36e5, awayMs: away * 6e4, outH };
}
function worked(a, at) {
  const br = (Array.isArray(a.breaks) ? a.breaks : []).reduce((s, b) => s + Math.max(0, Math.min(ms(b.end), at) - ms(b.start)), 0);
  const ob = a.onBreak ? Math.max(0, at - ms(a.onBreak.start)) : 0;
  return Math.max(0, at - ms(a.in) - br - ob);
}
// stop or pause the person's running task timers at a given moment; returns the ids that were running
function stopTimers(uid, at, why) {
  const ids = [];
  for (const k of C.keysOf('tasks/')) {
    const t = item(k);
    if (!t || t.a !== uid || !t.since || t.since > at) continue; // a timer started after that moment belongs to a later day
    const v = Object.assign({}, t, { spent: (t.spent || 0) + Math.max(0, at - t.since), since: null, log: (t.log || []).concat([{ t: stampAt(at), x: why }]) });
    put(k, v); ids.push(t.id);
  }
  return ids;
}
function stampAt(at) {
  const tz = item('ws/tz') || 'Asia/Kolkata', d = new Date(at);
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' }).format(d) + ', ' + new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(d);
  } catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}
const clockAt = at => stampAt(at).split(', ').pop();
function tellUser(uid, title, body) {
  const id = 'n' + C.rnd(5);
  put('notifs/' + id, { id, to: uid, at: Date.now(), read: false, kind: 'att', title, body });
}
// The Mac app reports the moment the computer goes to sleep, so the break starts right then instead of after the
// silence above. If the report couldn't be sent in time, the app sends it on waking with the moment it slept.
function deviceAway(uid, at) {
  const now = Date.now();
  at = Math.min(now, +at || now);
  if (now - at > 864e5 || !autoRules(uid).awayMs) return false; // owners can turn automatic breaks off
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: item('ws/tz') || 'Asia/Kolkata' }).format(at), k = 'att/' + day + '|' + uid, a = item(k);
  if (!a || !ms(a.in) || ms(a.in) > at || a.out || a.leave || a.onBreak) return false;
  if ((a.breaks || []).some(b => ms(b.end) >= at)) return false; // they were on a break then, or have been back since
  const paused = stopTimers(uid, at, 'Timer paused: the computer went to sleep');
  put(k, Object.assign({}, a, { onBreak: { type: 'away', start: { $d: at }, auto: true }, paused }));
  tellUser(uid, 'You were put on a break', `Your computer went to sleep at ${clockAt(at)}, so you were put on a break. Click “Resume work” when you’re back.`);
  return true;
}
function sweepAttendance(now = Date.now()) {
  let tz = item('ws/tz') || 'Asia/Kolkata', today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now); } catch (e) { today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now); }
  let n = 0;
  for (const k of C.keysOf('att/')) {
    const a = item(k);
    if (!a || !ms(a.in) || a.out || a.leave) continue;
    const half = a.halfLeave ? 0.5 : 1; // a half-day leave halves the day
    const day = k.slice(4, 14), uid = k.slice(15), u = item('users/' + uid);
    if (!u) continue;
    const R = autoRules(uid);
    let v = null;
    // 1. the person's device has been silent: count their day as ending when it went silent
    const last = seen(uid), away = R.awayMs && !a.onBreak && now - last >= R.awayMs, upTo = away ? last : now;
    // 2. full shift reached (by the time they went silent, or by now): check them out at the exact moment it was reached
    const lim = R.outMs ? R.outMs * half + otHours(uid, day) * 36e5 : 0; // plus any overtime approved for that day
    if (lim && !a.onBreak && worked(a, upTo) >= lim) {
      const at = Math.max(ms(a.in), upTo - (worked(a, upTo) - lim));
      stopTimers(uid, at, `Timer stopped: checked out automatically after ${+(lim / 36e5).toFixed(2)}h of work`);
      v = Object.assign({}, a, { out: { $d: at }, autoOut: true, onBreak: null, paused: [] });
      if (day === today) tellUser(uid, 'You were checked out automatically', `You completed ${+(lim / 36e5).toFixed(2)}h of work${otHours(uid, day) ? ' (including approved overtime)' : ''}, so Dude checked you out at ${clockAt(at)}. Your running task timers were stopped.`);
    } else if (away && day === today) {
      // 3. otherwise put them on a break from the moment the device went away; they resume it themselves
      const paused = stopTimers(uid, last, 'Timer paused: the device went to sleep or Dude was closed');
      v = Object.assign({}, a, { onBreak: { type: 'away', start: { $d: last }, auto: true }, paused });
      tellUser(uid, 'You were put on a break', `Dude didn’t hear from your device after ${clockAt(last)} (tab closed, or the computer slept or was shut), so you were put on a break. Click “Resume work” when you’re back.`);
    } else if (day < today && a.onBreak) {
      // 4. a past day still on a break (they never came back): the day ended when the break started
      const at = ms(a.onBreak.start) || ms(a.in);
      v = Object.assign({}, a, { out: { $d: at }, autoOut: true, onBreak: null, paused: [] });
    } else if (day < today && !a.onBreak) {
      // 5. a past day left open: close it when the device went silent, and never later than a full shift
      const br = (Array.isArray(a.breaks) ? a.breaks : []).reduce((s, b) => s + Math.max(0, ms(b.end) - ms(b.start)), 0);
      const at = Math.max(ms(a.in), Math.min(upTo, ms(a.in) + (R.outMs || 9 * 36e5) * half + otHours(uid, day) * 36e5 + br));
      stopTimers(uid, at, 'Timer stopped: the day was closed automatically');
      v = Object.assign({}, a, { out: { $d: at }, autoOut: true, paused: [] });
    }
    if (v) { put(k, v); n++; }
  }
  return n;
}

// ---------- overtime and leave requests ----------
// a person asks; their manager decides: the nearest team lead (or owner) above them in the reporting line. Owners can
// decide any request, so nothing gets stuck while a team lead is away. Owners don't ask anyone.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function todayKey(now = Date.now()) {
  const tz = item('ws/tz') || 'Asia/Kolkata';
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now); } catch (e) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now); }
}
const addDays = (key, n) => { const d = new Date(key + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
function approverOf(u) {
  for (const id of C.chainUp(u)) { const b = item('users/' + id); if (b && b.status === 'Active' && b.role !== 'Member') return b; }
  return null;
}
const mayDecide = (u, req) => {
  const who = item('users/' + req.by);
  return !!who && u.id !== who.id && (u.role === 'Owner' || (u.role === 'Lead' && C.isUnder(u.id, who)));
};
const daysOf = r => { const out = []; for (let d = r.from; d <= r.to && out.length < 62; d = addDays(d, 1)) out.push(d); return out; };
function workingDayKey(key) {
  const days = item('ws/days'), hol = item('cfg/hol') || [], list = Array.isArray(days) && days.length ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  if (!list.includes(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(key + 'T12:00:00Z').getUTCDay()])) return false;
  return !(Array.isArray(hol) && hol.some(h => h && h.d === key));
}
const LEAVE_DEF = [{ k: 'casual', n: 'Casual leave', days: 12 }, { k: 'sick', n: 'Sick leave', days: 6 }, { k: 'unpaid', n: 'Unpaid leave', days: 0 }];
const leaveTypes = () => { const c = item('cfg/leave'); return c && Array.isArray(c.types) && c.types.length ? c.types : LEAVE_DEF; };
// working days a leave request takes (a half day counts as 0.5)
const leaveDays = r => r.half ? 0.5 : daysOf(r).filter(workingDayKey).length;
// days of one leave type a person has used or asked for in a year
const leaveUsed = (uid, type, year, skip) => reqsOf(uid, x => x.kind === 'leave' && x.id !== skip && (x.type || leaveTypes()[0].k) === type && (x.status === 'approved' || x.status === 'pending') && String(x.from).slice(0, 4) === year).reduce((s, x) => s + (x.days != null ? x.days : leaveDays(x)), 0);
// a moment in the workspace's time zone, from a day and a clock time
function tzMoment(day, hm) {
  const tz = item('ws/tz') || 'Asia/Kolkata', [y, mo, d] = day.split('-').map(Number), [h, mi] = hm.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = x => { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(x).reduce((o, q) => (o[q.type] = q.value, o), {}); return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - x; };
  return guess - off(guess - off(guess));
}
const reqsOf = (uid, pred) => C.keysOf('req/').map(k => item(k)).filter(r => r && r.by === uid && (!pred || pred(r)));
// approved overtime hours for one person on one day
const otHours = (uid, day) => reqsOf(uid, r => r.kind === 'ot' && r.status === 'approved' && r.day === day).reduce((s, r) => s + (+r.hours || 0), 0);
// checks a new request and fills in what the server decides; returns the request to save or a reason it was refused
function newRequest(u, v) {
  if (!v || typeof v !== 'object') return 'bad';
  if (u.role === 'Owner') return 'Owners don’t need to ask anyone.';
  const boss = approverOf(u);
  if (!boss) return 'There’s nobody to approve this yet. Ask the owner to set up your department.';
  const today = todayKey(), reason = C.clean(v.reason, 500);
  const r = { id: v.id, kind: v.kind, by: u.id, boss: boss.id, status: 'pending', at: Date.now(), reason };
  const open = x => x.status === 'pending' || x.status === 'approved';
  if (v.kind === 'ot') {
    if (!DAY.test(v.day) || v.day < today || v.day > addDays(today, 60)) return 'Pick today or a day in the next two months.';
    const h = Math.round((+v.hours || 0) * 2) / 2;
    if (!(h >= 0.5 && h <= 8)) return 'Overtime can be from 30 minutes to 8 hours.';
    if (reqsOf(u.id, x => x.kind === 'ot' && x.day === v.day && open(x)).length) return 'You already asked for overtime on that day.';
    Object.assign(r, { day: v.day, hours: h });
  } else if (v.kind === 'leave') {
    if (!DAY.test(v.from) || !DAY.test(v.to) || v.to < v.from) return 'Pick the first and last day of your leave.';
    if (v.from < addDays(today, -30) || v.to > addDays(today, 365)) return 'Leave can start up to 30 days back and up to a year ahead.';
    if (daysOf({ from: v.from, to: v.to }).length > 60) return 'Leave can be up to 60 days at a time.';
    if (!daysOf({ from: v.from, to: v.to }).some(workingDayKey)) return 'Those days are already holidays or days off.';
    if (reqsOf(u.id, x => x.kind === 'leave' && open(x) && !(x.to < v.from || x.from > v.to)).length) return 'You already asked for leave on some of those days.';
    const T = leaveTypes(), type = T.find(t => t.k === v.type) || T[0], half = !!v.half && v.from === v.to;
    Object.assign(r, { from: v.from, to: v.to, type: type.k, half });
    r.days = leaveDays(r);
    if (+type.days > 0) {
      const left = +type.days - leaveUsed(u.id, type.k, v.from.slice(0, 4));
      if (r.days > left) return left > 0 ? `You have ${left} day${left === 1 ? '' : 's'} of ${type.n.toLowerCase()} left in ${v.from.slice(0, 4)}. Ask for fewer days or pick another type.` : `You’ve used all your ${type.n.toLowerCase()} for ${v.from.slice(0, 4)}. Pick another type.`;
    }
  } else if (v.kind === 'fix') {
    const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!DAY.test(v.day) || v.day > today || v.day < addDays(today, -31)) return 'Pick a day in the last month.';
    if (!HM.test(v.in) || (v.out && !HM.test(v.out))) return 'Enter the times as hours and minutes.';
    if (v.out && v.out <= v.in) return 'The check-out time has to be after the check-in time.';
    if (!C.clean(v.reason, 500)) return 'Say what went wrong, so your team lead can check it.';
    if (reqsOf(u.id, x => x.kind === 'fix' && x.day === v.day && x.status === 'pending').length) return 'You already asked to fix that day.';
    Object.assign(r, { day: v.day, in: v.in, out: v.out || '' });
  } else return 'bad';
  return r;
}
function notifyReq(to, title, body) {
  const id = 'n' + C.rnd(5);
  put('notifs/' + id, { id, to, at: Date.now(), read: false, kind: 'req', title, body, link: '#requests' });
}
const fmtDay = key => new Date(key + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const reqWhat = r => r.kind === 'ot' ? `${r.hours}h of overtime on ${fmtDay(r.day)}` : r.kind === 'fix' ? `an attendance fix on ${fmtDay(r.day)} (in ${r.in}${r.out ? ', out ' + r.out : ''})` : `${r.half ? 'a half day of ' : ''}${((leaveTypes().find(t => t.k === r.type) || {}).n || 'leave').toLowerCase()} ${r.from === r.to ? 'on ' + fmtDay(r.from) : `from ${fmtDay(r.from)} to ${fmtDay(r.to)}`}`;
// what an approval does to attendance
function applyApproval(r, undo) {
  if (r.kind === 'leave') {
    for (const d of daysOf(r)) {
      if (!workingDayKey(d)) continue;
      const k = `att/${d}|${r.by}`, a = item(k) || null;
      const f = r.half ? 'halfLeave' : 'leave';
      if (!undo) { if (a && a.in && !r.half) continue; put(k, Object.assign({ breaks: [], onBreak: null, paused: [] }, a || {}, { [f]: { req: r.id, type: r.type } })); }
      else if (a && a[f] && a[f].req === r.id) { const v = Object.assign({}, a); delete v[f]; put(k, v); }
    }
  } else if (r.kind === 'fix' && !undo) {
    // the team lead agreed the times: they replace that day's check-in and check-out
    const k = `att/${r.day}|${r.by}`, a = item(k) || { breaks: [], onBreak: null, paused: [] };
    const tin = tzMoment(r.day, r.in), tout = r.out ? tzMoment(r.day, r.out) : null, past = r.day < todayKey();
    const v = Object.assign({}, a, { in: { $d: tin }, fixed: { req: r.id } });
    if (tout) { v.out = { $d: tout }; v.onBreak = null; v.paused = []; } else if (past && !a.out) v.out = { $d: tin + autoRules(r.by).outMs };
    delete v.autoOut; delete v.leave;
    v.breaks = (a.breaks || []).filter(b => ms(b.start) >= tin && (!tout || ms(b.end || b.start) <= tout));
    put(k, v);
  } else if (r.kind === 'ot' && !undo && r.day === todayKey()) {
    // approved after the person was already checked out automatically today: open the day again. The time between the
    // check-out and now stays unpaid (a break), and the normal rules check them out again at the new end.
    const k = `att/${r.day}|${r.by}`, a = item(k);
    if (a && a.autoOut && a.out) {
      const out = ms(a.out), now = Date.now();
      const v = Object.assign({}, a, { out: null, autoOut: false, breaks: (a.breaks || []).concat(now - out > 6e4 ? [{ type: 'away', start: { $d: out }, end: { $d: now }, auto: true }] : []) });
      delete v.autoOut; put(k, v);
    }
  }
}

function sweepBreaks() {
  for (const w of C.WS.values()) {
    if (!C.enter(w.id)) continue;
    let n = 0;
    for (const k of C.keysOf('att/')) { const a = item(k); if (a && a.onBreak) { const v = capBreaks(a); if (v) { put(k, v); n++; } } }
    try { n += sweepAttendance(); } catch (e) { console.error('attendance check failed:', e.message); }
    if (n) save();
  }
}
setInterval(() => { try { C.run(sweepBreaks); } catch (e) { console.error('break check failed:', e.message); } }, +process.env.DUDE_SWEEP_MS || 30e3).unref();
// repeating tasks: check every 10 minutes, company by company
function runRecurring() { for (const w of C.WS.values()) { try { C.run(() => { if (C.enter(w.id)) TASKS.spawnRecurring(); }); } catch (e) { console.error('repeating tasks failed for', w.id, e.message); } } }
setInterval(runRecurring, 6e5).unref(); setTimeout(runRecurring, 5e3).unref();

let WHY = ''; // why the last change was refused, in words for the person
let REQ_IP = ''; // the address the current request came from
function applyChange(u, c) {
  WHY = '';
  const k = String(c.k || '');
  // department names are typed by people ("Sales Department", "R&D"), so they may hold spaces and punctuation
  if (!/^[a-z]+\/[\w.|:@-]{1,120}$/.test(k) && !/^depts\/[^\x00-\x1f<>"\/\\]{1,40}$/.test(k)) return false;
  if (!/^(users|squads|invites|joinreq|tasks|notifs|acts|plan|depts|proj|req|tpl|ann|pm|seq|ws|cfg|att)\//.test(k)) return false; // only the app's own collections, never a made-up key
  if (!c.del && (c.v === undefined || JSON.stringify(c.v).length > 400000)) return false;
  const ok = mayWrite(u, k, c.v, !!c.del);
  if (!ok) return false;
  let v = c.del ? c.v : C.scrub(c.v);
  // an item's own id must match its key, so ids are always plain letters and numbers
  if (v && typeof v === 'object' && !Array.isArray(v) && 'id' in v && /^(tasks|users|squads|invites|joinreq|notifs|acts|plan|req|tpl|ann)\//.test(k)) v.id = k.slice(k.indexOf('/') + 1);
  const before = item(k);
  if (k.startsWith('tasks/') && v && typeof v === 'object' && !c.del) v = normTask(v, before);
  if (ok === 'att-self') { v = attSelf(before, v, k, u); if (typeof v === 'string') { WHY = v; return false; } if (!v) return false; }
  if (ok === 'notif-new') v = Object.assign({}, v, { from: u.id, read: false });
  if (ok === 'req-new') { v = newRequest(u, v); if (typeof v === 'string') { WHY = v === 'bad' ? '' : v; return false; } notifyReq(v.boss, `${u.name.split(' ')[0]} asked for ${{ ot: 'overtime', leave: 'leave', fix: 'an attendance fix' }[v.kind]}`, `${reqWhat(v)}${v.reason ? ' · ' + v.reason : ''}. Approve or decline it in Requests.`); }
  if (ok === 'req-cancel') v = Object.assign({}, before, { status: 'canceled', doneAt: Date.now() });
  if (ok === 'req-decide') {
    v = Object.assign({}, before, { status: v.status, doneBy: u.id, doneAt: Date.now(), note: C.clean(v.note, 300) });
    applyApproval(v, v.status !== 'approved');
    const word = { approved: 'approved', declined: 'declined', canceled: 'canceled' }[v.status];
    notifyReq(v.by, `Your ${{ ot: 'overtime', leave: 'leave', fix: 'attendance fix' }[v.kind]} was ${word}`, `${u.name} ${word} your request for ${reqWhat(v)}.${v.note ? ' “' + v.note + '”' : ''}`);
  }
  if (ok === 'notif-edit') v = Object.assign({}, before, { read: !!v.read }); // only the read mark changes
  if (ok === 'ann-new' || ok === 'ann-edit') {
    const title = C.clean(v.title, 120), body = C.clean(v.body, 2000), to = v.to === 'all' || teamNames().includes(v.to) ? v.to : null;
    if (!title || !to) { WHY = 'Give the announcement a title and choose who it’s for.'; return false; }
    v = ok === 'ann-new' ? { id: v.id, title, body, to, by: u.id, at: Date.now(), reads: {} } : Object.assign({}, before, { title, body, reads: Object.assign({}, before.reads || {}, (v.reads || {})[u.id] && !(before.reads || {})[u.id] ? { [u.id]: Date.now() } : {}) });
  }
  if (ok === 'ann-read') {
    const reads = Object.assign({}, before.reads || {});
    if (v.reads && v.reads[u.id] && !reads[u.id]) reads[u.id] = Date.now();
    v = Object.assign({}, before, { reads });
  }
  if (ok === 'self' || ok === 'lead-edit' || ok === 'keep-owner') {
    v = Object.assign({}, v);
    for (const f of ['id', 'role', 'status', 'email', 'shift', 'cal']) v[f] = before[f]; // shifts are set by owners; calendar links by the server // own profile yes; access, status and sign-in email no
    // only owners, and a team lead for a member of their own department, grant Reports/People; nobody grants it to themselves
    if (!(ok === 'lead-edit' && before.role === 'Member' && (before.team === u.team || before.reports === u.id))) { v.canReports = before.canReports; v.canPeople = before.canPeople; }
    if (ok === 'self') v.team = before.team;
    if (ok === 'lead-edit') v.team = before.team; // only owners move people between departments
    // who reports to whom: owners change anyone; team leads arrange the members of their own department
    if ((v.reports || '') !== (before.reports || '')) {
      const okLead = ok === 'lead-edit' && before.role === 'Member' && before.team === u.team;
      if (!okLead) v.reports = before.reports || '';
    }
    if (ok === 'keep-owner') v.role = 'Owner';
  }
  if (k.startsWith('users/')) {
    v.canReports = !!v.canReports; v.canPeople = !!v.canPeople; // always a clean boolean
    // "reports to" must point at an active team lead or owner, never at themselves
    if (v.reports) { const boss = item('users/' + v.reports); if (!C.validBoss(v, boss) || C.isUnder(v.id, boss)) v.reports = ''; } // same department only, and no loops
    if (v.status !== 'Active') C.endSessionsOf(v.id);
    if (before && before.email !== v.email) {
      const e = String(v.email || '').toLowerCase();
      if (!validEmail(e) || (C.DIR.emails[e] && C.DIR.emails[e] !== C.wsId())) v.email = before.email; // taken by another workspace
      else if (userByEmail(e) && userByEmail(e).id !== v.id) v.email = before.email;
      else { delete C.DIR.emails[before.email]; C.DIR.emails[e] = C.wsId(); v.email = e; C.saveDir(); }
    }
  }
  if (ok === 'ann-new') for (const x of users()) if (x.status === 'Active' && x.id !== u.id && annFor(x, v)) { const id = 'n' + C.rnd(5); put('notifs/' + id, { id, to: x.id, from: u.id, at: Date.now(), read: false, kind: 'ann', title: `${firstName(u)}: ${v.title}`, body: v.body.slice(0, 200), link: '#dashboard' }); }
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

// ---------- client page: /p/<link> shows one project's progress, read-only, with no names or times ----------
function clientPage(res, token) {
  const html = (code, body) => { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" }); res.end(body); };
  const gone = () => html(404, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link not found</title><body style="font:16px system-ui;padding:40px;color:#222"><h1 style="font-size:22px">This link isn’t active</h1><p>Ask the team that sent it for a new one.</p>`);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return gone();
  let found = null;
  C.run(() => {
    for (const w of C.WS.values()) {
      if (!C.enter(w.id)) continue;
      for (const k of C.keysOf('pm/')) {
        const pm = item(k);
        if (!pm || !pm.share || pm.share.on !== true || pm.share.t !== token) continue;
        const key = k.slice(3), ts = C.keysOf('tasks/').map(x => item(x)).filter(t => t && t.p === key && t.s !== 'canceled' && !t.parent);
        found = { tz: item('ws/tz') || 'Asia/Kolkata', ws: C.wsName(), name: item('proj/' + key) || key, desc: pm.desc || '', due: pm.due || '', ms: Array.isArray(pm.ms) ? pm.ms : [], ts };
      }
      if (found) break;
    }
  });
  if (!found) return gone();
  const e = P.esc, ST = { backlog: 'Planned', todo: 'To do', progress: 'In progress', review: 'In review', done: 'Done' };
  const done = found.ts.filter(t => t.s === 'done').length, pct = found.ts.length ? Math.round(done / found.ts.length * 100) : 0;
  const msRow = m => { const mt = found.ts.filter(t => t.ms === m.id), md = mt.filter(t => t.s === 'done').length, all = m.done || (mt.length && md === mt.length);
    return `<li><span class="dot ${all ? 'ok' : ''}"></span><b>${e(m.n)}</b><span class="mut">${m.due ? ' · ' + e(new Date(m.due + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })) : ''}${mt.length ? ` · ${md} of ${mt.length} done` : ''}</span></li>`; };
  const order = ['progress', 'review', 'todo', 'backlog', 'done'];
  const rows = found.ts.slice().sort((a, b) => order.indexOf(a.s) - order.indexOf(b.s)).map(t => `<tr><td>${e(t.title)}</td><td><span class="st s-${t.s}">${ST[t.s] || e(t.s)}</span></td><td class="mut">${t.due && t.due !== 'No date' ? e(t.due) : ''}</td></tr>`).join('');
  html(200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${e(found.name)} · progress</title>
<style>body{margin:0;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#f6f6f4;color:#18181b}main{max-width:820px;margin:0 auto;padding:36px 20px 60px}
.k{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#71717a}h1{font-size:28px;margin:6px 0 4px}.mut{color:#71717a}.card{background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:20px;margin-top:18px}
.bar{height:10px;border-radius:99px;background:#eeeeec;overflow:hidden;margin-top:10px}.bar i{display:block;height:100%;background:#18181b;border-radius:99px}ul{list-style:none;padding:0;margin:8px 0 0}li{padding:7px 0;border-top:1px solid #f0f0ee;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}li:first-child{border:0}
.dot{width:9px;height:9px;border-radius:50%;border:2px solid #a1a1aa;flex:none;transform:translateY(1px)}.dot.ok{background:#16a34a;border-color:#16a34a}table{width:100%;border-collapse:collapse;margin-top:6px}td{padding:9px 6px;border-top:1px solid #f0f0ee;vertical-align:top}tr:first-child td{border:0}
.st{font-size:12.5px;padding:2px 9px;border-radius:99px;background:#f4f4f5;white-space:nowrap}.s-done{background:#dcfce7;color:#166534}.s-progress{background:#e0e7ff;color:#3730a3}.s-review{background:#fef3c7;color:#92400e}footer{margin-top:26px;font-size:12.5px;color:#a1a1aa}</style></head>
<body><main><div class="k">${e(found.ws)} · project progress</div><h1>${e(found.name)}</h1>${found.desc ? `<p class="mut" style="margin:0">${e(found.desc)}</p>` : ''}
<div class="card"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><b>${pct}% complete</b><span class="mut">${done} of ${found.ts.length} tasks done${found.due ? ' · due ' + e(found.due) : ''}</span></div><div class="bar"><i style="width:${pct}%"></i></div></div>
${found.ms.length ? `<div class="card"><b>Milestones</b><ul>${found.ms.map(msRow).join('')}</ul></div>` : ''}
<div class="card"><b>Tasks</b>${rows ? `<table>${rows}</table>` : '<p class="mut">No tasks yet.</p>'}</div>
<footer>Updated ${e(new Date().toLocaleString('en-GB', { timeZone: found.tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}. Read-only page shared by ${e(found.ws)}.</footer></main></body></html>`);
}

// ---------- time log, audit log, daily digest, weekly report, calendar feed, insights ----------
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// task due dates are stored as "Dec 22": find the year that puts it closest to today
function dueKey(due, today) {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(due || ''); if (!m || MONS.indexOf(m[1]) < 0) return '';
  const mk = y => `${y}-${String(MONS.indexOf(m[1]) + 1).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
  const y = +today.slice(0, 4), k = mk(y), diff = (Date.parse(k) - Date.parse(today)) / 864e5;
  return diff > 200 ? mk(y - 1) : diff < -200 ? mk(y + 1) : k;
}
const isOpenTask = t => t && !['done', 'canceled'].includes(t.s);
const hrs = n => { const h = n / 36e5; return h >= 10 ? Math.round(h) + 'h' : (Math.round(h * 10) / 10) + 'h'; };
const firstName = u => ((u && u.name) || 'Someone').split(' ')[0];
// email preferences live on the person (Settings → Notifications); unset means the default
const wantMail = (u, k, def) => { const v = u && u.nm && u.nm[k + ':email']; return v === undefined || v === null ? def : !!v; };
function wsClock(now = Date.now()) {
  const tz = item('ws/tz') || 'Asia/Kolkata';
  try { return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now); } catch (e) { return '00:00'; }
}
const weekdayOf = key => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(key + 'T12:00:00Z').getUTCDay()];

// every change to a task's time is written down per day, project and person, so time can be reported for any period
// (the task only keeps a running total). Every saved change is also appended to the workspace's audit log.
const AUDIT_DIR = path.join(C.DATA_DIR, 'audit');
const AUDIT_SKIP = /^(notifs|seq)\//;
let auditBuf = new Map();
function auditFlush() {
  if (!auditBuf.size) return;
  const b = auditBuf; auditBuf = new Map();
  try { fs.mkdirSync(AUDIT_DIR, { recursive: true }); for (const [f, lines] of b) fs.appendFileSync(path.join(AUDIT_DIR, f), lines.join('')); } catch (e) { console.error('audit log write failed:', e.message); }
}
setInterval(auditFlush, 2000).unref();
process.on('exit', auditFlush);
C.onPut((k, before, v, del) => {
  const ws = C.wsId(); if (!ws) return;
  const by = C.ctx().by || 'system';
  if (k.startsWith('tasks/') && before && v) {
    const d = (+v.spent || 0) - (+before.spent || 0);
    if (d > 0 && d < 7 * 864e5) {
      const day = todayKey(), L = (C.D().tlog = C.D().tlog || {}), P = (L[day] = L[day] || {}), row = (P[v.p] = P[v.p] || {}), who = v.a || by;
      row[who] = (row[who] || 0) + d;
      const keys = Object.keys(L); if (keys.length > 430) for (const old of keys.sort().slice(0, keys.length - 430)) delete L[old];
    }
  }
  if (AUDIT_SKIP.test(k)) return;
  const op = del ? 'del' : before == null ? 'add' : 'edit';
  let f = [];
  if (op === 'edit' && before && typeof before === 'object' && v && typeof v === 'object') f = [...new Set([...Object.keys(before), ...Object.keys(v)])].filter(x => !same(before[x], v[x])).slice(0, 12);
  if (op === 'edit' && same(before, v)) return; // saved again without a change
  const file = `${ws}-${new Date().toISOString().slice(0, 7)}.jsonl`;
  if (!auditBuf.has(file)) auditBuf.set(file, []);
  auditBuf.get(file).push(JSON.stringify({ t: Date.now(), by, k, op, f }) + '\n');
});
function readAudit(ws, month, max = 2000) {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  auditFlush();
  let txt = ''; try { txt = fs.readFileSync(path.join(AUDIT_DIR, `${ws}-${month}.jsonl`), 'utf8'); } catch (e) { return []; }
  const lines = txt.split('\n').filter(Boolean), out = [];
  for (let i = lines.length - 1; i >= 0 && out.length < max; i--) { try { out.push(JSON.parse(lines[i])); } catch (e) {} }
  return out;
}

// what each person should see first thing in the morning
function digestFor(u, today) {
  const vis = C.keysOf('tasks/').map(k => item(k)).filter(t => t && C.canSeeTask(u, t));
  const mine = vis.filter(t => t.a === u.id && isOpenTask(t));
  const overdue = mine.filter(t => { const d = dueKey(t.due, today); return d && d < today; });
  const dueToday = mine.filter(t => dueKey(t.due, today) === today);
  const going = mine.filter(t => t.s === 'progress' && !overdue.includes(t) && !dueToday.includes(t));
  const review = vis.filter(t => t.s === 'review' && t.a !== u.id && TASKS.maySignOff(u, t) && (t.by === u.id || u.role !== 'Member'));
  const asks = C.keysOf('req/').map(k => item(k)).filter(r => r && r.status === 'pending' && mayDecide(u, r));
  const anns = C.keysOf('ann/').map(k => item(k)).filter(a => a && annFor(u, a) && a.by !== u.id && !(a.reads || {})[u.id]);
  const n = overdue.length + dueToday.length + going.length + review.length + asks.length + anns.length;
  if (!n) return null;
  const li = t => `<li><b>${P.esc(t.id)}</b> ${P.esc(t.title)}${t.due && t.due !== 'No date' ? ` <span style="color:#888">· due ${P.esc(t.due)}</span>` : ''}</li>`;
  const sec = (title, arr, fn) => arr.length ? `<p style="margin:16px 0 4px"><b>${title}</b></p><ul style="margin:0;padding-left:18px">${arr.slice(0, 12).map(fn).join('')}${arr.length > 12 ? `<li>and ${arr.length - 12} more</li>` : ''}</ul>` : '';
  const html = `<p>Good morning, ${P.esc(firstName(u))}. Here’s your day.</p>`
    + sec('Overdue', overdue, li) + sec('Due today', dueToday, li) + sec('In progress', going, li)
    + sec('Waiting for your sign-off', review, li)
    + sec('Requests waiting for you', asks, r => `<li>${P.esc((item('users/' + r.by) || {}).name || 'Someone')}: ${P.esc(reqWhat(r))}</li>`)
    + sec('Announcements', anns, a => `<li><b>${P.esc(a.title)}</b></li>`);
  const text = [`Good morning, ${firstName(u)}.`, overdue.length && `${overdue.length} overdue`, dueToday.length && `${dueToday.length} due today`, review.length && `${review.length} waiting for your sign-off`, asks.length && `${asks.length} requests waiting for you`].filter(Boolean).join('\n');
  return { to: u.email, subject: `Your day: ${[overdue.length && overdue.length + ' overdue', dueToday.length && dueToday.length + ' due today', going.length && going.length + ' in progress'].filter(Boolean).join(', ') || 'what’s waiting for you'}`, title: 'Your day in Dude', html, text, button: ['Open Dude', (PUBLIC_URL || '') + '/#dashboard'] };
}
// a team lead's end-of-day summary of their people
function summaryFor(u, today) {
  const ppl = users().filter(x => x.status === 'Active' && x.id !== u.id && (u.role === 'Owner' ? x.role !== 'Owner' : C.isUnder(u.id, x)));
  if (!ppl.length) return null;
  const now = Date.now(), rows = [], absent = [], leave = [];
  for (const x of ppl) {
    const a = item(`att/${today}|${x.id}`);
    if (a && a.leave) { leave.push(x); continue; }
    if (!a || !ms(a.in)) { if (!(a && a.halfLeave)) absent.push(x); continue; }
    const done = C.keysOf('tasks/').map(k => item(k)).filter(t => t && t.a === x.id && t.s === 'done' && t.doneAt && todayKey(t.doneAt) === today).length;
    rows.push(`<tr><td style="padding:4px 10px 4px 0">${P.esc(x.name)}</td><td style="padding:4px 10px 4px 0">${clockAt(ms(a.in))}${a.out ? '–' + clockAt(ms(a.out)) : ' (still in)'}</td><td style="padding:4px 10px 4px 0">${hrs(worked(a, a.out ? ms(a.out) : now))}</td><td style="padding:4px 0">${done} done</td></tr>`);
  }
  const overdue = C.keysOf('tasks/').map(k => item(k)).filter(t => isOpenTask(t) && ppl.some(x => x.id === t.a) && (d => d && d < today)(dueKey(t.due, today)));
  const html = `<p>Here’s how your team’s day went.</p>${rows.length ? `<table style="border-collapse:collapse;font-size:14px">${rows.join('')}</table>` : '<p>Nobody checked in today.</p>'}`
    + (absent.length ? `<p><b>Didn’t check in:</b> ${absent.map(x => P.esc(x.name)).join(', ')}</p>` : '')
    + (leave.length ? `<p><b>On leave:</b> ${leave.map(x => P.esc(x.name)).join(', ')}</p>` : '')
    + (overdue.length ? `<p><b>${overdue.length} overdue task${overdue.length === 1 ? '' : 's'}</b> in your team.</p>` : '');
  return { to: u.email, subject: `Team summary: ${rows.length} of ${ppl.length} checked in today`, title: 'Your team today', html, text: `${rows.length} of ${ppl.length} checked in today.`, button: ['Open Dude', (PUBLIC_URL || '') + '/#attendance'] };
}
// people whose hours look unhealthy over the last two weeks
function careList(viewer, today) {
  const out = [], days = []; for (let i = 14; i >= 1; i--) days.push(addDays(today, -i));
  for (const x of users()) {
    if (x.status !== 'Active' || x.id === viewer.id || !(viewer.role === 'Owner' || C.isUnder(viewer.id, x))) continue;
    const shift = (autoRules(x.id).outH || 9) * 36e5;
    let n = 0, total = 0, long = 0, noBreak = 0, off = 0, streak = 0, best = 0;
    for (const d of days) {
      const a = item(`att/${d}|${x.id}`);
      if (!a || !ms(a.in)) { streak = 0; continue; }
      const w = worked(a, a.out ? ms(a.out) : ms(a.in) + shift);
      n++; total += w; streak++; best = Math.max(best, streak);
      if (w > shift + 90 * 6e4) long++;
      if (w > 6 * 36e5 && !(a.breaks || []).some(b => !b.auto)) noBreak++;
      if (!workingDayKey(d)) off++;
    }
    if (!n) continue;
    const avg = total / n, why = [];
    if (long >= 3) why.push(`${long} days well over their shift`);
    if (avg > shift + 36e5) why.push(`averaging ${hrs(avg)} a day`);
    if (noBreak >= 3) why.push(`${noBreak} long days without a break`);
    if (best >= 7) why.push(`${best} days in a row without a day off`);
    if (off >= 2) why.push(`worked ${off} days off or holidays`);
    if (why.length) out.push({ id: x.id, name: x.name, why, avg: Math.round(avg / 6e4), days: n });
  }
  return out.sort((a, b) => b.why.length - a.why.length || b.avg - a.avg);
}
// time spent per project and person between two days (both included), from the time log
function timeReport(viewer, from, to) {
  const L = C.D().tlog || {}, rows = {};
  for (const [day, P2] of Object.entries(L)) {
    if (day < from || day > to) continue;
    for (const [p, ppl] of Object.entries(P2)) {
      if (!C.canSeeProj(viewer, p)) continue;
      for (const [uid, n] of Object.entries(ppl)) {
        if (viewer.role === 'Member' && uid !== viewer.id) continue;
        const r = (rows[p + '|' + uid] = rows[p + '|' + uid] || { p, uid, ms: 0 }); r.ms += n;
      }
    }
  }
  return Object.values(rows);
}
// the owner's Monday email: last week at a glance
function weeklyFor(u, today) {
  const from = addDays(today, -7), to = addDays(today, -1), inWeek = at => { const d = at && todayKey(at); return d && d >= from && d <= to; };
  const all = C.keysOf('tasks/').map(k => item(k)).filter(Boolean);
  const done = all.filter(t => t.s === 'done' && inWeek(t.doneAt)), made = all.filter(t => inWeek(t.at || t.created));
  const overdue = all.filter(t => isOpenTask(t) && (d => d && d < today)(dueKey(t.due, today)));
  const by = {}; for (const t of done) by[t.a] = (by[t.a] || 0) + 1;
  const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => `${P.esc((item('users/' + id) || {}).name || 'Someone')} (${n})`);
  let work = 0, late = 0, leaveDaysN = 0;
  const R = item('cfg/R') || {}, start = R.start || '09:30';
  for (const k of C.keysOf('att/')) {
    const d = k.slice(4, 14); if (d < from || d > to) continue;
    const a = item(k); if (!a) continue;
    if (a.leave) { leaveDaysN++; continue; }
    if (ms(a.in)) { work += worked(a, a.out ? ms(a.out) : ms(a.in) + 9 * 36e5); if (clockAt(ms(a.in)) > start) late++; }
  }
  const time = timeReport(u, from, to), perP = {}; for (const r of time) perP[r.p] = (perP[r.p] || 0) + r.ms;
  const projRows = Object.entries(perP).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([p, n]) => `<li>${P.esc(item('proj/' + p) || p)}: ${hrs(n)}</li>`).join('');
  const care = careList(u, today), asks = C.keysOf('req/').map(k => item(k)).filter(r => r && r.status === 'pending');
  const html = `<p>Last week (${fmtDay(from)} – ${fmtDay(to)}) at ${P.esc(C.wsName())}:</p><ul style="padding-left:18px">`
    + `<li><b>${done.length}</b> task${done.length === 1 ? '' : 's'} finished, ${made.length} new</li>`
    + `<li><b>${overdue.length}</b> overdue now</li>`
    + `<li><b>${hrs(work)}</b> worked in total${late ? `, ${late} late check-in${late === 1 ? '' : 's'}` : ''}${leaveDaysN ? `, ${leaveDaysN} day${leaveDaysN === 1 ? '' : 's'} of leave` : ''}</li>`
    + (asks.length ? `<li><b>${asks.length}</b> request${asks.length === 1 ? '' : 's'} still waiting for a decision</li>` : '') + '</ul>'
    + (top.length ? `<p><b>Finished the most:</b> ${top.join(', ')}</p>` : '')
    + (projRows ? `<p style="margin-bottom:4px"><b>Time by project</b></p><ul style="margin-top:0;padding-left:18px">${projRows}</ul>` : '')
    + (care.length ? `<p style="margin-bottom:4px"><b>People to check on</b></p><ul style="margin-top:0;padding-left:18px">${care.slice(0, 6).map(c => `<li>${P.esc(c.name)}: ${P.esc(c.why.join(', '))}</li>`).join('')}</ul>` : '');
  return { to: u.email, subject: `Your week at ${C.wsName()}: ${done.length} done, ${overdue.length} overdue`, title: 'Last week at a glance', html, text: `${done.length} tasks finished, ${overdue.length} overdue, ${hrs(work)} worked.`, button: ['Open reports', (PUBLIC_URL || '') + '/#reports'] };
}
// which emails go out now for this workspace. Each one goes once a day (the weekly one once a week), and only in its
// time window, so a restart never sends yesterday's digest late.
function dueJobs(today, clock) {
  const J = (C.D().jobs = C.D().jobs || {}), out = [], work = workingDayKey(today);
  if (work && clock >= '09:00' && clock < '12:00' && J.am !== today) { J.am = today; out.push('am'); }
  if (work && clock >= '18:30' && clock < '22:00' && J.pm !== today) { J.pm = today; out.push('pm'); }
  if (weekdayOf(today) === 'Mon' && clock >= '09:00' && clock < '13:00' && J.wk !== today) { J.wk = today; out.push('wk'); }
  return out;
}
function buildMails(kind, today) {
  const out = [];
  for (const u of users()) {
    if (u.status !== 'Active' || !u.email) continue;
    let m = null;
    if (kind === 'am' && wantMail(u, 'digest', true)) m = digestFor(u, today);
    if (kind === 'pm' && u.role !== 'Member' && wantMail(u, 'summary', true)) m = summaryFor(u, today);
    if (kind === 'wk' && u.role === 'Owner' && wantMail(u, 'weekly', true)) m = weeklyFor(u, today);
    if (m) out.push(m);
  }
  return out;
}
function runJobs() {
  for (const w of C.WS.values()) {
    try {
      C.run(() => {
        if (!C.enter(w.id)) return;
        const today = todayKey(), kinds = dueJobs(today, wsClock());
        if (!kinds.length) return;
        save();
        if (!mail.ready()) return;
        for (const kind of kinds) for (const m of buildMails(kind, today)) mail.send(m).catch(e => console.error('digest email failed:', e.message));
      });
    } catch (e) { console.error('email jobs failed for', w.id, e.message); }
  }
}
setInterval(runJobs, 5 * 6e4).unref(); setTimeout(runJobs, 15e3).unref();

// calendar feed: a private link per person that Google Calendar, Outlook or Apple Calendar can subscribe to
function calToken(u, fresh) {
  const cal = (C.D().cal = C.D().cal || {});
  let t = Object.keys(cal).find(k => cal[k] === u.id);
  if (t && fresh) { delete cal[t]; t = null; }
  if (!t) { t = C.rnd(24); cal[t] = u.id; save(); }
  return t;
}
function icsEsc(s) { return String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\r?\n/g, '\\n'); }
function calFeed(res, token) {
  const gone = () => { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found\n'); };
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return gone();
  let body = null;
  C.run(() => {
    for (const w of C.WS.values()) {
      if (!C.enter(w.id)) continue;
      const uid = (C.D().cal || {})[token]; if (!uid) continue;
      const u = item('users/' + uid); if (!u || u.status !== 'Active') return;
      const today = todayKey(), host = (PUBLIC_URL || 'https://dude').replace(/^https?:\/\//, ''), stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      const ev = [], day = k => k.replace(/-/g, '');
      const add = (id, from, to, title, desc) => ev.push(['BEGIN:VEVENT', `UID:${id}@${host}`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day(from)}`, `DTEND;VALUE=DATE:${day(addDays(to, 1))}`, `SUMMARY:${icsEsc(title)}`, desc ? `DESCRIPTION:${icsEsc(desc)}` : '', 'TRANSP:TRANSPARENT', 'END:VEVENT'].filter(Boolean).join('\r\n'));
      for (const k of C.keysOf('tasks/')) {
        const t = item(k); if (!t || t.a !== uid || !isOpenTask(t) || !C.canSeeTask(u, t)) continue;
        const d = dueKey(t.due, today); if (d) add('task-' + t.id, d, d, `${t.id} ${t.title}`, `${item('proj/' + t.p) || t.p} · ${PUBLIC_URL || ''}/#board`);
      }
      for (const r of reqsOf(uid, x => x.kind === 'leave' && x.status === 'approved')) add('leave-' + r.id, r.from, r.to, r.half ? 'Half day off' : 'On leave', '');
      for (const h of (item('cfg/hol') || [])) if (h && DAY.test(h.d)) add('hol-' + h.d, h.d, h.d, h.n || 'Holiday', '');
      body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dude//Tasks//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsEsc('Dude · ' + C.wsName())}`, 'X-PUBLISHED-TTL:PT1H', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
      return;
    }
  });
  if (!body) return gone();
  res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end(body);
}

// announcements: owners write to everyone or a department, team leads to their own department
const annFor = (u, a) => a.to === 'all' || a.to === u.team || a.by === u.id || u.role === 'Owner';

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
        if (MAX_WORKSPACES && C.WS.size >= MAX_WORKSPACES) return send(res, 503, { error: 'This Dude server isn’t taking new workspaces right now.' });
        if (limited(req, 'newws', 5, 24 * 36e5)) return send(res, 429, { error: 'Too many new workspaces from your network today. Try again tomorrow.' });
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
    if (!u || !ok) return send(res, 401, { error: 'Wrong email or password. If you created your account with Google, use Continue with Google.' });
    if (u.status !== 'Active') return send(res, 403, { error: 'This account is deactivated. Ask your workspace owner.' });
    startSession(req, res, u.id);
    return send(res, 200, { me: u.id });
  }
  if (p === '/api/app-signin' && m === 'POST') { // The Mac app trades its one-time code from Google sign-in for a session
    if (limited(req, 'appsignin')) return send(res, 429, { error: 'Too many attempts. Wait 15 minutes and try again.' });
    const h = sha(String(b.code || '')), x = appCodes.get(h); appCodes.delete(h);
    if (!x || Date.now() - x.t > 12e4 || crypto.createHash('sha256').update(String(b.verifier || '')).digest('base64url') !== x.app) return send(res, 401, { error: 'That sign-in expired. Try again.' });
    if (x.uid) {
      const u = C.enter(x.ws) ? item('users/' + x.uid) : null;
      if (!u || u.status !== 'Active') return send(res, 403, { error: 'This account is deactivated. Ask your workspace owner.' });
      startSession(req, res, u.id);
    }
    return send(res, 200, { to: x.to });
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
        u = makeUser({ name: clean(b.name, 60) || inv.name, email: inv.email, role: inv.role, team: inv.team, title: inv.title, ob: true, reports: inv.reports });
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
  C.ctx().by = me.id;
  if (p === '/api/cal' && (m === 'GET' || m === 'POST')) return send(res, 200, { url: absUrl(req, '/cal/' + calToken(me, m === 'POST') + '.ics') });
  if (p === '/api/audit' && m === 'GET') {
    if (me.role !== 'Owner') return send(res, 403, { error: 'Owners only.' });
    return send(res, 200, { items: readAudit(C.wsId(), url.searchParams.get('m') || new Date().toISOString().slice(0, 7)) });
  }
  if (p === '/api/insights' && m === 'GET') {
    if (me.role === 'Member' && !me.canReports) return send(res, 403, { error: 'Reports are for the owner, team leads and members they’ve given access.' });
    const today = todayKey(), from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!DAY.test(from || '') || !DAY.test(to || '')) return send(res, 400, { error: 'Pick a period.' });
    return send(res, 200, { time: timeReport(me, from, to), care: me.role === 'Member' ? [] : careList(me, today) });
  }
  if (p === '/api/test/mail' && m === 'GET' && process.env.DUDE_TEST_JOBS === '1') { const d = url.searchParams.get('day') || todayKey(); return send(res, 200, { mails: buildMails(url.searchParams.get('kind'), d), due: dueJobs(d, url.searchParams.get('clock') || wsClock()) }); }

  if (p === '/api/my-ip' && m === 'GET') return me.role === 'Owner' ? send(res, 200, { ip: clientIp(req) }) : send(res, 403, { error: 'Owners only.' });
  if (p === '/api/sync' && m === 'GET') {
    markSeen(me.id);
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
    markSeen(me.id);
    const ch = Array.isArray(b.changes) ? b.changes.slice(0, 2000) : [];
    const rejected = [];
    REQ_IP = clientIp(req);
    const why = {};
    for (const c of ch) if (!applyChange(me, c)) { rejected.push(c.k); if (WHY) why[c.k] = WHY; }
    save();
    const fix = rejected.map(k => Object.assign(D.items[k] && !D.items[k].del ? { k, v: D.items[k].v } : { k, del: true }, why[k] ? { why: why[k] } : {})); // so the app can undo it
    return send(res, 200, { rev: D.rev, rejected: fix });
  }
  if (p === '/api/away' && m === 'POST') { // from the desktop apps, when the computer goes to sleep
    const ok = deviceAway(me.id, b.at); if (ok) save();
    return send(res, 200, { ok });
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
// The Mac app: Google doesn't allow signing in inside an app's window, so the app opens the browser and gets a one-time
// code back on its own address. Only the app that started the sign-in can use it (it holds the secret behind `app`).
const appCodes = new Map(); // sha(code) -> { app, uid, ws, to, t }
const G_CLEAR = { 'Set-Cookie': 'dude_g=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0' };
function toApp(res, app, to, u) {
  for (const [k, v] of appCodes) if (Date.now() - v.t > 12e4) appCodes.delete(k);
  const code = rnd(24);
  appCodes.set(sha(code), { app, to, t: Date.now(), uid: u ? u.id : '', ws: u ? C.wsId() : '' });
  return redirect(res, 'dude-mac://signin?code=' + code, G_CLEAR);
}
const safeNext = n => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%:+~]*$/.test(n) ? n : '');
async function google(req, res, url) {
  if (!googleReady()) return gFail(res, 'Google sign-in isn’t set up yet. Use your email and password.');
  const cb = PUBLIC_URL + '/auth/google/callback';
  if (url.pathname === '/auth/google') {
    const id = rnd(18), st = { state: rnd(24), nonce: rnd(24), verifier: rnd(48), t: Date.now(), company: clean(url.searchParams.get('company'), 40), signup: url.searchParams.get('signup') === '1', invite: url.searchParams.get('invite') === '1', next: safeNext(url.searchParams.get('next')), app: /^[\w-]{43}$/.test(url.searchParams.get('app') || '') ? url.searchParams.get('app') : '' };
    gPending.set(id, st);
    for (const [k, v] of gPending) if (Date.now() - v.t > 6e5) gPending.delete(k);
    const q = new URLSearchParams({ client_id: G_ID, response_type: 'code', scope: 'openid email profile', redirect_uri: cb, state: st.state, nonce: st.nonce,
      code_challenge: crypto.createHash('sha256').update(st.verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account' });
    return redirect(res, 'https://accounts.google.com/o/oauth2/v2/auth?' + q, { 'Set-Cookie': `dude_g=${id}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${PUBLIC_URL.startsWith('https:') ? '; Secure' : ''}` });
  }
  if (url.pathname === '/auth/google/callback') {
    const id = cookieOf(req, 'dude_g'), st = gPending.get(id); gPending.delete(id);
    const no = msg => st && st.app ? redirect(res, 'dude-mac://signin?error=' + encodeURIComponent(msg), G_CLEAR) : gFail(res, msg);
    if (url.searchParams.get('error')) return no('Google sign-in was cancelled.');
    const state = String(url.searchParams.get('state') || '');
    if (!st || state.length !== st.state.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(st.state)) || Date.now() - st.t > 6e5) return no('That Google sign-in expired. Try again.');
    let claims;
    try {
      const r = await postForm('https://oauth2.googleapis.com/token', { code: url.searchParams.get('code') || '', client_id: G_ID, client_secret: G_SECRET, redirect_uri: cb, grant_type: 'authorization_code', code_verifier: st.verifier });
      if (r.status !== 200 || !r.json.id_token) throw new Error('token');
      // straight from Google's token endpoint over TLS with our secret, so (OIDC Core 3.1.3.7) we check the claims rather than the signature
      claims = JSON.parse(Buffer.from(r.json.id_token.split('.')[1], 'base64url').toString());
    } catch (e) { return no('Couldn’t reach Google to finish signing in. Try again.'); }
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss) || claims.aud !== G_ID || +claims.exp * 1000 < Date.now() || claims.nonce !== st.nonce)
      return no('Google’s answer didn’t check out. Try again.');
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email || !(claims.email_verified === true || claims.email_verified === 'true')) return no('Your Google account’s email isn’t verified, so it can’t be used to sign in.');
    let u = enterByEmail(email) ? userByEmail(email) : null;
    if (u && u.status !== 'Active') return no('This account is deactivated. Ask your workspace owner.');
    if (!u) {
      // Google has proved the email. Invited somewhere? Let them choose (or join straight away from an invite link).
      const inv = invitesFor(email), name = clean(claims.name, 60);
      if (inv.length === 1 && st.invite) u = joinInvite(inv[0].id, email, { name, google: claims.sub });
      else if (inv.length) {
        const t = newSignup({ email, google: claims.sub, name, verified: true }, 1);
        if (st.app) return toApp(res, st.app, '/#v/' + t);
        return redirect(res, '/#v/' + t, { 'Set-Cookie': 'dude_g=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0' });
      }
    }
    if (!u) {
      if (!ALLOW_SIGNUP) return no( `There’s no Dude account for ${email}. Ask your workspace owner to invite you.`);
      if (MAX_WORKSPACES && C.WS.size >= MAX_WORKSPACES) return no('This Dude server isn’t taking new workspaces right now.');
      // a brand-new person: one click makes their organization; they fill in the details on the next screens
      u = C.createCompany({ company: st.company, name: clean(claims.name, 60), email, google: claims.sub, onboard: true });
      console.log(`New workspace (Google): ${C.wsName()} (${C.wsId()})`);
    }
    if (!u.google) put('users/' + u.id, Object.assign({}, u, { google: claims.sub }));
    if (st.app) { save(true); return toApp(res, st.app, st.next || '/', u); }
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
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)', 'Content-Security-Policy': CSP };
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
// one-time: a department without a lead gets its only team lead as its lead
C.run(() => { for (const w of C.WS.values()) { C.enter(w.id); let ch = false;
  for (const k of C.keysOf('depts/')) { const d = item(k) || {}, name = k.slice(6); if (d.lead && (item('users/' + d.lead) || {}).status === 'Active') continue;
    const ls = users().filter(u => u.role === 'Lead' && u.status === 'Active' && u.team === name && !C.keysOf('depts/').some(k2 => (item(k2) || {}).lead === u.id));
    if (ls.length === 1) { put(k, Object.assign({}, d, { lead: ls[0].id })); ch = true; } }
  if (ch) C.saveWs(w, true); } });
C.backup(); setInterval(() => C.backup(), 6 * 36e5).unref(); // every 6 hours into today's folder; 14 days are kept
const server = http.createServer((req, res) => C.run(() => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const fail = e => { console.error(e); if (!res.headersSent) send(res, 500, { error: 'Server error' }); else res.end(); };
  if (p === '/healthz') { res.writeHead(200); return res.end('ok\n'); }
  if (p.startsWith('/p/') && req.method === 'GET') { try { return clientPage(res, p.slice(3)); } catch (e) { return fail(e); } }
  if (/^\/cal\/[\w-]+\.ics$/.test(p) && req.method === 'GET') { try { return calFeed(res, p.slice(5, -4)); } catch (e) { return fail(e); } }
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
// a stray error must never lose data: log it, save everything, and let Docker restart the server cleanly
process.on('unhandledRejection', e => console.error('Unhandled promise rejection:', e && e.stack || e));
process.on('uncaughtException', e => { console.error('Unexpected error:', e && e.stack || e); try { C.saveAll(); } catch (_) {} process.exit(1); });
