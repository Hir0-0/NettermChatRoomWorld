/**
 * REA Provider: EcoSim Cellular Automata & Living Terrarium Engine.
 *
 * Pure deterministic/seeded TypeScript engine supporting 3 selectable modes:
 *  1) "terrarium": Living Terrarium with full food chain:
 *       Nutrient Soil -> Flora (Plant/Flower) -> Herbivores (Creature) -> Predators -> Decomposition -> Nutrient Soil
 *     plus Day/Night Cycle affecting photosynthesis & creature activity,
 *     "Modo Deus" brush tools (plant, water, herbivore, predator, drought, local rain),
 *     population history tracking, and serializable snapshots.
 *  2) "life": Conway's Game of Life (B3/S23).
 *  3) "sand": Falling Sand physics (sand, water, fire, plant, stone, steam).
 */

export type EcoSimMode = 'terrarium' | 'life' | 'sand';

export type EcoGodTool =
  | 'plant'
  | 'water'
  | 'herbivore'
  | 'predator'
  | 'drought'
  | 'rain'
  | 'nutrient'
  | 'soil'
  | 'stone'
  | 'erase';

export const CELL = {
  EMPTY: 0,
  SOIL: 1,
  WET_SOIL: 2,
  STONE: 3,
  WATER: 4,
  PLANT: 5,
  FLOWER: 6,
  CREATURE: 7,
  HERBIVORE: 7,
  SAND: 8,
  FIRE: 9,
  STEAM: 10,
  LIFE_ALIVE: 11,
  NUTRIENT_SOIL: 12,
  PREDATOR: 13,
  DECOMPOSER: 14,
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
  readonly nutrientCells: number;
  readonly herbivoreCells: number;
  readonly predatorCells: number;
  readonly decomposerCells: number;
  readonly creatureCells: number;
  readonly aliveCells: number;
  readonly dayPhase: number; // 0..1 (0..0.55 day, 0.55..1 night)
  readonly isDaytime: boolean;
}

export interface EcoSimSnapshot {
  readonly version: 1;
  readonly mode: EcoSimMode;
  readonly width: number;
  readonly height: number;
  readonly tick: number;
  readonly dayPhase: number;
  readonly autoDayNight: boolean;
  readonly climate: EcoClimateState;
  readonly gridB64: string;
  readonly energyB64: string;
}

const DAY_CYCLE_TICKS = 360;

export class EcoSimEngine {
  readonly width: number;
  readonly height: number;
  private grid: Uint8Array;
  private energy: Uint8Array;
  private mode: EcoSimMode;
  private tickCount = 0;
  private dayPhase = 0.22; // Starts in bright morning
  private autoDayNight = true;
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
    this.energy = new Uint8Array(this.width * this.height);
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

  get currentDayPhase(): number {
    return this.dayPhase;
  }

  get isDaytime(): boolean {
    return this.autoDayNight ? this.dayPhase < 0.56 : this.climate.isDay;
  }

  setDayNightMode(options: { auto?: boolean; dayPhase?: number }): void {
    if (typeof options.auto === 'boolean') {
      this.autoDayNight = options.auto;
    }
    if (typeof options.dayPhase === 'number' && Number.isFinite(options.dayPhase)) {
      this.dayPhase = ((options.dayPhase % 1) + 1) % 1;
    }
  }

  private rand(): number {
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

  setCell(x: number, y: number, value: CellType, initialEnergy?: number): void {
    if (!this.inBounds(x, y)) return;
    const i = this.idx(x, y);
    this.grid[i] = value;
    if (typeof initialEnergy === 'number') {
      this.energy[i] = Math.max(0, Math.min(255, Math.floor(initialEnergy)));
    } else if (value === CELL.HERBIVORE) {
      this.energy[i] = 110;
    } else if (value === CELL.PREDATOR) {
      this.energy[i] = 135;
    } else if (value === CELL.DECOMPOSER) {
      this.energy[i] = 36;
    } else if (value === CELL.NUTRIENT_SOIL) {
      this.energy[i] = 90;
    } else {
      this.energy[i] = 0;
    }
  }

  getEnergy(x: number, y: number): number {
    if (!this.inBounds(x, y)) return 0;
    return this.energy[this.idx(x, y)] ?? 0;
  }

  clear(): void {
    this.grid.fill(CELL.EMPTY);
    this.energy.fill(0);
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
    if (typeof next.isDay === 'boolean' && !this.autoDayNight) {
      this.dayPhase = next.isDay ? 0.25 : 0.78;
    }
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

  /**
   * "Modo Deus" ecological brush tools for Terrário Vivo.
   */
  applyGodTool(cx: number, cy: number, tool: EcoGodTool, radius = 2): void {
    const r = Math.max(0, Math.min(8, Math.floor(radius)));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!this.inBounds(x, y)) continue;
        const cur = this.getCell(x, y);

        switch (tool) {
          case 'plant':
            if (cur === CELL.EMPTY || cur === CELL.WATER) {
              this.setCell(x, y, CELL.PLANT);
            } else if (cur === CELL.SOIL || cur === CELL.WET_SOIL) {
              this.setCell(x, y, CELL.NUTRIENT_SOIL, 110);
            }
            break;
          case 'water':
            if (cur === CELL.EMPTY || cur === CELL.FIRE) {
              this.setCell(x, y, CELL.WATER);
            } else if (cur === CELL.SOIL) {
              this.setCell(x, y, CELL.WET_SOIL);
            }
            break;
          case 'herbivore':
            if (cur === CELL.EMPTY && (r === 0 || this.rand() < 0.45)) {
              this.setCell(x, y, CELL.HERBIVORE, 125);
            }
            break;
          case 'predator':
            if (cur === CELL.EMPTY && (r === 0 || this.rand() < 0.3)) {
              this.setCell(x, y, CELL.PREDATOR, 150);
            }
            break;
          case 'drought':
            // Localized heat/drought: evaporates water, dries wet soil, wilts flora into decomposer/empty
            if (cur === CELL.WATER) {
              this.setCell(x, y, CELL.EMPTY);
            } else if (cur === CELL.WET_SOIL || cur === CELL.NUTRIENT_SOIL) {
              this.setCell(x, y, CELL.SOIL);
            } else if (cur === CELL.PLANT || cur === CELL.FLOWER) {
              this.setCell(x, y, this.rand() < 0.35 ? CELL.DECOMPOSER : CELL.EMPTY, 25);
            }
            break;
          case 'rain':
            // Localized rainfall: spawns raindrops in air and hydrates soil below
            if (cur === CELL.EMPTY && this.rand() < 0.55) {
              this.setCell(x, y, CELL.WATER);
            } else if (cur === CELL.SOIL) {
              this.setCell(x, y, CELL.WET_SOIL);
            }
            break;
          case 'nutrient':
            if (cur === CELL.SOIL || cur === CELL.WET_SOIL || cur === CELL.EMPTY) {
              this.setCell(x, y, CELL.NUTRIENT_SOIL, 120);
            }
            break;
          case 'soil':
            this.setCell(x, y, CELL.SOIL);
            break;
          case 'stone':
            this.setCell(x, y, CELL.STONE);
            break;
          case 'erase':
            this.setCell(x, y, CELL.EMPTY);
            break;
        }
      }
    }
  }

  seedDefaultScene(): void {
    this.clear();
    this.dayPhase = 0.22;
    if (this.mode === 'terrarium') {
      const groundBase = Math.floor(this.height * 0.72);
      for (let x = 0; x < this.width; x++) {
        const wave = Math.round(Math.sin(x * 0.14) * 3);
        const topY = Math.min(this.height - 4, Math.max(4, groundBase + wave));
        for (let y = topY; y < this.height; y++) {
          if (y > this.height - 3) {
            this.setCell(x, y, CELL.STONE);
          } else if (y === topY && x % 3 === 0) {
            this.setCell(x, y, CELL.NUTRIENT_SOIL, 100);
          } else {
            this.setCell(x, y, CELL.SOIL);
          }
        }
        if (wave >= 2) {
          this.setCell(x, topY - 1, CELL.WATER);
          this.setCell(x, topY, CELL.WET_SOIL);
        }
        if (x % 5 === 0 && wave < 2) {
          this.setCell(x, topY - 1, CELL.PLANT);
          this.setCell(x, topY - 2, CELL.PLANT);
          this.setCell(x, topY, CELL.NUTRIENT_SOIL, 100);
        }
      }
      // Initial herbivores (foraging near flora)
      for (let i = 0; i < 8; i++) {
        const x = Math.floor(((i + 1) * this.width) / 9);
        const y = Math.max(2, groundBase - 6 - (i % 3) * 2);
        this.setCell(x, y, CELL.HERBIVORE, 120);
      }
      // Initial predators (apex carnivores balancing herbivores)
      for (let i = 0; i < 2; i++) {
        const x = Math.floor(((i + 1) * this.width) / 3);
        const y = Math.max(2, groundBase - 12);
        this.setCell(x, y, CELL.PREDATOR, 145);
      }
    } else if (this.mode === 'life') {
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

  serializeSnapshot(): EcoSimSnapshot {
    return {
      version: 1,
      mode: this.mode,
      width: this.width,
      height: this.height,
      tick: this.tickCount,
      dayPhase: this.dayPhase,
      autoDayNight: this.autoDayNight,
      climate: { ...this.climate },
      gridB64: Buffer.from(this.grid).toString('base64'),
      energyB64: Buffer.from(this.energy).toString('base64'),
    };
  }

  loadSnapshot(snap: EcoSimSnapshot): boolean {
    if (!snap || snap.version !== 1 || snap.width !== this.width || snap.height !== this.height) {
      return false;
    }
    const g = Buffer.from(snap.gridB64, 'base64');
    const e = Buffer.from(snap.energyB64, 'base64');
    if (g.length !== this.grid.length || e.length !== this.energy.length) {
      return false;
    }
    this.mode = snap.mode;
    this.tickCount = snap.tick;
    this.dayPhase = snap.dayPhase;
    this.autoDayNight = snap.autoDayNight;
    this.climate = { ...snap.climate };
    this.grid.set(g);
    this.energy.set(e);
    return true;
  }

  step(): EcoSimStats {
    this.tickCount += 1;
    if (this.mode === 'terrarium' && this.autoDayNight) {
      this.dayPhase = (this.dayPhase + 1 / DAY_CYCLE_TICKS) % 1;
    }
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
    let nutrientCells = 0;
    let herbivoreCells = 0;
    let predatorCells = 0;
    let decomposerCells = 0;
    let aliveCells = 0;

    for (let i = 0; i < this.grid.length; i++) {
      const c = this.grid[i];
      if (c === CELL.WATER) waterCells += 1;
      else if (c === CELL.PLANT || c === CELL.FLOWER) floraCells += 1;
      else if (c === CELL.NUTRIENT_SOIL) nutrientCells += 1;
      else if (c === CELL.HERBIVORE) herbivoreCells += 1;
      else if (c === CELL.PREDATOR) predatorCells += 1;
      else if (c === CELL.DECOMPOSER) decomposerCells += 1;
      else if (c === CELL.LIFE_ALIVE) aliveCells += 1;
    }

    return {
      tick: this.tickCount,
      mode: this.mode,
      waterCells,
      floraCells,
      nutrientCells,
      herbivoreCells,
      predatorCells,
      decomposerCells,
      creatureCells: herbivoreCells + predatorCells,
      aliveCells,
      dayPhase: this.dayPhase,
      isDaytime: this.isDaytime,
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

  private moveOrganism(fromX: number, fromY: number, toX: number, toY: number, updated: Uint8Array): void {
    const fromIdx = this.idx(fromX, fromY);
    const toIdx = this.idx(toX, toY);
    this.grid[toIdx] = this.grid[fromIdx]!;
    this.energy[toIdx] = this.energy[fromIdx]!;
    this.grid[fromIdx] = CELL.EMPTY;
    this.energy[fromIdx] = 0;
    updated[toIdx] = 1;
  }

  private stepTerrarium(): void {
    const { isRaining, precipitationMm, temperatureC } = this.climate;
    const isDay = this.isDaytime;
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

    // Day/Night affects evaporation, photosynthesis, and creature activity
    const sunlightFactor = isDay ? 1.0 : 0.18;
    const baseEvap = temperatureC > 30 ? 0.035 : temperatureC > 24 ? 0.008 : 0.002;
    const evapRate = baseEvap * (isDay ? 1.0 : 0.35);
    const baseGrowth =
      temperatureC < 8 ? 0.004 : temperatureC > 35 ? 0.006 : isRaining ? 0.068 : 0.028;
    const growthBoost = baseGrowth * sunlightFactor;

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
              this.grid[this.idx(x, y + 1)] = CELL.WET_SOIL;
              if (this.rand() < 0.35) this.grid[i] = CELL.EMPTY;
              continue;
            }
            if (below === CELL.NUTRIENT_SOIL) {
              this.energy[this.idx(x, y + 1)] = Math.min(200, (this.energy[this.idx(x, y + 1)] ?? 60) + 12);
              if (this.rand() < 0.45) this.grid[i] = CELL.EMPTY;
              continue;
            }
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
        } else if (c === CELL.WET_SOIL) {
          const dx = this.rand() < 0.5 ? -1 : 1;
          if (this.inBounds(x + dx, y) && this.getCell(x + dx, y) === CELL.SOIL && this.rand() < 0.08) {
            this.grid[this.idx(x + dx, y)] = CELL.WET_SOIL;
          }
          if (y > 0 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < growthBoost * 0.22) {
            this.grid[this.idx(x, y - 1)] = CELL.PLANT;
            updated[this.idx(x, y - 1)] = 1;
          }
          if (!isRaining && temperatureC > 29 && isDay && this.rand() < 0.015) {
            this.grid[i] = CELL.SOIL;
          }
        } else if (c === CELL.NUTRIENT_SOIL) {
          // Nutrient-rich soil strongly boosts flora sprouting & blooming
          const nut = this.energy[i] || 60;
          if (y > 0 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < growthBoost * 0.72) {
            this.grid[this.idx(x, y - 1)] = CELL.PLANT;
            updated[this.idx(x, y - 1)] = 1;
            const remaining = Math.max(0, nut - 18);
            this.energy[i] = remaining;
            if (remaining <= 8) {
              this.grid[i] = CELL.WET_SOIL;
            }
          }
          // Spread slight fertility horizontally to wet soil
          const dx = this.rand() < 0.5 ? -1 : 1;
          if (
            nut > 50 &&
            this.inBounds(x + dx, y) &&
            this.getCell(x + dx, y) === CELL.WET_SOIL &&
            this.rand() < 0.025
          ) {
            this.setCell(x + dx, y, CELL.NUTRIENT_SOIL, 55);
          }
        } else if (c === CELL.PLANT) {
          const belowCell = y + 1 < this.height ? this.getCell(x, y + 1) : CELL.STONE;
          const fertileBoost = belowCell === CELL.NUTRIENT_SOIL ? 1.85 : 1.0;
          if (y > 2 && this.getCell(x, y - 1) === CELL.EMPTY && this.rand() < growthBoost * fertileBoost) {
            const stemHeight =
              (this.getCell(x, y + 1) === CELL.PLANT ? 1 : 0) +
              (this.getCell(x, y + 2) === CELL.PLANT ? 1 : 0) +
              (this.getCell(x, y + 3) === CELL.PLANT ? 1 : 0);
            if (stemHeight < 3) {
              this.grid[this.idx(x, y - 1)] = CELL.PLANT;
              updated[this.idx(x, y - 1)] = 1;
            } else if (isDay && temperatureC >= 12 && temperatureC <= 32 && this.rand() < 0.42) {
              this.grid[this.idx(x, y - 1)] = CELL.FLOWER;
              updated[this.idx(x, y - 1)] = 1;
            }
          }
        } else if (c === CELL.DECOMPOSER) {
          // Organic matter falls onto soil and decomposes into NUTRIENT_SOIL
          const timer = (this.energy[i] ?? 24) - 1;
          this.energy[i] = Math.max(0, timer);

          if (y + 1 < this.height) {
            const below = this.getCell(x, y + 1);
            if (below === CELL.EMPTY || below === CELL.WATER) {
              this.grid[this.idx(x, y + 1)] = CELL.DECOMPOSER;
              this.energy[this.idx(x, y + 1)] = this.energy[i]!;
              this.grid[i] = below === CELL.WATER ? CELL.WATER : CELL.EMPTY;
              this.energy[i] = 0;
              updated[this.idx(x, y + 1)] = 1;
              continue;
            }
            if (timer <= 0) {
              if (below === CELL.SOIL || below === CELL.WET_SOIL || below === CELL.NUTRIENT_SOIL) {
                this.setCell(x, y + 1, CELL.NUTRIENT_SOIL, 130);
                // Also enrich neighbors slightly
                for (const dx of [-1, 1]) {
                  if (this.inBounds(x + dx, y + 1)) {
                    const nb = this.getCell(x + dx, y + 1);
                    if (nb === CELL.SOIL || nb === CELL.WET_SOIL) {
                      this.setCell(x + dx, y + 1, CELL.NUTRIENT_SOIL, 95);
                    }
                  }
                }
              }
              this.grid[i] = CELL.EMPTY;
              this.energy[i] = 0;
              continue;
            }
          } else if (timer <= 0) {
            this.grid[i] = CELL.NUTRIENT_SOIL;
            this.energy[i] = 100;
          }
        } else if (c === CELL.HERBIVORE) {
          // Herbivores: more active during day, eat adjacent PLANT/FLOWER, reproduce when well-fed, decompose on starvation
          let e = (this.energy[i] || 80) - (isDay ? 1 : 0.45);
          if (e <= 0) {
            this.setCell(x, y, CELL.DECOMPOSER, 22);
            updated[i] = 1;
            continue;
          }
          this.energy[i] = Math.min(250, Math.round(e));

          const activeChance = temperatureC < 8 ? 0.22 : isDay ? 0.82 : 0.36;
          if (this.rand() > activeChance) continue;

          // Look for adjacent flora to eat
          let ate = false;
          const dirs = [
            [0, 1],
            [1, 0],
            [-1, 0],
            [0, -1],
            [1, 1],
            [-1, 1],
          ] as const;
          for (const [dx, dy] of dirs) {
            const nx = x + dx;
            const ny = y + dy;
            if (!this.inBounds(nx, ny)) continue;
            const target = this.getCell(nx, ny);
            if (target === CELL.PLANT || target === CELL.FLOWER) {
              const gain = target === CELL.FLOWER ? 55 : 36;
              this.energy[i] = Math.min(240, this.energy[i]! + gain);
              this.grid[this.idx(nx, ny)] = CELL.EMPTY;
              this.moveOrganism(x, y, nx, ny, updated);
              // Reproduce if well-fed
              if (this.energy[this.idx(nx, ny)]! > 170) {
                this.energy[this.idx(nx, ny)] = 95;
                this.setCell(x, y, CELL.HERBIVORE, 90);
                updated[i] = 1;
              }
              ate = true;
              break;
            }
          }
          if (ate) continue;

          // Otherwise wander (slight bias toward ground/flora)
          const dx = Math.floor(this.rand() * 3) - 1;
          const dy = this.rand() < 0.45 ? 1 : Math.floor(this.rand() * 3) - 1;
          const nx = x + dx;
          const ny = y + dy;
          if (this.inBounds(nx, ny) && this.getCell(nx, ny) === CELL.EMPTY) {
            this.moveOrganism(x, y, nx, ny, updated);
          }
        } else if (c === CELL.PREDATOR) {
          // Predators: hunt herbivores (more active at night/dusk), reproduce when fed, decompose when starving
          const e = (this.energy[i] || 100) - (isDay ? 0.7 : 1.1);
          if (e <= 0) {
            this.setCell(x, y, CELL.DECOMPOSER, 30);
            updated[i] = 1;
            continue;
          }
          this.energy[i] = Math.min(250, Math.round(e));

          const huntChance = temperatureC < 6 ? 0.3 : isDay ? 0.58 : 0.92;
          if (this.rand() > huntChance) continue;

          // Check immediate neighbors for Herbivore prey
          let hunted = false;
          for (let dy = -1; dy <= 1 && !hunted; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (this.inBounds(nx, ny) && this.getCell(nx, ny) === CELL.HERBIVORE) {
                this.energy[i] = Math.min(245, this.energy[i]! + 85);
                this.grid[this.idx(nx, ny)] = CELL.EMPTY;
                this.energy[this.idx(nx, ny)] = 0;
                this.moveOrganism(x, y, nx, ny, updated);
                if (this.energy[this.idx(nx, ny)]! > 195) {
                  this.energy[this.idx(nx, ny)] = 110;
                  this.setCell(x, y, CELL.PREDATOR, 105);
                  updated[i] = 1;
                }
                hunted = true;
                break;
              }
            }
          }
          if (hunted) continue;

          // Stalk nearest herbivore within radius 5
          let stepDx = Math.floor(this.rand() * 3) - 1;
          let stepDy = Math.floor(this.rand() * 3) - 1;
          let bestDist = 99;
          for (let sy = -5; sy <= 5; sy++) {
            for (let sx = -5; sx <= 5; sx++) {
              const tx = x + sx;
              const ty = y + sy;
              if (this.inBounds(tx, ty) && this.getCell(tx, ty) === CELL.HERBIVORE) {
                const d = Math.abs(sx) + Math.abs(sy);
                if (d < bestDist) {
                  bestDist = d;
                  stepDx = Math.sign(sx);
                  stepDy = Math.sign(sy);
                }
              }
            }
          }

          const nx = x + stepDx;
          const ny = y + stepDy;
          if (this.inBounds(nx, ny) && this.getCell(nx, ny) === CELL.EMPTY) {
            this.moveOrganism(x, y, nx, ny, updated);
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
