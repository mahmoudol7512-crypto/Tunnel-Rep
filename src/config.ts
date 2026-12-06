import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `live` talks to the real kernel WireGuard; `dry` only renders files. */
export type Mode = 'live' | 'dry';

export interface AppConfig {
  mode: Mode;
  dataDir: string;
  dbPath: string;
  publicDir: string;
  host: string;
  port: number;
  wgInterface: string;
  wgConfigPath: string;
  clientsDir: string;
  sessionHours: number;
  cookieSecure: boolean;
  metricsToken: string | null;
  maxBodyBytes: number;
  /** Proxy addresses (IP or CIDR) whose X-Forwarded-For header is trusted. */
  trustedProxies: string[];
  /** Only for local preview frames; never enable on a public host. */
  allowFrame: boolean;
}

export const PROJECT_ROOT = fileURLToPath(new URL('..', import.meta.url));

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const dataDir = resolve(process.env.TW_DATA_DIR ?? resolve(PROJECT_ROOT, 'data'));
  const config: AppConfig = {
    mode: process.env.TW_MODE === 'live' ? 'live' : 'dry',
    dataDir,
    dbPath: resolve(dataDir, 'tunnelworks.db'),
    publicDir: resolve(PROJECT_ROOT, 'public'),
    host: process.env.TW_HOST ?? '127.0.0.1',
    port: num(process.env.TW_PORT, 8787),
    wgInterface: process.env.TW_WG_INTERFACE ?? 'wg0',
    wgConfigPath: process.env.TW_WG_CONFIG ?? '/etc/wireguard/wg0.conf',
    clientsDir: resolve(dataDir, 'clients'),
    sessionHours: num(process.env.TW_SESSION_HOURS, 12),
    cookieSecure: process.env.TW_COOKIE_SECURE === '1',
    metricsToken: process.env.TW_METRICS_TOKEN ?? null,
    maxBodyBytes: num(process.env.TW_MAX_BODY, 1_000_000),
    // The panel binds loopback, so a local nginx/Caddy may supply the real client IP.
    trustedProxies: (process.env.TW_TRUST_PROXY ?? '127.0.0.1, ::1')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
    allowFrame: process.env.TW_ALLOW_FRAME === '1',
  };
  return { ...config, ...overrides };
}
