/**
 * REA Composition Root: wires domain services with concrete provider implementations.
 */

import path from 'node:path';
import { PeerNodeService, type PeerNodeConfig } from '../application/peer-node-service.js';
import { RoomServerService, type RoomServerConfig } from '../application/room-server-service.js';
import { UiSessionController } from '../application/ui-session-controller.js';
import { BombermanService } from '../application/bomberman-service.js';
import { PadHubService } from '../application/pad-hub-service.js';
import { ArcadeGamesService } from '../application/arcade/arcade-games-service.js';
import { AssistantService } from '../application/assistant-service.js';
import { YgoRoguelikeService } from '../application/ygo/ygo-roguelike-service.js';
import type { AssistantConfig } from '../domain/assistant-types.js';
import type { LocalIdentityKeys, WebOsProfile } from '../domain/types.js';
import type {
  ArcadeGamesServicePort,
  AssistantServicePort,
  BombermanServicePort,
  EmulatorSaveStatePort,
  HomelabPort,
  LlmInferencePort,
  PadHubServicePort,
  RemoteBrowserPort,
  SessionSnapshotPort,
  TerminalOutputPort,
  YgoDatabasePort,
  YgoRoguelikeServicePort,
  YgoSaveStorePort,
} from '../ports/index.js';
import { JimpAsciiConverter } from '../providers/ascii/jimp-ascii-converter.js';
import { CifraChainCryptoProvider } from '../providers/crypto/cifrachain-crypto.js';
import {
  JsonlHistoryStore,
  LocalFileStore,
  loadIdentityKeys,
  saveIdentityKeys,
} from '../providers/storage/local-storage.js';
import { OsStorageProvider } from '../providers/storage/os-storage-provider.js';
import { AppRegistryProvider } from '../providers/apps/app-registry.js';
import { BuiltinSkillRegistry } from '../providers/assistant/builtin-skills.js';
import { JsonlAssistantAuditLogger } from '../providers/assistant/jsonl-audit-logger.js';
import { LocalLlmProvider } from '../providers/assistant/local-llm-provider.js';
import { LocalAssistantMemoryStore } from '../providers/assistant/local-memory-store.js';
import { AssistantOsBridge } from '../providers/assistant/os-bridge.js';
import { LocalPersonaStore } from '../providers/assistant/persona-store.js';
import { CdpChromiumBrowserProvider } from '../providers/browser/cdp-chromium-provider.js';
import { CifraChainSandboxProvider } from '../providers/crypto/cifrachain-sandbox.js';
import { DeadDropStore } from '../providers/deaddrop/dead-drop-store.js';
import { LocalEmulatorSaveStateStore } from '../providers/emulators/save-state-store.js';
import { GitHubSessionProvider } from '../providers/github/github-session-provider.js';
import { LocalHomelabProvider } from '../providers/homelab/local-homelab-provider.js';
import { RssFeedProvider } from '../providers/rss/rss-feed-provider.js';
import { LocalSessionSnapshotProvider } from '../providers/session/session-snapshot-provider.js';
import { TelemetryProvider } from '../providers/telemetry/telemetry-provider.js';
import { OpenMeteoProvider } from '../providers/weather/open-meteo-provider.js';
import { HttpUiServer } from '../providers/web/http-ui-server.js';
import { LocalYgoSaveStore } from '../providers/ygo/ygo-save-store.js';
import { YgoProDeckProvider } from '../providers/ygo/ygoprodeck-provider.js';

export async function resolveOrCreateIdentity(
  cryptoProvider: CifraChainCryptoProvider,
  identityPath?: string,
): Promise<LocalIdentityKeys> {
  if (identityPath) {
    const loaded = await loadIdentityKeys(identityPath);
    if (loaded.ok) return loaded.value;
    const generated = cryptoProvider.generateIdentity();
    await saveIdentityKeys(identityPath, generated);
    return generated;
  }
  return cryptoProvider.generateIdentity();
}

export async function createRoomServerRuntime(options: {
  config: RoomServerConfig;
  identityPath?: string;
  historyPath?: string;
  enableHistory?: boolean;
  logger?: (line: string) => void;
}): Promise<RoomServerService> {
  const crypto = new CifraChainCryptoProvider();
  const localKeys = await resolveOrCreateIdentity(crypto, options.identityPath);
  const history = new JsonlHistoryStore(
    options.historyPath ?? path.join(process.cwd(), '.netterm-chat', 'server-history.jsonl'),
    options.enableHistory ?? true,
  );

  return new RoomServerService({
    config: options.config,
    crypto,
    history,
    localKeys,
    logger: options.logger,
  });
}

export async function createPeerNodeRuntime(options: {
  config: PeerNodeConfig;
  terminal: TerminalOutputPort;
  downloadsDir?: string;
  identityPath?: string;
  historyPath?: string;
  enableHistory?: boolean;
}): Promise<PeerNodeService> {
  const crypto = new CifraChainCryptoProvider();
  const asciiConverter = new JimpAsciiConverter();
  const fileStore = new LocalFileStore(
    options.downloadsDir ?? path.join(process.cwd(), 'downloads'),
  );
  const history = new JsonlHistoryStore(
    options.historyPath ??
      path.join(process.cwd(), '.netterm-chat', `${options.config.mode}-history.jsonl`),
    options.enableHistory ?? true,
  );
  const localKeys = await resolveOrCreateIdentity(crypto, options.identityPath);

  return new PeerNodeService({
    config: options.config,
    crypto,
    asciiConverter,
    fileStore,
    history,
    terminal: options.terminal,
    localKeys,
  });
}

export async function createWebUiRuntime(options: {
  uiHost?: string;
  uiPort?: number;
  profile?: WebOsProfile;
  nick?: string;
  downloadsDir?: string;
  identityPath?: string;
  historyPath?: string;
  customAppsPath?: string;
  weatherProvider?: OpenMeteoProvider;
  githubProvider?: GitHubSessionProvider;
  rssProvider?: RssFeedProvider;
  deadDropStore?: DeadDropStore;
  telemetryProvider?: TelemetryProvider;
  sandboxProvider?: CifraChainSandboxProvider;
  bombermanService?: BombermanServicePort;
  padHubService?: PadHubServicePort;
  emulatorSavesDir?: string;
  emulatorSaveStore?: EmulatorSaveStatePort;
  browserDownloadsDir?: string;
  browserBookmarksPath?: string;
  browserProvider?: RemoteBrowserPort;
  osStorageDir?: string;
  osStorageProvider?: OsStorageProvider;
  arcadeGamesService?: ArcadeGamesServicePort;
  sessionSnapshotsDir?: string;
  sessionSnapshotProvider?: SessionSnapshotPort;
  homelabStorePath?: string;
  homelabProvider?: HomelabPort;
  assistantDir?: string;
  assistantConfig?: Partial<AssistantConfig>;
  assistantLlm?: LlmInferencePort;
  assistantService?: AssistantServicePort;
  ygoCacheDir?: string;
  ygoAssetsDir?: string;
  ygoSavesDir?: string;
  ygoDatabase?: YgoDatabasePort;
  ygoSaveStore?: YgoSaveStorePort;
  ygoRoguelikeService?: YgoRoguelikeServicePort;
  publicDir?: string;
}): Promise<{
  readonly profile: WebOsProfile;
  readonly server: HttpUiServer;
  readonly controller: UiSessionController;
  readonly appRegistry: AppRegistryProvider;
  readonly weatherProvider: OpenMeteoProvider;
  readonly githubProvider: GitHubSessionProvider;
  readonly rssProvider: RssFeedProvider;
  readonly deadDropStore: DeadDropStore;
  readonly telemetryProvider: TelemetryProvider;
  readonly sandboxProvider: CifraChainSandboxProvider;
  readonly bombermanService: BombermanServicePort;
  readonly padHubService: PadHubServicePort;
  readonly emulatorSaveStore: EmulatorSaveStatePort;
  readonly browserProvider: RemoteBrowserPort;
  readonly osStorageProvider: OsStorageProvider;
  readonly arcadeGamesService: ArcadeGamesServicePort;
  readonly sessionSnapshotProvider: SessionSnapshotPort;
  readonly homelabProvider: HomelabPort;
  readonly assistantService: AssistantServicePort;
  readonly ygoDatabase: YgoDatabasePort;
  readonly ygoSaveStore: YgoSaveStorePort;
  readonly ygoRoguelikeService: YgoRoguelikeServicePort;
}> {
  const profile: WebOsProfile = options.profile === 'business' ? 'business' : 'personal';
  const crypto = new CifraChainCryptoProvider();
  const asciiConverter = new JimpAsciiConverter();
  const fileStore = new LocalFileStore(
    options.downloadsDir ?? path.join(process.cwd(), 'downloads'),
  );
  const history = new JsonlHistoryStore(
    options.historyPath ?? path.join(process.cwd(), '.netterm-chat', 'ui-history.jsonl'),
    true,
  );
  const localKeys = await resolveOrCreateIdentity(
    crypto,
    options.identityPath ?? path.join(process.cwd(), '.netterm-chat', 'ui-identity.json'),
  );

  const controller = new UiSessionController({
    crypto,
    asciiConverter,
    fileStore,
    history,
    localKeys,
    initialNick: options.nick,
  });

  const resolvedPublicDir = options.publicDir ?? path.join(process.cwd(), 'public');
  const appRegistry = new AppRegistryProvider({
    catalogPath: path.join(resolvedPublicDir, 'apps.json'),
    customStorePath:
      options.customAppsPath ?? path.join(process.cwd(), '.netterm-chat', 'custom-apps.json'),
    profile,
  });
  const weatherProvider = options.weatherProvider ?? new OpenMeteoProvider();
  const githubProvider = options.githubProvider ?? new GitHubSessionProvider({ asciiConverter });
  const rssProvider = options.rssProvider ?? new RssFeedProvider();
  const deadDropStore = options.deadDropStore ?? new DeadDropStore();
  const telemetryProvider = options.telemetryProvider ?? new TelemetryProvider();
  const sandboxProvider = options.sandboxProvider ?? new CifraChainSandboxProvider(crypto);
  const bombermanService = options.bombermanService ?? new BombermanService();
  const padHubService = options.padHubService ?? new PadHubService();
  const emulatorSaveStore =
    options.emulatorSaveStore ??
    new LocalEmulatorSaveStateStore(
      options.emulatorSavesDir ?? path.join(process.cwd(), '.netterm-chat', 'emulator-saves'),
    );
  const resolvedOsStorageDir =
    options.osStorageDir ?? path.join(process.cwd(), '.netterm-chat', 'os-storage');
  const osStorageProvider =
    options.osStorageProvider ?? new OsStorageProvider(resolvedOsStorageDir);
  const browserProvider =
    options.browserProvider ??
    new CdpChromiumBrowserProvider({
      downloadsDir: options.browserDownloadsDir ?? path.join(resolvedOsStorageDir, 'Downloads'),
      bookmarksPath:
        options.browserBookmarksPath ??
        path.join(process.cwd(), '.netterm-chat', 'browser-bookmarks.json'),
    });
  const arcadeGamesService =
    options.arcadeGamesService ?? new ArcadeGamesService({ padHubService });
  const homelabProvider =
    options.homelabProvider ??
    new LocalHomelabProvider({
      storePath:
        options.homelabStorePath ?? path.join(process.cwd(), '.netterm-chat', 'homelab.json'),
    });

  const resolvedAssistantDir =
    options.assistantDir ?? path.join(process.cwd(), '.netterm-chat', 'assistant');
  const assistantOsBridge = new AssistantOsBridge({
    controller,
    historyStore: history,
    appRegistry,
    osStorageProvider,
    telemetryProvider,
    weatherProvider,
    deadDropStore,
    browserProvider,
    homelabProvider,
  });
  const assistantService =
    options.assistantService ??
    new AssistantService({
      initialConfig: options.assistantConfig,
      llm: options.assistantLlm ?? new LocalLlmProvider(),
      memory: new LocalAssistantMemoryStore({
        assistantDir: resolvedAssistantDir,
        crypto,
        localKeys,
      }),
      persona: new LocalPersonaStore(resolvedAssistantDir),
      stateReader: assistantOsBridge,
      actionExecutor: assistantOsBridge,
      skillRegistry: new BuiltinSkillRegistry(),
      audit: new JsonlAssistantAuditLogger(resolvedAssistantDir),
    });

  const ygoDatabase =
    options.ygoDatabase ??
    new YgoProDeckProvider({
      cacheDir: options.ygoCacheDir ?? path.join(process.cwd(), 'data', 'ygo-cache'),
      assetsDir: options.ygoAssetsDir ?? path.join(process.cwd(), 'data', 'ygo-assets'),
    });
  const ygoSaveStore =
    options.ygoSaveStore ??
    new LocalYgoSaveStore({
      savesDir: options.ygoSavesDir ?? path.join(process.cwd(), 'data', 'ygo-saves'),
    });
  const ygoRoguelikeService =
    options.ygoRoguelikeService ??
    new YgoRoguelikeService({
      database: ygoDatabase,
      saveStore: ygoSaveStore,
    });

  const sessionSnapshotProvider =
    options.sessionSnapshotProvider ??
    new LocalSessionSnapshotProvider({
      snapshotsDir:
        options.sessionSnapshotsDir ?? path.join(process.cwd(), '.netterm-chat', 'sessions'),
      crypto,
      localKeys,
      appRegistry,
      browserProvider,
      profile,
      assistantService,
    });

  const server = new HttpUiServer({
    controller,
    appRegistry,
    weatherProvider,
    githubProvider,
    rssProvider,
    deadDropStore,
    telemetryProvider,
    sandboxProvider,
    bombermanService,
    padHubService,
    emulatorSaveStore,
    browserProvider,
    osStorageProvider,
    arcadeGamesService,
    sessionSnapshotProvider,
    homelabProvider,
    assistantService,
    ygoDatabase,
    ygoRoguelikeService,
    publicDir: resolvedPublicDir,
    host: options.uiHost ?? '0.0.0.0',
    port: options.uiPort ?? 3000,
  });

  return {
    profile,
    server,
    controller,
    appRegistry,
    weatherProvider,
    githubProvider,
    rssProvider,
    deadDropStore,
    telemetryProvider,
    sandboxProvider,
    bombermanService,
    padHubService,
    emulatorSaveStore,
    browserProvider,
    osStorageProvider,
    arcadeGamesService,
    sessionSnapshotProvider,
    homelabProvider,
    assistantService,
    ygoDatabase,
    ygoSaveStore,
    ygoRoguelikeService,
  };
}
