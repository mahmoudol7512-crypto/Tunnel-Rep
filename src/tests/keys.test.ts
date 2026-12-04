import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { clampPrivateKey, generatePrivateKey, generatePresharedKey, isValidKey, publicKeyFromPrivate } from '../keys.js';

const PKCS8_PREFIX_LENGTH = 16;

test('clampPrivateKey matches the RFC 7748 bit pattern', () => {
  for (let i = 0; i < 50; i += 1) {
    const clamped = clampPrivateKey(randomBytes(32));
    assert.equal(clamped[0]! & 7, 0, 'low three bits cleared');
    assert.equal(clamped[31]! & 128, 0, 'top bit cleared');
    assert.equal(clamped[31]! & 64, 64, 'second-highest bit set');
  }
});

test('publicKeyFromPrivate agrees with node:crypto X25519', () => {
  for (let i = 0; i < 20; i += 1) {
    const { privateKey, publicKey } = generateKeyPairSync('x25519');
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }) as Buffer;
    const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
    const rawPrivate = pkcs8.subarray(PKCS8_PREFIX_LENGTH).toString('base64');
    const expected = spki.subarray(spki.length - 32).toString('base64');
    assert.equal(publicKeyFromPrivate(rawPrivate), expected);
  }
});

test('generated keys are valid WireGuard keys', () => {
  const privateKey = generatePrivateKey();
  assert.ok(isValidKey(privateKey));
  assert.equal(Buffer.from(privateKey, 'base64').length, 32);
  const publicKey = publicKeyFromPrivate(privateKey);
  assert.ok(isValidKey(publicKey));
  assert.notEqual(publicKey, privateKey);
  assert.equal(generatePresharedKey().length, 44);
});

test('isValidKey rejects malformed input', () => {
  assert.equal(isValidKey(''), false);
  assert.equal(isValidKey('not-a-key'), false);
  assert.equal(isValidKey(Buffer.alloc(31).toString('base64')), false);
  assert.equal(isValidKey(undefined), false);
});
