/**
 * REA Hexagonal Port for the Universal Mobile Pad Hub service.
 */

import type {
  PadHubEvent,
  PadProfileConfig,
  UniversalPadInputEvent,
} from '../domain/pad-types.js';
import type { PadInputRequest } from '../contracts/pad-contract.js';

export type PadHubListener = (event: PadHubEvent) => void;

export interface PadHubServicePort {
  getProfile(): PadProfileConfig;
  setProfile(profile: PadProfileConfig): PadProfileConfig;
  publishInput(req: PadInputRequest): UniversalPadInputEvent;
  subscribe(listener: PadHubListener): () => void;
  dispose(): void;
}
