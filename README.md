<h1 align="center">DudeHub Projects</h1>

<p align="center">
  <b>Tasks, projects and attendance for growing teams, with AI assistants built in.</b><br>
  Part of the DudeHub suite, alongside <a href="https://crm.dudehub.in">DudeHub CRM</a>.
</p>

<p align="center">
  <a href="https://project.dudehub.in">Live app</a> ·
  <a href="#run-it">Run it</a> ·
  <a href="#ai-assistants-mcp">AI assistants</a> ·
  <a href="#dudehub-crm">CRM link</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

---

## What it does

| Area | Highlights |
| --- | --- |
| **Tasks** | Board and list views, sub-tasks, checklists, comments, file attachments, relations. Moving a task to *In progress* starts its timer. |
| **Projects** | Private by default: only members see a project and its tasks. Leads, members, due dates. |
| **Attendance** | Check-in and check-out, breaks, late and early flags, leave, working-hours rules per company. |
| **Insights** | Dashboard, monthly reports (CSV, PDF or email), quality scores and *Dude of the Month*. |
| **Teams** | Departments, team leads, invites by link, join requests, three access levels (Owner, Team lead, Member). |
| **Accounts** | Free sign-up for any company, Google or email sign-in, password reset by email. |
| **AI** | An MCP server so Claude, ChatGPT, Cursor and others can work with your tasks. |
| **CRM** | Link tasks to DudeHub CRM leads; finished tasks add a note on the lead. |

## Architecture

```
Browser (single-page app, app/index.html)
   │  JSON over HTTPS: /api/*  ·  OAuth 2.1: /oauth/*  ·  MCP: /mcp
   ▼
Node.js server (server/, no framework, one dependency: nodemailer)
   ├─ core.js    storage, workspaces, sessions, access rules
   ├─ server.js  HTTP routes, sign-in, Google OAuth, sync, files
   ├─ mcp.js     MCP endpoint and OAuth 2.1 authorization server
   ├─ tasks.js   task operations used by AI assistants
   ├─ crm.js     client for DudeHub CRM's MCP API
   ├─ mail.js    outgoing email (SMTP)
   └─ pages.js   legal pages
   ▼
/data volume
   ├─ directory.json     email → workspace, sessions, one-time links, OAuth clients
   ├─ ws/<id>.json       one file per company
   ├─ files/<id>/        task attachments
   └─ backups/           daily snapshots (14 kept) and deleted workspaces
```

Each company is a separate workspace. Every request runs inside its own workspace context, and the server
only sends each person the data their access allows.

## Run it

Requirements: a Linux server with Docker and the Compose plugin. 256 MB of RAM is enough.

```bash
git clone <this repository> /opt/dude
cd /opt/dude
cp .env.example .env      # fill in PUBLIC_URL, Google and SMTP settings
sh install.sh             # builds, starts, and prints the address
```

`install.sh` picks the first free port from 8090 up, keeps your data between updates, and touches nothing
else on the server. Put your reverse proxy (nginx, Caddy, Traefik) in front for HTTPS and forward
`X-Forwarded-Proto`.

**Local development** (Node 20+):

```bash
npm install
PUBLIC_URL=http://localhost:8080 DATA_DIR=./data npm start
```

### Configuration

All settings are environment variables; see [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `PUBLIC_URL` | Public address. Required for Google sign-in and MCP. |
| `ALLOW_SIGNUP` | `1` lets any company sign up, `0` is invite-only. |
| `PLATFORM_ADMINS` | Emails that can see every workspace. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. Redirect URI: `<PUBLIC_URL>/auth/google/callback`. |
| `SMTP_*`, `MAIL_FROM_EMAIL` | Outgoing email. |
| `LEGAL_*` | Business details on the legal pages. |
| `CRM_URL` | DudeHub CRM address. |

### Operations

| Task | Command |
| --- | --- |
| Update | Pull the new version, then `sh install.sh` |
| Logs | `docker logs -f dude-app` |
| Back up now | `docker run --rm -v dude_dude-data:/d -v "$PWD":/b alpine tar czf /b/dude-backup.tgz -C /d .` |
| Stop | `docker compose down` (data is kept) |

## AI assistants (MCP)

The server speaks the [Model Context Protocol](https://modelcontextprotocol.io) over streamable HTTP at
`<PUBLIC_URL>/mcp` (protocol versions 2024-11-05 to 2025-11-25).

- **Connect** (Claude, ChatGPT and other apps): OAuth 2.1 with PKCE, dynamic client registration, client ID
  metadata documents and refresh-token rotation. The person signs in to Dude and presses *Allow*, and can
  choose read-only.
- **Access keys** for tools without OAuth: Settings → AI assistants → *New access key*, sent as
  `Authorization: Bearer dud_…`.
- The assistant acts as that person, with the same access and project privacy. Owners can switch AI access
  off for the whole workspace.

**Tools:** `whoami`, `list_tasks`, `get_task`, `list_projects`, `list_people`, `attendance_today`,
`create_task`, `update_task`, plus `crm_search_leads`, `crm_get_lead`, `crm_add_note`,
`crm_pipeline_summary` and `create_project_from_deal` when the CRM is connected.

```bash
# Claude Code
claude mcp add --transport http dude https://project.dudehub.in/mcp
```

## DudeHub CRM

An owner pastes a CRM access key (CRM → My security → AI assistants) in **Apps & developers → DudeHub CRM**.
Dude then talks to the CRM's own MCP API, so the CRM needs no changes:

- any task can be linked to a CRM lead;
- finishing a linked task adds a note on the lead's timeline;
- AI assistants can search leads, add notes and start a project from a won deal.

## Security

Passwords are hashed with scrypt, sessions are `HttpOnly` cookies, privacy rules are enforced on the
server, and the container runs non-root on a read-only filesystem. See [SECURITY.md](SECURITY.md) for details
and how to report a vulnerability.

## License

Proprietary. © 2026 DudeHub Digital. All rights reserved. See [LICENSE](LICENSE).
