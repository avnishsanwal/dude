// Bridge to DudeHub CRM. A workspace connects with a CRM access key (made in the CRM under My security → AI assistants).
// Dude then talks to the CRM's own MCP endpoint, as that CRM person, with that person's permissions.
'use strict';
const https = require('https');
const http = require('http');
const C = require('./core');

const DEFAULT_URL = (process.env.CRM_URL || 'https://crm.dudehub.in').replace(/\/+$/, '');
const conn = () => C.D().crm || null;

function rpc(url, key, method, params) {
  return new Promise((ok, bad) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params });
    const u = new URL(url + '/mcp');
    const lib = u.protocol === 'https:' ? https : http;
    const rq = lib.request(u, { method: 'POST', timeout: 15000, headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + key, 'Content-Length': Buffer.byteLength(body), 'MCP-Protocol-Version': '2025-06-18' } }, r => {
      const ch = []; r.on('data', c => ch.push(c));
      r.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(ch).toString()); } catch (e) { /* not JSON */ }
        if (r.statusCode === 401) return bad(new Error((j && j.error && j.error.message) || 'The CRM didn’t accept the access key.'));
        if (!j) return bad(new Error('The CRM sent an unexpected answer (' + r.statusCode + ').'));
        if (j.error) return bad(new Error(j.error.message || 'The CRM refused.'));
        ok(j.result);
      });
    });
    rq.on('error', e => bad(new Error('Couldn’t reach the CRM: ' + e.message)));
    rq.on('timeout', () => rq.destroy(new Error('timeout')));
    rq.end(body);
  });
}

async function callWith(url, key, tool, args) {
  const r = await rpc(url, key, 'tools/call', { name: tool, arguments: args || {} });
  const text = ((r && r.content) || []).map(c => c.text || '').join('\n');
  if (r && r.isError) throw new Error(text || 'The CRM refused.');
  if (r && r.structuredContent) return r.structuredContent.result !== undefined && Object.keys(r.structuredContent).length === 1 ? r.structuredContent.result : r.structuredContent;
  try { return JSON.parse(text); } catch (e) { return { text }; }
}

async function call(tool, args) {
  const c = conn();
  if (!c) throw new Error('This workspace isn’t connected to DudeHub CRM. An owner can connect it in Settings → Integrations.');
  return callWith(c.url, c.key, tool, args);
}

// connect: check the key works, then keep it (never sent back to the browser)
async function connect(key, url, byUser) {
  url = (url || DEFAULT_URL).replace(/\/+$/, '');
  if (!/^https?:\/\/[\w.-]+(:\d+)?$/.test(url)) throw new Error('Enter the CRM address, like https://crm.dudehub.in');
  if (!/^dhc_\d+_[\w-]{20,}$/.test(key)) throw new Error('That doesn’t look like a CRM access key. It starts with dhc_.');
  const who = await callWith(url, key, 'whoami', {});
  C.D().crm = { url, key, company: who.company || '', as: who.you || '', role: who.role || '', readOnly: !!who.read_only, by: byUser.id, at: new Date().toISOString() };
  C.save(true);
  return status();
}
function disconnect() { C.D().crm = null; C.save(true); }
function status() {
  const c = conn();
  return c ? { connected: true, url: c.url, company: c.company, as: c.as, role: c.role, readOnly: c.readOnly, at: c.at, keyHint: '…' + c.key.slice(-4) } : { connected: false, url: DEFAULT_URL };
}

module.exports = { call, connect, disconnect, status, conn, DEFAULT_URL };
