#!/usr/bin/env bash
# Install wstunnel on the VPN server and run it as a loopback service.
#
# WireGuard stays exactly as it is (UDP 51820, loopback only); wstunnel carries
# that UDP inside a WebSocket/TLS session on TCP 443 so the tunnel survives
# networks that drop UDP or fingerprint WireGuard (e.g. Iranian ISPs).
#
# Usage:
#   sudo bash deploy/setup-wstunnel.sh <path-prefix> [wg-port]
#
# <path-prefix> is the "Secret upgrade path" shown in the panel under
# Server -> Transport. Use the exact same value on both sides.
set -euo pipefail

PREFIX="${1:-}"
WG_PORT="${2:-51820}"
WS_PORT="${WSTUNNEL_INTERNAL_PORT:-8080}"
BIN="/usr/local/bin/wstunnel"

log() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m!!\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run this script as root"
[[ -n "$PREFIX" ]] || die "usage: bash deploy/setup-wstunnel.sh <path-prefix from Server -> Transport> [wg-port]"
[[ "$PREFIX" =~ ^[A-Za-z0-9_-]{8,64}$ ]] || die "path prefix must be 8-64 characters of A-Z a-z 0-9 _ -"
command -v curl >/dev/null || die "curl is required"

case "$(uname -m)" in
  x86_64 | amd64) ARCH="amd64" ;;
  aarch64 | arm64) ARCH="arm64" ;;
  armv7l) ARCH="armv7" ;;
  *) die "unsupported architecture: $(uname -m)" ;;
esac

if [[ ! -x "$BIN" ]]; then
  log "downloading the latest wstunnel release for linux/$ARCH"
  API="https://api.github.com/repos/erebe/wstunnel/releases/latest"
  URL=$(curl -fsSL "$API" \
    | grep -o '"browser_download_url":[[:space:]]*"[^"]*linux_'"$ARCH"'\.tar\.gz"' \
    | head -n1 | cut -d'"' -f4)
  [[ -n "$URL" ]] || die "could not find a wstunnel release for linux/$ARCH"
  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "$URL" -o "$TMP/wstunnel.tar.gz"
  tar -xzf "$TMP/wstunnel.tar.gz" -C "$TMP"
  install -m 755 "$(find "$TMP" -type f -name wstunnel | head -n1)" "$BIN"
fi
log "wstunnel version: $("$BIN" --version 2>/dev/null || echo installed)"

if ! id wstunnel >/dev/null 2>&1; then
  log "creating the wstunnel system user"
  useradd --system --no-create-home --shell /usr/sbin/nologin wstunnel
fi

log "writing /etc/tunnelworks-wstunnel.env"
cat > /etc/tunnelworks-wstunnel.env <<EOF
# TunnelWorks WSS transport. Keep this file private (it holds the path secret).
WSTUNNEL_PATH_PREFIX=$PREFIX
WSTUNNEL_WG_PORT=$WG_PORT
WSTUNNEL_WS_PORT=$WS_PORT
EOF
chmod 600 /etc/tunnelworks-wstunnel.env

log "installing wstunnel-server.service"
cat > /etc/systemd/system/wstunnel-server.service <<'EOF'
[Unit]
Description=wstunnel server for TunnelWorks (WebSocket/TLS transport)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=wstunnel
Group=wstunnel
EnvironmentFile=/etc/tunnelworks-wstunnel.env
ExecStart=/bin/sh -c 'exec /usr/local/bin/wstunnel server ws://127.0.0.1:${WSTUNNEL_WS_PORT} --restrict-to 127.0.0.1:${WSTUNNEL_WG_PORT} --restrict-http-upgrade-path-prefix "${WSTUNNEL_PATH_PREFIX}"'
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now wstunnel-server.service
systemctl --no-pager --lines=5 status wstunnel-server.service || true

cat <<EOF

wstunnel is listening on ws://127.0.0.1:${WS_PORT} and only forwards to
127.0.0.1:${WG_PORT}. Now terminate TLS on TCP 443 and proxy /${PREFIX}/ to it.

1) Point a DNS name at this server and get a certificate (example with nginx):

     sudo apt install -y nginx certbot python3-certbot-nginx
     sudo certbot --nginx -d vpn.example.com

   Then add the location block from deploy/nginx-wstunnel.conf.example
   (replace <domain> and <prefix> with your values), and reload nginx.

2) In the panel: Server -> Transport -> WSS, host vpn.example.com, port 443,
   the same secret path, then Push config.

3) Close the raw UDP port so only the TLS path is usable:

     sudo ufw deny ${WG_PORT}/udp
     sudo ufw allow 443/tcp

4) Hand each peer its "Handout" (Peers -> Handout). It contains the wstunnel
   client command and a config whose endpoint is 127.0.0.1.

Test from a client:
  wstunnel client -L 'udp://127.0.0.1:${WG_PORT}:127.0.0.1:${WG_PORT}?timeout_sec=0' \\
    --http-upgrade-path-prefix '$PREFIX' wss://vpn.example.com
EOF
