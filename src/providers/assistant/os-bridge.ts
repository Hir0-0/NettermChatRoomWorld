/**
 * REA Provider: Ponte controlada de leitura de estado (`OsStateReaderPort`) e execução
 * de ações aprovadas (`OsActionExecutorPort`) entre o Assistente Adão e o Web OS.
 *
 * Princípio do Menor Privilégio:
 * - Nunca lê `ui-identity.json`, cookies do Chromium ou PAT do GitHub.
 * - Histórico do Comms e abas do CyberBrowser são estritamente opt-in.
 * - Executa apenas ações da Allowlist Fechada (nunca shell livre nem eval).
 */

import type { UiSessionController } from '../../application/ui-session-controller.js';
import type {
  AssistantAllowedActionId,
  AssistantOsContextScope,
  AssistantOsStateSnapshot,
  AssistantWindowInfo,
} from '../../domain/assistant-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  OsActionExecutionOutput,
  OsActionExecutorPort,
  OsStateReaderPort,
} from '../../ports/assistant-port.js';
import type { RemoteBrowserPort } from '../../ports/browser-port.js';
import type { DeadDropStorePort } from '../../ports/deaddrop-port.js';
import type { HomelabPort } from '../../ports/homelab-port.js';
import type { HistoryStorePort } from '../../ports/index.js';
import type { TelemetryProviderPort } from '../../ports/telemetry-port.js';
import type { AppRegistryProvider } from '../apps/app-registry.js';
import type { OsStorageProvider } from '../storage/os-storage-provider.js';
import type { OpenMeteoProvider } from '../weather/open-meteo-provider.js';

const MAX_ASSISTANT_READ_TEXT_BYTES = 256 * 1024; // 256 KB
const STORAGE_FOLDERS = ['Documentos', 'Planilhas', 'Apresentacoes', 'Downloads', 'Imagens'];

export class AssistantOsBridge implements OsStateReaderPort, OsActionExecutorPort {
  private readonly controller: UiSessionController;
  private readonly historyStore?: HistoryStorePort;
  private readonly appRegistry: AppRegistryProvider;
  private readonly osStorageProvider: OsStorageProvider;
  private readonly telemetryProvider: TelemetryProviderPort;
  private readonly weatherProvider: OpenMeteoProvider;
  private readonly deadDropStore: DeadDropStorePort;
  private readonly browserProvider: RemoteBrowserPort;
  private readonly homelabProvider: HomelabPort;
  private clientWindows: readonly AssistantWindowInfo[] = [];

  constructor(deps: {
    controller: UiSessionController;
    historyStore?: HistoryStorePort;
    appRegistry: AppRegistryProvider;
    osStorageProvider: OsStorageProvider;
    telemetryProvider: TelemetryProviderPort;
    weatherProvider: OpenMeteoProvider;
    deadDropStore: DeadDropStorePort;
    browserProvider: RemoteBrowserPort;
    homelabProvider: HomelabPort;
  }) {
    this.controller = deps.controller;
    this.historyStore = deps.historyStore;
    this.appRegistry = deps.appRegistry;
    this.osStorageProvider = deps.osStorageProvider;
    this.telemetryProvider = deps.telemetryProvider;
    this.weatherProvider = deps.weatherProvider;
    this.deadDropStore = deps.deadDropStore;
    this.browserProvider = deps.browserProvider;
    this.homelabProvider = deps.homelabProvider;
  }

  updateClientWindows(windows: readonly AssistantWindowInfo[]): void {
    this.clientWindows = [...windows];
  }

  async readSnapshot(scope: AssistantOsContextScope): Promise<AssistantOsStateSnapshot> {
    const apps = scope.includeApps
      ? (await this.appRegistry.listApps()).map((a) => ({
          id: a.id,
          name: a.name,
          category: a.category ?? 'App',
          kind: a.kind,
        }))
      : [];

    const storageSummary: Array<{ folder: string; count: number; sampleFiles: string[] }> = [];
    if (scope.includeStorageTree) {
      for (const folder of STORAGE_FOLDERS) {
        const listed = await this.osStorageProvider.listDirectory(folder);
        if (listed.ok) {
          storageSummary.push({
            folder,
            count: listed.value.entries.length,
            sampleFiles: listed.value.entries.slice(0, 8).map((e) => e.name),
          });
        }
      }
    }

    let telemetry: AssistantOsStateSnapshot['telemetry'];
    if (scope.includeTelemetry) {
      const tel = this.telemetryProvider.buildSnapshot({
        uiSnapshot: this.controller.getSnapshot(),
        activeDeadDrops: this.deadDropStore.countActive(),
      });
      telemetry = {
        connectionStatus: tel.connectionStatus,
        totalClients: tel.totalClients,
        heapUsedMb: tel.heapUsedMb,
        uptimeSeconds: tel.uptimeSeconds,
      };
    }

    let homelab: AssistantOsStateSnapshot['homelab'];
    if (scope.includeHomelab) {
      const ov = await this.homelabProvider.getOverview();
      homelab = {
        gatewayIp: ov.router.gatewayIp,
        totalDevices: ov.devices.length,
        totalOnline: ov.totalOnline,
        totalCameras: ov.cameras.length,
      };
    }

    let browserTabs: AssistantOsStateSnapshot['browserTabs'];
    if (scope.includeBrowserTabs) {
      browserTabs = this.browserProvider.listSessions().map((s) => ({
        id: s.id,
        title: s.title,
        url: s.url,
      }));
    }

    let recentChat: AssistantOsStateSnapshot['recentChat'];
    if (scope.includeChatHistory && (scope.chatHistoryLimit ?? 0) > 0 && this.historyStore) {
      const limit = Math.min(20, scope.chatHistoryLimit ?? 10);
      const records = await this.historyStore.readRecent(limit);
      recentChat = records.map((r) => ({
        sender: r.sender || 'sistema',
        text: r.content.slice(0, 220),
        timestamp: r.timestamp,
      }));
    }

    return {
      capturedAt: new Date().toISOString(),
      windows: scope.includeWindows ? this.clientWindows : [],
      apps,
      storageSummary,
      telemetry,
      homelab,
      browserTabs,
      recentChat,
    };
  }

  async execute(
    actionId: AssistantAllowedActionId,
    args: Readonly<Record<string, unknown>>,
  ): Promise<Result<OsActionExecutionOutput, DomainError>> {
    switch (actionId) {
      case 'os.list_files': {
        const relPath = typeof args.path === 'string' ? args.path.trim() : 'Documentos';
        const listed = await this.osStorageProvider.listDirectory(relPath);
        if (!listed.ok) return listed;
        const names = listed.value.entries.map((e) => `${e.kind === 'dir' ? '[DIR]' : '[ARQ]'} ${e.name}`);
        return ok({
          summary: `Pasta "${listed.value.currentPath || '/'}" contém ${names.length} item(ns): ${names.slice(0, 12).join(', ') || '(vazia)'}`,
          data: listed.value,
        });
      }

      case 'os.read_text_file': {
        const relPath = typeof args.path === 'string' ? args.path.trim() : '';
        if (!relPath) return err(domainError('VALIDATION_ERROR', 'Informe o caminho do arquivo.'));
        const fileRes = await this.osStorageProvider.readFile(relPath);
        if (!fileRes.ok) return fileRes;
        if (fileRes.value.data.length > MAX_ASSISTANT_READ_TEXT_BYTES) {
          return err(
            domainError('VALIDATION_ERROR', 'Arquivo excede o limite de leitura textual (256 KB).'),
          );
        }
        const text = fileRes.value.data.toString('utf8');
        return ok({
          summary: `Arquivo "${fileRes.value.entry.relativePath}" lido (${fileRes.value.data.length} bytes).`,
          data: { path: fileRes.value.entry.relativePath, content: text },
        });
      }

      case 'os.get_telemetry': {
        const tel = this.telemetryProvider.buildSnapshot({
          uiSnapshot: this.controller.getSnapshot(),
          activeDeadDrops: this.deadDropStore.countActive(),
        });
        return ok({
          summary: `Telemetria: status=${tel.connectionStatus}, clientes=${tel.totalClients}, heap=${tel.heapUsedMb}MB, uptime=${tel.uptimeSeconds}s.`,
          data: tel,
        });
      }

      case 'os.get_weather': {
        const preset = typeof args.preset === 'string' ? args.preset : 'sunny';
        const validPreset =
          preset === 'rain' || preset === 'storm' || preset === 'cold' || preset === 'night'
            ? preset
            : 'sunny';
        const snap = this.weatherProvider.getSimulationPreset(validPreset);
        return ok({
          summary: `Clima (${snap.city}): ${snap.temperatureC}°C, ${snap.label}, umidade ${snap.humidity}%.`,
          data: snap,
        });
      }

      case 'homelab.get_overview': {
        const ov = await this.homelabProvider.getOverview();
        return ok({
          summary: `HomeLab: gateway=${ov.router.gatewayIp ?? 'n/d'}, ${ov.totalOnline}/${ov.devices.length} dispositivos online, ${ov.cameras.length} câmera(s), sidecar RTSP=${ov.sidecar.online ? 'ON' : 'OFF'}.`,
          data: ov,
        });
      }

      case 'os.create_file': {
        const relPath = typeof args.path === 'string' ? args.path.trim() : '';
        const content = typeof args.content === 'string' ? args.content : '';
        if (!relPath) {
          return err(domainError('VALIDATION_ERROR', 'Informe o caminho do arquivo a criar.'));
        }
        const written = await this.osStorageProvider.writeFile(
          relPath,
          Buffer.from(content, 'utf8'),
        );
        if (!written.ok) return written;
        return ok({
          summary: `Arquivo salvo em "${written.value.relativePath}" (${written.value.sizeBytes} bytes).`,
          data: written.value,
        });
      }

      case 'os.delete_file': {
        const relPath = typeof args.path === 'string' ? args.path.trim() : '';
        if (!relPath) {
          return err(domainError('VALIDATION_ERROR', 'Informe o caminho do arquivo a excluir.'));
        }
        const deleted = await this.osStorageProvider.deleteItem(relPath);
        if (!deleted.ok) return deleted;
        return ok({
          summary: `Item "${relPath}" removido do Explorer.`,
          data: { path: relPath, deleted: true },
        });
      }

      case 'deaddrop.create': {
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Nota do Adão';
        const contentText = typeof args.contentText === 'string' ? args.contentText : '';
        if (!contentText.trim()) {
          return err(domainError('VALIDATION_ERROR', 'Informe o conteúdo da nota Dead Drop.'));
        }
        const ttlMinutes = typeof args.ttlMinutes === 'number' ? args.ttlMinutes : 15;
        const maxDownloads = typeof args.maxDownloads === 'number' ? args.maxDownloads : 1;
        const created = this.deadDropStore.create({
          kind: 'note',
          title,
          contentText,
          ttlMinutes,
          maxDownloads,
          senderNick: 'Adão',
        });
        if (!created.ok) return created;
        return ok({
          summary: `Dead Drop "${created.value.title}" criado (ID ${created.value.id}, autodestruição após ${created.value.maxDownloads} leitura(s)).`,
          data: created.value,
        });
      }

      case 'browser.open_url': {
        const url = typeof args.url === 'string' ? args.url.trim() : '';
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return err(domainError('VALIDATION_ERROR', 'Apenas URLs http:// ou https:// são permitidas.'));
          }
        } catch {
          return err(domainError('VALIDATION_ERROR', 'URL inválida para CyberBrowser.'));
        }
        const created = await this.browserProvider.createSession({ url });
        if (!created.ok) return created;
        return ok({
          summary: `Sessão CyberBrowser aberta em ${created.value.url} (ID ${created.value.id}).`,
          data: created.value,
        });
      }

      case 'ui.open_app': {
        const appId = typeof args.appId === 'string' ? args.appId.trim() : '';
        if (!appId) {
          return err(domainError('VALIDATION_ERROR', 'Informe appId para abrir.'));
        }
        return ok({
          summary: `Comando enviado para abrir o aplicativo "${appId}" no desktop.`,
          uiCommand: { type: 'open_app', payload: { appId } },
        });
      }

      case 'comms.draft_message': {
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text) {
          return err(domainError('VALIDATION_ERROR', 'Texto do rascunho vazio.'));
        }
        return ok({
          summary: 'Rascunho preenchido no campo do Comms (envio final sempre manual pelo usuário).',
          uiCommand: { type: 'comms_draft', payload: { text } },
        });
      }
    }
  }
}
