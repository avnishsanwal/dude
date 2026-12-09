# Connecting AI assistants (MCP)

Dude includes a [Model Context Protocol](https://modelcontextprotocol.io) server. Any MCP-capable assistant can use it to read and update your workspace **as you**: it sees exactly what you can see in the app, and nothing more.

- **Endpoint:** `<PUBLIC_URL>/mcp` (Streamable HTTP, JSON-RPC 2.0)
- **Auth:** OAuth 2.1 with dynamic client registration and PKCE, or a personal access key
- **Needs:** a public HTTPS `PUBLIC_URL`, and *Settings → AI assistants* switched on for the workspace

## Connect

| Assistant | Steps |
|---|---|
| Claude (claude.ai / desktop) | Settings → Connectors → **Add custom connector** → paste the endpoint → **Connect** → sign in to Dude → **Allow** |
| ChatGPT | Settings → Apps & Connectors → Advanced → Developer mode → **Create** → paste the endpoint → authentication **OAuth** |
| Claude Code | `claude mcp add --transport http dude https://your-dude/mcp`, then run `/mcp` and sign in |
| Cursor, scripts, other agents | Create an access key in *Settings → AI assistants → New access key* and send `Authorization: Bearer dud_…` |

On the consent screen you can choose **read-only** access. Every connected app and key is listed in *Settings → AI assistants*, where you can revoke it at any time. The workspace owner can switch AI access off for everyone with one toggle.

## Tools

| Tool | What it does | Writes? |
|---|---|---|
| `whoami` | Your name, role, workspace and today's attendance | |
| `list_tasks` | Search tasks by status, assignee, project, words or CRM lead | |
| `get_task` | Everything about one task: sub-tasks, checklist, comments, history | |
| `list_projects` | Projects you can see, with counts | |
| `list_people` | People and departments you can see | |
| `attendance_today` | Who's in, on a break, late or on leave | |
| `create_task` | Create a task or sub-task | ✓ |
| `update_task` | Change status, assignee, priority, due date, estimate; add a comment | ✓ |
| `crm_search_leads` | Search DudeHub CRM leads ¹ | |
| `crm_get_lead` | Open one CRM lead ¹ | |
| `crm_pipeline_summary` | Pipeline totals by stage ¹ | |
| `crm_add_note` | Add a note to a CRM lead ¹ | ✓ |
| `create_project_from_deal` | Turn a won CRM deal into a Dude project ¹ | ✓ |

¹ Only when the workspace has connected DudeHub CRM in *Apps & developers*.

Moving a task to `in_progress` through MCP starts its timer, just like in the app.

## Example prompts

- *"What's on my plate today, sorted by due date?"*
- *"Who is late or on leave today?"*
- *"Create a high-priority task in APP for Rohan: fix the login crash, due Friday, 3 hours."*
- *"Move NOVA-4 to review and comment that the Lighthouse score is now 97."*
- *"Find the Acme lead in the CRM and make a project from the deal."*

## Protocol details

| Endpoint | Purpose |
|---|---|
| `/.well-known/oauth-protected-resource` | Resource metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server` | Authorization server metadata (RFC 8414) |
| `/oauth/register` | Dynamic client registration (RFC 7591) |
| `/oauth/authorize` | Consent screen; `response_type=code`, `code_challenge_method=S256` only |
| `/oauth/token` | `authorization_code` and `refresh_token` grants |
| `/oauth/revoke` | Token revocation |

- Access tokens last 1 hour. Refresh tokens last 60 days and rotate on every use.
- Scopes: `dude.read`, `dude.write`.
- Tokens and keys are stored only as SHA-256 hashes.
- An unauthenticated request to `/mcp` returns `401` with a `WWW-Authenticate` header pointing at the resource metadata, so compliant clients discover everything automatically.

## Quick test with curl

```bash
curl -s https://your-dude/mcp \
  -H "Authorization: Bearer $DUDE_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"whoami","arguments":{}}}'
```
