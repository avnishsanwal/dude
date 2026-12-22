// Drives the real Windows app (a test build) against a real Dude server: node windows/test/app.mjs <Dude.exe> <screenshot folder>
import { spawn } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const REPO = path.resolve(import.meta.dirname, '../..'), EXE = path.resolve(process.argv[2]), SNAP = path.resolve(process.argv[3]), DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dude-')), PORT = 8823, B = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const srv = spawn('node', ['-r', path.join(import.meta.dirname, 'google.cjs'), 'server/server.js'], { cwd: REPO, env: { ...process.env, DATA_DIR: DATA, PORT: String(PORT), PUBLIC_URL: B, ALLOW_SIGNUP: '1', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gs', G_EMAIL: 'm@x.test', DUDE_SWEEP_MS: '700' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
for (let i = 0; i < 50; i++) { try { await fetch(B + '/healthz'); break; } catch { await sleep(100); } }
class User {
  constructor() { this.c = ''; }
  async call(m, p, body) {
    const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'dude', cookie: this.c }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    for (const x of r.headers.getSetCookie?.() || []) { const kv = x.split(';')[0]; if (kv.startsWith('dude')) this.c = kv; }
    let j = {}; try { j = await r.json(); } catch {} j._s = r.status; return j;
  }
  async sync(changes) { const r = await this.call('POST', '/api/sync', { changes }); return r.rejected || []; }
  async all() { const r = await this.call('GET', '/api/sync?since=0'); const o = {}; for (const it of r.items || []) if (!it.del) o[it.k] = it.v; return o; }
}
const day = n => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now() + n * 864e5);
const TODAY = day(0);
const O = new User();
const su = await O.call('POST', '/api/signup', { email: 'o@x.test', password: 'longpass1' });
await O.call('POST', '/api/signup/' + su.next, { choice: 'new' });
await O.call('POST', '/api/onboard', { name: 'Own Er', phone: '+91 9876543210', company: 'QA Co' });
await O.sync([{ k: 'depts/Design', v: { lead: '' } }, { k: 'ws/days', v: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] }]);
async function invite(email, team, role) {
  const r = await O.call('POST', '/api/invite', { email, name: email[0].toUpperCase(), team, role });
  const u = new User(); await u.call('POST', '/api/token/' + decodeURIComponent(r.link.split('t=').pop()), { password: 'longpass9', name: email[0].toUpperCase() });
  await u.call('POST', '/api/onboard', { name: email.split('@')[0].toUpperCase() + ' Person', phone: '+91 9876543211' });
  u.id = (await u.call('GET', '/api/state')).me; return u;
}
const L = await invite('l@x.test', 'Design', 'Lead'), M = await invite('m@x.test', 'Design', 'Member'), N = await invite('n@x.test', 'Design', 'Member');

await O.sync([{ k: 'proj/AB', v: 'Alpha' }, { k: 'pm/AB', v: { color: '#5b5bd6', lead: L.id, by: L.id, members: [L.id, M.id], due: '', desc: '' } }, { k: 'cfg/R', v: { start: '09:30', grace: 10, early: 15, end: '18:30', std: 9, mode: 'end', leaveGrace: 0, half: 4, brkMax: 60, autoOut: 9, awayMin: 1 } }]);
await L.sync([{ k: 'tasks/AB-1', v: { id: 'AB-1', title: 'Homepage banner', p: 'AB', s: 'progress', a: M.id, by: L.id, pri: 'High', due: 'No date', est: 2, spent: 0, since: null, parent: null, labels: [], desc: '', check: [], files: [], cmts: [], rel: [], log: [] } }]);
let app, buf = '', err = '', ending = false;
function start(...args) {
  buf = ''; ending = false;
  const a = app = spawn(EXE, args, { env: { ...process.env, DUDE_URL: B, DUDE_NOBROWSER: '1', DUDE_FEED: B + '/none' }, stdio: ['pipe', 'pipe', 'pipe'] });
  a.stdout.on('data', d => buf += d); a.stderr.on('data', d => err += d);
  a.on('exit', c => { if (!ending) { console.log('APP EXIT', c, err.slice(-1500)); srv.kill(); process.exit(1); } });
  return until(() => /^ready/m.test(buf), 30000);
}
async function cmd(c, ms = 8000) { const key = c.split(' ')[0] + ' ', from = buf.length; app.stdin.write(c + '\n'); for (let i = 0; i < ms / 50; i++) { await sleep(50); const l = buf.slice(from).split(/\r?\n/).slice(0, -1).find(x => x.startsWith(key) || x === '?'); if (l) return l.slice(key.length); } return 'TIMEOUT'; }
const until = async (f, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const r = await f(); if (r) return r; await sleep(100); } return false; };
// (a person's own requests count as their device being open, so checks read through the lead instead)
const att = async () => (await L.all())['att/' + TODAY + '|' + M.id];
const text = () => cmd('js return document.body.innerText');
const snap = n => cmd('screen ' + path.join(SNAP, n + '.png'));

ok(await start(), 'the app starts and its page engine loads'); 
ok(await until(async () => /password/i.test(await text())), 'sign-in page loads: ' + (await text()).slice(0, 150));
ok(/not signed in/.test(await cmd('bar')), 'tray says not signed in');
await snap('1-signin');
// Google: the app hands over to the browser; here the test follows the links and Windows opens the dude-mac: address
await cmd(`js document.querySelector('a[href^="/auth/google"]').click()`);
ok(await until(() => /^outside .*app=/m.test(buf)), 'Google sign-in goes to the browser');
let link = buf.match(/^outside (\S*app=\S+)/m)?.[1], jar = '';
for (let i = 0; i < 5 && link?.startsWith('http'); i++) { const r = await fetch(link, { redirect: 'manual', headers: { cookie: jar } }); jar = [jar, ...(r.headers.getSetCookie?.() || []).map(x => x.split(';')[0])].filter(Boolean).join('; '); link = r.headers.get('location'); }
ok(link?.startsWith('dude-mac://signin?code='), 'the server sends the browser back to the app: ' + String(link).slice(0, 60));
if (link) spawn('rundll32', ['url.dll,FileProtocolHandler', link], { env: { ...process.env, DUDE_URL: B } });
ok(await until(async () => /Not checked in/.test(await cmd('bar')), 20000), 'Google sign-in signs the app in: ' + await cmd('bar'));
await cmd(`js window.__old=1;await fetch('/api/logout',{method:'POST'});location.reload()`); await until(async () => await cmd(`js return document.readyState+!window.__old+/password/i.test(document.body.innerText)`) === 'completetruetrue');
ok(await until(async () => /not signed in/.test(await cmd('bar'))), 'signing out clears the tray');
await cmd(`js await fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'m@x.test',password:'longpass9'})});location.reload()`);
ok(await until(async () => /Not checked in/.test(await cmd('bar'))), 'signed in: not checked in yet');
let m = await cmd('menu'); ok(/Check in/.test(m) && /New task/.test(m) && !/Check out/.test(m), 'menu before check-in: ' + m);
ok(await cmd('pick Check in') === 'ok' && await until(async () => (await att())?.in), 'check in from the tray reaches the server');
ok(await until(async () => /Checked in/.test(await cmd('bar'))), 'tray shows checked in');
m = await cmd('menu'); ok(/Take a break\[Lunch/.test(m) && /Check out/.test(m), 'menu while working: ' + m);
let t = (await M.all())['tasks/AB-1']; await M.sync([{ k: 'tasks/AB-1', v: { ...t, since: Date.now() - 65 * 6e4 } }]);
ok(await until(async () => /timer 1h 5m.*AB-1 Homepage banner/.test(await cmd('bar'))), 'running timer shows in the tray: ' + await cmd('bar'));
await cmd(`js DudeApp.open('AB-1')`); await sleep(500); await cmd('openmenu'); await sleep(700); await snap('2-working'); await cmd('closemenu');
await cmd('pick Lunch'); ok(await until(async () => (await att())?.onBreak?.type === 'lunch'), 'break from the tray'); ok(await until(async () => /break Lunch/.test(await cmd('bar'))), 'tray shows the break');
await cmd('pick Resume work'); ok(await until(async () => !(await att())?.onBreak), 'resume from the tray');
await L.sync([{ k: 'notifs/nzz1', v: { id: 'nzz1', to: M.id, at: Date.now(), read: false, kind: 'assign', title: 'Test from lead', body: 'hello', task: 'AB-1' } }]);
ok(await until(async () => /Test from lead/.test(await cmd('note'))), 'a notification is sent to Windows'); await sleep(1200); await snap('3-notification');
await cmd('pick New task'); ok(await until(async () => /true/i.test(await cmd(`js return String(!!document.querySelector('#layer .modal'))`))), 'New task opens the form'); await snap('4-new');
await cmd(`js document.querySelector('#layer').innerHTML=''`);
await cmd(`js location.hash='#settings'`); await until(async () => /On this device/.test(await cmd(`js [...document.querySelectorAll('button,a')].find(x=>/^Notifications$/.test(x.textContent.trim()))?.click();return document.body.innerText`)));
await cmd(`js DudeApp.act('pmenu')`); ok(/Help/.test(await cmd(`js return document.querySelector('#pm').innerText`)) && !/Install/.test(await cmd(`js return document.querySelector('#pm').innerText`)), 'no Install app in the profile menu'); await cmd(`js document.querySelector('#pm').remove()`);
ok(!/Install Dude as an app/.test(await text()), 'no Install app in settings');
ok(/Windows Settings → System → Notifications/.test(await text()), 'settings page knows it is the Windows app'); ok(!/couldn’t be shown/.test(await text()), 'pages draw');
await cmd('suspend'); let a = await att(); ok(a.onBreak?.type === 'away', 'sleep puts them on a break before the computer stops: ' + JSON.stringify(a.onBreak));
await cmd('resume'); ok(await until(async () => /break Away/.test(await cmd('bar'))), 'after waking the tray shows the break'); ok((await att()).onBreak, 'still on a break until they resume');
await cmd('pick Resume work'); ok(await until(async () => !(await att())?.onBreak), 'resume after sleep');
// the away limit is 1 minute, so 80 seconds closed must not start a break
ok(/visible=False/.test(await cmd('close')), 'closing the window hides it'); await sleep(1200); await snap('5-closed'); await sleep(79000);
a = await att(); ok(!a.onBreak && a.breaks.length === 2, 'window closed for 80s with a 1-minute limit: no break');
await new Promise(r => spawn(EXE, [], { env: { ...process.env, DUDE_URL: B } }).on('exit', r)); ok(/True/.test(await cmd('visible')), 'opening Dude again shows the running window');
await cmd('pick Quit Dude'); ok(await until(async () => /Quit Dude while you’re checked in/.test(await cmd('dialog'))), 'quitting while checked in asks first'); await sleep(300); await snap('6-quit'); await cmd('press Keep running');
await cmd('pick Check out'); ok(await until(async () => (await att())?.out), 'check out from the tray'); ok(await until(async () => /Checked out/.test(await cmd('bar'))), 'tray shows checked out');
// the page's own questions
for (const [code, press, want] of [['confirm("Delete it?")', 'OK', 'true'], ['confirm("Delete it?")', 'Cancel', 'false'], ['prompt("New name","Banner")', 'Save', 'Banner']]) {
  await cmd(`js setTimeout(()=>{window.__r=String(${code})},0)`); ok(await until(async () => /Delete it|New name/.test(await cmd('dialog'))), 'the page can ask: ' + code); await cmd('press ' + press);
  ok(await until(async () => await cmd('js return window.__r') === want), `${code} + ${press} answers ${want}`);
}
ending = true; const gone = new Promise(r => app.on('exit', r)); app.stdin.write('pick Quit Dude\n'); ok(await Promise.race([gone.then(() => true), sleep(8000)]), 'Quit closes the app');
// started with Windows
ok(await start('--background'), 'starts in the background'); ok(await until(async () => /Checked out/.test(await cmd('bar')), 15000), 'still signed in, and the tray works with no window: ' + await cmd('bar')); ok(/False/.test(await cmd('visible')), 'no window is shown');
ok(/True/.test(await cmd('show')), 'the window opens from the tray'); await sleep(1500); await snap('7-from-background');
ending = true; app.stdin.write('exit\n'); await sleep(500); srv.kill();
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
