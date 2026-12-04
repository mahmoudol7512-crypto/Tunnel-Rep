#!/usr/bin/env bash
# Install AmneziaWG (obfuscated WireGuard) on Ubuntu/Debian.
#
# AmneziaWG is still UDP: it removes the WireGuard protocol fingerprint so DPI
# cannot classify the handshake. It does NOT help when the ISP drops UDP
# entirely - use the WSS transport (deploy/setup-wstunnel.sh) for that.
#
# Run this only on servers where UDP is reachable. After it finishes:
#   1. panel -> Server -> Transport -> AmneziaWG, regenerate the parameters
#   2. restart TunnelWorks with TW_MODE=live and press "Push config"
#   3. clients must install an AmneziaWG client, not stock WireGuard
set -euo pipefail

log() { printf '\n\033[1;36m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31m!!\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run this script as root"
command -v apt-get >/dev/null || die "this script supports Debian/Ubuntu only"

log "installing prerequisites"
apt-get update -y
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
  software-properties-common python3-launchpadlib gnupg2 "linux-headers-$(uname -r)"

if ! apt-cache policy amneziawg 2>/dev/null | grep -q 'Candidate: [0-9]'; then
  log "adding the AmneziaWG PPA"
  add-apt-repository -y ppa:amnezia/ppa
  apt-get update -y
fi

log "installing amneziawg (kernel module + awg tools)"
DEBIAN_FRONTEND=noninteractive apt-get install -y amneziawg

if ! command -v awg >/dev/null 2>&1; then
  die "awg was not installed; check the PPA output above (kernel headers / dkms build)"
fi

log "awg version: $(awg --version)"
log "kernel module: $(lsmod | grep -c '^amneziawg' || true) loaded"

cat <<'EOF'

AmneziaWG is installed. Notes:
  - TunnelWorks uses awg / awg-quick automatically once the transport is
    switched to AmneziaWG in the panel.
  - All Jc/Jmin/Jmax/S1-S4/H1-H4 values must match between server and clients;
    the panel writes them into both the server and client configs.
  - Clients must run an AmneziaWG client. The stock WireGuard app ignores the
    obfuscation keys and the handshake will fail.
  - Keep UDP 51820 open in ufw and the cloud firewall.
  - If clients still cannot handshake because UDP is blocked (not merely
    fingerprinted), use the WSS transport instead.
EOF
