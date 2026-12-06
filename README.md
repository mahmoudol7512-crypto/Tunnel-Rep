# TunnelWorks

[![CI](https://github.com/mahmoudol7512-crypto/Tunnel-Rep/actions/workflows/ci.yml/badge.svg)](https://github.com/mahmoudol7512-crypto/Tunnel-Rep/actions/workflows/ci.yml)

A self-hosted WireGuard® VPN tunnel with a complete web control panel: peer
management, per-device configs and QR codes, key rotation, traffic accounting,
server settings, audit log, backups and Prometheus metrics — in one Node process
with SQLite and no runtime dependencies beyond `qrcode`.

```
                        ┌──────────────────────────────┐
  laptop / phone ──udp──▶│  WireGuard (kernel, wg0)     │──▶ internet
   (peer config)         │  MASQUERADE → WAN interface  │
                        └──────────────┬───────────────┘
                                       │ wg syncconf / wg show
                        ┌──────────────▼───────────────┐
  browser ──https──▶ nginx ──▶ │  TunnelWorks panel (Node)    │
                        │  SQLite: peers, sessions,    │
                        │  audit, settings             │
                        └──────────────────────────────┘
```

The panel is the only thing that renders `wg0.conf`; WireGuard itself is stock
kernel WireGuard, so clients are ordinary official WireGuard apps and there is no
custom protocol to trust.

## What you get

| Area | Details |
| --- | --- |
| Peers | create / edit / disable / delete, notes, optional expiry date, per-peer DNS, MTU, AllowedIPs and keepalive |
| Keys | WireGuard-compatible X25519 keys generated with `node:crypto` (no `wg` needed), optional preshared keys, per-peer and server key rotation |
| Addresses | automatic IPv4 + IPv6 allocation from the interface pool, reused after deletion |
| Configs | server `wg0.conf` with NAT hooks, runtime config for `wg syncconf`, per-peer `.conf` download, live QR code |
| Server | endpoint, UDP port, IPv4/IPv6 CIDRs, DNS, MTU, WAN interface, client AllowedIPs, keepalive |
| Operations | push config (`wg-quick up` / `wg syncconf`), bring interface down, live handshake and transfer stats |
| Transports | UDP direct, AmneziaWG (obfuscated UDP) and WireGuard-over-WSS on TCP 443 for networks that block UDP — chosen in the panel, rendered into server and client configs |
| Access | single admin, scrypt password hash, signed sessions, CSRF protection, login throttling, strict security headers |
| Ops extras | audit log, JSON backup/restore, Prometheus `/metrics`, `/healthz`, admin CLI, live-mode preflight (`doctor`) and an end-to-end smoke test |
| Modes | `live` drives the kernel, `dry` renders configs into `./data` so the panel can be evaluated safely |

## Requirements

- A Linux host you control (root) with a public IPv4 address — any €4 VPS works.
- Node.js **22.5+** (24 recommended) for the built-in SQLite module.
- `wireguard-tools` (`wg`, `wg-quick`) and `iptables` for live mode.
- UDP port `51820` reachable from the internet.

This project cannot run in a static/edge-only hosting environment: a VPN endpoint
needs a real kernel network stack and root networking. Run it on a VPS, a home
server or a container with `NET_ADMIN`.

## Install and run (from source)

Requires Node.js 22.5+ (24 recommended) and npm.

```bash
git clone https://github.com/mahmoudol7512-crypto/Tunnel-Rep.git
cd Tunnel-Rep
npm ci                  # reproducible install from package-lock.json
cp .env.example .env    # adjust TW_MODE / TW_PORT / TW_HOST if needed
npm run build           # tsc → dist/
npm run init            # create the database, server keys and admin password
npm start               # loads .env and serves the panel
# open http://127.0.0.1:8787
```

`npm run init` prints the generated admin password once. To choose it yourself,
pass `--password '<long-password>'` (or set `TW_ADMIN_PASSWORD`). The default
`TW_MODE=dry` only renders configs into `./data` and never touches the kernel;
switch to `TW_MODE=live` for a real tunnel, and run `npm run doctor` first.

Dry mode creates `./data/tunnelworks.db`, `./data/wg0.conf` and
`./data/clients/*.conf` — real, usable config files — but never touches the
kernel, so it is safe on your laptop. Add a peer, then download or scan its
config to see exactly what a client receives.

## Production install (Ubuntu 22.04/24.04, Debian 12)

```bash
# 1. copy the project to the server
rsync -a --exclude node_modules --exclude data ./ root@vpn.example.com:/opt/tunnelworks/

# 2. provision WireGuard, Node, forwarding, systemd and the admin password
ssh root@vpn.example.com 'APP_DIR=/opt/tunnelworks bash /opt/tunnelworks/deploy/setup-ubuntu.sh'
```

The script installs `wireguard-tools`, enables IPv4/IPv6 forwarding, builds the
panel, writes `/etc/tunnelworks.env`, initializes the database (printing the admin
password once), installs the systemd unit and starts it on `127.0.0.1:8787`.

Then:

```bash
ufw allow 51820/udp                                   # the tunnel
ssh -L 8787:127.0.0.1:8787 root@vpn.example.com       # panel over SSH
# or expose it with TLS: deploy/nginx.conf.example
```

Open the panel, go to **Server**, set the public endpoint (the installer detects
your public IP, but a DNS name is nicer), press **Push config**, then create a peer
and scan its QR code with the WireGuard app.

Manual equivalent, if you prefer to do it yourself:

```bash
install -d /etc/wireguard && chmod 700 /etc/wireguard
echo 'net.ipv4.ip_forward = 1'        >  /etc/sysctl.d/99-tunnelworks.conf
echo 'net.ipv6.conf.all.forwarding=1' >> /etc/sysctl.d/99-tunnelworks.conf
sysctl --system
npm install && npm run build
TW_MODE=live node dist/cli.js init --password '<long-password>'
TW_MODE=live npm run apply
```

## Networks that block UDP (Iran and similar)

Stock WireGuard needs UDP. Many Iranian ISPs drop UDP, throttle it after a few
seconds, or fingerprint the WireGuard handshake, so a server that looks healthy
still shows `never` for the last handshake. TunnelWorks keeps stock WireGuard
and the official clients, but can carry the same tunnel over three transports,
chosen in **Server → Transport**:

| Transport | On the wire | Use when | Client |
| --- | --- | --- | --- |
| `direct` | UDP 51820 | clean links, VPS-to-VPS | official WireGuard app |
| `amneziawg` | UDP 51820 with randomized headers and padding | UDP works but plain WireGuard is detected | an AmneziaWG client |
| `wss` | TCP 443, WebSocket inside TLS (wstunnel) | UDP is blocked or dropped entirely | wstunnel + official WireGuard app |

Run `npm run doctor` on the server before switching it to live: it verifies the
tools for the selected transport, forwarding, the NAT interface and the UDP port.

WSS follows the same idea as Iran ⇄ abroad tunnel engines such as BackPack: one
outbound TLS connection on port 443, no special protocol on the wire, and it is
the only mode that survives a UDP blackhole. AmneziaWG is lighter and faster but
cannot cross an ISP that drops all UDP.

### WSS over TCP 443

1. Point `vpn.example.com` at the server and get a certificate (`certbot --nginx -d vpn.example.com`).
2. In the panel, choose **Transport → WSS** and save. The generated *secret upgrade path* is shown next to it.
3. On the server: `sudo bash deploy/setup-wstunnel.sh '<secret path>'`
   (installs wstunnel, runs it on `127.0.0.1:8080` restricted to `127.0.0.1:51820`).
4. Add the `location` block from `deploy/nginx-wstunnel.conf.example` and reload nginx.
5. Press **Push config**, then allow `443/tcp` and deny `51820/udp`, so only the TLS path is usable.
6. Hand out **Peers → Handout**: it contains the wstunnel client command and a config whose
   endpoint is `127.0.0.1:51820`.

On the device, keep wstunnel running while the VPN is up:

```bash
wstunnel client -L 'udp://127.0.0.1:51820:127.0.0.1:51820?timeout_sec=0' \
  --http-upgrade-path-prefix '<secret path>' wss://vpn.example.com
```

The panel writes the same command into the handout, so a non-technical user only
has to paste one line and import one file. The secret path also gates the nginx
`location`, which returns 404 everywhere else on that host.

Notes and trade-offs:

- WSS is TCP inside TCP: on a lossy mobile link it can feel slower than raw UDP.
  Throughput is lower than `direct`; latency is higher.
- If pages hang or large transfers stall, set the peer MTU to `1280`–`1380`.
- A Cloudflare-proxied domain works for `wss` (WebSocket over 443) and hides the
  origin IP, at the cost of extra latency. A direct nginx with a real certificate
  is faster; self-signed certificates are a fingerprint, so avoid them.
- Change the public port (e.g. `8443`) in the panel if 443 is throttled; the
  handout and nginx example follow the panel value.

### AmneziaWG

```bash
sudo bash deploy/setup-amneziawg.sh     # kernel module + awg tools (Ubuntu/Debian)
awg --version
```

Then pick **Transport → AmneziaWG**, press *Regenerate obfuscation set* (unique
`Jc/Jmin/Jmax/S1-S4/H1-H4`; the panel rejects `S1 + 56 = S2` and duplicate
headers), and push the config. TunnelWorks switches from `wg`/`wg-quick` to
`awg`/`awg-quick` automatically. Every device needs an AmneziaWG client — the
stock WireGuard app ignores these keys and the handshake fails.

AmneziaWG hides the protocol fingerprint but is still UDP. If the ISP blocks
UDP outright, AmneziaWG will time out too: use WSS.

**Choosing:** UDP passes and handshakes are visible → `direct`. UDP passes but
handshakes never arrive → `amneziawg`. UDP is a blackhole → `wss`. There is no
automatic fallback: the transport is a deliberate choice, because each one needs
different server and client software.

### Docker

```bash
docker compose -f deploy/docker-compose.yml up -d --build
docker compose -f deploy/docker-compose.yml logs -f | grep -i password
```

The container needs `NET_ADMIN`; the panel is published on `127.0.0.1:8787` and
UDP `51820` on all interfaces. Data and `/etc/wireguard` live in named volumes.

## Using the panel

- **Overview** — interface state, online peers, total traffic, server identity, recent handshakes.
- **Peers** — table with status (online / idle / disabled / expired), search, config, enable/disable, rotate, delete.
- **Server** — interface settings, generated config preview, key rotation, push config.
- **Activity** — every action with timestamp and source address.
- **Settings** — password change, backup download/restore, metrics endpoint.

“Push config” is the moment changes become live: peer edits are written to the
database immediately, but clients only gain or lose access when the interface is
synced (`wg syncconf`, no downtime for connected peers).

## Admin CLI

```bash
node dist/cli.js init [--password <pw>]   # database, server keys, admin password
node dist/cli.js apply                    # render + load into WireGuard
node dist/cli.js down                     # wg-quick down
node dist/cli.js status                   # interface and peer stats
node dist/cli.js show                     # print the generated wg0.conf
node dist/cli.js peers                    # quick peer list
node dist/cli.js export                   # JSON backup on stdout
node dist/cli.js password <new-pw>        # reset the admin password
node dist/cli.js doctor [--json]          # preflight the live-mode prerequisites
bash deploy/smoke-test.sh                 # end-to-end panel test (dry mode, temp data)
```

## Preflight (`npm run doctor`)

Run this on the VPN host before switching it to `TW_MODE=live`. It reads the
transport from the database and checks what live mode actually needs:

- Linux host with root / `NET_ADMIN`
- `wg`/`wg-quick` (or `awg`/`awg-quick` for AmneziaWG) installed and the kernel
  module available
- IPv4 (and IPv6) forwarding, the WAN interface used for MASQUERADE, and a
  readable iptables NAT table
- the UDP listen port is free or already owned by WireGuard
- `/etc/wireguard` writable, admin password set, public endpoint and DNS valid
- WSS extras: wstunnel installed, TCP 443 listening, raw UDP closed externally
- ufw rules when ufw is active

```bash
npm run doctor                 # human-readable; exits 1 on blocking problems
node dist/cli.js doctor --json # same result as JSON
npm run smoke                  # end-to-end test against a throwaway dry-mode panel
```

The smoke test starts its own instance on a random loopback port with a temp data
directory, signs in, creates a peer, checks config/QR/apply, switches to WSS and
back, then deletes the peer. It never touches `/etc/wireguard` or the real data.

## Configuration

Environment variables (or `.env`, loaded by `npm start`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `TW_MODE` | `dry` | `live` manages the kernel interface, `dry` only renders files |
| `TW_HOST` / `TW_PORT` | `127.0.0.1` / `8787` | panel bind address |
| `TW_WG_INTERFACE` | `wg0` | WireGuard interface name |
| `TW_WG_CONFIG` | `/etc/wireguard/wg0.conf` | where the live server config is written |
| `TW_DATA_DIR` | `./data` | SQLite database, generated configs, client files |
| `TW_SESSION_HOURS` | `12` | admin session lifetime |
| `TW_COOKIE_SECURE` | `0` | set to `1` when the panel is behind HTTPS |
| `TW_METRICS_TOKEN` | unset | when set, `/metrics` requires `Authorization: Bearer <token>` |
| `TW_ADMIN_PASSWORD` | unset | password used by `init` / first boot |
| `TW_MAX_BODY` | `1000000` | request body limit in bytes |
| `TW_TRUST_PROXY` | `127.0.0.1, ::1` | proxy IPs/CIDRs whose `X-Forwarded-For` header is trusted (needed for the real client IP behind nginx) |

Defaults chosen for safety: the panel binds to loopback, cookies are `HttpOnly`
and `SameSite=Strict`, and every mutation needs a CSRF token.

## HTTP API

All `/api` routes need the session cookie except login/session/setup; mutations
also need `X-CSRF-Token` matching the `tw_csrf` cookie.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/login` | `{password}` → sets `tw_sid` + `tw_csrf` |
| `POST` | `/api/logout` | destroy session |
| `GET` | `/api/session` | auth state |
| `GET` | `/api/overview` | interface, counts, traffic |
| `GET`/`POST` | `/api/peers` | list / create a peer |
| `GET`/`PATCH`/`DELETE` | `/api/peers/:id` | read / update / delete (also `rotateKeys`) |
| `GET` | `/api/peers/:id/config` | `.conf` download |
| `GET` | `/api/peers/:id/qr` | SVG QR code |
| `GET`/`PATCH` | `/api/server` | interface settings |
| `GET`/`PATCH` | `/api/transport` | read / change the tunnel transport (direct, amneziawg, wss) |
| `POST` | `/api/transport/amnezia` | generate a fresh AmneziaWG obfuscation set |
| `GET` | `/api/peers/:id/handout` | client instructions + config for the active transport |
| `POST` | `/api/server/rotate-keys` | new server key pair |
| `POST` | `/api/server/apply` | render + load into WireGuard |
| `POST` | `/api/server/down` | bring the interface down |
| `GET` | `/api/config/preview` | generated `wg0.conf` |
| `POST` | `/api/password` | `{current, next}` |
| `GET` | `/api/audit?limit=` | activity log |
| `GET` | `/api/backup` | JSON export |
| `POST` | `/api/restore` | merge a JSON export |
| `GET` | `/metrics` | Prometheus metrics |
| `GET` | `/healthz` | liveness |

```bash
curl -s -c jar -H 'content-type: application/json' \
  -d '{"password":"…"}' http://127.0.0.1:8787/api/login
CSRF=$(awk '/tw_csrf/{print $7}' jar)
curl -s -b jar -H "x-csrf-token: $CSRF" -H 'content-type: application/json' \
  -d '{"name":"CI runner"}' http://127.0.0.1:8787/api/peers
```

## How the generated config looks

Server (`/etc/wireguard/wg0.conf`):

```ini
[Interface]
PrivateKey = …
Address = 10.8.0.1/24, fd00:8::1/64
ListenPort = 51820
MTU = 1420
PostUp = iptables -A FORWARD -i %i -j ACCEPT; … -t nat -A POSTROUTING -o eth0 -j MASQUERADE; …
PostDown = …

# peer: Laptop (…)
[Peer]
PublicKey = …
PresharedKey = …
AllowedIPs = 10.8.0.2/32, fd00:8::2/128
```

Client (what the QR code contains):

```ini
[Interface]
PrivateKey = …
Address = 10.8.0.2/32, fd00:8::2/128
DNS = 1.1.1.1, 2606:4700:4700::1111
MTU = 1420

[Peer]
PublicKey = …
PresharedKey = …
Endpoint = vpn.example.com:51820
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
```

## Troubleshooting

**Peer shows “idle” / handshake never happens.** UDP `51820` is blocked (cloud
firewall *and* ufw), or the endpoint in the client config is wrong. Check
`wg show` on the server and `ufw status`.

**Connected but no internet.** IPv4 forwarding off (`sysctl net.ipv4.ip_forward`
must be `1`) or the NAT rule targets the wrong interface — set “WAN interface”
under Server to the interface from `ip route show default` (often `ens3`, `ens5`,
`enp0s3`, not `eth0`) and push the config again.

**Some sites load, big transfers stall.** Classic MTU problem. Lower MTU to
`1380` for the peer (or server-wide) and reconnect.

**Not sure what is missing?** Run `npm run doctor`; it names the failing check
(tool, module, forwarding, NAT interface, UDP port, firewall) and prints the fix.

**Panel says “wg binary not found”.** Install `wireguard-tools`; the panel uses
`wg`/`wg-quick` to apply configs. In `dry` mode this message is expected. With
the AmneziaWG transport the tools are `awg`/`awg-quick` instead.

**Handshake never completes on an ISP that blocks UDP.** Switch the transport to
`wss`, run `deploy/setup-wstunnel.sh`, proxy it on TCP 443 and hand out the peer
handout. `wg show` will look idle until a client's wstunnel session is up.

**IPv6 leaks or fails.** Either enable IPv6 forwarding and NAT (the generated
`PostUp` includes `ip6tables`) or set client AllowedIPs to IPv4 only
(`0.0.0.0/0`) so clients do not try IPv6 over the tunnel.

**Forgot the password.** `node dist/cli.js password '<new>'` on the server.

**Locked out after failed logins.** The throttle is in-memory: restart the
service or wait five minutes.

## Security notes

- Run the panel behind TLS and, ideally, restrict it to your own address.
- The admin password is stored as a scrypt hash; sessions store only a SHA-256 of
  the token, so a database leak does not hand over live cookies.
- The database contains peer **private** keys — treat `data/` and backups as
  secrets (`chmod 600`, encrypt off-site copies).
- Rotating server keys invalidates every client config; rotate peer keys when a
  device is lost, and delete the peer.
- `dry` mode is for evaluation only; it deliberately accepts no traffic.

## Continuous integration

Every push runs `.github/workflows/ci.yml` on GitHub Actions: it installs with
`npm ci`, compiles with `npm run build`, runs the test suite with `npm test`,
and executes the end-to-end `npm run smoke` check on Node.js 22. Reproduce the
same four commands locally before pushing.

## Development

```bash
npm run build     # tsc → dist/
npm test          # node:test, 35 tests (keys, ip, config, db, transport, doctor, HTTP flow)
npm run doctor    # live-mode preflight (wg/awg, forwarding, NAT, UDP port)
npm run smoke     # end-to-end panel flow against a temporary dry-mode server
TW_MODE=dry npm start
```

Layout:

```
src/config.ts     environment → AppConfig
src/keys.ts       X25519 keys compatible with `wg genkey`
src/ip.ts         pool helpers for IPv4/IPv6 allocation
src/db.ts         SQLite schema, peers, sessions, audit, backup
src/wireguard.ts  config rendering, apply/status, dump parsing
src/transport.ts  direct / AmneziaWG / WSS transport, params, handouts
src/doctor.ts     live-mode preflight checks with injectable probe
src/auth.ts       scrypt hashing, sessions, CSRF, throttling
src/http.ts       tiny router, static files, helpers
src/api.ts        REST endpoints
src/server.ts     wiring, auth guard, security headers
src/cli.ts        admin commands
public/           dashboard (vanilla JS, no build step)
deploy/           systemd, installer, Docker, nginx example
```

## Limitations

- One WireGuard interface and one admin account per installation (multi-admin and
  per-user portals are out of scope).
- No built-in DNS server: point clients at public resolvers or your own.
- Traffic counters come from `wg show`, so they reset when the interface restarts.
- IPv6 client support assumes a routed `/64` on the server; advanced prefix
  delegation is not automated.

WireGuard® is a registered trademark of Jason A. Donenfeld. This project is an
independent panel and is not affiliated with the WireGuard project. Use a VPN in
accordance with the laws and provider terms that apply to you.
