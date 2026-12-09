#!/usr/bin/env sh
# Installs (or updates) Dude with Docker.
# Safe by design: it only creates/updates the "dude-app" container, image and data volume,
# picks a free port, and never stops, removes or changes anything else on the server.
set -eu
cd "$(dirname "$0")"

say(){ printf '\033[1m%s\033[0m\n' "$*"; }
fail(){ printf 'Error: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker is not installed. See https://docs.docker.com/engine/install/"
docker info >/dev/null 2>&1 || fail "Docker is installed but not running, or this user can't use it (try: sudo sh install.sh)."
if docker compose version >/dev/null 2>&1; then DC="docker compose"; elif command -v docker-compose >/dev/null 2>&1; then DC="docker-compose"; else fail "Docker Compose is missing. Install the docker-compose-plugin package."; fi

port_busy(){ # true if something already listens on the port
  if command -v ss >/dev/null 2>&1; then ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"
  elif command -v netstat >/dev/null 2>&1; then netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"
  else (echo >/dev/tcp/127.0.0.1/"$1") >/dev/null 2>&1; fi
}

# Keep the port we used last time when updating; otherwise find a free one from 8090 up.
CURRENT=$(docker port dude-app 8080/tcp 2>/dev/null | head -1 | sed 's/.*://' || true)
PORT="${DUDE_PORT:-${CURRENT:-8090}}"
if [ -z "$CURRENT" ] || [ "$PORT" != "$CURRENT" ]; then
  while port_busy "$PORT"; do PORT=$((PORT+1)); [ "$PORT" -gt 8199 ] && fail "No free port between 8090 and 8199. Set DUDE_PORT=<port>."; done
fi

# keep any other settings in .env (Google sign-in, PUBLIC_URL); only the port line is rewritten
{ [ -f .env ] && grep -v '^DUDE_PORT=' .env; printf 'DUDE_PORT=%s\n' "$PORT"; } > .env.new && mv .env.new .env && chmod 600 .env

say "Building Dude…"
$DC build --pull
say "Starting Dude on port $PORT…"
$DC up -d

i=0; until docker inspect -f '{{.State.Health.Status}}' dude-app 2>/dev/null | grep -q healthy; do
  i=$((i+1)); [ "$i" -gt 30 ] && { docker logs --tail 30 dude-app; fail "Dude did not become healthy."; }; sleep 1; done

IP=$(hostname -I 2>/dev/null | awk '{print $1}'); [ -n "$IP" ] || IP="<server-ip>"
say "Dude is running."
echo "  The first person to open it creates the workspace and becomes its owner, so open it yourself first."
echo "  Open:  http://$IP:$PORT   (use the server's public IP or domain if this shows a private address)"
echo "  If people can't open it, allow port $PORT in the server's firewall (for example: sudo ufw allow $PORT/tcp)."
