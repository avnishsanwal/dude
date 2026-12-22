// Test only: stands in for Google. Its token endpoint returns the claims carried in the "code", and its sign-in page approves G_EMAIL at once.
const https = require('https'), { EventEmitter } = require('events');
https.request = (url, opt, cb) => { const rq = new EventEmitter(); rq.destroy = () => {}; rq.end = body => {
  const claims = new URLSearchParams(body).get('code'), r = new EventEmitter(); r.statusCode = 200;
  setImmediate(() => { cb(r); r.emit('data', Buffer.from(JSON.stringify({ id_token: 'x.' + claims + '.x' }))); r.emit('end'); }); }; return rq; };
const http = require('http'), w = http.ServerResponse.prototype.writeHead;
http.ServerResponse.prototype.writeHead = function (c, h, ...r) { const l = h && h.Location;
  if (l && l.startsWith('https://accounts.google.com')) { const q = new URL(l).searchParams, claims = Buffer.from(JSON.stringify({ iss: 'accounts.google.com', aud: 'gid', exp: Date.now() / 1e3 + 600, nonce: q.get('nonce'), email: process.env.G_EMAIL, email_verified: true, sub: 'g1', name: 'M' })).toString('base64url'); h.Location = `${q.get('redirect_uri')}?state=${q.get('state')}&code=${claims}`; }
  return w.call(this, c, h, ...r); };
