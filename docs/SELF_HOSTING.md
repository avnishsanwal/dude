# Self-hosting guide

## Requirements

| | Minimum | Comfortable for 200 people |
|---|---|---|
| CPU | 1 vCPU | 2 vCPU |
| RAM | 512 MB | 1 GB |
| Disk | 2 GB | 20 GB (attachments) |
| Software | Docker 24+ with the Compose plugin | |

## 1. Install

```bash
git clone https://github.com/avnishsanwal/dudehub-projects.git /opt/dude
cd /opt/dude
cp .env.example .env
nano .env            # set PUBLIC_URL, and optionally Google and SMTP
sh install.sh
```

The installer:

1. checks Docker and Compose,
2. keeps the port from the last install, or finds a free one from 8090,
3. builds `dude-app:latest` and starts the `dude-app` container,
4. waits for `/healthz` and prints the address.

It only ever touches the `dude-app` container, its image and the `dude_dude-data` volume.

## 2. HTTPS with a reverse proxy

### nginx

```nginx
server {
  listen 80;
  server_name project.example.com;
  client_max_body_size 30m;
  location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

```bash
sudo certbot --nginx -d project.example.com
```

### Caddy

```caddy
project.example.com {
  reverse_proxy 127.0.0.1:8090
}
```

Caddy issues and renews the certificate on its own.

## 3. Google sign-in (optional)

1. Google Cloud console → APIs & Services → Credentials → **Create credentials → OAuth client ID** → *Web application*.
2. Authorized redirect URI: `https://project.example.com/auth/google/callback`.
3. Put the client ID and secret in `.env` and run `sh install.sh` again.

## 4. Email (optional)

Any SMTP provider works (Google Workspace, Zoho, Amazon SES, Postmark, Mailgun…). Fill `SMTP_*` and `MAIL_FROM_EMAIL` in `.env`. Without email, invites still work through join links and people can't reset their own passwords.

## Backups and restore

- The app writes a full snapshot to `/data/backups/` every day and keeps 14.
- Deleted workspaces are kept in `/data/backups/deleted/`.

Take an off-server copy:

```bash
docker run --rm -v dude_dude-data:/d -v "$PWD":/b alpine tar czf /b/dude-$(date +%F).tgz -C /d .
```

Restore it (this replaces current data):

```bash
docker stop dude-app
docker run --rm -v dude_dude-data:/d -v "$PWD":/b alpine sh -c "rm -rf /d/* && tar xzf /b/dude-2026-12-01.tgz -C /d"
docker start dude-app
```

## Updating

```bash
cd /opt/dude && git pull && sh install.sh
```

## Logs and health

```bash
docker logs -f dude-app
curl -s http://127.0.0.1:8090/healthz     # → ok
```

## Uninstall

```bash
cd /opt/dude && docker compose down        # keeps your data volume
docker volume rm dude_dude-data            # only if you really want to delete all data
```
