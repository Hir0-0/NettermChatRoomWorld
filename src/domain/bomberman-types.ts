/**
 * Pure REA Domain types and constants for CyberBomb (Local Multiplayer Bomberman).
 * Zero I/O or transport dependencies.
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

export type TileType = 'empty' | 'wall' | 'brick';

export type Direction = 'up' | 'down' | 'left' | 'right';

export type BotDifficulty = 'easy' | 'normal';

export type PowerUpKind = 'extra_bomb' | 'blast_range' | 'speed';

export type BombermanInputAction = 'MOVE' | 'STOP' | 'PLACE_BOMB';

export type BombermanMatchStatus = 'lobby' | 'playing' | 'round_over';

export type BombermanEventKind =
  | 'bomb_placed'
  | 'explosion'
  | 'powerup_pickup'
  | 'player_eliminated'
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
  readonly wins: number;
  readonly kills: number;
  readonly deviceType: 'pc' | 'mobile' | 'bot';
}

export interface BombEntity {
  readonly id: string;
  readonly ownerId: string;
  readonly x: number;
  readonly y: number;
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
  readonly round: number;
  readonly tick: number;
  readonly tickRate: number;
  readonly width: number;
  readonly height: number;
  readonly autoFillBots: boolean;
  /** Row-major flat grid of length width * height */
  readonly tiles: readonly TileType[];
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
