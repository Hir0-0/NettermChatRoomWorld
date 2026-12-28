/**
 * Pure REA Engine #1: Bubble Bobble Co-op Local (2 Players or 1P + Bot CPU).
 * Trap patrolling enemies in bubbles, pop trapped bubbles for points, and advance stages!
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { PadButtonId } from '../../domain/pad-types.js';

interface Platform {
  readonly x: number;
  readonly y: number;
  readonly w: number;
}

interface BbPlayer {
  id: string;
  slot: 0 | 1;
  color: string;
  isBot: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  onGround: boolean;
  lives: number;
  score: number;
  invulnMs: number;
  shootCdMs: number;
}

interface BbEnemy {
  id: number;
  x: number;
  y: number;
  vx: number;
  trapped: boolean;
  trapMs: number;
}

interface BbBubble {
  id: number;
  ownerSlot: 0 | 1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ttlMs: number;
  trappedEnemyId: number | null;
}

const WORLD_W = 16;
const WORLD_H = 12;
const GRAVITY = 24;
const JUMP_VY = -11.2;
const MOVE_SPEED = 5.4;

const STAGE_PLATFORMS: readonly (readonly Platform[])[] = [
  [
    { x: 0, y: 11, w: 16 },
    { x: 2, y: 8.5, w: 12 },
    { x: 1, y: 6, w: 5.5 },
    { x: 9.5, y: 6, w: 5.5 },
    { x: 4, y: 3.5, w: 8 },
  ],
  [
    { x: 0, y: 11, w: 16 },
    { x: 1, y: 8.5, w: 5 },
    { x: 10, y: 8.5, w: 5 },
    { x: 4.5, y: 6, w: 7 },
    { x: 1.5, y: 3.5, w: 4.5 },
    { x: 10, y: 3.5, w: 4.5 },
  ],
];

export class BubbleBobbleEngine implements ArcadeGameEngine {
  readonly id = 'bubble_bobble' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private stage = 1;
  private teamScore = 0;
  private headline = 'Prenda inimigos em bolhas (B) e estoure-as!';
  private players: BbPlayer[] = [];
  private enemies: BbEnemy[] = [];
  private bubbles: BbBubble[] = [];
  private inputs: [Set<PadButtonId>, Set<PadButtonId>] = [new Set(), new Set()];
  private nextId = 1;

  constructor() {
    this.reset({ botEnabled: true });
  }

  private currentPlatforms(): readonly Platform[] {
    return STAGE_PLATFORMS[(this.stage - 1) % STAGE_PLATFORMS.length]!;
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.status = 'ready';
    this.stage = 1;
    this.teamScore = 0;
    this.bubbles = [];
    this.inputs = [new Set(), new Set()];
    this.headline = 'P1 (Verde) + P2 (Ciano) — Aperte INICIAR!';

    this.players = [
      {
        id: 'p1',
        slot: 0,
        color: '#54D930',
        isBot: false,
        x: 2.5,
        y: 10.2,
        vx: 0,
        vy: 0,
        facing: 1,
        onGround: true,
        lives: 3,
        score: 0,
        invulnMs: 0,
        shootCdMs: 0,
      },
      {
        id: 'p2',
        slot: 1,
        color: '#05AFF2',
        isBot: this.botEnabled,
        x: 13.5,
        y: 10.2,
        vx: 0,
        vy: 0,
        facing: -1,
        onGround: true,
        lives: 3,
        score: 0,
        invulnMs: 0,
        shootCdMs: 0,
      },
    ];
    this.spawnStageEnemies();
  }

  private spawnStageEnemies(): void {
    this.enemies = [];
    this.bubbles = [];
    const count = Math.min(7, 3 + this.stage);
    const spawns = [
      { x: 5, y: 2.8 },
      { x: 11, y: 2.8 },
      { x: 3, y: 5.3 },
      { x: 13, y: 5.3 },
      { x: 8, y: 7.8 },
      { x: 4, y: 7.8 },
      { x: 12, y: 7.8 },
    ];
    for (let i = 0; i < count; i++) {
      const sp = spawns[i % spawns.length]!;
      this.enemies.push({
        id: this.nextId++,
        x: sp.x,
        y: sp.y,
        vx: (i % 2 === 0 ? 1 : -1) * (2.2 + this.stage * 0.25),
        trapped: false,
        trapMs: 0,
      });
    }
  }

  start(): void {
    if (this.status === 'game_over' || this.status === 'victory') {
      this.reset({ botEnabled: this.botEnabled });
    }
    this.status = 'playing';
    this.headline = `Fase ${this.stage} — Prenda e estoure todos os inimigos!`;
  }

  setInput(input: ArcadePlayerInput): void {
    if (input.button === 'START' && input.pressed && this.status !== 'playing') {
      this.start();
      return;
    }
    if (input.slot !== 0 && input.slot !== 1) return;
    const set = this.inputs[input.slot]!;
    if (input.pressed) set.add(input.button);
    else set.delete(input.button);
  }

  private shootBubble(p: BbPlayer): void {
    if (p.shootCdMs > 0 || p.lives <= 0) return;
    p.shootCdMs = 260;
    this.bubbles.push({
      id: this.nextId++,
      ownerSlot: p.slot,
      x: p.x + p.facing * 0.65,
      y: p.y - 0.35,
      vx: p.facing * 9.5,
      vy: 0,
      ttlMs: 4200,
      trappedEnemyId: null,
    });
  }

  private runBot(bot: BbPlayer): void {
    const targetBubble = this.bubbles.find((b) => b.trappedEnemyId !== null);
    const targetEnemy = this.enemies.find((e) => !e.trapped);
    const target = targetBubble ?? targetEnemy;
    const keys = this.inputs[1];
    keys.clear();
    if (!target) return;

    if (target.x < bot.x - 0.5) keys.add('left');
    else if (target.x > bot.x + 0.5) keys.add('right');

    if (target.y < bot.y - 1.1 && bot.onGround) {
      keys.add('A');
    }
    if (!targetBubble && Math.abs(target.y - bot.y) < 1.1 && Math.abs(target.x - bot.x) < 4.5) {
      bot.facing = target.x >= bot.x ? 1 : -1;
      keys.add('B');
    }
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;
    const dt = dtMs / 1000;
    const platforms = this.currentPlatforms();

    for (const p of this.players) {
      if (p.lives <= 0) continue;
      if (p.isBot) this.runBot(p);

      p.invulnMs = Math.max(0, p.invulnMs - dtMs);
      p.shootCdMs = Math.max(0, p.shootCdMs - dtMs);
      const keys = this.inputs[p.slot]!;

      let moveX = 0;
      if (keys.has('left')) {
        moveX = -1;
        p.facing = -1;
      } else if (keys.has('right')) {
        moveX = 1;
        p.facing = 1;
      }
      p.vx = moveX * MOVE_SPEED;

      if ((keys.has('A') || keys.has('up')) && p.onGround) {
        p.vy = JUMP_VY;
        p.onGround = false;
      }
      if (keys.has('B')) {
        this.shootBubble(p);
      }

      const prevY = p.y;
      p.vy = Math.min(14, p.vy + GRAVITY * dt);
      p.x = Math.max(0.6, Math.min(WORLD_W - 0.6, p.x + p.vx * dt));
      p.y += p.vy * dt;
      p.onGround = false;

      if (p.vy >= 0) {
        for (const plat of platforms) {
          if (p.x >= plat.x - 0.25 && p.x <= plat.x + plat.w + 0.25) {
            if (prevY <= plat.y + 0.15 && p.y >= plat.y) {
              p.y = plat.y;
              p.vy = 0;
              p.onGround = true;
              break;
            }
          }
        }
      }
      if (p.y > WORLD_H - 0.2) {
        p.y = WORLD_H - 1;
        p.vy = 0;
        p.onGround = true;
      }
    }

    // Update enemies
    for (const e of this.enemies) {
      if (e.trapped) {
        e.trapMs -= dtMs;
        if (e.trapMs <= 0) {
          e.trapped = false;
          this.bubbles = this.bubbles.filter((b) => b.trappedEnemyId !== e.id);
        }
        continue;
      }
      e.x += e.vx * dt;
      if (e.x < 1.1 || e.x > WORLD_W - 1.1) {
        e.vx = -e.vx;
        e.x = Math.max(1.1, Math.min(WORLD_W - 1.1, e.x));
      }

      // Check player contact with free enemy
      for (const p of this.players) {
        if (p.lives <= 0 || p.invulnMs > 0) continue;
        if (Math.hypot(p.x - e.x, p.y - e.y) < 0.72) {
          p.lives -= 1;
          p.invulnMs = 1800;
          p.x = p.slot === 0 ? 2.5 : 13.5;
          p.y = 10.2;
          p.vy = 0;
        }
      }
    }

    // Update bubbles (capture enemies & pop on player touch)
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i]!;
      b.ttlMs -= dtMs;
      b.x += b.vx * dt;
      b.vx *= 0.92;
      if (Math.abs(b.vx) < 1.2) {
        b.vy = -1.6;
      }
      b.y = Math.max(1.2, b.y + b.vy * dt);
      b.x = Math.max(0.8, Math.min(WORLD_W - 0.8, b.x));

      if (b.trappedEnemyId === null) {
        const hit = this.enemies.find((e) => !e.trapped && Math.hypot(e.x - b.x, e.y - b.y) < 0.85);
        if (hit) {
          hit.trapped = true;
          hit.trapMs = 5200;
          b.trappedEnemyId = hit.id;
          b.ttlMs = 5200;
          b.vx = 0;
        }
      } else {
        const trapped = this.enemies.find((e) => e.id === b.trappedEnemyId);
        if (trapped) {
          trapped.x = b.x;
          trapped.y = b.y;
        }
        // Pop trapped bubble when any player touches it!
        const popper = this.players.find(
          (p) => p.lives > 0 && Math.hypot(p.x - b.x, p.y - b.y) < 0.9,
        );
        if (popper) {
          this.enemies = this.enemies.filter((e) => e.id !== b.trappedEnemyId);
          this.bubbles.splice(i, 1);
          popper.score += 200;
          this.teamScore += 200;
          continue;
        }
      }

      if (b.ttlMs <= 0) {
        if (b.trappedEnemyId !== null) {
          const freed = this.enemies.find((e) => e.id === b.trappedEnemyId);
          if (freed) freed.trapped = false;
        }
        this.bubbles.splice(i, 1);
      }
    }

    // Check game over or stage clear
    if (this.players.every((p) => p.lives <= 0)) {
      this.status = 'game_over';
      this.headline = `Game Over na Fase ${this.stage} · Pontuação Co-op: ${this.teamScore}`;
      return;
    }

    if (this.enemies.length === 0) {
      this.stage += 1;
      this.teamScore += 500;
      this.headline = `Fase ${this.stage}! +500 bônus de fase!`;
      this.spawnStageEnemies();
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
      width: WORLD_W,
      height: WORLD_H,
      stage: this.stage,
      teamScore: this.teamScore,
      platforms: this.currentPlatforms(),
      players: this.players.map((p) => ({
        slot: p.slot,
        color: p.color,
        isBot: p.isBot,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        facing: p.facing,
        lives: p.lives,
        score: p.score,
        invuln: p.invulnMs > 0,
      })),
      enemies: this.enemies.map((e) => ({
        id: e.id,
        x: Math.round(e.x * 100) / 100,
        y: Math.round(e.y * 100) / 100,
        trapped: e.trapped,
      })),
      bubbles: this.bubbles.map((b) => ({
        id: b.id,
        x: Math.round(b.x * 100) / 100,
        y: Math.round(b.y * 100) / 100,
        hasEnemy: b.trappedEnemyId !== null,
      })),
    };
  }
}
