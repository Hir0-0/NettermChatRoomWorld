/**
 * REA Hexagonal Port for Emulator Save State persistence on the Cyberdeck OS server.
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  EmulatorSystemInfo,
  SaveStateRecord,
  SaveStateSummary,
} from '../domain/emulator-types.js';
import type { SaveStateUploadRequest } from '../contracts/emulator-contract.js';

export interface EmulatorSaveStatePort {
  listSystems(): readonly EmulatorSystemInfo[];
  listSaveStates(gameKey?: string): Promise<readonly SaveStateSummary[]>;
  saveState(req: SaveStateUploadRequest): Promise<Result<SaveStateSummary, DomainError>>;
  loadSaveState(gameKey: string, slot: number): Promise<Result<SaveStateRecord, DomainError>>;
  deleteSaveState(gameKey: string, slot: number): Promise<Result<boolean, DomainError>>;
}
