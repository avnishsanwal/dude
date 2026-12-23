# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com), and versions follow [Semantic Versioning](https://semver.org).

## Unreleased

## 1.2.3 (2026-12-23)

### Changed
- Reports and the People directory are now owner and team-lead only by default. A team lead sees their own department; the owner sees every team lead and their members.
- In Members & teams, the owner (and a team lead, for their own members) can switch Reports or People on for a member. It is off until granted. A member given Reports sees only their own attendance, tasks and score.

## 1.2.2 (2026-12-23)

### Security
- Task file downloads now need you to have uploaded the file or be able to see a task it's attached to.
- The sync endpoint only accepts the app's own kinds of data, not made-up keys.
- The sign-in error no longer reveals whether an email has an account.
- A server-wide limit on how many workspaces can be created (`MAX_WORKSPACES`, default 100), with a daily per-network cap on new ones.

## 1.2.1 (2026-12-22)

### Changed
- On macOS, Dude now comes as `Dude.dmg`: open it and drag Dude onto Applications. It replaces `Dude-Mac.zip`. Mac apps from
  1.1.1 and 1.2.0 can't fetch the new file, so install this version by hand once. One-click updates continue from there.
- The app is simply called Dude on every platform.

## 1.2.0 (2026-12-22)

### Added
- **Windows app** (`windows/`): check in, breaks and your timer from beside the clock, breaks that start when the computer
  sleeps, notifications, and one-click updates.
- A download link for the Windows app in Settings → Notifications, shown to people on Windows.

### Changed
- "Install app" no longer shows when you're already using Dude as an app.

## 1.1.1 (2026-12-22)

### Added
- **Mac app** (`mac/`): Dude in its own window, with check-in, breaks, check-out and the running timer in the menu bar, Mac
  notifications, an unread count on the Dock, ⌃⌥N to add a task from anywhere, and opening at login. Closing the window
  keeps Dude running. When the Mac sleeps, the break starts at that moment instead of after a few minutes.
- **One-click updates in the Mac app**: when a new version is released on GitHub, the app offers it. "Update Now" downloads
  it, checks its signature, swaps it in and opens Dude again.
- A download link for the Mac app in Settings → Notifications, shown to people on a Mac.

### Changed
- New logo: Grin, the `:D`. It's on the website, phone icons, emails, the Mac app and this repository (`docs/assets/logo/`).

### Fixed
- Checking in at the office by distance: browsers were told to block the location request.

## 1.1.0 (2026-12-22)

### Added (reports)
- Click any name in Reports to see that person in depth for the chosen period: what they're doing right now, what needs attention, every open and finished task with time against estimate, attendance day by day with notes, time per project and their requests. A Back button returns to the list.

### Added (messages, insights, calendar, audit)
- Morning email for everyone with their overdue, due-today and in-progress tasks, sign-offs and requests waiting for them. Evening team summary for team leads and owners. Monday report for owners. Each can be turned off in Settings → Notifications.
- Announcements with read receipts: a banner until people tap Got it; owners and team leads see who hasn't read it.
- Comments take image and PDF attachments with previews, and reactions. Image attachments on tasks show a thumbnail.
- Reports: time per project and client for any week or month (with CSV), and a "People to check on" list for long days, skipped breaks and no days off.
- Private calendar link (Settings → Notifications) for Google Calendar, Outlook or Apple Calendar: due dates, approved leave and holidays.
- Activity log for owners (Settings → Activity log): every saved change, who made it and what changed.

### Fixed
- Opening a client link could stop the server.

### Changed (teams)
- Only team leads and owners can create or delete teams. Members can still join and leave them.

### Added (tasks)
- Task templates: save a task as a template; new tasks can start from one.
- Workload view: this week's capacity against remaining estimates, per person.
- Milestones and project health on the board.
- Sign-off: projects can require the project lead to mark tasks done.
- Client link: a read-only progress page for a project, with no names, that can be turned off.

### Added (attendance, part 2)
- **Leave types and yearly allowance** (Settings → Work hours): casual, sick and unpaid by default; people see what they
  have left, half days count as 0.5, and requests over the allowance are refused with the days left.
- **Half-day leave**: the person still checks in and is checked out after half their shift.
- **Timesheet** (Reports): hours worked, expected and extra hours, overtime, leave by type, late and early days per
  person for the period, as a spreadsheet for payroll.
- **Shifts**: owners add shifts (including night shifts) and pick who works them; lateness and the automatic check-out
  follow each person's own shift.
- **Where people can check in**: anywhere (the place is noted) or only at the office, by office internet address or
  distance from the office.
- **Attendance fixes**: people ask their team lead to correct a day's check-in and check-out times from the last month.
- When the server refuses a change, the app now says why instead of a general message.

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
- Departments are the backbone of the hierarchy: each department has one team lead and its people report to
  them. Owners create, rename and delete departments (people are moved, never removed) and pick each team lead;
  levels inside a department are optional. Team leads arrange only their own department.
- Teams across departments and visibility rules moved to an Advanced section in Members & teams.
- Org chart canvas (opened from Members & teams, owners and team leads only): a drag-and-drop board (pan, zoom, fit) where you drop a person onto their new manager.
  Owners see and arrange the whole organization and can add or promote team leads; team leads see and arrange
  only their own branch and can pull in department members who have no team lead yet. Any number of levels,
  loops are refused, and the server enforces the same rules. People a team lead invites report to them.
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
- Departments whose names have spaces or punctuation ("Sales Department") couldn't be given a team lead, renamed
  or removed: the change was refused and snapped back. They now save like any other department.

### Added (attendance)
- **Overtime and leave requests** (new Requests page): people ask their team lead for extra hours on a day or for
  leave from one day to another, with a reason. Team leads ask the owner. The approver is notified, approves or declines
  with an optional note, and the person is told. Approved overtime moves that day's automatic check-out back by the
  extra hours (and reopens the day if they were already checked out); approved leave marks those working days as leave,
  skipping holidays and days off. Owners can decide any request; approvals can be canceled while still ahead.
- **Automatic check-out after a full shift**: once someone has worked a full shift (breaks not counted), Dude checks
  them out at the moment it was reached, stops their task timers and tells them. Days left open from earlier are closed
  the same way. Owners set the hours in Settings → Work hours (0 turns it off).
- **Automatic break when the device goes away**: if Dude hears nothing from someone's device for 5 minutes (tab closed,
  computer asleep or lid shut), they're put on a break from the moment it went quiet and their timers pause. They must
  click "Resume work" when they're back. These breaks don't use up the daily break allowance. Adjustable in
  Settings → Work hours (0 turns it off).

### Added (reliability and new features)
- **Repeating tasks**: make any task repeat every working day, every week or every month. The server makes each new
  copy (with a fresh checklist) shortly after midnight and tells the assignee. Daily copies skip holidays and days off.
- **Holidays**: owners add company holidays in Settings → Work hours, or add India's national holidays in one click.
  Nobody is marked absent or late on holidays or non-working days, and the dashboard says so.
- **Task dependencies**: "Blocked by" relations now matter. A blocked task can't be started until the tasks it waits on
  are done, shows who it is waiting on, and its assignee is notified when it is unblocked. Loops are refused.
- **Timeline view** on Tasks: each task as a bar from its start date to its due date, with today, weekends, holidays,
  overdue and blocked tasks marked. Start and due dates can now be changed from the task panel.
- An "Offline" badge while the server can't be reached; changes are sent the moment the connection returns, and the
  app warns before closing a tab with unsaved changes.

### Fixed (reliability)
- One damaged company file no longer stops the server for every company: it is restored from the newest backup.
- Backups now refresh every 6 hours (14 days kept), not once a day.
- An unexpected server error saves everything before the server restarts.
- A page that fails to draw shows a "Reload" message instead of a blank screen.
- The server fills in missing task fields, so half-filled tasks can't break pages.

### Changed
- New look in the style of modern pro tools: calm neutral surfaces, thin borders instead of shadows, one indigo
  accent used sparingly, the Geist typeface, compact controls, a flush sidebar and side panel, and quick, subtle
  motion. Works in light and dark mode and respects "reduce motion".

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
