import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../config.js';
import { Db } from '../db.js';
import { DEFAULT_TRANSPORT, mergeTransport, type TransportConfig } from '../transport.js';
import { formatReport, runDoctor, type DoctorProbe } from '../doctor.js';

function makeProbe(overrides: Partial<DoctorProbe> = {}): DoctorProbe {
  const base: DoctorProbe = {
    platform: () => 'linux',
    uid: () => 0,
    exists: async () => true,
    writable: async () => true,
    readText: async (path) => (path.includes('ip_forward') || path.includes('forwarding') ? '1' : null),
    run: async (command, args) => {
      const line = `${command} ${args.join(' ')}`;
      const ok = (stdout: string) => ({ ok: true, stdout, stderr: '' });
      if (line === 'wg --version') return ok('wireguard-tools v1.0.20210914');
      if (line === 'awg --version') return ok('amneziawg-tools v1.0');
      if (line.startsWith('sh -c command -v')) return ok('/usr/bin/tool');
      if (line.startsWith('iptables ')) return ok('');
      if (line === 'ufw status') return ok('Status: active\n\n51820/udp ALLOW Anywhere');
      if (line.startsWith('wstunnel ')) return ok('wstunnel 10.1.0');
      return { ok: false, stdout: '', stderr: 'not found' };
    },
    resolveHost: async () => true,
    listen: async () => [],
  };
  return { ...base, ...overrides };
}

function context(options: { mode?: 'live' | 'dry'; transport?: TransportConfig; hasPassword?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tw-doctor-'));
  const config = loadConfig({ dataDir: dir, dbPath: join(dir, 'doctor.db'), mode: options.mode ?? 'live' });
  const db = new Db(config);
  db.updateServer({ wanInterface: 'eth0', endpointHost: '203.0.113.9', listenPort: 51820 });
  return {
    ctx: {
      config,
      transport: options.transport ?? DEFAULT_TRANSPORT,
      server: db.getServer(),
      hasPassword: options.hasPassword ?? true,
    },
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function status(report: Awaited<ReturnType<typeof runDoctor>>, id: string): string {
  return report.checks.find((check) => check.id === id)?.status ?? 'missing';
}

test('a healthy live host passes every blocking check', async () => {
  const { ctx, cleanup } = context();
  try {
    const report = await runDoctor(ctx, makeProbe());
    assert.equal(report.failures, 0);
    for (const id of ['mode', 'platform', 'privileges', 'tools', 'kernel', 'forwarding', 'wan', 'nat', 'udp-port']) {
      assert.equal(status(report, id), 'ok', `${id} should be ok`);
    }
    assert.equal(status(report, 'reachability'), 'warn');
    assert.match(formatReport(report), /No blocking problems/);
  } finally {
    cleanup();
  }
});

test('dry mode warns but still checks the live prerequisites', async () => {
  const { ctx, cleanup } = context({ mode: 'dry' });
  try {
    const report = await runDoctor(ctx, makeProbe());
    assert.equal(status(report, 'mode'), 'warn');
    assert.equal(status(report, 'tools'), 'ok');
    assert.equal(report.failures, 0);
  } finally {
    cleanup();
  }
});

test('missing tools, forwarding and NAT interface are failures with hints', async () => {
  const { ctx, cleanup } = context();
  try {
    const probe = makeProbe({
      exists: async (path) => !path.includes('/sys/class/net/eth0'),
      readText: async (path) => (path.includes('ip_forward') ? '0' : '1'),
    });
    const baseRun = probe.run;
    probe.run = async (command, args) => {
      if (command === 'wg' && args[0] === '--version') return { ok: false, stdout: '', stderr: 'not found' };
      return baseRun(command, args);
    };

    const report = await runDoctor(ctx, probe);
    assert.equal(status(report, 'tools'), 'fail');
    assert.equal(status(report, 'forwarding'), 'fail');
    assert.equal(status(report, 'wan'), 'fail');
    assert.ok(report.failures >= 3);
    assert.ok(report.checks.filter((check) => check.status === 'fail').every((check) => check.hint));
    assert.match(formatReport(report), /fix failures before TW_MODE=live/);
  } finally {
    cleanup();
  }
});

test('a UDP port owned by another process is reported', async () => {
  const { ctx, cleanup } = context();
  try {
    const probe = makeProbe({
      listen: async (protocol) => (protocol === 'udp' ? [{ port: 51820, process: 'nginx' }] : []),
    });
    const report = await runDoctor(ctx, probe);
    assert.equal(status(report, 'udp-port'), 'fail');
    assert.match(report.checks.find((check) => check.id === 'udp-port')!.detail, /nginx/);
  } finally {
    cleanup();
  }
});

test('WSS expects wstunnel and a TLS listener; AmneziaWG uses awg and its module', async () => {
  const wss = mergeTransport(DEFAULT_TRANSPORT, {
    kind: 'wss',
    ws: { host: 'vpn.example.com', pathSecret: 'secret-path-123' },
  });
  const wssFixture = context({ transport: wss });
  try {
    const probe = makeProbe();
    const baseRun = probe.run;
    probe.run = async (command, args) => {
      if (command === 'wstunnel') return { ok: false, stdout: '', stderr: 'not found' };
      return baseRun(command, args);
    };
    const report = await runDoctor(wssFixture.ctx, probe);
    assert.equal(status(report, 'wstunnel'), 'warn');
    assert.equal(status(report, 'tls-port'), 'warn');
    assert.equal(status(report, 'wss-udp'), 'warn');
  } finally {
    wssFixture.cleanup();
  }

  const amnezia = mergeTransport(DEFAULT_TRANSPORT, { kind: 'amneziawg' });
  const awgFixture = context({ transport: amnezia });
  try {
    const probe = makeProbe({
      exists: async (path) => path !== '/sys/module/wireguard',
    });
    const baseRun = probe.run;
    probe.run = async (command, args) => {
      if (command === 'wg') return { ok: false, stdout: '', stderr: 'not found' };
      return baseRun(command, args);
    };
    const report = await runDoctor(awgFixture.ctx, probe);
    assert.equal(status(report, 'tools'), 'ok');
    assert.equal(status(report, 'kernel'), 'ok');
    assert.equal(report.failures, 0);
  } finally {
    awgFixture.cleanup();
  }
});
