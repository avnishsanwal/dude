# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow [Semantic Versioning](https://semver.org).

## Unreleased

### Changed
- Dude is now open source under the AGPL-3.0 license.
- New README with a feature tour, plus guides for architecture, self-hosting and MCP, contributor docs, issue templates and CI.

## 1.0.0 (2026-12-09)

### Added
- Open sign-up: any company can create a free workspace with email and password or Google, then a short
  "Tell us about you" step (company, name, phone, job title, team size).
- Separate workspace per company, with a platform admin view of all workspaces.
- MCP server at `/mcp` for Claude, ChatGPT, Cursor and other AI tools: OAuth "Connect" sign-in, personal
  access keys, read-only option and an owner kill switch.
- DudeHub CRM link: tasks link to CRM leads, finishing a linked task adds a note on the lead, and AI
  assistants can search leads, add notes and start projects from won deals.
- Real file attachments on tasks (up to 25 MB each, 2 GB per workspace).
- "Email me this" sends the report as a CSV attachment.
- Owners can permanently delete their workspace.
- Legal pages: Terms, Privacy, Refunds & Cancellations, Shipping & Delivery, Contact.

### Changed
- Department and project privacy is now enforced on the server, not only on screen.

### Removed
- Settings screens for features that weren't connected yet (WhatsApp updates, third-party integrations,
  webhooks, custom fields, external AI provider keys).

## 0.2.0
- Sign-in with Google and email, password reset emails, invites and join requests.

## 0.1.0
- First release: tasks with timers, projects, attendance and breaks, reports and Dude of the Month.
