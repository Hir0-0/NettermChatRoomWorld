/**
 * REA Application Service: CyberBomb v2 (Local Multiplayer Bomberman Engine).
 *
 * Deterministic fixed-timestep simulation (default 25 ticks/s):
 *  - Classic 13x11 arena with fixed alternating pillars & 4 guaranteed free spawn corners
 *  - Super Bomberman (SNES) grid-aligned movement with smooth automatic corner snapping
 *  - 4 Power-Ups: extra_bomb, blast_range, speed, kick (Chute de Bomba)
 *  - 3 Arena Modes: classic, ice_conveyors (Gelo/Esteiras), sudden_death (Morte Súbita)
 *  - 2.2s bombs, cross blasts blocked by walls/bricks, chain-reaction detonations, sliding kicked bombs
 *  - 1 to 4 human players (PC / Mobile / Gamepad) + CPU bots
 */

import crypto from 'node:crypto';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  ALL_ARENA_MODES,
  BOMBERMAN_BASE_SPEED,
  BOMBERMAN_BOARD_HEIGHT,
  BOMBERMAN_BOARD_WIDTH,
  BOMBERMAN_BOMB_FUSE_MS,
  BOMBERMAN_BOMB_SLIDE_SPEED,
  BOMBERMAN_CONVEYOR_SPEED,
  BOMBERMAN_DEFAULT_TICK_RATE,
  BOMBERMAN_FLAME_TTL_MS,
  BOMBERMAN_MAX_BOMBS_CAP,
  BOMBERMAN_MAX_PLAYERS,
  BOMBERMAN_MAX_RANGE_CAP,
  BOMBERMAN_MAX_SPEED,
  BOMBERMAN_SPEED_STEP,
  BOMBERMAN_SUDDEN_DEATH_START_MS,
  BOMBERMAN_SUDDEN_DEATH_STEP_MS,
  DIRECTION_DELTAS,
  PLAYER_SLOT_PRESETS,
  buildSuddenDeathSpiral,
  conveyorDirectionFromModifier,
  generateArenaModifiers,
  isFixedWallTile,
  isInsideBoard,
  isSpawnSafeZone,
  tileIndex,
  type BombEntity,
  type BombermanArenaMode,
  type BombermanArenaState,
  type BombermanAudioCue,
  type BombermanEventKind,
  type BombermanMatchStatus,
  type BotDifficulty,
  type Direction,
  type FlameEntity,
  type PlayerEntity,
  type PowerUpEntity,
  type PowerUpKind,
  type TileModifier,
  type TileType,
} from '../domain/bomberman-types.js';
import type {
  BombermanControlRequest,
  BombermanInputRequest,
  BombermanJoinRequest,
  BombermanJoinResponse,
} from '../contracts/bomberman-contract.js';
import type { BombermanServicePort, BombermanStateListener } from '../ports/bomberman-port.js';
import { decideBotAction, computeDangerMap } from './bomberman-bot-ai.js';

interface MutablePlayer {
  id: string;
  slot: number;
  nick: string;
  color: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  alive: boolean;
  x: number;
  y: number;
  facing: Direction;
  activeDirection: Direction | null;
  maxBombs: number;
  activeBombs: number;
  blastRange: number;
  speed: number;
  canKick: boolean;
  slidingOnIce: boolean;
  wins: number;
  kills: number;
  deviceType: 'pc' | 'mobile' | 'bot' | 'gamepad';
  lastBotThinkTick: number;
}

interface MutableBomb {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  fx: number;
  fy: number;
  slideDir: Direction | null;
  range: number;
  fuseMs: number;
  maxFuseMs: number;
  passThroughPlayerIds: Set<string>;
}

interface MutableFlame {
  id: string;
  x: number;
  y: number;
  ttlMs: number;
  ownerId: string;
}

export interface BombermanServiceOptions {
  readonly tickRate?: number;
  readonly autoStartLoop?: boolean;
  readonly initialSeed?: number;
  readonly brickDensity?: number;
  readonly powerUpDropChance?: number;
  readonly initialArenaMode?: BombermanArenaMode;
  readonly suddenDeathStartsAtMs?: number;
  readonly suddenDeathStepMs?: number;
}

const PLAYER_HALF = 0.34;
/** Authentic SNES corner-snap distance from open corridor center (allows smooth gliding past pillar edges) */
const SNES_CORNER_SNAP_CENTER_DIST = 0.86;
const POWERUP_KINDS: readonly PowerUpKind[] = ['extra_bomb', 'blast_range', 'speed', 'kick'];
const BOT_NAMES = ['BOT_KAI', 'BOT_REI', 'BOT_NOVA', 'BOT_ZERO'];

export function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 0x54d930;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state = state >>> 0;
    return state / 0xffffffff;
  };
}

export function generateClassicBoard(
  rng: () => number,
  brickDensity = 0.62,
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): TileType[] {
  const tiles: TileType[] = new Array(width * height).fill('empty');

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = tileIndex(x, y, width);
      if (isFixedWallTile(x, y, width, height)) {
        tiles[idx] = 'wall';
      } else if (isSpawnSafeZone(x, y, width, height)) {
        tiles[idx] = 'empty';
      } else if (rng() < brickDensity) {
        tiles[idx] = 'brick';
      } else {
        tiles[idx] = 'empty';
      }
    }
  }

  return tiles;
}

export class BombermanService implements BombermanServicePort {
  readonly width = BOMBERMAN_BOARD_WIDTH;
  readonly height = BOMBERMAN_BOARD_HEIGHT;
  private readonly tickRate: number;
  private readonly autoStartLoop: boolean;
  private readonly brickDensity: number;
  private readonly powerUpDropChance: number;
  private readonly suddenDeathStartsAtMs: number;
  private readonly suddenDeathStepMs: number;
  private readonly suddenDeathSpiral: Array<{ readonly x: number; readonly y: number }>;

  private status: BombermanMatchStatus = 'lobby';
  private arenaMode: BombermanArenaMode;
  private round = 0;
  private tick = 0;
  private matchElapsedMs = 0;
  private suddenDeathActive = false;
  private suddenDeathIndex = 0;
  private suddenDeathNextDropMs = 0;
  private autoFillBots = true;
  private rng: () => number;
  private tiles: TileType[];
  private tileModifiers: TileModifier[];
  private players: MutablePlayer[] = [];
  private bombs: MutableBomb[] = [];
  private flames: MutableFlame[] = [];
  private powerUps: PowerUpEntity[] = [];
  private winnerId: string | null = null;
  private winnerNick: string | null = null;
  private isDraw = false;
  private eventSeq = 0;
  private recentEvents: BombermanAudioCue[] = [];
  private entityCounter = 0;

  private loopTimer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<BombermanStateListener>();

  constructor(options?: BombermanServiceOptions) {
    this.tickRate = Math.max(10, Math.min(60, options?.tickRate ?? BOMBERMAN_DEFAULT_TICK_RATE));
    this.autoStartLoop = options?.autoStartLoop ?? true;
    this.brickDensity = options?.brickDensity ?? 0.62;
    this.powerUpDropChance = options?.powerUpDropChance ?? 0.36;
    this.arenaMode = options?.initialArenaMode ?? 'classic';
    this.suddenDeathStartsAtMs = options?.suddenDeathStartsAtMs ?? BOMBERMAN_SUDDEN_DEATH_START_MS;
    this.suddenDeathStepMs = options?.suddenDeathStepMs ?? BOMBERMAN_SUDDEN_DEATH_STEP_MS;
    this.suddenDeathSpiral = buildSuddenDeathSpiral(this.width, this.height);
    this.rng = createSeededRng(options?.initialSeed ?? Date.now());
    this.tiles = generateClassicBoard(this.rng, this.brickDensity, this.width, this.height);
    this.tileModifiers = generateArenaModifiers(this.arenaMode, this.width, this.height);
  }

  private nextId(prefix: string): string {
    this.entityCounter += 1;
    return `${prefix}_${this.entityCounter}_${crypto.randomBytes(2).toString('hex')}`;
  }

  private pushEvent(
    kind: BombermanEventKind,
    extra?: { playerId?: string; x?: number; y?: number; detail?: string },
  ): void {
    this.eventSeq += 1;
    this.recentEvents.push({
      seq: this.eventSeq,
      kind,
      playerId: extra?.playerId,
      x: extra?.x,
      y: extra?.y,
      detail: extra?.detail,
    });
    if (this.recentEvents.length > 20) {
      this.recentEvents.splice(0, this.recentEvents.length - 20);
    }
  }

  getState(): BombermanArenaState {
    const players: PlayerEntity[] = [...this.players]
      .sort((a, b) => a.slot - b.slot)
      .map((p) => ({
        id: p.id,
        slot: p.slot,
        nick: p.nick,
        color: p.color,
        isBot: p.isBot,
        botDifficulty: p.botDifficulty,
        alive: p.alive,
        x: Math.round(p.x * 1000) / 1000,
        y: Math.round(p.y * 1000) / 1000,
        facing: p.facing,
        activeDirection: p.activeDirection,
        maxBombs: p.maxBombs,
        activeBombs: p.activeBombs,
        blastRange: p.blastRange,
        speed: Math.round(p.speed * 100) / 100,
        canKick: p.canKick,
        slidingOnIce: p.slidingOnIce,
        wins: p.wins,
        kills: p.kills,
        deviceType: p.deviceType,
      }));

    const bombs: BombEntity[] = this.bombs.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      x: b.x,
      y: b.y,
      fx: Math.round(b.fx * 1000) / 1000,
      fy: Math.round(b.fy * 1000) / 1000,
      slideDir: b.slideDir,
      range: b.range,
      fuseMs: Math.max(0, Math.round(b.fuseMs)),
      maxFuseMs: b.maxFuseMs,
      passThroughPlayerIds: Array.from(b.passThroughPlayerIds),
    }));

    const flames: FlameEntity[] = this.flames.map((f) => ({
      id: f.id,
      x: f.x,
      y: f.y,
      ttlMs: Math.max(0, Math.round(f.ttlMs)),
      ownerId: f.ownerId,
    }));

    return {
      status: this.status,
      arenaMode: this.arenaMode,
      round: this.round,
      tick: this.tick,
      tickRate: this.tickRate,
      width: this.width,
      height: this.height,
      autoFillBots: this.autoFillBots,
      tiles: [...this.tiles],
      tileModifiers: [...this.tileModifiers],
      matchElapsedMs: Math.round(this.matchElapsedMs),
      suddenDeathActive: this.suddenDeathActive,
      suddenDeathStartsAtMs: this.suddenDeathStartsAtMs,
      suddenDeathProgress: this.suddenDeathIndex,
      suddenDeathTotal: this.suddenDeathSpiral.length,
      players,
      bombs,
      flames,
      powerUps: this.powerUps.map((u) => ({ ...u })),
      winnerId: this.winnerId,
      winnerNick: this.winnerNick,
      isDraw: this.isDraw,
      recentEvents: [...this.recentEvents],
    };
  }

  private emitState(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getState();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // Isolate subscriber errors from game loop
      }
    }
  }

  subscribe(listener: BombermanStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.stopLoop();
    this.listeners.clear();
  }

  private startLoop(): void {
    if (!this.autoStartLoop || this.loopTimer) return;
    const stepMs = Math.round(1000 / this.tickRate);
    this.loopTimer = setInterval(() => {
      if (this.status !== 'playing') {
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

  private findFreeSlot(): number | null {
    const used = new Set(this.players.map((p) => p.slot));
    for (let s = 0; s < BOMBERMAN_MAX_PLAYERS; s++) {
      if (!used.has(s)) return s;
    }
    return null;
  }

  private createPlayerForSlot(params: {
    slot: number;
    nick: string;
    isBot: boolean;
    botDifficulty?: BotDifficulty;
    deviceType: 'pc' | 'mobile' | 'bot' | 'gamepad';
  }): MutablePlayer {
    const preset = PLAYER_SLOT_PRESETS[params.slot]!;
    return {
      id: this.nextId(params.isBot ? 'bot' : 'p'),
      slot: params.slot,
      nick: params.nick,
      color: preset.color,
      isBot: params.isBot,
      botDifficulty: params.isBot ? params.botDifficulty ?? 'normal' : undefined,
      alive: true,
      x: preset.spawnX + 0.5,
      y: preset.spawnY + 0.5,
      facing: params.slot >= 2 ? 'up' : 'down',
      activeDirection: null,
      maxBombs: 1,
      activeBombs: 0,
      blastRange: 2,
      speed: BOMBERMAN_BASE_SPEED,
      canKick: false,
      slidingOnIce: false,
      wins: 0,
      kills: 0,
      deviceType: params.deviceType,
      lastBotThinkTick: -10,
    };
  }

  joinPlayer(req: BombermanJoinRequest): Result<BombermanJoinResponse, DomainError> {
    let slot = this.findFreeSlot();
    let replacedBotId: string | undefined;

    if (slot === null) {
      if (this.status === 'playing') {
        return err(
          domainError('VALIDATION_ERROR', 'Sala cheia durante partida em andamento (4/4 jogadores).'),
        );
      }
      const bots = this.players.filter((p) => p.isBot).sort((a, b) => b.slot - a.slot);
      const victimBot = bots[0];
      if (!victimBot) {
        return err(
          domainError('VALIDATION_ERROR', 'Sala cheia com 4 jogadores humanos conectados.'),
        );
      }
      slot = victimBot.slot;
      replacedBotId = victimBot.id;
      this.players = this.players.filter((p) => p.id !== victimBot.id);
    }

    const player = this.createPlayerForSlot({
      slot,
      nick: req.nick,
      isBot: false,
      deviceType: req.deviceType,
    });
    if (this.status === 'playing') {
      player.alive = false;
    }

    this.players.push(player);
    this.emitState();

    return ok({
      playerId: player.id,
      slot: player.slot,
      color: player.color,
      nick: player.nick,
      replacedBotId,
      state: this.getState(),
    });
  }

  leavePlayer(playerId: string): Result<BombermanArenaState, DomainError> {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) {
      return err(domainError('VALIDATION_ERROR', 'Jogador nao encontrado na sala.'));
    }

    if (this.status === 'playing') {
      this.players[idx]!.alive = false;
      this.players[idx]!.activeDirection = null;
      this.evaluateRoundOutcome();
    } else {
      this.players.splice(idx, 1);
    }

    const snap = this.getState();
    this.emitState();
    return ok(snap);
  }

  addBot(difficulty: BotDifficulty = 'normal'): Result<PlayerEntity, DomainError> {
    if (this.status === 'playing') {
      return err(domainError('VALIDATION_ERROR', 'Aguarde o fim da rodada para adicionar bots.'));
    }
    const slot = this.findFreeSlot();
    if (slot === null) {
      return err(domainError('VALIDATION_ERROR', 'Todos os 4 slots ja estao preenchidos.'));
    }

    const nick = BOT_NAMES[slot] ?? `BOT_${slot + 1}`;
    const bot = this.createPlayerForSlot({
      slot,
      nick,
      isBot: true,
      botDifficulty: difficulty,
      deviceType: 'bot',
    });
    this.players.push(bot);
    this.emitState();

    const snap = this.getState();
    const entry = snap.players.find((p) => p.id === bot.id)!;
    return ok(entry);
  }

  removeBot(botId?: string): Result<boolean, DomainError> {
    if (this.status === 'playing') {
      return err(domainError('VALIDATION_ERROR', 'Aguarde o fim da rodada para remover bots.'));
    }

    let targetIdx = -1;
    if (botId) {
      targetIdx = this.players.findIndex((p) => p.id === botId && p.isBot);
    } else {
      const bots = this.players.filter((p) => p.isBot).sort((a, b) => b.slot - a.slot);
      if (bots[0]) {
        targetIdx = this.players.findIndex((p) => p.id === bots[0]!.id);
      }
    }

    if (targetIdx === -1) {
      return err(domainError('VALIDATION_ERROR', 'Nenhum bot disponivel para remover.'));
    }

    this.players.splice(targetIdx, 1);
    this.emitState();
    return ok(true);
  }

  toggleAutoFill(enabled?: boolean): BombermanArenaState {
    this.autoFillBots = typeof enabled === 'boolean' ? enabled : !this.autoFillBots;
    const snap = this.getState();
    this.emitState();
    return snap;
  }

  setArenaMode(mode: BombermanArenaMode): Result<BombermanArenaState, DomainError> {
    if (!ALL_ARENA_MODES.includes(mode)) {
      return err(
        domainError('VALIDATION_ERROR', 'Modo de arena invalido. Use classic, ice_conveyors ou sudden_death.'),
      );
    }
    if (this.status === 'playing') {
      return err(domainError('VALIDATION_ERROR', 'Aguarde o fim da rodada para trocar a arena.'));
    }
    this.arenaMode = mode;
    this.tileModifiers = generateArenaModifiers(this.arenaMode, this.width, this.height);
    const snap = this.getState();
    this.emitState();
    return ok(snap);
  }

  startMatch(seed?: number): Result<BombermanArenaState, DomainError> {
    if (this.players.length === 0) {
      return err(
        domainError('VALIDATION_ERROR', 'Entre pelo menos 1 jogador antes de iniciar a partida.'),
      );
    }

    if (this.autoFillBots) {
      while (this.players.length < BOMBERMAN_MAX_PLAYERS) {
        const slot = this.findFreeSlot();
        if (slot === null) break;
        const nick = BOT_NAMES[slot] ?? `BOT_${slot + 1}`;
        this.players.push(
          this.createPlayerForSlot({
            slot,
            nick,
            isBot: true,
            botDifficulty: 'normal',
            deviceType: 'bot',
          }),
        );
      }
    }

    if (this.players.length < 2) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          'Sao necessarios pelo menos 2 participantes (adicione 1 Bot ou ative preenchimento automatico).',
        ),
      );
    }

    this.stopLoop();
    this.rng = createSeededRng(seed ?? (Date.now() ^ (this.round * 7919)));
    // In ice_conveyors mode, use slightly sparser bricks so conveyors & ice lanes shine immediately
    const effectiveDensity =
      this.arenaMode === 'ice_conveyors' ? Math.min(this.brickDensity, 0.45) : this.brickDensity;
    this.tiles = generateClassicBoard(this.rng, effectiveDensity, this.width, this.height);
    this.tileModifiers = generateArenaModifiers(this.arenaMode, this.width, this.height);

    // Keep conveyor ring clear of bricks in ice_conveyors mode so players see belts right away
    if (this.arenaMode === 'ice_conveyors') {
      for (let i = 0; i < this.tileModifiers.length; i++) {
        if (conveyorDirectionFromModifier(this.tileModifiers[i]) !== null && this.tiles[i] === 'brick') {
          this.tiles[i] = 'empty';
        }
      }
    }

    this.bombs = [];
    this.flames = [];
    this.powerUps = [];
    this.winnerId = null;
    this.winnerNick = null;
    this.isDraw = false;
    this.round += 1;
    this.tick = 0;
    this.matchElapsedMs = 0;
    this.suddenDeathActive = false;
    this.suddenDeathIndex = 0;
    this.suddenDeathNextDropMs = this.suddenDeathStartsAtMs;
    this.status = 'playing';

    for (const p of this.players) {
      const preset = PLAYER_SLOT_PRESETS[p.slot]!;
      p.alive = true;
      p.x = preset.spawnX + 0.5;
      p.y = preset.spawnY + 0.5;
      p.facing = p.slot >= 2 ? 'up' : 'down';
      p.activeDirection = null;
      p.maxBombs = 1;
      p.activeBombs = 0;
      p.blastRange = 2;
      p.speed = BOMBERMAN_BASE_SPEED;
      p.canKick = false;
      p.slidingOnIce = false;
      p.lastBotThinkTick = -10;
    }

    this.pushEvent('round_started', { detail: `Rodada #${this.round} (${this.arenaMode})` });
    this.startLoop();

    const snap = this.getState();
    this.emitState();
    return ok(snap);
  }

  resetMatch(): BombermanArenaState {
    this.stopLoop();
    this.status = 'lobby';
    this.bombs = [];
    this.flames = [];
    this.powerUps = [];
    this.winnerId = null;
    this.winnerNick = null;
    this.isDraw = false;
    this.tick = 0;
    this.matchElapsedMs = 0;
    this.suddenDeathActive = false;
    this.suddenDeathIndex = 0;
    this.suddenDeathNextDropMs = this.suddenDeathStartsAtMs;
    this.tileModifiers = generateArenaModifiers(this.arenaMode, this.width, this.height);

    for (const p of this.players) {
      const preset = PLAYER_SLOT_PRESETS[p.slot]!;
      p.alive = true;
      p.x = preset.spawnX + 0.5;
      p.y = preset.spawnY + 0.5;
      p.activeDirection = null;
      p.maxBombs = 1;
      p.activeBombs = 0;
      p.blastRange = 2;
      p.speed = BOMBERMAN_BASE_SPEED;
      p.canKick = false;
      p.slidingOnIce = false;
    }

    const snap = this.getState();
    this.emitState();
    return snap;
  }

  submitInput(req: BombermanInputRequest): Result<BombermanArenaState, DomainError> {
    const player = this.players.find((p) => p.id === req.playerId);
    if (!player) {
      return err(domainError('VALIDATION_ERROR', 'Jogador nao encontrado na arena.'));
    }
    if (this.status !== 'playing' || !player.alive) {
      return ok(this.getState());
    }

    if (req.action === 'MOVE' && req.direction) {
      player.activeDirection = req.direction;
      player.facing = req.direction;
    } else if (req.action === 'STOP') {
      player.activeDirection = null;
    } else if (req.action === 'PLACE_BOMB') {
      this.placeBombForPlayer(player);
    }

    return ok(this.getState());
  }

  handleControl(req: BombermanControlRequest): Result<BombermanArenaState, DomainError> {
    switch (req.action) {
      case 'start':
        return this.startMatch(req.seed);
      case 'reset':
        return ok(this.resetMatch());
      case 'leave':
        return this.leavePlayer(req.playerId ?? '');
      case 'add_bot': {
        const added = this.addBot(req.difficulty);
        if (!added.ok) return added;
        return ok(this.getState());
      }
      case 'remove_bot': {
        const removed = this.removeBot(req.playerId);
        if (!removed.ok) return removed;
        return ok(this.getState());
      }
      case 'toggle_autofill':
        return ok(this.toggleAutoFill(req.autoFillBots));
      case 'set_arena_mode':
        return this.setArenaMode(req.arenaMode ?? 'classic');
    }
  }

  // ================= TEST & DIAGNOSTIC HELPERS =================
  setTileForTest(x: number, y: number, tile: TileType): void {
    if (isInsideBoard(x, y, this.width, this.height)) {
      this.tiles[tileIndex(x, y, this.width)] = tile;
    }
  }

  setTileModifierForTest(x: number, y: number, mod: TileModifier): void {
    if (isInsideBoard(x, y, this.width, this.height)) {
      this.tileModifiers[tileIndex(x, y, this.width)] = mod;
    }
  }

  placePowerUpForTest(x: number, y: number, kind: PowerUpKind): void {
    if (isInsideBoard(x, y, this.width, this.height)) {
      this.powerUps.push({ id: this.nextId('pu'), x, y, kind });
    }
  }

  setPlayerPositionForTest(playerId: string, x: number, y: number): void {
    const p = this.players.find((item) => item.id === playerId);
    if (p) {
      p.x = x;
      p.y = y;
    }
  }

  // ================= CORE DETERMINISTIC SIMULATION TICK =================
  stepTick(dtMs = Math.round(1000 / this.tickRate)): BombermanArenaState {
    if (this.status !== 'playing') {
      return this.getState();
    }

    this.tick += 1;
    this.matchElapsedMs += dtMs;
    const dtSec = dtMs / 1000;

    // 1. Run Bot AI decisions for alive bots
    this.runBotsAi();

    // 2. Move alive players (SNES grid alignment + smooth corner snapping + ice inertia + conveyors)
    for (const p of this.players) {
      if (!p.alive) continue;
      const curIdx = tileIndex(Math.floor(p.x), Math.floor(p.y), this.width);
      const surface = this.tileModifiers[curIdx] ?? 'none';

      if (p.activeDirection) {
        const moved = this.movePlayerSnes(p, p.activeDirection, p.speed, dtSec, true);
        p.slidingOnIce = surface === 'ice' && moved;
      } else if (surface === 'ice' && p.slidingOnIce) {
        const slid = this.movePlayerSnes(p, p.facing, p.speed * 0.78, dtSec, true);
        if (!slid) {
          p.slidingOnIce = false;
        }
      } else {
        p.slidingOnIce = false;
      }

      // Apply conveyor belt drift on player if standing on a conveyor tile
      const postIdx = tileIndex(Math.floor(p.x), Math.floor(p.y), this.width);
      const convDir = conveyorDirectionFromModifier(this.tileModifiers[postIdx]);
      if (convDir) {
        this.movePlayerSnes(p, convDir, BOMBERMAN_CONVEYOR_SPEED, dtSec, false);
      }
    }

    // 3. Advance sliding / conveyor-pushed bombs
    this.stepSlidingBombs(dtSec);

    // 4. Update bomb pass-through sets once players walk off freshly planted bombs
    this.updateBombPassThroughs();

    // 5. Collect power-ups on player tiles
    this.checkPowerUpPickups();

    // 6. Sudden Death shrinking walls (in sudden_death arena mode)
    this.stepSuddenDeath();

    // 7. Advance bomb fuses & detonate expired bombs (with instant chain reactions)
    const dueIds: string[] = [];
    for (const b of this.bombs) {
      b.fuseMs -= dtMs;
      if (b.fuseMs <= 0) {
        dueIds.push(b.id);
      }
    }
    if (dueIds.length > 0) {
      this.detonateBombQueue(dueIds);
    }

    // 8. Expire flames and check player eliminations against active flames
    for (const f of this.flames) {
      f.ttlMs -= dtMs;
    }
    this.flames = this.flames.filter((f) => f.ttlMs > 0);
    this.checkFlameEliminations();

    // 9. Evaluate win / draw condition
    this.evaluateRoundOutcome();

    const snap = this.getState();
    this.emitState();
    return snap;
  }

  private runBotsAi(): void {
    const bots = this.players.filter((p) => p.isBot && p.alive);
    if (bots.length === 0) return;

    const snapshot = this.getState();
    const danger = computeDangerMap(snapshot);

    for (const bot of bots) {
      const bIdx = tileIndex(Math.floor(bot.x), Math.floor(bot.y), this.width);
      const inDanger = danger.dangerMs.has(bIdx);
      const thinkInterval = bot.botDifficulty === 'easy' ? 4 : 2;
      if (!inDanger && this.tick - bot.lastBotThinkTick < thinkInterval) {
        continue;
      }
      bot.lastBotThinkTick = this.tick;

      const botSnapshot = snapshot.players.find((p) => p.id === bot.id);
      if (!botSnapshot) continue;

      const decision = decideBotAction(snapshot, botSnapshot, this.rng);
      if (decision.action === 'MOVE' && decision.direction) {
        bot.activeDirection = decision.direction;
        bot.facing = decision.direction;
      } else if (decision.action === 'STOP') {
        bot.activeDirection = null;
      } else if (decision.action === 'PLACE_BOMB') {
        this.placeBombForPlayer(bot);
      }
    }
  }

  private isTileBlockedForPlayer(playerId: string, tx: number, ty: number): boolean {
    if (!isInsideBoard(tx, ty, this.width, this.height)) return true;
    const tile = this.tiles[tileIndex(tx, ty, this.width)];
    if (tile !== 'empty') return true;

    for (const b of this.bombs) {
      if (b.x === tx && b.y === ty && !b.passThroughPlayerIds.has(playerId)) {
        return true;
      }
    }
    return false;
  }

  private isTileFreeForSlidingBomb(bombId: string, tx: number, ty: number): boolean {
    if (!isInsideBoard(tx, ty, this.width, this.height)) return false;
    if (this.tiles[tileIndex(tx, ty, this.width)] !== 'empty') return false;
    if (this.bombs.some((b) => b.id !== bombId && b.x === tx && b.y === ty)) return false;
    for (const p of this.players) {
      if (!p.alive) continue;
      if (Math.floor(p.x) === tx && Math.floor(p.y) === ty) {
        return false;
      }
    }
    return true;
  }

  private collidesAt(playerId: string, cx: number, cy: number): boolean {
    const minX = Math.floor(cx - PLAYER_HALF);
    const maxX = Math.floor(cx + PLAYER_HALF);
    const minY = Math.floor(cy - PLAYER_HALF);
    const maxY = Math.floor(cy + PLAYER_HALF);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (this.isTileBlockedForPlayer(playerId, tx, ty)) {
          return true;
        }
      }
    }
    return false;
  }

  private tryKickBomb(player: MutablePlayer, bomb: MutableBomb, dir: Direction): boolean {
    if (!player.canKick || bomb.slideDir !== null) return false;
    const { dx, dy } = DIRECTION_DELTAS[dir];
    const targetX = bomb.x + dx;
    const targetY = bomb.y + dy;
    if (!this.isTileFreeForSlidingBomb(bomb.id, targetX, targetY)) {
      return false;
    }
    bomb.slideDir = dir;
    bomb.passThroughPlayerIds.clear();
    this.pushEvent('bomb_kicked', { playerId: player.id, x: bomb.x, y: bomb.y, detail: dir });
    return true;
  }

  /**
   * Super Bomberman (SNES) style grid movement:
   *  - Auto-aligns perpendicular coordinate smoothly toward the tile lane center (tile + 0.5)
   *  - Automatic corner snapping glides cleanly around fixed pillars without ever snagging
   *  - Supports Bomb Kick when player has `canKick` power-up
   */
  private movePlayerSnes(
    p: MutablePlayer,
    dir: Direction,
    speed: number,
    dtSec: number,
    allowKick: boolean,
  ): boolean {
    const { dx, dy } = DIRECTION_DELTAS[dir];
    const step = speed * dtSec;
    const prevX = p.x;
    const prevY = p.y;
    const curTx = Math.floor(p.x);
    const curTy = Math.floor(p.y);

    // Check Bomb Kick before resolving solid collision
    if (allowKick && p.canKick) {
      const aheadTx = curTx + dx;
      const aheadTy = curTy + dy;
      const aheadBomb = this.bombs.find(
        (b) => b.x === aheadTx && b.y === aheadTy && !b.passThroughPlayerIds.has(p.id),
      );
      if (aheadBomb) {
        const distToBomb = Math.hypot(p.x - (aheadBomb.x + 0.5), p.y - (aheadBomb.y + 0.5));
        if (distToBomb <= 1.05) {
          this.tryKickBomb(p, aheadBomb, dir);
        }
      }
    }

    if (dx !== 0) {
      const laneCenterY = curTy + 0.5;
      const forwardOpen = !this.isTileBlockedForPlayer(p.id, curTx + dx, curTy);

      if (forwardOpen) {
        // Auto-align smoothly toward exact row center (SNES grid feel)
        const offsetY = laneCenterY - p.y;
        if (Math.abs(offsetY) > 0.001) {
          const align = Math.sign(offsetY) * Math.min(Math.abs(offsetY), step * 1.25);
          if (!this.collidesAt(p.id, p.x, p.y + align)) {
            p.y += align;
          }
        }
        const nextX = p.x + dx * step;
        if (!this.collidesAt(p.id, nextX, p.y)) {
          p.x = nextX;
        } else {
          // Finish snapping into row center so corner never blocks entry
          const remY = laneCenterY - p.y;
          const snap = Math.sign(remY) * Math.min(Math.abs(remY), step * 1.5);
          if (!this.collidesAt(p.id, p.x, p.y + snap)) {
            p.y += snap;
          }
          if (Math.abs(laneCenterY - p.y) <= 0.16 && !this.collidesAt(p.id, p.x, laneCenterY)) {
            p.y = laneCenterY;
          }
          if (!this.collidesAt(p.id, nextX, p.y)) {
            p.x = nextX;
          }
        }
      } else {
        // Next tile in current row is blocked — first advance cleanly to tile center if behind it
        const centerX = curTx + 0.5;
        const canApproachCenter = (dx > 0 && p.x < centerX) || (dx < 0 && p.x > centerX);
        if (canApproachCenter) {
          const dist = Math.abs(centerX - p.x);
          const nextX = p.x + dx * Math.min(dist, step);
          if (!this.collidesAt(p.id, nextX, p.y)) {
            p.x = nextX;
          }
        }

        // SNES Corner Snapping: look for open adjacent corridor row within snap threshold
        const nextTx = curTx + dx;
        let bestRow: number | null = null;
        let bestDist = SNES_CORNER_SNAP_CENTER_DIST;
        for (const ry of [curTy - 1, curTy + 1]) {
          if (
            !this.isTileBlockedForPlayer(p.id, curTx, ry) &&
            !this.isTileBlockedForPlayer(p.id, nextTx, ry)
          ) {
            const dist = Math.abs(p.y - (ry + 0.5));
            if (dist < bestDist) {
              bestDist = dist;
              bestRow = ry;
            }
          }
        }

        if (bestRow !== null) {
          const targetY = bestRow + 0.5;
          const deltaY = targetY - p.y;
          const slide = Math.sign(deltaY) * Math.min(Math.abs(deltaY), step * 1.15);
          if (!this.collidesAt(p.id, p.x, p.y + slide)) {
            p.y += slide;
            const nextX = p.x + dx * step;
            if (!this.collidesAt(p.id, nextX, p.y)) {
              p.x = nextX;
            }
          }
        }
      }
    } else if (dy !== 0) {
      const laneCenterX = curTx + 0.5;
      const forwardOpen = !this.isTileBlockedForPlayer(p.id, curTx, curTy + dy);

      if (forwardOpen) {
        const offsetX = laneCenterX - p.x;
        if (Math.abs(offsetX) > 0.001) {
          const align = Math.sign(offsetX) * Math.min(Math.abs(offsetX), step * 1.25);
          if (!this.collidesAt(p.id, p.x + align, p.y)) {
            p.x += align;
          }
        }
        const nextY = p.y + dy * step;
        if (!this.collidesAt(p.id, p.x, nextY)) {
          p.y = nextY;
        } else {
          const remX = laneCenterX - p.x;
          const snap = Math.sign(remX) * Math.min(Math.abs(remX), step * 1.5);
          if (!this.collidesAt(p.id, p.x + snap, p.y)) {
            p.x += snap;
          }
          if (Math.abs(laneCenterX - p.x) <= 0.16 && !this.collidesAt(p.id, laneCenterX, p.y)) {
            p.x = laneCenterX;
          }
          if (!this.collidesAt(p.id, p.x, nextY)) {
            p.y = nextY;
          }
        }
      } else {
        const centerY = curTy + 0.5;
        const canApproachCenter = (dy > 0 && p.y < centerY) || (dy < 0 && p.y > centerY);
        if (canApproachCenter) {
          const dist = Math.abs(centerY - p.y);
          const nextY = p.y + dy * Math.min(dist, step);
          if (!this.collidesAt(p.id, p.x, nextY)) {
            p.y = nextY;
          }
        }

        const nextTy = curTy + dy;
        let bestCol: number | null = null;
        let bestDist = SNES_CORNER_SNAP_CENTER_DIST;
        for (const cx of [curTx - 1, curTx + 1]) {
          if (
            !this.isTileBlockedForPlayer(p.id, cx, curTy) &&
            !this.isTileBlockedForPlayer(p.id, cx, nextTy)
          ) {
            const dist = Math.abs(p.x - (cx + 0.5));
            if (dist < bestDist) {
              bestDist = dist;
              bestCol = cx;
            }
          }
        }

        if (bestCol !== null) {
          const targetX = bestCol + 0.5;
          const deltaX = targetX - p.x;
          const slide = Math.sign(deltaX) * Math.min(Math.abs(deltaX), step * 1.15);
          if (!this.collidesAt(p.id, p.x + slide, p.y)) {
            p.x += slide;
            const nextY = p.y + dy * step;
            if (!this.collidesAt(p.id, p.x, nextY)) {
              p.y = nextY;
            }
          }
        }
      }
    }

    return Math.hypot(p.x - prevX, p.y - prevY) > 0.002;
  }

  private stepSlidingBombs(dtSec: number): void {
    const flameDetonateIds: string[] = [];

    for (const b of this.bombs) {
      // Stationary bombs on conveyor belts automatically start sliding in the conveyor's direction
      if (!b.slideDir) {
        const convDir = conveyorDirectionFromModifier(
          this.tileModifiers[tileIndex(b.x, b.y, this.width)],
        );
        if (convDir) {
          const { dx, dy } = DIRECTION_DELTAS[convDir];
          if (this.isTileFreeForSlidingBomb(b.id, b.x + dx, b.y + dy)) {
            b.slideDir = convDir;
          }
        }
      }

      if (!b.slideDir) continue;
      const { dx, dy } = DIRECTION_DELTAS[b.slideDir];
      const step = BOMBERMAN_BOMB_SLIDE_SPEED * dtSec;
      const nextFx = b.fx + dx * step;
      const nextFy = b.fy + dy * step;

      // Check ahead tile once bomb center attempts to cross past current tile center
      const pastCenter =
        (dx > 0 && nextFx > b.x + 0.5) ||
        (dx < 0 && nextFx < b.x + 0.5) ||
        (dy > 0 && nextFy > b.y + 0.5) ||
        (dy < 0 && nextFy < b.y + 0.5);

      if (pastCenter) {
        const aheadX = b.x + dx;
        const aheadY = b.y + dy;
        if (!this.isTileFreeForSlidingBomb(b.id, aheadX, aheadY)) {
          b.fx = b.x + 0.5;
          b.fy = b.y + 0.5;
          b.slideDir = null;
          continue;
        }
      }

      b.fx = nextFx;
      b.fy = nextFy;
      b.x = Math.floor(b.fx);
      b.y = Math.floor(b.fy);

      // Update direction if bomb reached a conveyor turn tile
      const convDir = conveyorDirectionFromModifier(
        this.tileModifiers[tileIndex(b.x, b.y, this.width)],
      );
      if (convDir && convDir !== b.slideDir) {
        const centerDist = Math.hypot(b.fx - (b.x + 0.5), b.fy - (b.y + 0.5));
        if (centerDist <= step * 0.8) {
          const { dx: cdx, dy: cdy } = DIRECTION_DELTAS[convDir];
          if (this.isTileFreeForSlidingBomb(b.id, b.x + cdx, b.y + cdy)) {
            b.fx = b.x + 0.5;
            b.fy = b.y + 0.5;
            b.slideDir = convDir;
          }
        }
      }

      // If bomb slides into an active flame, detonate immediately!
      if (this.flames.some((f) => f.x === b.x && f.y === b.y)) {
        flameDetonateIds.push(b.id);
      }
    }

    if (flameDetonateIds.length > 0) {
      this.detonateBombQueue(flameDetonateIds);
    }
  }

  private stepSuddenDeath(): void {
    if (this.arenaMode !== 'sudden_death') return;
    if (this.matchElapsedMs < this.suddenDeathStartsAtMs) return;

    this.suddenDeathActive = true;
    while (
      this.suddenDeathIndex < this.suddenDeathSpiral.length &&
      this.matchElapsedMs >= this.suddenDeathNextDropMs
    ) {
      const cell = this.suddenDeathSpiral[this.suddenDeathIndex]!;
      this.suddenDeathIndex += 1;
      this.suddenDeathNextDropMs += this.suddenDeathStepMs;

      const idx = tileIndex(cell.x, cell.y, this.width);
      this.tiles[idx] = 'wall';
      this.tileModifiers[idx] = 'none';
      this.powerUps = this.powerUps.filter((u) => u.x !== cell.x || u.y !== cell.y);

      // Crush any bomb on this tile
      for (let i = this.bombs.length - 1; i >= 0; i--) {
        const b = this.bombs[i]!;
        if (b.x === cell.x && b.y === cell.y) {
          const owner = this.players.find((p) => p.id === b.ownerId);
          if (owner) owner.activeBombs = Math.max(0, owner.activeBombs - 1);
          this.bombs.splice(i, 1);
        }
      }

      // Crush any alive player caught on the closing border tile
      for (const p of this.players) {
        if (!p.alive) continue;
        if (Math.floor(p.x) === cell.x && Math.floor(p.y) === cell.y) {
          p.alive = false;
          p.activeDirection = null;
          this.pushEvent('player_eliminated', {
            playerId: p.id,
            x: cell.x,
            y: cell.y,
            detail: `${p.nick} (Morte Súbita)`,
          });
        }
      }

      this.pushEvent('sudden_death_block', { x: cell.x, y: cell.y });
    }
  }

  private updateBombPassThroughs(): void {
    for (const b of this.bombs) {
      for (const pid of Array.from(b.passThroughPlayerIds)) {
        const p = this.players.find((item) => item.id === pid);
        if (!p || !p.alive) {
          b.passThroughPlayerIds.delete(pid);
          continue;
        }
        const overlaps =
          p.x + PLAYER_HALF > b.x &&
          p.x - PLAYER_HALF < b.x + 1 &&
          p.y + PLAYER_HALF > b.y &&
          p.y - PLAYER_HALF < b.y + 1;
        if (!overlaps) {
          b.passThroughPlayerIds.delete(pid);
        }
      }
    }
  }

  private placeBombForPlayer(player: MutablePlayer): boolean {
    if (!player.alive || player.activeBombs >= player.maxBombs) {
      return false;
    }
    const bx = Math.floor(player.x);
    const by = Math.floor(player.y);
    if (!isInsideBoard(bx, by, this.width, this.height)) return false;
    if (this.tiles[tileIndex(bx, by, this.width)] !== 'empty') return false;
    if (this.bombs.some((b) => b.x === bx && b.y === by)) return false;

    const passThrough = new Set<string>();
    for (const p of this.players) {
      if (!p.alive) continue;
      const overlaps =
        p.x + PLAYER_HALF > bx &&
        p.x - PLAYER_HALF < bx + 1 &&
        p.y + PLAYER_HALF > by &&
        p.y - PLAYER_HALF < by + 1;
      if (overlaps) passThrough.add(p.id);
    }
    passThrough.add(player.id);

    const bomb: MutableBomb = {
      id: this.nextId('bomb'),
      ownerId: player.id,
      x: bx,
      y: by,
      fx: bx + 0.5,
      fy: by + 0.5,
      slideDir: null,
      range: player.blastRange,
      fuseMs: BOMBERMAN_BOMB_FUSE_MS,
      maxFuseMs: BOMBERMAN_BOMB_FUSE_MS,
      passThroughPlayerIds: passThrough,
    };
    this.bombs.push(bomb);
    player.activeBombs += 1;
    this.pushEvent('bomb_placed', { playerId: player.id, x: bx, y: by });
    return true;
  }

  private detonateBombQueue(initialIds: string[]): void {
    const queue = [...initialIds];
    const detonated = new Set<string>();
    const newlyDroppedPowerUpTiles = new Set<number>();

    while (queue.length > 0) {
      const id = queue.shift()!;
      if (detonated.has(id)) continue;
      const bIdx = this.bombs.findIndex((b) => b.id === id);
      if (bIdx === -1) continue;

      detonated.add(id);
      const [bomb] = this.bombs.splice(bIdx, 1);
      if (!bomb) continue;

      const owner = this.players.find((p) => p.id === bomb.ownerId);
      if (owner) {
        owner.activeBombs = Math.max(0, owner.activeBombs - 1);
      }

      this.spawnFlame(bomb.x, bomb.y, bomb.ownerId);
      this.pushEvent('explosion', { playerId: bomb.ownerId, x: bomb.x, y: bomb.y });

      const dirs: Direction[] = ['up', 'down', 'left', 'right'];
      for (const dir of dirs) {
        const { dx, dy } = DIRECTION_DELTAS[dir];
        for (let step = 1; step <= bomb.range; step++) {
          const nx = bomb.x + dx * step;
          const ny = bomb.y + dy * step;
          if (!isInsideBoard(nx, ny, this.width, this.height)) break;

          const idx = tileIndex(nx, ny, this.width);
          const tile = this.tiles[idx];
          if (tile === 'wall') break;

          this.spawnFlame(nx, ny, bomb.ownerId);

          if (tile === 'brick') {
            this.tiles[idx] = 'empty';
            if (this.rng() < this.powerUpDropChance) {
              const kind = POWERUP_KINDS[Math.floor(this.rng() * POWERUP_KINDS.length)]!;
              this.powerUps.push({
                id: this.nextId('pu'),
                x: nx,
                y: ny,
                kind,
              });
              newlyDroppedPowerUpTiles.add(idx);
            }
            break;
          }

          if (!newlyDroppedPowerUpTiles.has(idx)) {
            this.powerUps = this.powerUps.filter((u) => u.x !== nx || u.y !== ny);
          }

          for (const other of this.bombs) {
            if (other.x === nx && other.y === ny && !detonated.has(other.id)) {
              queue.push(other.id);
            }
          }
        }
      }
    }
  }

  private spawnFlame(x: number, y: number, ownerId: string): void {
    const existing = this.flames.find((f) => f.x === x && f.y === y);
    if (existing) {
      existing.ttlMs = Math.max(existing.ttlMs, BOMBERMAN_FLAME_TTL_MS);
      return;
    }
    this.flames.push({
      id: this.nextId('fl'),
      x,
      y,
      ttlMs: BOMBERMAN_FLAME_TTL_MS,
      ownerId,
    });
  }

  private checkPowerUpPickups(): void {
    if (this.powerUps.length === 0) return;
    for (const p of this.players) {
      if (!p.alive) continue;
      const px = Math.floor(p.x);
      const py = Math.floor(p.y);
      const idx = this.powerUps.findIndex((u) => u.x === px && u.y === py);
      if (idx === -1) continue;

      const [item] = this.powerUps.splice(idx, 1);
      if (!item) continue;

      if (item.kind === 'extra_bomb') {
        p.maxBombs = Math.min(BOMBERMAN_MAX_BOMBS_CAP, p.maxBombs + 1);
      } else if (item.kind === 'blast_range') {
        p.blastRange = Math.min(BOMBERMAN_MAX_RANGE_CAP, p.blastRange + 1);
      } else if (item.kind === 'speed') {
        p.speed = Math.min(BOMBERMAN_MAX_SPEED, p.speed + BOMBERMAN_SPEED_STEP);
      } else if (item.kind === 'kick') {
        p.canKick = true;
      }

      this.pushEvent('powerup_pickup', { playerId: p.id, x: px, y: py, detail: item.kind });
    }
  }

  private checkFlameEliminations(): void {
    if (this.flames.length === 0) return;
    for (const p of this.players) {
      if (!p.alive) continue;
      const px = Math.floor(p.x);
      const py = Math.floor(p.y);
      const hitFlame = this.flames.find((f) => f.x === px && f.y === py);
      if (!hitFlame) continue;

      p.alive = false;
      p.activeDirection = null;
      if (hitFlame.ownerId && hitFlame.ownerId !== p.id) {
        const killer = this.players.find((k) => k.id === hitFlame.ownerId);
        if (killer) killer.kills += 1;
      }
      this.pushEvent('player_eliminated', { playerId: p.id, x: px, y: py, detail: p.nick });
    }
  }

  private evaluateRoundOutcome(): void {
    if (this.status !== 'playing') return;
    const alive = this.players.filter((p) => p.alive);
    if (alive.length > 1) return;

    this.status = 'round_over';
    this.stopLoop();

    if (alive.length === 1) {
      const winner = alive[0]!;
      winner.wins += 1;
      this.winnerId = winner.id;
      this.winnerNick = winner.nick;
      this.isDraw = false;
      this.pushEvent('round_over', { playerId: winner.id, detail: winner.nick });
    } else {
      this.winnerId = null;
      this.winnerNick = null;
      this.isDraw = true;
      this.pushEvent('round_over', { detail: 'EMPATE' });
    }
  }
}
