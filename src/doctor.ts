import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import type { AppConfig } from './config.js';
import type { ServerRow } from './db.js';
import {
  transportTool,
  type TransportConfig,
  type TransportKind,
} from './transport.js';

const exec = promisify(execFile);

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skip';

export interface Check {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

export interface DoctorContext {
  config: AppConfig;
  transport: TransportConfig;
  server: ServerRow;
  hasPassword: boolean;
}

export interface DoctorReport {
  mode: string;
  transport: TransportKind;
  interface: string;
  checks: Check[];
  failures: number;
  warnings: number;
}

export interface ListenSocket {
  port: number;
  process: string;
}

/** Everything the checks touch is injectable so the logic is testable. */
export interface DoctorProbe {
  platform(): NodeJS.Platform;
  uid(): number;
  exists(path: string): Promise<boolean>;
  writable(path: string): Promise<boolean>;
  readText(path: string): Promise<string | null>;
  run(command: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }>;
  resolveHost(host: string): Promise<boolean>;
  listen(protocol: 'udp' | 'tcp'): Promise<ListenSocket[]>;
}

async function access(path: string, mode: number): Promise<boolean> {
  try {
    await fs.access(path, mode);
    return true;
  } catch {
    return false;
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await fs.readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function run(command: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await exec(command, args, { timeout: 5000 });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (failed.stdout ?? '').trim(),
      stderr: (failed.stderr ?? failed.message ?? '').trim(),
    };
  }
}

function parseSockets(text: string): ListenSocket[] {
  const sockets: ListenSocket[] = [];
  for (const line of text.split('\n')) {
    const port = /:(\d+)\s/.exec(line);
    if (!port) continue;
    const process = /users:\(\("([^"]+)"/.exec(line)?.[1] ?? '';
    sockets.push({ port: Number(port[1]), process });
  }
  return sockets;
}

export const systemProbe: DoctorProbe = {
  platform: () => process.platform,
  uid: () => (typeof process.getuid === 'function' ? process.getuid() : -1),
  exists: (path) => access(path, fs.constants.F_OK),
  writable: (path) => access(path, fs.constants.W_OK),
  readText,
  run,
  resolveHost: async (host) => {
    try {
      await lookup(host);
      return true;
    } catch {
      return false;
    }
  },
  listen: async (protocol) => {
    const result = await run('ss', [protocol === 'udp' ? '-lunp' : '-ltnp']);
    return result.ok ? parseSockets(result.stdout) : [];
  },
};

/** `wg` is the WireGuard fingerprint; AmneziaWG needs its own module. */
function moduleName(transport: TransportConfig): string {
  return transport.kind === 'amneziawg' ? 'amneziawg' : 'wireguard';
}

export async function runDoctor(ctx: DoctorContext, probe: DoctorProbe = systemProbe): Promise<DoctorReport> {
  const { config, transport, server } = ctx;
  const checks: Check[] = [];
  const add = (id: string, title: string, status: CheckStatus, detail: string, hint?: string): void => {
    checks.push({ id, title, status, detail, ...(hint ? { hint } : {}) });
  };

  const linux = probe.platform() === 'linux';
  const tool = transportTool(transport.kind, 'wg');
  const quick = transportTool(transport.kind, 'wg-quick');
  const listenPort = server.listenPort;
  const wss = transport.kind === 'wss';

  if (ctx.config.mode === 'live') {
    add('mode', 'Panel mode', 'ok', 'live: apply writes the config and drives the kernel interface');
  } else {
    add(
      'mode',
      'Panel mode',
      'warn',
      'dry mode: configs are rendered but the kernel is never touched',
      'Restart the panel with TW_MODE=live after the checks below pass',
    );
  }

  if (!linux) {
    add('platform', 'Linux host', 'fail', `running on ${probe.platform()}`, 'WireGuard live mode needs Linux with NET_ADMIN');
  } else {
    add('platform', 'Linux host', 'ok', 'kernel networking available');
  }

  const isRoot = linux && probe.uid() === 0;
  if (!linux) add('privileges', 'Root privileges', 'skip', 'not checked on this platform');
  else if (isRoot) add('privileges', 'Root privileges', 'ok', 'uid 0');
  else {
    add(
      'privileges',
      'Root privileges',
      'fail',
      'the panel cannot write /etc/wireguard or change the interface as a normal user',
      'run the service as root or grant CAP_NET_ADMIN and write access to the config directory',
    );
  }

  const version = await probe.run(tool, ['--version']);
  const quickPath = await probe.run('sh', ['-c', `command -v ${quick}`]);
  if (version.ok && quickPath.ok) {
    add('tools', `${tool} / ${quick}`, 'ok', version.stdout.split('\n')[0] || `${tool} found`);
  } else if (version.ok) {
    add('tools', `${tool} / ${quick}`, 'warn', `${tool} found but ${quick} is missing`, 'install the full wireguard-tools/amneziawg package');
  } else {
    add(
      'tools',
      `${tool} / ${quick}`,
      'fail',
      `${tool} is not installed or not in PATH`,
      transport.kind === 'amneziawg'
        ? 'sudo bash deploy/setup-amneziawg.sh'
        : 'sudo apt install wireguard-tools',
    );
  }

  const module = moduleName(transport);
  if (!linux) {
    add('kernel', 'Kernel module', 'skip', 'not checked on this platform');
  } else if (await probe.exists(`/sys/module/${module}`)) {
    add('kernel', `${module} module`, 'ok', 'loaded');
  } else {
    const modinfo = await probe.run('modinfo', [module]);
    add(
      'kernel',
      `${module} module`,
      modinfo.ok ? 'warn' : 'fail',
      modinfo.ok ? 'available but not loaded yet' : 'not loaded or not installed',
      `sudo modprobe ${module}`,
    );
  }

  const ipv4Forward = (await probe.readText('/proc/sys/net/ipv4/ip_forward'))?.trim();
  const ipv6Forward = (await probe.readText('/proc/sys/net/ipv6/conf/all/forwarding'))?.trim();
  if (!linux) {
    add('forwarding', 'IP forwarding', 'skip', 'not checked on this platform');
  } else if (ipv4Forward !== '1') {
    add(
      'forwarding',
      'IP forwarding',
      'fail',
      `IPv4 forwarding is ${ipv4Forward ?? 'unknown'}, clients will connect but get no internet`,
      'sysctl -w net.ipv4.ip_forward=1 (persist it in /etc/sysctl.d/99-tunnelworks.conf)',
    );
  } else if (ipv6Forward !== '1') {
    add('forwarding', 'IP forwarding', 'warn', 'IPv4 is on but IPv6 forwarding is off', 'disable IPv6 in client AllowedIPs or enable forwarding');
  } else {
    add('forwarding', 'IP forwarding', 'ok', 'IPv4 and IPv6 forwarding enabled');
  }

  const wan = server.wanInterface || 'eth0';
  if (!linux) {
    add('wan', 'NAT interface', 'skip', 'not checked on this platform');
  } else if (await probe.exists(`/sys/class/net/${wan}`)) {
    add('wan', 'NAT interface', 'ok', `${wan} exists`);
  } else {
    add(
      'wan',
      'NAT interface',
      'fail',
      `${wan} does not exist, the MASQUERADE rule would fail`,
      'set "WAN interface" to the device from `ip route show default`',
    );
  }

  const nat = await probe.run('iptables', ['-t', 'nat', '-L', 'POSTROUTING', '-n']);
  if (!linux) add('nat', 'iptables NAT', 'skip', 'not checked on this platform');
  else if (nat.ok) add('nat', 'iptables NAT', 'ok', 'nat table is readable');
  else {
    add(
      'nat',
      'iptables NAT',
      'fail',
      'the NAT table cannot be read, so PostUp rules will fail',
      'install iptables and run the panel as root',
    );
  }

  const udp = await probe.listen('udp');
  const udpOwner = udp.find((socket) => socket.port === listenPort);
  if (!linux) {
    add('udp-port', `UDP ${listenPort}`, 'skip', 'not checked on this platform');
  } else if (!udpOwner) {
    add('udp-port', `UDP ${listenPort}`, 'ok', 'free; WireGuard will bind it');
  } else if (!udpOwner.process || /^(wg|awg|wireguard)$/i.test(udpOwner.process)) {
    add('udp-port', `UDP ${listenPort}`, 'ok', `already bound by ${udpOwner.process || 'the kernel'}`);
  } else {
    add(
      'udp-port',
      `UDP ${listenPort}`,
      'fail',
      `port is used by ${udpOwner.process}`,
      'stop that service or change the WireGuard listen port',
    );
  }

  if (wss) {
    const wstunnel = await probe.run('wstunnel', ['--version']);
    add(
      'wstunnel',
      'wstunnel server',
      wstunnel.ok ? 'ok' : 'warn',
      wstunnel.ok ? wstunnel.stdout.split('\n')[0] || 'installed' : 'wstunnel is not installed',
      'sudo bash deploy/setup-wstunnel.sh <secret path>',
    );
    const tcp = await probe.listen('tcp');
    const tls = tcp.find((socket) => socket.port === transport.ws.port);
    add(
      'tls-port',
      `TCP ${transport.ws.port}`,
      tls ? 'ok' : 'warn',
      tls ? `listening (${tls.process || 'kernel'})` : 'nothing listens on the public TLS port yet',
      'start nginx/Caddy with the certificate, then proxy the secret path to wstunnel',
    );
    add(
      'wss-udp',
      'UDP exposure',
      'warn',
      `WSS still needs UDP ${listenPort} locally, but it should not be reachable from the internet`,
      `sudo ufw deny ${listenPort}/udp; sudo ufw allow ${transport.ws.port}/tcp`,
    );
  }

  const configDir = dirname(config.wgConfigPath);
  if (!linux) {
    add('config-dir', 'Config directory', 'skip', 'not checked on this platform');
  } else if (await probe.writable(configDir)) {
    add('config-dir', 'Config directory', 'ok', `${configDir} is writable`);
  } else {
    add(
      'config-dir',
      'Config directory',
      'fail',
      `${configDir} is missing or not writable`,
      'sudo install -d -m 700 /etc/wireguard && chown root:root /etc/wireguard',
    );
  }

  if (!ctx.hasPassword) {
    add('admin', 'Admin password', 'fail', 'no admin password is set', 'npm run init -- --password <long-password>');
  } else {
    add('admin', 'Admin password', 'ok', `set; database initialized in ${config.dataDir}`);
  }

  const endpoint = server.endpointHost.trim();
  if (!endpoint) {
    add(
      'endpoint',
      'Public endpoint',
      'warn',
      'no public endpoint set, generated configs say YOUR_SERVER_IP',
      'Server -> set the public IP or hostname',
    );
  } else if (isIP(endpoint) || (await probe.resolveHost(endpoint))) {
    add('endpoint', 'Public endpoint', 'ok', endpoint);
  } else {
    add('endpoint', 'Public endpoint', 'warn', `${endpoint} does not resolve`, 'fix DNS or set an IP address');
  }

  const ufw = await probe.run('ufw', ['status']);
  if (!linux) {
    add('firewall', 'Host firewall', 'skip', 'not checked on this platform');
  } else if (!ufw.ok) {
    add('firewall', 'Host firewall', 'skip', 'ufw is not available', 'open the ports in your provider firewall instead');
  } else if (!/Status:\s*active/i.test(ufw.stdout)) {
    add('firewall', 'Host firewall', 'ok', 'ufw is installed but inactive');
  } else {
    const needed = wss ? `${transport.ws.port}/tcp` : `${listenPort}/udp`;
    add(
      'firewall',
      'Host firewall',
      ufw.stdout.includes(needed) ? 'ok' : 'warn',
      ufw.stdout.includes(needed) ? `${needed} is allowed` : `${needed} is not allowed in ufw`,
      `sudo ufw allow ${needed}`,
    );
  }

  add(
    'reachability',
    'External reachability',
    'warn',
    'cannot be verified from the server itself',
    wss
      ? `allow ${transport.ws.port}/tcp inbound in the provider firewall and point ${transport.ws.host} at this server`
      : `allow ${listenPort}/udp inbound in the provider firewall, then check a client handshake`,
  );

  return {
    mode: ctx.config.mode,
    transport: transport.kind,
    interface: ctx.config.wgInterface,
    checks,
    failures: checks.filter((check) => check.status === 'fail').length,
    warnings: checks.filter((check) => check.status === 'warn').length,
  };
}

const LABEL: Record<CheckStatus, string> = { ok: 'OK', warn: 'WARN', fail: 'FAIL', skip: 'SKIP' };

export function formatReport(report: DoctorReport): string {
  const lines = [
    `TunnelWorks doctor — mode ${report.mode}, transport ${report.transport}, interface ${report.interface}`,
    '',
  ];
  for (const check of report.checks) {
    lines.push(`${LABEL[check.status].padEnd(4)}  ${check.title}: ${check.detail}`);
    if (check.hint) lines.push(`      → ${check.hint}`);
  }
  lines.push('');
  if (report.failures === 0) {
    lines.push(`No blocking problems found${report.warnings ? ` (${report.warnings} warning(s))` : ''}.`);
  } else {
    lines.push(`${report.failures} check(s) failed, ${report.warnings} warning(s) — fix failures before TW_MODE=live.`);
  }
  return lines.join('\n');
}
