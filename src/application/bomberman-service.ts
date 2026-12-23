/**
 * REA Application Service: CyberBomb (Local Multiplayer Bomberman Engine).
 *
 * Deterministic fixed-timestep simulation (default 25 ticks/s):
 *  - Classic 13x11 arena with fixed alternating pillars & 4 guaranteed free spawn corners
 *  - Smooth continuous movement with classic corner sliding
 *  - 2.2s bombs, cross blasts blocked by walls/bricks, chain-reaction detonations
 *  - Power-up drops (extra_bomb, blast_range, speed) & win/draw detection
 *  - 1 to 4 human players + CPU bots (manual add/remove, autoFillBots, human replaces bot in full lobby)
 */

import crypto from 'node:crypto';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  BOMBERMAN_BASE_SPEED,
  BOMBERMAN_BOARD_HEIGHT,
  BOMBERMAN_BOARD_WIDTH,
  BOMBERMAN_BOMB_FUSE_MS,
  BOMBERMAN_DEFAULT_TICK_RATE,
  BOMBERMAN_FLAME_TTL_MS,
  BOMBERMAN_MAX_BOMBS_CAP,
  BOMBERMAN_MAX_PLAYERS,
  BOMBERMAN_MAX_RANGE_CAP,
  BOMBERMAN_MAX_SPEED,
  BOMBERMAN_SPEED_STEP,
  DIRECTION_DELTAS,
  PLAYER_SLOT_PRESETS,
  isFixedWallTile,
  isInsideBoard,
  isSpawnSafeZone,
  tileIndex,
  type BombEntity,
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
  wins: number;
  kills: number;
  deviceType: 'pc' | 'mobile' | 'bot';
  lastBotThinkTick: number;
}

interface MutableBomb {
  id: string;
  ownerId: string;
  x: number;
  y: number;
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
}

const PLAYER_HALF = 0.34;
const CORNER_SLIDE_EPS = 0.42;
const POWERUP_KINDS: readonly PowerUpKind[] = ['extra_bomb', 'blast_range', 'speed'];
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

  private status: BombermanMatchStatus = 'lobby';
  private round = 0;
  private tick = 0;
  private autoFillBots = true;
  private rng: () => number;
  private tiles: TileType[];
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
    this.powerUpDropChance = options?.powerUpDropChance ?? 0.34;
    this.rng = createSeededRng(options?.initialSeed ?? Date.now());
    this.tiles = generateClassicBoard(this.rng, this.brickDensity, this.width, this.height);
  }

  private nextId(prefix: string): string {
    this.entityCounter += 1;
    return `${prefix}_${this.entityCounter}_${crypto.randomBytes(2).toString('hex')}`;
  }

  private pushEvent(kind: BombermanEventKind, extra?: { playerId?: string; x?: number; y?: number; detail?: string }): void {
    this.eventSeq += 1;
    this.recentEvents.push({
      seq: this.eventSeq,
      kind,
      playerId: extra?.playerId,
      x: extra?.x,
      y: extra?.y,
      detail: extra?.detail,
    });
    if (this.recentEvents.length > 16) {
      this.recentEvents.splice(0, this.recentEvents.length - 16);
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
        wins: p.wins,
        kills: p.kills,
        deviceType: p.deviceType,
      }));

    const bombs: BombEntity[] = this.bombs.map((b) => ({
      id: b.id,
      ownerId: b.ownerId,
      x: b.x,
      y: b.y,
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
      round: this.round,
      tick: this.tick,
      tickRate: this.tickRate,
      width: this.width,
      height: this.height,
      autoFillBots: this.autoFillBots,
      tiles: [...this.tiles],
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
    deviceType: 'pc' | 'mobile' | 'bot';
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
      wins: 0,
      kills: 0,
      deviceType: params.deviceType,
      lastBotThinkTick: -10,
    };
  }

  joinPlayer(req: BombermanJoinRequest): Result<BombermanJoinResponse, DomainError> {
    let slot = this.findFreeSlot();
    let replacedBotId: string | undefined;

    // If lobby is full and contains bots, automatically replace a bot slot with the joining human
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
    // Joining mid-match starts eliminated until next round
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
      // Remove highest-slot bot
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

  startMatch(seed?: number): Result<BombermanArenaState, DomainError> {
    if (this.players.length === 0) {
      return err(
        domainError('VALIDATION_ERROR', 'Entre pelo menos 1 jogador antes de iniciar a partida.'),
      );
    }

    // Auto-fill remaining empty slots with CPU bots up to 4 players when enabled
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
    this.tiles = generateClassicBoard(this.rng, this.brickDensity, this.width, this.height);
    this.bombs = [];
    this.flames = [];
    this.powerUps = [];
    this.winnerId = null;
    this.winnerNick = null;
    this.isDraw = false;
    this.round += 1;
    this.tick = 0;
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
      p.lastBotThinkTick = -10;
    }

    this.pushEvent('round_started', { detail: `Rodada #${this.round}` });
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
    }
  }

  // ================= TEST & DIAGNOSTIC HELPERS =================
  /** Allows deterministic scenario setup in unit tests without mutating production logic */
  setTileForTest(x: number, y: number, tile: TileType): void {
    if (isInsideBoard(x, y, this.width, this.height)) {
      this.tiles[tileIndex(x, y, this.width)] = tile;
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
    const dtSec = dtMs / 1000;

    // 1. Run Bot AI decisions for alive bots
    this.runBotsAi();

    // 2. Move alive players (humans + bots) with smooth corner sliding
    for (const p of this.players) {
      if (p.alive && p.activeDirection) {
        this.movePlayer(p, dtSec);
      }
    }

    // 3. Update bomb pass-through sets once players walk off freshly planted bombs
    this.updateBombPassThroughs();

    // 4. Collect power-ups on player tiles
    this.checkPowerUpPickups();

    // 5. Advance bomb fuses & detonate expired bombs (with instant chain reactions)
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

    // 6. Expire flames and check player eliminations against active flames
    for (const f of this.flames) {
      f.ttlMs -= dtMs;
    }
    this.flames = this.flames.filter((f) => f.ttlMs > 0);
    this.checkFlameEliminations();

    // 7. Evaluate win / draw condition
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

  private movePlayer(p: MutablePlayer, dtSec: number): void {
    const dir = p.activeDirection;
    if (!dir) return;
    const { dx, dy } = DIRECTION_DELTAS[dir];
    const step = p.speed * dtSec;

    if (dx !== 0) {
      const nextX = p.x + dx * step;
      if (!this.collidesAt(p.id, nextX, p.y)) {
        p.x = nextX;
        return;
      }

      // Snap right up to wall edge if possible, then apply corner sliding toward open row lane
      const curTileY = Math.floor(p.y);
      const nextTileX = Math.floor(p.x + dx * (PLAYER_HALF + 0.08));
      const candidateRows = [curTileY, curTileY - 1, curTileY + 1];
      let bestRow: number | null = null;
      let bestDist = CORNER_SLIDE_EPS;

      for (const ry of candidateRows) {
        if (!this.isTileBlockedForPlayer(p.id, nextTileX, ry)) {
          const dist = Math.abs(p.y - (ry + 0.5));
          if (dist < bestDist) {
            bestDist = dist;
            bestRow = ry;
          }
        }
      }

      if (bestRow !== null) {
        const targetY = bestRow + 0.5;
        const delta = targetY - p.y;
        const slide = Math.sign(delta) * Math.min(Math.abs(delta), step);
        if (!this.collidesAt(p.id, p.x, p.y + slide)) {
          p.y += slide;
          if (!this.collidesAt(p.id, nextX, p.y)) {
            p.x = nextX;
          }
        }
      }
    } else if (dy !== 0) {
      const nextY = p.y + dy * step;
      if (!this.collidesAt(p.id, p.x, nextY)) {
        p.y = nextY;
        return;
      }

      // Corner sliding toward open column lane
      const curTileX = Math.floor(p.x);
      const nextTileY = Math.floor(p.y + dy * (PLAYER_HALF + 0.08));
      const candidateCols = [curTileX, curTileX - 1, curTileX + 1];
      let bestCol: number | null = null;
      let bestDist = CORNER_SLIDE_EPS;

      for (const cx of candidateCols) {
        if (!this.isTileBlockedForPlayer(p.id, cx, nextTileY)) {
          const dist = Math.abs(p.x - (cx + 0.5));
          if (dist < bestDist) {
            bestDist = dist;
            bestCol = cx;
          }
        }
      }

      if (bestCol !== null) {
        const targetX = bestCol + 0.5;
        const delta = targetX - p.x;
        const slide = Math.sign(delta) * Math.min(Math.abs(delta), step);
        if (!this.collidesAt(p.id, p.x + slide, p.y)) {
          p.x += slide;
          if (!this.collidesAt(p.id, p.x, nextY)) {
            p.y = nextY;
          }
        }
      }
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

          // Destroy previously existing uncollected power-ups caught in blast
          if (!newlyDroppedPowerUpTiles.has(idx)) {
            this.powerUps = this.powerUps.filter((u) => u.x !== nx || u.y !== ny);
          }

          // Chain reaction: trigger any active bomb touched by this blast ray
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
