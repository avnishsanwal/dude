// Task and project operations done on the server (used by the MCP server).
// They follow the same rules as the app: who can see a task, who can change it, timers, sub-tasks.
'use strict';
const C = require('./core');
const mail = require('./mail');
const P = require('./pages');

const ST = { backlog: 'Backlog', todo: 'To do', progress: 'In progress', review: 'In review', done: 'Done', canceled: 'Canceled' };
const PRI = ['Urgent', 'High', 'Medium', 'Low'];
const closed = s => s === 'done' || s === 'canceled';
const TZ = 'Asia/Kolkata';
const fmt = (d, o) => new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: TZ }, o)).format(d);
const stamp = () => fmt(new Date(), { month: 'short', day: 'numeric' }) + ', ' + fmt(new Date(), { hour: '2-digit', minute: '2-digit', hour12: false });
const lg = x => ({ t: stamp(), x });

class ToolError extends Error {}

function dueFrom(s) {
  if (s == null || s === '') return 'No date';
  s = String(s).trim().toLowerCase();
  let d;
  const today = new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
  if (s === 'today') d = today;
  else if (s === 'tomorrow') d = new Date(today.getTime() + 864e5);
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) d = new Date(s + 'T12:00:00');
  else throw new ToolError('Give the due date as YYYY-MM-DD, "today" or "tomorrow".');
  if (isNaN(d)) throw new ToolError('That due date isn’t valid.');
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
const dur = ms => { const m = Math.round((ms || 0) / 6e4); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60) + 'm'; };
const projects = () => C.keysOf('proj/').map(k => ({ key: k.slice(5), name: C.item(k), meta: C.projMeta(k.slice(5)) || {} }));
const tasks = () => C.keysOf('tasks/').map(k => C.item(k));
const getTask = id => C.item('tasks/' + String(id || '').trim().toUpperCase()) || C.item('tasks/' + String(id || '').trim());
const name = id => (C.U(id) || {}).name || (id ? id : 'Nobody');

function findUser(ref) {
  if (!ref) return null;
  const r = String(ref).trim().toLowerCase();
  const all = C.users().filter(u => u.status === 'Active');
  return all.find(u => u.id === r || u.email === r) || all.find(u => u.name.toLowerCase() === r) || all.find(u => u.name.toLowerCase().startsWith(r)) || null;
}
function findProject(ref) {
  if (!ref) return null;
  const r = String(ref).trim().toLowerCase();
  return projects().find(p => p.key.toLowerCase() === r) || projects().find(p => String(p.name).toLowerCase() === r) || projects().find(p => String(p.name).toLowerCase().includes(r)) || null;
}

function view(t, full) {
  const v = {
    id: t.id, title: t.title, project: C.item('proj/' + t.p) || t.p, status: ST[t.s] || t.s, status_key: t.s, assignee: name(t.a), assignee_id: t.a || null,
    created_by: name(t.by), priority: t.pri, due: t.due || 'No date', estimate_hours: t.est, time_spent: dur(t.spent + (t.since ? Date.now() - t.since : 0)),
    timer_running: !!t.since, parent: t.parent || null,
  };
  if (t.crm) v.crm_lead = t.crm;
  const b = blockers(t); if (b.length) v.blocked_by = b.map(x => x.id);
  if (t.rep) v.repeats = REPN[t.rep.every];
  if (t.start) v.start = t.start;
  if (full) {
    v.description = t.desc || '';
    v.checklist = (t.check || []).map(c => ({ text: c.x || c.t || c.text, done: !!(c.d || c.done) }));
    v.subtasks = tasks().filter(x => x.parent === t.id).map(x => ({ id: x.id, title: x.title, status: ST[x.s] }));
    v.comments = (t.cmts || []).slice(-10).map(c => ({ by: name(c.by), text: c.x, at: c.at }));
    v.history = (t.log || []).slice(-10).map(l => l.t + ': ' + l.x);
  }
  return v;
}

function notify(from, to, n) {
  const u = C.U(to);
  if (!u || to === from.id) return;
  const id = 'n' + C.rnd(5);
  C.put('notifs/' + id, Object.assign({ id, to, at: Date.now(), read: false, from: from.id }, n));
  if (n.email && u.status === 'Active') mail.send({ to: u.email, subject: n.title, title: n.title, html: `<p>${P.esc(n.body || '')}</p>`, text: n.body || '', button: ['Open in Dude', (process.env.PUBLIC_URL || '') + '/#board'], fromName: from.name, replyTo: from.email });
}

function list(me, a) {
  let out = tasks().filter(t => C.canSeeTask(me, t));
  const st = a.status || 'open';
  if (st === 'open') out = out.filter(t => !closed(t.s)); else if (st !== 'all') out = out.filter(t => t.s === st);
  if (a.mine) out = out.filter(t => t.a === me.id);
  if (a.assignee) { const u = findUser(a.assignee); if (!u) throw new ToolError('No active person matches "' + a.assignee + '". Use list_people.'); out = out.filter(t => t.a === u.id); }
  if (a.project) { const p = findProject(a.project); if (!p) throw new ToolError('No project matches "' + a.project + '". Use list_projects.'); out = out.filter(t => t.p === p.key); }
  if (a.query) { const q = String(a.query).toLowerCase(); out = out.filter(t => (t.title + ' ' + t.id + ' ' + (t.desc || '')).toLowerCase().includes(q)); }
  if (a.crm_lead) out = out.filter(t => t.crm && String(t.crm.id) === String(a.crm_lead));
  const order = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
  out.sort((x, y) => (order[x.pri] ?? 9) - (order[y.pri] ?? 9));
  const lim = Math.min(Math.max(+a.limit || 25, 1), 100);
  return { count: out.length, tasks: out.slice(0, lim).map(t => view(t)) };
}

function create(me, a) {
  const title = C.clean(a.title, 200);
  if (!title) throw new ToolError('Give the task a title.');
  let p = a.project ? findProject(a.project) : null;
  if (a.parent) { const pt = getTask(a.parent); if (!pt || !C.canSeeTask(me, pt)) throw new ToolError('Parent task not found.'); p = findProject(pt.p); }
  if (!p) {
    const mine = projects().filter(x => C.canSeeProj(me, x.key));
    if (mine.length === 1) p = mine[0];
    else throw new ToolError(mine.length ? 'Which project? Use one of: ' + mine.map(x => x.name).join(', ') : 'There are no projects you can add tasks to yet. Create a project in Dude first.');
  }
  if (!C.canSeeProj(me, p.key)) throw new ToolError('You aren’t a member of the project ' + p.name + '.');
  let asg = me;
  if (a.assignee) { asg = findUser(a.assignee); if (!asg) throw new ToolError('No active person matches "' + a.assignee + '". Use list_people.'); }
  if (me.role === 'Member' && asg.id !== me.id) throw new ToolError('Members can only create tasks for themselves. Ask a team lead to assign it.');
  const pri = PRI.includes(a.priority) ? a.priority : 'Medium';
  const n = (+C.item('seq/' + p.key) || 0) + 1;
  let id = `${p.key}-${n}`, k = n;
  while (C.item('tasks/' + id)) id = `${p.key}-${++k}`;
  C.put('seq/' + p.key, k);
  const t = {
    id, title, p: p.key, s: 'todo', a: asg.id, by: me.id, pri, due: dueFrom(a.due), est: Math.max(0.5, +a.estimate_hours || 2), spent: 0, since: null,
    parent: a.parent ? getTask(a.parent).id : null, labels: [], desc: C.clean(a.description, 5000), check: [], files: [], cmts: [], rel: [],
    log: [lg(`Created by ${me.name} via AI assistant`)], at: Date.now(),
  };
  if (a.crm_lead) t.crm = a.crm_lead;
  C.put('tasks/' + id, t);
  if (asg.id !== me.id) notify(me, asg.id, { kind: 'assign', title: `${me.name.split(' ')[0]} assigned you ${id}`, body: `${title} · ${pri}${t.due !== 'No date' ? ' · due ' + t.due : ''}`, task: id, email: true });
  C.save();
  return view(t, true);
}

function mayChange(me, t) {
  if (!C.canSeeTask(me, t)) throw new ToolError('Task not found.');
  if (me.role === 'Member' && t.a !== me.id && t.by !== me.id) throw new ToolError('You can only change tasks assigned to you or created by you.');
}

// projects can require sign-off: then only the project lead, an owner, or whoever handed the task out marks it done
function maySignOff(u, t) {
  const pm = C.item('pm/' + t.p);
  if (!pm || !pm.signoff) return true;
  return u.role === 'Owner' || pm.lead === u.id || (t.by === u.id && t.by !== t.a);
}
function move(me, t, to) {
  if (!ST[to]) throw new ToolError('Status must be one of: ' + Object.keys(ST).join(', '));
  if (t.s === to) return;
  if (to === 'progress' || to === 'review' || to === 'done') {
    const b = blockers(t);
    if (b.length) throw new ToolError(`${t.id} is blocked by ${b.map(x => x.id).join(', ')}. Finish ${b.length > 1 ? 'those' : 'that'} first.`);
  }
  if (to === 'done' && !maySignOff(me, t)) throw new ToolError(`${t.id} needs sign-off from the project lead. Move it to review instead.`);
  if (to === 'done') {
    const open = tasks().filter(x => x.parent === t.id && !closed(x.s));
    if (open.length) throw new ToolError(`Finish ${open.length} open sub-task(s) first: ${open.map(x => x.id).join(', ')}`);
  }
  const n = Date.now();
  if (t.since) { t.spent += n - t.since; t.since = null; }
  if (to === 'progress') { t.since = n; t.log.push(lg(t.spent ? 'Resumed, timer running' : 'Started, timer running')); }
  else if (to === 'review') t.log.push(lg(`Moved to review, timer paused at ${dur(t.spent)}`));
  else if (to === 'done') { t.doneAt = n; t.log.push(lg(`Completed in ${dur(t.spent)}`)); }
  else t.log.push(lg(`Moved to ${ST[to]}`));
  if (to === 'review' && t.by !== me.id && t.by !== t.a) notify(me, t.by, { kind: 'review', title: `${me.name.split(' ')[0]} moved ${t.id} to review`, body: t.title, task: t.id });
  if (to !== 'done') delete t.doneAt;
  const waiting = to === 'done' ? tasks().filter(x => x.id !== t.id && !closed(x.s) && blockers(x).some(b => b.id === t.id)) : [];
  t.s = to;
  // tell the people whose tasks were waiting on this one
  for (const x of waiting) if (!blockers(x, t).length) notify(me, x.a, { kind: 'unblock', title: `${x.id} is ready to start`, body: `${t.id} “${t.title}” is done, so “${x.title}” is no longer blocked.`, task: x.id });
}

// open tasks that must be finished before t can move on ("blocked by" on t, or "blocks t" on the other task).
// assumeDone: a task to treat as finished (used right before it is saved as done)
function blockers(t, assumeDone) {
  const ids = new Set((t.rel || []).filter(r => r.k === 'blocked').map(r => r.id));
  for (const x of tasks()) if ((x.rel || []).some(r => r.k === 'blocks' && r.id === t.id)) ids.add(x.id);
  return [...ids].map(getTask).filter(x => x && x.id !== t.id && !closed(x.s) && !(assumeDone && x.id === assumeDone.id));
}

// ---------- repeating tasks ----------
// a task with rep = { every: 'day' | 'week' | 'month', wd, dom, last } gets a fresh copy on each day it repeats.
// only the server makes the copies (so there are never duplicates), shortly after midnight in the company's time zone.
const DN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function dayIn(tz) {
  let k;
  try { k = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); } catch (e) { k = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date()); }
  return { key: k, d: new Date(k + 'T12:00:00Z') };
}
function workingDay(d, key) {
  const days = C.item('ws/days'), list = Array.isArray(days) && days.length ? days : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const hol = C.item('cfg/hol') || [];
  return list.includes(DN[d.getUTCDay()]) && !(Array.isArray(hol) && hol.some(h => h && h.d === key));
}
function repeatsOn(rep, d, key) {
  if (rep.every === 'day') return workingDay(d, key);
  if (rep.every === 'week') return d.getUTCDay() === rep.wd;
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return d.getUTCDate() === Math.min(rep.dom, last);
}
const REPN = { day: 'every working day', week: 'every week', month: 'every month' };
function spawnRecurring() {
  let made = 0;
  const { key, d } = dayIn(C.item('ws/tz') || TZ);
  for (const root of tasks()) {
    const rep = root.rep;
    if (!rep || root.parent || root.s === 'canceled' || (rep.last && rep.last >= key) || !repeatsOn(rep, d, key)) continue;
    if (!C.item('proj/' + root.p)) continue;
    const by = C.U(root.by) || C.users().find(u => u.role === 'Owner' && u.status === 'Active') || { id: root.by, name: 'Dude' };
    const asg = C.U(root.a) && C.U(root.a).status === 'Active' ? root.a : by.id;
    const n = (+C.item('seq/' + root.p) || 0) + 1;
    let id = `${root.p}-${n}`, k = n;
    while (C.item('tasks/' + id)) id = `${root.p}-${++k}`;
    C.put('seq/' + root.p, k);
    const due = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const t = {
      id, title: root.title, p: root.p, s: 'todo', a: asg, by: root.by, pri: root.pri, due, est: root.est, spent: 0, since: null, parent: null,
      labels: (root.labels || []).slice(), desc: root.desc || '', check: (root.check || []).map(c => ({ t: c.t, d: false })), files: [], cmts: [], rel: [],
      log: [lg(`Created automatically from ${root.id}, which repeats ${REPN[rep.every]}`)], from: root.id, at: Date.now(),
    };
    C.put('tasks/' + id, t);
    C.put('tasks/' + root.id, Object.assign({}, root, { rep: Object.assign({}, rep, { last: key }) }));
    notify(by, asg, { kind: 'assign', title: `New repeating task ${id}`, body: `${t.title} · due ${due}`, task: id });
    made++;
  }
  if (made) C.save();
  return made;
}

function update(me, a) {
  const cur = getTask(a.task_id);
  if (!cur) throw new ToolError('Task not found. Use list_tasks to find its id.');
  mayChange(me, cur);
  const t = JSON.parse(JSON.stringify(cur));
  t.log = t.log || []; t.cmts = t.cmts || [];
  const changed = [];
  if (a.title) { t.title = C.clean(a.title, 200); changed.push('title'); }
  if (a.description !== undefined) { t.desc = C.clean(a.description, 5000); changed.push('description'); }
  if (a.priority) { if (!PRI.includes(a.priority)) throw new ToolError('Priority must be Urgent, High, Medium or Low.'); t.pri = a.priority; changed.push('priority'); }
  if (a.due !== undefined) { t.due = dueFrom(a.due); changed.push('due date'); }
  if (a.assignee) {
    const u = findUser(a.assignee);
    if (!u) throw new ToolError('No active person matches "' + a.assignee + '".');
    if (me.role === 'Member' && u.id !== me.id) throw new ToolError('Members can’t reassign tasks to other people.');
    if (u.id !== t.a) { t.log.push(lg(`Assigned to ${u.name} by ${me.name}`)); t.a = u.id; changed.push('assignee'); notify(me, u.id, { kind: 'assign', title: `${me.name.split(' ')[0]} assigned you ${t.id}`, body: t.title, task: t.id, email: true }); }
  }
  if (a.status) { move(me, t, a.status); changed.push('status'); }
  if (a.comment) { t.cmts.push({ by: me.id, x: C.clean(a.comment, 1000), at: stamp() }); changed.push('comment'); }
  if (a.crm_lead !== undefined) { if (a.crm_lead) t.crm = a.crm_lead; else delete t.crm; changed.push('CRM lead'); }
  if (!changed.length) throw new ToolError('Nothing to change. Give status, assignee, priority, due, title, description or comment.');
  if (changed.some(c => c !== 'comment' && c !== 'status')) t.log.push(lg(`${me.name} changed ${changed.filter(c => c !== 'comment' && c !== 'status').join(', ')} via AI assistant`));
  C.put('tasks/' + t.id, t);
  C.save();
  return { updated: changed, task: view(t, true), _before: cur };
}

function projectList(me) {
  return projects().filter(p => C.canSeeProj(me, p.key)).map(p => {
    const ts = tasks().filter(t => t.p === p.key && !t.parent);
    return { key: p.key, name: p.name, lead: name(p.meta.lead), due: p.meta.due || '', description: p.meta.desc || '', members: (p.meta.members || []).map(name), open_tasks: ts.filter(t => !closed(t.s)).length, done_tasks: ts.filter(t => t.s === 'done').length };
  });
}

function people(me) {
  return C.users().filter(u => u.status === 'Active' && C.canSeeUser(me, u.id)).map(u => ({ id: u.id, name: u.name, title: u.title, team: u.team, access: u.role === 'Lead' ? 'Team lead' : u.role, email: u.email }));
}

function todayKey() { const d = new Date(new Date().toLocaleString('en-US', { timeZone: TZ })); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
const ms = v => v && typeof v === 'object' && '$d' in v ? v.$d : (typeof v === 'number' ? v : null);
const hm = v => { const m = ms(v); return m ? fmt(new Date(m), { hour: '2-digit', minute: '2-digit', hour12: false }) : null; };
function attendance(me) {
  const k = todayKey(), R = C.cfg('R', { start: '09:30', grace: 10 });
  const out = [];
  for (const u of C.users()) {
    if (u.status !== 'Active' || !C.canSeeUser(me, u.id)) continue;
    const a = C.item('att/' + k + '|' + u.id) || {};
    let status = 'Not checked in';
    if (a.leave) status = 'On leave';
    else if (a.out) status = 'Checked out';
    else if (a.onBreak) status = 'On a break';
    else if (a.in) status = 'Working';
    out.push({ name: u.name, team: u.team, status, checked_in: hm(a.in), checked_out: hm(a.out), breaks: (a.breaks || []).length });
  }
  return { date: k, shift_starts: R.start, people: out, working: out.filter(x => x.status === 'Working').length, not_in: out.filter(x => x.status === 'Not checked in').length };
}

module.exports = { spawnRecurring, blockers, ToolError, list, create, update, getTask, view, projectList, people, attendance, findProject, findUser, ST, PRI, closed , maySignOff};
