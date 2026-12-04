import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { AppConfig } from './config.js';
import type { Db, SessionRow } from './db.js';

export const SESSION_COOKIE = 'tw_sid';
export const CSRF_COOKIE = 'tw_csrf';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return timingSafeEqual(bufferA, bufferB);
}

export class Auth {
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
  ) {}

  hasPassword(): boolean {
    return Boolean(this.db.getSetting('admin_hash') && this.db.getSetting('admin_salt'));
  }

  setPassword(password: string): void {
    if (password.length < 10) throw new Error('Password must be at least 10 characters');
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
    this.db.setSetting('admin_salt', salt);
    this.db.setSetting('admin_hash', hash);
    this.db.sqlite.prepare('DELETE FROM sessions').run();
  }

  verifyPassword(password: string): boolean {
    const salt = this.db.getSetting('admin_salt');
    const hash = this.db.getSetting('admin_hash');
    if (!salt || !hash) return false;
    const candidate = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
    return safeEqual(candidate, hash);
  }

  createSession(ip: string, userAgent: string): { token: string; expiresAt: Date } {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.sessionHours * 3600 * 1000);
    this.db.createSession(sha256(token), expiresAt.toISOString(), ip, userAgent.slice(0, 240));
    this.db.pruneSessions();
    return { token, expiresAt };
  }

  sessionFromRequest(request: IncomingMessage): { session: SessionRow; token: string } | null {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = this.db.getSession(sha256(token));
    if (!session) return null;
    if (Date.parse(session.expiresAt) <= Date.now()) {
      this.db.deleteSession(session.tokenHash);
      return null;
    }
    return { session, token };
  }

  destroy(request: IncomingMessage): void {
    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (token) this.db.deleteSession(sha256(token));
  }

  cookieOptions(maxAgeSeconds: number): string {
    const parts = ['Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
    if (this.config.cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }
}

/** Simple in-memory brute-force guard for the login endpoint. */
export class LoginThrottle {
  private readonly attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = 8,
    private readonly windowMs = 5 * 60 * 1000,
  ) {}

  blocked(key: string): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return false;
    if (entry.resetAt <= Date.now()) {
      this.attempts.delete(key);
      return false;
    }
    return entry.count >= this.limit;
  }

  fail(key: string): void {
    const entry = this.attempts.get(key);
    if (!entry || entry.resetAt <= Date.now()) {
      this.attempts.set(key, { count: 1, resetAt: Date.now() + this.windowMs });
      return;
    }
    entry.count += 1;
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}
