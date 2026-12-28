/**
 * Pure REA Engine #3: Snake Multiplayer Arena (2 to 4 snakes: Humans + Bots).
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
  nextDir: Direction;
  segments: Array<{ x: number; y: number }>;
  grow: number;
  score: number;
}

const GRID_W = 28;
const GRID_H = 20;
const STEP_MS = 115;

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
  private accumMs = 0;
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
    this.accumMs = 0;
    this.headline = 'Snake Multiplayer — Coma frutas e elimine adversários!';

    this.snakes = [
      {
        slot: 0,
        name: 'P1',
        color: '#54D930',
        isBot: false,
        alive: true,
        dir: 'right',
        nextDir: 'right',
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
        nextDir: 'left',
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
          nextDir: 'down',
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
          nextDir: 'up',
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

  private isOccupied(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return true;
    for (const s of this.snakes) {
      if (!s.alive) continue;
      if (s.segments.some((seg) => seg.x === x && seg.y === y)) return true;
    }
    return false;
  }

  private spawnFood(): void {
    for (let attempt = 0; attempt < 60; attempt++) {
      const x = Math.floor(this.rand() * GRID_W);
      const y = Math.floor(this.rand() * GRID_H);
      if (!this.isOccupied(x, y) && !this.foods.some((f) => f.x === x && f.y === y)) {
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
    if (!input.pressed) return;
    if (
      input.button !== 'up' &&
      input.button !== 'down' &&
      input.button !== 'left' &&
      input.button !== 'right'
    ) {
      return;
    }
    let snake = this.snakes.find((s) => s.slot === input.slot);
    // If a 3rd/4th human presses direction on a bot slot, take over that snake!
    if (snake && snake.isBot) {
      snake.isBot = false;
      snake.name = `P${snake.slot + 1}`;
    }
    if (!snake || !snake.alive) return;
    if (OPPOSITE[snake.dir] !== input.button) {
      snake.nextDir = input.button;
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
      return !this.isOccupied(nx, ny);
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
    this.accumMs += dtMs;
    if (this.accumMs < STEP_MS) return;
    this.accumMs -= STEP_MS;

    const plannedHeads = new Map<number, { x: number; y: number }>();

    for (const s of this.snakes) {
      if (!s.alive) continue;
      if (s.isBot) {
        s.nextDir = this.chooseBotDirection(s);
      }
      s.dir = s.nextDir;
      const head = s.segments[0]!;
      plannedHeads.set(s.slot, {
        x: head.x + DELTAS[s.dir].dx,
        y: head.y + DELTAS[s.dir].dy,
      });
    }

    for (const s of this.snakes) {
      if (!s.alive) continue;
      const next = plannedHeads.get(s.slot)!;
      if (this.isOccupied(next.x, next.y)) {
        s.alive = false;
        continue;
      }
      // Head-on collision with another snake
      for (const other of this.snakes) {
        if (other.slot !== s.slot && other.alive) {
          const oh = plannedHeads.get(other.slot);
          if (oh && oh.x === next.x && oh.y === next.y) {
            s.alive = false;
            other.alive = false;
          }
        }
      }
      if (!s.alive) continue;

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
      foods: this.foods,
      snakes: this.snakes.map((s) => ({
        slot: s.slot,
        name: s.name,
        color: s.color,
        isBot: s.isBot,
        alive: s.alive,
        score: s.score,
        segments: s.segments,
      })),
    };
  }
}
