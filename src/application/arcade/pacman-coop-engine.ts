/**
 * Pure REA Engine #5: Pac-Man Co-op Local (2 Players or 1P + Bot CPU).
 * Clear all pellets cooperatively across the maze; eat corner power-pellets to chomp ghosts!
 *
 * Bugfixes applied:
 *  - Eliminates ghost pass-through bug by checking collisions BOTH after hero move and after ghost move.
 *  - Staggered ghost spawn positions + brief respawn invulnerability grace period prevent instant spawn-kills.
 *  - Ghost anti-reverse prevents awkward back-and-forth jittering in corridors.
 *  - Lightweight BFS Bot P2 pathfinding seeks the nearest remaining pellet/power-pellet while dodging ghosts.
 *  - Implemented DASH (A/B) tactical speed burst with cooldown.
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

const OPPOSITE: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

interface PacHero {
  slot: 0 | 1;
  color: string;
  isBot: boolean;
  x: number;
  y: number;
  dir: Direction;
  wantDir: Direction;
  dashMs: number;
  dashCdMs: number;
  moveAccumMs: number;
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
  private invulnMs = 0;
  private headline = 'Pac-Man Co-op — Limpem todas as pastilhas juntos!';
  private cells: string[] = [];
  private heroes: PacHero[] = [];
  private ghosts: PacGhost[] = [];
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
      {
        slot: 0,
        color: '#54D930',
        isBot: false,
        x: 1,
        y: 7,
        dir: 'right',
        wantDir: 'right',
        dashMs: 0,
        dashCdMs: 0,
        moveAccumMs: 0,
        score: this.heroes[0]?.score ?? 0,
      },
      {
        slot: 1,
        color: '#05AFF2',
        isBot: this.botEnabled,
        x: MAZE_W - 2,
        y: 7,
        dir: 'left',
        wantDir: 'left',
        dashMs: 0,
        dashCdMs: 0,
        moveAccumMs: 0,
        score: this.heroes[1]?.score ?? 0,
      },
    ];
    // Stagger ghost positions on valid walkable tiles away from immediate row-7 spawn corridor
    this.ghosts = [
      { id: 1, color: '#F25430', x: 9, y: 3, dir: 'left' },
      { id: 2, color: '#FF70C5', x: 8, y: 9, dir: 'right' },
      { id: 3, color: '#F2A03D', x: 10, y: 9, dir: 'left' },
    ];
    this.invulnMs = 1200;
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.status = 'ready';
    this.stage = 1;
    this.lives = 3;
    this.teamScore = 0;
    this.frightMs = 0;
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
    if (input.slot !== 0 && input.slot !== 1) return;
    const hero = this.heroes[input.slot];
    if (!hero) return;

    if (input.button === 'A' || input.button === 'B') {
      hero.isBot = false;
      if (hero.dashCdMs <= 0) {
        hero.dashMs = 650;
        hero.dashCdMs = 2400;
      }
      return;
    }

    if (
      input.button !== 'up' &&
      input.button !== 'down' &&
      input.button !== 'left' &&
      input.button !== 'right'
    ) {
      return;
    }
    hero.isBot = false;
    hero.wantDir = input.button;
  }

  private isWall(x: number, y: number): boolean {
    if (x < 0 || y < 0 || x >= MAZE_W || y >= MAZE_H) return true;
    return this.cells[y * MAZE_W + x] === '#';
  }

  private chooseBotDir(h: PacHero): Direction {
    const dirs: Direction[] = ['up', 'down', 'left', 'right'];
    const walkable = dirs.filter((d) => !this.isWall(h.x + DELTAS[d].dx, h.y + DELTAS[d].dy));
    if (walkable.length === 0) return h.dir;

    // Danger avoidance first if a non-frightened ghost is within 2 tiles
    if (this.frightMs <= 0) {
      const closeGhost = this.ghosts.find((g) => Math.abs(g.x - h.x) + Math.abs(g.y - h.y) <= 2);
      if (closeGhost) {
        let fleeDir = walkable[0]!;
        let bestDist = -1;
        for (const d of walkable) {
          const nx = h.x + DELTAS[d].dx;
          const ny = h.y + DELTAS[d].dy;
          const dist = Math.abs(nx - closeGhost.x) + Math.abs(ny - closeGhost.y);
          if (dist > bestDist) {
            bestDist = dist;
            fleeDir = d;
          }
        }
        return fleeDir;
      }
    }

    // BFS to nearest remaining pellet/power-pellet so Bot never stalls in empty corridors
    const visited = new Uint8Array(MAZE_W * MAZE_H);
    const queue: Array<{ x: number; y: number; firstDir: Direction }> = [];
    visited[h.y * MAZE_W + h.x] = 1;

    for (const d of walkable) {
      const nx = h.x + DELTAS[d].dx;
      const ny = h.y + DELTAS[d].dy;
      const idx = ny * MAZE_W + nx;
      const ch = this.cells[idx];
      if (ch === 'o' || ch === '.') return d;
      visited[idx] = 1;
      queue.push({ x: nx, y: ny, firstDir: d });
    }

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++]!;
      for (const d of dirs) {
        const nx = cur.x + DELTAS[d].dx;
        const ny = cur.y + DELTAS[d].dy;
        if (this.isWall(nx, ny)) continue;
        const idx = ny * MAZE_W + nx;
        if (visited[idx]) continue;
        visited[idx] = 1;
        const ch = this.cells[idx];
        if (ch === 'o' || ch === '.') return cur.firstDir;
        queue.push({ x: nx, y: ny, firstDir: cur.firstDir });
      }
    }

    return walkable[0]!;
  }

  private resolveHeroGhostCollisions(): boolean {
    for (const h of this.heroes) {
      for (const g of this.ghosts) {
        if (h.x === g.x && h.y === g.y) {
          if (this.frightMs > 0) {
            g.x = 9;
            g.y = 7;
            h.score += 200;
            this.teamScore += 200;
          } else if (this.invulnMs <= 0) {
            this.lives -= 1;
            if (this.lives <= 0) {
              this.status = 'game_over';
              this.headline = `Game Over! Pontuação Co-op: ${this.teamScore}`;
              return true;
            }
            this.resetPositions();
            this.headline = `Vidas Co-op restantes: ${this.lives}`;
            return true;
          }
        }
      }
    }
    return false;
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;
    this.frightMs = Math.max(0, this.frightMs - dtMs);
    this.invulnMs = Math.max(0, this.invulnMs - dtMs);

    // Move heroes individually (supports DASH burst per hero!)
    for (const h of this.heroes) {
      h.dashMs = Math.max(0, h.dashMs - dtMs);
      h.dashCdMs = Math.max(0, h.dashCdMs - dtMs);
      h.moveAccumMs += dtMs;
      const stepInterval = h.dashMs > 0 ? 90 : 145;
      if (h.moveAccumMs >= stepInterval) {
        h.moveAccumMs -= stepInterval;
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

    // Check collisions right after hero move (prevents pass-through!)
    if (this.resolveHeroGhostCollisions()) return;

    this.ghostAccumMs += dtMs;
    const ghostInterval = this.frightMs > 0 ? 245 : Math.max(135, 195 - this.stage * 10);
    if (this.ghostAccumMs >= ghostInterval) {
      this.ghostAccumMs -= ghostInterval;
      const dirs: Direction[] = ['up', 'down', 'left', 'right'];
      for (const g of this.ghosts) {
        const allWalkable = dirs.filter((d) => !this.isWall(g.x + DELTAS[d].dx, g.y + DELTAS[d].dy));
        if (allWalkable.length === 0) continue;
        // Avoid instant 180° reversal unless at a dead end
        const nonReverse = allWalkable.filter((d) => d !== OPPOSITE[g.dir]);
        const walkable = nonReverse.length > 0 ? nonReverse : allWalkable;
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

    // Check collisions again after ghost move
    if (this.resolveHeroGhostCollisions()) return;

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
      invuln: this.invulnMs > 0,
      cells: [...this.cells],
      heroes: this.heroes.map((h) => ({ ...h })),
      ghosts: this.ghosts.map((g) => ({ ...g })),
    };
  }
}
