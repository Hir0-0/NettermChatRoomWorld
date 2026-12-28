/**
 * Pure REA Domain types and constants for CyberBomb v2 (Local Multiplayer Bomberman).
 * Zero I/O or transport dependencies.
 *
 * Includes:
 *  - Super Bomberman (SNES) grid alignment & corner-snapping constants
 *  - 4 Power-Ups: extra_bomb, blast_range, speed, kick (Chute de Bomba)
 *  - 3 Arena Modes: classic, ice_conveyors (Gelo/Esteiras), sudden_death (Morte Súbita)
 */

export const BOMBERMAN_BOARD_WIDTH = 13;
export const BOMBERMAN_BOARD_HEIGHT = 11;
export const BOMBERMAN_MAX_PLAYERS = 4;
export const BOMBERMAN_BOMB_FUSE_MS = 2200;
export const BOMBERMAN_FLAME_TTL_MS = 450;
export const BOMBERMAN_DEFAULT_TICK_RATE = 25; // 25 ticks/s (40 ms fixed step)
export const BOMBERMAN_BASE_SPEED = 3.8; // tiles per second
export const BOMBERMAN_SPEED_STEP = 0.65;
export const BOMBERMAN_MAX_SPEED = 6.4;
export const BOMBERMAN_MAX_BOMBS_CAP = 6;
export const BOMBERMAN_MAX_RANGE_CAP = 7;
export const BOMBERMAN_BOMB_SLIDE_SPEED = 7.6; // tiles per second for kicked/conveyor bombs
export const BOMBERMAN_CONVEYOR_SPEED = 1.9; // tiles per second conveyor drift
export const BOMBERMAN_SUDDEN_DEATH_START_MS = 45_000;
export const BOMBERMAN_SUDDEN_DEATH_STEP_MS = 650;

export type TileType = 'empty' | 'wall' | 'brick';

export type TileModifier =
  | 'none'
  | 'ice'
  | 'conveyor_up'
  | 'conveyor_down'
  | 'conveyor_left'
  | 'conveyor_right';

export type BombermanArenaMode = 'classic' | 'ice_conveyors' | 'sudden_death';

export const ALL_ARENA_MODES: readonly BombermanArenaMode[] = [
  'classic',
  'ice_conveyors',
  'sudden_death',
];

export type Direction = 'up' | 'down' | 'left' | 'right';

export type BotDifficulty = 'easy' | 'normal';

export type PowerUpKind = 'extra_bomb' | 'blast_range' | 'speed' | 'kick';

export type BombermanInputAction = 'MOVE' | 'STOP' | 'PLACE_BOMB';

export type BombermanMatchStatus = 'lobby' | 'playing' | 'round_over';

export type BombermanEventKind =
  | 'bomb_placed'
  | 'bomb_kicked'
  | 'explosion'
  | 'powerup_pickup'
  | 'player_eliminated'
  | 'sudden_death_block'
  | 'round_started'
  | 'round_over';

export interface PlayerSlotPreset {
  readonly slot: number;
  readonly color: string;
  readonly colorName: string;
  readonly spawnX: number;
  readonly spawnY: number;
}

/** 4 Cyberdeck neon slots anchored to the 4 corners of the 13x11 arena */
export const PLAYER_SLOT_PRESETS: readonly PlayerSlotPreset[] = [
  { slot: 0, color: '#54D930', colorName: 'Verde Neon', spawnX: 1, spawnY: 1 },
  { slot: 1, color: '#05AFF2', colorName: 'Ciano Neon', spawnX: 11, spawnY: 1 },
  { slot: 2, color: '#F2A03D', colorName: 'Âmbar Neon', spawnX: 1, spawnY: 9 },
  { slot: 3, color: '#F25430', colorName: 'Coral Neon', spawnX: 11, spawnY: 9 },
];

export const DIRECTION_DELTAS: Readonly<Record<Direction, { readonly dx: number; readonly dy: number }>> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

export const ALL_DIRECTIONS: readonly Direction[] = ['up', 'down', 'left', 'right'];

export interface PlayerEntity {
  readonly id: string;
  readonly slot: number;
  readonly nick: string;
  readonly color: string;
  readonly isBot: boolean;
  readonly botDifficulty?: BotDifficulty;
  readonly alive: boolean;
  /** Continuous tile-space coordinates (tile (tx, ty) center is (tx + 0.5, ty + 0.5)) */
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly activeDirection: Direction | null;
  readonly maxBombs: number;
  readonly activeBombs: number;
  readonly blastRange: number;
  readonly speed: number;
  readonly canKick: boolean;
  readonly slidingOnIce: boolean;
  readonly wins: number;
  readonly kills: number;
  readonly deviceType: 'pc' | 'mobile' | 'bot' | 'gamepad';
}

export interface BombEntity {
  readonly id: string;
  readonly ownerId: string;
  readonly x: number;
  readonly y: number;
  /** Continuous coordinates for smooth kicked/conveyor bomb sliding */
  readonly fx: number;
  readonly fy: number;
  readonly slideDir: Direction | null;
  readonly range: number;
  readonly fuseMs: number;
  readonly maxFuseMs: number;
  /** Players still overlapping this bomb tile immediately after planting may exit freely */
  readonly passThroughPlayerIds: readonly string[];
}

export interface FlameEntity {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly ttlMs: number;
  readonly ownerId: string;
}

export interface PowerUpEntity {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly kind: PowerUpKind;
}

export interface BombermanAudioCue {
  readonly seq: number;
  readonly kind: BombermanEventKind;
  readonly playerId?: string;
  readonly x?: number;
  readonly y?: number;
  readonly detail?: string;
}

export interface BombermanArenaState {
  readonly status: BombermanMatchStatus;
  readonly arenaMode: BombermanArenaMode;
  readonly round: number;
  readonly tick: number;
  readonly tickRate: number;
  readonly width: number;
  readonly height: number;
  readonly autoFillBots: boolean;
  /** Row-major flat grid of length width * height */
  readonly tiles: readonly TileType[];
  /** Row-major flat surface modifiers (ice / conveyors) of length width * height */
  readonly tileModifiers: readonly TileModifier[];
  readonly matchElapsedMs: number;
  readonly suddenDeathActive: boolean;
  readonly suddenDeathStartsAtMs: number;
  readonly suddenDeathProgress: number;
  readonly suddenDeathTotal: number;
  readonly players: readonly PlayerEntity[];
  readonly bombs: readonly BombEntity[];
  readonly flames: readonly FlameEntity[];
  readonly powerUps: readonly PowerUpEntity[];
  readonly winnerId: string | null;
  readonly winnerNick: string | null;
  readonly isDraw: boolean;
  readonly recentEvents: readonly BombermanAudioCue[];
}

export function tileIndex(x: number, y: number, width = BOMBERMAN_BOARD_WIDTH): number {
  return y * width + x;
}

export function isInsideBoard(
  x: number,
  y: number,
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): boolean {
  return x >= 0 && x < width && y >= 0 && y < height;
}

export function isSpawnSafeZone(
  x: number,
  y: number,
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): boolean {
  const maxX = width - 2;
  const maxY = height - 2;
  // Top-left L-shape
  if ((x === 1 && y === 1) || (x === 2 && y === 1) || (x === 1 && y === 2)) return true;
  // Top-right L-shape
  if ((x === maxX && y === 1) || (x === maxX - 1 && y === 1) || (x === maxX && y === 2)) return true;
  // Bottom-left L-shape
  if ((x === 1 && y === maxY) || (x === 2 && y === maxY) || (x === 1 && y === maxY - 1)) return true;
  // Bottom-right L-shape
  if ((x === maxX && y === maxY) || (x === maxX - 1 && y === maxY) || (x === maxX && y === maxY - 1)) {
    return true;
  }
  return false;
}

export function isFixedWallTile(
  x: number,
  y: number,
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): boolean {
  if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return true;
  return x % 2 === 0 && y % 2 === 0;
}

export function conveyorDirectionFromModifier(mod: TileModifier | undefined): Direction | null {
  switch (mod) {
    case 'conveyor_up':
      return 'up';
    case 'conveyor_down':
      return 'down';
    case 'conveyor_left':
      return 'left';
    case 'conveyor_right':
      return 'right';
    default:
      return null;
  }
}

/**
 * Generates surface modifiers (ice patches + tactical conveyor belt ring)
 * for the selected arena mode, keeping fixed pillars and spawn zones clean.
 */
export function generateArenaModifiers(
  mode: BombermanArenaMode,
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): TileModifier[] {
  const mods: TileModifier[] = new Array(width * height).fill('none');
  if (mode !== 'ice_conveyors') {
    return mods;
  }

  // Clockwise tactical conveyor ring along rows y=3, y=7 and cols x=3, x=9 (all odd lanes)
  for (let x = 3; x <= 9; x++) {
    if (!isFixedWallTile(x, 3, width, height)) {
      mods[tileIndex(x, 3, width)] = x === 9 ? 'conveyor_down' : 'conveyor_right';
    }
    if (!isFixedWallTile(x, 7, width, height)) {
      mods[tileIndex(x, 7, width)] = x === 3 ? 'conveyor_up' : 'conveyor_left';
    }
  }
  for (let y = 4; y <= 6; y++) {
    if (!isFixedWallTile(9, y, width, height)) {
      mods[tileIndex(9, y, width)] = 'conveyor_down';
    }
    if (!isFixedWallTile(3, y, width, height)) {
      mods[tileIndex(3, y, width)] = 'conveyor_up';
    }
  }

  // Slippery ice center arena + outer mid-lanes (outside spawn L-zones)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = tileIndex(x, y, width);
      if (mods[idx] !== 'none') continue;
      if (isFixedWallTile(x, y, width, height) || isSpawnSafeZone(x, y, width, height)) continue;
      const inCenterIce = x >= 4 && x <= 8 && y >= 4 && y <= 6;
      const onOuterMidRow = (y === 1 || y === height - 2) && x >= 4 && x <= 8;
      const onOuterMidCol = (x === 1 || x === width - 2) && y >= 4 && y <= 6;
      if (inCenterIce || onOuterMidRow || onOuterMidCol) {
        mods[idx] = 'ice';
      }
    }
  }

  return mods;
}

/**
 * Generates the classic Super Bomberman clockwise inward Sudden Death spiral
 * of interior tiles, leaving a small 3x1 central showdown zone last.
 */
export function buildSuddenDeathSpiral(
  width = BOMBERMAN_BOARD_WIDTH,
  height = BOMBERMAN_BOARD_HEIGHT,
): Array<{ readonly x: number; readonly y: number }> {
  const result: Array<{ readonly x: number; readonly y: number }> = [];
  let left = 1;
  let right = width - 2;
  let top = 1;
  let bottom = height - 2;

  while (left <= right && top <= bottom) {
    // Stop before sealing the absolute final center tile so a last-second duel can finish
    if (right - left <= 1 && bottom - top <= 1) {
      break;
    }
    for (let x = left; x <= right; x++) {
      if (!isFixedWallTile(x, top, width, height)) result.push({ x, y: top });
    }
    top += 1;
    for (let y = top; y <= bottom; y++) {
      if (!isFixedWallTile(right, y, width, height)) result.push({ x: right, y });
    }
    right -= 1;
    if (top <= bottom) {
      for (let x = right; x >= left; x--) {
        if (!isFixedWallTile(x, bottom, width, height)) result.push({ x, y: bottom });
      }
      bottom -= 1;
    }
    if (left <= right) {
      for (let y = bottom; y >= top; y--) {
        if (!isFixedWallTile(left, y, width, height)) result.push({ x: left, y });
      }
      left += 1;
    }
  }

  return result;
}
