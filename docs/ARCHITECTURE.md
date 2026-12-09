# Architecture overview

Dude is intentionally small: one Node.js process, one runtime dependency (`nodemailer`), no database server and no front-end build step. This page explains how the pieces fit together so you can change them with confidence.

## The big picture

```text
 ┌──────────────── Browser ────────────────┐      ┌──────── AI assistant ────────┐
 │ app/index.html (vanilla JS single page) │      │ Claude · ChatGPT · Cursor    │
 └───────────────┬─────────────────────────┘      └──────────────┬───────────────┘
   REST /api/* + /api/sync?since=<rev>                 POST /mcp (JSON-RPC) + OAuth
                 ▼                                               ▼
 ┌──────────────────────────── server/server.js ──────────────────────────────────┐
 │ routing · sessions · Origin checks · rate limits · files · reports · email     │
 │        │                    │                      │                           │
 │   core.js              tasks.js                 mcp.js                crm.js ──┼──▶ DudeHub CRM
 │   storage, users,      visibility, timers,      OAuth 2.1 provider,   (its MCP)│
 │   sessions, backups    status rules             MCP tools                      │
 └────────┬───────────────────────────────────────────────────────────────────────┘
          ▼
   DATA_DIR/
   ├── directory.json          emails → workspace, sessions, OAuth clients and codes
   ├── ws/<id>.json            one versioned document per workspace
   ├── files/<id>/             uploaded attachments (+ .meta)
   └── backups/                daily snapshots (14 kept) and deleted workspaces
```

## Storage model

Each workspace is a single JSON document:

```json
{ "v": 1, "rev": 412, "items": { "<key>": { "rev": 409, "v": <value> } }, "creds": {}, "keys": {}, "crm": {} }
```

- **Items** are a flat key-value map. Every write bumps the workspace `rev` and stamps the item with it.
- **Writes are atomic**: the document is written to a temporary file and renamed over the old one.
- **Secrets** (password hashes, access-key hashes, the CRM key) live outside `items`, so they can never be sent to a browser by the sync code.

| Key | Value |
|---|---|
| `users/<id>` | Person: name, email, role, department, title |
| `depts/<name>` | Department and its lead |
| `proj/<KEY>`, `pm/<KEY>` | Project name and its metadata (colour, lead, members, privacy) |
| `seq/<KEY>` | Next task number for a project |
| `tasks/<ID>` | Task: status, assignee, estimate (hours), time spent (ms), running timer, sub-tasks, comments, history |
| `att/<YYYY-MM-DD>\|<uid>` | Attendance day: check-in, check-out, breaks, leave |
| `cfg/*` | Workspace rules: shift times, score weights, enabled apps |
| `notifs/*`, `invites/*`, `joinreq/*` | Notifications, invites and join requests |

Dates are stored as `{ "$d": <ms> }` so they round-trip through JSON without losing their type.

## Tenancy

`directory.json` maps every email to exactly one workspace. Each request runs inside an `AsyncLocalStorage` context bound to the caller's workspace (`C.enter(wsId)`), and every storage call reads from that context. Code never takes a workspace id as a parameter, which makes it very hard to read another company's data by mistake.

## Sync and privacy

The app keeps a local copy of the items it's allowed to see and calls `GET /api/sync?since=<rev>`. The server returns only items changed after that revision, **after** filtering each one through `visibleItem(me, key, value)`:

- tasks: assignee, creator, project members, team leads of the assignee's department, and owners
- private projects: members and owners only
- attendance: yourself, your team (team leads) or everyone (owners)
- notifications: only their recipient
- invites and join requests: hidden from members

When something that changes visibility is edited (a rule, a project's members, someone's role), the server sends a full resend instead of a delta. MCP tools use the same functions, so an AI assistant can never see more than its user.

## Timers and attendance

A task timer is `since` (ms timestamp) plus accumulated `spent` (ms). Moving a task into *In progress* sets `since`; leaving it adds `now − since` to `spent`. Starting a break pauses every running timer of that person and records it in `paused`; ending the break resumes them. Check-out stops everything.

Attendance status (on time, late, early leave) is computed from the workspace shift rule (`start`, `grace`, `early`, `end`) at read time, so changing the rule re-scores history consistently.

## Authentication

- **Passwords:** scrypt with a per-user salt.
- **Sessions:** random 256-bit tokens, stored as SHA-256 hashes, sent as `HttpOnly; SameSite=Lax` cookies.
- **Google:** standard OAuth code flow; a new Google user gets a fresh workspace and lands on the *Tell us about you* step.
- **CSRF:** a state-changing request whose `Origin` header names another site is rejected.
- **MCP:** a built-in OAuth 2.1 authorization server (see [MCP.md](MCP.md)).

## Front end

`app/index.html` is a single file with inline CSS and vanilla JavaScript. Views are functions that return HTML strings; a hash router (`#dashboard`, `#board`, …) picks the view; one delegated click handler dispatches `data-a="action"` attributes. A service worker caches the shell so the app opens instantly and works as an installable PWA.

## Container

The `Dockerfile` builds on `node:22-alpine`, runs as the `node` user and exposes a `/healthz` check. `docker-compose.yml` adds a read-only root filesystem, `cap_drop: ALL`, `no-new-privileges`, a 256 MB memory limit and a named volume for `/data`.
