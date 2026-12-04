import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export interface HostFacts {
  wanInterface: string | null;
  publicIp: string | null;
}

async function defaultInterface(): Promise<string | null> {
  try {
    const { stdout } = await exec('ip', ['route', 'show', 'default'], { timeout: 4000 });
    const match = /dev\s+(\S+)/.exec(stdout);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

async function publicAddress(): Promise<string | null> {
  const services = ['https://api.ipify.org', 'https://ifconfig.me/ip'];
  for (const url of services) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) continue;
      const text = (await response.text()).trim();
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(text) || text.includes(':')) return text;
    } catch {
      // try the next service
    }
  }
  return null;
}

export async function loadHostFacts(fallbackInterface: string): Promise<HostFacts> {
  const detected = await defaultInterface();
  let wanInterface = fallbackInterface || 'eth0';
  if (detected) {
    wanInterface = detected;
    try {
      await fs.access('/sys/class/net/' + detected);
    } catch {
      // keep the detected name anyway
    }
  }
  return { wanInterface, publicIp: await publicAddress() };
}
