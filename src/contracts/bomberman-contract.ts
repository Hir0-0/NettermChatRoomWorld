/**
 * REA Boundary Contracts & Validators for CyberBomb v2 (Bomberman) HTTP/SSE API.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  ALL_ARENA_MODES,
  ALL_DIRECTIONS,
  type BombermanArenaMode,
  type BombermanArenaState,
  type BombermanInputAction,
  type BotDifficulty,
  type Direction,
} from '../domain/bomberman-types.js';
import { sanitizeNickname } from '../domain/types.js';

export interface BombermanJoinRequest {
  readonly nick: string;
  readonly deviceType: 'pc' | 'mobile' | 'gamepad';
}

export interface BombermanJoinResponse {
  readonly playerId: string;
  readonly slot: number;
  readonly color: string;
  readonly nick: string;
  readonly replacedBotId?: string;
  readonly state: BombermanArenaState;
}

export interface BombermanInputRequest {
  readonly playerId: string;
  readonly action: BombermanInputAction;
  readonly direction?: Direction;
}

export type BombermanControlAction =
  | 'start'
  | 'reset'
  | 'leave'
  | 'add_bot'
  | 'remove_bot'
  | 'toggle_autofill'
  | 'set_arena_mode';

export interface BombermanControlRequest {
  readonly action: BombermanControlAction;
  readonly playerId?: string;
  readonly difficulty?: BotDifficulty;
  readonly autoFillBots?: boolean;
  readonly arenaMode?: BombermanArenaMode;
  readonly seed?: number;
}

export interface BombermanStreamEvent {
  readonly type: 'bomberman_state';
  readonly state: BombermanArenaState;
}

const VALID_ACTIONS = new Set<BombermanInputAction>(['MOVE', 'STOP', 'PLACE_BOMB']);
const VALID_CONTROLS = new Set<BombermanControlAction>([
  'start',
  'reset',
  'leave',
  'add_bot',
  'remove_bot',
  'toggle_autofill',
  'set_arena_mode',
]);

export function parseJoinRequest(raw: unknown): Result<BombermanJoinRequest, DomainError> {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawNick = typeof obj.nick === 'string' ? obj.nick : '';
  const nick = sanitizeNickname(rawNick || `player_${Math.floor(100 + Math.random() * 900)}`);
  const deviceType: 'pc' | 'mobile' | 'gamepad' =
    obj.deviceType === 'mobile' ? 'mobile' : obj.deviceType === 'gamepad' ? 'gamepad' : 'pc';
  return ok({ nick, deviceType });
}

export function parseInputRequest(raw: unknown): Result<BombermanInputRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo de input invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const playerId = typeof obj.playerId === 'string' ? obj.playerId.trim() : '';
  if (!playerId) {
    return err(domainError('VALIDATION_ERROR', 'Informe playerId para enviar comandos.'));
  }

  const rawAction = typeof obj.action === 'string' ? obj.action.trim().toUpperCase() : '';
  if (!VALID_ACTIONS.has(rawAction as BombermanInputAction)) {
    return err(
      domainError('VALIDATION_ERROR', 'Acao invalida. Use MOVE, STOP ou PLACE_BOMB.'),
    );
  }
  const action = rawAction as BombermanInputAction;

  if (action === 'MOVE') {
    const rawDir = typeof obj.direction === 'string' ? obj.direction.trim().toLowerCase() : '';
    if (!ALL_DIRECTIONS.includes(rawDir as Direction)) {
      return err(
        domainError('VALIDATION_ERROR', 'Direcao invalida para MOVE. Use up, down, left ou right.'),
      );
    }
    return ok({ playerId, action, direction: rawDir as Direction });
  }

  return ok({ playerId, action });
}

export function parseControlRequest(raw: unknown): Result<BombermanControlRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Corpo de controle invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const rawAction = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : '';
  if (!VALID_CONTROLS.has(rawAction as BombermanControlAction)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Acao de controle invalida. Use start, reset, leave, add_bot, remove_bot, toggle_autofill ou set_arena_mode.',
      ),
    );
  }
  const action = rawAction as BombermanControlAction;
  const playerId = typeof obj.playerId === 'string' && obj.playerId.trim() ? obj.playerId.trim() : undefined;
  const difficulty: BotDifficulty | undefined =
    obj.difficulty === 'easy' || obj.difficulty === 'normal' ? obj.difficulty : undefined;
  const autoFillBots = typeof obj.autoFillBots === 'boolean' ? obj.autoFillBots : undefined;
  const seed = typeof obj.seed === 'number' && Number.isFinite(obj.seed) ? Math.floor(obj.seed) : undefined;
  const rawMode = typeof obj.arenaMode === 'string' ? obj.arenaMode.trim().toLowerCase() : '';
  const arenaMode = ALL_ARENA_MODES.includes(rawMode as BombermanArenaMode)
    ? (rawMode as BombermanArenaMode)
    : undefined;

  if (action === 'leave' && !playerId) {
    return err(domainError('VALIDATION_ERROR', 'Informe playerId para sair da sala.'));
  }

  if (action === 'set_arena_mode' && !arenaMode) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Modo de arena invalido. Use classic, ice_conveyors ou sudden_death.',
      ),
    );
  }

  return ok({ action, playerId, difficulty, autoFillBots, arenaMode, seed });
}
