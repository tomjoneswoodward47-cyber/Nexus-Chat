#!/usr/bin/env bash
# Idempotent bootstrap for the Nexus Chat realtime relay (Centrifugo v6).
#
# Target: a fresh Ubuntu 22.04 / 24.04 VM (Oracle Cloud Always Free A1, GCP
# e2-micro, etc.). Installs Docker + Caddy, runs Centrifugo v6, and publishes it
# at wss://rt.nexus-chat-world.com with Caddy terminating TLS via an automatic
# Let's Encrypt certificate. Re-running is safe.
#
# Run as root:
#   CENTRIFUGO_TOKEN_HMAC_SECRET='<Vercel production value>' bash vm-bootstrap.sh
#
# The secret MUST equal CENTRIFUGO_TOKEN_HMAC_SECRET in the Vercel production
# environment, or the tokens minted by POST /api/realtime/token will not validate
# on the relay (clients then loop reconnecting). The value lives in the
# calling-notifications block of .env.local.
#
# Inbound TCP 80 and 443 must be open BOTH in the provider's firewall (Oracle VCN
# Security List / NSG, or GCP VPC firewall rule) AND, on images that ship a
# restrictive local iptables (Oracle's Ubuntu images do), locally - handled below.
#
# The config/compose written here mirror server/realtime/config.json and
# server/realtime/docker-compose.yml; keep them in sync when either changes.
set -euo pipefail

DOMAIN="${REALTIME_DOMAIN:-rt.nexus-chat-world.com}"
: "${CENTRIFUGO_TOKEN_HMAC_SECRET:?set CENTRIFUGO_TOKEN_HMAC_SECRET to the Vercel production value}"

export DEBIAN_FRONTEND=noninteractive

# --- Docker (skipped when already installed) ------------------------------
if ! command -v docker >/dev/null 2>&1; then
  apt-get update
  apt-get install -y ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi

# --- Caddy (skipped when already installed) -------------------------------
if ! command -v caddy >/dev/null 2>&1; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
    | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update
  apt-get install -y caddy
fi

# --- Centrifugo: config + compose + secret --------------------------------
install -d -m 0755 /opt/nexus-realtime

# Client config only. The HMAC secret is NOT set here: Centrifugo does not expand
# ${VAR} in config files, so it is injected through the recognised environment
# variable CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY (see the Compose file below).
cat > /opt/nexus-realtime/config.json <<'JSON'
{
  "client": {
    "allowed_origins": [
      "https://nexus-chat-world.com",
      "https://www.nexus-chat-world.com",
      "https://localhost",
      "capacitor://localhost",
      "http://localhost:5173"
    ]
  },

  "health": {
    "enabled": true
  },

  "channel": {
    "namespaces": [
      {
        "name": "nexus-call-inbox",
        "presence": true,
        "join_leave": true,
        "history_size": 50,
        "history_ttl": "300s",
        "force_recovery": true,
        "allow_subscribe_for_client": true,
        "allow_publish_for_subscriber": true,
        "allow_presence_for_subscriber": true,
        "allow_history_for_subscriber": true
      },
      {
        "name": "nexus-call",
        "presence": true,
        "join_leave": true,
        "history_size": 50,
        "history_ttl": "300s",
        "force_recovery": true,
        "allow_subscribe_for_client": true,
        "allow_publish_for_subscriber": true,
        "allow_presence_for_subscriber": true,
        "allow_history_for_subscriber": true
      },
      {
        "name": "nexus-presence",
        "presence": true,
        "join_leave": true,
        "history_size": 50,
        "history_ttl": "300s",
        "force_recovery": true,
        "allow_subscribe_for_client": true,
        "allow_publish_for_subscriber": true,
        "allow_presence_for_subscriber": true,
        "allow_history_for_subscriber": true
      }
    ]
  }
}
JSON

# Bind 8000 to loopback only: Caddy (same host) is the only client.
cat > /opt/nexus-realtime/docker-compose.yml <<'YML'
services:
  centrifugo:
    image: centrifugo/centrifugo:v6
    command: centrifugo -c /centrifugo/config.json
    ports:
      - "127.0.0.1:8000:8000"
    environment:
      CENTRIFUGO_CLIENT_TOKEN_HMAC_SECRET_KEY: ${CENTRIFUGO_TOKEN_HMAC_SECRET:?CENTRIFUGO_TOKEN_HMAC_SECRET is required}
    volumes:
      - ./config.json:/centrifugo/config.json:ro
    restart: unless-stopped
YML

umask 077
printf 'CENTRIFUGO_TOKEN_HMAC_SECRET=%s\n' "$CENTRIFUGO_TOKEN_HMAC_SECRET" > /opt/nexus-realtime/.env

( cd /opt/nexus-realtime && docker compose up -d --force-recreate )

# --- Open 80/443 locally (needed on Oracle Ubuntu images; harmless elsewhere) ---
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null \
    || iptables -I INPUT -p tcp --dport "$port" -j ACCEPT
done
if command -v netfilter-persistent >/dev/null 2>&1; then netfilter-persistent save; fi

# --- Caddy reverse proxy (auto Let's Encrypt TLS) -------------------------
# Only the client WebSocket path is published; Centrifugo's API, health and
# debug endpoints stay loopback-only, as the Centrifugo docs recommend.
cat > /etc/caddy/Caddyfile <<CADDY
${DOMAIN} {
	handle /connection/websocket* {
		reverse_proxy 127.0.0.1:8000
	}
	handle {
		respond 404
	}
}
CADDY
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "OK. Public endpoint: wss://${DOMAIN}/connection/websocket"
echo "    Local health:   curl -fsS http://127.0.0.1:8000/health"
