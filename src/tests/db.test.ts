import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';
import { Db } from '../db.js';
import { publicKeyFromPrivate } from '../keys.js';

function fixture(): { db: Db; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'tw-db-'));
  const config = loadConfig({ dataDir: dir, dbPath: join(dir, 'test.db') });
  const db = new Db(config);
  return {
    db,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('server row is created once with a derived public key', () => {
  const { db, cleanup } = fixture();
  try {
    const first = db.getServer();
    const second = db.getServer();
    assert.equal(first.publicKey, second.publicKey);
    assert.equal(first.publicKey, publicKeyFromPrivate(first.privateKey));
    assert.equal(first.listenPort, 51820);
  } finally {
    cleanup();
  }
});

test('peers get sequential addresses and unique public keys', () => {
  const { db, cleanup } = fixture();
  try {
    const a = db.createPeer({ name: 'alpha' });
    const b = db.createPeer({ name: 'beta' });
    assert.equal(a.addressV4, '10.8.0.2');
    assert.equal(b.addressV4, '10.8.0.3');
    assert.equal(a.addressV6, 'fd00:8::2');
    assert.equal(b.addressV6, 'fd00:8::3');
    assert.notEqual(a.publicKey, b.publicKey);
    assert.equal(a.publicKey, publicKeyFromPrivate(a.privateKey));
    assert.ok(a.presharedKey.length > 0);
  } finally {
    cleanup();
  }
});

test('addresses are reused after a peer is deleted', () => {
  const { db, cleanup } = fixture();
  try {
    const a = db.createPeer({ name: 'alpha' });
    db.createPeer({ name: 'beta' });
    db.deletePeer(a.id);
    const c = db.createPeer({ name: 'gamma' });
    assert.equal(c.addressV4, '10.8.0.2');
    assert.equal(c.addressV6, 'fd00:8::2');
  } finally {
    cleanup();
  }
});

test('rotating keys replaces both key pairs', () => {
  const { db, cleanup } = fixture();
  try {
    const peer = db.createPeer({ name: 'rotate-me' });
    const rotated = db.updatePeer(peer.id, { rotateKeys: true, rotatePresharedKey: true });
    assert.notEqual(rotated.privateKey, peer.privateKey);
    assert.notEqual(rotated.presharedKey, peer.presharedKey);
    assert.equal(rotated.addressV4, peer.addressV4);
  } finally {
    cleanup();
  }
});

test('a peer can be created without a preshared key', () => {
  const { db, cleanup } = fixture();
  try {
    const peer = db.createPeer({ name: 'no-psk', presharedKey: null });
    assert.equal(peer.presharedKey, '');
  } finally {
    cleanup();
  }
});

test('backup round-trips peers into a fresh database', () => {
  const source = fixture();
  const peer = source.db.createPeer({ name: 'portable', email: 'a@b.c' });
  const backup = source.db.exportAll() as { server: unknown; peers: unknown[] };
  source.cleanup();

  const target = fixture();
  try {
    const result = target.db.restore(backup as never);
    assert.equal(result.peers, 1);
    const restored = target.db.listPeers()[0]!;
    assert.equal(restored.name, peer.name);
    assert.equal(restored.publicKey, peer.publicKey);
    assert.equal(restored.addressV4, peer.addressV4);
    assert.equal(target.db.restore(backup as never).peers, 0, 'second import is a no-op');
  } finally {
    target.cleanup();
  }
});

test('sessions can be created, validated and deleted', () => {
  const { db, cleanup } = fixture();
  try {
    db.createSession('hash', new Date(Date.now() + 60_000).toISOString(), '127.0.0.1', 'test');
    assert.ok(db.getSession('hash'));
    db.deleteSession('hash');
    assert.equal(db.getSession('hash'), null);
  } finally {
    cleanup();
  }
});
