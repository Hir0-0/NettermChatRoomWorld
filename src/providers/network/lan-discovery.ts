/**
 * REA Network Provider: Local LAN / Wi-Fi IPv4 Auto-Discovery.
 * Inspects OS network interfaces to find the best LAN IPv4 address for
 * connecting smartphones and other devices on the same Wi-Fi/Ethernet network.
 */

import os from 'node:os';

export interface LanInterfaceInfo {
  readonly name: string;
  readonly address: string;
  readonly netmask: string;
  readonly priority: number;
  readonly kind: 'wifi' | 'ethernet' | 'vpn' | 'other';
}

export interface LanDiscoverySnapshot {
  readonly bindHost: string;
  readonly port: number;
  readonly primaryIp: string;
  readonly lanUrl: string;
  readonly localUrl: string;
  readonly interfaces: readonly LanInterfaceInfo[];
}

function classifyInterface(name: string, address: string): {
  kind: LanInterfaceInfo['kind'];
  priority: number;
} {
  const lower = name.toLowerCase();

  // Virtual / container / loopback-like adapters get lower priority
  const isVirtual =
    lower.includes('docker') ||
    lower.includes('veth') ||
    lower.includes('br-') ||
    lower.includes('virbr') ||
    lower.includes('wsl') ||
    lower.includes('vbox') ||
    lower.includes('vmnet') ||
    lower.includes('hyper-v') ||
    lower.includes('loopback');

  const isVpn =
    lower.includes('hamachi') ||
    lower.includes('tailscale') ||
    lower.includes('zerotier') ||
    lower.includes('tun') ||
    lower.includes('tap') ||
    lower.includes('wg') ||
    address.startsWith('25.');

  const isWifi =
    lower.includes('wi-fi') ||
    lower.includes('wifi') ||
    lower.includes('wlan') ||
    lower.includes('wlp') ||
    lower === 'en0';

  const isEthernet =
    lower.includes('eth') ||
    lower.includes('enp') ||
    lower.includes('eno') ||
    lower.includes('ethernet') ||
    lower === 'en1';

  const isPrivateLan =
    address.startsWith('192.168.') ||
    address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(address);

  let priority = 10;
  let kind: LanInterfaceInfo['kind'] = 'other';

  if (isWifi) {
    kind = 'wifi';
    priority = 100;
  } else if (isEthernet) {
    kind = 'ethernet';
    priority = 85;
  } else if (isVpn) {
    kind = 'vpn';
    priority = 40;
  }

  if (isPrivateLan) priority += 20;
  if (address.startsWith('192.168.')) priority += 10;
  if (isVirtual) priority -= 60;

  return { kind, priority };
}

export function detectLocalIpv4Interfaces(
  rawInterfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): LanInterfaceInfo[] {
  const results: LanInterfaceInfo[] = [];
  const seen = new Set<string>();

  for (const [name, entries] of Object.entries(rawInterfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      const family = String(entry.family);
      if (family !== 'IPv4' && family !== '4') continue;
      if (entry.internal) continue;
      if (!entry.address || entry.address.startsWith('169.254.')) continue;
      if (seen.has(entry.address)) continue;
      seen.add(entry.address);

      const { kind, priority } = classifyInterface(name, entry.address);
      results.push({
        name,
        address: entry.address,
        netmask: entry.netmask || '255.255.255.0',
        priority,
        kind,
      });
    }
  }

  results.sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  return results;
}

export function buildLanDiscoverySnapshot(options: {
  bindHost: string;
  port: number;
  selectedIp?: string;
  rawInterfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
}): LanDiscoverySnapshot {
  const interfaces = detectLocalIpv4Interfaces(options.rawInterfaces);
  const validSelected =
    options.selectedIp &&
    (options.selectedIp === '127.0.0.1' ||
      interfaces.some((item) => item.address === options.selectedIp))
      ? options.selectedIp
      : undefined;

  const primaryIp =
    validSelected ??
    (options.bindHost !== '0.0.0.0' && options.bindHost !== '::'
      ? options.bindHost
      : interfaces[0]?.address ?? '127.0.0.1');

  return {
    bindHost: options.bindHost,
    port: options.port,
    primaryIp,
    lanUrl: `http://${primaryIp}:${options.port}`,
    localUrl: `http://127.0.0.1:${options.port}`,
    interfaces,
  };
}
