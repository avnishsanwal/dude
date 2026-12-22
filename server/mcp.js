// MCP server: lets AI assistants (Claude, ChatGPT, Cursor, Claude Code…) work in Dude through https://<host>/mcp.
// Same design as DudeHub CRM's: Streamable HTTP (JSON-RPC 2.0 over POST, plain JSON answers), and two ways to sign in:
//  * "Connect" in the AI app: OAuth 2.1 with PKCE and dynamic client registration, the person approves on a consent screen
//  * a personal access key ("Authorization: Bearer dud_<workspace>_<secret>"), made in Settings → AI assistants
// The assistant acts as that person: same access, same project privacy. Keys can be read-only.
'use strict';
const crypto = require('crypto');
const C = require('./core');
const TK = require('./tasks');
const CRM = require('./crm');
const P = require('./pages');

const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'dude', title: 'Dude (tasks, projects and attendance)', version: '1.2.0' };
const SCOPES = ['dude.read', 'dude.write'];
const ACCESS_TTL = 3600, REFRESH_TTL = 60 * 864e5, CODE_TTL = 6e5;
const RATE = 120;
const hits = new Map();

const issuer = req => PUBLIC_URL || `http://${req.headers.host}`;
const json = (res, code, obj, extra = {}) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version, Mcp-Session-Id', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id' }, extra)); res.end(obj === null ? '' : JSON.stringify(obj)); };
const oerr = (res, error, desc, code = 400) => json(res, code, { error, error_description: desc });
function readRaw(req, max = 1e6) {
  return new Promise((ok, bad) => { let n = 0; const ch = []; req.on('data', c => { n += c.length; if (n > max) { bad(new Error('too large')); req.destroy(); } else ch.push(c); }); req.on('end', () => ok(Buffer.concat(ch).toString('utf8'))); req.on('error', bad); });
}
const formOf = (req, raw) => (req.headers['content-type'] || '').includes('json') ? (JSON.parse(raw || '{}')) : Object.fromEntries(new URLSearchParams(raw));
const enabled = () => C.cfg('mcp', true) !== false;

// ---------------------------------------------------------------- keys (stored per workspace)
function makeKey(user, name, readOnly) {
  const token = `dud_${C.wsId()}_${C.rnd(24)}`;
  const id = 'k' + C.rnd(6);
  C.D().keys[C.sha(token)] = { id, uid: user.id, name: C.clean(name, 60) || 'AI assistant', ro: !!readOnly, kind: 'key', created: new Date().toISOString(), last: null, uses: 0, hint: token.slice(0, 16) };
  C.save(true);
  return token;
}
function keyList(user, all) {
  return Object.values(C.D().keys).filter(k => !k.revoked && (all || k.uid === user.id)).map(k => ({ id: k.id, name: k.name, person: (C.U(k.uid) || {}).name, readOnly: k.ro, kind: k.kind, created: k.created, lastUsed: k.last, uses: k.uses, hint: k.hint }));
}
function revokeKey(user, id) {
  const k = Object.values(C.D().keys).find(x => x.id === id && !x.revoked);
  if (!k || (k.uid !== user.id && user.role !== 'Owner')) return false;
  k.revoked = new Date().toISOString(); C.save(true); return true;
}

function unauthorized(req, res, msg, missing) {
  return json(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: msg } },
    { 'WWW-Authenticate': `Bearer realm="Dude", resource_metadata="${issuer(req)}/.well-known/oauth-protected-resource"${missing ? '' : ', error="invalid_token"'}` });
}
function authenticate(req, res) {
  const m = /^Bearer\s+(dud_(w[0-9a-f]+)_[\w-]{20,})\s*$/.exec(req.headers.authorization || '');
  if (!m) { unauthorized(req, res, 'Sign in to connect, or send a Dude access key as "Authorization: Bearer dud_…" (Settings → AI assistants).', !req.headers.authorization); return null; }
  if (!C.enter(m[2])) { unauthorized(req, res, 'That access key isn’t valid.'); return null; }
  const key = C.D().keys[C.sha(m[1])];
  if (!key || key.revoked) { unauthorized(req, res, 'That access key isn’t valid or was revoked.'); return null; }
  if (key.exp && key.exp < Date.now()) { unauthorized(req, res, 'The access token has expired. Refresh it.'); return null; }
  const user = C.U(key.uid);
  if (!user || user.status !== 'Active') { unauthorized(req, res, 'The person this key belongs to no longer has access.'); return null; }
  C.ctx().by = user.id; // the audit log notes who made each change
  if (!enabled()) { unauthorized(req, res, 'AI assistant access is switched off for this workspace.'); return null; }
  const now = Date.now(), arr = (hits.get(key.id) || []).filter(t => now - t < 6e4);
  if (arr.length >= RATE) { json(res, 429, { jsonrpc: '2.0', id: null, error: { code: -32002, message: 'Too many requests. Please slow down.' } }); return null; }
  arr.push(now); hits.set(key.id, arr);
  key.uses = (key.uses || 0) + 1;
  if (!key.last || now - Date.parse(key.last) > 6e4) { key.last = new Date().toISOString(); C.save(); }
  return { key, user };
}

// ---------------------------------------------------------------- tools
const S = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const TOOLS = {};
function tool(name, title, description, inputSchema, fn, write = false, crm = false) {
  TOOLS[name] = { fn, write, crm, spec: { name, title, description, inputSchema, annotations: { title, readOnlyHint: !write, destructiveHint: false, idempotentHint: !write, openWorldHint: crm } } };
}
const STATUS = { type: 'string', enum: Object.keys(TK.ST) };
const LEADREF = { type: ['integer', 'string'], description: 'CRM lead id or reference like LEAD-2026-000123' };

tool('whoami', 'Who am I', 'Your name, access, workspace, the people you can see, your projects, task statuses, and whether DudeHub CRM is connected. Call this first.', S({}), (me, a, ctx) => ({
  you: me.name, access: me.role === 'Lead' ? 'Team lead' : me.role, team: me.team, workspace: C.wsName(), read_only: !!ctx.key.ro,
  projects: TK.projectList(me).map(p => ({ key: p.key, name: p.name })), statuses: TK.ST, priorities: TK.PRI,
  people: TK.people(me).map(p => ({ id: p.id, name: p.name, team: p.team })), crm: CRM.status().connected ? { connected: true, company: CRM.status().company } : { connected: false },
}));
tool('list_tasks', 'List tasks', 'Tasks you can see. By default open ones (not done or canceled), most urgent first.', S({
  status: { type: 'string', enum: ['open', 'all', ...Object.keys(TK.ST)] }, mine: { type: 'boolean', description: 'Only tasks assigned to you' },
  assignee: { type: 'string', description: 'Person id, email or name' }, project: { type: 'string', description: 'Project key or name' },
  query: { type: 'string', description: 'Words in the title, id or description' }, crm_lead: { type: ['integer', 'string'], description: 'Only tasks linked to this CRM lead id' },
  limit: { type: 'integer', minimum: 1, maximum: 100 } }), (me, a) => TK.list(me, a));
tool('get_task', 'Open a task', 'Everything about one task: details, sub-tasks, checklist, comments, history and any linked CRM lead.', S({ task_id: { type: 'string', description: 'Like WEB-12' } }, ['task_id']), (me, a) => {
  const t = TK.getTask(a.task_id); if (!t || !C.canSeeTask(me, t)) throw new TK.ToolError('Task not found. Use list_tasks to find its id.'); return TK.view(t, true);
});
tool('list_projects', 'List projects', 'Projects you are a member of, with lead, due date, members and open/done task counts.', S({}), me => ({ projects: TK.projectList(me) }));
tool('list_people', 'List people', 'Active people in the workspace you can see, with id, team and access.', S({}), me => ({ people: TK.people(me) }));
tool('attendance_today', 'Attendance today', 'Who is working, on a break, checked out, on leave or not checked in yet today (India time).', S({}), me => TK.attendance(me));
tool('create_task', 'Create a task', 'Add a task to a project. Members can only create tasks for themselves. Optionally link it to a CRM lead.', S({
  title: { type: 'string' }, project: { type: 'string', description: 'Project key or name (see list_projects)' }, assignee: { type: 'string', description: 'Person id, email or name. Default: you' },
  priority: { type: 'string', enum: TK.PRI }, due: { type: 'string', description: 'YYYY-MM-DD, "today" or "tomorrow"' }, estimate_hours: { type: 'number' },
  description: { type: 'string' }, parent: { type: 'string', description: 'Make it a sub-task of this task id' }, crm_lead: LEADREF }, ['title']), async (me, a) => {
  if (a.crm_lead) a.crm_lead = await leadLink(a.crm_lead);
  return TK.create(me, a);
}, true);
tool('update_task', 'Update a task', 'Change a task’s status (starting it runs its timer), assignee, priority, due date, title or description, add a comment, or link a CRM lead.', S({
  task_id: { type: 'string' }, status: STATUS, assignee: { type: 'string' }, priority: { type: 'string', enum: TK.PRI }, due: { type: 'string', description: 'YYYY-MM-DD, today, tomorrow, or empty to clear' },
  title: { type: 'string' }, description: { type: 'string' }, comment: { type: 'string' }, crm_lead: { type: ['integer', 'string', 'null'], description: 'CRM lead id/reference to link, or null to unlink' } }, ['task_id']), async (me, a) => {
  if (a.crm_lead) a.crm_lead = await leadLink(a.crm_lead);
  const r = TK.update(me, a);
  await afterTaskChange(me, r._before, r.task);
  delete r._before; return r;
}, true);

// CRM tools: only listed when this workspace is connected to DudeHub CRM. They act as the CRM person whose key was used to connect.
tool('crm_search_leads', 'Search CRM leads', 'Search DudeHub CRM leads and deals by name, company, phone, email or reference.', S({ query: { type: 'string' }, status: { type: 'string', enum: ['open', 'all'] }, limit: { type: 'integer', minimum: 1, maximum: 25 } }),
  (me, a) => CRM.call('search_leads', a), false, true);
tool('crm_get_lead', 'Open a CRM lead', 'Everything about one CRM lead or deal, plus the Dude tasks linked to it.', S({ lead: LEADREF }, ['lead']), async (me, a) => {
  const ld = await CRM.call('get_lead', { lead: a.lead });
  ld.dude_tasks = TK.list(me, { status: 'all', crm_lead: ld.id, limit: 50 }).tasks;
  return ld;
}, false, true);
tool('crm_add_note', 'Add a note in the CRM', 'Add a note on a CRM lead’s timeline (for example what was done in Dude).', S({ lead: LEADREF, text: { type: 'string' } }, ['lead', 'text']),
  (me, a) => CRM.call('add_note', { lead: a.lead, text: a.text + `\n(from Dude, ${me.name})` }), true, true);
tool('crm_pipeline_summary', 'CRM pipeline summary', 'Open CRM pipeline by stage and this month’s new, won and lost.', S({}), () => CRM.call('pipeline_summary', {}), false, true);
tool('create_project_from_deal', 'Start a project from a CRM deal', 'Create a Dude project for a won CRM deal, with you as lead, linked to the deal. Owners and team leads only.', S({
  lead: LEADREF, key: { type: 'string', description: 'Short project key, 2–6 letters, like ACME' }, members: { type: 'array', items: { type: 'string' }, description: 'People to add (id, email or name)' }, due: { type: 'string', description: 'YYYY-MM-DD' } }, ['lead']), async (me, a) => {
  if (me.role === 'Member') throw new TK.ToolError('Only owners and team leads can create projects.');
  const ld = await CRM.call('get_lead', { lead: a.lead });
  return makeProject(me, { name: ld.company || ld.name, key: a.key, members: a.members, due: a.due, desc: `From CRM ${ld.ref}: ${ld.name}${ld.value ? ' · ' + ld.value : ''}`, crm: { id: ld.id, ref: ld.ref, name: ld.name, url: ld.url } });
}, true, true);

async function leadLink(ref) {
  const ld = await CRM.call('get_lead', { lead: ref });
  return { id: ld.id, ref: ld.ref, name: ld.name, url: ld.url };
}
// when a task linked to a CRM lead is finished, say so on the lead's timeline
async function afterTaskChange(me, before, after) {
  if (!after.crm_lead || !CRM.conn() || CRM.status().readOnly) return;
  if (before.s !== 'done' && after.status_key === 'done') {
    try { await CRM.call('add_note', { lead: after.crm_lead.id, text: `Dude task ${after.id} “${after.title}” was completed by ${after.assignee} (time spent ${after.time_spent}).` }); } catch (e) { console.error('CRM note failed:', e.message); }
  }
}
function makeProject(me, o) {
  let key = String(o.key || o.name).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PRJ';
  if (key.length < 2) key = (key + 'PX').slice(0, 2);
  let k = key, i = 1;
  while (C.item('proj/' + k)) k = key.slice(0, 5) + (++i);
  const members = [me.id, ...(o.members || []).map(x => { const u = TK.findUser(x); if (!u) throw new TK.ToolError('No active person matches "' + x + '".'); return u.id; })];
  const colors = ['#b4507a', '#1b7f86', '#6b4fd8', '#c2410c', '#2563eb'];
  C.put('proj/' + k, C.clean(o.name, 40));
  C.put('seq/' + k, 0);
  C.put('pm/' + k, { color: colors[C.keysOf('pm/').length % 5], lead: me.id, by: me.id, due: o.due ? new Date(o.due + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '', members: [...new Set(members)], desc: C.clean(o.desc, 500), crm: o.crm });
  C.save();
  return { created: true, project: { key: k, name: o.name, members: [...new Set(members)].map(id => C.U(id).name) } };
}

function toolList(ctx) {
  const crmOn = !!CRM.conn();
  return Object.values(TOOLS).filter(t => !(t.write && ctx.key.ro) && (!t.crm || crmOn)).map(t => t.spec);
}
function instructions(me, ctx) {
  return `You are connected to ${C.wsName()}'s Dude workspace (tasks, projects, attendance) as ${me.name} (${me.role === 'Lead' ? 'Team lead' : me.role}). `
    + 'Times are India time (IST). Task ids look like WEB-12. Starting a task (status progress) runs its timer; review pauses it; done locks it. '
    + 'Use list_tasks or get_task before changing a task, and confirm with the person before bulk changes.'
    + (CRM.conn() ? ` This workspace is connected to DudeHub CRM (${CRM.status().company || 'CRM'}): crm_* tools read and note on leads, and tasks can be linked to a CRM lead with crm_lead. When a linked task is completed, a note is added on the lead.` : ' DudeHub CRM is not connected to this workspace.')
    + (ctx.key.ro ? ' This key is read-only: you can look things up but not change anything.' : '');
}
async function callTool(me, ctx, name, args) {
  const t = TOOLS[name];
  if (!t || (t.write && ctx.key.ro) || (t.crm && !CRM.conn())) { const e = new Error(!t ? 'Unknown tool: ' + name : t.crm ? 'DudeHub CRM isn’t connected to this workspace.' : 'This access key is read-only, so ' + name + ' isn’t available.'); e.code = -32602; throw e; }
  try {
    const data = await t.fn(me, args && typeof args === 'object' ? args : {}, ctx);
    return { content: [{ type: 'text', text: JSON.stringify(data, null, 1) }], structuredContent: data && typeof data === 'object' && !Array.isArray(data) ? data : { result: data }, isError: false };
  } catch (e) {
    if (e instanceof TK.ToolError || t.crm || /CRM/.test(e.message)) return { content: [{ type: 'text', text: e.message }], isError: true };
    throw e;
  }
}
async function handle(me, ctx, msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
  const { id, method } = msg, params = msg.params || {};
  if (method == null || id == null) return null;
  try {
    let result;
    if (method === 'initialize') result = { protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: instructions(me, ctx) };
    else if (method === 'ping') result = {};
    else if (method === 'tools/list') result = { tools: toolList(ctx) };
    else if (method === 'tools/call') result = await callTool(me, ctx, params.name, params.arguments);
    else if (method === 'resources/list' || method === 'prompts/list') result = { [method.split('/')[0]]: [] };
    else return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
    return { jsonrpc: '2.0', id, result };
  } catch (e) {
    if (e.code === -32602) return { jsonrpc: '2.0', id, error: { code: -32602, message: e.message } };
    console.error('mcp', e); return { jsonrpc: '2.0', id, error: { code: -32603, message: 'Server error' } };
  }
}

async function endpoint(req, res) {
  if (req.method === 'OPTIONS') return json(res, 204, null);
  if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST', 'Content-Type': 'text/plain' }); return res.end('This is the Dude MCP endpoint. Connect an AI assistant to it (POST, signed in or with an access key).'); }
  const o = req.headers.origin;
  if (o && o.replace(/\/+$/, '') !== issuer(req) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) return json(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32003, message: 'Requests from this website aren’t allowed.' } });
  const auth = authenticate(req, res);
  if (!auth) return;
  let body;
  try { body = JSON.parse(await readRaw(req) || 'null'); } catch (e) { return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: send JSON-RPC 2.0.' } }); }
  const ctx = { key: auth.key };
  if (Array.isArray(body)) { const out = (await Promise.all(body.map(m => handle(auth.user, ctx, m)))).filter(Boolean); return out.length ? json(res, 200, out) : json(res, 202, null); }
  const r = await handle(auth.user, ctx, body);
  return r ? json(res, 200, r) : json(res, 202, null);
}

// ---------------------------------------------------------------- OAuth 2.1 (so "Connect" works in claude.ai, ChatGPT and others)
function redirectOk(uri) {
  try { const u = new URL(uri); if (u.hash) return false; return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) || /^[a-z][a-z0-9+.-]*:$/.test(u.protocol) && !['http:', 'https:', 'javascript:', 'data:', 'file:'].includes(u.protocol); } catch (e) { return false; }
}
const DIR = () => C.DIR;
async function fetchClientDoc(url) {
  try {
    const u = new URL(url); if (u.protocol !== 'https:') return null;
    const dns = require('dns').promises, net = require('net');
    const addrs = await dns.lookup(u.hostname, { all: true });
    const priv = a => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1|f[cd]|fe80)/i.test(a);
    if (!addrs.length || addrs.some(x => priv(x.address) || !net.isIP(x.address))) return null;
    const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000), redirect: 'error' });
    const doc = JSON.parse((await r.text()).slice(0, 65536));
    if (!doc || doc.client_id !== url) return null;
    const uris = (doc.redirect_uris || []).filter(x => typeof x === 'string' && redirectOk(x));
    return uris.length ? { name: String(doc.client_name || u.hostname).slice(0, 80), redirect_uris: uris } : null;
  } catch (e) { return null; }
}
async function getClient(id) {
  if (!id) return null;
  let c = DIR().oauthClients[id];
  if (!c && /^https:\/\//.test(id)) {
    const doc = await fetchClientDoc(id);
    if (doc) { c = DIR().oauthClients[id] = { client_id: id, name: doc.name, redirect_uris: doc.redirect_uris, method: 'none', kind: 'metadata_document', created: new Date().toISOString() }; C.saveDir(); }
  }
  return c || null;
}
function clientAuthOk(req, c, f) {
  if (c.method === 'none') return true;
  let secret = f.client_secret;
  const b = /^Basic\s+(.+)$/.exec(req.headers.authorization || '');
  if (!secret && b) { const [u, p] = Buffer.from(b[1], 'base64').toString().split(':'); if (decodeURIComponent(u) === c.client_id) secret = decodeURIComponent(p || ''); }
  return !!(secret && c.secret && crypto.timingSafeEqual(Buffer.from(C.sha(secret)), Buffer.from(c.secret)));
}
const regHits = [];
function issue(user, client, scope, ro, existing) {
  const access = `dud_${C.wsId()}_${C.rnd(24)}`, refresh = `dur_${C.wsId()}_${C.rnd(32)}`;
  const keys = C.D().keys;
  let row = existing;
  if (row) { for (const [h, k] of Object.entries(keys)) if (k === row) delete keys[h]; }
  else row = { id: 'k' + C.rnd(6), uid: user.id, name: client.name.slice(0, 60), ro, kind: 'oauth', client: client.client_id, created: new Date().toISOString(), last: null, uses: 0, hint: 'app: ' + client.name.slice(0, 20), scope };
  row.exp = Date.now() + ACCESS_TTL * 1000; row.refresh = C.sha(refresh); row.rexp = Date.now() + REFRESH_TTL;
  keys[C.sha(access)] = row;
  C.save(true);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_TTL, refresh_token: refresh, scope: row.scope || scope };
}

function consentPage(o) {
  const body = o.error ? `<h1>Can’t connect</h1><p class="m">${P.esc(o.error)}</p><a class="b" href="/">Go to Dude</a>` : `
<h1>Connect ${P.esc(o.client.name)} to Dude?</h1>
<p class="m"><b>${P.esc(o.client.name)}</b> wants to work in <b>${P.esc(o.ws)}</b> as <b>${P.esc(o.user.name)}</b>. It will see what you can see and act with your access. Afterwards it sends you back to <b>${P.esc(o.host)}</b>.</p>
<ul><li>Read your tasks, projects, people and today’s attendance</li>${o.wantWrite ? '<li>Create and update tasks, unless you choose read-only</li>' : ''}<li>You can disconnect it any time in Settings → AI assistants</li></ul>
<form method="post">${Object.entries(o.params).filter(([k]) => k !== 'decision' && k !== 'read_only').map(([k, v]) => `<input type="hidden" name="${P.esc(k)}" value="${P.esc(v)}">`).join('')}
${o.wantWrite ? '<label class="c"><input type="checkbox" name="read_only" value="1"> Read-only (look things up, change nothing)</label>' : ''}
<div class="r"><button class="b g" name="decision" value="deny">Cancel</button><button class="b" name="decision" value="allow">Allow</button></div></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>Connect an app · Dude</title>
<style>body{margin:0;font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;background:#f4f4f6;color:#111;display:grid;place-items:center;min-height:100vh}
.k{background:#fff;border:1px solid #e5e5ea;border-radius:20px;padding:30px;max-width:460px;margin:20px}.lg{display:flex;gap:10px;align-items:center;font-weight:700;margin-bottom:18px}.lg svg{width:30px;height:30px}
h1{font-size:21px;margin:0 0 8px}.m{color:#555;margin:0 0 12px}ul{padding-left:18px;color:#333}.c{display:flex;gap:8px;align-items:center;margin:14px 0;font-size:14px}.r{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}
.b{background:#111;color:#fff;border:0;border-radius:11px;padding:11px 18px;font-weight:600;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}.b.g{background:#ececf0;color:#111}
@media(prefers-color-scheme:dark){body{background:#0f0f12;color:#eee}.k{background:#18181b;border-color:#2a2a30}.m,ul{color:#bbb}.b{background:#fff;color:#111}.b.g{background:#2a2a30;color:#eee}}</style></head>
<body><div class="k"><div class="lg"><svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#111113"/><circle cx="134" cy="186" r="44" fill="#7c85e8"/><circle cx="134" cy="326" r="44" fill="#7c85e8"/><path fill="#fff" fill-rule="evenodd" d="M226 122h60a134 134 0 0 1 0 268h-60a18 18 0 0 1-18-18V140a18 18 0 0 1 18-18Zm46 64v140h14a70 70 0 0 0 0-140Z"/></svg>Dude</div>${body}</div></body></html>`;
}
function html(res, code, body) { res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }); res.end(body); }

async function oauth(req, res, url, sessionUser) {
  const p = url.pathname, iss = issuer(req);
  if (req.method === 'OPTIONS') return json(res, 204, null);
  if (p === '/.well-known/oauth-protected-resource' || p === '/.well-known/oauth-protected-resource/mcp')
    return json(res, 200, { resource: iss + '/mcp', authorization_servers: [iss], scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: 'Dude' });
  if (p === '/.well-known/oauth-authorization-server' || p === '/.well-known/openid-configuration')
    return json(res, 200, { issuer: iss, authorization_endpoint: iss + '/oauth/authorize', token_endpoint: iss + '/oauth/token', registration_endpoint: iss + '/oauth/register', revocation_endpoint: iss + '/oauth/revoke',
      response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'], revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
      scopes_supported: SCOPES, client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true });

  if (p === '/oauth/register' && req.method === 'POST') {
    const now = Date.now(); while (regHits.length && now - regHits[0] > 36e5) regHits.shift();
    if (regHits.length > 200) return oerr(res, 'slow_down', 'Too many registrations. Try again later.', 429);
    regHits.push(now);
    let meta; try { meta = JSON.parse(await readRaw(req, 65536) || '{}'); } catch (e) { return oerr(res, 'invalid_client_metadata', 'Send JSON.'); }
    const uris = meta.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(u => typeof u === 'string' && u.length < 500 && redirectOk(u))) return oerr(res, 'invalid_redirect_uri', 'Give 1–10 redirect URIs, each https:// (or http://localhost).');
    const method = meta.token_endpoint_auth_method || 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return oerr(res, 'invalid_client_metadata', 'Unsupported token_endpoint_auth_method.');
    const name = String(meta.client_name || 'AI assistant').replace(/[\x00-\x1f<>]/g, '').slice(0, 80) || 'AI assistant';
    const client_id = 'dudcli_' + C.rnd(16), secret = method !== 'none' ? C.rnd(32) : null;
    DIR().oauthClients[client_id] = { client_id, name, redirect_uris: uris, method, secret: secret ? C.sha(secret) : null, kind: 'registered', created: new Date().toISOString() };
    C.saveDir();
    const out = { client_id, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: method };
    if (secret) Object.assign(out, { client_secret: secret, client_secret_expires_at: 0 });
    return json(res, 201, out);
  }

  if (p === '/oauth/authorize') {
    let a = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') a = Object.assign(a, Object.fromEntries(new URLSearchParams(await readRaw(req, 65536))));
    const c = await getClient(a.client_id);
    if (!c) return html(res, 400, consentPage({ error: 'This app isn’t registered with Dude. Remove the connector and add it again.' }));
    let ru = a.redirect_uri || (c.redirect_uris.length === 1 ? c.redirect_uris[0] : '');
    if (!c.redirect_uris.includes(ru)) return html(res, 400, consentPage({ error: 'The app asked to send you back to an address it didn’t register. Access was not given.' }));
    const back = params => { params.iss = iss; if (a.state) params.state = a.state; res.writeHead(302, { Location: ru + (ru.includes('?') ? '&' : '?') + new URLSearchParams(params), 'Cache-Control': 'no-store' }); res.end(); };
    if (a.response_type !== 'code') return back({ error: 'unsupported_response_type', error_description: 'Only response_type=code is supported.' });
    if (a.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(a.code_challenge || '')) return back({ error: 'invalid_request', error_description: 'PKCE with S256 is required.' });
    if (a.resource && ![iss + '/mcp', iss].includes(a.resource.replace(/\/+$/, ''))) return back({ error: 'invalid_target', error_description: 'Unknown resource.' });
    const scopes = (a.scope || SCOPES.join(' ')).split(/\s+/).filter(s => SCOPES.includes(s));
    const user = sessionUser(req);
    if (!user) { res.writeHead(302, { Location: '/?next=' + encodeURIComponent(url.pathname + url.search), 'Cache-Control': 'no-store' }); return res.end(); }
    if (!enabled()) return html(res, 403, consentPage({ error: `AI assistant access is switched off for ${C.wsName()}. Ask the owner to switch it on in Settings → AI assistants.` }));
    const wantWrite = !scopes.length || scopes.includes('dude.write');
    if (req.method === 'GET') return html(res, 200, consentPage({ client: c, user, ws: C.wsName(), host: new URL(ru).hostname || ru, wantWrite, params: a }));
    // POST: the form came from our own consent page (same origin)
    const o = req.headers.origin; if (o && o.replace(/\/+$/, '') !== iss) return html(res, 403, consentPage({ error: 'That request didn’t come from Dude.' }));
    if (a.decision !== 'allow') return back({ error: 'access_denied', error_description: 'You chose not to connect.' });
    const ro = !!a.read_only || !wantWrite;
    const code = C.rnd(32);
    DIR().oauthCodes[C.sha(code)] = { client: c.client_id, ws: C.wsId(), uid: user.id, ru, challenge: a.code_challenge, scope: ro ? 'dude.read' : 'dude.read dude.write', ro, exp: Date.now() + CODE_TTL };
    C.saveDir();
    return back({ code });
  }

  if (p === '/oauth/token' && req.method === 'POST') {
    let f; try { f = formOf(req, await readRaw(req, 65536)); } catch (e) { return oerr(res, 'invalid_request', 'Bad body.'); }
    const b = /^Basic\s+(.+)$/.exec(req.headers.authorization || '');
    const cid = f.client_id || (b ? decodeURIComponent(Buffer.from(b[1], 'base64').toString().split(':')[0]) : '');
    const c = await getClient(cid);
    if (!c || !clientAuthOk(req, c, f)) return oerr(res, 'invalid_client', 'Unknown client or wrong client secret.', 401);
    if (f.grant_type === 'authorization_code') {
      const h = C.sha(f.code || ''), row = DIR().oauthCodes[h];
      if (!row || row.used || row.exp < Date.now() || row.client !== c.client_id) return oerr(res, 'invalid_grant', 'That sign-in code is invalid, used or expired. Connect again.');
      row.used = Date.now(); C.saveDir();
      if (f.redirect_uri && f.redirect_uri !== row.ru) return oerr(res, 'invalid_grant', 'redirect_uri doesn’t match.');
      const v = f.code_verifier || '', calc = crypto.createHash('sha256').update(v).digest('base64url');
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(v) || calc !== row.challenge) return oerr(res, 'invalid_grant', 'PKCE check failed.');
      if (!C.enter(row.ws)) return oerr(res, 'invalid_grant', 'That workspace no longer exists.');
      const user = C.U(row.uid);
      if (!user || user.status !== 'Active') return oerr(res, 'invalid_grant', 'That person no longer has access.');
      return json(res, 200, issue(user, c, row.scope, row.ro));
    }
    if (f.grant_type === 'refresh_token') {
      const m = /^dur_(w[0-9a-f]+)_/.exec(f.refresh_token || '');
      if (!m || !C.enter(m[1])) return oerr(res, 'invalid_grant', 'Refresh token is invalid. Connect again.');
      const h = C.sha(f.refresh_token), row = Object.values(C.D().keys).find(k => k.kind === 'oauth' && k.refresh === h);
      if (!row || row.revoked || row.client !== c.client_id || row.rexp < Date.now()) return oerr(res, 'invalid_grant', 'Refresh token is invalid, expired or revoked. Connect again.');
      const user = C.U(row.uid);
      if (!user || user.status !== 'Active') return oerr(res, 'invalid_grant', 'That person no longer has access.');
      return json(res, 200, issue(user, c, row.scope, row.ro, row));
    }
    return oerr(res, 'unsupported_grant_type', 'Use authorization_code or refresh_token.');
  }

  if (p === '/oauth/revoke' && req.method === 'POST') {
    let f = {}; try { f = formOf(req, await readRaw(req, 65536)); } catch (e) { /* ignore */ }
    const m = /^du[dr]_(w[0-9a-f]+)_/.exec(f.token || '');
    if (m && C.enter(m[1])) {
      const h = C.sha(f.token);
      for (const [kh, k] of Object.entries(C.D().keys)) if (k.kind === 'oauth' && (kh === h || k.refresh === h)) k.revoked = new Date().toISOString();
      C.save();
    }
    return json(res, 200, {});
  }
  res.writeHead(404); res.end();
}

const isOauthPath = p => p.startsWith('/.well-known/oauth') || p === '/.well-known/openid-configuration' || p.startsWith('/oauth/');
module.exports = { endpoint, oauth, isOauthPath, makeKey, keyList, revokeKey, enabled, toolSpecs: () => Object.values(TOOLS).map(t => ({ name: t.spec.name, title: t.spec.title, write: t.write, crm: t.crm })) };
