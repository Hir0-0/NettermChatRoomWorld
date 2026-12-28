/**
 * REA Boundary Contracts & Validators for Emulator Save States HTTP API.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  MAX_SAVE_STATE_BYTES,
  MAX_SAVE_STATE_SLOTS,
  isValidEmulatorSystem,
  sanitizeGameKey,
  type EmulatorSystemId,
} from '../domain/emulator-types.js';

export interface SaveStateUploadRequest {
  readonly gameKey: string;
  readonly system: EmulatorSystemId;
  readonly gameTitle: string;
  readonly slot: number;
  readonly data: Buffer;
}

export function parseSlotNumber(raw: unknown): Result<number, DomainError> {
  const n = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isInteger(n) || n < 1 || n > MAX_SAVE_STATE_SLOTS) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        `Slot invalido. Escolha um slot entre 1 e ${MAX_SAVE_STATE_SLOTS}.`,
      ),
    );
  }
  return ok(n);
}

export function parseSaveStateJsonRequest(raw: unknown): Result<SaveStateUploadRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON invalido para Save State.'));
  }
  const obj = raw as Record<string, unknown>;

  const rawSystem = typeof obj.system === 'string' ? obj.system.trim().toLowerCase() : '';
  if (!isValidEmulatorSystem(rawSystem)) {
    return err(domainError('VALIDATION_ERROR', 'Sistema invalido. Use gba, snes ou arcade.'));
  }

  const slotRes = parseSlotNumber(obj.slot);
  if (!slotRes.ok) return slotRes;

  const rawKey = typeof obj.gameKey === 'string' ? obj.gameKey.trim() : '';
  if (!rawKey) {
    return err(domainError('VALIDATION_ERROR', 'Informe gameKey para salvar o estado.'));
  }
  const gameKey = sanitizeGameKey(rawKey);
  const gameTitle =
    typeof obj.gameTitle === 'string' && obj.gameTitle.trim()
      ? obj.gameTitle.trim().slice(0, 96)
      : gameKey;

  const dataB64 = typeof obj.dataB64 === 'string' ? obj.dataB64.trim() : '';
  if (!dataB64) {
    return err(domainError('VALIDATION_ERROR', 'Dados binarios (dataB64) ausentes no Save State.'));
  }

  let data: Buffer;
  try {
    data = Buffer.from(dataB64, 'base64');
  } catch {
    return err(domainError('VALIDATION_ERROR', 'Base64 invalido no Save State.'));
  }

  if (data.length === 0) {
    return err(domainError('VALIDATION_ERROR', 'Save State vazio nao pode ser gravado.'));
  }
  if (data.length > MAX_SAVE_STATE_BYTES) {
    return err(
      domainError('VALIDATION_ERROR', 'Save State excede o limite maximo de 16 MB.'),
    );
  }

  return ok({
    gameKey,
    system: rawSystem,
    gameTitle,
    slot: slotRes.value,
    data,
  });
}

export function parseSaveStateBinaryMeta(params: {
  gameKey?: string;
  system?: string;
  gameTitle?: string;
  slot?: string | number;
  data: Buffer;
}): Result<SaveStateUploadRequest, DomainError> {
  const rawSystem = (params.system ?? '').trim().toLowerCase();
  if (!isValidEmulatorSystem(rawSystem)) {
    return err(domainError('VALIDATION_ERROR', 'Sistema invalido. Use gba, snes ou arcade.'));
  }
  const slotRes = parseSlotNumber(params.slot);
  if (!slotRes.ok) return slotRes;

  const rawKey = (params.gameKey ?? '').trim();
  if (!rawKey) {
    return err(domainError('VALIDATION_ERROR', 'Informe X-Game-Key para salvar o estado.'));
  }
  if (params.data.length === 0) {
    return err(domainError('VALIDATION_ERROR', 'Save State binario vazio.'));
  }
  if (params.data.length > MAX_SAVE_STATE_BYTES) {
    return err(domainError('VALIDATION_ERROR', 'Save State excede o limite maximo de 16 MB.'));
  }

  const gameKey = sanitizeGameKey(rawKey);
  const gameTitle = (params.gameTitle ?? '').trim().slice(0, 96) || gameKey;

  return ok({
    gameKey,
    system: rawSystem,
    gameTitle,
    slot: slotRes.value,
    data: params.data,
  });
}
