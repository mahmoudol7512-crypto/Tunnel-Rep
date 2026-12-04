#!/usr/bin/env bash
# End-to-end smoke test: starts a throwaway dry-mode panel, signs in, creates a
# peer, checks config/QR/apply, switches transports, and deletes the peer.
# Nothing outside the temp data directory is touched and no kernel state changes.
#
# Usage: bash deploy/smoke-test.sh        (or: npm run smoke)
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

pass=0
fail=0

ok() { pass=$((pass + 1)); printf '  \033[32mok\033[0m   %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf '  \033[31mFAIL\033[0m %s\n' "$1"; }

[ -f dist/server.js ] || npm run build >/dev/null 2>&1 || { echo "build failed"; exit 1; }
command -v curl >/dev/null || { echo "curl is required"; exit 1; }

TMP="$(mktemp -d)"
# Node runs as a native binary, so hand it a native path (Git Bash: pwd -W).
DATA="$(cd "$TMP" && pwd -W 2>/dev/null || pwd)"
JAR="$TMP/cookies.txt"
BODY="$TMP/body"
HEADERS="$TMP/headers"
LOG="$TMP/server.log"
PASSWORD="smoke-$(date +%s)-$$"
PORT="${SMOKE_PORT:-$(node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')}"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

echo "TunnelWorks smoke test — dry mode, port $PORT"
TW_MODE=dry TW_HOST=127.0.0.1 TW_PORT="$PORT" TW_DATA_DIR="$DATA" TW_ADMIN_PASSWORD="$PASSWORD" \
  node dist/server.js >"$LOG" 2>&1 &
SERVER_PID=$!

ready=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.25
done
if [ "$ready" != "1" ]; then
  echo "server did not become ready; log:"
  cat "$LOG"
  exit 1
fi

BASE="http://127.0.0.1:$PORT"
http() { curl -s -o "$BODY" -w '%{http_code}' "$@"; }
json_get() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=process.argv[1].split(".").reduce((o,k)=>o==null?undefined:o[k],JSON.parse(s));process.stdout.write(String(v??""))})' "$1" <"$BODY"
}
expect() { # name, expected, actual
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected $2, got $3)"; fi
}
contains() { # name, pattern, file
  if grep -q "$2" "$3"; then ok "$1"; else bad "$1"; fi
}

expect "healthz answers 200" 200 "$(http "$BASE/healthz")"
expect "API rejects anonymous access" 401 "$(http "$BASE/api/peers")"

expect "login succeeds" 200 "$(http -c "$JAR" -H 'content-type: application/json' -d "{\"password\":\"$PASSWORD\"}" "$BASE/api/login")"
CSRF="$(awk '$6=="tw_csrf"{print $7}' "$JAR")"
[ -n "$CSRF" ] && ok "CSRF cookie issued" || bad "CSRF cookie issued"

WITH_AUTH=(-b "$JAR" -H "x-csrf-token: $CSRF" -H 'content-type: application/json')

expect "mutation without CSRF is rejected" 403 "$(http -b "$JAR" -H 'content-type: application/json' -d '{"name":"nope"}' "$BASE/api/peers")"

expect "peer is created" 200 "$(http "${WITH_AUTH[@]}" -d '{"name":"Smoke laptop"}' "$BASE/api/peers")"
PEER_ID="$(json_get peer.id)"
ADDRESS="$(json_get peer.addressV4)"
expect "first peer gets 10.8.0.2" 10.8.0.2 "$ADDRESS"
[ -n "$PEER_ID" ] && ok "peer id returned" || bad "peer id returned"

expect "peer config downloads" 200 "$(http -b "$JAR" "$BASE/api/peers/$PEER_ID/config")"
contains "config has an [Interface] section" '\[Interface\]' "$BODY"
contains "config routes all traffic" 'AllowedIPs = 0.0.0.0/0, ::/0' "$BODY"

curl -s -D "$HEADERS" -o /dev/null -b "$JAR" "$BASE/api/peers/$PEER_ID/qr"
if grep -qi 'content-type: image/svg+xml' "$HEADERS"; then ok "QR code is an SVG"; else bad "QR code is an SVG"; fi

http -b "$JAR" "$BASE/api/server" >/dev/null
if grep -q '"privateKey"' "$BODY"; then bad "server API hides the private key"; else ok "server API hides the private key"; fi

expect "dry apply succeeds" 200 "$(http "${WITH_AUTH[@]}" -d '{}' "$BASE/api/server/apply")"
expect "apply reports dry mode" dry "$(json_get mode)"

if [ -f "$DATA/wg0.conf" ]; then ok "server config was rendered"; else bad "server config was rendered"; fi
CLIENT_FILES=$(ls "$DATA/clients"/*.conf 2>/dev/null | wc -l | tr -d ' ')
expect "one client config was rendered" 1 "$CLIENT_FILES"

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) ok "config permissions (skipped on Windows)" ;;
  *)
    MODE=$(stat -c %a "$DATA/wg0.conf" 2>/dev/null)
    expect "server config is mode 600" 600 "$MODE"
    ;;
esac

expect "transport switches to WSS" 200 "$(http "${WITH_AUTH[@]}" -X PATCH -d '{"kind":"wss","ws":{"host":"vpn.example.com","port":443,"tls":true,"pathSecret":"smoke-secret-123","localPort":51820}}' "$BASE/api/transport")"
http -b "$JAR" "$BASE/api/peers/$PEER_ID/config" >/dev/null
contains "WSS config points at loopback" 'Endpoint = 127.0.0.1:51820' "$BODY"
http -b "$JAR" "$BASE/api/peers/$PEER_ID/handout" >/dev/null
contains "handout includes the wstunnel client" 'wstunnel client' "$BODY"
contains "handout carries the secret path" 'smoke-secret-123' "$BODY"

expect "transport returns to direct" 200 "$(http "${WITH_AUTH[@]}" -X PATCH -d '{"kind":"direct"}' "$BASE/api/transport")"

expect "peer is deleted" 200 "$(http "${WITH_AUTH[@]}" -X DELETE -d '{}' "$BASE/api/peers/$PEER_ID")"
http -b "$JAR" "$BASE/api/audit" >/dev/null
contains "audit log recorded the create" 'peer.create' "$BODY"
contains "audit log recorded the delete" 'peer.delete' "$BODY"

echo
if [ "$fail" -ne 0 ]; then
  echo "smoke test failed: $fail failure(s), $pass passed"
  echo "server log:"
  tail -20 "$LOG"
  exit 1
fi
echo "smoke test passed: $pass checks"
