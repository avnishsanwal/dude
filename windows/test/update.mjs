// Installs an old test build, then updates it for real: node windows/test/update.mjs <old setup> <new setup> <real setup> <screenshot folder>
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto'; import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
const [OLD, NEW, REAL, SNAP] = process.argv.slice(2).map(p => path.resolve(p));
const PROGRAMS = path.join(process.env.LOCALAPPDATA, 'Programs'), DIR = path.join(PROGRAMS, 'Dude Test'), EXE = path.join(DIR, 'Dude.exe');
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL', m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const r = await f(); if (r) return r; await sleep(150); } return false; };
const ps = c => { try { return execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
const run = (f, a) => new Promise(r => spawn(f, a).on('exit', r));
const version = f => ps(`(Get-Item '${f}').VersionInfo.ProductVersion`);
const running = f => ps(`(Get-Process Dude -ErrorAction SilentlyContinue | Where-Object Path -eq '${f}').Id`);
const startup = n => ps(`(Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run).'${n}'`);
const QUIET = ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'];

// a throwaway update key
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = publicKey.export({ format: 'jwk' });
const PUB = Buffer.concat([Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]).toString('base64');
const feed = (file, v, notes = 'Faster, and a new look.') => { const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return { version: v, sha256, notes, sig: crypto.sign('sha256', Buffer.from(`dude-windows\n${v}\n${sha256}\n${notes}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64') }; };
let info, setup;
const web = http.createServer((q, r) => q.url === '/update-windows.json' ? r.end(JSON.stringify(info)) : q.url === '/Dude-Setup.exe' ? r.end(fs.readFileSync(setup)) : r.end('<h1>Dude</h1>')).listen(8825);

let app, buf;
async function start() { buf = ''; app = spawn(EXE, [], { env: { ...process.env, DUDE_URL: 'http://localhost:8825', DUDE_FEED: 'http://localhost:8825', DUDE_PUBKEY: PUB } }); app.stdout.on('data', d => buf += d); app.stdin.on('error', () => {}); return until(() => /^ready/m.test(buf), 30000); }
async function cmd(c) { const key = c.split(' ')[0] + ' ', from = buf.length; app.stdin.write(c + '\n'); return await until(() => buf.slice(from).split(/\r?\n/).slice(0, -1).find(x => x.startsWith(key))?.slice(key.length), 15000) || 'TIMEOUT'; }

ok(await run(OLD, QUIET) === 0 && fs.existsSync(EXE), 'installs without an administrator'); ok(version(EXE) === '1.1.8', 'old version installed: ' + version(EXE));
ok(/--background/.test(startup('DudeTest')), 'starts with Windows by default');
info = { ...feed(NEW, '1.1.9'), version: '1.2.9' };
ok(await start(), 'installed app starts'); await sleep(5000);
ok(await cmd('dialog') === 'none', 'forged update is not offered'); ok(/couldn’t be verified/.test(await cmd('check')), 'forged update refused');
info = feed(OLD, '1.1.7'); ok(await cmd('check') === 'newest', 'older version is not offered');
info = feed(NEW, '1.1.9'); setup = OLD; ok(await cmd('check') === '1.1.9', 'new version found'); ok(/didn’t match/.test(await cmd('install')), 'swapped download refused'); ok(version(EXE) === '1.1.8', 'app untouched');
setup = NEW; app.stdin.write('exit\n'); await until(() => !running(EXE)); ok(await start(), 'starts again');
ok(await until(async () => /Dude 1\.1\.9 is ready/.test(await cmd('dialog')), 15000), 'offers the update on opening'); await sleep(400); await cmd('screen ' + path.join(SNAP, '8-update.png'));
const before = running(EXE), t0 = Date.now(); await cmd('press Update now');
ok(await until(() => { const p = running(EXE); return p && p !== before && !p.includes('\n'); }, 60000), 'closes, updates and opens again by itself'); console.log(`update took ${((Date.now() - t0) / 1000).toFixed(1)}s`);
ok(version(EXE) === '1.1.9', 'one click installs the new version: ' + version(EXE)); await sleep(3000); const p2 = running(EXE); ok(p2, 'the new version stays open');
ps(`Stop-Process -Id ${p2} -Force`); await sleep(1000);
ok(await run(path.join(DIR, 'unins000.exe'), QUIET) === 0 && await until(() => !fs.existsSync(EXE)), 'uninstalls'); ok(!startup('DudeTest'), 'uninstalling removes the start-up entry');

// the installer people get
const R = path.join(PROGRAMS, 'Dude', 'Dude.exe'); ok(await run(REAL, QUIET) === 0 && fs.existsSync(R), 'real installer works');
const bytes = fs.readFileSync(R); ok(!bytes.includes(Buffer.from('DUDE_FEED', 'utf16le')), 'no test commands in the real app');
const real = spawn(R, [], { detached: true, stdio: 'ignore' }); await sleep(9000); ok(real.exitCode === null, 'real app starts and stays open');
ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(SNAP, '9-real.png')}')`);
real.kill(); await sleep(1000); ok(await run(path.join(PROGRAMS, 'Dude', 'unins000.exe'), QUIET) === 0 && await until(() => !fs.existsSync(R)), 'real app uninstalls');
web.close(); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
