import { randomBytes } from 'node:crypto';
import { loadConfig } from './config.js';
import { Db } from './db.js';
import { Auth } from './auth.js';
import { Wireguard } from './wireguard.js';
import { renderServerConfig } from './wireguard.js';
import { loadHostFacts } from './hostinfo.js';
import { loadTransport } from './transport.js';
import { formatReport, runDoctor } from './doctor.js';

function usage(): void {
  console.log(`TunnelWorks admin CLI

Usage: node dist/cli.js <command> [options]

Commands:
  init [--password <pw>]   create the database, server keys and the admin password
  apply                    render configs and load them into WireGuard
  down                     bring the WireGuard interface down
  status                   show interface and peer status
  show                     print the generated server config
  doctor [--json]          check live-mode prerequisites (wg/awg, forwarding, NAT, UDP)
  peers                    list peers
  export                   print a JSON backup on stdout
  password <new-pw>        replace the admin password

Options:
  --password <pw>          admin password for init (or TW_ADMIN_PASSWORD)
  --data <dir>             override TW_DATA_DIR

Environment:
  TW_MODE=live|dry         dry (default) only renders files, live touches WireGuard
  TW_WG_INTERFACE          interface name, default wg0
  TW_WG_CONFIG             server config path, default /etc/wireguard/wg0.conf
  TW_PORT, TW_HOST         panel bind address
`);
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  return args[index + 1];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0];
  const dataOverride = flag(args, '--data');
  if (dataOverride) process.env.TW_DATA_DIR = dataOverride;

  const config = loadConfig();
  const db = new Db(config);
  const auth = new Auth(db, config);
  const wg = new Wireguard(config, db);

  switch (command) {
    case 'init': {
      const password = flag(args, '--password') ?? process.env.TW_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
      auth.setPassword(password);
      const server = db.getServer();
      const facts = await loadHostFacts(server.wanInterface);
      if (facts.publicIp && !server.endpointHost) {
        db.updateServer({ endpointHost: facts.publicIp });
      }
      db.audit('install', 'server initialized', 'cli', 'cli');
      console.log('TunnelWorks initialized');
      console.log(`  data dir        ${config.dataDir}`);
      console.log(`  mode            ${config.mode}`);
      console.log(`  interface       ${config.wgInterface}`);
      console.log(`  public key      ${server.publicKey}`);
      console.log(`  listen port     ${server.listenPort}`);
      if (facts.publicIp) console.log(`  detected IP     ${facts.publicIp}`);
      if (facts.wanInterface) console.log(`  wan interface   ${facts.wanInterface}`);
      console.log(`  admin password  ${flag(args, '--password') || process.env.TW_ADMIN_PASSWORD ? '(from arguments/env)' : password}`);
      console.log('');
      console.log('Next steps:');
      console.log('  1. npm run build && npm start   (panel on http://127.0.0.1:8787)');
      console.log('  2. TW_MODE=live npm run apply   (load peers into WireGuard)');
      console.log('  3. open the panel, add a peer and scan its QR code');
      break;
    }
    case 'doctor': {
      const report = await runDoctor({
        config,
        transport: loadTransport(db),
        server: db.getServer(),
        hasPassword: auth.hasPassword(),
      });
      console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report));
      if (report.failures > 0) process.exitCode = 1;
      break;
    }
    case 'apply': {
      const result = await wg.apply();
      console.log(result.output);
      console.log(`config: ${result.configPath} (${result.peerCount} active peer(s), ${result.mode} mode)`);
      break;
    }
    case 'down': {
      const result = await wg.down();
      console.log(result.output);
      if (!result.ok) process.exitCode = 1;
      break;
    }
    case 'status': {
      const status = await wg.status();
      console.log(`mode: ${config.mode}`);
      console.log(`available: ${status.available}  running: ${status.running}  version: ${status.toolVersion ?? '-'}`);
      if (status.error) console.log(`note: ${status.error}`);
      for (const peer of status.peers) {
        console.log(
          `  ${peer.publicKey.slice(0, 12)}…  ${peer.endpoint || 'never'}  rx=${peer.rxBytes}  tx=${peer.txBytes}`,
        );
      }
      break;
    }
    case 'show': {
      console.log(renderServerConfig(db.getServer(), db.listPeers(), config, loadTransport(db)));
      break;
    }
    case 'peers': {
      const peers = db.listPeers();
      if (peers.length === 0) console.log('no peers yet');
      for (const peer of peers) {
        const state = peer.enabled ? 'enabled ' : 'disabled';
        console.log(`${peer.name.padEnd(20)} ${peer.addressV4.padEnd(12)} ${state} ${peer.publicKey.slice(0, 12)}…`);
      }
      break;
    }
    case 'export': {
      console.log(JSON.stringify(db.exportAll(), null, 2));
      break;
    }
    case 'password': {
      const next = args[1];
      if (!next) {
        console.error('usage: cli.js password <new-password>');
        process.exitCode = 1;
        break;
      }
      auth.setPassword(next);
      console.log('admin password updated, all sessions invalidated');
      break;
    }
    case undefined:
    case 'help':
    case '--help':
      usage();
      break;
    default:
      console.error(`unknown command: ${command}`);
      usage();
      process.exitCode = 1;
  }
  db.close();
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
