/**
 * Contratos de fronteira REA para Exportar / Importar Sessão Portável do Adão Web OS.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  SESSION_SNAPSHOT_FORMAT,
  SESSION_SNAPSHOT_VERSION,
  type SessionClientWorkspaceState,
  type SessionSnapshotEnvelope,
  type SessionWindowSnapshot,
  type SessionZineDraft,
} from '../domain/session-snapshot-types.js';

export interface ExportSessionRequest {
  readonly encrypt: boolean;
  readonly saveToDisk: boolean;
  readonly clientState: SessionClientWorkspaceState;
  readonly assistantState?: Record<string, unknown>;
}

export interface ImportSessionRequest {
  readonly fromDisk: boolean;
  readonly fileName?: string;
  readonly envelope?: SessionSnapshotEnvelope;
}

function sanitizeClientState(raw: unknown): SessionClientWorkspaceState {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};

  const windows: SessionWindowSnapshot[] = Array.isArray(obj.windows)
    ? obj.windows
        .filter((w): w is Record<string, unknown> => typeof w === 'object' && w !== null)
        .map((w) => ({
          id: String(w.id ?? '').trim().slice(0, 64),
          title: typeof w.title === 'string' ? w.title.slice(0, 120) : undefined,
          minimized: typeof w.minimized === 'boolean' ? w.minimized : undefined,
          maximized: typeof w.maximized === 'boolean' ? w.maximized : undefined,
          left: typeof w.left === 'number' && Number.isFinite(w.left) ? Math.round(w.left) : undefined,
          top: typeof w.top === 'number' && Number.isFinite(w.top) ? Math.round(w.top) : undefined,
          width:
            typeof w.width === 'number' && Number.isFinite(w.width) ? Math.round(w.width) : undefined,
          height:
            typeof w.height === 'number' && Number.isFinite(w.height)
              ? Math.round(w.height)
              : undefined,
        }))
        .filter((w) => w.id.length > 0)
        .slice(0, 32)
    : [];

  const zineDrafts: SessionZineDraft[] | undefined = Array.isArray(obj.zineDrafts)
    ? obj.zineDrafts
        .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
        .map((d) => ({
          id: String(d.id ?? '').trim().slice(0, 64),
          title: String(d.title ?? 'Sem titulo').slice(0, 120),
          body: String(d.body ?? '').slice(0, 64_000),
          updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt.slice(0, 40) : undefined,
        }))
        .filter((d) => d.id.length > 0)
        .slice(0, 50)
    : undefined;

  const theme = obj.theme === 'light' || obj.theme === 'dark' ? obj.theme : undefined;
  const skin =
    obj.skin === 'blade-runner' ||
    obj.skin === 'night-city' ||
    obj.skin === 'tales-loop' ||
    obj.skin === 'hiro-crt' ||
    obj.skin === 'obsidian-minimal'
      ? obj.skin
      : undefined;
  const crt = obj.crt === 'on' || obj.crt === 'off' ? obj.crt : undefined;

  return { windows, zineDrafts, theme, ...(skin ? { skin } : {}), crt };
}

export function parseExportSessionRequest(
  raw: unknown,
): Result<ExportSessionRequest, DomainError> {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const encrypt = typeof obj.encrypt === 'boolean' ? obj.encrypt : true;
  const saveToDisk = typeof obj.saveToDisk === 'boolean' ? obj.saveToDisk : true;
  const clientState = sanitizeClientState(obj.clientState);
  const assistantState =
    typeof obj.assistantState === 'object' && obj.assistantState !== null && !Array.isArray(obj.assistantState)
      ? (obj.assistantState as Record<string, unknown>)
      : undefined;

  return ok({
    encrypt,
    saveToDisk,
    clientState,
    assistantState,
  });
}

export function validateSessionEnvelope(
  raw: unknown,
): Result<SessionSnapshotEnvelope, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Snapshot de sessao invalido (esperado objeto JSON).'));
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format !== SESSION_SNAPSHOT_FORMAT || obj.version !== SESSION_SNAPSHOT_VERSION) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        `Formato de snapshot nao suportado (esperado ${SESSION_SNAPSHOT_FORMAT} v${SESSION_SNAPSHOT_VERSION}).`,
      ),
    );
  }
  if (typeof obj.payloadSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(obj.payloadSha256)) {
    return err(domainError('VALIDATION_ERROR', 'Hash SHA-256 ausente ou malformado no snapshot.'));
  }

  if (obj.mode === 'plain' && obj.encrypted === false) {
    if (typeof obj.payload !== 'object' || obj.payload === null) {
      return err(domainError('VALIDATION_ERROR', 'Payload ausente no snapshot em texto plano.'));
    }
    return ok(obj as unknown as SessionSnapshotEnvelope);
  }

  if (obj.mode === 'cifrachain-cchy1' && obj.encrypted === true) {
    if (typeof obj.envelopeB64 !== 'string' || typeof obj.signatureB64 !== 'string') {
      return err(
        domainError('VALIDATION_ERROR', 'Envelope CifraChain CCHY1 ou assinatura ausentes no snapshot.'),
      );
    }
    return ok(obj as unknown as SessionSnapshotEnvelope);
  }

  return err(domainError('VALIDATION_ERROR', 'Modo de snapshot invalido (use plain ou cifrachain-cchy1).'));
}

export function parseImportSessionRequest(
  raw: unknown,
): Result<ImportSessionRequest, DomainError> {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const fromDisk = obj.fromDisk === true;
  const fileName = typeof obj.fileName === 'string' && obj.fileName.trim() ? obj.fileName.trim() : undefined;

  if (fromDisk) {
    return ok({ fromDisk: true, fileName });
  }

  const candidate = obj.envelope ?? obj;
  const validated = validateSessionEnvelope(candidate);
  if (!validated.ok) return validated;
  return ok({ fromDisk: false, envelope: validated.value });
}
