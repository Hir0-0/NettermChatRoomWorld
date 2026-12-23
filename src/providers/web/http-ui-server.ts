/**
 * Zero-dependency HTTP + SSE Web UI Provider (node:http).
 * Serves static assets from public/ and exposes JSON APIs + SSE event stream
 * backed directly by UiSessionController (REA hexagonal adapter).
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type {
  ConnectionStartRequest,
  UiSessionController,
} from '../../application/ui-session-controller.js';
import type { AsciiCharsetMode, UserProfile } from '../../domain/types.js';
import type { AppRegistryProvider, InstallAppRequest } from '../apps/app-registry.js';
import type { CifraChainSandboxProvider } from '../crypto/cifrachain-sandbox.js';
import type { CreateDeadDropRequest, DeadDropStore } from '../deaddrop/dead-drop-store.js';
import type { GitHubSessionProvider } from '../github/github-session-provider.js';
import type { RssCategoryId, RssFeedProvider } from '../rss/rss-feed-provider.js';
import type { TelemetryProvider } from '../telemetry/telemetry-provider.js';
import type { OpenMeteoProvider } from '../weather/open-meteo-provider.js';
import type { BombermanServicePort } from '../../ports/bomberman-port.js';
import {
  parseControlRequest,
  parseInputRequest,
  parseJoinRequest,
} from '../../contracts/bomberman-contract.js';
import { buildLanDiscoverySnapshot, type LanInterfaceInfo } from '../network/lan-discovery.js';
import { generateQrCodeSvg } from '../network/qr-generator.js';
import {
  MAX_WIFI_FILE_BYTES,
  WifiBridgeStore,
  type WifiEcoSimAction,
} from '../network/wifi-bridge-store.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

// 38 MiB accommodates 25 MiB binary files even when base64-encoded inside JSON (~33.4 MiB)
const MAX_API_BODY_BYTES = 38 * 1024 * 1024;

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        const mb = Math.round(maxBytes / (1024 * 1024));
        reject(new Error(`Arquivo excedeu o limite maximo de ${mb} MB`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const raw = await readRawBody(req, MAX_API_BODY_BYTES);
  try {
    const text = raw.toString('utf8');
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error('JSON invalido no corpo da requisicao');
  }
}

export class HttpUiServer {
  private readonly controller: UiSessionController;
  private readonly appRegistry?: AppRegistryProvider;
  private readonly weatherProvider?: OpenMeteoProvider;
  private readonly githubProvider?: GitHubSessionProvider;
  private readonly rssProvider?: RssFeedProvider;
  private readonly deadDropStore?: DeadDropStore;
  private readonly telemetryProvider?: TelemetryProvider;
  private readonly sandboxProvider?: CifraChainSandboxProvider;
  private readonly bombermanService?: BombermanServicePort;
  private readonly wifiBridge: WifiBridgeStore;
  private readonly publicDir: string;
  private readonly host: string;
  private readonly port: number;
  private server: http.Server | null = null;
  private boundPort = 0;
  private readonly sseClients = new Set<http.ServerResponse>();
  private readonly bombermanSseClients = new Set<http.ServerResponse>();
  private unsubscribeBomberman: (() => void) | null = null;
  private sseHeartbeatTimer: NodeJS.Timeout | null = null;
  private readonly onUiEvent: (event: unknown) => void;

  constructor(deps: {
    controller: UiSessionController;
    appRegistry?: AppRegistryProvider;
    weatherProvider?: OpenMeteoProvider;
    githubProvider?: GitHubSessionProvider;
    rssProvider?: RssFeedProvider;
    deadDropStore?: DeadDropStore;
    telemetryProvider?: TelemetryProvider;
    sandboxProvider?: CifraChainSandboxProvider;
    bombermanService?: BombermanServicePort;
    wifiBridge?: WifiBridgeStore;
    publicDir: string;
    host?: string;
    port?: number;
  }) {
    this.controller = deps.controller;
    this.appRegistry = deps.appRegistry;
    this.weatherProvider = deps.weatherProvider;
    this.githubProvider = deps.githubProvider;
    this.rssProvider = deps.rssProvider;
    this.deadDropStore = deps.deadDropStore;
    this.telemetryProvider = deps.telemetryProvider;
    this.sandboxProvider = deps.sandboxProvider;
    this.bombermanService = deps.bombermanService;
    this.wifiBridge = deps.wifiBridge ?? new WifiBridgeStore();
    this.publicDir = path.resolve(deps.publicDir);
    this.host = deps.host ?? '0.0.0.0';
    this.port = deps.port ?? 3000;

    this.onUiEvent = (event: unknown) => {
      this.broadcastSse(event);
    };
  }

  private broadcastSse(event: unknown): void {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      if (!client.writableEnded) {
        client.write(data);
      }
    }
  }

  private broadcastBombermanSse(event: unknown): void {
    if (this.bombermanSseClients.size === 0) return;
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.bombermanSseClients) {
      if (!client.writableEnded) {
        client.write(data);
      }
    }
  }

  get address(): {
    host: string;
    port: number;
    url: string;
    lanIp: string;
    lanUrl: string;
    interfaces: readonly LanInterfaceInfo[];
  } {
    const p = this.boundPort || this.port;
    const lan = buildLanDiscoverySnapshot({ bindHost: this.host, port: p });
    const localReachableHost = this.host === '0.0.0.0' || this.host === '::' ? '127.0.0.1' : this.host;
    return {
      host: this.host,
      port: p,
      url: `http://${localReachableHost}:${p}`,
      lanIp: lan.primaryIp,
      lanUrl: lan.lanUrl,
      interfaces: lan.interfaces,
    };
  }

  async start(): Promise<{
    host: string;
    port: number;
    url: string;
    lanIp: string;
    lanUrl: string;
    interfaces: readonly LanInterfaceInfo[];
  }> {
    this.controller.on('ui-event', this.onUiEvent);
    if (this.bombermanService && !this.unsubscribeBomberman) {
      this.unsubscribeBomberman = this.bombermanService.subscribe((state) => {
        this.broadcastBombermanSse({ type: 'bomberman_state', state });
      });
    }
    if (!this.sseHeartbeatTimer) {
      this.sseHeartbeatTimer = setInterval(() => {
        for (const client of this.sseClients) {
          if (!client.writableEnded) {
            client.write(': keepalive\n\n');
          }
        }
        for (const client of this.bombermanSseClients) {
          if (!client.writableEnded) {
            client.write(': keepalive\n\n');
          }
        }
      }, 25_000);
      this.sseHeartbeatTimer.unref();
    }

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.on('error', reject);
      server.listen(this.port, this.host, () => {
        const addr = server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.server = server;
        resolve(this.address);
      });
    });
  }

  async stop(): Promise<void> {
    if (this.sseHeartbeatTimer) {
      clearInterval(this.sseHeartbeatTimer);
      this.sseHeartbeatTimer = null;
    }
    if (this.unsubscribeBomberman) {
      this.unsubscribeBomberman();
      this.unsubscribeBomberman = null;
    }
    this.bombermanService?.dispose();
    this.controller.off('ui-event', this.onUiEvent);
    for (const res of this.sseClients) {
      if (!res.writableEnded) res.end();
    }
    this.sseClients.clear();
    for (const res of this.bombermanSseClients) {
      if (!res.writableEnded) res.end();
    }
    this.bombermanSseClients.clear();
    await this.controller.disconnect(true);
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlObj = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      // SSE live event stream
      if (method === 'GET' && pathname === '/api/events') {
        const clientIdParam = urlObj.searchParams.get('clientId') ?? '';
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(
          `data: ${JSON.stringify({ type: 'state_snapshot', snapshot: this.controller.getSnapshot() })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            type: 'wifi_state',
            peers: this.wifiBridge.listPeers(),
            messages: this.wifiBridge.listMessages(),
            files: this.wifiBridge.listFiles(),
            ecosimSync: this.wifiBridge.getLatestEcoSimSync(),
          })}\n\n`,
        );
        this.sseClients.add(res);
        req.on('close', () => {
          this.sseClients.delete(res);
          if (clientIdParam) {
            this.wifiBridge.removePeer(clientIdParam);
            this.broadcastSse({
              type: 'wifi_peers',
              peers: this.wifiBridge.listPeers(),
            });
          }
        });
        return;
      }

      // LAN / Wi-Fi Auto-Discovery + Local QR Code SVG
      if (method === 'GET' && pathname === '/api/network/lan') {
        const selectedIp = urlObj.searchParams.get('ip') ?? undefined;
        const rawSuffix = (urlObj.searchParams.get('path') ?? '').trim();
        const safeSuffix =
          rawSuffix.startsWith('/') && !rawSuffix.includes('..') && /^\/[a-zA-Z0-9/_-]*$/.test(rawSuffix)
            ? rawSuffix
            : '';
        const p = this.boundPort || this.port;
        const lan = buildLanDiscoverySnapshot({
          bindHost: this.host,
          port: p,
          selectedIp,
        });
        const targetUrl = `${lan.lanUrl}${safeSuffix}`;
        const qrSvg = generateQrCodeSvg(targetUrl);
        sendJson(res, 200, {
          ok: true,
          ...lan,
          targetUrl,
          qrSvg,
        });
        return;
      }

      // Wi-Fi Multi-Device Bridge (PC <-> Smartphone chat, presence, files & live EcoSim sync)
      if (method === 'GET' && pathname === '/api/wifi/state') {
        sendJson(res, 200, {
          ok: true,
          peers: this.wifiBridge.listPeers(),
          messages: this.wifiBridge.listMessages(),
          files: this.wifiBridge.listFiles(),
          ecosimSync: this.wifiBridge.getLatestEcoSimSync(),
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/wifi/presence') {
        const body = await readJsonBody<{
          clientId?: string;
          nick?: string;
          avatar?: string;
          color?: string;
          badge?: string;
          deviceType?: string;
        }>(req);
        const peer = this.wifiBridge.registerPeer({
          clientId: body.clientId ?? '',
          nick: body.nick,
          avatar: body.avatar,
          color: body.color,
          badge: body.badge,
          deviceType: body.deviceType,
        });
        const peers = this.wifiBridge.listPeers();
        this.broadcastSse({ type: 'wifi_peers', peers });
        sendJson(res, 200, { ok: true, peer, peers });
        return;
      }

      if (method === 'POST' && pathname === '/api/wifi/chat') {
        const body = await readJsonBody<{
          clientId?: string;
          senderNick?: string;
          senderAvatar?: string;
          senderColor?: string;
          senderBadge?: string;
          deviceType?: string;
          body?: string;
        }>(req);
        const added = this.wifiBridge.addChatMessage({
          clientId: body.clientId ?? '',
          senderNick: body.senderNick,
          senderAvatar: body.senderAvatar,
          senderColor: body.senderColor,
          senderBadge: body.senderBadge,
          deviceType: body.deviceType,
          body: body.body ?? '',
        });
        if (!added.ok) {
          sendJson(res, 400, { ok: false, error: added.error.message });
          return;
        }
        this.broadcastSse({
          type: 'wifi_chat',
          message: added.value,
          peers: this.wifiBridge.listPeers(),
        });
        sendJson(res, 200, { ok: true, message: added.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/wifi/sticker') {
        const body = await readJsonBody<{
          clientId?: string;
          senderNick?: string;
          senderAvatar?: string;
          senderColor?: string;
          senderBadge?: string;
          deviceType?: string;
          fileName?: string;
          dataB64?: string;
          width?: number;
          mode?: AsciiCharsetMode;
        }>(req);
        if (!body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Imagem ausente para figurinha Wi-Fi.' });
          return;
        }
        const preview = await this.controller.previewSticker({
          dataB64: body.dataB64,
          width: body.width,
          mode: body.mode,
        });
        if (!preview.ok) {
          sendJson(res, 400, { ok: false, error: preview.error.message });
          return;
        }
        const peer = this.wifiBridge.registerPeer({
          clientId: body.clientId ?? '',
          nick: body.senderNick,
          avatar: body.senderAvatar,
          color: body.senderColor,
          badge: body.senderBadge,
          deviceType: body.deviceType,
        });
        const payload = {
          type: 'wifi_sticker',
          clientId: peer.clientId,
          senderNick: peer.nick,
          senderAvatar: peer.avatar,
          senderColor: peer.color,
          senderBadge: peer.badge,
          fileName: body.fileName || 'figurinha.png',
          width: preview.value.width,
          height: preview.value.height,
          rows: preview.value.rows,
          plainText: preview.value.plainText,
          encrypted: false,
          timestamp: new Date().toISOString(),
        };
        this.broadcastSse(payload);
        sendJson(res, 200, { ok: true, sticker: payload });
        return;
      }

      // Real-time EcoSim cross-device interaction relay (PC <-> Mobile live sync)
      if (method === 'POST' && pathname === '/api/wifi/ecosim/action') {
        const body = await readJsonBody<Partial<WifiEcoSimAction>>(req);
        const recorded = this.wifiBridge.recordEcoSimAction(body);
        if (!recorded.ok) {
          sendJson(res, 400, { ok: false, error: recorded.error.message });
          return;
        }
        this.broadcastSse({
          type: 'ecosim_event',
          event: recorded.value,
        });
        sendJson(res, 200, { ok: true, event: recorded.value });
        return;
      }

      if (method === 'GET' && pathname === '/api/wifi/files') {
        sendJson(res, 200, { ok: true, files: this.wifiBridge.listFiles() });
        return;
      }

      if (method === 'POST' && pathname === '/api/wifi/files') {
        const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
        let added;

        if (contentType.includes('application/json')) {
          const body = await readJsonBody<{
            fileName?: string;
            mimeType?: string;
            dataB64?: string;
            senderNick?: string;
            senderClientId?: string;
            deviceType?: string;
          }>(req);
          added = this.wifiBridge.addFile({
            fileName: body.fileName ?? '',
            mimeType: body.mimeType,
            dataB64: body.dataB64 ?? '',
            senderNick: body.senderNick,
            senderClientId: body.senderClientId,
            deviceType: body.deviceType,
          });
        } else {
          // Direct raw binary upload up to 25 MiB (zero base64 overhead, ideal for mobile)
          const rawData = await readRawBody(req, MAX_WIFI_FILE_BYTES);
          const decodeHeader = (h: string | string[] | undefined): string => {
            const val = typeof h === 'string' ? h : Array.isArray(h) ? h[0] ?? '' : '';
            try {
              return decodeURIComponent(val);
            } catch {
              return val;
            }
          };
          const fileName =
            decodeHeader(req.headers['x-file-name']) ||
            urlObj.searchParams.get('name') ||
            `arquivo_${Date.now()}.bin`;
          const mimeType =
            decodeHeader(req.headers['x-file-mime']) ||
            (contentType && !contentType.startsWith('text/plain') ? contentType.split(';')[0] : undefined);
          const senderNick = decodeHeader(req.headers['x-sender-nick']) || undefined;
          const senderClientId = decodeHeader(req.headers['x-client-id']) || undefined;
          const deviceType = decodeHeader(req.headers['x-device-type']) || undefined;

          added = this.wifiBridge.addFileBuffer({
            fileName,
            mimeType,
            data: rawData,
            senderNick,
            senderClientId,
            deviceType,
          });
        }

        if (!added.ok) {
          sendJson(res, 400, { ok: false, error: added.error.message });
          return;
        }
        this.broadcastSse({
          type: 'wifi_file',
          file: added.value,
          files: this.wifiBridge.listFiles(),
        });
        sendJson(res, 201, { ok: true, file: added.value, files: this.wifiBridge.listFiles() });
        return;
      }

      // Download route: supports both canonical GET /api/wifi/files/:id and legacy /api/wifi/files/:id/download
      if (method === 'GET' && pathname.startsWith('/api/wifi/files/')) {
        const rest = pathname.slice('/api/wifi/files/'.length);
        const rawId = rest.endsWith('/download') ? rest.slice(0, -'/download'.length) : rest;
        const fileId = decodeURIComponent(rawId);
        if (!fileId || fileId.includes('/')) {
          sendJson(res, 404, { ok: false, error: 'Arquivo Wi-Fi nao encontrado.' });
          return;
        }
        const found = this.wifiBridge.getFileForDownload(fileId);
        if (!found.ok) {
          sendJson(res, 404, { ok: false, error: found.error.message });
          return;
        }
        const inlinePreview = urlObj.searchParams.get('inline') === '1' && found.value.summary.isImage;
        const safeAsciiName = found.value.summary.fileName.replace(/["\\\r\n]/g, '_');
        const disposition = inlinePreview
          ? `inline; filename="${safeAsciiName}"`
          : `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodeURIComponent(found.value.summary.fileName)}`;
        res.writeHead(200, {
          'Content-Type': found.value.summary.mimeType || 'application/octet-stream',
          'Content-Length': String(found.value.data.length),
          'Content-Disposition': disposition,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        });
        res.end(found.value.data);
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/wifi/files/')) {
        const fileId = decodeURIComponent(pathname.slice('/api/wifi/files/'.length));
        const removed = this.wifiBridge.removeFile(fileId);
        if (!removed.ok) {
          sendJson(res, 404, { ok: false, error: removed.error.message });
          return;
        }
        const files = this.wifiBridge.listFiles();
        this.broadcastSse({ type: 'wifi_files_updated', files });
        sendJson(res, 200, { ok: true, files });
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, { ok: true, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/connect') {
        const body = await readJsonBody<ConnectionStartRequest>(req);
        const result = await this.controller.connect(body);
        if (!result.ok) {
          sendJson(res, 400, { ok: false, error: result.error.message, code: result.error.code });
          return;
        }
        sendJson(res, 200, { ok: true, snapshot: result.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/disconnect') {
        const snapshot = await this.controller.disconnect();
        sendJson(res, 200, { ok: true, snapshot });
        return;
      }

      if (method === 'POST' && pathname === '/api/profile') {
        const body = await readJsonBody<Partial<UserProfile>>(req);
        const profile = this.controller.updateProfile(body);
        sendJson(res, 200, { ok: true, profile, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/command') {
        const body = await readJsonBody<{ input?: string }>(req);
        const resExec = await this.controller.executeInput(body.input ?? '');
        if (!resExec.ok) {
          sendJson(res, 400, { ok: false, error: resExec.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/crypto/verify') {
        const body = await readJsonBody<{ nick?: string }>(req);
        if (!body.nick) {
          sendJson(res, 400, { ok: false, error: 'Informe o nick do peer para verificar.' });
          return;
        }
        const verified = this.controller.verifyPeer(body.nick);
        if (!verified.ok) {
          sendJson(res, 400, { ok: false, error: verified.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, fingerprint: verified.value, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/sticker/preview') {
        const body = await readJsonBody<{
          dataB64?: string;
          width?: number;
          mode?: AsciiCharsetMode;
        }>(req);
        if (!body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Imagem ausente para preview.' });
          return;
        }
        const preview = await this.controller.previewSticker({
          dataB64: body.dataB64,
          width: body.width,
          mode: body.mode,
        });
        if (!preview.ok) {
          sendJson(res, 400, { ok: false, error: preview.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, sticker: preview.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/sticker/send') {
        const body = await readJsonBody<{
          fileName?: string;
          dataB64?: string;
          width?: number;
          mode?: AsciiCharsetMode;
          targetNick?: string;
        }>(req);
        if (!body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Imagem ausente para envio.' });
          return;
        }
        const sent = await this.controller.sendSticker({
          fileName: body.fileName || 'figurinha.png',
          dataB64: body.dataB64,
          width: body.width,
          mode: body.mode,
          targetNick: body.targetNick,
        });
        if (!sent.ok) {
          sendJson(res, 400, { ok: false, error: sent.error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/file/send') {
        const body = await readJsonBody<{
          fileName?: string;
          dataB64?: string;
          targetNick?: string;
        }>(req);
        if (!body.fileName || !body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Arquivo ausente para transferencia.' });
          return;
        }
        const sent = await this.controller.sendFile({
          fileName: body.fileName,
          dataB64: body.dataB64,
          targetNick: body.targetNick,
        });
        if (!sent.ok) {
          sendJson(res, 400, { ok: false, error: sent.error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Cyberdeck OS App Registry endpoints (Stage 1)
      if (method === 'GET' && pathname === '/api/apps' && this.appRegistry) {
        const apps = await this.appRegistry.listApps();
        sendJson(res, 200, { ok: true, apps });
        return;
      }

      if (method === 'POST' && pathname === '/api/apps' && this.appRegistry) {
        const body = await readJsonBody<InstallAppRequest>(req);
        const installed = await this.appRegistry.installApp(body);
        if (!installed.ok) {
          sendJson(res, 400, { ok: false, error: installed.error.message });
          return;
        }
        const apps = await this.appRegistry.listApps();
        sendJson(res, 201, { ok: true, app: installed.value, apps });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/apps/') && this.appRegistry) {
        const appId = decodeURIComponent(pathname.slice('/api/apps/'.length));
        const removed = await this.appRegistry.removeApp(appId);
        if (!removed.ok) {
          sendJson(res, 404, { ok: false, error: removed.error.message });
          return;
        }
        const apps = await this.appRegistry.listApps();
        sendJson(res, 200, { ok: true, apps });
        return;
      }

      // Weather Monitor endpoint (Stage 2 — Open-Meteo + simulation presets)
      if (method === 'GET' && pathname === '/api/weather' && this.weatherProvider) {
        const preset = urlObj.searchParams.get('preset');
        if (
          preset === 'sunny' ||
          preset === 'rain' ||
          preset === 'storm' ||
          preset === 'cold' ||
          preset === 'night'
        ) {
          const weather = this.weatherProvider.getSimulationPreset(preset);
          sendJson(res, 200, { ok: true, weather });
          return;
        }

        const latRaw = urlObj.searchParams.get('lat');
        const lonRaw = urlObj.searchParams.get('lon');
        if (latRaw && lonRaw) {
          const lat = Number.parseFloat(latRaw);
          const lon = Number.parseFloat(lonRaw);
          const label = urlObj.searchParams.get('label') ?? `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
          const resWeather = await this.weatherProvider.fetchByCoords(lat, lon, label);
          if (!resWeather.ok) {
            sendJson(res, 502, { ok: false, error: resWeather.error.message });
            return;
          }
          sendJson(res, 200, { ok: true, weather: resWeather.value });
          return;
        }

        const city = urlObj.searchParams.get('city') ?? 'Sao Paulo';
        const resWeather = await this.weatherProvider.fetchByCity(city);
        if (!resWeather.ok) {
          sendJson(res, 502, { ok: false, error: resWeather.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, weather: resWeather.value });
        return;
      }

      // Stage 3 — Stateless Per-Session GitHub Explorer (PAT read strictly from X-GitHub-Token header, never persisted)
      if (method === 'GET' && pathname === '/api/github/repos' && this.githubProvider) {
        const tokenHeader = req.headers['x-github-token'];
        const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
        const username = urlObj.searchParams.get('username') ?? undefined;
        const resRepos = await this.githubProvider.listRepos({ username, token });
        if (!resRepos.ok) {
          sendJson(res, 400, { ok: false, error: resRepos.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, repos: resRepos.value });
        return;
      }

      if (method === 'GET' && pathname === '/api/github/contents' && this.githubProvider) {
        const tokenHeader = req.headers['x-github-token'];
        const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
        const owner = urlObj.searchParams.get('owner') ?? '';
        const repo = urlObj.searchParams.get('repo') ?? '';
        const dirPath = urlObj.searchParams.get('path') ?? '';
        const resDir = await this.githubProvider.listDirectory({
          owner,
          repo,
          path: dirPath,
          token,
        });
        if (!resDir.ok) {
          sendJson(res, 400, { ok: false, error: resDir.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, items: resDir.value });
        return;
      }

      if (method === 'GET' && pathname === '/api/github/file' && this.githubProvider) {
        const tokenHeader = req.headers['x-github-token'];
        const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
        const owner = urlObj.searchParams.get('owner') ?? '';
        const repo = urlObj.searchParams.get('repo') ?? '';
        const filePath = urlObj.searchParams.get('path') ?? '';
        const widthRaw = urlObj.searchParams.get('width');
        const asciiWidth = widthRaw ? Number.parseInt(widthRaw, 10) : undefined;
        const resFile = await this.githubProvider.readFilePreview({
          owner,
          repo,
          path: filePath,
          token,
          asciiWidth: asciiWidth && Number.isFinite(asciiWidth) ? asciiWidth : undefined,
        });
        if (!resFile.ok) {
          sendJson(res, 400, { ok: false, error: resFile.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, preview: resFile.value });
        return;
      }

      // Stage 3 — Lightweight RSS / Atom News Aggregator
      if (method === 'GET' && pathname === '/api/rss/catalog' && this.rssProvider) {
        sendJson(res, 200, { ok: true, feeds: this.rssProvider.getCatalog() });
        return;
      }

      if (method === 'GET' && pathname === '/api/rss' && this.rssProvider) {
        const customUrl = urlObj.searchParams.get('url');
        if (customUrl) {
          const resFeed = await this.rssProvider.fetchFeedUrl(customUrl, undefined, 'custom', 18);
          if (!resFeed.ok) {
            sendJson(res, 502, { ok: false, error: resFeed.error.message });
            return;
          }
          sendJson(res, 200, { ok: true, items: resFeed.value });
          return;
        }

        const catRaw = (urlObj.searchParams.get('category') ?? 'tech').toLowerCase();
        const category: RssCategoryId =
          catRaw === 'games' || catRaw === 'science' ? catRaw : 'tech';
        const resCat = await this.rssProvider.fetchCategory(category);
        if (!resCat.ok) {
          sendJson(res, 502, { ok: false, error: resCat.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, category, items: resCat.value });
        return;
      }

      // Stage 4 — Dead Drop (Self-Destructing Ephemeral Vault)
      if (method === 'GET' && pathname === '/api/deaddrop' && this.deadDropStore) {
        sendJson(res, 200, { ok: true, drops: this.deadDropStore.listSummaries() });
        return;
      }

      if (method === 'POST' && pathname === '/api/deaddrop' && this.deadDropStore) {
        const body = await readJsonBody<CreateDeadDropRequest>(req);
        const created = this.deadDropStore.create({
          ...body,
          senderNick: body.senderNick || this.controller.getSnapshot().profile.nick,
        });
        if (!created.ok) {
          sendJson(res, 400, { ok: false, error: created.error.message });
          return;
        }
        sendJson(res, 201, {
          ok: true,
          drop: created.value,
          drops: this.deadDropStore.listSummaries(),
        });
        return;
      }

      if (
        method === 'POST' &&
        pathname.startsWith('/api/deaddrop/') &&
        pathname.endsWith('/claim') &&
        this.deadDropStore
      ) {
        const dropId = decodeURIComponent(
          pathname.slice('/api/deaddrop/'.length, -'/claim'.length),
        );
        const claimed = this.deadDropStore.claim(dropId);
        if (!claimed.ok) {
          sendJson(res, 404, { ok: false, error: claimed.error.message });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          claimed: claimed.value,
          drops: this.deadDropStore.listSummaries(),
        });
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/deaddrop/') && this.deadDropStore) {
        const dropId = decodeURIComponent(pathname.slice('/api/deaddrop/'.length));
        const destroyed = this.deadDropStore.destroy(dropId);
        if (!destroyed.ok) {
          sendJson(res, 404, { ok: false, error: destroyed.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, drops: this.deadDropStore.listSummaries() });
        return;
      }

      // Stage 4 — Cyberdeck Telemetry Radar
      if (method === 'GET' && pathname === '/api/telemetry' && this.telemetryProvider) {
        const telemetry = this.telemetryProvider.buildSnapshot({
          uiSnapshot: this.controller.getSnapshot(),
          activeDeadDrops: this.deadDropStore ? this.deadDropStore.countActive() : 0,
        });
        sendJson(res, 200, { ok: true, telemetry });
        return;
      }

      // Stage 4 — Isolated CifraChain PQC Sandbox
      if (method === 'POST' && pathname === '/api/sandbox/keygen' && this.sandboxProvider) {
        const keyInfo = this.sandboxProvider.createSandboxKeypair();
        sendJson(res, 200, { ok: true, keyInfo });
        return;
      }

      if (method === 'POST' && pathname === '/api/sandbox/seal' && this.sandboxProvider) {
        const body = await readJsonBody<{ sandboxId?: string; plaintext?: string }>(req);
        const sealed = this.sandboxProvider.sealText({
          sandboxId: body.sandboxId ?? '',
          plaintext: body.plaintext ?? '',
        });
        if (!sealed.ok) {
          sendJson(res, 400, { ok: false, error: sealed.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, sealed: sealed.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/sandbox/open' && this.sandboxProvider) {
        const body = await readJsonBody<{
          sandboxId?: string;
          envelopeB64?: string;
          signatureB64?: string;
        }>(req);
        const opened = this.sandboxProvider.openText({
          sandboxId: body.sandboxId ?? '',
          envelopeB64: body.envelopeB64 ?? '',
          signatureB64: body.signatureB64 ?? '',
        });
        if (!opened.ok) {
          sendJson(res, 400, { ok: false, error: opened.error.message, code: opened.error.code });
          return;
        }
        sendJson(res, 200, { ok: true, opened: opened.value });
        return;
      }

      // CyberBomb (Local Multiplayer Bomberman — REA HTTP/SSE Adapter)
      if (method === 'GET' && pathname === '/api/bomberman/state' && this.bombermanService) {
        sendJson(res, 200, { ok: true, state: this.bombermanService.getState() });
        return;
      }

      if (method === 'POST' && pathname === '/api/bomberman/join' && this.bombermanService) {
        const body = await readJsonBody<unknown>(req);
        const parsed = parseJoinRequest(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error.message });
          return;
        }
        const joined = this.bombermanService.joinPlayer(parsed.value);
        if (!joined.ok) {
          sendJson(res, 400, { ok: false, error: joined.error.message });
          return;
        }
        sendJson(res, 201, { ok: true, ...joined.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/bomberman/input' && this.bombermanService) {
        const body = await readJsonBody<unknown>(req);
        const parsed = parseInputRequest(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error.message });
          return;
        }
        const applied = this.bombermanService.submitInput(parsed.value);
        if (!applied.ok) {
          sendJson(res, 400, { ok: false, error: applied.error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/bomberman/control' && this.bombermanService) {
        const body = await readJsonBody<unknown>(req);
        const parsed = parseControlRequest(body);
        if (!parsed.ok) {
          sendJson(res, 400, { ok: false, error: parsed.error.message });
          return;
        }
        const ctrl = this.bombermanService.handleControl(parsed.value);
        if (!ctrl.ok) {
          sendJson(res, 400, { ok: false, error: ctrl.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, state: ctrl.value });
        return;
      }

      if (method === 'GET' && pathname === '/api/bomberman/stream' && this.bombermanService) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(
          `data: ${JSON.stringify({ type: 'bomberman_state', state: this.bombermanService.getState() })}\n\n`,
        );
        this.bombermanSseClients.add(res);
        req.on('close', () => {
          this.bombermanSseClients.delete(res);
        });
        return;
      }

      if (method === 'GET' && pathname === '/bomberman-pad') {
        const padPath = path.resolve(this.publicDir, 'os', 'bomberman-pad.html');
        try {
          const html = await fs.readFile(padPath);
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          res.end(html);
          return;
        } catch {
          const stub =
            '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>' +
            '<title>CyberBomb Pad</title></head><body style="background:#0a0d0a;color:#54D930;font-family:monospace;padding:24px">' +
            '<h1>CYBERBOMB // MOBILE PAD</h1><p>Núcleo REA ativo (Etapa 1). O controle tátil multi-touch será montado na Etapa 2.</p></body></html>';
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
          });
          res.end(stub);
          return;
        }
      }

      // Static frontend assets (public/)
      if (method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(this.publicDir, relPath);
        if (!resolved.startsWith(this.publicDir)) {
          sendJson(res, 403, { ok: false, error: 'Acesso negado' });
          return;
        }
        try {
          const data = await fs.readFile(resolved);
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
            'Cache-Control': 'no-cache',
          });
          res.end(data);
          return;
        } catch {
          sendJson(res, 404, { ok: false, error: 'Recurso nao encontrado' });
          return;
        }
      }

      sendJson(res, 405, { ok: false, error: 'Metodo nao permitido' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro interno no servidor Web UI';
      sendJson(res, 500, { ok: false, error: msg });
    }
  }
}
