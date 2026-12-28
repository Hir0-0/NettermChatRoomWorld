/**
 * Pure REA Engine #5: Pac-Man Co-op Local (2 Players or 1P + Bot CPU).
 * Clear all pellets cooperatively across the maze; eat corner power-pellets to chomp ghosts!
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { Direction } from '../../domain/bomberman-types.js';

const MAZE_TEMPLATE = [
  '###################',
  '#o.......#.......o#',
  '#.##.###.#.###.##.#',
  '#.................#',
  '#.##.#.#####.#.##.#',
  '#....#...#...#....#',
  '####.###.#.###.####',
  '#........G........#',
  '####.#.#####.#.####',
  '#....#.......#....#',
  '#.##.###.#.###.##.#',
  '#..#...........#..#',
  '##.#.#.#####.#.#.##',
  '#o...............o#',
  '###################',
];

const MAZE_W = MAZE_TEMPLATE[0]!.length;
const MAZE_H = MAZE_TEMPLATE.length;

const DELTAS: Record<Direction, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

interface PacHero {
  slot: 0 | 1;
  color: string;
  isBot: boolean;
  x: number;
  y: number;
  dir: Direction;
  wantDir: Direction;
  score: number;
}

interface PacGhost {
  id: number;
  color: string;
  x: number;
  y: number;
  dir: Direction;
}

export class PacmanCoopEngine implements ArcadeGameEngine {
  readonly id = 'pacman_coop' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private stage = 1;
  private lives = 3;
  private teamScore = 0;
  private frightMs = 0;
  private headline = 'Pac-Man Co-op — Limpem todas as pastilhas juntos!';
  private cells: string[] = []; // '#' wall, '.' dot, 'o' power, ' ' empty
  private heroes: PacHero[] = [];
  private ghosts: PacGhost[] = [];
  private moveAccumMs = 0;
  private ghostAccumMs = 0;

  constructor() {
    this.reset({ botEnabled: true });
  }

  private buildMaze(): void {
    this.cells = [];
    for (let y = 0; y < MAZE_H; y++) {
      for (let x = 0; x < MAZE_W; x++) {
        const ch = MAZE_TEMPLATE[y]![x]!;
        this.cells.push(ch === 'G' ? ' ' : ch);
      }
    }
  }

  private resetPositions(): void {
    this.heroes = [
      { slot: 0, color: '#54D930', isBot: false, x: 1, y: 7, dir: 'right', wantDir: 'right', score: this.heroes[0]?.score ?? 0 },
      { slot: 1, color: '#05AFF2', isBot: this.botEnabled, x: MAZE_W - 2, y: 7, dir: 'left', wantDir: 'left', score: this.heroes[1]?.score ?? 0 },
    ];
    this.ghosts = [
      { id: 1, color: '#F25430', x: 9, y: 7, dir: 'left' },
      { id: 2, color: '#FF70C5', x: 8, y: 7, dir: 'right' },
      { id: 3, color: '#F2A03D', x: 10, y: 7, dir: 'up' },
    ];
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.status = 'ready';
    this.stage = 1;
    this.lives = 3;
    this.teamScore = 0;
    this.frightMs = 0;
    this.moveAccumMs = 0;
    this.ghostAccumMs = 0;
    this.heroes = [];
    this.buildMaze();
    this.resetPositions();
    this.headline = 'Pac-Man Co-op — Aperte INICIAR!';
  }

  start(): void {
    if (this.status === 'game_over' || this.status === 'victory') {
      this.reset({ botEnabled: this.botEnabled });
    }
    this.status = 'playing';
    this.headline = `Fase ${this.stage} — Vidas Co-op: ${this.lives}`;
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
    if (input.slot !== 0 && input.slot !== 1) return;
    const hero = this.heroes[input.slot];
    if (hero) {
      hero.isBot = false;
      hero.wantDir = input.button;
    }
  }

  private isWall(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= MAZE_W || y >= MAZE_H) return true;
    return this.cells[y * MAZE_W + x] === '#';
  }

  private chooseBotDir(h: PacHero): Direction {
    const dirs: Direction[] = ['up', 'down', 'left', 'right'];
    const walkable = dirs.filter((d) => !this.isWall(h.x + DELTAS[d].dx, h.y + DELTAS[d].dy));
    if (walkable.length === 0) return h.dir;

    // Prioritize adjacent pellet/power tile while avoiding close non-frightened ghosts
    let bestDir = walkable[0]!;
    let bestScore = -Infinity;
    for (const d of walkable) {
      const nx = h.x + DELTAS[d].dx;
      const ny = h.y + DELTAS[d].dy;
      const cell = this.cells[ny * MAZE_W + nx];
      let score = cell === 'o' ? 40 : cell === '.' ? 20 : 2;
      if (d === h.dir) score += 3;
      for (const g of this.ghosts) {
        const dist = Math.abs(nx - g.x) + Math.abs(ny - g.y);
        if (this.frightMs > 0) score += dist < 3 ? 25 : 0;
        else if (dist <= 2) score -= 50;
      }
      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }
    return bestDir;
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;
    this.frightMs = Math.max(0, this.frightMs - dtMs);

    this.moveAccumMs += dtMs;
    if (this.moveAccumMs >= 145) {
      this.moveAccumMs -= 145;
      for (const h of this.heroes) {
        if (h.isBot) h.wantDir = this.chooseBotDir(h);
        const w = DELTAS[h.wantDir];
        if (!this.isWall(h.x + w.dx, h.y + w.dy)) {
          h.dir = h.wantDir;
        }
        const d = DELTAS[h.dir];
        if (!this.isWall(h.x + d.dx, h.y + d.dy)) {
          h.x += d.dx;
          h.y += d.dy;
        }
        const idx = h.y * MAZE_W + h.x;
        if (this.cells[idx] === '.') {
          this.cells[idx] = ' ';
          h.score += 10;
          this.teamScore += 10;
        } else if (this.cells[idx] === 'o') {
          this.cells[idx] = ' ';
          h.score += 50;
          this.teamScore += 50;
          this.frightMs = 6000;
          this.headline = '⚡ SUPER-PASTILHA! Fantasmas vulneráveis!';
        }
      }
    }

    this.ghostAccumMs += dtMs;
    const ghostInterval = this.frightMs > 0 ? 240 : Math.max(130, 195 - this.stage * 10);
    if (this.ghostAccumMs >= ghostInterval) {
      this.ghostAccumMs -= ghostInterval;
      const dirs: Direction[] = ['up', 'down', 'left', 'right'];
      for (const g of this.ghosts) {
        const walkable = dirs.filter((d) => !this.isWall(g.x + DELTAS[d].dx, g.y + DELTAS[d].dy));
        if (walkable.length === 0) continue;
        const target = this.heroes[g.id % this.heroes.length]!;
        let chosen = walkable[0]!;
        let bestMetric = this.frightMs > 0 ? -Infinity : Infinity;
        for (const d of walkable) {
          const nx = g.x + DELTAS[d].dx;
          const ny = g.y + DELTAS[d].dy;
          const dist = Math.abs(nx - target.x) + Math.abs(ny - target.y);
          if (this.frightMs > 0 ? dist > bestMetric : dist < bestMetric) {
            bestMetric = dist;
            chosen = d;
          }
        }
        g.dir = chosen;
        g.x += DELTAS[chosen].dx;
        g.y += DELTAS[chosen].dy;
      }
    }

    // Hero-ghost collision check
    for (const h of this.heroes) {
      for (const g of this.ghosts) {
        if (h.x === g.x && h.y === g.y) {
          if (this.frightMs > 0) {
            g.x = 9;
            g.y = 7;
            h.score += 200;
            this.teamScore += 200;
          } else {
            this.lives -= 1;
            if (this.lives <= 0) {
              this.status = 'game_over';
              this.headline = `Game Over! Pontuação Co-op: ${this.teamScore}`;
              return;
            }
            this.resetPositions();
            this.headline = `Vidas Co-op restantes: ${this.lives}`;
            return;
          }
        }
      }
    }

    // Check stage clear
    const remainingPellets = this.cells.filter((c) => c === '.' || c === 'o').length;
    if (remainingPellets === 0) {
      this.stage += 1;
      this.teamScore += 400;
      this.buildMaze();
      this.resetPositions();
      this.headline = `🏆 Labirinto limpo! Avançando para Fase ${this.stage}!`;
    }
  }

  getStatus(): ArcadeRunStatus {
    return this.status;
  }
  getHeadline(): string {
    return this.headline;
  }
  getVariant(): string {
    return 'coop';
  }
  getSnapshot(): Record<string, unknown> {
    return {
      width: MAZE_W,
      height: MAZE_H,
      stage: this.stage,
      lives: this.lives,
      teamScore: this.teamScore,
      frightened: this.frightMs > 0,
      cells: [...this.cells],
      heroes: this.heroes.map((h) => ({ ...h })),
      ghosts: this.ghosts.map((g) => ({ ...g })),
    };
  }
}
