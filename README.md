<div align="center">

<img src="docs/assets/hero.png" alt="Dude: projects, tasks and attendance that keep time for you" width="100%">

# Dude

**The open-source project OS for teams that move fast.**<br>
Tasks that time themselves, live attendance, private projects, team reports and an MCP server that lets Claude, ChatGPT and Cursor work inside your workspace.

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-2ef2ff?style=for-the-badge)](LICENSE)
[![Node.js 22](https://img.shields.io/badge/node.js-22-3dff9e?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Docker](https://img.shields.io/badge/docker-ready-8b5cff?style=for-the-badge&logo=docker&logoColor=white)](#-self-hosting)
[![MCP](https://img.shields.io/badge/MCP-built--in-ff3df2?style=for-the-badge)](docs/MCP.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ffd36b?style=for-the-badge)](CONTRIBUTING.md)

[**Live app**](https://project.dudehub.in) · [**Download for Mac**](https://github.com/avnishsanwal/dude/releases/latest/download/Dude-Mac.zip) · [**Download for Windows**](https://github.com/avnishsanwal/dude/releases/latest/download/Dude-Setup.exe) · [**Self-host in 60 seconds**](#-self-hosting) · [**Connect your AI**](docs/MCP.md) · [**Architecture**](docs/ARCHITECTURE.md) · [**Contribute**](CONTRIBUTING.md)

<br>

<img src="docs/assets/demo.gif" alt="20-second tour: a task timer starting, the task drawer, attendance, Dude AI creating a task and the MCP settings" width="100%">

<sub>▲ 20 seconds of the real app: timers, attendance, Dude AI and the built-in MCP server</sub>

</div>

---

## 🛰 About

Most project tools tell you what people *planned* to do. **Dude tells you what actually happened.**

Move a task to *In progress* and its timer starts. Take a lunch break and the timer pauses. Check out and the day is closed. At the end of the month, Dude already knows who arrived on time, who shipped on estimate and who earned **Dude of the Month**, without anyone filling in a timesheet.

It's built for agencies, studios and startups of 5 to 500 people, and it's small on purpose: **one Node.js process, one dependency, one Docker container**. You can read the whole codebase in an afternoon.

<table>
<tr>
<td width="33%" valign="top">

### ⏱ Work that tracks itself
Timers start and stop with the task status. Breaks pause them. Estimates turn red before they're blown.

</td>
<td width="33%" valign="top">

### ◉ Attendance without the HR suite
Check-in, five break types, leave requests and shift rules. Late, early and on-time are worked out for you.

</td>
<td width="33%" valign="top">

### ⟁ AI-native from day one
A built-in MCP server with OAuth 2.1. Your AI assistant acts **as you**, with exactly your access.

</td>
</tr>
</table>

---

## 📚 Table of contents

- [Feature tour](#-feature-tour)
- [Connect your AI assistant (MCP)](#-connect-your-ai-assistant-mcp)
- [The DudeHub ecosystem](#-the-dudehub-ecosystem)
- [Self-hosting](#-self-hosting)
- [Configuration](#-configuration)
- [Local development](#-local-development)
- [Architecture](#-architecture)
- [Project structure](#-project-structure)
- [Security](#-security)
- [Troubleshooting](#-troubleshooting)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [License](#-license)

---

## 🧭 Feature tour

> Every screenshot below is the real app, running the demo workspace of a fictional company, *Nova Labs*.

### Dashboard: your whole company on one screen
Who's in, who's late, which timers are running and how every department is doing today. Owners can rearrange the cards with **Customize**.

<img src="docs/assets/screenshots/dashboard.png" alt="Dude dashboard" width="100%">

### Tasks: a board where every card keeps time
Backlog → To do → In progress → In review → Done. Dragging a card to *In progress* starts its timer; *Send to review* stops it. Each project gets its own key (`NOVA-7`, `APP-3`), its own colour and its own members.

<img src="docs/assets/screenshots/board.png" alt="Task board with live timers" width="100%">

<table>
<tr>
<td width="50%" valign="top">

#### Task detail
Sub-tasks with their own owners, checklists, real file attachments (25 MB each), comments with `@mentions`, labels, relations like *Blocked by*, and a full history.

</td>
<td width="50%" valign="top">

#### Planner
A week view of everyone's due dates and estimates, so you can see an overloaded Thursday coming before it happens.

</td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/task.png" alt="Task drawer"></td>
<td><img src="docs/assets/screenshots/planner.png" alt="Planner"></td>
</tr>
</table>

### Attendance: check-in, breaks and shift rules
One button to check in. Lunch, short, prayer, meeting and personal breaks, each with its own allowance. Shift rules (arrive by, late after, early leave) are set once by the owner and applied to everyone automatically.

<img src="docs/assets/screenshots/attendance.png" alt="Attendance" width="100%">

<table>
<tr>
<td width="50%" valign="top">

#### People and departments
Departments with team leads, roles that decide who sees what, and invites by email or join link.

</td>
<td width="50%" valign="top">

#### Reports
Pick a person, a team lead's group, a department or everyone, and a month. Download CSV, print to PDF or email it to yourself.

</td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/people.png" alt="People"></td>
<td><img src="docs/assets/screenshots/reports.png" alt="Reports"></td>
</tr>
</table>

<table>
<tr>
<td width="50%" valign="top">

#### Dude of the Month 🏆
A monthly leaderboard built from punctuality, on-time delivery and team-lead ratings. The owner decides the weights.

</td>
<td width="50%" valign="top">

#### Dude AI
Ask in plain words: *"Who is late today?"*, *"Which tasks are over estimate?"*, *"Create task: prepare sprint review"*. It only sees what your role is allowed to see.

</td>
</tr>
<tr>
<td><img src="docs/assets/screenshots/dotm.png" alt="Dude of the Month"></td>
<td><img src="docs/assets/screenshots/ai.png" alt="Dude AI"></td>
</tr>
</table>

### Everything else, already built in

| | |
|---|---|
| 🏢 **Multi-tenant** | Public sign-up with email + password or Google. Each company gets its own isolated workspace. |
| 🔒 **Privacy on the server** | Private projects and departments. People only *receive* the data they're allowed to see, not just a hidden UI. |
| 🔔 **Notifications** | In-app and email: mentions, assignments, reviews, leave requests, monthly winners. |
| 🌗 **Light and dark** | A clean, keyboard-friendly UI (`⌘K` search) that works on desktop and as an installable mobile web app. |
| 📎 **Real files** | Uploads stored per workspace, 2 GB per company, served only to signed-in members. |
| 🙋 **Requests** | Overtime, leave (with yearly allowances and half days) and attendance fixes, approved by the team lead. |
| 🏁 **Project control** | Timeline, milestones, dependencies, repeating tasks, templates, workload, sign-off and a read-only client link. |
| 📣 **Staying in the loop** | Announcements with read receipts, a morning email, an evening team summary and a weekly owner report. |
| 📅 **Calendar feed** | A private link that shows due dates, leave and holidays in Google Calendar, Outlook or Apple Calendar. |
| 🧾 **Activity log** | Owners see every saved change: who made it and what changed. |
| 💻 **Dude for Mac** | Check in, take breaks and see your timer from the menu bar. Breaks start when the Mac sleeps, and updates take one click. See [mac/](mac/README.md). |
| 🪟 **Dude for Windows** | The same from beside the clock: check-in, breaks, your timer, sleep detection and one-click updates. See [windows/](windows/README.md). |
| 🧩 **Apps** | Turn modules (attendance, planner, Dude of the Month, AI) on or off per workspace. |

---

## ⟁ Connect your AI assistant (MCP)

<img src="docs/assets/mcp.png" alt="Dude MCP server connecting Claude, ChatGPT and Cursor" width="100%">

Dude ships with a **Model Context Protocol server** at `/mcp`. Connect once and your AI assistant can read your tasks, create new ones, move them along and check who's in today, always **as you** and never with more access than you have.

| Assistant | How to connect |
|---|---|
| **Claude** (claude.ai or desktop) | Settings → Connectors → *Add custom connector* → paste `https://your-dude/mcp` → sign in → **Allow** |
| **ChatGPT** | Settings → Apps & Connectors → Advanced → Developer mode → *Create* → paste the address, choose OAuth |
| **Claude Code** | `claude mcp add --transport http dude https://your-dude/mcp`, then run `/mcp` to sign in |
| **Cursor and others** | Add a remote MCP server, or create an access key in Dude and send `Authorization: Bearer <key>` |

**Tools:** `whoami` · `list_tasks` · `get_task` · `create_task` · `update_task` · `list_projects` · `list_people` · `attendance_today`, plus `crm_*` tools when DudeHub CRM is connected.

<img src="docs/assets/screenshots/mcp.png" alt="AI assistants settings" width="100%">

Under the hood: OAuth 2.1 with dynamic client registration, PKCE (S256), short-lived tokens with rotating refresh tokens, optional read-only access and a workspace-wide kill switch. Full details are in **[docs/MCP.md](docs/MCP.md)**.

---

## 🔗 The DudeHub ecosystem

<img src="docs/assets/eco.png" alt="DudeHub CRM and Projects working together" width="100%">

Dude pairs with **[DudeHub CRM](https://crm.dudehub.in)**. Paste a CRM access key in *Apps & developers* and:

- link any task to a CRM lead and see the deal right inside the task,
- turn a **won deal into a new project** with one click,
- let your AI assistant search leads, add notes and summarise the pipeline next to your tasks.

The integration goes through the CRM's own MCP API, so neither app needs to share a database.

---

## 🚀 Self-hosting

<img src="docs/assets/deploy.png" alt="Install Dude with three commands" width="100%">

### Prerequisites

- A Linux server (1 vCPU / 512 MB RAM is plenty) with **Docker** and the **Docker Compose** plugin
- A domain name pointed at it, if you want HTTPS, Google sign-in or MCP (strongly recommended)

### Install

```bash
git clone https://github.com/avnishsanwal/dude.git /opt/dude
cd /opt/dude
cp .env.example .env      # set PUBLIC_URL at minimum
sh install.sh
```

`install.sh` is deliberately polite. It builds the image, starts **only** the `dude-app` container on the first free port from 8090, waits for the health check and prints the address. It never stops, removes or changes any other container on the server, so it's safe on a box that already runs other apps.

### Put it behind HTTPS

Point your reverse proxy at the port `install.sh` printed. A minimal nginx block:

```nginx
server {
  server_name project.example.com;
  client_max_body_size 30m;
  location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

Then issue a certificate (for example `certbot --nginx -d project.example.com`). Caddy and Traefik work just as well. More options are in **[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md)**.

### Update

```bash
cd /opt/dude && git pull && sh install.sh
```

Your data lives in the `dude_dude-data` Docker volume and survives updates. The container also keeps daily snapshots for 14 days.

---

## ⚙️ Configuration

All settings live in `.env`. Only `PUBLIC_URL` is needed to get started.

| Variable | Default | What it does |
|---|---|---|
| `PUBLIC_URL` | — | The public address people open, with no trailing slash. Needed for Google sign-in, email links and MCP. |
| `DUDE_PORT` | `8090` | Host port. `install.sh` picks the next free one if it's taken. |
| `DUDE_BIND` | `0.0.0.0` | Address the port listens on. Behind nginx or Caddy on the same server, set `127.0.0.1` so the port isn't open to the internet. |
| `ALLOW_SIGNUP` | `1` | `1` lets anyone create a workspace; `0` means invite only. |
| `PLATFORM_ADMINS` | — | Comma-separated emails that can see *Settings → All workspaces*. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | — | Turns on *Continue with Google*. Redirect URI: `<PUBLIC_URL>/auth/google/callback`. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD` | — | Outgoing email for invites, password resets and reports. |
| `MAIL_FROM_EMAIL` / `MAIL_FROM_NAME` | — | The sender shown on emails. |
| `LEGAL_BRAND`, `LEGAL_NAME`, `LEGAL_EMAIL`, `LEGAL_HOURS`, `LEGAL_EFFECTIVE` | — | Fill the Terms, Privacy, Refunds and Contact pages. |
| `CRM_URL` | `https://crm.dudehub.in` | DudeHub CRM address used when a workspace connects its CRM. |

Inside the container, `DATA_DIR` (default `/data`) holds every workspace, file and backup.

---

## 🛠 Local development

You only need **Node.js 22** (see `.nvmrc`). There's no build step and no framework.

```bash
git clone https://github.com/avnishsanwal/dude.git
cd dude
npm install
PUBLIC_URL=http://localhost:8080 npm start
```

Open <http://localhost:8080>, choose **Create a free workspace** and you're the owner. Data goes to `server/data/`, which is git-ignored.

```bash
npm run check                    # syntax-check every server file
docker build -t dude-app:dev .   # build the production image
```

Edit `app/index.html` and refresh. Edit anything in `server/` and restart. That's the whole loop.

---

## 🧬 Architecture

```text
 Browser (single-page app, app/index.html)          AI assistants (Claude · ChatGPT · Cursor)
          │  REST + incremental /api/sync                      │  MCP over HTTP + OAuth 2.1
          ▼                                                    ▼
 ┌──────────────────────────── server/server.js ─────────────────────────────┐
 │  auth · sessions · rate limits · Origin checks · files · reports · email  │
 │                ┌──────────────┐   ┌──────────────┐   ┌─────────────┐      │
 │                │  core.js     │   │  mcp.js      │   │  crm.js     │──────┼──▶ DudeHub CRM (MCP)
 │                │  workspaces  │   │  OAuth + MCP │   │  CRM bridge │      │
 │                └──────┬───────┘   └──────────────┘   └─────────────┘      │
 └───────────────────────┼───────────────────────────────────────────────────┘
                         ▼
        DATA_DIR/ws/<workspace>.json   ·   DATA_DIR/files/<workspace>/   ·   backups/
```

- **One process, no database server.** Each workspace is a versioned key-value document written atomically to its own file. Requests run inside `AsyncLocalStorage`, so code can never read another company's data by accident.
- **Incremental sync.** The app pulls only changed keys since its last revision, filtered per person by the server's privacy rules.
- **One dependency.** `nodemailer`. Everything else (HTTP, crypto, OAuth, MCP) is the Node.js standard library.

The deep dive is in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

---

## 🗂 Project structure

```text
dude/
├── app/                    # The web app: one HTML file, icons, service worker, manifest
│   └── index.html
├── server/
│   ├── server.js           # HTTP server, routes, auth, files, reports
│   ├── core.js             # Workspaces, users, sessions, storage, backups
│   ├── tasks.js            # Task rules: visibility, timers, status changes
│   ├── mcp.js              # MCP server and OAuth 2.1 provider
│   ├── crm.js              # DudeHub CRM client
│   ├── mail.js             # Email (SMTP via nodemailer)
│   └── pages.js            # Legal pages
├── mac/                    # Dude for Mac (Swift)
├── windows/                # Dude for Windows (C#)
├── docs/                   # Architecture, self-hosting, MCP guide, images
├── Dockerfile              # Non-root, read-only, health-checked image
├── docker-compose.yml
├── install.sh              # Safe installer and updater
└── .env.example
```

---

## 🛡 Security

Passwords are hashed with scrypt, sessions are `HttpOnly` cookies, every state-changing request is Origin-checked and rate-limited, and the container runs as a non-root user on a read-only filesystem with no Linux capabilities. Read **[SECURITY.md](SECURITY.md)** for the full list, and please report vulnerabilities privately as described there.

---

## 🩺 Troubleshooting

<details>
<summary><b>Google sign-in says <code>redirect_uri_mismatch</code></b></summary>

Add `<PUBLIC_URL>/auth/google/callback` to **Authorized redirect URIs** on your OAuth client in Google Cloud → APIs & Services → Credentials. `PUBLIC_URL` must match the address in the browser exactly, including `https://`.
</details>

<details>
<summary><b>Emails aren't arriving</b></summary>

Check the `SMTP_*` values, then run `docker logs dude-app`. The startup line says `email on` or `email off`. Port 465 uses `SMTP_SECURITY=ssl`, port 587 uses `starttls`.
</details>

<details>
<summary><b>My AI assistant can't connect</b></summary>

MCP needs a public HTTPS `PUBLIC_URL`. Check that `https://your-dude/.well-known/oauth-authorization-server` loads, and that *Settings → AI assistants* is switched on for the workspace.
</details>

<details>
<summary><b>Uploads fail with "413 Request Entity Too Large"</b></summary>

Raise your proxy's body limit, for example `client_max_body_size 30m;` in nginx.
</details>

<details>
<summary><b>Port 8090 is already in use</b></summary>

Nothing to do: `install.sh` picks the next free port and prints it. To choose one yourself, set `DUDE_PORT` in `.env`.
</details>

---

## 🗺 Roadmap

- [x] Tasks with automatic timers, sub-tasks, checklists and attachments
- [x] Attendance with breaks, leave and shift rules
- [x] Multi-tenant sign-up with Google
- [x] MCP server with OAuth 2.1
- [x] DudeHub CRM integration
- [ ] Recurring tasks and task templates
- [ ] Calendar sync (Google and Outlook)
- [ ] Native mobile apps with location-aware check-in
- [ ] Public REST API and webhooks
- [ ] Translations

Have an idea? [Open a feature request](../../issues/new?template=feature_request.yml).

---

## 🤝 Contributing

Contributions of every size are welcome, from typo fixes to whole features. Start with **[CONTRIBUTING.md](CONTRIBUTING.md)**, and please follow our **[Code of Conduct](CODE_OF_CONDUCT.md)**. AI coding agents should read **[AGENTS.md](AGENTS.md)** first.

<img src="docs/assets/divider.png" width="100%" alt="">

## 📜 License

Dude is free and open-source software under the **[GNU Affero General Public License v3.0](LICENSE)**. You can use it, self-host it, change it and share it. If you run a modified version as a service for others, you must share your changes under the same license.

<div align="center">
<br>
<b>Built with ⚡ by <a href="https://github.com/avnishsanwal">DudeHub Digital</a></b><br>
<sub>If Dude saves your team a timesheet, give it a ⭐</sub>
</div>
