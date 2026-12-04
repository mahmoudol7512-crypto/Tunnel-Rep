/** Minimal address helpers: the panel only deals with /24-ish IPv4 and /64 IPv6 pools. */

export function parseIpv4(address: string): number[] | null {
  const parts = address.trim().split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  return octets;
}

/** "10.8.0.1/24" -> [10, 8, 0] */
export function ipv4Network(cidr: string): number[] | null {
  const [address] = cidr.split('/');
  const octets = parseIpv4(address ?? '');
  if (!octets) return null;
  return [octets[0]!, octets[1]!, octets[2]!];
}

export function ipv4Host(network: number[], host: number): string {
  return `${network[0]}.${network[1]}.${network[2]}.${host}`;
}

export function ipv4InCidr(address: string, cidr: string): boolean {
  const octets = parseIpv4(address);
  const network = ipv4Network(cidr);
  if (!octets || !network) return false;
  return octets[0] === network[0] && octets[1] === network[1] && octets[2] === network[2];
}

export function expandIpv6(address: string): string[] {
  const trimmed = address.split('/')[0] ?? '';
  const [head, tail = ''] = trimmed.split('::');
  const headGroups = head ? head.split(':').filter(Boolean) : [];
  const tailGroups = tail ? tail.split(':').filter(Boolean) : [];
  const missing = trimmed.includes('::') ? 8 - headGroups.length - tailGroups.length : 0;
  const groups = [...headGroups, ...Array.from({ length: Math.max(missing, 0) }, () => '0'), ...tailGroups];
  return groups.slice(0, 8);
}

function prefix4(cidr: string): string[] | null {
  const [address] = cidr.split('/');
  if (!address || !address.includes(':')) return null;
  const groups = expandIpv6(address);
  return groups.length >= 4 ? groups.slice(0, 4) : null;
}

/** "fd00:8::1/64" -> "fd00:8::" so host numbers can be appended cleanly. */
export function ipv6Base(cidr: string): string | null {
  const groups = prefix4(cidr);
  if (!groups) return null;
  let last = 3;
  while (last > 0 && (groups[last] === '0' || groups[last] === '0000')) last -= 1;
  return `${groups.slice(0, last + 1).join(':')}::`;
}

export function ipv6Host(base: string, host: number): string {
  return `${base}${host.toString(16)}`;
}

export function ipv6InCidr(address: string, cidr: string): boolean {
  const groups = prefix4(cidr);
  if (!groups) return false;
  return expandIpv6(address).slice(0, 4).join(':') === groups.join(':');
}
