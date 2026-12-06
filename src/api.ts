import QRCode from 'qrcode';
import { HttpError, Router, sendJson, sendText, type Ctx } from './http.js';
import { CSRF_COOKIE, LoginThrottle, SESSION_COOKIE } from './auth.js';
import { randomBytes } from 'node:crypto';
import type { AppConfig } from './config.js';
import type { Auth } from './auth.js';
import type { Db, PeerPatch, PeerRow, ServerRow } from './db.js';
import { peerIsActive, renderClientConfig, renderServerConfig, type Wireguard } from './wireguard.js';
import { ipv4Network, parseIpv4 } from './ip.js';
import { isIP } from 'node:net';
import { isValidKey } from './keys.js';
import { generateAmneziaParams, loadTransport, mergeTransport, renderHandout, saveTransport, serverPlan } from './transport.js';

export interface ApiDeps {
  config: AppConfig;
  db: Db;
  auth: Auth;
  wg: Wireguard;
  throttle: LoginThrottle;
  startedAt: number;
}

export const PUBLIC_ROUTES = new Set([
  'GET /healthz',
  'GET /metrics',
  'POST /api/login',
  'GET /api/session',
  'GET /api/setup',
]);

function serverDto(server: ServerRow): Record<string, unknown> {
  const { privateKey: _privateKey, ...rest } = server;
  return rest;
}

function peerDto(peer: PeerRow): Record<string, unknown> {
  return {
    id: peer.id,
    name: peer.name,
    email: peer.email,
    notes: peer.notes,
    publicKey: peer.publicKey,
    addressV4: peer.addressV4,
    addressV6: peer.addressV6,
    allowedIps: peer.allowedIps,
    dns: peer.dns,
    mtu: peer.mtu,
    keepalive: peer.keepalive,
    hasPresharedKey: Boolean(peer.presharedKey),
    enabled: Boolean(peer.enabled),
    expiresAt: peer.expiresAt,
    createdAt: peer.createdAt,
    updatedAt: peer.updatedAt,
    lastHandshake: peer.lastHandshake,
    rxBytes: peer.rxBytes,
    txBytes: peer.txBytes,
    online: peer.lastHandshake > 0 && Date.now() / 1000 - peer.lastHandshake < 180,
    active: peerIsActive(peer),
  };
}

function str(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${field} is required`);
  if (value.length > max) throw new HttpError(400, `${field} is too long`);
  return value.trim();
}

function optionalStr(value: unknown, field: string, max = 500): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be a string`);
  if (value.length > max) throw new HttpError(400, `${field} is too long`);
  return value.trim();
}

/** Config values sit on single lines; a stray CR/LF would inject config directives. */
function lineValue(value: unknown, field: string, max = 200): string {
  const text = str(value, field, max);
  if (/[\r\n\x00]/.test(text)) throw new HttpError(400, `${field} must be a single line`);
  return text;
}

function optionalLine(value: unknown, field: string, max = 200): string | undefined {
  const text = optionalStr(value, field, max);
  if (text !== undefined && /[\r\n\x00]/.test(text)) {
    throw new HttpError(400, `${field} must be a single line`);
  }
  return text;
}

function int(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new HttpError(400, `${field} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function cidr(value: unknown, field: string, family: 4 | 6): string {
  const text = str(value, field, 60);
  const [address, prefix] = text.split('/');
  const bits = Number(prefix);
  const ok =
    family === 4
      ? Boolean(ipv4Network(text)) && Number.isInteger(bits) && bits >= 8 && bits <= 32
      : address?.includes(':') && Number.isInteger(bits) && bits >= 16 && bits <= 128;
  if (!ok) throw new HttpError(400, `${field} must be a valid IPv${family} CIDR (e.g. 10.8.0.1/24)`);
  return text;
}

function body(ctx: Ctx): Record<string, unknown> {
  if (typeof ctx.body !== 'object' || ctx.body === null || Array.isArray(ctx.body)) {
    throw new HttpError(400, 'JSON object body required');
  }
  return ctx.body as Record<string, unknown>;
}

function peerOr404(deps: ApiDeps, id: string): PeerRow {
  const peer = deps.db.getPeer(id);
  if (!peer) throw new HttpError(404, 'Peer not found');
  return peer;
}

/** Server settings shared by `PATCH /api/server` and backup restore. */
function serverPatch(input: Record<string, unknown>): Partial<ServerRow> {
  const patch: Partial<ServerRow> = {};
  if (input.listenPort !== undefined) patch.listenPort = int(input.listenPort, 'server.listenPort', 1, 65535);
  if (input.addressV4 !== undefined) patch.addressV4 = cidr(input.addressV4, 'server.addressV4', 4);
  if (input.addressV6 !== undefined) patch.addressV6 = cidr(input.addressV6, 'server.addressV6', 6);
  if (input.dns !== undefined) patch.dns = optionalLine(input.dns, 'server.dns', 200) ?? '';
  if (input.mtu !== undefined) patch.mtu = int(input.mtu, 'server.mtu', 576, 1500);
  if (input.endpointHost !== undefined) {
    patch.endpointHost = optionalLine(input.endpointHost, 'server.endpointHost', 200) ?? '';
  }
  if (input.wanInterface !== undefined) {
    patch.wanInterface = lineValue(input.wanInterface, 'server.wanInterface', 40);
  }
  if (input.clientAllowedIps !== undefined) {
    patch.clientAllowedIps = lineValue(input.clientAllowedIps, 'server.clientAllowedIps', 200);
  }
  if (input.clientKeepalive !== undefined) {
    patch.clientKeepalive = int(input.clientKeepalive, 'server.clientKeepalive', 0, 3600);
  }
  return patch;
}

function restoreServerInput(raw: unknown): Partial<ServerRow> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'server must be an object');
  return serverPatch(raw as Record<string, unknown>);
}

/**
 * Backups are user-supplied files: validate every field that ends up in a
 * `wg-quick` config instead of trusting the import, and reject the whole file
 * on the first invalid peer so nothing half-applied is reported as success.
 */
function restorePeerInput(
  raw: unknown,
  index: number,
  fallbackAllowedIps: string,
  idTaken: (id: string) => boolean,
): Partial<PeerRow> {
  const label = `peers[${index}]`;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new HttpError(400, `${label} must be an object`);
  }
  const input = raw as Record<string, unknown>;
  if (!isValidKey(input.publicKey)) throw new HttpError(400, `${label}.publicKey is not a WireGuard key`);
  if (!isValidKey(input.privateKey)) throw new HttpError(400, `${label}.privateKey is not a WireGuard key`);
  const presharedKey = optionalLine(input.presharedKey, `${label}.presharedKey`, 60) ?? '';
  if (presharedKey && !isValidKey(presharedKey)) {
    throw new HttpError(400, `${label}.presharedKey is not a WireGuard key`);
  }
  const addressV4 = lineValue(input.addressV4, `${label}.addressV4`, 40);
  if (!parseIpv4(addressV4)) throw new HttpError(400, `${label}.addressV4 must be a bare IPv4 address`);
  const addressV6 = optionalLine(input.addressV6, `${label}.addressV6`, 60) ?? '';
  if (addressV6 && isIP(addressV6) !== 6) {
    throw new HttpError(400, `${label}.addressV6 must be a bare IPv6 address`);
  }
  const expiresAt = optionalLine(input.expiresAt, `${label}.expiresAt`, 40) ?? null;
  if (expiresAt && !Number.isFinite(Date.parse(expiresAt))) {
    throw new HttpError(400, `${label}.expiresAt must be a date`);
  }
  const createdAt = optionalLine(input.createdAt, `${label}.createdAt`, 40);
  if (createdAt && !Number.isFinite(Date.parse(createdAt))) {
    throw new HttpError(400, `${label}.createdAt must be a date`);
  }
  const candidateId = optionalLine(input.id, `${label}.id`, 64);
  const id =
    candidateId && /^[A-Za-z0-9_-]{8,64}$/.test(candidateId) && !idTaken(candidateId) ? candidateId : undefined;
  const mtu = input.mtu === undefined ? 0 : Number(input.mtu) === 0 ? 0 : int(input.mtu, `${label}.mtu`, 576, 1500);
  return {
    id,
    name: lineValue(input.name, `${label}.name`, 80),
    email: optionalLine(input.email, `${label}.email`, 160) ?? '',
    notes: optionalStr(input.notes, `${label}.notes`, 500) ?? '',
    privateKey: input.privateKey,
    publicKey: input.publicKey,
    presharedKey,
    addressV4,
    addressV6,
    allowedIps:
      input.allowedIps === undefined ? fallbackAllowedIps : lineValue(input.allowedIps, `${label}.allowedIps`, 200),
    dns: optionalLine(input.dns, `${label}.dns`, 200) ?? '',
    mtu,
    keepalive: input.keepalive === undefined ? 0 : int(input.keepalive, `${label}.keepalive`, 0, 3600),
    enabled: input.enabled === undefined ? 1 : input.enabled ? 1 : 0,
    expiresAt,
    createdAt,
  };
}

export function registerApi(router: Router, deps: ApiDeps): void {
  const { db, auth, wg, config, throttle } = deps;

  router.get('/healthz', () => ({ ok: true, mode: config.mode, uptimeSeconds: Math.floor((Date.now() - deps.startedAt) / 1000) }));

  router.get('/api/setup', () => ({ needsPassword: !auth.hasPassword(), mode: config.mode, interface: wg.iface }));

  router.get('/api/session', (ctx) => {
    const found = auth.sessionFromRequest(ctx.req);
    if (!found) return { authenticated: false, needsPassword: !auth.hasPassword() };
    return { authenticated: true, expiresAt: found.session.expiresAt, csrfToken: ctx.csrf ?? null };
  });

  router.post('/api/login', (ctx) => {
    if (!auth.hasPassword()) throw new HttpError(409, 'No admin password configured yet; run `npm run init`');
    const key = ctx.ip;
    if (throttle.blocked(key)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
    const payload = body(ctx);
    const password = typeof payload.password === 'string' ? payload.password : '';
    if (!auth.verifyPassword(password)) {
      throttle.fail(key);
      db.audit('login.failed', 'wrong password', ctx.ip);
      throw new HttpError(401, 'Wrong password');
    }
    throttle.reset(key);
    const { token, expiresAt } = auth.createSession(ctx.ip, String(ctx.req.headers['user-agent'] ?? ''));
    const csrf = randomBytes(24).toString('base64url');
    const maxAge = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
    ctx.res.setHeader('set-cookie', [
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${auth.cookieOptions(maxAge)}`,
      `${CSRF_COOKIE}=${csrf}; Path=/; SameSite=Strict; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`,
    ]);
    db.audit('login.success', 'admin session created', ctx.ip);
    return { ok: true, csrfToken: csrf, expiresAt: expiresAt.toISOString() };
  });

  router.post('/api/logout', (ctx) => {
    auth.destroy(ctx.req);
    ctx.res.setHeader('set-cookie', [
      `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`,
      `${CSRF_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict`,
    ]);
    return { ok: true };
  });

  router.get('/api/overview', async () => {
    const server = db.getServer();
    const peers = db.listPeers();
    const status = await wg.status();
    const now = Date.now();
    const online = peers.filter((peer) => peer.lastHandshake > 0 && now / 1000 - peer.lastHandshake < 180);
    const expired = peers.filter((peer) => peer.enabled && peer.expiresAt && Date.parse(peer.expiresAt) <= now);
    const totals = peers.reduce(
      (acc, peer) => ({ rx: acc.rx + peer.rxBytes, tx: acc.tx + peer.txBytes }),
      { rx: 0, tx: 0 },
    );
    return {
      mode: config.mode,
      interface: wg.iface,
      transport: loadTransport(db).kind,
      uptimeSeconds: Math.floor((now - deps.startedAt) / 1000),
      wireguard: {
        available: status.available,
        running: status.running,
        version: status.toolVersion,
        error: status.error,
      },
      server: {
        publicKey: server.publicKey,
        listenPort: server.listenPort,
        endpointHost: server.endpointHost,
        addressV4: server.addressV4,
        addressV6: server.addressV6,
        dns: server.dns,
        mtu: server.mtu,
        wanInterface: server.wanInterface,
        clientAllowedIps: server.clientAllowedIps,
        clientKeepalive: server.clientKeepalive,
        createdAt: server.createdAt,
      },
      peers: {
        total: peers.length,
        active: peers.filter((peer) => peerIsActive(peer)).length,
        online: online.length,
        disabled: peers.filter((peer) => !peer.enabled).length,
        expired: expired.length,
      },
      traffic: { rxBytes: totals.rx, txBytes: totals.tx },
      configPath: config.wgConfigPath,
      createdAt: server.createdAt,
    };
  });

  router.get('/api/peers', () => ({ peers: db.listPeers().map(peerDto) }));

  router.post('/api/peers', (ctx) => {
    const payload = body(ctx);
    const name = lineValue(payload.name, 'name', 80);
    const expiresRaw = optionalStr(payload.expiresAt, 'expiresAt', 40);
    if (expiresRaw && !Number.isFinite(Date.parse(expiresRaw))) throw new HttpError(400, 'expiresAt must be a date');
    const peer = db.createPeer({
      name,
      email: optionalLine(payload.email, 'email', 160),
      notes: optionalStr(payload.notes, 'notes', 500),
      presharedKey: payload.usePresharedKey === false ? null : undefined,
      allowedIps: payload.allowedIps ? lineValue(payload.allowedIps, 'allowedIps', 200) : undefined,
      dns: optionalLine(payload.dns, 'dns', 200),
      mtu: payload.mtu ? int(payload.mtu, 'mtu', 576, 1500) : 0,
      keepalive: payload.keepalive ? int(payload.keepalive, 'keepalive', 0, 3600) : 0,
      expiresAt: expiresRaw ?? null,
    });
    db.audit('peer.create', `${peer.name} (${peer.addressV4})`, ctx.ip);
    return { peer: peerDto(peer) };
  });

  router.get('/api/peers/:id', (ctx) => ({ peer: peerDto(peerOr404(deps, ctx.params.id!)) }));

  router.patch('/api/peers/:id', (ctx) => {
    const payload = body(ctx);
    const patch: PeerPatch = {};
    if (payload.name !== undefined) patch.name = lineValue(payload.name, 'name', 80);
    if (payload.email !== undefined) patch.email = optionalLine(payload.email, 'email', 160) ?? '';
    if (payload.notes !== undefined) patch.notes = optionalStr(payload.notes, 'notes', 500) ?? '';
    if (payload.allowedIps !== undefined) patch.allowedIps = lineValue(payload.allowedIps, 'allowedIps', 200);
    if (payload.dns !== undefined) patch.dns = optionalLine(payload.dns, 'dns', 200) ?? '';
    if (payload.mtu !== undefined) patch.mtu = payload.mtu === 0 ? 0 : int(payload.mtu, 'mtu', 576, 1500);
    if (payload.keepalive !== undefined) patch.keepalive = int(payload.keepalive, 'keepalive', 0, 3600);
    if (payload.enabled !== undefined) patch.enabled = Boolean(payload.enabled);
    if (payload.expiresAt !== undefined) {
      const value = optionalStr(payload.expiresAt, 'expiresAt', 40);
      if (value && !Number.isFinite(Date.parse(value))) throw new HttpError(400, 'expiresAt must be a date');
      patch.expiresAt = value || null;
    }
    if (payload.rotateKeys === true) patch.rotateKeys = true;
    if (payload.rotatePresharedKey === true) patch.rotatePresharedKey = true;
    const peer = db.updatePeer(ctx.params.id!, patch);
    db.audit('peer.update', `${peer.name} (${peer.addressV4})`, ctx.ip);
    return { peer: peerDto(peer) };
  });

  router.delete('/api/peers/:id', (ctx) => {
    const peer = peerOr404(deps, ctx.params.id!);
    db.deletePeer(peer.id);
    db.audit('peer.delete', `${peer.name} (${peer.addressV4})`, ctx.ip);
    return { ok: true };
  });

  router.get('/api/peers/:id/config', (ctx) => {
    const peer = peerOr404(deps, ctx.params.id!);
    const filename = `${peer.name.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'peer'}.conf`;
    ctx.res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    sendText(ctx.res, 200, renderClientConfig(peer, db.getServer(), loadTransport(db)));
    return undefined;
  });

  router.get('/api/peers/:id/handout', (ctx) => {
    const peer = peerOr404(deps, ctx.params.id!);
    const transport = loadTransport(db);
    const server = db.getServer();
    const text = renderHandout(peer, server, transport, renderClientConfig(peer, server, transport));
    const filename = `${peer.name.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'peer'}-handout.txt`;
    ctx.res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    sendText(ctx.res, 200, text);
    return undefined;
  });

  router.get('/api/peers/:id/qr', async (ctx) => {
    const peer = peerOr404(deps, ctx.params.id!);
    const conf = renderClientConfig(peer, db.getServer(), loadTransport(db));
    const svg = await QRCode.toString(conf, {
      type: 'svg',
      margin: 1,
      width: 340,
      color: { dark: '#0b1220', light: '#ffffff' },
      errorCorrectionLevel: 'M',
    });
    sendText(ctx.res, 200, svg, 'image/svg+xml; charset=utf-8');
    return undefined;
  });

  router.get('/api/server', () => ({ server: serverDto(db.getServer()) }));

  router.get('/api/transport', () => {
    const transport = loadTransport(db);
    return {
      transport,
      plan: serverPlan(transport, db.getServer(), config),
    };
  });

  router.patch('/api/transport', (ctx) => {
    const current = loadTransport(db);
    let next;
    try {
      next = mergeTransport(current, body(ctx));
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Invalid transport');
    }
    saveTransport(db, next);
    db.audit('transport.update', next.kind, ctx.ip);
    return { transport: next, plan: serverPlan(next, db.getServer(), config) };
  });

  router.post('/api/transport/amnezia', (ctx) => {
    const current = loadTransport(db);
    const next = { ...current, amnezia: generateAmneziaParams() };
    saveTransport(db, next);
    db.audit('transport.amnezia', 'regenerated obfuscation parameters', ctx.ip);
    return { transport: next };
  });

  router.patch('/api/server', (ctx) => {
    const patch = serverPatch(body(ctx));
    const server = db.updateServer(patch);
    db.audit('server.update', Object.keys(patch).join(', '), ctx.ip);
    return { server: serverDto(server) };
  });

  router.post('/api/server/rotate-keys', (ctx) => {
    const server = db.rotateServerKeys();
    db.audit('server.rotate-keys', `new public key ${server.publicKey.slice(0, 12)}...`, ctx.ip);
    return { server: serverDto(server) };
  });

  router.post('/api/server/apply', async (ctx) => {
    const result = await wg.apply();
    db.audit('wg.apply', `${result.mode} apply, ${result.peerCount} peer(s)`, ctx.ip);
    return result;
  });

  router.post('/api/server/down', async (ctx) => {
    const result = await wg.down();
    db.audit('wg.down', result.output, ctx.ip);
    return result;
  });

  router.get('/api/config/preview', (ctx) => {
    const text = renderServerConfig(db.getServer(), db.listPeers(), config, loadTransport(db));
    sendText(ctx.res, 200, text);
    return undefined;
  });

  router.post('/api/password', (ctx) => {
    const payload = body(ctx);
    const current = typeof payload.current === 'string' ? payload.current : '';
    const next = typeof payload.next === 'string' ? payload.next : '';
    if (!auth.verifyPassword(current)) throw new HttpError(401, 'Current password is wrong');
    auth.setPassword(next);
    db.audit('admin.password', 'password changed', ctx.ip);
    return { ok: true };
  });

  router.get('/api/audit', (ctx) => {
    const limit = Math.min(Number(ctx.url.searchParams.get('limit') ?? 100) || 100, 500);
    return { entries: db.listAudit(limit) };
  });

  router.get('/api/backup', (ctx) => {
    ctx.res.setHeader(
      'content-disposition',
      `attachment; filename="tunnelworks-backup-${new Date().toISOString().slice(0, 10)}.json"`,
    );
    sendJson(ctx.res, 200, db.exportAll());
    return undefined;
  });

  router.post('/api/restore', (ctx) => {
    const payload = body(ctx);
    const current = db.getServer();
    const rawPeers = payload.peers ?? [];
    if (!Array.isArray(rawPeers)) throw new HttpError(400, 'peers must be an array');
    const peers = rawPeers.map((peer, index) =>
      restorePeerInput(peer, index, current.clientAllowedIps, (id) => Boolean(db.getPeer(id))),
    );
    let transport: string | undefined;
    // `exportAll` stores null/empty when no transport was saved: keep the current one.
    if (payload.transport) {
      try {
        const parsed =
          typeof payload.transport === 'string' ? JSON.parse(payload.transport) : payload.transport;
        transport = JSON.stringify(mergeTransport(loadTransport(db), parsed));
      } catch (error) {
        throw new HttpError(400, error instanceof Error ? `transport: ${error.message}` : 'Invalid transport');
      }
    }
    const result = db.restore({ server: restoreServerInput(payload.server), peers, transport });
    db.audit('backup.restore', `${result.peers} peer(s) imported`, ctx.ip);
    return { ok: true, imported: result.peers };
  });

  router.get('/metrics', (ctx) => {
    const token = config.metricsToken;
    if (token) {
      const header = ctx.req.headers.authorization ?? '';
      if (header !== `Bearer ${token}`) throw new HttpError(401, 'Invalid metrics token');
    }
    const peers = db.listPeers();
    const label = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ');
    const lines: string[] = [
      '# HELP tunnelworks_peer_rx_bytes Total bytes received from peer',
      '# TYPE tunnelworks_peer_rx_bytes counter',
    ];
    for (const peer of peers) {
      const labels = `name="${label(peer.name)}",address="${label(peer.addressV4)}"`;
      lines.push(`tunnelworks_peer_rx_bytes{${labels}} ${peer.rxBytes}`);
      lines.push(`tunnelworks_peer_tx_bytes{${labels}} ${peer.txBytes}`);
      lines.push(`tunnelworks_peer_last_handshake_seconds{${labels}} ${peer.lastHandshake}`);
      lines.push(`tunnelworks_peer_enabled{${labels}} ${peer.enabled ? 1 : 0}`);
    }
    lines.push('# HELP tunnelworks_peers Number of configured peers');
    lines.push('# TYPE tunnelworks_peers gauge');
    lines.push(`tunnelworks_peers ${peers.length}`);
    lines.push(`tunnelworks_up 1`);
    sendText(ctx.res, 200, `${lines.join('\n')}\n`, 'text/plain; version=0.0.4; charset=utf-8');
    return undefined;
  });
}
