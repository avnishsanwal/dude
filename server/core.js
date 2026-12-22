// Storage and rules shared by the web app, the MCP server and the CRM bridge.
// Every company is its own workspace file (DATA_DIR/ws/<id>.json). A small directory file says
// which email belongs to which workspace and holds sessions, one-time links and AI-app sign-ins.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const WS_DIR = path.join(DATA_DIR, 'ws');
const DIR_FILE = path.join(DATA_DIR, 'directory.json');

// ---------- request context: which workspace this request is working in ----------
const als = new AsyncLocalStorage();
const ctx = () => als.getStore() || {};
const run = fn => als.run({ ws: null }, fn);
function enter(wsId) { const w = WS.get(wsId); if (!w) return null; ctx().ws = w; return w; }
function D() { const w = ctx().ws; if (!w) throw new Error('no workspace in context'); return w.d; }
const wsId = () => (ctx().ws || {}).id;

// ---------- files ----------
let DIR = { v: 2, emails: {}, sessions: {}, tokens: {}, workspaces: {}, oauthClients: {}, oauthCodes: {}, signups: {} };
const WS = new Map(); // id -> { id, d: { rev, items, creds, keys, crm }, timer }

function atomicWrite(file, obj) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, file); }
let dirTimer = null;
function saveDir(now) {
  clearTimeout(dirTimer);
  if (now) atomicWrite(DIR_FILE, DIR); else dirTimer = setTimeout(() => atomicWrite(DIR_FILE, DIR), 300);
}
function saveWs(w, now) {
  if (!w) return;
  clearTimeout(w.timer);
  const f = path.join(WS_DIR, w.id + '.json');
  if (now) atomicWrite(f, w.d); else w.timer = setTimeout(() => atomicWrite(f, w.d), 300);
}
function save(now) { saveWs(ctx().ws, now); saveDir(now); }

// removes a whole company: its file moves to backups/deleted/, and every email, session, link and AI sign-in goes
function deleteWorkspace(id) {
  const w = WS.get(id);
  if (!w) return false;
  clearTimeout(w.timer);
  const keep = path.join(DATA_DIR, 'backups', 'deleted');
  fs.mkdirSync(keep, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  atomicWrite(path.join(keep, `${id}-${stamp}.json`), w.d);
  fs.rmSync(path.join(WS_DIR, id + '.json'), { force: true });
  fs.rmSync(path.join(DATA_DIR, 'files', id), { recursive: true, force: true });
  for (const [e, ws] of Object.entries(DIR.emails)) if (ws === id) delete DIR.emails[e];
  for (const bag of ['sessions', 'tokens', 'oauthCodes']) for (const [k, v] of Object.entries(DIR[bag] || {})) if (v && v.ws === id) delete DIR[bag][k];
  delete DIR.workspaces[id];
  WS.delete(id);
  saveDir(true);
  return true;
}
function saveAll() { for (const w of WS.values()) saveWs(w, true); saveDir(true); }

function newWorkspace(name) {
  let id; do id = 'w' + crypto.randomBytes(5).toString('hex'); while (WS.has(id));
  const w = { id, d: { v: 2, rev: 0, items: {}, creds: {}, keys: {}, crm: null } };
  WS.set(id, w);
  DIR.workspaces[id] = { name, created: new Date().toISOString() };
  return w;
}

// reads a saved JSON file; if it is damaged, keeps the damaged copy aside and falls back to the newest daily backup,
// so one bad file never stops the server from starting for everyone else
function readSafe(file, rel) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    console.error(`Can't read ${rel}: ${e.message}`);
    try { fs.copyFileSync(file, file + '.damaged-' + Date.now()); } catch (_) {}
    const bdir = path.join(DATA_DIR, 'backups');
    const days = fs.existsSync(bdir) ? fs.readdirSync(bdir).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort().reverse() : [];
    for (const day of days) {
      try { const d = JSON.parse(fs.readFileSync(path.join(bdir, day, rel), 'utf8')); console.error(`Restored ${rel} from the ${day} backup.`); return d; } catch (_) {}
    }
    console.error(`No usable backup of ${rel}; it was left out.`);
    return null;
  }
}
function load() {
  fs.mkdirSync(WS_DIR, { recursive: true });
  if (fs.existsSync(DIR_FILE)) { const dd = readSafe(DIR_FILE, 'directory.json'); if (dd) DIR = Object.assign(DIR, dd); }
  for (const f of fs.readdirSync(WS_DIR)) {
    if (!/^w[0-9a-f]+\.json$/.test(f)) continue;
    const d = readSafe(path.join(WS_DIR, f), path.join('ws', f));
    if (!d) continue; // unreadable and no backup: leave it out instead of stopping every other company
    d.keys = d.keys || {};
    WS.set(f.slice(0, -5), { id: f.slice(0, -5), d });
  }
  // one-time move from the single-workspace version (DATA_DIR/dude.json)
  const old = path.join(DATA_DIR, 'dude.json');
  if (fs.existsSync(old) && !WS.size) {
    const o = JSON.parse(fs.readFileSync(old, 'utf8'));
    const hasUsers = Object.keys(o.items || {}).some(k => k.startsWith('users/') && !o.items[k].del);
    if (hasUsers) {
      const name = (o.items['ws/name'] || {}).v || 'My company';
      const w = newWorkspace(name);
      Object.assign(w.d, { rev: o.rev || 0, items: o.items || {}, creds: o.creds || {} });
      for (const [k, x] of Object.entries(w.d.items)) if (k.startsWith('users/') && !x.del && x.v.email) DIR.emails[x.v.email.toLowerCase()] = w.id;
      saveWs(w, true);
      console.log(`Moved the existing workspace "${name}" into ${w.id}.`);
    }
    fs.renameSync(old, old + '.moved');
    saveDir(true);
  }
}

// Backup of everything into a folder per day (refreshed every 6 hours), keeps 14 days.
function backup() {
  try {
    const dir = path.join(DATA_DIR, 'backups', new Date().toISOString().slice(0, 10));
    fs.mkdirSync(path.join(dir, 'ws'), { recursive: true });
    if (fs.existsSync(DIR_FILE)) fs.copyFileSync(DIR_FILE, path.join(dir, 'directory.json'));
    for (const f of fs.readdirSync(WS_DIR)) if (f.endsWith('.json')) fs.copyFileSync(path.join(WS_DIR, f), path.join(dir, 'ws', f));
    const all = fs.readdirSync(path.join(DATA_DIR, 'backups')).sort();
    all.slice(0, -14).forEach(f => fs.rmSync(path.join(DATA_DIR, 'backups', f), { recursive: true, force: true }));
  } catch (e) { console.error('backup failed', e.message); }
}

// ---------- items in the current workspace ----------
const item = k => { const x = D().items[k]; return x && !x.del ? x.v : undefined; };
let putHook = null; // told about every saved change: (key, value before, value after or null)
const onPut = fn => { putHook = fn; };
function put(k, v, del) {
  const d = D(), old = d.items[k], before = old && !old.del ? old.v : null;
  d.rev++; d.items[k] = del ? { rev: d.rev, del: true } : { rev: d.rev, v };
  if (putHook) try { putHook(k, before, del ? null : v, !!del); } catch (e) { console.error('change hook failed:', e.message); }
}
const keysOf = pre => Object.keys(D().items).filter(k => k.startsWith(pre) && !D().items[k].del);
const users = () => keysOf('users/').map(k => D().items[k].v);
const userByEmail = em => users().find(u => (u.email || '').toLowerCase() === String(em || '').trim().toLowerCase());
const wsName = () => item('ws/name') || (DIR.workspaces[wsId()] || {}).name || 'Dude';

// ---------- crypto ----------
const rnd = (n = 32) => crypto.randomBytes(n).toString('base64url');
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
}
function checkPw(pw, stored) {
  if (!stored) { crypto.scryptSync(String(pw), 'x', 64); return false; }
  const [, s, h] = stored.split('$');
  const a = crypto.scryptSync(String(pw), Buffer.from(s, 'base64'), 64), b = Buffer.from(h, 'base64');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
// text that people type is shown in other people's browsers: angle brackets and double quotes become look-alike
// characters, so stored text can never turn into HTML or break out of an attribute
const safeText = s => String(s).replace(/</g, '‹').replace(/>/g, '›').replace(/"/g, '”');
const clean = (s, n) => safeText(String(s == null ? '' : s).trim()).slice(0, n);
const safeUrl = u => /^(https?:\/\/|\/(?!\/)|#|mailto:|tel:)/i.test(String(u || '').trim()) ? String(u).trim() : '';
// cleans every string inside a synced value; fields holding links may only be web, mail or phone links
function scrub(v, key = '', depth = 0) {
  if (depth > 12) return null;
  if (typeof v === 'string') {
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v; // profile pictures
    const t = safeText(v);
    return /(^|_)(url|href|link|website)$/i.test(key) && t ? safeUrl(t) : t;
  }
  if (Array.isArray(v)) return v.map(x => scrub(x, key, depth + 1));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[safeText(k)] = scrub(x, k, depth + 1); return o; }
  return v;
}
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// ---------- people ----------
const COLORS = ['#4a5bd4', '#1f8a5a', '#b4507a', '#b07a1a', '#1b7f86', '#6b4fd8', '#c2410c', '#9d3b8f', '#3f6f2a'];
function newUserId(email) {
  const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9]/g, '') || 'user';
  let id = base, i = 1;
  while (D().items['users/' + id]) id = base + (++i);
  return id;
}
function makeUser(o) {
  const id = newUserId(o.email);
  const u = {
    id, name: o.name, email: o.email.toLowerCase(), role: o.role, team: o.team || 'General', title: o.title || '',
    c: COLORS[users().length % COLORS.length], status: 'Active', tz: o.tz || 'Asia/Kolkata', mobile: '', phone: '', empId: '',
    reports: o.reports || '', joined: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }), loc: '', emName: '', emPhone: '',
    bday: '', img: '', waOpt: false
  };
  if (o.google) u.google = o.google;
  if (o.ob) u.ob = 1; // still has to fill in "Tell us about you" after sign-up
  put('users/' + id, u);
  DIR.emails[u.email] = wsId();
  return u;
}
// a brand-new company: workspace + its first owner
// a sensible starting name from the email domain ("ravi@acmefoods.in" → "Acmefoods"); free-mail → "Ravi's workspace"
const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|rediffmail|zoho|gmx|yandex|mail)\./;
function guessCompany(email, name) {
  const d = (email.split('@')[1] || '').toLowerCase();
  if (d && !FREE_MAIL.test(d)) { const b = d.split('.')[0]; return clean(b.charAt(0).toUpperCase() + b.slice(1), 40); }
  return clean((name || email.split('@')[0]).split(' ')[0] + '’s workspace', 40);
}
function nameFromEmail(email) { return clean(email.split('@')[0].replace(/[._+-]+/g, ' ').replace(/\d+/g, ' ').trim().replace(/\b\w/g, c => c.toUpperCase()), 60) || 'New member'; }
function createCompany({ company, name, email, title, password, pwHash, google, onboard }) {
  name = name || nameFromEmail(email);
  company = company || guessCompany(email, name);
  const w = newWorkspace(company);
  enter(w.id);
  put('ws/name', company);
  const u = makeUser({ name, email, role: 'Owner', team: 'Leadership', title: title || 'Founder', google, ob: onboard });
  put('depts/Leadership', { lead: u.id });
  if (password) D().creds[u.id] = hashPw(password);
  else if (pwHash) D().creds[u.id] = pwHash;
  DIR.workspaces[w.id].owner = u.email;
  save(true);
  return u;
}

// ---------- sessions and one-time links (in the directory) ----------
const SESSION_DAYS = 30;
function newSession(uid) {
  const t = rnd();
  DIR.sessions[sha(t)] = { ws: wsId(), uid, exp: Date.now() + SESSION_DAYS * 864e5 };
  saveDir();
  return t;
}
// returns the signed-in person and switches the request into their workspace
function sessionFrom(token) {
  if (!token) return null;
  const s = DIR.sessions[sha(token)];
  if (!s || s.exp < Date.now() || !enter(s.ws)) return null;
  const u = item('users/' + s.uid);
  return u && u.status === 'Active' ? u : null;
}
function endSessionsOf(uid, exceptHash) {
  const w = wsId();
  for (const [h, s] of Object.entries(DIR.sessions)) if (s.ws === w && s.uid === uid && h !== exceptHash) delete DIR.sessions[h];
}
function makeToken(kind, data, days) {
  const t = rnd();
  DIR.tokens[sha(t)] = Object.assign({ kind, ws: wsId(), exp: Date.now() + days * 864e5 }, data);
  return t;
}
function findToken(t) { const x = DIR.tokens[sha(String(t || ''))]; return x && x.exp > Date.now() && enter(x.ws) ? x : null; }
function dropTokens(fn) { const w = wsId(); for (const [h, t] of Object.entries(DIR.tokens)) if (t.ws === w && fn(t)) delete DIR.tokens[h]; }
setInterval(() => {
  const n = Date.now();
  for (const [h, s] of Object.entries(DIR.sessions)) if (s.exp < n) delete DIR.sessions[h];
  for (const [h, t] of Object.entries(DIR.tokens)) if (t.exp < n) delete DIR.tokens[h];
  for (const [h, c] of Object.entries(DIR.oauthCodes)) if (c.exp < n - 36e5) delete DIR.oauthCodes[h];
  for (const [h, x] of Object.entries(DIR.signups || {})) if (x.exp < n) delete DIR.signups[h];
  saveDir();
}, 36e5).unref();

// ---------- who may see what (same rules as the app) ----------
const cfg = (k, dflt) => { const v = item('cfg/' + k); return v === undefined ? dflt : v; };
const U = id => item('users/' + id);
function rulesFor() { return { rules: cfg('rules', []), deptPrivate: cfg('deptPrivate', true), defScope: cfg('defScope', 'own'), ownerAll: cfg('ownerAll', true) }; }
// ---------- reporting lines ----------
// someone's manager: who they picked as "reports to", else their department's lead, else the owner
// departments are the backbone: Owner → each department's team lead → that department's members
const deptLead = team => { const d = item('depts/' + team), l = d && d.lead && U(d.lead); return l && l.status === 'Active' ? l : null; };
// may this person sit under that one? only inside the same department, never under an owner, team leads always report to the owner
const validBoss = (u, b) => !!u && !!b && b.id !== u.id && b.status === 'Active' && b.role !== 'Owner' && u.role === 'Member' && b.team === u.team && (deptLead(u.team) || {}).id !== u.id;
function bossOf(u) {
  if (!u || u.role === 'Owner') return null;
  const owner = users().find(x => x.role === 'Owner' && x.status === 'Active' && x.id !== u.id) || null;
  const dl = deptLead(u.team);
  if (u.role !== 'Member' || (dl && dl.id === u.id)) return owner;
  const b = u.reports && U(u.reports);
  if (validBoss(u, b)) return b;
  return dl || owner;
}
// everyone above someone, nearest first (stops on loops)
function chainUp(u) {
  const out = [], seen = new Set([u && u.id]);
  for (let b = bossOf(u); b && !seen.has(b.id); b = bossOf(b)) { seen.add(b.id); out.push(b.id); }
  return out;
}
const isUnder = (bossId, u) => !!u && chainUp(u).includes(bossId);
function canSeeUser(me, uid) {
  const R = rulesFor(), a = me, b = U(uid);
  if (!b) return false;
  const match = (x, id) => x === id || x === 'team:' + (U(id) || {}).team || x === 'all';
  const direct = isUnder(a.id, b) || (bossOf(a) || {}).id === b.id; // the reporting line: everyone below you, and your own manager
  const dept = me.id === uid || a.role === 'Owner' || !R.deptPrivate || direct || (a.role === 'Lead' ? (b.team === a.team || b.role !== 'Member') : (b.team === a.team || b.role === 'Owner'));
  return dept || R.rules.some(r => match(r.viewer, me.id) && match(r.target, uid));
}
const projMeta = k => item('pm/' + k);
const inProj = (k, uid) => { const m = projMeta(k); return !!m && (m.members || []).includes(uid); };
const canSeeProj = (me, k) => (me.role === 'Owner' && rulesFor().ownerAll) || inProj(k, me.id);
function canSeeTask(me, t) {
  if (!canSeeProj(me, t.p)) return false;
  if (me.role === 'Owner' || t.a === me.id || t.by === me.id) return true;
  const R = rulesFor(), match = (x, id) => x === id || x === 'team:' + (U(id) || {}).team || x === 'all';
  if (me.role === 'Lead') return canSeeUser(me, t.a);
  return t.a === me.id || R.rules.some(r => match(r.viewer, me.id) && match(r.target, t.a)) || (R.defScope === 'team' && (U(t.a) || {}).team === me.team);
}

module.exports = {
  DATA_DIR, run, enter, ctx, D, onPut, wsId, get DIR() { return DIR; }, WS, load, backup, save, saveDir, saveWs, saveAll, newWorkspace,
  deleteWorkspace, DATA_DIR, item, put, keysOf, users, userByEmail, wsName, rnd, sha, hashPw, checkPw, clean, scrub, safeText, safeUrl, validEmail, COLORS, makeUser, createCompany,
  SESSION_DAYS, newSession, sessionFrom, endSessionsOf, makeToken, findToken, dropTokens,
  cfg, U, bossOf, chainUp, isUnder, deptLead, validBoss, canSeeUser, canSeeProj, canSeeTask, projMeta, inProj,
};
