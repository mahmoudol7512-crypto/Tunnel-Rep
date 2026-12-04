#!/bin/sh
set -e

mkdir -p "${TW_DATA_DIR:-/var/lib/tunnelworks}" /etc/wireguard

if [ ! -f "${TW_DATA_DIR:-/var/lib/tunnelworks}/tunnelworks.db" ]; then
  echo "[tunnelworks] first boot — creating database and admin password"
  node dist/cli.js init
fi

exec node dist/server.js
