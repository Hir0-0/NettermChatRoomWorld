/**
 * REA Provider: EcoSim Cellular Automata & Living Terrarium Engine.
 *
 * Pure deterministic/seeded TypeScript engine supporting 3 selectable modes:
 *  1) "terrarium": Living Terrarium (soil, wet soil, water, flora, flowers, creatures)
 *     reacting dynamically to climate inputs (rain, temperature, day/night).
 *  2) "life": Conway's Game of Life (B3/S23).
 *  3) "sand": Falling Sand physics (sand, water, fire, plant, stone, steam).
 */

export type EcoSimMode = 'terrarium' | 'life' | 'sand';

export const CELL = {
  EMPTY: 0,
  SOIL: 1,
  WET_SOIL: 2,
  STONE: 3,
  WATER: 4,
  PLANT: 5,
  FLOWER: 6,
  CREATURE: 7,
  SAND: 8,
  FIRE: 9,
  STEAM: 10,
  LIFE_ALIVE: 11,
} as const;

export type CellType = (typeof CELL)[keyof typeof CELL];

export interface EcoClimateState {
  readonly temperatureC: number;
  readonly isRaining: boolean;
  readonly precipitationMm: number;
  readonly isDay: boolean;
}

export interface EcoSimStats {
  readonly tick: number;
  readonly mode: EcoSimMode;
  readonly waterCells: number;
  readonly floraCells: number;
  readonly creatureCells: number;
  readonly aliveCells: number;
}

export class EcoSimEngine {
  readonly width: number;
  readonly height: number;
  private grid: Uint8Array;
  private mode: EcoSimMode;
  private tickCount = 0;
  private rngState: number;
  private climate: EcoClimateState = {
    temperatureC: 23,
    isRaining: false,
    precipitationMm: 0,
    isDay: true,
  };

  constructor(options?: {
    width?: number;
    height?: number;
    mode?: EcoSimMode;
    seed?: number;
  }) {
    this.width = Math.max(16, options?.width ?? 96);
    this.height = Math.max(12, options?.height ?? 60);
    this.mode = options?.mode ?? 'terrarium';
    this.rngState = (options?.seed ?? 0x54d930) >>> 0;
    this.grid = new Uint8Array(this.width * this.height);
    this.seedDefaultScene();
  }

  get currentMode(): EcoSimMode {
    return this.mode;
  }

  get cells(): Uint8Array {
    return this.grid;
  }

  get climateState(): EcoClimateState {
    return { ...this.climate };
  }

  private rand(): number {
    // Fast xorshift32 PRNG for deterministic simulation & testing
    let x = this.rngState || 1;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0xffffffff;
  }

  private idx(x: number, y: number): number {
    return y * this.width + x;
  }

  private inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  getCell(x: number, y: number): CellType {
    if (!this.inBounds(x, y)) return CELL.STONE;
    return this.grid[this.idx(x, y)] as CellType;
  }

  setCell(x: number, y: number, value: CellType): void {
    if (!this.inBounds(x, y)) return;
    this.grid[this.idx(x, y)] = value;
  }

  clear(): void {
    this.grid.fill(CELL.EMPTY);
    this.tickCount = 0;
  }

  setMode(mode: EcoSimMode, resetScene = true): void {
    this.mode = mode;
    if (resetScene) {
      this.seedDefaultScene();
    }
  }

  applyClimate(next: Partial<EcoClimateState>): void {
    this.climate = {
      ...this.climate,
      ...next,
    };
  }

  paint(cx: number, cy: number, cell: CellType, radius = 1): void {
    const r = Math.max(0, Math.min(8, Math.floor(radius)));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          this.setCell(cx + dx, cy + dy, cell);
        }
      }
    }
  }

  seedDefaultScene(): void {
    this.clear();
    if (this.mode === 'terrarium') {
      const groundBase = Math.floor(this.height * 0.72);
      for (let x = 0; x < this.width; x++) {
        const wave = Math.round(Math.sin(x * 0.14) * 3);
        const topY = Math.min(this.height - 4, Math.max(4, groundBase + wave));
        for (let y = topY; y < this.height; y++) {
          this.setCell(x, y, y > this.height - 3 ? CELL.STONE : CELL.SOIL);
        }
        // Small natural pond in valley
        if (wave >= 2) {
          this.setCell(x, topY - 1, CELL.WATER);
          this.setCell(x, topY, CELL.WET_SOIL);
        }
        // Initial flora sprouts
        if (x % 9 === 0 && wave < 2) {
          this.setCell(x, topY - 1, CELL.PLANT);
          this.setCell(x, topY, CELL.WET_SOIL);
        }
      }
      // Initial creatures (fireflies / beetles)
      for (let i = 0; i < 6; i++) {
        const x = Math.floor(((i + 1) * this.width) / 7);
        const y = Math.max(2, groundBase - 8 - (i % 4) * 2);
        this.setCell(x, y, CELL.CREATURE);
      }
    } else if (this.mode === 'life') {
      // Seed classic Glider + small random soup
      const gx = Math.floor(this.width * 0.25);
      const gy = Math.floor(this.height * 0.25);
      this.setCell(gx + 1, gy, CELL.LIFE_ALIVE);
      this.setCell(gx + 2, gy + 1, CELL.LIFE_ALIVE);
      this.setCell(gx, gy + 2, CELL.LIFE_ALIVE);
      this.setCell(gx + 1, gy + 2, CELL.LIFE_ALIVE);
      this.setCell(gx + 2, gy + 2, CELL.LIFE_ALIVE);

      for (let y = 4; y < this.height - 4; y++) {
        for (let x = Math.floor(this.width * 0.45); x < this.width - 6; x++) {
          if (this.rand() < 0.22) {
            this.setCell(x, y, CELL.LIFE_ALIVE);
          }
        }
      }
    } else {
      // Falling Sand starter terrain with stone basin, plants, and sand dune
      const basinY = Math.floor(this.height * 0.8);
      for (let x = 6; x < this.width - 6; x++) {
        this.setCell(x, basinY, CELL.STONE);
      }
      for (let y = basinY - 8; y < basinY; y++) {
        this.setCell(Math.floor(this.width * 0.35), y, CELL.STONE);
      }
      for (let x = Math.floor(this.width * 0.6); x < Math.floor(this.width * 0.78); x += 3) {
        this.setCell(x, basinY - 1, CELL.PLANT);
        this.setCell(x, basinY - 2, CELL.PLANT);
      }
      this.paint(Math.floor(this.width * 0.2), Math.floor(this.height * 0.35), CELL.SAND, 5);
      this.paint(Math.floor(this.width * 0.5), Math.floor(this.height * 0.35), CELL.WATER, 4);
    }
  }

  step(): EcoSimStats {
    this.tickCount += 1;
    if (this.mode === 'life') {
      this.stepGameOfLife();
    } else if (this.mode === 'sand') {
      this.stepFallingSand();
    } else {
      this.stepTerrarium();
    }
    return this.getStats();
  }

  getStats(): EcoSimStats {
    let waterCells = 0;
    let floraCells = 0;
    let creatureCells = 0;
    let aliveCells = 0;

    for (let i = 0; i < this.grid.length; i++) {
      const c = this.grid[i];
      if (c === CELL.WATER) waterCells += 1;
      else if (c === CELL.PLANT || c === CELL.FLOWER) floraCells += 1;
      else if (c === CELL.CREATURE) creatureCells += 1;
      else if (c === CELL.LIFE_ALIVE) aliveCells += 1;
    }

    return {
      tick: this.tickCount,
      mode: this.mode,
      waterCells,
      floraCells,
      creatureCells,
      aliveCells,
    };
  }

  private stepGameOfLife(): void {
    const next = new Uint8Array(this.width * this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        let neighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = (x + dx + this.width) % this.width;
            const ny = (y + dy + this.height) % this.height;
            if (this.grid[this.idx(nx, ny)] === CELL.LIFE_ALIVE) {
              neighbors += 1;
            }
          }
        }
        const alive = this.grid[this.idx(x, y)] === CELL.LIFE_ALIVE;
        if (alive && (neighbors === 2 || neighbors === 3)) {
          next[this.idx(x, y)] = CELL.LIFE_ALIVE;
        } else if (!alive && neighbors === 3) {
          next[this.idx(x, y)] = CELL.LIFE_ALIVE;
        }
      }
    }
    this.grid = next;
  }

  private stepTerrarium(): void {
    const { isRaining, precipitationMm, temperatureC } = this.climate;
    const updated = new Uint8Array(this.width * this.height);

    // 1. Spawn raindrops at top row when Weather Monitor reports rain
    if (isRaining || precipitationMm > 0.1) {
      const drops = Math.max(1, Math.min(8, Math.ceil((precipitationMm || 2) * 0.8)));
      for (let i = 0; i < drops; i++) {
        const rx = Math.floor(this.rand() * this.width);
        if (this.getCell(rx, 0) === CELL.EMPTY) {
          this.setCell(rx, 0, CELL.WATER);
        }
      }
    }

    // 2. Bottom-up pass for water gravity, soil hydration, flora growth, and creature movement
    const evapRate = temperatureC > 30 ? 0.035 : temperatureC > 24 ? 0.008 : 0.002;
    const growthBoost =
      temperatureC < 8 ? 0.004 : temperatureC > 35 ? 0.006 : isRaining ? 0.065 : 0.025;

    for (let y = this.height - 1; y >= 0; y--) {
      const leftToRight = (this.tickCount + y) % 2 === 0;
      for (let stepX = 0; stepX < this.width; stepX++) {
        const x = leftToRight ? stepX : this.width - 1 - stepX;
        const i = this.idx(x, y);
        if (updated[i]) continue;
        const c = this.grid[i] as CellType;

        if (c === CELL.WATER) {
          if (this.rand() < evapRate && y < this.height - 2) {
            this.grid[i] = CELL.EMPTY;
            continue;
          }
          if (y + 1 < this.height) {
            const below = this.getCell(x, y + 1);
            if (below === CELL.EMPTY) {
              this.grid[this.idx(x, y + 1)] = CELL.WATER;
              this.grid[i] = CELL.EMPTY;
              updated[this.idx(x, y + 1)] = 1;
              continue;
            }
            if (below === CELL.SOIL) {
              // Hydrate dry soil
              this.grid[this.idx(x, y + 1)] = CELL.WET_SOIL;
              if (this.rand() < 0.35) {
                this.grid[i] = CELL.EMPTY;
              }
              continue;
            }
          }
          // Flow horizontally
          const dir = this.rand() < 0.5 ? -1 : 1;
          for (const d of [dir, -dir]) {
            if (this.inBounds(x + d, y) && this.getCell(x + d, y) === CELL.EMPTY) {
              this.grid[this.idx(x + d, y)] = CELL.WATER;
              this.grid[i] = CELL.EMPTY;
              updated[this.idx(x + d, y)] = 1;
              break;
            }
          }
        } else if (c === CELL.WET_SOIL) {
          // Spread moisture to adjacent soil
          const dx = this.rand() < 0.5 ? -1 : 1;
          if (this.inBounds(x + dx, y) && this.getCell(x + dx, y) === CELL.SOIL && this.rand() < 0.08) {
            this.grid[this.idx(x + dx, y)] = CELL.WET_SOIL;
          }
          // Sprout new flora on hydrated topsoil
          if (y > 0 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < growthBoost * 0.25) {
            this.grid[this.idx(x, y - 1)] = CELL.PLANT;
            updated[this.idx(x, y - 1)] = 1;
          }
          // Dry out slowly in high heat without rain
          if (!isRaining && temperatureC > 29 && this.rand() < 0.015) {
            this.grid[i] = CELL.SOIL;
          }
        } else if (c === CELL.PLANT) {
          // Grow upward or bloom flower when hydrated and mild
          if (y > 2 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < growthBoost) {
            const stemHeight =
              (this.getCell(x, y + 1) === CELL.PLANT ? 1 : 0) +
              (this.getCell(x, y + 2) === CELL.PLANT ? 1 : 0) +
              (this.getCell(x, y + 3) === CELL.PLANT ? 1 : 0);
            if (stemHeight < 3) {
              this.grid[this.idx(x, y - 1)] = CELL.PLANT;
              updated[this.idx(x, y - 1)] = 1;
            } else if (temperatureC >= 14 && temperatureC <= 31 && this.rand() < 0.35) {
              this.grid[this.idx(x, y - 1)] = CELL.FLOWER;
              updated[this.idx(x, y - 1)] = 1;
            }
          }
        } else if (c === CELL.CREATURE) {
          // Creatures move faster in warm weather, slower in cold
          const moveChance = temperatureC < 8 ? 0.25 : 0.78;
          if (this.rand() < moveChance) {
            const dx = Math.floor(this.rand() * 3) - 1;
            const dy = Math.floor(this.rand() * 3) - 1;
            const nx = x + dx;
            const ny = y + dy;
            if (this.inBounds(nx, ny) && this.getCell(nx, ny) === CELL.EMPTY) {
              this.grid[this.idx(nx, ny)] = CELL.CREATURE;
              this.grid[i] = CELL.EMPTY;
              updated[this.idx(nx, ny)] = 1;
            }
          }
        }
      }
    }
  }

  private stepFallingSand(): void {
    const updated = new Uint8Array(this.width * this.height);

    for (let y = this.height - 1; y >= 0; y--) {
      const leftToRight = (this.tickCount + y) % 2 === 0;
      for (let stepX = 0; stepX < this.width; stepX++) {
        const x = leftToRight ? stepX : this.width - 1 - stepX;
        const i = this.idx(x, y);
        if (updated[i]) continue;
        const c = this.grid[i] as CellType;

        if (c === CELL.SAND) {
          if (y + 1 < this.height) {
            const below = this.getCell(x, y + 1);
            if (below === CELL.EMPTY || below === CELL.WATER) {
              this.grid[this.idx(x, y + 1)] = CELL.SAND;
              this.grid[i] = below;
              updated[this.idx(x, y + 1)] = 1;
              continue;
            }
            const dir = this.rand() < 0.5 ? -1 : 1;
            for (const d of [dir, -dir]) {
              if (this.inBounds(x + d, y + 1)) {
                const diag = this.getCell(x + d, y + 1);
                if (diag === CELL.EMPTY || diag === CELL.WATER) {
                  this.grid[this.idx(x + d, y + 1)] = CELL.SAND;
                  this.grid[i] = diag;
                  updated[this.idx(x + d, y + 1)] = 1;
                  break;
                }
              }
            }
          }
        } else if (c === CELL.WATER) {
          // Extinguish adjacent fire -> steam
          let extinguished = false;
          for (const [dx, dy] of [
            [0, 1],
            [0, -1],
            [1, 0],
            [-1, 0],
          ] as const) {
            if (this.inBounds(x + dx, y + dy) && this.getCell(x + dx, y + dy) === CELL.FIRE) {
              this.grid[this.idx(x + dx, y + dy)] = CELL.STEAM;
              this.grid[i] = CELL.STEAM;
              updated[this.idx(x + dx, y + dy)] = 1;
              updated[i] = 1;
              extinguished = true;
              break;
            }
          }
          if (extinguished) continue;

          if (y + 1 < this.height && this.getCell(x, y + 1) === CELL.EMPTY) {
            this.grid[this.idx(x, y + 1)] = CELL.WATER;
            this.grid[i] = CELL.EMPTY;
            updated[this.idx(x, y + 1)] = 1;
            continue;
          }
          const dir = this.rand() < 0.5 ? -1 : 1;
          for (const d of [dir, -dir]) {
            if (this.inBounds(x + d, y) && this.getCell(x + d, y) === CELL.EMPTY) {
              this.grid[this.idx(x + d, y)] = CELL.WATER;
              this.grid[i] = CELL.EMPTY;
              updated[this.idx(x + d, y)] = 1;
              break;
            }
          }
        } else if (c === CELL.FIRE) {
          // Extinguish immediately if adjacent to water regardless of scan order
          let hitWater = false;
          for (const [dx, dy] of [
            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0],
          ] as const) {
            if (this.inBounds(x + dx, y + dy) && this.getCell(x + dx, y + dy) === CELL.WATER) {
              this.grid[this.idx(x + dx, y + dy)] = CELL.STEAM;
              this.grid[i] = CELL.STEAM;
              updated[this.idx(x + dx, y + dy)] = 1;
              updated[i] = 1;
              hitWater = true;
              break;
            }
          }
          if (hitWater) continue;

          // Burn neighboring plant cells
          for (const [dx, dy] of [
            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0],
          ] as const) {
            if (
              this.inBounds(x + dx, y + dy) &&
              this.getCell(x + dx, y + dy) === CELL.PLANT &&
              this.rand() < 0.35
            ) {
              this.grid[this.idx(x + dx, y + dy)] = CELL.FIRE;
              updated[this.idx(x + dx, y + dy)] = 1;
            }
          }
          if (this.rand() < 0.14) {
            this.grid[i] = this.rand() < 0.4 ? CELL.STEAM : CELL.EMPTY;
            continue;
          }
          if (y > 0 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < 0.55) {
            const dx = Math.floor(this.rand() * 3) - 1;
            const nx = this.inBounds(x + dx, y - 1) ? x + dx : x;
            if (this.getCell(nx, y - 1) === CELL.EMPTY) {
              this.grid[this.idx(nx, y - 1)] = CELL.FIRE;
              this.grid[i] = CELL.EMPTY;
              updated[this.idx(nx, y - 1)] = 1;
            }
          }
        } else if (c === CELL.STEAM) {
          if (this.rand() < 0.08 || y === 0) {
            this.grid[i] = CELL.EMPTY;
            continue;
          }
          const dx = Math.floor(this.rand() * 3) - 1;
          const nx = this.inBounds(x + dx, y - 1) ? x + dx : x;
          if (this.getCell(nx, y - 1) === CELL.EMPTY) {
            this.grid[this.idx(nx, y - 1)] = CELL.STEAM;
            this.grid[i] = CELL.EMPTY;
            updated[this.idx(nx, y - 1)] = 1;
          }
        } else if (c === CELL.PLANT) {
          // Grow organically when touching water
          for (const [dx, dy] of [
            [0, 1],
            [0, -1],
            [1, 0],
            [-1, 0],
          ] as const) {
            if (
              this.inBounds(x + dx, y + dy) &&
              this.getCell(x + dx, y + dy) === CELL.WATER &&
              this.rand() < 0.09
            ) {
              this.grid[this.idx(x + dx, y + dy)] = CELL.PLANT;
              updated[this.idx(x + dx, y + dy)] = 1;
              break;
            }
          }
        }
      }
    }
  }
}
