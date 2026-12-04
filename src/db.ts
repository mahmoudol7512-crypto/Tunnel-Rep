import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { generatePresharedKey, generatePrivateKey, publicKeyFromPrivate } from './keys.js';
import { ipv4Host, ipv4InCidr, ipv4Network, ipv6Base, ipv6Host } from './ip.js';
import type { AppConfig } from './config.js';

export interface ServerRow {
  id: number;
  privateKey: string;
  publicKey: string;
  listenPort: number;
  addressV4: string;
  addressV6: string;
  dns: string;
  mtu: number;
  endpointHost: string;
  wanInterface: string;
  clientAllowedIps: string;
  clientKeepalive: number;
  createdAt: string;
  updatedAt: string;
}

export interface PeerRow {
  id: string;
  name: string;
  email: string;
  notes: string;
  privateKey: string;
  publicKey: string;
  presharedKey: string;
  addressV4: string;
  addressV6: string;
  allowedIps: string;
  dns: string;
  mtu: number;
  keepalive: number;
  enabled: number;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastHandshake: number;
  rxBytes: number;
  txBytes: number;
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  detail: string;
  ip: string;
}

export interface NewPeerInput {
  name: string;
  email?: string;
  notes?: string;
  presharedKey?: string | null;
  allowedIps?: string | null;
  dns?: string | null;
  mtu?: number | null;
  keepalive?: number | null;
  expiresAt?: string | null;
  addressV4?: string | null;
  addressV6?: string | null;
  privateKey?: string | null;
}

export interface PeerPatch {
  name?: string;
  email?: string;
  notes?: string;
  allowedIps?: string;
  dns?: string;
  mtu?: number;
  keepalive?: number;
  enabled?: boolean;
  expiresAt?: string | null;
  rotateKeys?: boolean;
  rotatePresharedKey?: boolean;
  presharedKey?: string | null;
}

export interface SessionRow {
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS server (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  private_key TEXT NOT NULL,
  public_key TEXT NOT NULL,
  listen_port INTEGER NOT NULL,
  address_v4 TEXT NOT NULL,
  address_v6 TEXT NOT NULL,
  dns TEXT NOT NULL,
  mtu INTEGER NOT NULL,
  endpoint_host TEXT NOT NULL DEFAULT '',
  wan_interface TEXT NOT NULL DEFAULT 'eth0',
  client_allowed_ips TEXT NOT NULL DEFAULT '0.0.0.0/0, ::/0',
  client_keepalive INTEGER NOT NULL DEFAULT 25,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS peers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  private_key TEXT NOT NULL,
  public_key TEXT NOT NULL,
  preshared_key TEXT NOT NULL DEFAULT '',
  address_v4 TEXT NOT NULL,
  address_v6 TEXT NOT NULL,
  allowed_ips TEXT NOT NULL DEFAULT '0.0.0.0/0, ::/0',
  dns TEXT NOT NULL DEFAULT '',
  mtu INTEGER NOT NULL DEFAULT 0,
  keepalive INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_handshake INTEGER NOT NULL DEFAULT 0,
  rx_bytes INTEGER NOT NULL DEFAULT 0,
  tx_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS peers_enabled_idx ON peers (enabled);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'admin',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
`;

interface PeerDbRow {
  id: string;
  name: string;
  email: string;
  notes: string;
  private_key: string;
  public_key: string;
  preshared_key: string;
  address_v4: string;
  address_v6: string;
  allowed_ips: string;
  dns: string;
  mtu: number;
  keepalive: number;
  enabled: number;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
  last_handshake: number;
  rx_bytes: number;
  tx_bytes: number;
}

function toPeer(row: PeerDbRow): PeerRow {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    notes: row.notes,
    privateKey: row.private_key,
    publicKey: row.public_key,
    presharedKey: row.preshared_key,
    addressV4: row.address_v4,
    addressV6: row.address_v6,
    allowedIps: row.allowed_ips,
    dns: row.dns,
    mtu: row.mtu,
    keepalive: row.keepalive,
    enabled: row.enabled,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastHandshake: row.last_handshake,
    rxBytes: row.rx_bytes,
    txBytes: row.tx_bytes,
  };
}

export class Db {
  readonly sqlite: DatabaseSync;

  constructor(private readonly config: AppConfig) {
    mkdirSync(dirname(config.dbPath), { recursive: true });
    this.sqlite = new DatabaseSync(config.dbPath);
    this.sqlite.exec('PRAGMA journal_mode = WAL;');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.sqlite.exec(SCHEMA);
  }

  close(): void {
    this.sqlite.close();
  }

  // ---------------------------------------------------------------- settings
  getSetting(key: string): string | null {
    const row = this.sqlite.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.sqlite
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  deleteSetting(key: string): void {
    this.sqlite.prepare('DELETE FROM settings WHERE key = ?').run(key);
  }

  // ------------------------------------------------------------------ server
  getServer(): ServerRow {
    const row = this.sqlite.prepare('SELECT * FROM server WHERE id = 1').get() as
      | Record<string, unknown>
      | undefined;
    if (!row) return this.createServer();
    return {
      id: 1,
      privateKey: String(row.private_key),
      publicKey: String(row.public_key),
      listenPort: Number(row.listen_port),
      addressV4: String(row.address_v4),
      addressV6: String(row.address_v6),
      dns: String(row.dns),
      mtu: Number(row.mtu),
      endpointHost: String(row.endpoint_host),
      wanInterface: String(row.wan_interface),
      clientAllowedIps: String(row.client_allowed_ips),
      clientKeepalive: Number(row.client_keepalive),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private createServer(): ServerRow {
    const now = new Date().toISOString();
    const privateKey = generatePrivateKey();
    this.sqlite
      .prepare(
        `INSERT INTO server (id, private_key, public_key, listen_port, address_v4, address_v6, dns, mtu,
          endpoint_host, wan_interface, client_allowed_ips, client_keepalive, created_at, updated_at)
         VALUES (1, ?, ?, 51820, '10.8.0.1/24', 'fd00:8::1/64', '1.1.1.1, 2606:4700:4700::1111', 1420, '', 'eth0',
          '0.0.0.0/0, ::/0', 25, ?, ?)`,
      )
      .run(privateKey, publicKeyFromPrivate(privateKey), now, now);
    return this.getServer();
  }

  updateServer(patch: Partial<Omit<ServerRow, 'id' | 'createdAt' | 'updatedAt'>>): ServerRow {
    const current = this.getServer();
    const next: ServerRow = { ...current, ...patch, updatedAt: new Date().toISOString() };
    this.sqlite
      .prepare(
        `UPDATE server SET private_key = ?, public_key = ?, listen_port = ?, address_v4 = ?, address_v6 = ?,
           dns = ?, mtu = ?, endpoint_host = ?, wan_interface = ?, client_allowed_ips = ?, client_keepalive = ?,
           updated_at = ? WHERE id = 1`,
      )
      .run(
        next.privateKey,
        next.publicKey,
        next.listenPort,
        next.addressV4,
        next.addressV6,
        next.dns,
        next.mtu,
        next.endpointHost,
        next.wanInterface,
        next.clientAllowedIps,
        next.clientKeepalive,
        next.updatedAt,
      );
    return next;
  }

  rotateServerKeys(): ServerRow {
    const privateKey = generatePrivateKey();
    return this.updateServer({ privateKey, publicKey: publicKeyFromPrivate(privateKey) });
  }

  // ------------------------------------------------------------------- peers
  listPeers(): PeerRow[] {
    const rows = this.sqlite.prepare('SELECT * FROM peers ORDER BY created_at ASC').all() as unknown as PeerDbRow[];
    return rows.map(toPeer);
  }

  getPeer(id: string): PeerRow | null {
    const row = this.sqlite.prepare('SELECT * FROM peers WHERE id = ?').get(id) as unknown as PeerDbRow | undefined;
    return row ? toPeer(row) : null;
  }

  getPeerByPublicKey(publicKey: string): PeerRow | null {
    const row = this.sqlite.prepare('SELECT * FROM peers WHERE public_key = ?').get(publicKey) as unknown as
      | PeerDbRow
      | undefined;
    return row ? toPeer(row) : null;
  }

  private allocateAddresses(server: ServerRow): { addressV4: string; addressV6: string } {
    const peers = this.listPeers();
    const network = ipv4Network(server.addressV4) ?? [10, 8, 0];
    const usedV4 = new Set(peers.map((peer) => peer.addressV4));
    let addressV4 = '';
    for (let host = 2; host <= 254; host += 1) {
      const candidate = ipv4Host(network, host);
      if (!usedV4.has(candidate)) {
        addressV4 = candidate;
        break;
      }
    }
    if (!addressV4) throw new Error('IPv4 address pool is exhausted');

    const base = ipv6Base(server.addressV6);
    const usedV6 = new Set(peers.map((peer) => peer.addressV6));
    let addressV6 = '';
    if (base) {
      for (let host = 2; host <= 65534; host += 1) {
        const candidate = ipv6Host(base, host);
        if (!usedV6.has(candidate)) {
          addressV6 = candidate;
          break;
        }
      }
    }
    return { addressV4, addressV6 };
  }

  createPeer(input: NewPeerInput): PeerRow {
    const server = this.getServer();
    const allocated = this.allocateAddresses(server);
    const privateKey = input.privateKey ?? generatePrivateKey();
    const publicKey = publicKeyFromPrivate(privateKey);
    if (this.getPeerByPublicKey(publicKey)) {
      throw new Error('A peer with this public key already exists');
    }
    const id = randomUUID();
    const now = new Date().toISOString();
    this.sqlite
      .prepare(
        `INSERT INTO peers (id, name, email, notes, private_key, public_key, preshared_key, address_v4, address_v6,
          allowed_ips, dns, mtu, keepalive, enabled, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.email ?? '',
        input.notes ?? '',
        privateKey,
        publicKey,
        input.presharedKey === null ? '' : (input.presharedKey ?? generatePresharedKey()),
        input.addressV4 ?? allocated.addressV4,
        input.addressV6 || allocated.addressV6,
        input.allowedIps ?? server.clientAllowedIps,
        input.dns ?? '',
        input.mtu ?? 0,
        input.keepalive ?? 0,
        input.expiresAt ?? null,
        now,
        now,
      );
    const peer = this.getPeer(id);
    if (!peer) throw new Error('Failed to create peer');
    return peer;
  }

  updatePeer(id: string, patch: PeerPatch): PeerRow {
    const peer = this.getPeer(id);
    if (!peer) throw new Error('Peer not found');
    const now = new Date().toISOString();
    const privateKey = patch.rotateKeys ? generatePrivateKey() : peer.privateKey;
    const publicKey = patch.rotateKeys ? publicKeyFromPrivate(privateKey) : peer.publicKey;
    const presharedKey = patch.rotatePresharedKey ? generatePresharedKey() : peer.presharedKey;
    this.sqlite
      .prepare(
        `UPDATE peers SET name = ?, email = ?, notes = ?, private_key = ?, public_key = ?, preshared_key = ?,
          allowed_ips = ?, dns = ?, mtu = ?, keepalive = ?, enabled = ?, expires_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.name ?? peer.name,
        patch.email ?? peer.email,
        patch.notes ?? peer.notes,
        privateKey,
        publicKey,
        presharedKey,
        patch.allowedIps ?? peer.allowedIps,
        patch.dns ?? peer.dns,
        patch.mtu ?? peer.mtu,
        patch.keepalive ?? peer.keepalive,
        patch.enabled === undefined ? peer.enabled : patch.enabled ? 1 : 0,
        patch.expiresAt === undefined ? peer.expiresAt : patch.expiresAt,
        now,
        id,
      );
    const updated = this.getPeer(id);
    if (!updated) throw new Error('Peer disappeared during update');
    return updated;
  }

  deletePeer(id: string): boolean {
    const result = this.sqlite.prepare('DELETE FROM peers WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  savePeerStats(stats: Map<string, { lastHandshake: number; rxBytes: number; txBytes: number }>): void {
    const statement = this.sqlite.prepare(
      'UPDATE peers SET last_handshake = ?, rx_bytes = ?, tx_bytes = ? WHERE public_key = ?',
    );
    for (const [publicKey, stat] of stats) {
      statement.run(stat.lastHandshake, stat.rxBytes, stat.txBytes, publicKey);
    }
  }

  // ---------------------------------------------------------------- sessions
  createSession(tokenHash: string, expiresAt: string, ip: string, userAgent: string): void {
    this.sqlite
      .prepare('INSERT INTO sessions (token_hash, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, new Date().toISOString(), expiresAt, ip, userAgent);
  }

  getSession(tokenHash: string): SessionRow | null {
    const row = this.sqlite.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      createdAt: String(row.created_at),
      expiresAt: String(row.expires_at),
      ip: String(row.ip),
      userAgent: String(row.user_agent),
    };
  }

  deleteSession(tokenHash: string): void {
    this.sqlite.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  pruneSessions(): void {
    this.sqlite.prepare("DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
  }

  // ------------------------------------------------------------------- audit
  audit(action: string, detail: string, ip: string, actor = 'admin'): void {
    this.sqlite
      .prepare('INSERT INTO audit (at, actor, action, detail, ip) VALUES (?, ?, ?, ?, ?)')
      .run(new Date().toISOString(), actor, action, detail, ip);
  }

  listAudit(limit = 100): AuditRow[] {
    const rows = this.sqlite
      .prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: Number(row.id),
      at: String(row.at),
      actor: String(row.actor),
      action: String(row.action),
      detail: String(row.detail),
      ip: String(row.ip),
    }));
  }

  // -------------------------------------------------------------- export
  exportAll(): unknown {
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      server: this.getServer(),
      peers: this.listPeers(),
      transport: this.getSetting('transport'),
    };
  }

  restore(payload: {
    server?: Partial<ServerRow>;
    peers?: Partial<PeerRow>[];
    transport?: unknown;
  }): { peers: number } {
    if (typeof payload.transport === 'string' && payload.transport.trim()) {
      this.setSetting('transport', payload.transport);
    }
    if (payload.server) {
      const allowed: Partial<ServerRow> = {
        listenPort: payload.server.listenPort,
        addressV4: payload.server.addressV4,
        addressV6: payload.server.addressV6,
        dns: payload.server.dns,
        mtu: payload.server.mtu,
        endpointHost: payload.server.endpointHost,
        wanInterface: payload.server.wanInterface,
        clientAllowedIps: payload.server.clientAllowedIps,
        clientKeepalive: payload.server.clientKeepalive,
      };
      const patch = Object.fromEntries(Object.entries(allowed).filter(([, value]) => value !== undefined));
      this.updateServer(patch);
    }
    let imported = 0;
    for (const peer of payload.peers ?? []) {
      if (!peer.name || !peer.publicKey) continue;
      if (this.getPeerByPublicKey(peer.publicKey)) continue;
      this.sqlite
        .prepare(
          `INSERT INTO peers (id, name, email, notes, private_key, public_key, preshared_key, address_v4, address_v6,
            allowed_ips, dns, mtu, keepalive, enabled, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          peer.id ?? randomUUID(),
          peer.name,
          peer.email ?? '',
          peer.notes ?? '',
          peer.privateKey ?? '',
          peer.publicKey,
          peer.presharedKey ?? '',
          peer.addressV4 ?? '',
          peer.addressV6 ?? '',
          peer.allowedIps ?? this.getServer().clientAllowedIps,
          peer.dns ?? '',
          peer.mtu ?? 0,
          peer.keepalive ?? 0,
          peer.enabled ?? 1,
          peer.expiresAt ?? null,
          peer.createdAt ?? new Date().toISOString(),
          new Date().toISOString(),
        );
      imported += 1;
    }
    return { peers: imported };
  }
}

export { ipv4InCidr };
