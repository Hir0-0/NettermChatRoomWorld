/**
 * REA Application Service: Unified Arcade Games Engine Host.
 *
 * Hosts all 6 Stage 5 native multiplayer/co-op games behind ArcadeGamesServicePort,
 * runs a deterministic 25 ticks/s loop when playing, and bridges directly with
 * PadHubService so mobile /pad controllers adapt button labels and drive games in real time.
 */

import { ok, err, domainError, type DomainError, type Result } from '../../domain/result.js';
import {
  ARCADE_GAME_CATALOG,
  getArcadeGameMeta,
  isValidArcadeGameId,
  type ArcadeGameEngine,
  type ArcadeGameId,
  type ArcadeGameMeta,
  type ArcadePlayerInput,
  type ArcadeUnifiedState,
} from '../../domain/arcade-games-types.js';
import type {
  ArcadeControlRequest,
  ArcadeSelectRequest,
} from '../../contracts/arcade-games-contract.js';
import type {
  ArcadeGamesServicePort,
  ArcadeStateListener,
} from '../../ports/arcade-games-port.js';
import type { PadHubServicePort } from '../../ports/pad-port.js';
import { BubbleBobbleEngine } from './bubble-bobble-engine.js';
import { DungeonCoopEngine } from './dungeon-coop-engine.js';
import { PacmanCoopEngine } from './pacman-coop-engine.js';
import { PongHockeyEngine } from './pong-hockey-engine.js';
import { SnakeMpEngine } from './snake-mp-engine.js';
import { TetrisVsEngine } from './tetris-vs-engine.js';

export interface ArcadeGamesServiceOptions {
  readonly tickRate?: number;
  readonly autoStartLoop?: boolean;
  readonly padHubService?: PadHubServicePort;
}

export class ArcadeGamesService implements ArcadeGamesServicePort {
  private readonly tickRate: number;
  private readonly autoStartLoop: boolean;
  private readonly padHubService?: PadHubServicePort;
  private readonly engines: Record<ArcadeGameId, ArcadeGameEngine>;
  private readonly listeners = new Set<ArcadeStateListener>();

  private activeGameId: ArcadeGameId = 'bubble_bobble';
  private botEnabled = true;
  private tick = 0;
  private loopTimer: NodeJS.Timeout | null = null;
  private unsubPad: (() => void) | null = null;

  constructor(options?: ArcadeGamesServiceOptions) {
    this.tickRate = Math.max(15, Math.min(60, options?.tickRate ?? 25));
    this.autoStartLoop = options?.autoStartLoop ?? true;
    this.padHubService = options?.padHubService;

    this.engines = {
      bubble_bobble: new BubbleBobbleEngine(),
      pong_hockey: new PongHockeyEngine(),
      snake_mp: new SnakeMpEngine(),
      tetris_vs: new TetrisVsEngine(),
      pacman_coop: new PacmanCoopEngine(),
      dungeon_coop: new DungeonCoopEngine(),
    };

    if (this.padHubService) {
      this.unsubPad = this.padHubService.subscribe((ev) => {
        if (ev.type !== 'pad_input') return;
        const activeProfile = this.padHubService?.getProfile();
        if (!activeProfile || !isValidArcadeGameId(activeProfile.gameId)) return;
        if (activeProfile.gameId !== this.activeGameId) return;
        const slot = (ev.input.slot ?? 0) as 0 | 1 | 2 | 3;
        this.submitInput({
          slot,
          button: ev.input.button,
          pressed: ev.input.pressed,
        });
      });
    }
  }

  listCatalog(): readonly ArcadeGameMeta[] {
    return ARCADE_GAME_CATALOG;
  }

  private currentEngine(): ArcadeGameEngine {
    return this.engines[this.activeGameId];
  }

  getState(): ArcadeUnifiedState {
    const engine = this.currentEngine();
    return {
      activeGameId: this.activeGameId,
      meta: getArcadeGameMeta(this.activeGameId),
      status: engine.getStatus(),
      tick: this.tick,
      botEnabled: this.botEnabled,
      variant: engine.getVariant(),
      headline: engine.getHeadline(),
      snapshot: engine.getSnapshot(),
    };
  }

  private emit(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {}
    }
  }

  private startLoop(): void {
    if (!this.autoStartLoop || this.loopTimer) return;
    const stepMs = Math.round(1000 / this.tickRate);
    this.loopTimer = setInterval(() => {
      if (this.currentEngine().getStatus() !== 'playing') {
        this.stopLoop();
        return;
      }
      this.stepTick(stepMs);
    }, stepMs);
    this.loopTimer.unref();
  }

  private stopLoop(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  private syncPadProfile(): void {
    if (!this.padHubService) return;
    const meta = getArcadeGameMeta(this.activeGameId);
    this.padHubService.setProfile({
      gameId: meta.id,
      title: meta.shortName,
      layout: meta.padLayout,
      buttonLabels: meta.buttonLabels,
    });
  }

  selectGame(req: ArcadeSelectRequest): Result<ArcadeUnifiedState, DomainError> {
    if (!isValidArcadeGameId(req.gameId)) {
      return err(domainError('VALIDATION_ERROR', `Jogo invalido: ${req.gameId}`));
    }
    this.stopLoop();
    this.activeGameId = req.gameId;
    if (typeof req.botEnabled === 'boolean') {
      this.botEnabled = req.botEnabled;
    }
    this.tick = 0;
    this.currentEngine().reset({
      botEnabled: this.botEnabled,
      variant: req.variant,
      seed: req.seed,
    });
    this.syncPadProfile();
    const state = this.getState();
    this.emit();
    return ok(state);
  }

  handleControl(req: ArcadeControlRequest): Result<ArcadeUnifiedState, DomainError> {
    const engine = this.currentEngine();
    if (req.action === 'start') {
      engine.start();
      this.syncPadProfile();
      this.startLoop();
    } else if (req.action === 'reset') {
      this.stopLoop();
      this.tick = 0;
      engine.reset({
        botEnabled: this.botEnabled,
        variant: req.variant ?? engine.getVariant(),
        seed: req.seed,
      });
    } else if (req.action === 'toggle_bot') {
      this.stopLoop();
      this.botEnabled = typeof req.botEnabled === 'boolean' ? req.botEnabled : !this.botEnabled;
      engine.reset({
        botEnabled: this.botEnabled,
        variant: engine.getVariant(),
        seed: req.seed,
      });
    } else if (req.action === 'set_variant') {
      this.stopLoop();
      engine.reset({
        botEnabled: this.botEnabled,
        variant: req.variant ?? engine.getVariant(),
        seed: req.seed,
      });
    }

    const state = this.getState();
    this.emit();
    return ok(state);
  }

  submitInput(input: ArcadePlayerInput): ArcadeUnifiedState {
    const engine = this.currentEngine();
    const prevStatus = engine.getStatus();
    engine.setInput(input);
    if (prevStatus !== 'playing' && engine.getStatus() === 'playing') {
      this.startLoop();
    }
    const state = this.getState();
    this.emit();
    return state;
  }

  stepTick(dtMs = Math.round(1000 / this.tickRate)): ArcadeUnifiedState {
    const engine = this.currentEngine();
    if (engine.getStatus() !== 'playing') {
      return this.getState();
    }
    this.tick += 1;
    engine.step(dtMs);
    if (engine.getStatus() !== 'playing') {
      this.stopLoop();
    }
    const state = this.getState();
    this.emit();
    return state;
  }

  subscribe(listener: ArcadeStateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.stopLoop();
    if (this.unsubPad) {
      this.unsubPad();
      this.unsubPad = null;
    }
    this.listeners.clear();
  }
}
