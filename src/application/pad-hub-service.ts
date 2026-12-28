/**
 * REA Application Service: Universal Mobile Pad Hub (/pad).
 *
 * Manages the active game/emulator button profile (e.g., Bomberman vs full SNES/GBA/Arcade)
 * and streams low-latency universal controller input events to connected listeners (SSE, emulators, native games).
 */

import {
  DEFAULT_BOMBERMAN_PAD_PROFILE,
  type PadHubEvent,
  type PadProfileConfig,
  type UniversalPadInputEvent,
} from '../domain/pad-types.js';
import type { PadInputRequest } from '../contracts/pad-contract.js';
import type { PadHubListener, PadHubServicePort } from '../ports/pad-port.js';

export class PadHubService implements PadHubServicePort {
  private profile: PadProfileConfig = DEFAULT_BOMBERMAN_PAD_PROFILE;
  private seq = 0;
  private readonly listeners = new Set<PadHubListener>();

  getProfile(): PadProfileConfig {
    return {
      ...this.profile,
      buttonLabels: { ...this.profile.buttonLabels },
    };
  }

  setProfile(profile: PadProfileConfig): PadProfileConfig {
    this.profile = {
      gameId: profile.gameId,
      title: profile.title,
      layout: profile.layout,
      buttonLabels: { ...profile.buttonLabels },
    };
    const snapshot = this.getProfile();
    this.emit({ type: 'pad_profile', profile: snapshot });
    return snapshot;
  }

  publishInput(req: PadInputRequest): UniversalPadInputEvent {
    this.seq += 1;
    const input: UniversalPadInputEvent = {
      seq: this.seq,
      clientId: req.clientId,
      playerId: req.playerId,
      slot: req.slot,
      button: req.button,
      pressed: req.pressed,
      timestamp: Date.now(),
    };
    this.emit({ type: 'pad_input', input });
    return input;
  }

  subscribe(listener: PadHubListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.listeners.clear();
  }

  private emit(event: PadHubEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
