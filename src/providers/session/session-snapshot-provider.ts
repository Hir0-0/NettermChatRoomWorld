/**
 * REA Provider: Sessão Portável do Adão Web OS (Export/Import com integridade SHA-256
 * e cifragem pós-quântica híbrida opcional CifraChain CCHY1).
 *
 * Persiste snapshots em `.netterm-chat/sessions/` (latest-session.adao.json + histórico limitado)
 * e permite restaurar apps customizados, favoritos do CyberBrowser e estado da UI (janelas, Zine, tema/CRT).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  validateSessionEnvelope,
  type ExportSessionRequest,
  type ImportSessionRequest,
} from '../../contracts/session-snapshot-contract.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionCustomAppSnapshot,
  type SessionSnapshotCounts,
  type SessionSnapshotEnvelope,
  type SessionSnapshotPayload,
  type SessionSnapshotSummary,
} from '../../domain/session-snapshot-types.js';
import type { LocalIdentityKeys, WebOsProfile } from '../../domain/types.js';
import type { AssistantServicePort } from '../../ports/assistant-port.js';
import type { RemoteBrowserPort } from '../../ports/browser-port.js';
import type { CryptoProviderPort } from '../../ports/index.js';
import type {
  SessionExportOutput,
  SessionImportOutput,
  SessionSnapshotPort,
} from '../../ports/session-snapshot-port.js';
import type { AppRegistryProvider } from '../apps/app-registry.js';

export const LATEST_SESSION_FILENAME = 'latest-session.adao.json';
const MAX_ARCHIVED_SNAPSHOTS = 10;

export class LocalSessionSnapshotProvider implements SessionSnapshotPort {
  readonly snapshotsDir: string;
  private readonly crypto: CryptoProviderPort;
  private readonly localKeys: LocalIdentityKeys;
  private readonly appRegistry: AppRegistryProvider;
  private readonly browserProvider: RemoteBrowserPort;
  private readonly profile: WebOsProfile;
  private readonly assistantService?: AssistantServicePort;

  constructor(deps: {
    snapshotsDir: string;
    crypto: CryptoProviderPort;
    localKeys: LocalIdentityKeys;
    appRegistry: AppRegistryProvider;
    browserProvider: RemoteBrowserPort;
    profile: WebOsProfile;
    assistantService?: AssistantServicePort;
  }) {
    this.snapshotsDir = path.resolve(deps.snapshotsDir);
    this.crypto = deps.crypto;
    this.localKeys = deps.localKeys;
    this.appRegistry = deps.appRegistry;
    this.browserProvider = deps.browserProvider;
    this.profile = deps.profile;
    this.assistantService = deps.assistantService;
  }

  private buildSummary(
    envelope: SessionSnapshotEnvelope,
    fileName: string,
    sizeBytes: number,
  ): SessionSnapshotSummary {
    return {
      fileName,
      exportedAt: envelope.exportedAt,
      mode: envelope.mode,
      encrypted: envelope.encrypted,
      sizeBytes,
      payloadSha256: envelope.payloadSha256,
      counts: envelope.counts,
    };
  }

  async exportSnapshot(
    req: ExportSessionRequest,
  ): Promise<Result<SessionExportOutput, DomainError>> {
    try {
      const allApps = await this.appRegistry.listApps();
      const customApps: SessionCustomAppSnapshot[] = allApps
        .filter((a) => !a.builtin && Boolean(a.url))
        .map((a) => ({
          id: a.id,
          name: a.name,
          url: a.url!,
          icon: a.icon,
          category: a.category,
          accent: a.accent,
          description: a.description,
          openMode: a.openMode,
        }));

      const browserBookmarks = await this.browserProvider.listBookmarks();
      const exportedAt = new Date().toISOString();

      let assistantState = req.assistantState;
      if (!assistantState && this.assistantService) {
        assistantState = (await this.assistantService.exportPortableState()) as unknown as Record<
          string,
          unknown
        >;
      }

      const payload: SessionSnapshotPayload = {
        version: SESSION_SNAPSHOT_VERSION,
        exportedAt,
        profile: this.profile,
        clientState: req.clientState,
        customApps,
        browserBookmarks,
        ...(assistantState ? { assistantState } : {}),
      };

      const counts: SessionSnapshotCounts = {
        windows: req.clientState.windows.length,
        zineDrafts: req.clientState.zineDrafts?.length ?? 0,
        customApps: customApps.length,
        bookmarks: browserBookmarks.length,
      };

      const canonicalPayloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
      const payloadSha256 = this.crypto.sha256Hex(canonicalPayloadBytes);

      let envelope: SessionSnapshotEnvelope;
      if (req.encrypt) {
        const selfBundle = this.crypto.toPublicBundle(this.localKeys, 'adao-local');
        const sealed = this.crypto.sealCifraChainEnvelope(
          canonicalPayloadBytes,
          selfBundle,
          this.localKeys,
        );
        if (!sealed.ok) return sealed;

        envelope = {
          format: SESSION_SNAPSHOT_FORMAT,
          version: SESSION_SNAPSHOT_VERSION,
          mode: 'cifrachain-cchy1',
          encrypted: true,
          exportedAt,
          payloadSha256,
          senderFingerprint: this.localKeys.fingerprint,
          counts,
          envelopeB64: sealed.value.envelopeB64,
          signatureB64: sealed.value.signatureB64,
        };
      } else {
        envelope = {
          format: SESSION_SNAPSHOT_FORMAT,
          version: SESSION_SNAPSHOT_VERSION,
          mode: 'plain',
          encrypted: false,
          exportedAt,
          payloadSha256,
          counts,
          payload,
        };
      }

      const serialized = `${JSON.stringify(envelope, null, 2)}\n`;
      const sizeBytes = Buffer.byteLength(serialized, 'utf8');

      let savedPath: string | undefined;
      if (req.saveToDisk) {
        await fs.mkdir(this.snapshotsDir, { recursive: true });
        const latestPath = path.join(this.snapshotsDir, LATEST_SESSION_FILENAME);
        await fs.writeFile(latestPath, serialized, 'utf8');
        savedPath = latestPath;

        // Mantem historico rotativo leve para recuperacao
        const stamp = exportedAt.replace(/[:.]/g, '-');
        const archiveName = `session-${stamp}.adao.json`;
        await fs.writeFile(path.join(this.snapshotsDir, archiveName), serialized, 'utf8');
        await this.pruneArchivedSnapshots();
      }

      const summary = this.buildSummary(envelope, LATEST_SESSION_FILENAME, sizeBytes);
      return ok({ envelope, summary, savedPath });
    } catch (error) {
      return err(
        domainError(
          'FILE_IO_ERROR',
          `Falha ao exportar sessao portavel: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async importSnapshot(
    req: ImportSessionRequest,
  ): Promise<Result<SessionImportOutput, DomainError>> {
    let envelope: SessionSnapshotEnvelope;
    let fileName = 'uploaded-session.adao.json';
    let sizeBytes = 0;

    if (req.fromDisk) {
      const requestedName = req.fileName ? path.basename(req.fileName) : LATEST_SESSION_FILENAME;
      if (!requestedName || requestedName.includes('..') || !requestedName.endsWith('.json')) {
        return err(domainError('VALIDATION_ERROR', 'Nome de arquivo de snapshot invalido.'));
      }
      const targetPath = path.resolve(this.snapshotsDir, requestedName);
      if (!targetPath.startsWith(this.snapshotsDir + path.sep)) {
        return err(domainError('VALIDATION_ERROR', 'Caminho de snapshot fora do diretorio autorizado.'));
      }
      try {
        const raw = await fs.readFile(targetPath, 'utf8');
        sizeBytes = Buffer.byteLength(raw, 'utf8');
        fileName = requestedName;
        const parsedJson = JSON.parse(raw) as unknown;
        const validated = validateSessionEnvelope(parsedJson);
        if (!validated.ok) return validated;
        envelope = validated.value;
      } catch {
        return err(
          domainError('FILE_IO_ERROR', 'Nenhum snapshot de sessao salvo encontrado no disco.'),
        );
      }
    } else if (req.envelope) {
      envelope = req.envelope;
      sizeBytes = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
    } else {
      return err(domainError('VALIDATION_ERROR', 'Snapshot ausente para importacao.'));
    }

    // 1. Decifrar (se CifraChain CCHY1) ou serializar payload canônico e verificar SHA-256
    let payload: SessionSnapshotPayload;
    if (envelope.mode === 'cifrachain-cchy1') {
      const selfBundle = this.crypto.toPublicBundle(this.localKeys, 'adao-local');
      const opened = this.crypto.openCifraChainEnvelope(
        envelope.envelopeB64,
        envelope.signatureB64,
        selfBundle,
        this.localKeys,
      );
      if (!opened.ok) {
        return err(
          domainError(
            'FILE_INTEGRITY_MISMATCH',
            `Falha ao decifrar/autenticar snapshot CifraChain: ${opened.error.message}`,
          ),
        );
      }
      const computedHash = this.crypto.sha256Hex(opened.value);
      if (computedHash !== envelope.payloadSha256) {
        return err(
          domainError(
            'FILE_INTEGRITY_MISMATCH',
            'Integridade SHA-256 do snapshot falhou (conteudo adulterado).',
          ),
        );
      }
      try {
        payload = JSON.parse(Buffer.from(opened.value).toString('utf8')) as SessionSnapshotPayload;
      } catch {
        return err(domainError('VALIDATION_ERROR', 'Payload JSON decifrado corrompido.'));
      }
    } else {
      const canonicalBytes = Buffer.from(JSON.stringify(envelope.payload), 'utf8');
      const computedHash = this.crypto.sha256Hex(canonicalBytes);
      if (computedHash !== envelope.payloadSha256) {
        return err(
          domainError(
            'FILE_INTEGRITY_MISMATCH',
            'Integridade SHA-256 do snapshot falhou (arquivo modificado ou corrompido).',
          ),
        );
      }
      payload = envelope.payload;
    }

    // 2. Restaurar apps customizados no servidor (sem duplicar existentes nem tocar em builtins)
    const existingApps = await this.appRegistry.listApps();
    const existingUrls = new Set(existingApps.map((a) => (a.url ?? '').toLowerCase()).filter(Boolean));
    const existingNames = new Set(existingApps.map((a) => a.name.toLowerCase()));
    let customAppsAdded = 0;

    for (const app of payload.customApps ?? []) {
      if (!app?.url || !app?.name) continue;
      if (existingUrls.has(app.url.toLowerCase()) || existingNames.has(app.name.toLowerCase())) {
        continue;
      }
      const installed = await this.appRegistry.installApp({
        name: app.name,
        url: app.url,
        icon: app.icon,
        category: app.category,
        accent: app.accent,
        description: app.description,
        openMode: app.openMode,
      });
      if (installed.ok) {
        existingUrls.add(app.url.toLowerCase());
        existingNames.add(app.name.toLowerCase());
        customAppsAdded += 1;
      }
    }

    // 3. Restaurar favoritos internos do CyberBrowser (mesclando sem duplicar URLs)
    const existingBookmarks = await this.browserProvider.listBookmarks();
    const existingBmUrls = new Set(existingBookmarks.map((b) => b.url.toLowerCase()));
    let bookmarksAdded = 0;

    for (const bm of payload.browserBookmarks ?? []) {
      if (!bm?.url || existingBmUrls.has(bm.url.toLowerCase())) continue;
      const added = await this.browserProvider.addBookmark({
        title: bm.title,
        url: bm.url,
      });
      if (added.ok) {
        existingBmUrls.add(bm.url.toLowerCase());
        bookmarksAdded += 1;
      }
    }

    // 4. Restaurar estado portátil do Assistente Adão (fatos + estilo de personalidade), se presente
    if (this.assistantService && payload.assistantState) {
      await this.assistantService.importPortableState(payload.assistantState);
    }

    const summary = this.buildSummary(envelope, fileName, sizeBytes);
    return ok({
      payload,
      summary,
      restored: {
        customAppsAdded,
        bookmarksAdded,
        windowsCount: payload.clientState.windows.length,
      },
    });
  }

  async getLatestDiskSummary(): Promise<SessionSnapshotSummary | null> {
    const latestPath = path.join(this.snapshotsDir, LATEST_SESSION_FILENAME);
    try {
      const raw = await fs.readFile(latestPath, 'utf8');
      const validated = validateSessionEnvelope(JSON.parse(raw) as unknown);
      if (!validated.ok) return null;
      return this.buildSummary(
        validated.value,
        LATEST_SESSION_FILENAME,
        Buffer.byteLength(raw, 'utf8'),
      );
    } catch {
      return null;
    }
  }

  async listSavedSnapshots(): Promise<readonly SessionSnapshotSummary[]> {
    try {
      const entries = await fs.readdir(this.snapshotsDir, { withFileTypes: true });
      const results: SessionSnapshotSummary[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.adao.json')) continue;
        try {
          const full = path.join(this.snapshotsDir, entry.name);
          const raw = await fs.readFile(full, 'utf8');
          const validated = validateSessionEnvelope(JSON.parse(raw) as unknown);
          if (validated.ok) {
            results.push(
              this.buildSummary(validated.value, entry.name, Buffer.byteLength(raw, 'utf8')),
            );
          }
        } catch {
          // Ignora arquivo corrompido na listagem
        }
      }
      return results.sort((a, b) => b.exportedAt.localeCompare(a.exportedAt));
    } catch {
      return [];
    }
  }

  private async pruneArchivedSnapshots(): Promise<void> {
    try {
      const entries = await fs.readdir(this.snapshotsDir, { withFileTypes: true });
      const archived = entries
        .filter((e) => e.isFile() && e.name.startsWith('session-') && e.name.endsWith('.adao.json'))
        .map((e) => e.name)
        .sort()
        .reverse();
      for (const stale of archived.slice(MAX_ARCHIVED_SNAPSHOTS)) {
        await fs.rm(path.join(this.snapshotsDir, stale), { force: true }).catch(() => {});
      }
    } catch {}
  }
}
