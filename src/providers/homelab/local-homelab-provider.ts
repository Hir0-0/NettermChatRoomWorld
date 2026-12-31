/**
 * REA Provider: Laboratório Doméstico (HomeLab) — ZERO dependências npm externas.
 *
 * Recursos:
 * - Detecção automática de roteador/gateway padrão (Linux /proc/net/route, ip route, Windows route print).
 * - Descoberta passiva + ativa na LAN via tabela ARP (/proc/net/arp ou arp -a) e probe TCP rápido.
 * - Inventário local persistente (.netterm-chat/homelab.json) de dispositivos (notebooks, servidores, roteadores, IoT) e câmeras IP.
 * - Visualização de câmeras IP HTTP/Snapshot e MJPEG (extração segura do primeiro frame JPEG) diretamente no Node.
 * - Suporte a câmeras RTSP via sidecar Python opcional (scripts/homelab-camera-sidecar.py) com degradação limpa quando desligado.
 */

import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  AddHomelabCameraRequest,
  AddHomelabDeviceRequest,
  ConfigureSidecarRequest,
  ProbeHostRequest,
} from '../../contracts/homelab-contract.js';
import {
  DEFAULT_HOMELAB_PROBE_PORTS,
  guessDeviceKind,
  isPrivateOrLocalHost,
  parseArpTable,
  parseDefaultGateway,
  type HomelabCamera,
  type HomelabDevice,
  type HomelabHostProbeResult,
  type HomelabOverviewSnapshot,
  type HomelabRouterInfo,
  type HomelabSidecarStatus,
} from '../../domain/homelab-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { HomelabCameraSnapshotOutput, HomelabPort } from '../../ports/homelab-port.js';
import { buildLanDiscoverySnapshot } from '../network/lan-discovery.js';

const execFileAsync = promisify(execFile);
const DEFAULT_SIDECAR_URL = 'http://127.0.0.1:8787';
const MAX_CAMERA_SNAPSHOT_BYTES = 8 * 1024 * 1024; // 8 MiB

interface PersistedHomelabState {
  devices: HomelabDevice[];
  cameras: HomelabCamera[];
  sidecarUrl: string | null;
}

/**
 * Extrai o primeiro frame JPEG completo (`0xFF 0xD8` ... `0xFF 0xD9`) de um stream MJPEG multipart.
 */
function extractFirstJpegFrame(buf: Buffer): Buffer | null {
  const start = buf.indexOf(Buffer.from([0xff, 0xd8]));
  if (start === -1) return null;
  const end = buf.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
  if (end === -1) return null;
  return buf.subarray(start, end + 2);
}

/**
 * Executa um probe TCP leve (connect + close imediato) sem deixar sockets pendentes.
 */
function probeTcpPort(host: string, port: number, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (latency: number | null) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolve(latency);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Math.max(1, Date.now() - start)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));

    try {
      socket.connect(port, host);
    } catch {
      finish(null);
    }
  });
}

export class LocalHomelabProvider implements HomelabPort {
  private readonly storePath: string;
  private loaded = false;
  private devices = new Map<string, HomelabDevice>();
  private cameras = new Map<string, HomelabCamera>();
  private sidecarUrl: string | null;
  private lastRouter: HomelabRouterInfo | null = null;

  constructor(options: { storePath: string; initialSidecarUrl?: string | null }) {
    this.storePath = path.resolve(options.storePath);
    this.sidecarUrl =
      options.initialSidecarUrl !== undefined
        ? options.initialSidecarUrl
        : (process.env.ADAO_HOMELAB_SIDECAR_URL?.trim() || DEFAULT_SIDECAR_URL);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await fs.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedHomelabState>;
      if (Array.isArray(parsed.devices)) {
        for (const d of parsed.devices) {
          if (d?.id && d?.host && d?.name) {
            this.devices.set(d.id, { ...d, openPorts: Array.isArray(d.openPorts) ? d.openPorts : [] });
          }
        }
      }
      if (Array.isArray(parsed.cameras)) {
        for (const c of parsed.cameras) {
          if (c?.id && c?.url && c?.name) {
            this.cameras.set(c.id, c);
          }
        }
      }
      if (parsed.sidecarUrl === null || typeof parsed.sidecarUrl === 'string') {
        this.sidecarUrl = parsed.sidecarUrl;
      }
    } catch {
      // Primeiro boot sem homelab.json ainda — estado inicial vazio
    }
  }

  private async persist(): Promise<void> {
    const payload: PersistedHomelabState = {
      devices: Array.from(this.devices.values()).filter((d) => d.pinned || d.discoveredVia === 'manual'),
      cameras: Array.from(this.cameras.values()),
      sidecarUrl: this.sidecarUrl,
    };
    await fs.mkdir(path.dirname(this.storePath), { recursive: true });
    await fs.writeFile(this.storePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  private async detectDefaultGateway(): Promise<{ gatewayIp: string; iface: string | null } | null> {
    // 1. Linux nativo sem subprocesso: /proc/net/route
    try {
      const procRoute = await fs.readFile('/proc/net/route', 'utf8');
      const gw = parseDefaultGateway(procRoute);
      if (gw) return gw;
    } catch {
      // Não é Linux ou /proc indisponível
    }

    // 2. Fallback via comando do SO (ip route / route print)
    const commands: Array<[string, string[]]> =
      process.platform === 'win32'
        ? [['route', ['print', '0.0.0.0']]]
        : [
            ['ip', ['route', 'show', 'default']],
            ['route', ['-n']],
          ];

    for (const [cmd, args] of commands) {
      try {
        const { stdout } = await execFileAsync(cmd, args, { timeout: 1200 });
        const gw = parseDefaultGateway(stdout);
        if (gw) return gw;
      } catch {
        // Comando não instalado ou sem permissão
      }
    }
    return null;
  }

  private async readLocalArpNeighbors(): Promise<readonly { ip: string; mac?: string; iface?: string }[]> {
    // 1. Linux nativo: /proc/net/arp
    try {
      const procArp = await fs.readFile('/proc/net/arp', 'utf8');
      const parsed = parseArpTable(procArp);
      if (parsed.length > 0) return parsed;
    } catch {
      // Não disponível
    }

    // 2. Fallback multiplataforma: `ip neigh` ou `arp -a`
    const commands: Array<[string, string[]]> =
      process.platform === 'win32'
        ? [['arp', ['-a']]]
        : [
            ['ip', ['neigh']],
            ['arp', ['-a']],
          ];

    for (const [cmd, args] of commands) {
      try {
        const { stdout } = await execFileAsync(cmd, args, { timeout: 1500 });
        const parsed = parseArpTable(stdout);
        if (parsed.length > 0) return parsed;
      } catch {
        // Ignora erro
      }
    }
    return [];
  }

  private async buildRouterInfo(probeGateway: boolean): Promise<HomelabRouterInfo> {
    const lan = buildLanDiscoverySnapshot({ bindHost: '0.0.0.0', port: 3000 });
    const localIp = lan.primaryIp;
    const primaryIface = lan.interfaces[0];
    const subnetCidr = primaryIface ? `${primaryIface.address.split('.').slice(0, 3).join('.')}.0/24` : null;

    const gw = await this.detectDefaultGateway();
    if (!gw) {
      const info: HomelabRouterInfo = {
        gatewayIp: null,
        interfaceName: primaryIface?.name ?? null,
        localIp,
        subnetCidr,
        adminUrl: null,
        reachable: false,
        latencyMs: null,
      };
      this.lastRouter = info;
      return info;
    }

    let reachable = this.lastRouter?.gatewayIp === gw.gatewayIp ? this.lastRouter.reachable : false;
    let latencyMs = this.lastRouter?.gatewayIp === gw.gatewayIp ? this.lastRouter.latencyMs : null;

    if (probeGateway) {
      const p80 = await probeTcpPort(gw.gatewayIp, 80, 350);
      const p443 = p80 === null ? await probeTcpPort(gw.gatewayIp, 443, 350) : null;
      const p53 = p80 === null && p443 === null ? await probeTcpPort(gw.gatewayIp, 53, 350) : null;
      const best = p80 ?? p443 ?? p53;
      reachable = best !== null;
      latencyMs = best;
    }

    const info: HomelabRouterInfo = {
      gatewayIp: gw.gatewayIp,
      interfaceName: gw.iface ?? primaryIface?.name ?? null,
      localIp,
      subnetCidr,
      adminUrl: `http://${gw.gatewayIp}`,
      reachable,
      latencyMs,
    };
    this.lastRouter = info;
    return info;
  }

  async getSidecarStatus(): Promise<HomelabSidecarStatus> {
    await this.ensureLoaded();
    if (!this.sidecarUrl) {
      return {
        configuredUrl: null,
        online: false,
        message: 'Sidecar Python desativado. Câmeras HTTP/MJPEG funcionam nativamente; ative o sidecar para RTSP.',
      };
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 900);
    try {
      const res = await fetch(`${this.sidecarUrl}/health`, { signal: ctrl.signal });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          version?: string;
          ffmpeg?: boolean;
        };
        return {
          configuredUrl: this.sidecarUrl,
          online: true,
          version: typeof data.version === 'string' ? data.version : '1.0',
          ffmpegAvailable: Boolean(data.ffmpeg),
          message: data.ffmpeg
            ? 'Sidecar Python online com FFmpeg pronto para streams RTSP.'
            : 'Sidecar Python online (instale ffmpeg no host para transcodificar RTSP).',
        };
      }
    } catch {
      // Offline — degradação limpa esperada quando o sidecar não foi iniciado
    } finally {
      clearTimeout(timer);
    }

    return {
      configuredUrl: this.sidecarUrl,
      online: false,
      message:
        'Sidecar Python offline (opcional). Rode `python3 scripts/homelab-camera-sidecar.py` para habilitar câmeras RTSP.',
    };
  }

  async configureSidecar(
    req: ConfigureSidecarRequest,
  ): Promise<Result<HomelabSidecarStatus, DomainError>> {
    await this.ensureLoaded();
    this.sidecarUrl = req.url;
    await this.persist();
    const status = await this.getSidecarStatus();
    return ok(status);
  }

  async getOverview(): Promise<HomelabOverviewSnapshot> {
    await this.ensureLoaded();
    const [router, sidecar] = await Promise.all([
      this.buildRouterInfo(false),
      this.getSidecarStatus(),
    ]);

    const devices = Array.from(this.devices.values()).sort((a, b) => {
      if (a.kind === 'router' && b.kind !== 'router') return -1;
      if (b.kind === 'router' && a.kind !== 'router') return 1;
      return a.name.localeCompare(b.name);
    });
    const cameras = Array.from(this.cameras.values()).sort((a, b) => a.name.localeCompare(b.name));
    const totalOnline = devices.filter((d) => d.status === 'online').length;

    return {
      generatedAt: new Date().toISOString(),
      localHostName: os.hostname(),
      router,
      sidecar,
      devices,
      cameras,
      totalOnline,
    };
  }

  async probeHost(req: ProbeHostRequest): Promise<Result<HomelabHostProbeResult, DomainError>> {
    if (!isPrivateOrLocalHost(req.host)) {
      return err(domainError('VALIDATION_ERROR', 'Probe bloqueado fora da rede local/LAN.'));
    }

    const checks = await Promise.all(
      req.ports.map(async (port) => ({
        port,
        latency: await probeTcpPort(req.host, port, req.timeoutMs),
      })),
    );

    const open = checks.filter((c) => c.latency !== null);
    const openPorts = open.map((c) => c.port).sort((a, b) => a - b);
    const latencyMs = open.length > 0 ? Math.min(...open.map((c) => c.latency!)) : null;
    const reachable = open.length > 0;
    const checkedAt = new Date().toISOString();

    // Atualiza o dispositivo cadastrado se existir com o mesmo host
    await this.ensureLoaded();
    for (const [id, dev] of this.devices.entries()) {
      if (dev.host.toLowerCase() === req.host.toLowerCase()) {
        this.devices.set(id, {
          ...dev,
          status: reachable ? 'online' : 'offline',
          latencyMs,
          openPorts: openPorts.length > 0 ? openPorts : dev.openPorts,
          lastSeenAt: reachable ? checkedAt : dev.lastSeenAt,
        });
      }
    }

    return ok({
      host: req.host,
      reachable,
      latencyMs,
      openPorts,
      guessedKind: guessDeviceKind({ openPorts }),
      checkedAt,
    });
  }

  async discoverLanDevices(options?: {
    probeCommonPorts?: boolean;
  }): Promise<Result<HomelabOverviewSnapshot, DomainError>> {
    await this.ensureLoaded();
    const shouldProbe = options?.probeCommonPorts !== false;
    const router = await this.buildRouterInfo(shouldProbe);
    const neighbors = await this.readLocalArpNeighbors();
    const nowIso = new Date().toISOString();

    // Índice auxiliar por host para mesclar sem duplicar dispositivos cadastrados
    const byHost = new Map<string, HomelabDevice>();
    for (const d of this.devices.values()) {
      byHost.set(d.host.toLowerCase(), d);
    }

    // Garante o roteador/gateway na lista se detectado
    if (router.gatewayIp && !byHost.has(router.gatewayIp)) {
      const gwDev: HomelabDevice = {
        id: `gw_${router.gatewayIp.replace(/\./g, '_')}`,
        name: `Roteador / Gateway (${router.gatewayIp})`,
        host: router.gatewayIp,
        kind: 'router',
        port: 80,
        status: router.reachable ? 'online' : 'unknown',
        latencyMs: router.latencyMs,
        openPorts: router.reachable ? [80] : [],
        lastSeenAt: router.reachable ? nowIso : undefined,
        discoveredVia: 'gateway',
      };
      this.devices.set(gwDev.id, gwDev);
      byHost.set(router.gatewayIp, gwDev);
    }

    // Limita a 24 vizinhos ARP por varredura para manter resposta sub-segundo
    const batch = neighbors.slice(0, 24);
    await Promise.all(
      batch.map(async (nb) => {
        const existing = byHost.get(nb.ip);
        const isGw = router.gatewayIp === nb.ip;
        let openPorts: readonly number[] = existing?.openPorts ?? [];
        let latencyMs: number | null = existing?.latencyMs ?? null;
        let status: HomelabDevice['status'] = 'online'; // presente na tabela ARP ativa

        if (shouldProbe) {
          const portsToCheck = existing?.port
            ? Array.from(new Set([existing.port, ...DEFAULT_HOMELAB_PROBE_PORTS]))
            : DEFAULT_HOMELAB_PROBE_PORTS;
          const probe = await this.probeHost({
            host: nb.ip,
            ports: portsToCheck,
            timeoutMs: 280,
          });
          if (probe.ok) {
            openPorts = probe.value.openPorts;
            latencyMs = probe.value.latencyMs;
            status = probe.value.reachable ? 'online' : 'online';
          }
        }

        const kind =
          existing && existing.kind !== 'unknown'
            ? existing.kind
            : guessDeviceKind({ openPorts, isGateway: isGw });

        const id = existing?.id ?? `arp_${nb.ip.replace(/\./g, '_')}`;
        const updated: HomelabDevice = {
          id,
          name: existing?.name ?? (isGw ? `Roteador (${nb.ip})` : `Host LAN (${nb.ip})`),
          host: nb.ip,
          kind,
          port: existing?.port ?? openPorts[0],
          mac: nb.mac ?? existing?.mac,
          notes: existing?.notes,
          status,
          latencyMs,
          openPorts,
          lastSeenAt: nowIso,
          discoveredVia: existing?.discoveredVia ?? (isGw ? 'gateway' : 'arp'),
          pinned: existing?.pinned,
        };
        this.devices.set(id, updated);
        byHost.set(nb.ip, updated);
      }),
    );

    // Também sonda dispositivos cadastrados manualmente que não apareceram na tabela ARP
    if (shouldProbe) {
      const manualDevices = Array.from(this.devices.values()).filter(
        (d) => d.discoveredVia === 'manual' && !batch.some((nb) => nb.ip === d.host),
      );
      await Promise.all(
        manualDevices.map(async (dev) => {
          const ports = dev.port ? [dev.port] : [80, 443, 22, 3000, 8080];
          await this.probeHost({ host: dev.host, ports, timeoutMs: 320 });
        }),
      );
    }

    const overview = await this.getOverview();
    return ok(overview);
  }

  async addDevice(req: AddHomelabDeviceRequest): Promise<Result<HomelabDevice, DomainError>> {
    await this.ensureLoaded();
    const id = `dev_${crypto.randomBytes(4).toString('hex')}`;
    const portsToProbe = req.port ? [req.port] : [80, 443, 22, 554, 3000, 8080];
    const probe = await this.probeHost({ host: req.host, ports: portsToProbe, timeoutMs: 350 });

    const openPorts = probe.ok ? probe.value.openPorts : [];
    const reachable = probe.ok ? probe.value.reachable : false;
    const latencyMs = probe.ok ? probe.value.latencyMs : null;
    const kind =
      req.kind !== 'unknown'
        ? req.kind
        : guessDeviceKind({ openPorts, name: req.name });

    const device: HomelabDevice = {
      id,
      name: req.name,
      host: req.host,
      kind,
      port: req.port ?? openPorts[0],
      mac: req.mac,
      notes: req.notes,
      status: reachable ? 'online' : 'offline',
      latencyMs,
      openPorts,
      lastSeenAt: reachable ? new Date().toISOString() : undefined,
      discoveredVia: 'manual',
      pinned: true,
    };

    this.devices.set(id, device);
    await this.persist();
    return ok(device);
  }

  async removeDevice(id: string): Promise<Result<boolean, DomainError>> {
    await this.ensureLoaded();
    if (!this.devices.has(id)) {
      return err(domainError('VALIDATION_ERROR', 'Dispositivo HomeLab não encontrado.'));
    }
    this.devices.delete(id);
    await this.persist();
    return ok(true);
  }

  async addCamera(req: AddHomelabCameraRequest): Promise<Result<HomelabCamera, DomainError>> {
    await this.ensureLoaded();
    const id = `cam_${crypto.randomBytes(4).toString('hex')}`;
    const camera: HomelabCamera = {
      id,
      name: req.name,
      url: req.url,
      protocol: req.protocol,
      location: req.location,
      status: 'unknown',
      requiresSidecar: req.protocol === 'rtsp',
    };
    this.cameras.set(id, camera);
    await this.persist();
    return ok(camera);
  }

  async removeCamera(id: string): Promise<Result<boolean, DomainError>> {
    await this.ensureLoaded();
    if (!this.cameras.has(id)) {
      return err(domainError('VALIDATION_ERROR', 'Câmera IP não encontrada.'));
    }
    this.cameras.delete(id);
    await this.persist();
    return ok(true);
  }

  async getCameraSnapshot(id: string): Promise<Result<HomelabCameraSnapshotOutput, DomainError>> {
    await this.ensureLoaded();
    const cam = this.cameras.get(id);
    if (!cam) {
      return err(domainError('VALIDATION_ERROR', 'Câmera IP não encontrada.'));
    }

    const nowIso = new Date().toISOString();

    // Câmeras RTSP dependem do sidecar Python opcional (degradação limpa se offline)
    if (cam.protocol === 'rtsp') {
      const sidecar = await this.getSidecarStatus();
      if (!sidecar.online || !sidecar.configuredUrl) {
        const msg =
          'Câmera RTSP requer o sidecar Python local ativo (python3 scripts/homelab-camera-sidecar.py).';
        this.cameras.set(id, { ...cam, status: 'offline', lastCheckedAt: nowIso, lastError: msg });
        return err(domainError('TRANSPORT_CONNECT_FAILED', msg));
      }

      const target = `${sidecar.configuredUrl}/snapshot?url=${encodeURIComponent(cam.url)}`;
      return this.fetchImageFromLocalEndpoint(id, cam, target);
    }

    // Câmeras HTTP Snapshot / MJPEG nativas na LAN
    return this.fetchImageFromLocalEndpoint(id, cam, cam.url);
  }

  private async fetchImageFromLocalEndpoint(
    id: string,
    cam: HomelabCamera,
    targetUrl: string,
  ): Promise<Result<HomelabCameraSnapshotOutput, DomainError>> {
    const nowIso = new Date().toISOString();
    try {
      const parsed = new URL(targetUrl);
      if (!isPrivateOrLocalHost(parsed.hostname)) {
        return err(domainError('VALIDATION_ERROR', 'Host de câmera fora da LAN privada bloqueado.'));
      }
    } catch {
      return err(domainError('VALIDATION_ERROR', 'URL de câmera inválida.'));
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);

    try {
      const res = await fetch(targetUrl, { signal: ctrl.signal });
      if (!res.ok) {
        const msg = `Câmera respondeu HTTP ${res.status}.`;
        this.cameras.set(id, { ...cam, status: 'offline', lastCheckedAt: nowIso, lastError: msg });
        return err(domainError('TRANSPORT_CONNECT_FAILED', msg));
      }

      const rawCt = (res.headers.get('content-type') || 'image/jpeg').toLowerCase();
      const chunks: Buffer[] = [];
      let total = 0;

      if (res.body) {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            const buf = Buffer.from(value);
            chunks.push(buf);
            total += buf.length;
            if (rawCt.includes('multipart/x-mixed-replace')) {
              const joined = Buffer.concat(chunks);
              const frame = extractFirstJpegFrame(joined);
              if (frame) {
                void reader.cancel().catch(() => {});
                this.cameras.set(id, {
                  ...cam,
                  status: 'online',
                  lastCheckedAt: nowIso,
                  lastError: undefined,
                });
                return ok({ buffer: frame, contentType: 'image/jpeg' });
              }
            }
            if (total >= MAX_CAMERA_SNAPSHOT_BYTES) {
              void reader.cancel().catch(() => {});
              break;
            }
          }
        }
      }

      const fullBuf = Buffer.concat(chunks);
      if (fullBuf.length === 0) {
        const msg = 'Resposta vazia da câmera IP.';
        this.cameras.set(id, { ...cam, status: 'offline', lastCheckedAt: nowIso, lastError: msg });
        return err(domainError('TRANSPORT_CONNECT_FAILED', msg));
      }

      const contentType = rawCt.includes('multipart/x-mixed-replace')
        ? 'image/jpeg'
        : rawCt.split(';')[0] || 'image/jpeg';
      const finalBuf = rawCt.includes('multipart/x-mixed-replace')
        ? (extractFirstJpegFrame(fullBuf) ?? fullBuf)
        : fullBuf;

      this.cameras.set(id, {
        ...cam,
        status: 'online',
        lastCheckedAt: nowIso,
        lastError: undefined,
      });
      return ok({ buffer: finalBuf, contentType });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Falha de conexão com câmera IP.';
      this.cameras.set(id, { ...cam, status: 'offline', lastCheckedAt: nowIso, lastError: msg });
      return err(domainError('TRANSPORT_CONNECT_FAILED', `Falha ao capturar câmera: ${msg}`));
    } finally {
      clearTimeout(timer);
    }
  }
}
