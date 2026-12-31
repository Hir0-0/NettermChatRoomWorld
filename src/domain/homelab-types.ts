/**
 * Entidades puras de domínio e funções determinísticas do Laboratório Doméstico (HomeLab).
 * ZERO I/O: apenas tipos, classificação de dispositivos, validação de escopo LAN e parsers de tabela ARP/rotas.
 */

export type HomelabDeviceKind = 'router' | 'camera' | 'notebook' | 'server' | 'iot' | 'unknown';
export type HomelabDeviceStatus = 'online' | 'offline' | 'unknown';
export type HomelabDiscoverySource = 'manual' | 'arp' | 'gateway' | 'probe';
export type HomelabCameraProtocol = 'mjpeg' | 'snapshot-http' | 'rtsp';

export interface HomelabDevice {
  readonly id: string;
  readonly name: string;
  readonly host: string;
  readonly kind: HomelabDeviceKind;
  readonly port?: number;
  readonly mac?: string;
  readonly notes?: string;
  readonly status: HomelabDeviceStatus;
  readonly latencyMs: number | null;
  readonly openPorts: readonly number[];
  readonly lastSeenAt?: string;
  readonly discoveredVia: HomelabDiscoverySource;
  readonly pinned?: boolean;
}

export interface HomelabCamera {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly protocol: HomelabCameraProtocol;
  readonly location?: string;
  readonly status: HomelabDeviceStatus;
  readonly requiresSidecar: boolean;
  readonly lastCheckedAt?: string;
  readonly lastError?: string;
}

export interface HomelabRouterInfo {
  readonly gatewayIp: string | null;
  readonly interfaceName: string | null;
  readonly localIp: string;
  readonly subnetCidr: string | null;
  readonly adminUrl: string | null;
  readonly reachable: boolean;
  readonly latencyMs: number | null;
}

export interface HomelabSidecarStatus {
  readonly configuredUrl: string | null;
  readonly online: boolean;
  readonly version?: string;
  readonly ffmpegAvailable?: boolean;
  readonly message: string;
}

export interface HomelabOverviewSnapshot {
  readonly generatedAt: string;
  readonly localHostName: string;
  readonly router: HomelabRouterInfo;
  readonly sidecar: HomelabSidecarStatus;
  readonly devices: readonly HomelabDevice[];
  readonly cameras: readonly HomelabCamera[];
  readonly totalOnline: number;
}

export interface HomelabHostProbeResult {
  readonly host: string;
  readonly reachable: boolean;
  readonly latencyMs: number | null;
  readonly openPorts: readonly number[];
  readonly guessedKind: HomelabDeviceKind;
  readonly checkedAt: string;
}

export const DEFAULT_HOMELAB_PROBE_PORTS: readonly number[] = [22, 80, 443, 554, 3000, 8080, 8443];

/**
 * Garante que operações de rede do HomeLab (scanner, probe, proxy de snapshot de câmera)
 * fiquem restritas a hosts privados da LAN (RFC1918, loopback, link-local, Tailscale/CGNAT 100.64/10 ou `.local`).
 * Evita abuso/SSRF contra hosts públicos arbitrários.
 */
export function isPrivateOrLocalHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host === '::1' || host.endsWith('.local') || host.endsWith('.lan')) {
    return true;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ipv4Match) return false;

  const octets = ipv4Match.slice(1).map((n) => Number.parseInt(n, 10));
  if (octets.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;

  const [a, b] = octets;
  if (a === undefined || b === undefined) return false;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 169 && b === 254) return true; // Link-local 169.254.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale 100.64.0.0/10
  if (a === 25) return true; // Hamachi 25.0.0.0/8
  return false;
}

/**
 * Classifica o protocolo de uma câmera IP a partir da URL informada.
 */
export function detectCameraProtocol(rawUrl: string): HomelabCameraProtocol | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'rtsp:' || proto === 'rtsps:') return 'rtsp';
    if (proto === 'http:' || proto === 'https:') {
      const lower = `${parsed.pathname}${parsed.search}`.toLowerCase();
      if (lower.includes('mjpeg') || lower.includes('mjpg') || lower.includes('video')) {
        return 'mjpeg';
      }
      return 'snapshot-http';
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Infere o tipo de dispositivo na rede local a partir das portas abertas ou papel de gateway.
 */
export function guessDeviceKind(input: {
  openPorts?: readonly number[];
  name?: string;
  isGateway?: boolean;
}): HomelabDeviceKind {
  if (input.isGateway) return 'router';
  const ports = new Set(input.openPorts ?? []);
  const lowerName = (input.name ?? '').toLowerCase();

  if (ports.has(554) || lowerName.includes('cam') || lowerName.includes('rtsp')) {
    return 'camera';
  }
  if (lowerName.includes('router') || lowerName.includes('roteador') || lowerName.includes('gateway')) {
    return 'router';
  }
  if (lowerName.includes('note') || lowerName.includes('laptop') || lowerName.includes('macbook')) {
    return 'notebook';
  }
  if (ports.has(22) || ports.has(3000) || ports.has(8080) || ports.has(8443)) {
    return 'server';
  }
  if (ports.has(80) || ports.has(443)) {
    return 'iot';
  }
  return 'unknown';
}

export interface ParsedArpNeighbor {
  readonly ip: string;
  readonly mac?: string;
  readonly iface?: string;
}

/**
 * Parser puro para saída de tabela ARP em Linux (`/proc/net/arp`, `ip neigh`) e Windows (`arp -a`).
 */
export function parseArpTable(raw: string): readonly ParsedArpNeighbor[] {
  const seen = new Map<string, ParsedArpNeighbor>();
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Ignora cabeçalhos
    if (trimmed.startsWith('IP address') || trimmed.startsWith('Interface:')) continue;

    // Extrai primeiro IPv4 válido da linha
    const ipMatch = /\b((?:\d{1,3}\.){3}\d{1,3})\b/.exec(trimmed);
    const ip = ipMatch?.[1];
    if (!ip) continue;
    if (!isPrivateOrLocalHost(ip) || ip.endsWith('.255') || ip.startsWith('224.') || ip.startsWith('239.')) {
      continue;
    }

    // Ignora entradas explicitamente incompletas/falhas
    const upper = trimmed.toUpperCase();
    if (upper.includes('FAILED') || upper.includes('INCOMPLETE')) continue;

    // Extrai MAC (Linux `aa:bb:cc:dd:ee:ff` ou Windows `aa-bb-cc-dd-ee-ff`)
    const macMatch = /\b([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})\b/i.exec(trimmed);
    const rawMac = macMatch?.[1];
    const mac = rawMac ? rawMac.replace(/-/g, ':').toLowerCase() : undefined;
    if (mac === '00:00:00:00:00:00' || mac === 'ff:ff:ff:ff:ff:ff') continue;

    // Interface opcional (`dev eth0` ou última coluna de `/proc/net/arp`)
    let iface: string | undefined;
    const devMatch = /\bdev\s+([^\s]+)/.exec(trimmed);
    if (devMatch?.[1]) {
      iface = devMatch[1];
    } else {
      const cols = trimmed.split(/\s+/);
      const col1 = cols[1];
      if (cols.length >= 6 && col1 && /^0x[0-9a-f]+$/i.test(col1)) {
        iface = cols[5];
      }
    }

    if (!seen.has(ip)) {
      seen.set(ip, { ip, mac, iface });
    }
  }

  return Array.from(seen.values());
}

/**
 * Parser puro para descobrir o gateway padrão (roteador) a partir de `/proc/net/route` (Linux)
 * ou saída textual de `ip route` / `route print`.
 */
export function parseDefaultGateway(raw: string): { gatewayIp: string; iface: string | null } | null {
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Formato `ip route`: "default via 192.168.1.1 dev wlan0 ..."
    const ipRouteMatch = /^default\s+via\s+((?:\d{1,3}\.){3}\d{1,3})(?:\s+dev\s+([^\s]+))?/i.exec(trimmed);
    const routeGw = ipRouteMatch?.[1];
    if (routeGw && isPrivateOrLocalHost(routeGw)) {
      return { gatewayIp: routeGw, iface: ipRouteMatch[2] ?? null };
    }

    // Formato `/proc/net/route`: "eth0 00000000 0101A8C0 0003 ..." (hex little-endian em x86/ARM)
    const procCols = trimmed.split(/\s+/);
    const ifaceCol = procCols[0];
    const destCol = procCols[1];
    const gwHex = procCols[2];
    if (procCols.length >= 3 && ifaceCol && destCol === '00000000' && gwHex && /^[0-9A-Fa-f]{8}$/.test(gwHex)) {
      const b0 = Number.parseInt(gwHex.slice(6, 8), 16);
      const b1 = Number.parseInt(gwHex.slice(4, 6), 16);
      const b2 = Number.parseInt(gwHex.slice(2, 4), 16);
      const b3 = Number.parseInt(gwHex.slice(0, 2), 16);
      const ip = `${b0}.${b1}.${b2}.${b3}`;
      if (isPrivateOrLocalHost(ip)) {
        return { gatewayIp: ip, iface: ifaceCol };
      }
    }

    // Formato Windows `route print`: "0.0.0.0 0.0.0.0 192.168.0.1 192.168.0.15 25"
    const winMatch = /^0\.0\.0\.0\s+0\.0\.0\.0\s+((?:\d{1,3}\.){3}\d{1,3})\b/.exec(trimmed);
    const winGw = winMatch?.[1];
    if (winGw && isPrivateOrLocalHost(winGw)) {
      return { gatewayIp: winGw, iface: null };
    }
  }

  return null;
}
