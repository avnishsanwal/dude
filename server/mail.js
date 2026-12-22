// Sends emails (invites, password resets, task notifications) through your SMTP server.
'use strict';
const nodemailer = require('nodemailer');
const { esc, L } = require('./pages');

const E = process.env;
const FROM_EMAIL = E.MAIL_FROM_EMAIL || 'project@dudehub.in';
const FROM_NAME = E.MAIL_FROM_NAME || L.brand;
const ready = () => !!(E.SMTP_HOST && E.SMTP_USERNAME && E.SMTP_PASSWORD);
let tx = null;
function transport() {
  if (!tx) tx = nodemailer.createTransport({
    host: E.SMTP_HOST, port: +E.SMTP_PORT || 465, secure: (E.SMTP_SECURITY || 'ssl') === 'ssl',
    requireTLS: E.SMTP_SECURITY === 'starttls', auth: { user: E.SMTP_USERNAME, pass: E.SMTP_PASSWORD },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
  });
  return tx;
}

function wrap(title, bodyHtml, button) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f6;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111">
<div style="max-width:520px;margin:0 auto;padding:28px 16px">
<div style="font-weight:700;font-size:15px;margin-bottom:14px">${/^https:/.test(E.PUBLIC_URL || '') ? `<img src="${esc(E.PUBLIC_URL.replace(/\/+$/, ''))}/icon-192.png?v=2" width="26" height="26" alt="" style="vertical-align:middle;margin-right:8px;border:0">` : ''}${esc(L.brand)}</div>
<div style="background:#fff;border-radius:14px;padding:26px;border:1px solid #e6e6ea">
<h1 style="font-size:20px;margin:0 0 10px">${esc(title)}</h1>
<div style="font-size:14.5px;line-height:1.6;color:#333">${bodyHtml}</div>
${button ? `<p style="margin:22px 0 6px"><a href="${esc(button[1])}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:11px 18px;border-radius:10px;font-weight:600;font-size:14px">${esc(button[0])}</a></p><p style="font-size:12px;color:#888;word-break:break-all">Or open this link: ${esc(button[1])}</p>` : ''}
</div>
<p style="font-size:12px;color:#999;margin-top:14px">${esc(L.name)} · <a href="mailto:${esc(L.email)}" style="color:#999">${esc(L.email)}</a></p>
</div></body></html>`;
}

// fromName: who it's from (e.g. the person who assigned a task); replyTo: their email
async function send({ to, subject, title, html, text, button, fromName, replyTo, attachments }) {
  if (!ready() || !to) return false;
  const msg = addr => ({
    from: { name: fromName ? `${fromName} via ${FROM_NAME}` : FROM_NAME, address: addr },
    to, subject, replyTo: replyTo || L.email,
    text: (text || '') + (button ? `\n\n${button[0]}: ${button[1]}\n` : '') + `\n— ${L.brand}`,
    html: wrap(title || subject, html, button),
    attachments,
  });
  try { await transport().sendMail(msg(FROM_EMAIL)); return true; }
  catch (e) {
    // the mail server only lets this login send as itself: send from the login's address, replies still go to replyTo
    if (e.responseCode === 553 && E.SMTP_USERNAME && E.SMTP_USERNAME !== FROM_EMAIL) {
      try { await transport().sendMail(msg(E.SMTP_USERNAME)); console.error(`email sent from ${E.SMTP_USERNAME}: the mail server won't let it send as ${FROM_EMAIL} yet`); return true; }
      catch (e2) { console.error('email failed:', e2.message); return false; }
    }
    console.error('email failed:', e.message); return false;
  }
}

module.exports = { send, ready, FROM_EMAIL };
