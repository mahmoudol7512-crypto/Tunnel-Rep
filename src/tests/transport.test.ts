import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';
import { Db } from '../db.js';
import { createApplication, listen, type Application } from '../server.js';
import { renderClientConfig, renderServerConfig } from '../wireguard.js';
import {
  DEFAULT_TRANSPORT,
  generateAmneziaParams,
  loadTransport,
  mergeTransport,
  renderHandout,
  saveTransport,
  serverPlan,
  transportTool,
  wstunnelClientCommand,
} from '../transport.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'tw-transport-'));
  const config = loadConfig({ dataDir: dir, dbPath: join(dir, 'test.db') });
  const db = new Db(config);
  return {
    db,
    config,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function wssTransport(overrides: Record<string, unknown> = {}) {
  return mergeTransport(DEFAULT_TRANSPORT, {
    kind: 'wss',
    ws: { host: 'vpn.example.com', port: 443, tls: true, pathSecret: 'secret-path-123', localPort: 51820 },
    ...overrides,
  });
}

test('generated AmneziaWG parameters satisfy the protocol constraints', () => {
  for (let i = 0; i < 50; i += 1) {
    const p = generateAmneziaParams();
    assert.ok(p.Jc >= 1 && p.Jc <= 128);
    assert.ok(p.Jmin < p.Jmax);
    assert.ok(p.Jmax <= 1280);
    assert.notEqual(p.S1 + 56, p.S2);
    assert.ok(p.S4 <= 32);
    const headers = [p.H1, p.H2, p.H3, p.H4];
    assert.equal(new Set(headers).size, 4);
    for (const header of headers) assert.ok(header >= 5 && header <= 2_147_483_647);
  }
});

test('transport validation rejects unsafe or incomplete settings', () => {
  assert.throws(
    () => mergeTransport(DEFAULT_TRANSPORT, { amnezia: { ...DEFAULT_TRANSPORT.amnezia, S1: 10, S2: 66 } }),
    /S1 \+ 56/,
  );
  assert.throws(
    () =>
      mergeTransport(DEFAULT_TRANSPORT, {
        amnezia: { ...DEFAULT_TRANSPORT.amnezia, H2: DEFAULT_TRANSPORT.amnezia.H1 },
      }),
    /must all differ/,
  );
  assert.throws(() => mergeTransport(DEFAULT_TRANSPORT, { kind: 'udp2raw' }), /kind must be/);
  assert.throws(
    () => mergeTransport(DEFAULT_TRANSPORT, { kind: 'wss', ws: { host: '', port: 443 } }),
    /required for WSS/,
  );
  assert.throws(
    () => mergeTransport(DEFAULT_TRANSPORT, { ws: { host: 'vpn.example.com', pathSecret: 'has space' } }),
    /pathSecret/,
  );
  assert.throws(() => mergeTransport(DEFAULT_TRANSPORT, { ws: { port: 70000 } }), /ws.port/);
});

test('WSS mode rewrites the client endpoint and hands out a wstunnel command', () => {
  const { db, cleanup } = fixture();
  try {
    db.updateServer({ endpointHost: 'vpn.example.com', listenPort: 51820 });
    const transport = wssTransport();
    const peer = db.createPeer({ name: 'Laptop' });
    const server = db.getServer();

    const conf = renderClientConfig(peer, server, transport);
    assert.match(conf, /Endpoint = 127\.0\.0\.1:51820/);
    assert.doesNotMatch(conf, /Endpoint = vpn\.example\.com/);

    const handout = renderHandout(peer, server, transport, conf);
    assert.match(handout, /wstunnel client/);
    assert.match(handout, /--http-upgrade-path-prefix 'secret-path-123'/);
    assert.match(handout, /wss:\/\/vpn\.example\.com/);
    assert.ok(handout.includes(conf));
    assert.ok(!handout.includes(server.privateKey));
    assert.equal(
      wstunnelClientCommand(transport, server).includes('udp://127.0.0.1:51820:127.0.0.1:51820?timeout_sec=0'),
      true,
    );
  } finally {
    cleanup();
  }
});

test('WSS client forwards to the server listen port even when the local port differs', () => {
  const { db, cleanup } = fixture();
  try {
    db.updateServer({ endpointHost: 'vpn.example.com', listenPort: 51900 });
    const transport = wssTransport();
    const command = wstunnelClientCommand(transport, db.getServer());
    assert.ok(command.includes('udp://127.0.0.1:51820:127.0.0.1:51900?timeout_sec=0'));
    assert.match(command, /--http-upgrade-path-prefix 'secret-path-123'/);
  } finally {
    cleanup();
  }
});

test('AmneziaWG parameters land in both configs and switch the tools', () => {
  const { db, config, cleanup } = fixture();
  try {
    const params = generateAmneziaParams();
    const transport = mergeTransport(DEFAULT_TRANSPORT, { kind: 'amneziawg', amnezia: params });
    const server = db.getServer();
    const peer = db.createPeer({ name: 'Phone' });

    const serverText = renderServerConfig(server, db.listPeers(), config, transport);
    const clientText = renderClientConfig(peer, server, transport);
    for (const text of [serverText, clientText]) {
      assert.match(text, new RegExp(`Jc = ${params.Jc}`));
      assert.match(text, new RegExp(`H4 = ${params.H4}`));
    }
    assert.equal(transportTool('amneziawg', 'wg'), 'awg');
    assert.equal(transportTool('amneziawg', 'wg-quick'), 'awg-quick');
    assert.equal(transportTool('direct', 'wg'), 'wg');

    assert.match(serverPlan(transport, server, config), /awg --version/);
    assert.match(serverPlan(transport, server, config), /still UDP/i);
  } finally {
    cleanup();
  }
});

test('transport settings persist and invalid stored JSON falls back to direct', () => {
  const { db, cleanup } = fixture();
  try {
    const transport = wssTransport();
    saveTransport(db, transport);
    assert.deepEqual(loadTransport(db), transport);
    db.setSetting('transport', '{not json');
    assert.equal(loadTransport(db).kind, 'direct');
  } finally {
    cleanup();
  }
});

interface Harness {
  app: Application;
  base: string;
  close: () => Promise<void>;
}

const PASSWORD = 'correct-horse-battery';

async function boot(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'tw-transport-api-'));
  const config = loadConfig({
    dataDir: dir,
    dbPath: join(dir, 'api.db'),
    port: 0,
    host: '127.0.0.1',
    mode: 'dry',
  });
  const app = createApplication(config);
  app.auth.setPassword(PASSWORD);
  const port = await listen(app);
  return {
    app,
    base: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      app.db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function sessionCookies(response: Response): { cookie: string; csrf: string } {
  const pairs: string[] = [];
  let csrf = '';
  for (const jar of response.headers.getSetCookie()) {
    const pair = jar.split(';')[0]!;
    pairs.push(pair);
    if (pair.startsWith('tw_csrf=')) csrf = decodeURIComponent(pair.slice('tw_csrf='.length));
  }
  return { cookie: pairs.join('; '), csrf };
}

test('transport API: save, reject, handout and endpoint switch', async () => {
  const harness = await boot();
  try {
    const login = await fetch(`${harness.base}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    const { cookie, csrf } = sessionCookies(login);
    const headers = { cookie, 'content-type': 'application/json', 'x-csrf-token': csrf };

    const initial = await fetch(`${harness.base}/api/transport`, { headers: { cookie } });
    assert.equal(initial.status, 200);
    const initialBody = (await initial.json()) as Record<string, any>;
    assert.equal(initialBody.transport.kind, 'direct');
    assert.match(initialBody.plan, /UDP direct/);

    const bad = await fetch(`${harness.base}/api/transport`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ amnezia: { ...DEFAULT_TRANSPORT.amnezia, S1: 10, S2: 66 } }),
    });
    assert.equal(bad.status, 400);

    const saved = await fetch(`${harness.base}/api/transport`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        kind: 'wss',
        ws: { host: 'vpn.example.com', port: 443, tls: true, pathSecret: 'secret-path-123', localPort: 51820 },
      }),
    });
    assert.equal(saved.status, 200);
    const savedBody = (await saved.json()) as Record<string, any>;
    assert.equal(savedBody.transport.kind, 'wss');
    assert.match(savedBody.plan, /--restrict-to 127\.0\.0\.1:51820/);

    const created = await fetch(`${harness.base}/api/peers`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Iran laptop' }),
    });
    const peer = ((await created.json()) as Record<string, any>).peer;

    const conf = await fetch(`${harness.base}/api/peers/${peer.id}/config`, { headers: { cookie } });
    assert.match(await conf.text(), /Endpoint = 127\.0\.0\.1:51820/);

    const handout = await fetch(`${harness.base}/api/peers/${peer.id}/handout`, { headers: { cookie } });
    assert.equal(handout.status, 200);
    const handoutText = await handout.text();
    assert.match(handoutText, /wstunnel client/);
    assert.match(handoutText, /secret-path-123/);

    const overview = await fetch(`${harness.base}/api/overview`, { headers: { cookie } });
    assert.equal(((await overview.json()) as Record<string, any>).transport, 'wss');

    const direct = await fetch(`${harness.base}/api/transport`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ kind: 'direct' }),
    });
    assert.equal(direct.status, 200);
    const directConf = await fetch(`${harness.base}/api/peers/${peer.id}/config`, { headers: { cookie } });
    assert.match(await directConf.text(), /Endpoint = YOUR_SERVER_IP:51820/);
  } finally {
    await harness.close();
  }
});
