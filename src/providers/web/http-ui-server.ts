/**
 * Adaptador HTTP + SSE do Adão Web OS (node:http, zero dependências externas).
 * Orquestra o ciclo de vida do servidor, streams SSE, pipeline de roteadores por feature
 * (src/providers/web/routes/*) e entrega de assets estáticos em public/.
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type { UiSessionController } from '../../application/ui-session-controller.js';
import type { ArcadeGamesServicePort } from '../../ports/arcade-games-port.js';
import type { AssistantServicePort } from '../../ports/assistant-port.js';
import type { BombermanServicePort } from '../../ports/bomberman-port.js';
import type { RemoteBrowserPort } from '../../ports/browser-port.js';
import type { DeadDropStorePort } from '../../ports/deaddrop-port.js';
import type { EmulatorSaveStatePort } from '../../ports/emulator-port.js';
import type { HomelabPort } from '../../ports/homelab-port.js';
import type { PadHubServicePort } from '../../ports/pad-port.js';
import type { SessionSnapshotPort } from '../../ports/session-snapshot-port.js';
import type { TelemetryProviderPort } from '../../ports/telemetry-port.js';
import type { WifiBridgePort } from '../../ports/wifi-bridge-port.js';
import type { YgoDatabasePort, YgoRoguelikeServicePort } from '../../ports/ygo-port.js';
import type { AppRegistryProvider } from '../apps/app-registry.js';
import type { CifraChainSandboxProvider } from '../crypto/cifrachain-sandbox.js';
import type { GitHubSessionProvider } from '../github/github-session-provider.js';
import { buildLanDiscoverySnapshot, type LanInterfaceInfo } from '../network/lan-discovery.js';
import { WifiBridgeStore } from '../network/wifi-bridge-store.js';
import type { RssFeedProvider } from '../rss/rss-feed-provider.js';
import type { OsStorageProvider } from '../storage/os-storage-provider.js';
import type { OpenMeteoProvider } from '../weather/open-meteo-provider.js';
import { handleArcadeRoutes } from './routes/arcade-routes.js';
import { handleAssistantRoutes } from './routes/assistant-routes.js';
import { handleBrowserRoutes } from './routes/browser-routes.js';
import { handleChatRoutes } from './routes/chat-routes.js';
import { handleHomelabRoutes } from './routes/homelab-routes.js';
import { handleLabsRoutes } from './routes/labs-routes.js';
import { handleOfficeRoutes } from './routes/office-routes.js';
import { handleOsServicesRoutes } from './routes/os-services-routes.js';
import {
  sendJson,
  type ActiveEmulatorRomSession,
  type FeatureRouteHandler,
  type HttpRouterContext,
} from './routes/router-context.js';
import { handleSessionRoutes } from './routes/session-routes.js';
import { handleStorageRoutes } from './routes/storage-routes.js';
import { handleWifiRoutes } from './routes/wifi-routes.js';
import { handleYgoRoutes } from './routes/ygo-routes.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.zip': 'application/zip',
};

/** Cadeia ordenada de roteadores por feature (100% compatível com todas as rotas existentes). */
const FEATURE_ROUTERS: readonly FeatureRouteHandler[] = [
  handleWifiRoutes,
  handleChatRoutes,
  handleOsServicesRoutes,
  handleSessionRoutes,
  handleHomelabRoutes,
  handleAssistantRoutes,
  handleYgoRoutes,
  handleLabsRoutes,
  handleArcadeRoutes,
  handleBrowserRoutes,
  handleStorageRoutes,
  handleOfficeRoutes,
];

export class HttpUiServer {
  private readonly controller: UiSessionController;
  private readonly appRegistry?: AppRegistryProvider;
  private readonly weatherProvider?: OpenMeteoProvider;
  private readonly githubProvider?: GitHubSessionProvider;
  private readonly rssProvider?: RssFeedProvider;
  private readonly deadDropStore?: DeadDropStorePort;
  private readonly telemetryProvider?: TelemetryProviderPort;
  private readonly sandboxProvider?: CifraChainSandboxProvider;
  private readonly bombermanService?: BombermanServicePort;
  private readonly padHubService?: PadHubServicePort;
  private readonly emulatorSaveStore?: EmulatorSaveStatePort;
  private readonly browserProvider?: RemoteBrowserPort;
  private readonly osStorageProvider?: OsStorageProvider;
  private readonly arcadeGamesService?: ArcadeGamesServicePort;
  private readonly sessionSnapshotProvider?: SessionSnapshotPort;
  private readonly homelabProvider?: HomelabPort;
  private readonly assistantService?: AssistantServicePort;
  private readonly ygoDatabase?: YgoDatabasePort;
  private readonly ygoRoguelikeService?: YgoRoguelikeServicePort;
  private readonly wifiBridge: WifiBridgePort;
  private readonly publicDir: string;
  private readonly host: string;
  private readonly port: number;
  private server: http.Server | null = null;
  private boundPort = 0;
  private activeEmulatorRom: ActiveEmulatorRomSession | null = null;
  private readonly sseClients = new Set<http.ServerResponse>();
  private readonly bombermanSseClients = new Set<http.ServerResponse>();
  private readonly padSseClients = new Set<http.ServerResponse>();
  private readonly arcadeSseClients = new Set<http.ServerResponse>();
  private unsubscribeBomberman: (() => void) | null = null;
  private unsubscribePadHub: (() => void) | null = null;
  private unsubscribeArcade: (() => void) | null = null;
  private sseHeartbeatTimer: NodeJS.Timeout | null = null;
  private readonly onUiEvent: (event: unknown) => void;
  private readonly routerCtx: HttpRouterContext;

  constructor(deps: {
    controller: UiSessionController;
    appRegistry?: AppRegistryProvider;
    weatherProvider?: OpenMeteoProvider;
    githubProvider?: GitHubSessionProvider;
    rssProvider?: RssFeedProvider;
    deadDropStore?: DeadDropStorePort;
    telemetryProvider?: TelemetryProviderPort;
    sandboxProvider?: CifraChainSandboxProvider;
    bombermanService?: BombermanServicePort;
    padHubService?: PadHubServicePort;
    emulatorSaveStore?: EmulatorSaveStatePort;
    browserProvider?: RemoteBrowserPort;
    osStorageProvider?: OsStorageProvider;
    arcadeGamesService?: ArcadeGamesServicePort;
    sessionSnapshotProvider?: SessionSnapshotPort;
    homelabProvider?: HomelabPort;
    assistantService?: AssistantServicePort;
    ygoDatabase?: YgoDatabasePort;
    ygoRoguelikeService?: YgoRoguelikeServicePort;
    wifiBridge?: WifiBridgePort;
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
    this.padHubService = deps.padHubService;
    this.emulatorSaveStore = deps.emulatorSaveStore;
    this.browserProvider = deps.browserProvider;
    this.osStorageProvider = deps.osStorageProvider;
    this.arcadeGamesService = deps.arcadeGamesService;
    this.sessionSnapshotProvider = deps.sessionSnapshotProvider;
    this.homelabProvider = deps.homelabProvider;
    this.assistantService = deps.assistantService;
    this.ygoDatabase = deps.ygoDatabase;
    this.ygoRoguelikeService = deps.ygoRoguelikeService;
    this.wifiBridge = deps.wifiBridge ?? new WifiBridgeStore();
    this.publicDir = path.resolve(deps.publicDir);
    this.host = deps.host ?? '0.0.0.0';
    this.port = deps.port ?? 3000;

    this.onUiEvent = (event: unknown) => {
      this.broadcastSse(event);
    };

    // Contexto compartilhado injetado nos roteadores modulares sem vazar detalhes internos do servidor
    this.routerCtx = {
      controller: this.controller,
      appRegistry: this.appRegistry,
      weatherProvider: this.weatherProvider,
      githubProvider: this.githubProvider,
      rssProvider: this.rssProvider,
      deadDropStore: this.deadDropStore,
      telemetryProvider: this.telemetryProvider,
      sandboxProvider: this.sandboxProvider,
      bombermanService: this.bombermanService,
      padHubService: this.padHubService,
      emulatorSaveStore: this.emulatorSaveStore,
      browserProvider: this.browserProvider,
      osStorageProvider: this.osStorageProvider,
      arcadeGamesService: this.arcadeGamesService,
      sessionSnapshotProvider: this.sessionSnapshotProvider,
      homelabProvider: this.homelabProvider,
      assistantService: this.assistantService,
      ygoDatabase: this.ygoDatabase,
      ygoRoguelikeService: this.ygoRoguelikeService,
      wifiBridge: this.wifiBridge,
      publicDir: this.publicDir,
      host: this.host,
      getPort: () => this.boundPort || this.port,
      sseClients: this.sseClients,
      bombermanSseClients: this.bombermanSseClients,
      padSseClients: this.padSseClients,
      arcadeSseClients: this.arcadeSseClients,
      broadcastSse: (event) => this.broadcastSse(event),
      getActiveEmulatorRom: () => this.activeEmulatorRom,
      setActiveEmulatorRom: (session) => {
        this.activeEmulatorRom = session;
      },
    };
  }

  private broadcastToSet(clients: Set<http.ServerResponse>, event: unknown): void {
    if (clients.size === 0) return;
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) {
      if (!client.writableEnded) {
        client.write(data);
      }
    }
  }

  private broadcastSse(event: unknown): void {
    this.broadcastToSet(this.sseClients, event);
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
        this.broadcastToSet(this.bombermanSseClients, { type: 'bomberman_state', state });
      });
    }
    if (this.padHubService && !this.unsubscribePadHub) {
      this.unsubscribePadHub = this.padHubService.subscribe((event) => {
        this.broadcastToSet(this.padSseClients, event);
      });
    }
    if (this.arcadeGamesService && !this.unsubscribeArcade) {
      this.unsubscribeArcade = this.arcadeGamesService.subscribe((state) => {
        this.broadcastToSet(this.arcadeSseClients, { type: 'arcade_state', state });
      });
    }
    if (!this.sseHeartbeatTimer) {
      const pools = [
        this.sseClients,
        this.bombermanSseClients,
        this.padSseClients,
        this.arcadeSseClients,
      ];
      this.sseHeartbeatTimer = setInterval(() => {
        for (const pool of pools) {
          for (const client of pool) {
            if (!client.writableEnded) {
              client.write(': keepalive\n\n');
            }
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
    if (this.unsubscribePadHub) {
      this.unsubscribePadHub();
      this.unsubscribePadHub = null;
    }
    if (this.unsubscribeArcade) {
      this.unsubscribeArcade();
      this.unsubscribeArcade = null;
    }
    this.bombermanService?.dispose();
    this.arcadeGamesService?.dispose();
    this.padHubService?.dispose();
    if (this.browserProvider) {
      await this.browserProvider.dispose();
    }
    this.controller.off('ui-event', this.onUiEvent);
    for (const pool of [
      this.sseClients,
      this.bombermanSseClients,
      this.padSseClients,
      this.arcadeSseClients,
    ]) {
      for (const client of pool) {
        if (!client.writableEnded) client.end();
      }
      pool.clear();
    }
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
      for (const routeHandler of FEATURE_ROUTERS) {
        const handled = await routeHandler(req, res, urlObj, pathname, method, this.routerCtx);
        if (handled) return;
      }

      // Assets estáticos do frontend (public/)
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
