# Guide for AI coding agents

This file tells AI coding agents how to work on this repository. Human contributors may find it a useful summary too.

## What this is

Dude is a project, task and attendance app. The server is plain Node.js 22 (`server/`), the client is one HTML file (`app/index.html`). There is **no build step, no framework and one dependency** (`nodemailer`). Please keep it that way: don't add packages, bundlers or TypeScript without an issue that agrees on it first.

## Commands

```bash
npm install                                   # once
PUBLIC_URL=http://localhost:8080 npm start    # run on :8080, data in server/data/
npm run check                                 # syntax-check the server
docker build -t dude-app:dev .                # build the image
```

To syntax-check the client, extract its `<script>` blocks and run `node --check` on them.

## Rules

1. **Privacy lives on the server.** Anything that returns workspace data (REST, sync or MCP) must go through the visibility helpers in `server/tasks.js` and `visibleItem` in `server/server.js`. Never rely on hiding something in the UI.
2. **Never pass a workspace id around.** Use the current `AsyncLocalStorage` context (`C.enter`, `C.D()`).
3. **Keep secrets out of `items`.** Password hashes, key hashes and the CRM key live in `creds`, `keys` and `crm`.
4. **Every state-changing route** must be `POST`, pass the Origin check and be rate-limited if it can be abused.
5. **Plain, friendly UI copy.** Short sentences. Say "people", "team lead" and "owner". Avoid jargon and words like "admin", "manager" or "employee".
6. **Small diffs.** Match the surrounding style: 2 spaces, single quotes, no semicolon-free rewrites, no reformatting of untouched code.
7. Update `CHANGELOG.md` and the docs when behaviour changes.

## Where things are

| Need to change… | Look in |
|---|---|
| A route, auth, files, reports | `server/server.js` |
| Storage, users, sessions, backups | `server/core.js` |
| Task visibility, timers, statuses | `server/tasks.js` |
| MCP tools or OAuth | `server/mcp.js` |
| CRM integration | `server/crm.js` |
| Any screen | `app/index.html` (search for the view name, for example `vBoard`) |
