# Dude v0.1

Tasks with timers, check-in and breaks, attendance, reports and Dude of the Month for your team. It starts empty: your team signs in and adds their own data.

## Install on a server

You need a Linux server with Docker and the Compose plugin. 256 MB of RAM is enough.

```bash
# 1. Copy this folder to the server
scp -r dude-docker user@your-server:/opt/dude

# 2. On the server
cd /opt/dude && sh install.sh
```

`install.sh` finds the first free port from 8090 up. It then builds and starts Dude and prints the link.

**Open the link yourself first.** The first person to open it creates the workspace and becomes its owner.

## Adding your team

1. Go to **Members & teams** and add your departments, for example Website, Sales and Content.
2. Click **Invite people**. Dude gives you a link for each person. Send it on WhatsApp, Slack or email.
3. They open the link, choose a password and they're in.

You can also do these from the same page:
- Forgot password: click **Reset password** next to the person and send them the new link.
- Someone leaves: click **Deactivate**. They are signed out at once.

## Your data

- Everything is saved in a Docker volume called `dude_dude-data`.
- It survives restarts and updates.
- A copy is made every day, and the last 14 days are kept.

| Task | Command |
|---|---|
| Update to a new version | Replace the files, then `sh install.sh` again. It keeps the same port and your data. |
| Back up now | `docker run --rm -v dude_dude-data:/d -v "$PWD":/b alpine cp /d/dude.json /b/dude-backup.json` |
| Stop | `docker compose down` (your data is kept) |
| Remove completely, **including all data** | `docker compose down -v --rmi local` |

## It won't touch anything else

- It creates only one container (`dude-app`), one image, one volume and one network.
- It never stops or changes other containers, and never edits your web server or firewall.
- The container runs as a non-root user with a read-only filesystem and no extra Linux capabilities. It is limited to 256 MB of memory.

## HTTPS and your own domain

Point your existing reverse proxy (Nginx, Caddy or Traefik) at `http://127.0.0.1:<port>`. It must pass the `X-Forwarded-Proto` header.

HTTPS is strongly recommended. It is required for "Install app" and push notifications on phones.

## Known limits of v0.1

- **Privacy is enforced on screen only.** Department and project privacy are not checked by the server, so someone using browser developer tools could read all workspace data. The server does stop people changing their own access, other people's accounts or workspace settings.
- **Not connected yet:** email, WhatsApp, Dude AI providers, push delivery, integrations, API tokens and webhooks. Their settings pages are there, but nothing is sent.
- **Clashing edits:** if two people edit the same task within a few seconds, the last save wins.

## v0.3: open sign-up, AI assistants (MCP) and DudeHub CRM

**Sign-up.** Anyone can create a free workspace at `/signup` (email and password, or Google). Each company gets its own
workspace file in `/data/ws/`, so companies never see each other's data. One email belongs to one workspace.
Set `ALLOW_SIGNUP=0` in `.env` to close sign-ups (invites still work). `PLATFORM_ADMINS=email1,email2` adds an
"All workspaces" tab in Settings for those people.

**AI assistants (MCP).** The MCP server is at `https://<your-domain>/mcp`, built like DudeHub CRM's:
- "Connect" in Claude, ChatGPT and other apps uses OAuth 2.1 (PKCE, dynamic client registration). The person signs in
  to Dude and presses Allow, and can choose read-only.
- Tools that can't sign in use a personal access key from Settings → AI assistants (`Authorization: Bearer dud_…`).
- The assistant acts as that person, with the same access and project privacy. Owners can switch it off for the
  whole workspace. Tools: whoami, list/get/create/update tasks, projects, people, today's attendance, plus CRM tools.

**DudeHub CRM.** An owner pastes a CRM access key (CRM → My security → AI assistants) in Apps & developers. Then:
tasks can be linked to CRM leads, finishing a linked task adds a note on the lead, and AI assistants get
crm_search_leads, crm_get_lead, crm_add_note, crm_pipeline_summary and create_project_from_deal. Dude talks to the
CRM's own MCP endpoint, so the CRM itself needs no changes. `CRM_URL` defaults to https://crm.dudehub.in.
