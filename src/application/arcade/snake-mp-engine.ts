/**
 * Pure REA Engine #3: Snake Multiplayer Arena (2 to 4 snakes: Humans + Bots).
 *
 * Bugfixes applied:
 *  - 2-step turn queue prevents dropped rapid L-turns and accidental 180° reversals.
 *  - Tail-vacating cells (when grow === 0) no longer cause false self/rival collisions.
 *  - Simultaneous two-pass collision resolution ensures fair head-on clashes regardless of slot order.
 *  - Implemented BOOST (holding A or B) so the advertised boost button actually accelerates your snake!
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { Direction } from '../../domain/bomberman-types.js';

interface SnakeEntity {
  slot: 0 | 1 | 2 | 3;
  name: string;
  color: string;
  isBot: boolean;
  alive: boolean;
  dir: Direction;
  dirQueue: Direction[];
  boosting: boolean;
  moveAccumMs: number;
  segments: Array<{ x: number; y: number }>;
  grow: number;
  score: number;
}

const GRID_W = 28;
const GRID_H = 20;
const BASE_STEP_MS = 120;
const BOOST_STEP_MS = 75;

const DELTAS: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

const OPPOSITE: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

export class SnakeMpEngine implements ArcadeGameEngine {
  readonly id = 'snake_mp' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private headline = 'Arena Snake Neon — Última cobra viva vence!';
  private snakes: SnakeEntity[] = [];
  private foods: Array<{ x: number; y: number }> = [];
  private rngState = 12345;

  constructor() {
    this.reset({ botEnabled: true });
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.rngState = (options.seed ?? 4242) >>> 0;
    this.status = 'ready';
    this.headline = 'Snake Multiplayer — Coma frutas e elimine adversários!';

    this.snakes = [
      {
        slot: 0,
        name: 'P1',
        color: '#54D930',
        isBot: false,
        alive: true,
        dir: 'right',
        dirQueue: [],
        boosting: false,
        moveAccumMs: 0,
        segments: [
          { x: 5, y: 4 },
          { x: 4, y: 4 },
          { x: 3, y: 4 },
        ],
        grow: 0,
        score: 0,
      },
      {
        slot: 1,
        name: this.botEnabled ? 'BOT 2' : 'P2',
        color: '#05AFF2',
        isBot: this.botEnabled,
        alive: true,
        dir: 'left',
        dirQueue: [],
        boosting: false,
        moveAccumMs: 0,
        segments: [
          { x: GRID_W - 6, y: GRID_H - 5 },
          { x: GRID_W - 5, y: GRID_H - 5 },
          { x: GRID_W - 4, y: GRID_H - 5 },
        ],
        grow: 0,
        score: 0,
      },
    ];

    if (this.botEnabled) {
      this.snakes.push(
        {
          slot: 2,
          name: 'BOT 3',
          color: '#F2A03D',
          isBot: true,
          alive: true,
          dir: 'down',
          dirQueue: [],
          boosting: false,
          moveAccumMs: 0,
          segments: [
            { x: GRID_W - 6, y: 4 },
            { x: GRID_W - 6, y: 3 },
            { x: GRID_W - 6, y: 2 },
          ],
          grow: 0,
          score: 0,
        },
        {
          slot: 3,
          name: 'BOT 4',
          color: '#F25430',
          isBot: true,
          alive: true,
          dir: 'up',
          dirQueue: [],
          boosting: false,
          moveAccumMs: 0,
          segments: [
            { x: 5, y: GRID_H - 5 },
            { x: 5, y: GRID_H - 4 },
            { x: 5, y: GRID_H - 3 },
          ],
          grow: 0,
          score: 0,
        },
      );
    }

    this.foods = [];
    for (let i = 0; i < 3; i++) this.spawnFood();
  }

  private isOccupied(x: number, y: number, ignoreVacatingTails = false): boolean {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return true;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      const limit = ignoreVacatingTails && s.grow === 0 ? s.segments.length - 1 : s.segments.length;
      for (let i = 0; i < limit; i++) {
        if (s.segments[i]!.x === x && s.segments[i]!.y === y) return true;
      }
    }
    return false;
  }

  private spawnFood(): void {
    for (let attempt = 0; attempt < 60; attempt++) {
      const x = Math.floor(this.rand() * GRID_W);
      const y = Math.floor(this.rand() * GRID_H);
      if (!this.isOccupied(x, y, false) && !this.foods.some((f) => f.x === x && f.y === y)) {
        this.foods.push({ x, y });
        return;
      }
    }
  }

  start(): void {
    if (this.status === 'victory' || this.status === 'game_over') {
      this.reset({ botEnabled: this.botEnabled });
    }
    this.status = 'playing';
    this.headline = 'Arena Snake ativa!';
  }

  setInput(input: ArcadePlayerInput): void {
    if (input.button === 'START' && input.pressed && this.status !== 'playing') {
      this.start();
      return;
    }
    const snake = this.snakes.find((s) => s.slot === input.slot);
    if (!snake) return;

    if (input.button === 'A' || input.button === 'B') {
      if (input.pressed && snake.isBot) {
        snake.isBot = false;
        snake.name = `P${snake.slot + 1}`;
      }
      snake.boosting = input.pressed;
      return;
    }

    if (!input.pressed) return;
    if (
      input.button !== 'up' &&
      input.button !== 'down' &&
      input.button !== 'left' &&
      input.button !== 'right'
    ) {
      return;
    }
    if (snake.isBot) {
      snake.isBot = false;
      snake.name = `P${snake.slot + 1}`;
    }
    if (!snake.alive) return;

    const refDir = snake.dirQueue.length > 0 ? snake.dirQueue[snake.dirQueue.length - 1]! : snake.dir;
    if (OPPOSITE[refDir] !== input.button && refDir !== input.button && snake.dirQueue.length < 2) {
      snake.dirQueue.push(input.button);
    }
  }

  private chooseBotDirection(s: SnakeEntity): Direction {
    const head = s.segments[0]!;
    const candidates: Direction[] = (['up', 'down', 'left', 'right'] as Direction[]).filter(
      (d) => OPPOSITE[s.dir] !== d,
    );
    const safe = candidates.filter((d) => {
      const nx = head.x + DELTAS[d].dx;
      const ny = head.y + DELTAS[d].dy;
      return !this.isOccupied(nx, ny, true);
    });
    if (safe.length === 0) return s.dir;
    const targetFood = this.foods[0];
    if (!targetFood) return safe[0]!;

    let bestDir = safe[0]!;
    let bestDist = Infinity;
    for (const d of safe) {
      const nx = head.x + DELTAS[d].dx;
      const ny = head.y + DELTAS[d].dy;
      const dist = Math.abs(nx - targetFood.x) + Math.abs(ny - targetFood.y);
      if (dist < bestDist) {
        bestDist = dist;
        bestDir = d;
      }
    }
    return bestDir;
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;

    const movingSnakes: SnakeEntity[] = [];
    for (const s of this.snakes) {
      if (!s.alive) continue;
      s.moveAccumMs += dtMs;
      const threshold = s.boosting ? BOOST_STEP_MS : BASE_STEP_MS;
      if (s.moveAccumMs >= threshold) {
        s.moveAccumMs -= threshold;
        movingSnakes.push(s);
      }
    }
    if (movingSnakes.length === 0) return;

    // Pass 1: Plan next heads for all snakes moving on this tick
    const plannedHeads = new Map<number, { x: number; y: number }>();
    for (const s of movingSnakes) {
      if (s.isBot) {
        s.dir = this.chooseBotDirection(s);
      } else if (s.dirQueue.length > 0) {
        const nextD = s.dirQueue.shift()!;
        if (OPPOSITE[s.dir] !== nextD) s.dir = nextD;
      }
      const head = s.segments[0]!;
      plannedHeads.set(s.slot, {
        x: head.x + DELTAS[s.dir].dx,
        y: head.y + DELTAS[s.dir].dy,
      });
    }

    // Pass 2: Evaluate all wall, body & simultaneous head-on collisions against pre-move state
    const doomed = new Set<number>();
    for (const s of movingSnakes) {
      const next = plannedHeads.get(s.slot)!;
      if (this.isOccupied(next.x, next.y, true)) {
        doomed.add(s.slot);
        continue;
      }
      for (const other of movingSnakes) {
        if (other.slot !== s.slot) {
          const oh = plannedHeads.get(other.slot)!;
          if (oh.x === next.x && oh.y === next.y) {
            doomed.add(s.slot);
            doomed.add(other.slot);
          }
        }
      }
    }

    // Pass 3: Apply deaths, movements, and food pickups
    for (const s of movingSnakes) {
      if (doomed.has(s.slot)) {
        s.alive = false;
        continue;
      }
      const next = plannedHeads.get(s.slot)!;
      s.segments.unshift(next);
      const foodIdx = this.foods.findIndex((f) => f.x === next.x && f.y === next.y);
      if (foodIdx !== -1) {
        this.foods.splice(foodIdx, 1);
        s.grow += 2;
        s.score += 100;
        this.spawnFood();
      }
      if (s.grow > 0) s.grow -= 1;
      else s.segments.pop();
    }

    const alive = this.snakes.filter((s) => s.alive);
    if (alive.length <= 1) {
      this.status = alive.length === 1 ? 'victory' : 'game_over';
      this.headline =
        alive.length === 1
          ? `🏆 ${alive[0]!.name} venceu a Arena Snake (${alive[0]!.score} pts)!`
          : 'Empate! Todas as cobras colidiram!';
    }
  }

  getStatus(): ArcadeRunStatus {
    return this.status;
  }
  getHeadline(): string {
    return this.headline;
  }
  getVariant(): string {
    return 'arena';
  }
  getSnapshot(): Record<string, unknown> {
    return {
      width: GRID_W,
      height: GRID_H,
      foods: this.foods.map((f) => ({ ...f })),
      snakes: this.snakes.map((s) => ({
        slot: s.slot,
        name: s.name,
        color: s.color,
        isBot: s.isBot,
        alive: s.alive,
        score: s.score,
        segments: s.segments.map((seg) => ({ ...seg })),
      })),
    };
  }
}
