/**
 * REA Provider: CyberBrowser Remote Headless Chromium Engine (Chrome DevTools Protocol / CDP).
 *
 * Zero extra npm dependencies — drives real local Chromium/Chrome/Edge headless via Node 22 WebSocket:
 *  - Max 5 simultaneous isolated sessions (ephemeral RAM-only BrowserContext via Target.createBrowserContext)
 *  - "Nova Identidade": destroys old BrowserContext/cookies/storage & rotates privacy User-Agent
 *  - Free VPN/Proxy tunnel support (Cloudflare WARP socks5://127.0.0.1:40000, Tor :9050, custom SOCKS5/HTTP)
 *    with TCP reachability probe, automatic direct fallback, and Exit IP inspection
 *  - Tracker Blocker + UA hardening ON by default via CDP Network.setBlockedURLs (live toggleable)
 *  - Internal OS Downloads directed straight to OS storage (never Windows Downloads folder)
 *  - Internal OS Bookmarks persisted only inside Cyberdeck OS storage
 */

import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  buildAntiFingerprintScript,
  isHostAllowlisted,
  stripTrackingParams,
} from '../../domain/clean-internet-rules.js';
import {
  DEFAULT_BROWSER_HOME_URL,
  DEFAULT_BROWSER_VIEWPORT,
  MAX_BROWSER_SESSIONS,
  PRIVACY_USER_AGENTS,
  TRACKER_BLOCK_PATTERNS,
  isValidProxyUrl,
  normalizeBrowserUrl,
  type BrowserBookmark,
  type BrowserDownloadItem,
  type BrowserEngineStatus,
  type BrowserFrameSnapshot,
  type BrowserInputEvent,
  type BrowserProxyMode,
  type BrowserProxyStatus,
  type BrowserSessionSummary,
  type BrowserStreamEvent,
  type BrowserViewport,
} from '../../domain/browser-types.js';
import type {
  ConfigureProxyRequest,
  CreateBookmarkRequest,
  CreateBrowserSessionRequest,
} from '../../contracts/browser-contract.js';
import type { BrowserEventListener, RemoteBrowserPort } from '../../ports/browser-port.js';

export interface CdpChromiumProviderOptions {
  readonly executablePath?: string;
  readonly downloadsDir: string;
  readonly bookmarksPath: string;
  readonly initialProxyUrl?: string;
}

const DEFAULT_BOOKMARKS: readonly Omit<BrowserBookmark, 'id' | 'createdAt'>[] = [
  { title: 'DuckDuckGo (Privacidade)', url: 'https://duckduckgo.com/' },
  { title: 'Wikipedia', url: 'https://pt.wikipedia.org/' },
  { title: 'Hacker News', url: 'https://news.ycombinator.com/' },
  { title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
];

export function findChromiumExecutable(customPath?: string): string | null {
  const candidates: string[] = [];
  if (customPath) candidates.push(customPath);
  if (process.env.CYBERBROWSER_CHROME_PATH) candidates.push(process.env.CYBERBROWSER_CHROME_PATH);

  if (process.platform === 'win32') {
    const pf = process.env.PROGRAMFILES || 'C:\\Program Files';
    const pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localApp = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/usr/bin/microsoft-edge',
    );
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      fsSync.accessSync(candidate, fsSync.constants.X_OK);
      return candidate;
    } catch {
      // On Windows X_OK may behave differently; fallback to existsSync
      if (process.platform === 'win32' && fsSync.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

export async function probeProxyReachable(proxyUrl: string, timeoutMs = 1100): Promise<boolean> {
  try {
    const parsed = new URL(proxyUrl);
    const host = parsed.hostname;
    const defaultPort = parsed.protocol.startsWith('socks') ? 1080 : parsed.protocol === 'https:' ? 443 : 8080;
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : defaultPort;
    if (!host || !Number.isFinite(port) || port <= 0) return false;

    return await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host, port });
      let settled = false;
      const done = (okConn: boolean) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve(okConn);
      };
      socket.setTimeout(timeoutMs, () => done(false));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  } catch {
    return false;
  }
}

const VPN_IFACE_PATTERN = /^(wg\d*|tun\d*|tap\d*|utun\d*|tailscale\d*|nordlynx|proton|mullvad|cloudflarewarp|wireguard)/i;

/** Detecta interfaces VPN ativas no host (ex.: wg0, WireGuard, CloudflareWARP, tun0, tailscale0). */
export function detectHostVpnInterfaces(): readonly string[] {
  try {
    const ifaces = os.networkInterfaces();
    const detected: string[] = [];
    for (const [name, addrs] of Object.entries(ifaces)) {
      if (!addrs || addrs.length === 0) continue;
      const hasNonInternal = addrs.some((a) => !a.internal);
      if (hasNonInternal && VPN_IFACE_PATTERN.test(name)) {
        detected.push(name);
      }
    }
    return detected.sort();
  } catch {
    return [];
  }
}

interface PendingCdpCommand {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

class MinimalCdpClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCdpCommand>();
  private readonly eventListeners = new Set<(method: string, params: Record<string, unknown>, sessionId?: string) => void>();

  async connect(wsUrl: string): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        reject(new Error('Timeout ao conectar no WebSocket CDP do Chromium.'));
      }, 8000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('Erro ao abrir conexao CDP com o Chromium.'));
      });
      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            id?: number;
            result?: Record<string, unknown>;
            error?: { message?: string };
            method?: string;
            params?: Record<string, unknown>;
            sessionId?: string;
          };
          if (typeof msg.id === 'number') {
            const p = this.pending.get(msg.id);
            if (p) {
              this.pending.delete(msg.id);
              clearTimeout(p.timer);
              if (msg.error) {
                p.reject(new Error(msg.error.message || 'Erro CDP'));
              } else {
                p.resolve(msg.result ?? {});
              }
            }
          } else if (msg.method) {
            for (const listener of this.eventListeners) {
              try {
                listener(msg.method, msg.params ?? {}, msg.sessionId);
              } catch {}
            }
          }
        } catch {}
      });
      ws.addEventListener('close', () => {
        for (const [, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error('Conexao CDP encerrada.'));
        }
        this.pending.clear();
      });
    });
  }

  onEvent(
    fn: (method: string, params: Record<string, unknown>, sessionId?: string) => void,
  ): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  send(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Chromium CDP desconectado.'));
    }
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method };
    if (params) payload.params = params;
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout CDP no comando ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws!.send(JSON.stringify(payload));
    });
  }

  close(): void {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
    }
    this.pending.clear();
    this.eventListeners.clear();
  }
}

interface InternalSession {
  id: string;
  browserContextId: string;
  targetId: string;
  cdpSessionId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  trackerBlockEnabled: boolean;
  antiFingerprintEnabled: boolean;
  antiFpScriptId: string | null;
  blockedCount: number;
  strippedParamsCount: number;
  allowlistedDomains: Set<string>;
  userAgent: string;
  viewport: BrowserViewport;
  createdAt: string;
  identityNonce: string;
}

export class CdpChromiumBrowserProvider implements RemoteBrowserPort {
  readonly downloadsDir: string;
  private readonly bookmarksPath: string;
  private readonly executablePath: string | null;

  private chromeProc: ChildProcess | null = null;
  private tempProfileDir: string | null = null;
  private cdp: MinimalCdpClient | null = null;
  private launchPromise: Promise<void> | null = null;
  private uaRotationIdx = 0;

  private readonly sessions = new Map<string, InternalSession>();
  private readonly listeners = new Set<BrowserEventListener>();
  private readonly pendingDownloads = new Map<string, string>();
  private proxyStatus: BrowserProxyStatus;

  constructor(options: CdpChromiumProviderOptions) {
    this.downloadsDir = path.resolve(options.downloadsDir);
    this.bookmarksPath = path.resolve(options.bookmarksPath);
    this.executablePath = findChromiumExecutable(options.executablePath);

    const envProxy = (options.initialProxyUrl ?? process.env.CYBERBROWSER_PROXY_URL ?? '').trim();
    const hasEnvProxy = Boolean(envProxy && isValidProxyUrl(envProxy));
    const hostVpns = detectHostVpnInterfaces();
    this.proxyStatus = {
      mode: hasEnvProxy ? 'custom' : 'direct',
      configuredProxyUrl: hasEnvProxy ? envProxy : null,
      effectiveProxyUrl: null,
      proxyActive: false,
      fallbackActive: false,
      killSwitchEnabled: false,
      killSwitchTripped: false,
      hostVpnInterfaces: hostVpns,
      dnsStatus: hostVpns.length > 0 ? `Sistema via VPN (${hostVpns.join(', ')})` : 'Sistema (DoH/DNS local)',
      statusMessage: hasEnvProxy
        ? `Proxy configurado via ambiente (${envProxy}) — validando ao abrir sessao.`
        : hostVpns.length > 0
          ? `Interface VPN detectada no host (${hostVpns.join(', ')}). Configure WireGuard/WARP/Tor ou Kill-Switch na barra VPN.`
          : 'Conexao direta ativa (configure WireGuard, WARP, Tor ou SOCKS5 na barra VPN).',
      exitIp: 'verificando...',
    };
  }

  getStatus(): BrowserEngineStatus {
    return {
      available: Boolean(this.executablePath),
      executablePath: this.executablePath,
      activeSessions: this.sessions.size,
      maxSessions: MAX_BROWSER_SESSIONS,
      blockRuleCount: TRACKER_BLOCK_PATTERNS.length,
      proxy: {
        ...this.proxyStatus,
        hostVpnInterfaces: detectHostVpnInterfaces(),
      },
      downloadsDir: this.downloadsDir,
    };
  }

  listSessions(): readonly BrowserSessionSummary[] {
    return Array.from(this.sessions.values()).map((s) => this.toSummary(s));
  }

  subscribe(listener: BrowserEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: BrowserStreamEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {}
    }
  }

  private toSummary(s: InternalSession): BrowserSessionSummary {
    return {
      id: s.id,
      url: s.url,
      title: s.title,
      loading: s.loading,
      canGoBack: s.canGoBack,
      canGoForward: s.canGoForward,
      trackerBlockEnabled: s.trackerBlockEnabled,
      antiFingerprintEnabled: s.antiFingerprintEnabled,
      blockedCount: s.blockedCount,
      strippedParamsCount: s.strippedParamsCount,
      allowlistedDomains: Array.from(s.allowlistedDomains),
      userAgent: s.userAgent,
      viewport: { ...s.viewport },
      createdAt: s.createdAt,
      identityNonce: s.identityNonce,
    };
  }

  private nextPrivacyUserAgent(): string {
    const ua = PRIVACY_USER_AGENTS[this.uaRotationIdx % PRIVACY_USER_AGENTS.length]!;
    this.uaRotationIdx += 1;
    return ua;
  }

  private async ensureChromeRunning(): Promise<Result<MinimalCdpClient, DomainError>> {
    if (this.cdp && this.chromeProc && !this.chromeProc.killed) {
      return ok(this.cdp);
    }
    if (!this.executablePath) {
      return err(
        domainError(
          'FILE_IO_ERROR',
          'Chromium/Chrome/Edge nao encontrado no sistema. Instale Google Chrome/Edge ou defina CYBERBROWSER_CHROME_PATH.',
        ),
      );
    }

    if (!this.launchPromise) {
      this.launchPromise = this.spawnHeadlessChromium().finally(() => {
        this.launchPromise = null;
      });
    }

    try {
      await this.launchPromise;
      if (!this.cdp) {
        return err(domainError('TRANSPORT_CONNECT_FAILED', 'Falha ao iniciar Chromium CDP.'));
      }
      return ok(this.cdp);
    } catch (error) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
  }

  private async spawnHeadlessChromium(): Promise<void> {
    await fs.mkdir(this.downloadsDir, { recursive: true });
    this.tempProfileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberbrowser-ram-'));

    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${this.tempProfileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-translate',
      '--metrics-recording-only',
      '--mute-audio',
      '--hide-scrollbars',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-features=MediaRouter,InterestFeedContentSuggestions,OptimizationHints',
    ];
    if (process.platform === 'linux') {
      args.push('--no-sandbox', '--disable-setuid-sandbox');
    }

    const proc = spawn(this.executablePath!, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.chromeProc = proc;

    const wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timeout aguardando DevTools URL do Chromium. ${stderrBuf.slice(0, 200)}`));
      }, 12_000);

      const onData = (chunk: Buffer) => {
        stderrBuf += chunk.toString('utf8');
        const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match && match[1]) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      };

      proc.stderr?.on('data', onData);
      proc.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Chromium encerrou prematuramente (code=${code ?? 'null'}).`));
      });
      proc.once('error', (errProc) => {
        clearTimeout(timer);
        reject(errProc);
      });
    });

    const client = new MinimalCdpClient();
    await client.connect(wsUrl);
    this.cdp = client;

    // Watch CDP events for page title/URL updates, live ad/tracker blocks & internal OS raw binary downloads
    client.onEvent((method, params, cdpSessionId) => {
      if (method === 'Browser.downloadWillBegin') {
        const guid = typeof params.guid === 'string' ? params.guid : '';
        const suggested = typeof params.suggestedFilename === 'string' ? params.suggestedFilename : '';
        if (guid && suggested) {
          this.pendingDownloads.set(guid, path.basename(suggested));
        }
        return;
      }
      if (method === 'Browser.downloadProgress') {
        const guid = typeof params.guid === 'string' ? params.guid : '';
        const state = typeof params.state === 'string' ? params.state : '';
        if (state === 'completed') {
          void this.finalizeCompletedDownload(guid);
        } else if (state === 'canceled') {
          if (guid) this.pendingDownloads.delete(guid);
        }
        return;
      }
      if (!cdpSessionId) return;
      const session = Array.from(this.sessions.values()).find(
        (s) => s.cdpSessionId === cdpSessionId,
      );
      if (!session) return;

      if (method === 'Network.loadingFailed') {
        if (params.blockedReason === 'inspector') {
          session.blockedCount += 1;
          this.emit({ type: 'browser_session', session: this.toSummary(session) });
        }
        return;
      }

      if (method === 'Page.frameNavigated') {
        const frame = params.frame as { parentId?: string; url?: string } | undefined;
        if (frame && !frame.parentId && frame.url) {
          session.url = frame.url;
          this.emit({ type: 'browser_session', session: this.toSummary(session) });
        }
      } else if (method === 'Page.loadEventFired') {
        session.loading = false;
        void this.refreshSessionMeta(session);
      }
    });

    proc.once('exit', () => {
      this.cdp?.close();
      this.cdp = null;
      this.chromeProc = null;
      this.sessions.clear();
    });
  }

  private async finalizeCompletedDownload(guid: string): Promise<void> {
    const suggested = guid ? this.pendingDownloads.get(guid) : undefined;
    if (guid) this.pendingDownloads.delete(guid);

    // Safety fallback: if a Chromium build ever wrote the file under its GUID name, rename back to exact original filename
    if (guid && suggested) {
      const safeName = suggested.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
      if (safeName && safeName !== guid) {
        const guidPath = path.join(this.downloadsDir, guid);
        try {
          const stat = await fs.stat(guidPath);
          if (stat.isFile()) {
            const ext = path.extname(safeName);
            const stem = ext ? safeName.slice(0, -ext.length) : safeName;
            let targetPath = path.join(this.downloadsDir, safeName);
            for (let n = 1; n <= 99; n++) {
              try {
                await fs.access(targetPath);
                targetPath = path.join(this.downloadsDir, `${stem} (${n})${ext}`);
              } catch {
                break;
              }
            }
            await fs.rename(guidPath, targetPath);
          }
        } catch {
          // Already saved directly under its original filename via behavior:'allow'
        }
      }
    }

    await this.notifyLatestDownloads();
  }

  private async notifyLatestDownloads(): Promise<void> {
    const items = await this.listDownloads();
    if (items[0]) {
      this.emit({ type: 'browser_download', download: items[0] });
    }
  }

  private async resolveEffectiveProxy(): Promise<
    Result<{ readonly proxyUrl: string | null }, DomainError>
  > {
    const hostVpns = detectHostVpnInterfaces();
    if (this.proxyStatus.mode === 'direct' || !this.proxyStatus.configuredProxyUrl) {
      this.proxyStatus = {
        ...this.proxyStatus,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
      };
      return ok({ proxyUrl: null });
    }

    const reachable = await probeProxyReachable(this.proxyStatus.configuredProxyUrl);
    if (reachable) {
      this.proxyStatus = {
        ...this.proxyStatus,
        effectiveProxyUrl: this.proxyStatus.configuredProxyUrl,
        proxyActive: true,
        fallbackActive: false,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus: `Tunel ${this.proxyStatus.mode.toUpperCase()} (DNS remoto via SOCKS5)`,
        statusMessage: `Tunel ${this.proxyStatus.mode.toUpperCase()} ativo via ${this.proxyStatus.configuredProxyUrl}`,
      };
      return ok({ proxyUrl: this.proxyStatus.configuredProxyUrl });
    }

    // Modo WireGuard tambem reconhece interface WireGuard nativa ativa no sistema (wg0/utun/WireGuard)
    if (
      this.proxyStatus.mode === 'wireguard' &&
      hostVpns.some((name) => /^(wg|wireguard|utun)/i.test(name))
    ) {
      this.proxyStatus = {
        ...this.proxyStatus,
        effectiveProxyUrl: null,
        proxyActive: true,
        fallbackActive: false,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus: `WireGuard ativo no host (${hostVpns.join(', ')})`,
        statusMessage: `WireGuard detectado no sistema (${hostVpns.join(', ')}). Trafego protegido pelo tunel do host.`,
      };
      return ok({ proxyUrl: null });
    }

    // Kill-Switch ativado: bloqueia qualquer vazamento em conexao direta
    if (this.proxyStatus.killSwitchEnabled) {
      this.proxyStatus = {
        ...this.proxyStatus,
        effectiveProxyUrl: null,
        proxyActive: false,
        fallbackActive: false,
        killSwitchTripped: true,
        hostVpnInterfaces: hostVpns,
        dnsStatus: 'Bloqueado (Kill-Switch VPN ativo)',
        statusMessage: `KILL-SWITCH ATIVO: tunel ${this.proxyStatus.configuredProxyUrl} indisponivel — navegacao bloqueada para evitar vazamento de IP.`,
      };
      return err(
        domainError(
          'VALIDATION_ERROR',
          `Kill-Switch VPN ativo: tunel ${this.proxyStatus.configuredProxyUrl} indisponivel. Navegacao bloqueada para evitar vazamento de IP.`,
        ),
      );
    }

    this.proxyStatus = {
      ...this.proxyStatus,
      effectiveProxyUrl: null,
      proxyActive: false,
      fallbackActive: true,
      killSwitchTripped: false,
      hostVpnInterfaces: hostVpns,
      dnsStatus: 'Sistema (fallback direto)',
      statusMessage: `Proxy ${this.proxyStatus.configuredProxyUrl} indisponivel — fallback em conexao direta.`,
    };
    return ok({ proxyUrl: null });
  }

  private async applyPrivacyPolicy(cdp: MinimalCdpClient, session: InternalSession): Promise<void> {
    await cdp.send('Network.enable', {}, session.cdpSessionId);
    const domainAllowlisted = isHostAllowlisted(
      session.url,
      Array.from(session.allowlistedDomains),
    );
    const effectiveBlocker = session.trackerBlockEnabled && !domainAllowlisted;

    if (effectiveBlocker) {
      await cdp.send(
        'Network.setBlockedURLs',
        { urls: [...TRACKER_BLOCK_PATTERNS] },
        session.cdpSessionId,
      );
      await cdp
        .send(
          'Network.setExtraHTTPHeaders',
          { headers: { 'Sec-GPC': '1', DNT: '1' } },
          session.cdpSessionId,
        )
        .catch(() => {});
      await cdp.send(
        'Network.setUserAgentOverride',
        {
          userAgent: session.userAgent,
          acceptLanguage: 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        },
        session.cdpSessionId,
      );
    } else {
      await cdp.send('Network.setBlockedURLs', { urls: [] }, session.cdpSessionId);
      await cdp
        .send('Network.setExtraHTTPHeaders', { headers: {} }, session.cdpSessionId)
        .catch(() => {});
    }

    // Protecao Anti-Fingerprint + WebRTC Leak por documento
    if (session.antiFpScriptId) {
      await cdp
        .send(
          'Page.removeScriptToEvaluateOnNewDocument',
          { identifier: session.antiFpScriptId },
          session.cdpSessionId,
        )
        .catch(() => {});
      session.antiFpScriptId = null;
    }

    if (session.antiFingerprintEnabled && !domainAllowlisted) {
      const source = buildAntiFingerprintScript(session.identityNonce, {
        blockSendBeacon: effectiveBlocker,
      });
      const added = (await cdp
        .send(
          'Page.addScriptToEvaluateOnNewDocument',
          { source },
          session.cdpSessionId,
        )
        .catch(() => ({}))) as { identifier?: string };
      session.antiFpScriptId = typeof added.identifier === 'string' ? added.identifier : null;
    }
  }

  private async refreshSessionMeta(session: InternalSession): Promise<void> {
    if (!this.cdp) return;
    try {
      const nav = (await this.cdp.send(
        'Page.getNavigationHistory',
        {},
        session.cdpSessionId,
      )) as {
        currentIndex?: number;
        entries?: Array<{ url?: string; title?: string }>;
      };
      const idx = nav.currentIndex ?? 0;
      const entries = nav.entries ?? [];
      const cur = entries[idx];
      if (cur?.url) session.url = cur.url;
      if (cur?.title) session.title = cur.title;
      session.canGoBack = idx > 0;
      session.canGoForward = idx < entries.length - 1;
      this.emit({ type: 'browser_session', session: this.toSummary(session) });
    } catch {}
  }

  async createSession(
    req?: Partial<CreateBrowserSessionRequest>,
  ): Promise<Result<BrowserSessionSummary, DomainError>> {
    if (this.sessions.size >= MAX_BROWSER_SESSIONS) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          `Limite maximo de ${MAX_BROWSER_SESSIONS} sessoes simultaneas no CyberBrowser atingido.`,
        ),
      );
    }

    // Valida Kill-Switch antes mesmo de abrir sessao no Chromium
    const proxyRes = await this.resolveEffectiveProxy();
    if (!proxyRes.ok) return proxyRes;
    const effectiveProxy = proxyRes.value.proxyUrl;

    const cdpRes = await this.ensureChromeRunning();
    if (!cdpRes.ok) return cdpRes;
    const cdp = cdpRes.value;

    const targetUrl = normalizeBrowserUrl(req?.url ?? DEFAULT_BROWSER_HOME_URL) ?? DEFAULT_BROWSER_HOME_URL;
    const trackerBlockEnabled = req?.trackerBlockEnabled ?? true;
    const antiFingerprintEnabled = req?.antiFingerprintEnabled ?? true;
    const viewport: BrowserViewport = req?.viewport ?? { ...DEFAULT_BROWSER_VIEWPORT };

    try {
      const ctxParams: Record<string, unknown> = { disposeOnDetach: true };
      if (effectiveProxy) {
        ctxParams.proxyServer = effectiveProxy;
      }
      const ctxRes = (await cdp.send('Target.createBrowserContext', ctxParams)) as {
        browserContextId: string;
      };
      const browserContextId = ctxRes.browserContextId;

      // Redirect all downloads strictly to OS internal storage as pure raw binary preserving exact filename/extension
      await fs.mkdir(this.downloadsDir, { recursive: true });
      await cdp
        .send('Browser.setDownloadBehavior', {
          behavior: 'allow',
          browserContextId,
          downloadPath: this.downloadsDir,
          eventsEnabled: true,
        })
        .catch(() => {});

      const targetRes = (await cdp.send('Target.createTarget', {
        url: 'about:blank',
        browserContextId,
        width: viewport.width,
        height: viewport.height,
      })) as { targetId: string };

      const attachRes = (await cdp.send('Target.attachToTarget', {
        targetId: targetRes.targetId,
        flatten: true,
      })) as { sessionId: string };

      const session: InternalSession = {
        id: `cb_${crypto.randomBytes(4).toString('hex')}`,
        browserContextId,
        targetId: targetRes.targetId,
        cdpSessionId: attachRes.sessionId,
        url: 'about:blank',
        title: 'Nova Sessao Privada',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        trackerBlockEnabled,
        antiFingerprintEnabled,
        antiFpScriptId: null,
        blockedCount: 0,
        strippedParamsCount: 0,
        allowlistedDomains: new Set<string>(),
        userAgent: this.nextPrivacyUserAgent(),
        viewport,
        createdAt: new Date().toISOString(),
        identityNonce: crypto.randomBytes(4).toString('hex'),
      };

      await cdp.send('Page.enable', {}, session.cdpSessionId);
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        {
          width: viewport.width,
          height: viewport.height,
          deviceScaleFactor: 1,
          mobile: false,
        },
        session.cdpSessionId,
      );
      await this.applyPrivacyPolicy(cdp, session);

      this.sessions.set(session.id, session);

      if (targetUrl && targetUrl !== 'about:blank') {
        await this.navigate(session.id, targetUrl);
      }

      const summary = this.toSummary(session);
      this.emit({ type: 'browser_session', session: summary });
      return ok(summary);
    } catch (error) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Falha ao criar sessao remota: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async closeSession(sessionId: string): Promise<Result<boolean, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return err(domainError('VALIDATION_ERROR', 'Sessao do CyberBrowser nao encontrada.'));
    }
    this.sessions.delete(sessionId);

    if (this.cdp) {
      await this.cdp
        .send('Target.closeTarget', { targetId: session.targetId })
        .catch(() => {});
      await this.cdp
        .send('Target.disposeBrowserContext', { browserContextId: session.browserContextId })
        .catch(() => {});
    }
    return ok(true);
  }

  async navigate(
    sessionId: string,
    rawUrl: string,
  ): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    const normalized = normalizeBrowserUrl(rawUrl);
    if (!normalized) {
      return err(domainError('VALIDATION_ERROR', 'URL invalida ou esquema bloqueado.'));
    }

    // Revalida Kill-Switch antes de navegar para URL externa
    if (normalized !== 'about:blank' && this.proxyStatus.killSwitchEnabled) {
      const proxyRes = await this.resolveEffectiveProxy();
      if (!proxyRes.ok) return proxyRes;
    }

    const domainAllowlisted = isHostAllowlisted(
      normalized,
      Array.from(session.allowlistedDomains),
    );
    let url = normalized;
    if (session.trackerBlockEnabled && !domainAllowlisted) {
      const stripped = stripTrackingParams(normalized);
      url = stripped.cleanUrl;
      if (stripped.removedParams.length > 0) {
        session.strippedParamsCount += stripped.removedParams.length;
      }
    }

    try {
      session.loading = true;
      session.url = url;
      await this.applyPrivacyPolicy(this.cdp, session);
      await this.cdp.send('Page.navigate', { url }, session.cdpSessionId);
      // Brief settle so fast pages render before first frame capture
      await new Promise((r) => setTimeout(r, 260));
      session.loading = false;
      await this.refreshSessionMeta(session);
      const frameRes = await this.captureFrame(sessionId);
      if (frameRes.ok) {
        this.emit({ type: 'browser_frame', frame: frameRes.value });
      }
      return ok(this.toSummary(session));
    } catch (error) {
      session.loading = false;
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Falha ao navegar: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async goBack(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    try {
      const nav = (await this.cdp.send('Page.getNavigationHistory', {}, session.cdpSessionId)) as {
        currentIndex?: number;
        entries?: Array<{ id: number }>;
      };
      const idx = nav.currentIndex ?? 0;
      const target = nav.entries?.[idx - 1];
      if (target) {
        await this.cdp.send(
          'Page.navigateToHistoryEntry',
          { entryId: target.id },
          session.cdpSessionId,
        );
        await new Promise((r) => setTimeout(r, 220));
        await this.refreshSessionMeta(session);
      }
      return ok(this.toSummary(session));
    } catch (error) {
      return err(domainError('TRANSPORT_CONNECT_FAILED', String(error)));
    }
  }

  async goForward(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    try {
      const nav = (await this.cdp.send('Page.getNavigationHistory', {}, session.cdpSessionId)) as {
        currentIndex?: number;
        entries?: Array<{ id: number }>;
      };
      const idx = nav.currentIndex ?? 0;
      const target = nav.entries?.[idx + 1];
      if (target) {
        await this.cdp.send(
          'Page.navigateToHistoryEntry',
          { entryId: target.id },
          session.cdpSessionId,
        );
        await new Promise((r) => setTimeout(r, 220));
        await this.refreshSessionMeta(session);
      }
      return ok(this.toSummary(session));
    } catch (error) {
      return err(domainError('TRANSPORT_CONNECT_FAILED', String(error)));
    }
  }

  async reload(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    try {
      await this.cdp.send('Page.reload', { ignoreCache: false }, session.cdpSessionId);
      await new Promise((r) => setTimeout(r, 240));
      await this.refreshSessionMeta(session);
      return ok(this.toSummary(session));
    } catch (error) {
      return err(domainError('TRANSPORT_CONNECT_FAILED', String(error)));
    }
  }

  async toggleTrackerBlocker(
    sessionId: string,
    enabled?: boolean,
  ): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    session.trackerBlockEnabled =
      typeof enabled === 'boolean' ? enabled : !session.trackerBlockEnabled;
    await this.applyPrivacyPolicy(this.cdp, session);
    const summary = this.toSummary(session);
    this.emit({ type: 'browser_session', session: summary });
    return ok(summary);
  }

  async toggleAntiFingerprint(
    sessionId: string,
    enabled?: boolean,
  ): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    session.antiFingerprintEnabled =
      typeof enabled === 'boolean' ? enabled : !session.antiFingerprintEnabled;
    await this.applyPrivacyPolicy(this.cdp, session);
    const summary = this.toSummary(session);
    this.emit({ type: 'browser_session', session: summary });
    return ok(summary);
  }

  async toggleDomainException(
    sessionId: string,
    domain: string,
  ): Promise<Result<BrowserSessionSummary, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    const clean = domain.trim().toLowerCase().replace(/^www\./, '');
    if (session.allowlistedDomains.has(clean)) {
      session.allowlistedDomains.delete(clean);
    } else {
      session.allowlistedDomains.add(clean);
    }
    await this.applyPrivacyPolicy(this.cdp, session);
    const summary = this.toSummary(session);
    this.emit({ type: 'browser_session', session: summary });
    return ok(summary);
  }

  async newIdentity(sessionId: string): Promise<Result<BrowserSessionSummary, DomainError>> {
    const existing = this.sessions.get(sessionId);
    if (!existing) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada para Nova Identidade.'));
    }
    const prevViewport = { ...existing.viewport };
    const prevBlocker = existing.trackerBlockEnabled;
    const prevAntiFp = existing.antiFingerprintEnabled;
    await this.closeSession(sessionId);
    return this.createSession({
      url: 'about:blank',
      trackerBlockEnabled: prevBlocker,
      antiFingerprintEnabled: prevAntiFp,
      viewport: prevViewport,
    });
  }

  async dispatchInput(
    sessionId: string,
    input: BrowserInputEvent,
  ): Promise<Result<BrowserFrameSnapshot | null, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }

    try {
      if (input.kind === 'click') {
        const btn = input.button ?? 'left';
        const count = input.clickCount ?? 1;
        await this.cdp.send(
          'Input.dispatchMouseEvent',
          { type: 'mouseMoved', x: input.x, y: input.y },
          session.cdpSessionId,
        );
        await this.cdp.send(
          'Input.dispatchMouseEvent',
          { type: 'mousePressed', x: input.x, y: input.y, button: btn, clickCount: count },
          session.cdpSessionId,
        );
        await this.cdp.send(
          'Input.dispatchMouseEvent',
          { type: 'mouseReleased', x: input.x, y: input.y, button: btn, clickCount: count },
          session.cdpSessionId,
        );
      } else if (input.kind === 'move') {
        await this.cdp.send(
          'Input.dispatchMouseEvent',
          { type: 'mouseMoved', x: input.x, y: input.y },
          session.cdpSessionId,
        );
        return ok(null);
      } else if (input.kind === 'wheel') {
        await this.cdp.send(
          'Input.dispatchMouseEvent',
          {
            type: 'mouseWheel',
            x: input.x,
            y: input.y,
            deltaX: input.deltaX,
            deltaY: input.deltaY,
          },
          session.cdpSessionId,
        );
      } else if (input.kind === 'type') {
        await this.cdp.send('Input.insertText', { text: input.text }, session.cdpSessionId);
      } else if (input.kind === 'key') {
        await this.cdp.send(
          'Input.dispatchKeyEvent',
          {
            type: 'keyDown',
            key: input.key,
            code: input.code,
            modifiers: input.modifiers ?? 0,
            windowsVirtualKeyCode: input.key === 'Enter' ? 13 : input.key === 'Backspace' ? 8 : undefined,
          },
          session.cdpSessionId,
        );
        await this.cdp.send(
          'Input.dispatchKeyEvent',
          {
            type: 'keyUp',
            key: input.key,
            code: input.code,
            modifiers: input.modifiers ?? 0,
          },
          session.cdpSessionId,
        );
      } else if (input.kind === 'resize') {
        session.viewport = { width: input.width, height: input.height };
        await this.cdp.send(
          'Emulation.setDeviceMetricsOverride',
          {
            width: input.width,
            height: input.height,
            deviceScaleFactor: 1,
            mobile: false,
          },
          session.cdpSessionId,
        );
      }

      await new Promise((r) => setTimeout(r, 90));
      await this.refreshSessionMeta(session);
      const frame = await this.captureFrame(sessionId);
      if (frame.ok) {
        this.emit({ type: 'browser_frame', frame: frame.value });
        return ok(frame.value);
      }
      return ok(null);
    } catch (error) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Erro ao enviar interacao: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async captureFrame(sessionId: string): Promise<Result<BrowserFrameSnapshot, DomainError>> {
    const session = this.sessions.get(sessionId);
    if (!session || !this.cdp) {
      return err(domainError('VALIDATION_ERROR', 'Sessao nao encontrada.'));
    }
    try {
      const res = (await this.cdp.send(
        'Page.captureScreenshot',
        { format: 'jpeg', quality: 68 },
        session.cdpSessionId,
      )) as { data?: string };
      return ok({
        sessionId: session.id,
        format: 'jpeg',
        dataB64: res.data ?? '',
        width: session.viewport.width,
        height: session.viewport.height,
        url: session.url,
        title: session.title,
        timestamp: Date.now(),
      });
    } catch (error) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Falha ao capturar frame: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async configureProxy(
    req: ConfigureProxyRequest,
  ): Promise<Result<BrowserProxyStatus, DomainError>> {
    const mode: BrowserProxyMode = req.mode;
    const hostVpns = detectHostVpnInterfaces();
    const killSwitchEnabled =
      typeof req.killSwitchEnabled === 'boolean'
        ? req.killSwitchEnabled
        : this.proxyStatus.killSwitchEnabled;

    if (mode === 'direct') {
      this.proxyStatus = {
        mode: 'direct',
        configuredProxyUrl: null,
        effectiveProxyUrl: null,
        proxyActive: false,
        fallbackActive: false,
        killSwitchEnabled: false,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus:
          hostVpns.length > 0 ? `Sistema via VPN (${hostVpns.join(', ')})` : 'Sistema (DoH/DNS local)',
        statusMessage: 'Conexao direta ativa (sem proxy).',
        exitIp: this.proxyStatus.exitIp,
      };
      return ok({ ...this.proxyStatus });
    }

    const proxyUrl = req.proxyUrl ?? '';
    if (!isValidProxyUrl(proxyUrl)) {
      return err(domainError('VALIDATION_ERROR', 'URL de proxy invalida.'));
    }

    const reachable = await probeProxyReachable(proxyUrl);
    if (reachable) {
      this.proxyStatus = {
        mode,
        configuredProxyUrl: proxyUrl,
        effectiveProxyUrl: proxyUrl,
        proxyActive: true,
        fallbackActive: false,
        killSwitchEnabled,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus: `Tunel ${mode.toUpperCase()} (DNS remoto via SOCKS5)`,
        statusMessage: `Tunel ${mode.toUpperCase()} conectado (${proxyUrl}). Novas sessoes/identidades usarao este tunel.`,
        exitIp: this.proxyStatus.exitIp,
      };
    } else if (mode === 'wireguard' && hostVpns.some((name) => /^(wg|wireguard|utun)/i.test(name))) {
      this.proxyStatus = {
        mode,
        configuredProxyUrl: proxyUrl,
        effectiveProxyUrl: null,
        proxyActive: true,
        fallbackActive: false,
        killSwitchEnabled,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus: `WireGuard ativo no host (${hostVpns.join(', ')})`,
        statusMessage: `WireGuard detectado no sistema (${hostVpns.join(', ')}). Trafego protegido pelo tunel do host.`,
        exitIp: this.proxyStatus.exitIp,
      };
    } else if (killSwitchEnabled) {
      this.proxyStatus = {
        mode,
        configuredProxyUrl: proxyUrl,
        effectiveProxyUrl: null,
        proxyActive: false,
        fallbackActive: false,
        killSwitchEnabled: true,
        killSwitchTripped: true,
        hostVpnInterfaces: hostVpns,
        dnsStatus: 'Bloqueado (Kill-Switch VPN ativo)',
        statusMessage: `KILL-SWITCH ATIVO: tunel ${proxyUrl} inacessivel — navegacao bloqueada para evitar vazamento de IP.`,
        exitIp: this.proxyStatus.exitIp,
      };
    } else {
      this.proxyStatus = {
        mode,
        configuredProxyUrl: proxyUrl,
        effectiveProxyUrl: null,
        proxyActive: false,
        fallbackActive: true,
        killSwitchEnabled: false,
        killSwitchTripped: false,
        hostVpnInterfaces: hostVpns,
        dnsStatus: 'Sistema (fallback direto)',
        statusMessage: `Proxy ${proxyUrl} inacessivel — fallback automatico para conexao direta.`,
        exitIp: this.proxyStatus.exitIp,
      };
    }

    return ok({ ...this.proxyStatus });
  }

  async refreshExitIp(): Promise<BrowserProxyStatus> {
    const hostVpns = detectHostVpnInterfaces();
    if (this.proxyStatus.killSwitchTripped) {
      this.proxyStatus = {
        ...this.proxyStatus,
        hostVpnInterfaces: hostVpns,
        exitIp: 'BLOQUEADO (Kill-Switch)',
      };
      return { ...this.proxyStatus };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('https://api.ipify.org?format=json', {
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const data = (await res.json()) as { ip?: string };
        if (data.ip) {
          this.proxyStatus = {
            ...this.proxyStatus,
            hostVpnInterfaces: hostVpns,
            exitIp: this.proxyStatus.proxyActive ? `${data.ip} (via ${this.proxyStatus.mode.toUpperCase()})` : data.ip,
          };
          return { ...this.proxyStatus };
        }
      }
    } catch {
      // Offline / network restricted sandbox
    }
    this.proxyStatus = {
      ...this.proxyStatus,
      hostVpnInterfaces: hostVpns,
      exitIp: this.proxyStatus.proxyActive ? 'proxy ativo (LAN)' : 'local / offline',
    };
    return { ...this.proxyStatus };
  }

  // ================= INTERNAL OS BOOKMARKS (NEVER IN HOST BROWSER) =================
  async listBookmarks(): Promise<readonly BrowserBookmark[]> {
    try {
      const raw = await fs.readFile(this.bookmarksPath, 'utf8');
      const parsed = JSON.parse(raw) as BrowserBookmark[];
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Seed defaults strictly inside OS storage
      const seeded: BrowserBookmark[] = DEFAULT_BOOKMARKS.map((b, idx) => ({
        id: `bm_default_${idx + 1}`,
        title: b.title,
        url: b.url,
        createdAt: new Date().toISOString(),
      }));
      await this.writeBookmarks(seeded);
      return seeded;
    }
    return [];
  }

  async addBookmark(req: CreateBookmarkRequest): Promise<Result<BrowserBookmark, DomainError>> {
    const list = [...(await this.listBookmarks())];
    const bookmark: BrowserBookmark = {
      id: `bm_${crypto.randomBytes(4).toString('hex')}`,
      title: req.title,
      url: req.url,
      createdAt: new Date().toISOString(),
    };
    list.unshift(bookmark);
    await this.writeBookmarks(list.slice(0, 80));
    return ok(bookmark);
  }

  async removeBookmark(id: string): Promise<Result<boolean, DomainError>> {
    const list = await this.listBookmarks();
    const filtered = list.filter((b) => b.id !== id);
    if (filtered.length === list.length) {
      return err(domainError('VALIDATION_ERROR', 'Favorito nao encontrado.'));
    }
    await this.writeBookmarks(filtered);
    return ok(true);
  }

  private async writeBookmarks(list: readonly BrowserBookmark[]): Promise<void> {
    await fs.mkdir(path.dirname(this.bookmarksPath), { recursive: true });
    await fs.writeFile(this.bookmarksPath, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
  }

  // ================= INTERNAL OS DOWNLOADS =================
  async listDownloads(): Promise<readonly BrowserDownloadItem[]> {
    try {
      await fs.mkdir(this.downloadsDir, { recursive: true });
      const entries = await fs.readdir(this.downloadsDir, { withFileTypes: true });
      const items: BrowserDownloadItem[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.endsWith('.crdownload') || entry.name.endsWith('.tmp')) continue;
        const full = path.join(this.downloadsDir, entry.name);
        const stat = await fs.stat(full);
        items.push({
          fileName: entry.name,
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
          relativePath: `Downloads/${entry.name}`,
        });
      }
      return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } catch {
      return [];
    }
  }

  async getDownloadFile(
    fileName: string,
  ): Promise<Result<{ readonly fileName: string; readonly data: Buffer }, DomainError>> {
    const base = path.basename(fileName);
    if (!base || base !== fileName || base.includes('..')) {
      return err(domainError('VALIDATION_ERROR', 'Nome de arquivo invalido.'));
    }
    const resolved = path.resolve(this.downloadsDir, base);
    if (!resolved.startsWith(this.downloadsDir)) {
      return err(domainError('VALIDATION_ERROR', 'Caminho fora do diretorio de downloads interno.'));
    }
    try {
      const data = await fs.readFile(resolved);
      return ok({ fileName: base, data });
    } catch {
      return err(domainError('FILE_IO_ERROR', 'Arquivo nao encontrado nos downloads internos.'));
    }
  }

  async dispose(): Promise<void> {
    for (const id of Array.from(this.sessions.keys())) {
      await this.closeSession(id);
    }
    this.cdp?.close();
    this.cdp = null;
    if (this.chromeProc) {
      try {
        this.chromeProc.kill('SIGKILL');
      } catch {}
      this.chromeProc = null;
    }
    if (this.tempProfileDir) {
      const dir = this.tempProfileDir;
      this.tempProfileDir = null;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    this.listeners.clear();
  }
}
