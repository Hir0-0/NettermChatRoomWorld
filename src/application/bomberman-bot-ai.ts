/**
 * Pure REA Application AI module for CyberBomb (Bomberman) CPU Bots.
 *
 * Receives an immutable BombermanArenaState + bot PlayerEntity and returns
 * the exact same control decision a human player sends: MOVE | STOP | PLACE_BOMB.
 *
 * Guaranteed behaviors:
 *  1) Danger Map with cross blasts + chain reactions: immediately flees active blast zones.
 *  2) Anti-suicide bomb check: never plants a bomb unless a safe escape tile is reachable.
 *  3) Tactical objectives: collects accessible power-ups, blasts destructible bricks,
 *     and pursues / traps opponents.
 */

import {
  ALL_DIRECTIONS,
  BOMBERMAN_BOMB_FUSE_MS,
  DIRECTION_DELTAS,
  buildSuddenDeathSpiral,
  isInsideBoard,
  tileIndex,
  type BombEntity,
  type BombermanArenaState,
  type BombermanInputAction,
  type Direction,
  type PlayerEntity,
} from '../domain/bomberman-types.js';

export interface BotDecision {
  readonly action: BombermanInputAction;
  readonly direction?: Direction;
}

export interface DangerMap {
  /** Map from flat tile index -> shortest remaining ms until explosion (0 = active flame) */
  readonly dangerMs: ReadonlyMap<number, number>;
  readonly flameSet: ReadonlySet<number>;
  readonly bombSet: ReadonlySet<number>;
}

/**
 * Computes blast tiles for a single bomb stopping at walls and after destructible bricks.
 */
export function getBombBlastTiles(
  state: Pick<BombermanArenaState, 'width' | 'height' | 'tiles'>,
  bombX: number,
  bombY: number,
  range: number,
): Array<{ x: number; y: number }> {
  const result: Array<{ x: number; y: number }> = [{ x: bombX, y: bombY }];

  for (const dir of ALL_DIRECTIONS) {
    const { dx, dy } = DIRECTION_DELTAS[dir];
    for (let step = 1; step <= range; step++) {
      const nx = bombX + dx * step;
      const ny = bombY + dy * step;
      if (!isInsideBoard(nx, ny, state.width, state.height)) break;
      const tile = state.tiles[tileIndex(nx, ny, state.width)];
      if (tile === 'wall') break;
      result.push({ x: nx, y: ny });
      if (tile === 'brick') break;
    }
  }

  return result;
}

/**
 * Builds the arena Danger Map accounting for active flames, active bombs,
 * chain-reaction fuse propagation, and an optional hypothetical bomb.
 */
export function computeDangerMap(
  state: BombermanArenaState,
  extraBomb?: Pick<BombEntity, 'x' | 'y' | 'range' | 'fuseMs'>,
): DangerMap {
  const dangerMs = new Map<number, number>();
  const flameSet = new Set<number>();
  const bombSet = new Set<number>();

  for (const f of state.flames) {
    const idx = tileIndex(f.x, f.y, state.width);
    flameSet.add(idx);
    dangerMs.set(idx, 0);
  }

  const allBombs: Array<{ x: number; y: number; range: number; fuseMs: number }> = state.bombs.map(
    (b) => ({ x: b.x, y: b.y, range: b.range, fuseMs: Math.max(0, b.fuseMs) }),
  );
  if (extraBomb) {
    allBombs.push({
      x: extraBomb.x,
      y: extraBomb.y,
      range: extraBomb.range,
      fuseMs: Math.max(0, extraBomb.fuseMs),
    });
  }

  const blastCache = allBombs.map((b) => getBombBlastTiles(state, b.x, b.y, b.range));
  const effectiveFuse = allBombs.map((b) => {
    const bIdx = tileIndex(b.x, b.y, state.width);
    bombSet.add(bIdx);
    return flameSet.has(bIdx) ? 0 : b.fuseMs;
  });

  // Propagate chain-reaction shortest fuses across overlapping bomb blasts
  let changed = true;
  let guard = 0;
  while (changed && guard < allBombs.length + 2) {
    changed = false;
    guard += 1;
    for (let i = 0; i < allBombs.length; i++) {
      const blast = blastCache[i]!;
      const fuseI = effectiveFuse[i]!;
      for (let j = 0; j < allBombs.length; j++) {
        if (i === j) continue;
        if (effectiveFuse[j]! <= fuseI) continue;
        const bj = allBombs[j]!;
        if (blast.some((t) => t.x === bj.x && t.y === bj.y)) {
          effectiveFuse[j] = fuseI;
          changed = true;
        }
      }
    }
  }

  for (let i = 0; i < allBombs.length; i++) {
    const fuse = effectiveFuse[i]!;
    for (const tile of blastCache[i]!) {
      const idx = tileIndex(tile.x, tile.y, state.width);
      const prev = dangerMs.get(idx);
      if (prev === undefined || fuse < prev) {
        dangerMs.set(idx, fuse);
      }
    }
  }

  // Sliding kicked/conveyor bombs: mark upcoming trajectory tiles as hazardous
  for (const b of state.bombs) {
    if (!b.slideDir) continue;
    const { dx, dy } = DIRECTION_DELTAS[b.slideDir];
    for (let step = 1; step <= 2; step++) {
      const nx = b.x + dx * step;
      const ny = b.y + dy * step;
      if (!isInsideBoard(nx, ny, state.width, state.height)) break;
      const idx = tileIndex(nx, ny, state.width);
      if (state.tiles[idx] !== 'empty') break;
      const prev = dangerMs.get(idx);
      if (prev === undefined || b.fuseMs < prev) {
        dangerMs.set(idx, Math.min(b.fuseMs, 600));
      }
    }
  }

  // Sudden Death: mark next 4 closing spiral tiles as danger so bots move inward
  if (
    state.arenaMode === 'sudden_death' &&
    (state.suddenDeathActive || state.matchElapsedMs >= state.suddenDeathStartsAtMs - 2500)
  ) {
    const spiral = buildSuddenDeathSpiral(state.width, state.height);
    for (let offset = 0; offset < 4; offset++) {
      const cell = spiral[state.suddenDeathProgress + offset];
      if (!cell) break;
      const idx = tileIndex(cell.x, cell.y, state.width);
      const eta = offset * 650 + 250;
      const prev = dangerMs.get(idx);
      if (prev === undefined || eta < prev) {
        dangerMs.set(idx, eta);
      }
    }
  }

  return { dangerMs, flameSet, bombSet };
}

function isTileWalkableForBot(
  state: BombermanArenaState,
  x: number,
  y: number,
  startX: number,
  startY: number,
  danger: DangerMap,
  avoidDanger: boolean,
): boolean {
  if (!isInsideBoard(x, y, state.width, state.height)) return false;
  const idx = tileIndex(x, y, state.width);
  const tile = state.tiles[idx];
  if (tile !== 'empty') return false;
  if (danger.flameSet.has(idx)) return false;
  // Cannot walk onto another bomb tile (except the tile we are currently standing on)
  if ((x !== startX || y !== startY) && danger.bombSet.has(idx)) return false;
  if (avoidDanger && danger.dangerMs.has(idx)) return false;
  return true;
}

interface BfsStepResult {
  readonly firstDir: Direction;
  readonly targetX: number;
  readonly targetY: number;
  readonly distance: number;
}

/**
 * Generic shortest-path BFS returning the first cardinal direction toward the nearest goal tile.
 */
function bfsToGoal(
  state: BombermanArenaState,
  startX: number,
  startY: number,
  danger: DangerMap,
  options: {
    avoidDanger: boolean;
    maxDepth: number;
    isGoal: (x: number, y: number, idx: number, dist: number) => boolean;
  },
): BfsStepResult | null {
  const startIdx = tileIndex(startX, startY, state.width);
  const visited = new Uint8Array(state.width * state.height);
  visited[startIdx] = 1;

  const queue: Array<{ x: number; y: number; dist: number; firstDir: Direction | null }> = [
    { x: startX, y: startY, dist: 0, firstDir: null },
  ];

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur.dist >= options.maxDepth) continue;

    for (const dir of ALL_DIRECTIONS) {
      const { dx, dy } = DIRECTION_DELTAS[dir];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (!isInsideBoard(nx, ny, state.width, state.height)) continue;
      const nIdx = tileIndex(nx, ny, state.width);
      if (visited[nIdx]) continue;
      if (!isTileWalkableForBot(state, nx, ny, startX, startY, danger, options.avoidDanger)) {
        continue;
      }

      // When escaping danger, don't step onto a tile about to explode sooner than we can cross it
      const nextDist = cur.dist + 1;
      if (!options.avoidDanger) {
        const ms = danger.dangerMs.get(nIdx);
        if (ms !== undefined && ms < nextDist * 180) {
          continue;
        }
      }

      visited[nIdx] = 1;
      const firstDir = cur.firstDir ?? dir;
      if (options.isGoal(nx, ny, nIdx, nextDist)) {
        return { firstDir, targetX: nx, targetY: ny, distance: nextDist };
      }
      queue.push({ x: nx, y: ny, dist: nextDist, firstDir });
    }
  }

  return null;
}

/**
 * Anti-suicide check: verifies whether placing a bomb at (bombX, bombY) leaves at least
 * one safe reachable tile before the bomb detonates.
 */
export function hasSafeEscapeAfterBomb(
  state: BombermanArenaState,
  bot: PlayerEntity,
  bombX: number,
  bombY: number,
): boolean {
  const simDanger = computeDangerMap(state, {
    x: bombX,
    y: bombY,
    range: bot.blastRange,
    fuseMs: BOMBERMAN_BOMB_FUSE_MS,
  });

  // Maximum tiles bot can comfortably walk before detonation with safety margin
  const maxEscapeSteps = Math.max(
    2,
    Math.min(8, Math.floor((BOMBERMAN_BOMB_FUSE_MS / 1000) * bot.speed) - 1),
  );

  const escape = bfsToGoal(state, bombX, bombY, simDanger, {
    avoidDanger: false,
    maxDepth: maxEscapeSteps,
    isGoal: (_x, _y, idx) => !simDanger.dangerMs.has(idx),
  });

  return escape !== null;
}

function hasAdjacentBrick(state: BombermanArenaState, tx: number, ty: number): boolean {
  for (const dir of ALL_DIRECTIONS) {
    const { dx, dy } = DIRECTION_DELTAS[dir];
    const nx = tx + dx;
    const ny = ty + dy;
    if (isInsideBoard(nx, ny, state.width, state.height)) {
      if (state.tiles[tileIndex(nx, ny, state.width)] === 'brick') {
        return true;
      }
    }
  }
  return false;
}

function hasOpponentInBlastRange(state: BombermanArenaState, bot: PlayerEntity, tx: number, ty: number): boolean {
  const blast = getBombBlastTiles(state, tx, ty, bot.blastRange);
  for (const p of state.players) {
    if (!p.alive || p.id === bot.id) continue;
    const px = Math.floor(p.x);
    const py = Math.floor(p.y);
    if (blast.some((t) => t.x === px && t.y === py)) {
      return true;
    }
    if (Math.abs(px - tx) + Math.abs(py - ty) <= 2) {
      return true;
    }
  }
  return false;
}

/**
 * Pure decision function for CPU Bots (easy | normal).
 */
export function decideBotAction(
  state: BombermanArenaState,
  bot: PlayerEntity,
  rng: () => number = Math.random,
): BotDecision {
  if (!bot.alive || state.status !== 'playing') {
    return { action: 'STOP' };
  }

  const bx = Math.floor(bot.x);
  const by = Math.floor(bot.y);
  const bIdx = tileIndex(bx, by, state.width);
  const difficulty = bot.botDifficulty ?? 'normal';
  const danger = computeDangerMap(state);

  // 1. HIGHEST PRIORITY: Escape active danger zone to nearest safe tile
  if (danger.dangerMs.has(bIdx)) {
    const escape = bfsToGoal(state, bx, by, danger, {
      avoidDanger: false,
      maxDepth: 12,
      isGoal: (_x, _y, idx) => !danger.dangerMs.has(idx),
    });
    if (escape) {
      return { action: 'MOVE', direction: escape.firstDir };
    }
    // Fallback: move to any walkable non-flame neighbor with longest fuse
    let bestDir: Direction | null = null;
    let bestFuse = -1;
    for (const dir of ALL_DIRECTIONS) {
      const { dx, dy } = DIRECTION_DELTAS[dir];
      const nx = bx + dx;
      const ny = by + dy;
      if (!isTileWalkableForBot(state, nx, ny, bx, by, danger, false)) continue;
      const nIdx = tileIndex(nx, ny, state.width);
      const ms = danger.dangerMs.get(nIdx) ?? 99_999;
      if (ms > bestFuse) {
        bestFuse = ms;
        bestDir = dir;
      }
    }
    return bestDir ? { action: 'MOVE', direction: bestDir } : { action: 'STOP' };
  }

  // Easy bots occasionally pause briefly to give human players breathing room
  if (difficulty === 'easy' && rng() < 0.14) {
    return { action: 'STOP' };
  }

  // 2. Collect nearest safely accessible power-up
  if (state.powerUps.length > 0) {
    const powerSet = new Set(state.powerUps.map((p) => tileIndex(p.x, p.y, state.width)));
    const toPower = bfsToGoal(state, bx, by, danger, {
      avoidDanger: true,
      maxDepth: difficulty === 'normal' ? 10 : 6,
      isGoal: (_x, _y, idx) => powerSet.has(idx),
    });
    if (toPower) {
      return { action: 'MOVE', direction: toPower.firstDir };
    }
  }

  // 3. Tactical bomb placement (ONLY if anti-suicide escape route is verified)
  const canPlaceBomb =
    bot.activeBombs < bot.maxBombs &&
    !danger.bombSet.has(bIdx) &&
    hasSafeEscapeAfterBomb(state, bot, bx, by);

  if (canPlaceBomb) {
    const enemyTarget = hasOpponentInBlastRange(state, bot, bx, by);
    const brickTarget = hasAdjacentBrick(state, bx, by);

    if (enemyTarget) {
      const chance = difficulty === 'normal' ? 0.92 : 0.65;
      if (rng() < chance) {
        return { action: 'PLACE_BOMB' };
      }
    }
    if (brickTarget) {
      const chance = difficulty === 'normal' ? 0.78 : 0.45;
      if (rng() < chance) {
        return { action: 'PLACE_BOMB' };
      }
    }
  }

  // 4. Pursue opponents along safe paths
  const opponentTiles = new Set<number>();
  for (const p of state.players) {
    if (p.alive && p.id !== bot.id) {
      opponentTiles.add(tileIndex(Math.floor(p.x), Math.floor(p.y), state.width));
    }
  }

  if (opponentTiles.size > 0) {
    const toEnemy = bfsToGoal(state, bx, by, danger, {
      avoidDanger: true,
      maxDepth: difficulty === 'normal' ? 16 : 9,
      isGoal: (_x, _y, idx) => opponentTiles.has(idx),
    });
    if (toEnemy) {
      return { action: 'MOVE', direction: toEnemy.firstDir };
    }
  }

  // 5. Move toward nearest safe tile adjacent to a destructible brick to open paths
  const toBrick = bfsToGoal(state, bx, by, danger, {
    avoidDanger: true,
    maxDepth: 14,
    isGoal: (x, y) => hasAdjacentBrick(state, x, y),
  });
  if (toBrick) {
    return { action: 'MOVE', direction: toBrick.firstDir };
  }

  // 6. Safe gentle patrol if no immediate target
  const safeDirs = ALL_DIRECTIONS.filter((dir) => {
    const { dx, dy } = DIRECTION_DELTAS[dir];
    return isTileWalkableForBot(state, bx + dx, by + dy, bx, by, danger, true);
  });
  if (safeDirs.length > 0 && rng() < 0.35) {
    const chosen = safeDirs[Math.floor(rng() * safeDirs.length)]!;
    return { action: 'MOVE', direction: chosen };
  }

  return { action: 'STOP' };
}
