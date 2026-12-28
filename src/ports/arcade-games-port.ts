/**
 * REA Hexagonal Port for the Stage 5 Native Arcade Games Service.
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  ArcadeGameMeta,
  ArcadePlayerInput,
  ArcadeUnifiedState,
} from '../domain/arcade-games-types.js';
import type {
  ArcadeControlRequest,
  ArcadeSelectRequest,
} from '../contracts/arcade-games-contract.js';

export type ArcadeStateListener = (state: ArcadeUnifiedState) => void;

export interface ArcadeGamesServicePort {
  listCatalog(): readonly ArcadeGameMeta[];
  getState(): ArcadeUnifiedState;
  selectGame(req: ArcadeSelectRequest): Result<ArcadeUnifiedState, DomainError>;
  handleControl(req: ArcadeControlRequest): Result<ArcadeUnifiedState, DomainError>;
  submitInput(input: ArcadePlayerInput): ArcadeUnifiedState;
  stepTick(dtMs?: number): ArcadeUnifiedState;
  subscribe(listener: ArcadeStateListener): () => void;
  dispose(): void;
}
