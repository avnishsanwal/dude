// Legal pages (Terms, Privacy, Refunds, Shipping, Contact), styled with the DudeHub stylesheet.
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
const HEAD = title => `<!doctype html>
<html lang="en-IN"><head>
<meta name="color-scheme" content="light dark"><meta charset="utf-8">
<link rel="icon" type="image/svg+xml" href="/static/favicon.svg?v=2">
<link rel="apple-touch-icon" href="/icon-180.png?v=2"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(L.brand)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/static/style.css?v=2"></head>`;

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
  <a class="row" href="/login" style="gap:10px"><img src="/icon.svg?v=2" alt="" width="28" height="28"><b>${esc(L.brand)}</b></a>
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

module.exports = { legal, L, esc };
