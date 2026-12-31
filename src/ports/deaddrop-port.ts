/**
 * Porta REA do cofre efêmero Dead Drop.
 */

import type {
  ClaimedDeadDrop,
  CreateDeadDropRequest,
  DeadDropSummary,
} from '../domain/deaddrop-types.js';
import type { DomainError, Result } from '../domain/result.js';

export interface DeadDropStorePort {
  purgeExpired(): number;
  countActive(): number;
  listSummaries(): readonly DeadDropSummary[];
  create(req: CreateDeadDropRequest): Result<DeadDropSummary, DomainError>;
  claim(id: string): Result<ClaimedDeadDrop, DomainError>;
  destroy(id: string): Result<boolean, DomainError>;
}
