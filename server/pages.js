// Sign-in, password and legal pages. Same markup and stylesheet as DudeHub CRM, so they look identical.
'use strict';
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const L = {
  brand: process.env.LEGAL_BRAND || 'DudeHub Projects',
  name: process.env.LEGAL_NAME || 'DudeHub Digital',
  email: process.env.LEGAL_EMAIL || 'project@dudehub.in',
  hours: process.env.LEGAL_HOURS || 'Monday to Saturday, 10:00 am to 7:00 pm IST',
  effective: process.env.LEGAL_EFFECTIVE || '9 December 2026',
};
const PAGES = [['terms', 'Terms & Conditions'], ['privacy', 'Privacy Policy'], ['refunds', 'Refunds & Cancellations'], ['shipping', 'Shipping & Delivery'], ['contact', 'Contact us']];
const legalLinks = () => `<nav class="legal-links" aria-label="Legal">${PAGES.map(([p, t]) => `<a href="/${p}">${esc(t)}</a>`).join('')}</nav>`;
const GSVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
const gBtn = (on, label = 'Continue with Google', q = '') => on ? `<a class="gbtn" href="/auth/google${q}">\n  ${GSVG}\n  ${esc(label)}\n</a>\n<div class="ordiv"><span>or</span></div>` : '';

const HEAD = title => `<!doctype html>
<html lang="en-IN"><head>
<meta name="color-scheme" content="light dark"><meta charset="utf-8">
<link rel="icon" type="image/svg+xml" href="/static/favicon.svg">
<link rel="apple-touch-icon" href="/icon-180.png"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(L.brand)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/static/style.css?v=2"></head>`;

// small helper: post a form as JSON, show the error, go somewhere on success
const FORMJS = `<script>
document.querySelectorAll('form[data-api]').forEach(f=>f.addEventListener('submit',async e=>{e.preventDefault();const b=f.querySelector('button[type=submit],button:not([type])'),fl=document.getElementById('flash');
 const d=Object.fromEntries(new FormData(f));if(d.password!==undefined&&d.confirm!==undefined&&d.password!==d.confirm){fl.className='flash error';fl.textContent='The two passwords don’t match.';fl.hidden=false;return}
 b.disabled=true;try{const r=await fetch(f.dataset.api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)});const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.error||'Something went wrong. Try again.');if(f.dataset.ok){fl.className='flash ok';fl.textContent=f.dataset.ok;fl.hidden=false;f.reset();b.disabled=false}else location.href=f.dataset.next||'/'}
 catch(x){fl.className='flash error';fl.textContent=x.message;fl.hidden=false;b.disabled=false}}));
</script>`;

function authPage(title, ws, inner) {
  return `${HEAD(title)}
<body>
<div class="auth">
  <div class="art">
    <div class="row"><div class="avatar" style="background:#fff;color:#111">DH</div><b>${esc(ws || L.brand)}</b></div>
    <div>
      <h2>Every task, <em>tracked from check-in to done.</em></h2>
      <p style="opacity:.75;max-width:420px">Tasks, attendance, breaks and your team’s day on one screen.</p>
      <ul><li>Timers that start and stop with the work</li><li>Check-in, breaks and live working time</li><li>Private departments and projects</li><li>Dude of the Month for your best people</li></ul>
    </div>
    <div class="tiny" style="opacity:.6">Secure sign-in · role-based access</div>
  </div>
  <div class="formside">
    <div class="authbox">
${inner}
    </div>
    ${legalLinks()}
  </div>
</div>
${FORMJS}
</body></html>`;
}

const flash = (msg, kind = 'error') => `<div id="flash" class="flash ${kind}"${msg ? '' : ' hidden'}>${esc(msg || '')}</div>`;

function login(o) {
  return authPage('Sign in', o.ws, `<h1>Welcome back</h1>
<p class="sub mb16">Sign in to ${esc(o.ws || L.brand)}.</p>
${flash(o.error)}
${gBtn(o.google)}
<form data-api="/api/login" data-next="/">
  <label class="f" for="email">Work email</label>
  <input id="email" type="email" name="email" placeholder="you@company.com" required autofocus autocomplete="username">
  <div class="row between"><label class="f" for="pw">Password</label><a class="tiny" href="/forgot">Forgot password?</a></div>
  <input id="pw" type="password" name="password" placeholder="Your password" required autocomplete="current-password">
  <button class="btn primary mt16 wide">Sign in →</button>
</form>
<p class="small muted center mt16">New to ${esc(o.ws || L.brand)}? ${o.join ? '<a href="/join">Ask to join</a>' : `Ask your workspace owner for an invite.`}</p>`);
}

function forgot(o) {
  return authPage('Reset your password', o.ws, `<h1>Reset your password</h1>
<p class="sub mb16">Enter your email and we'll send you a link to set a new password.</p>
${flash('')}
<form data-api="/api/forgot" data-ok="If that email has an account, a reset link is on its way. Check your inbox and spam folder.">
  <label class="f" for="email">Work email</label>
  <input id="email" type="email" name="email" required autofocus autocomplete="username">
  <button class="btn primary mt16 wide">Send reset link</button>
</form>
<p class="small muted center mt16"><a href="/login">← Back to sign in</a></p>`);
}

function setPassword(o) { // invite or reset
  if (o.error) return authPage('Link not valid', o.ws, `<h1>Link not valid</h1><p class="sub mb16">${esc(o.error)}</p><a class="btn primary wide" href="/login">Go to sign in</a>`);
  const inv = o.kind === 'invite';
  return authPage(inv ? 'Set your password' : 'Choose a new password', o.ws, `<h1>${inv ? 'Join ' + esc(o.ws) : 'Choose a new password'}</h1>
<p class="sub mb16">${inv ? `Hi ${esc(o.name)}, set a password for <b>${esc(o.email)}</b> to get started.` : `For <b>${esc(o.email)}</b>.`}</p>
${flash('')}
${inv ? gBtn(o.google, 'Use Google instead') : ''}
<form data-api="/api/token/${esc(o.token)}" data-next="/">
  <input type="email" name="username" value="${esc(o.email)}" autocomplete="username" hidden>
  ${inv ? `<label class="f" for="nm">Your name</label><input type="text" id="nm" name="name" value="${esc(o.name)}" maxlength="60" required autocomplete="name">` : ''}
  <label class="f" for="pw">New password (8+ characters)</label>
  <input id="pw" type="password" name="password" minlength="8" required ${inv ? '' : 'autofocus'} autocomplete="new-password">
  <label class="f" for="pw2">Type it again</label>
  <input id="pw2" type="password" name="confirm" minlength="8" required autocomplete="new-password">
  <button class="btn primary mt16 wide">${inv ? 'Set password and sign in' : 'Save and sign in'}</button>
</form>`);
}

function setup(o) {
  if (!o.ok) return authPage('Not set up yet', o.ws, `<h1>Not set up yet</h1><p class="sub mb16">This workspace hasn’t been created yet. Open the setup link from whoever installed it.</p>`);
  return authPage('Create your workspace', o.ws, `<h1>Create your workspace</h1>
<p class="sub mb16">You will be the workspace owner. You can invite your team next.</p>
${flash('')}
<form data-api="/api/setup" data-next="/#members">
  <input type="hidden" name="setup" value="${esc(o.code)}">
  <label class="f" for="co">Company name</label><input type="text" id="co" name="company" required maxlength="40" autocomplete="organization" placeholder="e.g. DudeHub Digital">
  <label class="f" for="nm">Your full name</label><input type="text" id="nm" name="name" required maxlength="60" autocomplete="name">
  <label class="f" for="ti">Your job title</label><input type="text" id="ti" name="title" maxlength="60" placeholder="e.g. Founder">
  <label class="f" for="email">Work email</label><input id="email" type="email" name="email" required autocomplete="username">
  <label class="f" for="pw">Password (8+ characters)</label><input id="pw" type="password" name="password" minlength="8" required autocomplete="new-password">
  <button class="btn primary mt16 wide">Create workspace</button>
</form>`);
}

function joinReq(o) {
  if (!o.join) return authPage('Ask to join', o.ws, `<h1>Ask to join</h1><p class="sub mb16">Join requests are turned off. Ask your workspace owner for an invite.</p><p class="small muted center mt16"><a href="/login">← Back to sign in</a></p>`);
  return authPage('Ask to join', o.ws, `<h1>Ask to join ${esc(o.ws)}</h1>
<p class="sub mb16">An owner or team lead approves your request. You get an email when it’s done.</p>
${flash('')}
<form data-api="/api/join" data-ok="Request sent. You’ll get an email when it’s approved.">
  <label class="f" for="nm">Full name</label><input type="text" id="nm" name="name" required maxlength="60" autocomplete="name">
  <label class="f" for="email">Work email</label><input id="email" type="email" name="email" required autocomplete="email">
  <label class="f" for="tm">Team</label><select id="tm" name="team">${(o.teams || ['General']).map(t => `<option>${esc(t)}</option>`).join('')}</select>
  <label class="f" for="nt">Message (optional)</label><input type="text" id="nt" name="note" maxlength="200">
  <button class="btn primary mt16 wide">Send request</button>
</form>
<p class="small muted center mt16"><a href="/login">← Back to sign in</a></p>`);
}

// ---------------- legal pages ----------------
const LEGAL = {
  terms: `<p class="lead">These terms are an agreement between you and ${esc(L.name)} ("we", "us"), the provider of ${esc(L.brand)} (the "Service"), a tool for tasks, projects, attendance and team reports. By signing in or using the Service, you agree to them on behalf of yourself and the company that gave you access ("your company").</p>
<h2>1. Who can use the Service</h2>
<p>You must be at least 18 and able to enter a binding contract under Indian law. Access is by invitation: the workspace Owner decides who joins, what access they have, and can remove access at any time.</p>
<h2>2. Your account</h2>
<ul><li>Keep your password private. You’re responsible for what happens under your account.</li><li>Give accurate details and keep them up to date.</li><li>Tell us straight away at ${esc(L.email)} if you think someone has used your account without permission.</li></ul>
<h2>3. Using the Service fairly</h2>
<ul><li>Use it only for your company’s lawful work.</li><li>Don’t try to access data, projects or departments you haven’t been given access to.</li><li>Don’t attack, overload, reverse engineer or copy the Service, or use it to send spam.</li><li>Record attendance, breaks and task time honestly.</li></ul>
<h2>4. Attendance and work data</h2>
<p>The Service records check-in and check-out times, breaks, task timers and task outcomes, and uses them for attendance status, reports, quality scores and Dude of the Month. Your company sets the work hours and rules. Questions about how your company uses these records go to your workspace Owner.</p>
<h2>5. Your company’s data</h2>
<p>Your company owns the data it puts into the Service. We process it only to run the Service and keep it safe. Owners can export or delete their company’s data.</p>
<h2>6. Price</h2>
<p>The Service is currently provided free of charge to your company. If that ever changes, we’ll tell your workspace Owner at least 30 days before and nothing will be charged without their agreement.</p>
<h2>7. Availability and changes</h2>
<p>We work to keep the Service available and secure, but it is provided “as is”. We may improve or change features. We’ll give notice before removing anything important.</p>
<h2>8. Suspension and ending</h2>
<p>Your access ends when your company removes it. We may suspend an account that breaks these terms or puts the Service or other users at risk.</p>
<h2>9. Limitation of liability</h2>
<p>To the extent the law allows, we aren’t liable for indirect or consequential losses, or for decisions your company makes using reports from the Service.</p>
<h2>10. Law and disputes</h2>
<p>These terms are governed by the laws of India. We’ll try to resolve any problem by talking first. Write to ${esc(L.email)}.</p>
<h2>11. Changes to these terms</h2>
<p>We may update these terms. The date at the top shows the latest version. For important changes we’ll tell users in the Service.</p>`,
  privacy: `<p class="lead">This policy explains what personal data ${esc(L.name)} collects when you use ${esc(L.brand)}, why, who it’s shared with, and the choices you have. It follows the Information Technology Act, 2000 and its rules, and the Digital Personal Data Protection Act, 2023.</p>
<h2>1. What we collect</h2>
<ul><li><b>Account details:</b> name, work email, job title, department, mobile and other contact details you add, profile picture, and your password (stored only as a one-way hash).</li>
<li><b>Google sign-in:</b> if you use it, your Google account’s name, email and account ID. We never see your Google password.</li>
<li><b>Work records:</b> check-in and check-out times, breaks, task timers, tasks, comments, files and reports.</li>
<li><b>Sign-in and security data:</b> sign-in times, active sessions and IP address.</li></ul>
<h2>2. Why we use it</h2>
<ul><li>To run your account and the Service, including attendance, reports and notifications.</li><li>To keep it secure and prevent misuse.</li><li>To send emails you need, such as invites, password resets and task notifications.</li><li>To meet legal duties.</li></ul>
<h2>3. Who can see it</h2>
<p>People in your company see what their access allows: Owners see the whole workspace, team leads see their department, members see their own work and what is shared with them. We don’t sell personal data or use it for advertising.</p>
<h2>4. Service providers</h2>
<p>Data is stored on our own server in a data centre run by our hosting provider. Emails are sent through our email provider. Google is used only if you choose “Continue with Google”.</p>
<h2>5. How long we keep it</h2>
<p>We keep data while your company uses the Service. Daily backups are kept for 14 days. When your company deletes data or stops using the Service, it is deleted from backups within 30 days.</p>
<h2>6. Your rights</h2>
<p>You can see and correct your profile in the Service, download your own data from Settings, and ask your workspace Owner or us to delete your account. Write to ${esc(L.email)}; we reply within 7 days.</p>
<h2>7. Security</h2>
<p>We use encrypted connections (HTTPS), hashed passwords, secure session cookies, sign-in rate limits and daily backups.</p>
<h2>8. Grievance officer</h2>
<p>For complaints about personal data, write to ${esc(L.email)}. Complaints are acknowledged within 48 hours and resolved within one month.</p>`,
  refunds: `<p class="lead">${esc(L.brand)} is currently provided free of charge, so there is nothing to pay, cancel or refund.</p>
<h2>Free use</h2><p>Your company uses the Service without payment. No card, UPI or bank details are collected.</p>
<h2>Cancelling</h2><p>Your workspace Owner can stop using the Service at any time and ask us to delete the company’s data by writing to ${esc(L.email)}.</p>
<h2>If paid plans are introduced</h2><p>We’ll publish the prices and a refund policy here and tell your workspace Owner at least 30 days before. Nothing will be charged without the Owner agreeing first.</p>
<h2>Charged by mistake</h2><p>If you were ever charged for this Service, write to ${esc(L.email)} with the payment details and we’ll refund it in full within 5 to 7 working days.</p>`,
  shipping: `<p class="lead">${esc(L.brand)} is online software. Nothing physical is shipped.</p>
<h2>How you receive the Service</h2>
<ul><li><b>Workspace:</b> ready as soon as the Owner creates it.</li><li><b>Team members:</b> people who are invited get an email with a link to set their password, or can use Continue with Google.</li></ul>
<h2>If you don’t get access</h2><p>If an invite or reset email doesn’t arrive, check your spam folder, then ask your workspace Owner for a new link or write to ${esc(L.email)}. We’ll sort it out within 1 working day.</p>`,
  contact: `<p class="lead">We’re happy to help with questions about your account or the Service.</p>
<h2>Support</h2><ul><li><b>Email:</b> <a class="accent" href="mailto:${esc(L.email)}">${esc(L.email)}</a></li><li><b>Hours:</b> ${esc(L.hours)}</li></ul>
<h2>Business details</h2><ul><li><b>Name:</b> ${esc(L.name)}</li><li><b>Grievance officer:</b> ${esc(L.email)}. Complaints are acknowledged within 48 hours and resolved within one month.</li></ul>`,
};

function legal(page) {
  const title = (PAGES.find(p => p[0] === page) || [])[1];
  if (!title) return null;
  return `${HEAD(title)}
<body class="legal-body">
<header class="legal-top">
  <a class="row" href="/login" style="gap:10px"><span class="logo">DH</span><b>${esc(L.brand)}</b></a>
  <nav class="legal-nav">${PAGES.map(([p, t]) => `<a href="/${p}" class="${p === page ? 'on' : ''}">${esc(t)}</a>`).join('')}</nav>
</header>
<main class="legal">
  <p class="tiny muted">Last updated ${esc(L.effective)}</p>
  <h1>${esc(title)}</h1>
  ${LEGAL[page]}
  <div class="legal-contact card pad mt24">
    <b>Questions about this page?</b>
    <p class="small muted" style="margin:4px 0 0">Write to <a class="accent" href="mailto:${esc(L.email)}">${esc(L.email)}</a>. ${esc(L.name)}.</p>
  </div>
</main>
<footer class="legal-foot">
  <span>© ${esc(L.effective.slice(-4))} ${esc(L.name)}</span>
  ${PAGES.map(([p, t]) => `<a href="/${p}">${esc(t)}</a>`).join('')}
</footer>
</body></html>`;
}

module.exports = { login, forgot, setPassword, setup, joinReq, legal, L, esc };
