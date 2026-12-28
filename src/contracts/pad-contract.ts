/**
 * REA Boundary Contracts & Validators for the Universal Mobile Pad (/pad) API.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  ALL_PAD_BUTTONS,
  ALL_PAD_LAYOUTS,
  type PadButtonId,
  type PadLayoutProfile,
  type PadProfileConfig,
} from '../domain/pad-types.js';

export interface PadInputRequest {
  readonly clientId: string;
  readonly playerId?: string;
  readonly slot?: number;
  readonly button: PadButtonId;
  readonly pressed: boolean;
}

export function parsePadProfileRequest(raw: unknown): Result<PadProfileConfig, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo de perfil do controle invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const rawLayout = typeof obj.layout === 'string' ? obj.layout.trim().toLowerCase() : '';
  if (!ALL_PAD_LAYOUTS.includes(rawLayout as PadLayoutProfile)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Layout de controle invalido. Use bomberman, arcade_full, dpad_2btn ou dpad_4btn.',
      ),
    );
  }
  const layout = rawLayout as PadLayoutProfile;
  const gameId =
    typeof obj.gameId === 'string' && obj.gameId.trim()
      ? obj.gameId.trim().slice(0, 48)
      : layout === 'bomberman'
      ? 'cyberbomb'
      : 'arcade';
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, 48)
      : layout === 'bomberman'
      ? 'CyberBomb'
      : 'Arcade / Emulador';

  const buttonLabels: Partial<Record<PadButtonId, string>> = {};
  if (typeof obj.buttonLabels === 'object' && obj.buttonLabels !== null) {
    for (const [k, v] of Object.entries(obj.buttonLabels as Record<string, unknown>)) {
      if (ALL_PAD_BUTTONS.includes(k as PadButtonId) && typeof v === 'string' && v.trim()) {
        buttonLabels[k as PadButtonId] = v.trim().slice(0, 12);
      }
    }
  }
  if (layout === 'bomberman' && !buttonLabels.A) {
    buttonLabels.A = 'BOMBA';
  }

  return ok({ gameId, title, layout, buttonLabels });
}

export function parsePadInputRequest(raw: unknown): Result<PadInputRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo de input do controle invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const clientId =
    typeof obj.clientId === 'string' && obj.clientId.trim()
      ? obj.clientId.trim().slice(0, 64)
      : 'pad_anon';
  const rawBtn = typeof obj.button === 'string' ? obj.button.trim() : '';
  const normalizedBtn =
    rawBtn === 'up' || rawBtn === 'down' || rawBtn === 'left' || rawBtn === 'right'
      ? rawBtn
      : rawBtn.toUpperCase();

  if (!ALL_PAD_BUTTONS.includes(normalizedBtn as PadButtonId)) {
    return err(domainError('VALIDATION_ERROR', `Botao invalido: ${rawBtn || '(vazio)'}.`));
  }

  const pressed = Boolean(obj.pressed);
  const playerId =
    typeof obj.playerId === 'string' && obj.playerId.trim() ? obj.playerId.trim() : undefined;
  const slot =
    typeof obj.slot === 'number' && Number.isInteger(obj.slot) && obj.slot >= 0 && obj.slot < 4
      ? obj.slot
      : undefined;

  return ok({
    clientId,
    playerId,
    slot,
    button: normalizedBtn as PadButtonId,
    pressed,
  });
}
