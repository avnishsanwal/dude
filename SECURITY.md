# Security policy

## Reporting a vulnerability

Please report security issues privately. Do **not** open a public issue.

- Email: the contact address on https://project.dudehub.in/contact
- Include the steps to reproduce, the affected address or file, and the impact you expect.

We reply within 3 working days and keep you updated until the issue is fixed.

## How DudeHub Projects protects data

- **Separate workspaces.** Each company's data lives in its own file; one email belongs to one workspace.
- **Privacy enforced on the server.** People only receive the tasks, projects, attendance and notifications
  their access allows, whether through the app or through AI assistants (MCP).
- **Passwords** are hashed with scrypt and a per-user salt. Sessions are random 256-bit tokens stored hashed,
  sent as `HttpOnly`, `SameSite=Lax` cookies (and `Secure` over HTTPS).
- **Sign-in protection.** Rate limits on sign-in, sign-up, password reset and email endpoints; an
  `Origin` check on every state-changing request.
- **AI assistants (MCP).** OAuth 2.1 with PKCE (S256), short-lived access tokens with rotating refresh tokens,
  optional read-only access, and per-workspace kill switch. Personal access keys are stored hashed.
- **Files** are stored per workspace, served only to signed-in members, with `nosniff` and a sandboxed
  content security policy.
- **Hardened container.** Runs as a non-root user with a read-only filesystem, no Linux capabilities,
  `no-new-privileges`, and memory and CPU limits.
- **Backups.** Daily snapshots, 14 days kept. Deleted workspaces are kept in `backups/deleted/`.

## Supported versions

Only the latest release receives security fixes.
