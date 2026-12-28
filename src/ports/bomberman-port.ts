/**
 * REA Hexagonal Port for the CyberBomb v2 (Local Multiplayer Bomberman) application service.
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  BombermanArenaMode,
  BombermanArenaState,
  BotDifficulty,
  PlayerEntity,
} from '../domain/bomberman-types.js';
import type {
  BombermanControlRequest,
  BombermanInputRequest,
  BombermanJoinRequest,
  BombermanJoinResponse,
} from '../contracts/bomberman-contract.js';

export type BombermanStateListener = (state: BombermanArenaState) => void;

export interface BombermanServicePort {
  getState(): BombermanArenaState;
  joinPlayer(req: BombermanJoinRequest): Result<BombermanJoinResponse, DomainError>;
  leavePlayer(playerId: string): Result<BombermanArenaState, DomainError>;
  submitInput(req: BombermanInputRequest): Result<BombermanArenaState, DomainError>;
  handleControl(req: BombermanControlRequest): Result<BombermanArenaState, DomainError>;
  addBot(difficulty?: BotDifficulty): Result<PlayerEntity, DomainError>;
  removeBot(botId?: string): Result<boolean, DomainError>;
  toggleAutoFill(enabled?: boolean): BombermanArenaState;
  setArenaMode(mode: BombermanArenaMode): Result<BombermanArenaState, DomainError>;
  startMatch(seed?: number): Result<BombermanArenaState, DomainError>;
  resetMatch(): BombermanArenaState;
  stepTick(dtMs?: number): BombermanArenaState;
  subscribe(listener: BombermanStateListener): () => void;
  dispose(): void;
}
