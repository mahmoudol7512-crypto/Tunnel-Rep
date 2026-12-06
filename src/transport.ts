import { randomBytes, randomInt } from 'node:crypto';
import type { AppConfig } from './config.js';
import type { Db, PeerRow, ServerRow } from './db.js';

/**
 * WireGuard itself always speaks UDP. On networks where that UDP is blocked or
 * fingerprinted (Iranian ISPs are the common case) the same tunnel can be
 * carried in one of two ways:
 *
 *  - `amneziawg`: AmneziaWG, an obfuscated WireGuard fork. Still UDP, but the
 *    handshake headers/sizes no longer match the WireGuard fingerprint.
 *  - `wss`: stock WireGuard inside wstunnel over WebSocket + TLS on TCP 443.
 *    Works when UDP is dropped entirely and looks like ordinary HTTPS.
 */
export type TransportKind = 'direct' | 'amneziawg' | 'wss';

const TRANSPORT_KINDS: readonly TransportKind[] = ['direct', 'amneziawg', 'wss'];

export interface AmneziaParams {
  Jc: number;
  Jmin: number;
  Jmax: number;
  S1: number;
  S2: number;
  S3: number;
  S4: number;
  H1: number;
  H2: number;
  H3: number;
  H4: number;
}

/** Single source of truth for field order, defaults and bounds. */
export const AMNEZIA_FIELDS = [
  'Jc',
  'Jmin',
  'Jmax',
  'S1',
  'S2',
  'S3',
  'S4',
  'H1',
  'H2',
  'H3',
  'H4',
] as const satisfies readonly (keyof AmneziaParams)[];

const AMNEZIA_BOUNDS: Record<keyof AmneziaParams, readonly [number, number]> = {
  Jc: [0, 128],
  Jmin: [0, 1280],
  Jmax: [0, 1280],
  S1: [0, 1132],
  S2: [0, 1188],
  S3: [0, 1216],
  S4: [0, 32],
  H1: [5, 2_147_483_647],
  H2: [5, 2_147_483_647],
  H3: [5, 2_147_483_647],
  H4: [5, 2_147_483_647],
};

export interface WssOptions {
  /** Public hostname clients dial (may be a CDN-proxied domain). */
  host: string;
  /** Public TCP port, normally 443. */
  port: number;
  tls: boolean;
  /** Secret HTTP upgrade path prefix; also the nginx location. */
  pathSecret: string;
  /** Local UDP port the client listens on for WireGuard. */
  localPort: number;
}

export interface TransportConfig {
  kind: TransportKind;
  ws: WssOptions;
  amnezia: AmneziaParams;
}

/** wstunnel server listens here behind the TLS reverse proxy. */
export const WSTUNNEL_INTERNAL_PORT = 8080;

export const DEFAULT_AMNEZIA: AmneziaParams = {
  Jc: 6,
  Jmin: 50,
  Jmax: 150,
  S1: 32,
  S2: 96,
  S3: 24,
  S4: 8,
  H1: 1_241_234_567,
  H2: 1_654_321_987,
  H3: 1_980_765_432,
  H4: 2_113_456_789,
};

export const DEFAULT_TRANSPORT: TransportConfig = {
  kind: 'direct',
  ws: { host: '', port: 443, tls: true, pathSecret: '', localPort: 51820 },
  amnezia: DEFAULT_AMNEZIA,
};

const TRANSPORT_SETTING = 'transport';
const HOST_PATTERN = /^[a-zA-Z0-9.:[\]_-]+$/;
const PATH_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function fail(message: string): never {
  throw new Error(message);
}

function integer(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    fail(`${field} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function isTransportKind(value: unknown): value is TransportKind {
  return typeof value === 'string' && (TRANSPORT_KINDS as readonly string[]).includes(value);
}

/** Random but protocol-valid AmneziaWG parameters. */
export function generateAmneziaParams(): AmneziaParams {
  const s1 = randomInt(15, 65);
  let s2 = randomInt(15, 65);
  if (s1 + 56 === s2) s2 = s2 === 64 ? 63 : s2 + 1;
  const headers = new Set<number>();
  while (headers.size < 4) headers.add(randomInt(1_000_000, 2_000_000_000));
  const [H1, H2, H3, H4] = [...headers] as [number, number, number, number];
  return {
    Jc: randomInt(4, 13),
    Jmin: randomInt(40, 61),
    Jmax: randomInt(100, 201),
    S1: s1,
    S2: s2,
    S3: randomInt(15, 65),
    S4: randomInt(4, 17),
    H1,
    H2,
    H3,
    H4,
  };
}

export function generatePathSecret(): string {
  return randomBytes(18).toString('base64url');
}

export function validateAmnezia(input: unknown): AmneziaParams {
  if (typeof input !== 'object' || input === null) fail('amnezia must be an object');
  const raw = input as Record<string, unknown>;
  const params = {} as AmneziaParams;
  for (const field of AMNEZIA_FIELDS) {
    const [min, max] = AMNEZIA_BOUNDS[field];
    params[field] = integer(raw[field] ?? DEFAULT_AMNEZIA[field], field, min, max);
  }
  if (params.Jmin >= params.Jmax && params.Jmax !== 0) fail('Jmin must be smaller than Jmax');
  if (params.S1 + 56 === params.S2) fail('S1 + 56 must not equal S2 (both handshake packets would match)');
  if (new Set([params.H1, params.H2, params.H3, params.H4]).size !== 4) {
    fail('H1, H2, H3 and H4 must all differ');
  }
  return params;
}

export function validateWss(input: unknown, current: WssOptions): WssOptions {
  if (typeof input !== 'object' || input === null) fail('ws must be an object');
  const raw = input as Record<string, unknown>;
  const host = typeof raw.host === 'string' ? raw.host.trim() : current.host;
  const pathSecret =
    typeof raw.pathSecret === 'string' && raw.pathSecret.trim() ? raw.pathSecret.trim() : current.pathSecret;
  if (host.length > 200) fail('ws.host is too long');
  if (host && !HOST_PATTERN.test(host)) fail('ws.host must be a hostname or IP address');
  if (pathSecret && !PATH_PATTERN.test(pathSecret)) {
    fail('ws.pathSecret must be 8-64 characters of A-Z, a-z, 0-9, _ or -');
  }
  return {
    host,
    port: integer(raw.port ?? current.port, 'ws.port', 1, 65535),
    tls: raw.tls === undefined ? current.tls : Boolean(raw.tls),
    pathSecret,
    localPort: integer(raw.localPort ?? current.localPort, 'ws.localPort', 1, 65535),
  };
}

/** Merge a client patch onto the stored transport and validate the result. */
export function mergeTransport(current: TransportConfig, patch: unknown): TransportConfig {
  if (typeof patch !== 'object' || patch === null) fail('transport body must be an object');
  const raw = patch as Record<string, unknown>;
  const kind = raw.kind === undefined ? current.kind : raw.kind;
  if (!isTransportKind(kind)) fail('kind must be direct, amneziawg or wss');

  const ws = raw.ws === undefined ? current.ws : validateWss(raw.ws, current.ws);
  if (kind === 'wss' && !ws.host) fail('ws.host (public hostname) is required for WSS mode');
  if (kind === 'wss' && !ws.pathSecret) ws.pathSecret = generatePathSecret();

  return {
    kind,
    ws,
    amnezia: raw.amnezia === undefined ? current.amnezia : validateAmnezia(raw.amnezia),
  };
}

/** Stored transport, or the safe default when nothing valid has been saved. */
export function loadTransport(db: Db): TransportConfig {
  const raw = db.getSetting(TRANSPORT_SETTING);
  if (!raw) return DEFAULT_TRANSPORT;
  try {
    return mergeTransport(DEFAULT_TRANSPORT, JSON.parse(raw));
  } catch {
    return DEFAULT_TRANSPORT;
  }
}

export function saveTransport(db: Db, transport: TransportConfig): void {
  db.setSetting(TRANSPORT_SETTING, JSON.stringify(transport));
}

/** `wg` normally, `awg` when the obfuscated fork's tools are installed. */
export function transportTool(kind: TransportKind, base: 'wg' | 'wg-quick'): 'wg' | 'wg-quick' | 'awg' | 'awg-quick' {
  if (kind !== 'amneziawg') return base;
  return base === 'wg' ? 'awg' : 'awg-quick';
}

/** AmneziaWG adds its obfuscation keys to the `[Interface]` section. */
export function amneziaInterfaceLines(params: AmneziaParams): string[] {
  return AMNEZIA_FIELDS.map((field) => `${field} = ${params[field]}`);
}

export function clientEndpoint(server: ServerRow, transport: TransportConfig): string {
  if (transport.kind === 'wss') return `127.0.0.1:${transport.ws.localPort}`;
  return `${server.endpointHost.trim() || 'YOUR_SERVER_IP'}:${server.listenPort}`;
}

export function wssUrl(transport: TransportConfig): string {
  const scheme = transport.ws.tls ? 'wss' : 'ws';
  const defaultPort = transport.ws.tls ? 443 : 80;
  const port = transport.ws.port === defaultPort ? '' : `:${transport.ws.port}`;
  return `${scheme}://${transport.ws.host}${port}`;
}

export function wstunnelServerCommand(transport: TransportConfig, server: ServerRow): string {
  const prefix = transport.ws.pathSecret ? ` --restrict-http-upgrade-path-prefix '${transport.ws.pathSecret}'` : '';
  return `wstunnel server ws://127.0.0.1:${WSTUNNEL_INTERNAL_PORT} --restrict-to 127.0.0.1:${server.listenPort}${prefix}`;
}

/** Local UDP port for the client; always forwards to the server's wstunnel target. */
export function wstunnelClientCommand(transport: TransportConfig, server: ServerRow): string {
  const prefix = transport.ws.pathSecret ? ` --http-upgrade-path-prefix '${transport.ws.pathSecret}'` : '';
  return `wstunnel client -L 'udp://127.0.0.1:${transport.ws.localPort}:127.0.0.1:${server.listenPort}?timeout_sec=0'${prefix} ${wssUrl(transport)}`;
}

function nginxBlock(transport: TransportConfig): string {
  const location = transport.ws.pathSecret || 'tunnel';
  return `server {
    listen 443 ssl http2;
    server_name ${transport.ws.host};
    ssl_certificate     /etc/letsencrypt/live/${transport.ws.host}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${transport.ws.host}/privkey.pem;

    location /${location}/ {
        proxy_pass http://127.0.0.1:${WSTUNNEL_INTERNAL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }
}`;
}

/** Human-readable server-side setup for the selected transport. */
export function serverPlan(transport: TransportConfig, server: ServerRow, config: AppConfig): string {
  if (transport.kind === 'direct') {
    return `Transport: UDP direct (stock WireGuard)

Keep UDP ${server.listenPort} open in the firewall and the cloud security group.
Nothing else is needed; clients import their .conf and connect.

If the ISP drops UDP or WireGuard handshakes, switch to AmneziaWG (UDP, obfuscated)
or WSS (TCP 443, works when UDP is blocked entirely).`;
  }

  if (transport.kind === 'amneziawg') {
    return `Transport: AmneziaWG (obfuscated WireGuard, still UDP)

1) Install the AmneziaWG module and tools on this server:
     sudo bash deploy/setup-amneziawg.sh
   or, by hand (Ubuntu):
     sudo add-apt-repository ppa:amnezia/ppa
     sudo apt install amneziawg
   Verify with:  awg --version

2) Keep UDP ${server.listenPort} reachable (AmneziaWG is still UDP).

3) Restart TunnelWorks with TW_MODE=live and press "Push config".
   TunnelWorks now drives the interface with awg / awg-quick instead of wg.

4) Clients must install the AmneziaWG app (AmneziaVPN or the AWG client),
   not the stock WireGuard app: stock WireGuard ignores ${AMNEZIA_FIELDS.join('/')}
   and the handshake will not complete.

AmneziaWG hides the WireGuard fingerprint but cannot cross an ISP that blocks
all UDP. In that case use the WSS transport instead.`;
  }

  return `Transport: WSS - WireGuard over WebSocket/TLS on TCP 443 (wstunnel)

1) Install wstunnel on this server (single static binary):
     https://github.com/erebe/wstunnel/releases
   or run:  sudo bash deploy/setup-wstunnel.sh

2) Run the wstunnel server on loopback:
     ${wstunnelServerCommand(transport, server)}

3) Terminate TLS with a real certificate (nginx or Caddy) and proxy the
   secret path to wstunnel:

${nginxBlock(transport)}

4) Keep WireGuard itself on loopback traffic only: allow the tunnel port on
   ${config.wgInterface} but drop UDP ${server.listenPort} from the internet, e.g.
     sudo ufw deny ${server.listenPort}/udp
     sudo ufw allow 443/tcp

5) Restart TunnelWorks with TW_MODE=live, press "Push config", then hand out
   each peer's "Handout" (it contains the wstunnel client command and the .conf
   whose endpoint is already 127.0.0.1).

Clients run wstunnel while the VPN is connected; it keeps a TLS/WebSocket
session to port 443, so an ISP that blocks UDP or WireGuard handshakes sees
ordinary HTTPS traffic.`;
}

/** Client-side instructions + config, safe to hand to a device owner. */
export function renderHandout(peer: PeerRow, server: ServerRow, transport: TransportConfig, conf: string): string {
  if (transport.kind === 'direct') {
    return `TunnelWorks peer: ${peer.name}

Import the WireGuard configuration below into the official WireGuard app
(mobile: scan the QR code, desktop: import the .conf file).

${conf}`;
  }

  if (transport.kind === 'amneziawg') {
    return `TunnelWorks peer: ${peer.name} (AmneziaWG)

Install the AmneziaWG client (AmneziaVPN or an AmneziaWG build of WireGuard),
then import the configuration below. The stock WireGuard app will not connect:
the ${AMNEZIA_FIELDS.join('/')} obfuscation keys are required on both ends.

${conf}`;
  }

  return `TunnelWorks peer: ${peer.name} (WireGuard over WSS)

UDP may be blocked on this network. WireGuard travels inside a TLS/WebSocket
session on TCP 443 instead, so keep wstunnel running while the VPN is up.

1) Install wstunnel: https://github.com/erebe/wstunnel/releases
2) Start it in a terminal (or as a service) and leave it running:

     ${wstunnelClientCommand(transport, server)}

3) Import the configuration below into the WireGuard app.
   Its endpoint is 127.0.0.1 on purpose: wstunnel owns the local UDP port and
   forwards the encrypted packets to the server over TLS.

${conf}`;
}
