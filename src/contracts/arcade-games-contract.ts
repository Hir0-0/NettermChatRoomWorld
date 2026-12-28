/**
 * REA Boundary Contracts & Validators for the 6 Stage 5 Native Arcade Games API.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  isValidArcadeGameId,
  type ArcadeGameId,
  type ArcadePlayerInput,
} from '../domain/arcade-games-types.js';
import { ALL_PAD_BUTTONS, type PadButtonId } from '../domain/pad-types.js';

export interface ArcadeSelectRequest {
  readonly gameId: ArcadeGameId;
  readonly botEnabled?: boolean;
  readonly variant?: string;
  readonly seed?: number;
}

export type ArcadeControlAction = 'start' | 'reset' | 'toggle_bot' | 'set_variant';

export interface ArcadeControlRequest {
  readonly action: ArcadeControlAction;
  readonly botEnabled?: boolean;
  readonly variant?: string;
  readonly seed?: number;
}

export function parseArcadeSelectRequest(raw: unknown): Result<ArcadeSelectRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo invalido para selecionar jogo.'));
  }
  const obj = raw as Record<string, unknown>;
  const rawId = typeof obj.gameId === 'string' ? obj.gameId.trim().toLowerCase() : '';
  if (!isValidArcadeGameId(rawId)) {
    return err(domainError('VALIDATION_ERROR', `Jogo Arcade invalido: ${rawId || '(vazio)'}.`));
  }
  const botEnabled = typeof obj.botEnabled === 'boolean' ? obj.botEnabled : undefined;
  const variant = typeof obj.variant === 'string' && obj.variant.trim() ? obj.variant.trim() : undefined;
  const seed = typeof obj.seed === 'number' && Number.isFinite(obj.seed) ? Math.floor(obj.seed) : undefined;
  return ok({ gameId: rawId, botEnabled, variant, seed });
}

export function parseArcadeControlRequest(raw: unknown): Result<ArcadeControlRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo de controle Arcade invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const action = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : '';
  if (
    action !== 'start' &&
    action !== 'reset' &&
    action !== 'toggle_bot' &&
    action !== 'set_variant'
  ) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Acao invalida. Use start, reset, toggle_bot ou set_variant.',
      ),
    );
  }
  const botEnabled = typeof obj.botEnabled === 'boolean' ? obj.botEnabled : undefined;
  const variant = typeof obj.variant === 'string' && obj.variant.trim() ? obj.variant.trim() : undefined;
  const seed = typeof obj.seed === 'number' && Number.isFinite(obj.seed) ? Math.floor(obj.seed) : undefined;
  return ok({ action, botEnabled, variant, seed });
}

export function parseArcadeInputRequest(raw: unknown): Result<ArcadePlayerInput, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Input Arcade invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const slotNum = typeof obj.slot === 'number' ? obj.slot : Number.parseInt(String(obj.slot ?? '0'), 10);
  const slot = (Number.isInteger(slotNum) && slotNum >= 0 && slotNum <= 3 ? slotNum : 0) as 0 | 1 | 2 | 3;

  const rawBtn = typeof obj.button === 'string' ? obj.button.trim() : '';
  const normalized =
    rawBtn === 'up' || rawBtn === 'down' || rawBtn === 'left' || rawBtn === 'right'
      ? rawBtn
      : rawBtn.toUpperCase();
  if (!ALL_PAD_BUTTONS.includes(normalized as PadButtonId)) {
    return err(domainError('VALIDATION_ERROR', `Botao invalido: ${rawBtn}`));
  }

  return ok({
    slot,
    button: normalized as PadButtonId,
    pressed: Boolean(obj.pressed),
  });
}
