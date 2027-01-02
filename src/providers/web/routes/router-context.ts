/**
 * Contexto compartilhado e utilitários HTTP/SSE para os roteadores por feature do HttpUiServer.
 * Cada roteador retorna `true` se respondeu à requisição ou `false` para seguir a cadeia.
 */

import type http from 'node:http';
import type { UiSessionController } from '../../../application/ui-session-controller.js';
import type { ArcadeGamesServicePort } from '../../../ports/arcade-games-port.js';
import type { AssistantServicePort } from '../../../ports/assistant-port.js';
import type { BombermanServicePort } from '../../../ports/bomberman-port.js';
import type { RemoteBrowserPort } from '../../../ports/browser-port.js';
import type { DeadDropStorePort } from '../../../ports/deaddrop-port.js';
import type { EmulatorSaveStatePort } from '../../../ports/emulator-port.js';
import type { HomelabPort } from '../../../ports/homelab-port.js';
import type { PadHubServicePort } from '../../../ports/pad-port.js';
import type { SessionSnapshotPort } from '../../../ports/session-snapshot-port.js';
import type { TelemetryProviderPort } from '../../../ports/telemetry-port.js';
import type { WifiBridgePort } from '../../../ports/wifi-bridge-port.js';
import type { YgoDatabasePort, YgoRoguelikeServicePort } from '../../../ports/ygo-port.js';
import type { AppRegistryProvider } from '../../apps/app-registry.js';
import type { CifraChainSandboxProvider } from '../../crypto/cifrachain-sandbox.js';
import type { GitHubSessionProvider } from '../../github/github-session-provider.js';
import type { RssFeedProvider } from '../../rss/rss-feed-provider.js';
import type { OsStorageProvider } from '../../storage/os-storage-provider.js';
import type { OpenMeteoProvider } from '../../weather/open-meteo-provider.js';

// 38 MiB comporta arquivos binários de 25 MiB mesmo em base64 dentro de JSON (~33,4 MiB)
export const MAX_API_BODY_BYTES = 38 * 1024 * 1024;
// Buffer efêmero em RAM para sessão de ROM de emuladores (64 MiB)
export const MAX_EMULATOR_ROM_BYTES = 64 * 1024 * 1024;

export interface ActiveEmulatorRomSession {
  readonly token: string;
  readonly fileName: string;
  readonly data: Buffer;
}

export interface HttpRouterContext {
  readonly controller: UiSessionController;
  readonly appRegistry?: AppRegistryProvider;
  readonly weatherProvider?: OpenMeteoProvider;
  readonly githubProvider?: GitHubSessionProvider;
  readonly rssProvider?: RssFeedProvider;
  readonly deadDropStore?: DeadDropStorePort;
  readonly telemetryProvider?: TelemetryProviderPort;
  readonly sandboxProvider?: CifraChainSandboxProvider;
  readonly bombermanService?: BombermanServicePort;
  readonly padHubService?: PadHubServicePort;
  readonly emulatorSaveStore?: EmulatorSaveStatePort;
  readonly browserProvider?: RemoteBrowserPort;
  readonly osStorageProvider?: OsStorageProvider;
  readonly arcadeGamesService?: ArcadeGamesServicePort;
  readonly sessionSnapshotProvider?: SessionSnapshotPort;
  readonly homelabProvider?: HomelabPort;
  readonly assistantService?: AssistantServicePort;
  readonly ygoDatabase?: YgoDatabasePort;
  readonly ygoRoguelikeService?: YgoRoguelikeServicePort;
  readonly wifiBridge: WifiBridgePort;
  readonly publicDir: string;
  readonly host: string;
  getPort(): number;
  readonly sseClients: Set<http.ServerResponse>;
  readonly bombermanSseClients: Set<http.ServerResponse>;
  readonly padSseClients: Set<http.ServerResponse>;
  readonly arcadeSseClients: Set<http.ServerResponse>;
  broadcastSse(event: unknown): void;
  getActiveEmulatorRom(): ActiveEmulatorRomSession | null;
  setActiveEmulatorRom(session: ActiveEmulatorRomSession | null): void;
}

export type FeatureRouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  urlObj: URL,
  pathname: string,
  method: string,
  ctx: HttpRouterContext,
) => Promise<boolean>;

export function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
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

export async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const raw = await readRawBody(req, MAX_API_BODY_BYTES);
  try {
    const text = raw.toString('utf8');
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error('JSON invalido no corpo da requisicao');
  }
}

export function decodeUriHeader(header: string | string[] | undefined): string {
  const val = typeof header === 'string' ? header : Array.isArray(header) ? header[0] ?? '' : '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}
