#!/usr/bin/env bash
# TunnelWorks installer for Ubuntu 22.04/24.04 and Debian 12.
# Run as root after copying the project to /opt/tunnelworks (or set APP_DIR).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/tunnelworks}"
ENV_FILE="/etc/tunnelworks.env"
SERVICE="tunnelworks"

log() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m!!\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run this script as root"
[[ -f "$APP_DIR/package.json" ]] || die "copy the project into $APP_DIR first, then rerun"

log "installing WireGuard, iptables and tools"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  wireguard wireguard-tools iptables iproute2 curl ca-certificates rsync

if ! command -v node >/dev/null 2>&1 || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]]; then
  log "installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi

log "enabling IPv4/IPv6 forwarding"
cat > /etc/sysctl.d/99-tunnelworks.conf <<'EOF'
net.ipv4.ip_forward = 1
net.ipv6.conf.all.forwarding = 1
EOF
sysctl --system >/dev/null

log "building the panel in $APP_DIR"
cd "$APP_DIR"
npm ci
npm run build

if [[ ! -f "$ENV_FILE" ]]; then
  log "writing $ENV_FILE"
  cat > "$ENV_FILE" <<EOF
# TunnelWorks runtime configuration
TW_MODE=live
TW_HOST=127.0.0.1
TW_PORT=8787
TW_WG_INTERFACE=wg0
TW_WG_CONFIG=/etc/wireguard/wg0.conf
TW_DATA_DIR=$APP_DIR/data
TW_SESSION_HOURS=12
TW_COOKIE_SECURE=0
# TW_METRICS_TOKEN=change-me
EOF
  chmod 600 "$ENV_FILE"
fi

if [[ ! -f "$APP_DIR/data/tunnelworks.db" ]]; then
  log "creating database, server keys and admin password"
  # Keep the one-time password out of /tmp, where other local users could read it.
  init_output="$(node --env-file="$ENV_FILE" dist/cli.js init)"
  printf '%s\n' "$init_output"
  echo
  echo "Save that password now — it is printed only once. Reset anytime with:"
  echo "  node dist/cli.js password '<new-password>'"
fi

log "installing systemd service"
install -m 644 "$APP_DIR/deploy/tunnelworks.service" "/etc/systemd/system/$SERVICE.service"
systemctl daemon-reload
systemctl enable --now "$SERVICE"

log "panel status"
systemctl --no-pager --lines=6 status "$SERVICE" || true

cat <<EOF

TunnelWorks is running on http://127.0.0.1:8787 (bound to loopback).

Next steps
  1. Reach the panel safely, pick one:
       ssh -L 8787:127.0.0.1:8787 root@<server>      # then open http://localhost:8787
       or install nginx/Caddy with TLS (see deploy/nginx.conf.example)
  2. Open Firewall:
       ufw allow 51820/udp
       ufw allow 53/udp   # only if you run DNS for clients on this host
  3. In the panel: Server -> set the public endpoint, then push the config.
  4. Add a peer and scan its QR code with the WireGuard app.

Firewall/NAT note: the generated PostUp rules masquerade to the interface named in
"WAN interface" (default eth0). On Hetzner/AWS use ens3/enp0s3/ens5 as appropriate.
EOF
