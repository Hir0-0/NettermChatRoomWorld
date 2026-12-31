/**
 * Porta REA para Exportação e Importação de Sessões Portáveis do Adão Web OS.
 */

import type {
  ExportSessionRequest,
  ImportSessionRequest,
} from '../contracts/session-snapshot-contract.js';
import type { DomainError, Result } from '../domain/result.js';
import type {
  SessionSnapshotEnvelope,
  SessionSnapshotPayload,
  SessionSnapshotSummary,
} from '../domain/session-snapshot-types.js';

export interface SessionExportOutput {
  readonly envelope: SessionSnapshotEnvelope;
  readonly summary: SessionSnapshotSummary;
  readonly savedPath?: string;
}

export interface SessionImportOutput {
  readonly payload: SessionSnapshotPayload;
  readonly summary: SessionSnapshotSummary;
  readonly restored: {
    readonly customAppsAdded: number;
    readonly bookmarksAdded: number;
    readonly windowsCount: number;
  };
}

export interface SessionSnapshotPort {
  exportSnapshot(req: ExportSessionRequest): Promise<Result<SessionExportOutput, DomainError>>;
  importSnapshot(req: ImportSessionRequest): Promise<Result<SessionImportOutput, DomainError>>;
  getLatestDiskSummary(): Promise<SessionSnapshotSummary | null>;
  listSavedSnapshots(): Promise<readonly SessionSnapshotSummary[]>;
}
