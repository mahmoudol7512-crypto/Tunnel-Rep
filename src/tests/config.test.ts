import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';
import { Db } from '../db.js';
import { parseDump, renderClientConfig, renderRuntimeConfig, renderServerConfig } from '../wireguard.js';

function fixture(): { db: Db; config: ReturnType<typeof loadConfig>; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'tw-config-'));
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

test('server config renders interface, hooks and active peers', () => {
  const { db, config, cleanup } = fixture();
  try {
    db.updateServer({ endpointHost: 'vpn.example.com', wanInterface: 'ens3', listenPort: 51820 });
    const peer = db.createPeer({ name: 'Laptop' });
    const disabled = db.createPeer({ name: 'Old phone' });
    db.updatePeer(disabled.id, { enabled: false });

    const text = renderServerConfig(db.getServer(), db.listPeers(), config);
    assert.match(text, /^\[Interface\]/m);
    assert.match(text, /ListenPort = 51820/);
    assert.match(text, /Address = 10\.8\.0\.1\/24, fd00:8::1\/64/);
    assert.match(text, /POSTROUTING -o ens3 -j MASQUERADE/);
    assert.match(text, new RegExp(`PublicKey = ${peer.publicKey.replace(/[+/]/g, '\\$&')}`));
    assert.match(text, /AllowedIPs = 10\.8\.0\.2\/32, fd00:8::2\/128/);
    assert.doesNotMatch(text, new RegExp(disabled.publicKey.replace(/[+/]/g, '\\$&')));
  } finally {
    cleanup();
  }
});

test('runtime config omits addressing and hooks', () => {
  const { db, cleanup } = fixture();
  try {
    db.createPeer({ name: 'Phone' });
    const text = renderRuntimeConfig(db.getServer(), db.listPeers());
    assert.match(text, /PrivateKey = /);
    assert.doesNotMatch(text, /Address = /);
    assert.doesNotMatch(text, /PostUp/);
    assert.match(text, /\[Peer\]/);
  } finally {
    cleanup();
  }
});

test('client config carries endpoint, DNS and PSK', () => {
  const { db, cleanup } = fixture();
  try {
    db.updateServer({ endpointHost: '203.0.113.9' });
    const peer = db.createPeer({ name: 'Tablet' });
    const text = renderClientConfig(peer, db.getServer());
    assert.match(text, /DNS = 1\.1\.1\.1/);
    assert.match(text, /Endpoint = 203\.0\.113\.9:51820/);
    assert.match(text, /AllowedIPs = 0\.0\.0\.0\/0, ::\/0/);
    assert.match(text, /PersistentKeepalive = 25/);
    assert.match(text, new RegExp(`PresharedKey = ${peer.presharedKey.replace(/[+/]/g, '\\$&')}`));
    assert.match(text, new RegExp(`PrivateKey = ${peer.privateKey.replace(/[+/]/g, '\\$&')}`));
  } finally {
    cleanup();
  }
});

test('expired peers are excluded from generated configs', () => {
  const { db, config, cleanup } = fixture();
  try {
    const peer = db.createPeer({ name: 'Temporary', expiresAt: new Date(Date.now() - 60_000).toISOString() });
    const text = renderServerConfig(db.getServer(), db.listPeers(), config);
    assert.doesNotMatch(text, new RegExp(peer.publicKey.replace(/[+/]/g, '\\$&')));
  } finally {
    cleanup();
  }
});

test('parseDump reads peer statistics', () => {
  const dump = [
    'abc\tprivkey\tpubkey\t51820\toff',
    'peerpub\t(none)\t203.0.113.5:12345\t10.8.0.2/32\t1700000000\t1024\t2048\t25',
  ].join('\n');
  const peers = parseDump(dump);
  assert.equal(peers.length, 1);
  assert.deepEqual(peers[0], {
    publicKey: 'peerpub',
    endpoint: '203.0.113.5:12345',
    allowedIps: '10.8.0.2/32',
    lastHandshake: 1700000000,
    rxBytes: 1024,
    txBytes: 2048,
    keepalive: 25,
  });
});
