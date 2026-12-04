import { createPrivateKey, createPublicKey, randomBytes } from 'node:crypto';

/**
 * WireGuard keys are raw 32-byte Curve25519 values in base64.
 * Node exposes X25519 only through DER, so the fixed prefixes below let us
 * move between the two without depending on the `wg` binary.
 */
const PKCS8_X25519_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519_PREFIX_LENGTH = 12;
const KEY_LENGTH = 32;

/** RFC 7748 clamping, applied so stored keys look exactly like `wg genkey` output. */
export function clampPrivateKey(raw: Buffer): Buffer {
  const out = Buffer.from(raw);
  out[0] = (out[0]! & 248) & 0xff;
  out[31] = ((out[31]! & 127) | 64) & 0xff;
  return out;
}

export function generatePrivateKey(): string {
  return clampPrivateKey(randomBytes(KEY_LENGTH)).toString('base64');
}

export function publicKeyFromPrivate(privateKeyB64: string): string {
  const raw = Buffer.from(privateKeyB64, 'base64');
  if (raw.length !== KEY_LENGTH) {
    throw new Error('WireGuard private key must decode to 32 bytes');
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_X25519_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }) as Buffer;
  return spki.subarray(SPKI_X25519_PREFIX_LENGTH).toString('base64');
}

export function generatePresharedKey(): string {
  return randomBytes(KEY_LENGTH).toString('base64');
}

export function isValidKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/.test(value)) return false;
  return Buffer.from(value, 'base64').length === KEY_LENGTH;
}
