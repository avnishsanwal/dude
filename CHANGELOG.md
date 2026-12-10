# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow [Semantic Versioning](https://semver.org).

## Unreleased

### Added
- Email confirmation on sign-up. After confirming, people with pending invites choose which workspace to join,
  or start a new organization. Google sign-up does the same in one click.
- Three-step setup for new owners: about you, your business (industry, size, address, tax ID, work hours,
  working days, time zone) and your team (departments plus invites as team lead or member).
- Emails when an invited person joins, and a welcome email for new workspaces.
- Daily break limit: all breaks together are capped (60 minutes by default, set in Work hours). A running break
  ends by itself when the time runs out, and the server enforces it too.
- Reporting lines: every member reports to one team lead, and team leads report to the owner. Owners set
  "Reports to" in Members & teams, which also shows the chart. Team leads see and manage their direct reports.
- Reports: "One person" option for anyone, including owners and team leads.
- `DUDE_BIND` setting to keep the port off the internet when Dude runs behind a reverse proxy.

### Security
- Stored text is cleaned on the server and escaped in the app, so names, comments and titles can't run code
  in other people's browsers. Links only allow web, mail and phone addresses.
- The server now checks task permissions: members can't change tasks in projects they can't see, or the title,
  assignee and due date of tasks someone else created.
- Team leads can no longer change visibility rules, join other projects or edit projects they don't lead.
- Check-in, check-out and break times are stamped with the server's clock; finished breaks and past days
  can't be edited, and nobody can approve their own leave.
- Notifications always show their real sender, with an hourly email limit per person.
- The CRM link refuses private and internal network addresses.
- Rate limits use the address added by your reverse proxy, so a forged X-Forwarded-For header no longer gets around them.
- Email links no longer trust the Host header when `PUBLIC_URL` isn't set.

### Fixed
- Month names were stuck on November 2026 in Attendance and Dude of the Month.
- Departments that only exist on people's profiles now show up in Departments, the Dashboard and Reports.
- Dude of the Month says who is ranked, and scores are rounded the same way on every page.
- The Dashboard "This month" button now switches the cards to monthly numbers.
- Reports use the chosen period for the quality score and people table too.
- Visibility rules can now target single people; team leads see the rules but only owners change them.
- Layout: room under the floating Ask Dude AI button, no clipped settings or board on phones, Esc closes the menu.
- Wording: singular/plural counts, Help & support, Planner and WhatsApp hints. Password managers fill the right fields.
- "My card" opens your own card, unknown pages explain the redirect, and dialogs are announced to screen readers.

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
