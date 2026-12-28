/**
 * Pure REA Engine #6: Top-Down Procedural Dungeon Crawler Co-op (2 Heroes or 1P + Bot).
 * Explore procedural rooms, defeat monsters with plasma bolts (A) / dash (B), grab the Key,
 * and enter the unlocked Exit Portal to descend deeper!
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { PadButtonId } from '../../domain/pad-types.js';

const ROOM_W = 17;
const ROOM_H = 13;

interface HeroEntity {
  slot: 0 | 1;
  color: string;
  isBot: boolean;
  x: number;
  y: number;
  fx: number;
  fy: number;
  hp: number;
  maxHp: number;
  invulnMs: number;
  shootCdMs: number;
  dashCdMs: number;
  kills: number;
}

interface MonsterEntity {
  id: number;
  x: number;
  y: number;
  hp: number;
  speed: number;
}

interface BoltEntity {
  id: number;
  ownerSlot: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ttlMs: number;
}

export class DungeonCoopEngine implements ArcadeGameEngine {
  readonly id = 'dungeon_coop' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private floor = 1;
  private teamScore = 0;
  private hasKey = false;
  private headline = 'Dungeon Co-op — Pegue a Chave e alcance o Portal!';
  private walls: boolean[] = [];
  private heroes: HeroEntity[] = [];
  private monsters: MonsterEntity[] = [];
  private bolts: BoltEntity[] = [];
  private keyPos = { x: 14.5, y: 2.5 };
  private portalPos = { x: 14.5, y: 10.5 };
  private heartPos: { x: number; y: number } | null = null;
  private inputs: [Set<PadButtonId>, Set<PadButtonId>] = [new Set(), new Set()];
  private rngState = 777;
  private nextId = 1;

  constructor() {
    this.reset({ botEnabled: true });
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }

  private generateRoom(): void {
    this.walls = new Array(ROOM_W * ROOM_H).fill(false);
    for (let y = 0; y < ROOM_H; y++) {
      for (let x = 0; x < ROOM_W; x++) {
        if (x === 0 || y === 0 || x === ROOM_W - 1 || y === ROOM_H - 1) {
          this.walls[y * ROOM_W + x] = true;
        }
      }
    }

    // Procedural interior pillars keeping spawn (left) and key/portal (right) clear
    for (let y = 2; y < ROOM_H - 2; y++) {
      for (let x = 4; x < ROOM_W - 4; x++) {
        if (x % 2 === 0 && y % 2 === 0 && this.rand() < 0.55) {
          this.walls[y * ROOM_W + x] = true;
        }
      }
    }

    this.hasKey = false;
    this.keyPos = { x: ROOM_W - 2.5, y: 2.5 };
    this.portalPos = { x: ROOM_W - 2.5, y: ROOM_H - 2.5 };
    this.heartPos = { x: Math.floor(ROOM_W / 2) + 0.5, y: Math.floor(ROOM_H / 2) + 0.5 };
    this.bolts = [];

    this.monsters = [];
    const count = Math.min(8, 3 + this.floor);
    for (let i = 0; i < count; i++) {
      let mx = 8 + Math.floor(this.rand() * (ROOM_W - 10));
      let my = 2 + Math.floor(this.rand() * (ROOM_H - 4));
      if (this.walls[my * ROOM_W + mx]) {
        mx = 9;
        my = 6;
      }
      this.monsters.push({
        id: this.nextId++,
        x: mx + 0.5,
        y: my + 0.5,
        hp: 2 + Math.floor(this.floor / 2),
        speed: 1.7 + Math.min(1.6, this.floor * 0.16),
      });
    }

    if (this.heroes.length === 2) {
      this.heroes[0]!.x = 2.5;
      this.heroes[0]!.y = 4.5;
      this.heroes[1]!.x = 2.5;
      this.heroes[1]!.y = 8.5;
    }
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.rngState = (options.seed ?? 777) >>> 0;
    this.status = 'ready';
    this.floor = 1;
    this.teamScore = 0;
    this.inputs = [new Set(), new Set()];
    this.heroes = [
      {
        slot: 0,
        color: '#54D930',
        isBot: false,
        x: 2.5,
        y: 4.5,
        fx: 1,
        fy: 0,
        hp: 5,
        maxHp: 5,
        invulnMs: 0,
        shootCdMs: 0,
        dashCdMs: 0,
        kills: 0,
      },
      {
        slot: 1,
        color: '#05AFF2',
        isBot: this.botEnabled,
        x: 2.5,
        y: 8.5,
        fx: 1,
        fy: 0,
        hp: 5,
        maxHp: 5,
        invulnMs: 0,
        shootCdMs: 0,
        dashCdMs: 0,
        kills: 0,
      },
    ];
    this.generateRoom();
    this.headline = 'Dungeon Co-op — Aperte INICIAR para explorar o Andar 1!';
  }

  start(): void {
    if (this.status === 'game_over' || this.status === 'victory') {
      this.reset({ botEnabled: this.botEnabled });
    }
    this.status = 'playing';
    this.headline = `Andar ${this.floor} — Encontre a Chave dourada e abra o Portal!`;
  }

  setInput(input: ArcadePlayerInput): void {
    if (input.button === 'START' && input.pressed && this.status !== 'playing') {
      this.start();
      return;
    }
    if (input.slot !== 0 && input.slot !== 1) return;
    if (input.slot === 1 && input.pressed && this.heroes[1]) {
      this.heroes[1].isBot = false;
    }
    const set = this.inputs[input.slot]!;
    if (input.pressed) set.add(input.button);
    else set.delete(input.button);
  }

  private isWallAt(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= ROOM_W || ty >= ROOM_H) return true;
    return this.walls[ty * ROOM_W + tx] === true;
  }

  private fireBolt(h: HeroEntity): void {
    if (h.shootCdMs > 0 || h.hp <= 0) return;
    h.shootCdMs = 240;
    const len = Math.hypot(h.fx, h.fy) || 1;
    this.bolts.push({
      id: this.nextId++,
      ownerSlot: h.slot,
      x: h.x + (h.fx / len) * 0.45,
      y: h.y + (h.fy / len) * 0.45,
      vx: (h.fx / len) * 11.5,
      vy: (h.fy / len) * 11.5,
      ttlMs: 1400,
    });
  }

  private runBotHero(bot: HeroEntity): void {
    const keys = this.inputs[1];
    keys.clear();
    const nearestMonster = this.monsters[0];
    const goal = !this.hasKey ? this.keyPos : this.portalPos;
    const target = nearestMonster && Math.hypot(nearestMonster.x - bot.x, nearestMonster.y - bot.y) < 5.5
      ? nearestMonster
      : goal;

    const dx = target.x - bot.x;
    const dy = target.y - bot.y;
    if (dx < -0.35) keys.add('left');
    else if (dx > 0.35) keys.add('right');
    if (dy < -0.35) keys.add('up');
    else if (dy > 0.35) keys.add('down');

    if (nearestMonster) {
      bot.fx = nearestMonster.x - bot.x;
      bot.fy = nearestMonster.y - bot.y;
      if (Math.hypot(bot.fx, bot.fy) < 6.5) keys.add('A');
    }
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;
    const dt = dtMs / 1000;

    for (const h of this.heroes) {
      if (h.hp <= 0) continue;
      if (h.isBot) this.runBotHero(h);

      h.invulnMs = Math.max(0, h.invulnMs - dtMs);
      h.shootCdMs = Math.max(0, h.shootCdMs - dtMs);
      h.dashCdMs = Math.max(0, h.dashCdMs - dtMs);
      const keys = this.inputs[h.slot]!;

      let mx = 0;
      let my = 0;
      if (keys.has('left')) mx -= 1;
      if (keys.has('right')) mx += 1;
      if (keys.has('up')) my -= 1;
      if (keys.has('down')) my += 1;

      if (mx !== 0 || my !== 0) {
        const l = Math.hypot(mx, my);
        mx /= l;
        my /= l;
        if (!h.isBot) {
          h.fx = mx;
          h.fy = my;
        }
        let speed = 4.6;
        if (keys.has('B') && h.dashCdMs <= 0) {
          speed = 11.5;
          h.dashCdMs = 650;
        }
        const nx = h.x + mx * speed * dt;
        const ny = h.y + my * speed * dt;
        if (!this.isWallAt(nx, h.y)) h.x = nx;
        if (!this.isWallAt(h.x, ny)) h.y = ny;
      }

      if (keys.has('A')) {
        this.fireBolt(h);
      }

      // Collect Key
      if (!this.hasKey && Math.hypot(h.x - this.keyPos.x, h.y - this.keyPos.y) < 0.75) {
        this.hasKey = true;
        this.teamScore += 150;
        this.headline = `🔑 Chave obtida! Vá para o Portal de saída do Andar ${this.floor}!`;
      }

      // Collect Heart
      if (this.heartPos && Math.hypot(h.x - this.heartPos.x, h.y - this.heartPos.y) < 0.75) {
        h.hp = Math.min(h.maxHp, h.hp + 2);
        this.heartPos = null;
      }

      // Enter unlocked Portal -> Next Floor!
      if (this.hasKey && Math.hypot(h.x - this.portalPos.x, h.y - this.portalPos.y) < 0.8) {
        this.floor += 1;
        this.teamScore += 400;
        this.headline = `⚔️ Descendo para o Andar ${this.floor}! (+400 pts)`;
        this.generateRoom();
        return;
      }
    }

    // Advance bolts
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]!;
      b.ttlMs -= dtMs;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.ttlMs <= 0 || this.isWallAt(b.x, b.y)) {
        this.bolts.splice(i, 1);
        continue;
      }
      const hitIdx = this.monsters.findIndex((m) => Math.hypot(m.x - b.x, m.y - b.y) < 0.65);
      if (hitIdx !== -1) {
        const m = this.monsters[hitIdx]!;
        m.hp -= 1;
        this.bolts.splice(i, 1);
        if (m.hp <= 0) {
          this.monsters.splice(hitIdx, 1);
          const owner = this.heroes[b.ownerSlot];
          if (owner) owner.kills += 1;
          this.teamScore += 100;
        }
      }
    }

    // Advance monsters chasing nearest alive hero
    for (const m of this.monsters) {
      const aliveHeroes = this.heroes.filter((h) => h.hp > 0);
      if (aliveHeroes.length === 0) break;
      let target = aliveHeroes[0]!;
      let minDist = Math.hypot(target.x - m.x, target.y - m.y);
      for (const h of aliveHeroes) {
        const d = Math.hypot(h.x - m.x, h.y - m.y);
        if (d < minDist) {
          minDist = d;
          target = h;
        }
      }
      if (minDist > 0.1) {
        const nx = m.x + ((target.x - m.x) / minDist) * m.speed * dt;
        const ny = m.y + ((target.y - m.y) / minDist) * m.speed * dt;
        if (!this.isWallAt(nx, m.y)) m.x = nx;
        if (!this.isWallAt(m.x, ny)) m.y = ny;
      }
      if (minDist < 0.7 && target.invulnMs <= 0) {
        target.hp -= 1;
        target.invulnMs = 1100;
      }
    }

    if (this.heroes.every((h) => h.hp <= 0)) {
      this.status = 'game_over';
      this.headline = `Game Over no Andar ${this.floor} · Pontuação Co-op: ${this.teamScore}`;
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
      width: ROOM_W,
      height: ROOM_H,
      floor: this.floor,
      teamScore: this.teamScore,
      hasKey: this.hasKey,
      keyPos: this.keyPos,
      portalPos: this.portalPos,
      heartPos: this.heartPos,
      walls: this.walls,
      heroes: this.heroes.map((h) => ({
        slot: h.slot,
        color: h.color,
        isBot: h.isBot,
        x: Math.round(h.x * 100) / 100,
        y: Math.round(h.y * 100) / 100,
        hp: h.hp,
        maxHp: h.maxHp,
        kills: h.kills,
      })),
      monsters: this.monsters.map((m) => ({
        id: m.id,
        x: Math.round(m.x * 100) / 100,
        y: Math.round(m.y * 100) / 100,
        hp: m.hp,
      })),
      bolts: this.bolts.map((b) => ({
        x: Math.round(b.x * 100) / 100,
        y: Math.round(b.y * 100) / 100,
        ownerSlot: b.ownerSlot,
      })),
    };
  }
}
