/**
 * Pure REA Engine #2: Pong & Air Hockey (PvP Local or vs Bot CPU).
 * Supports toggling between 'pong' (classic paddles) and 'air_hockey' (2D half-court mallets + goals).
 *
 * Bugfixes applied:
 *  - Player 2 human takeover when slot 1 presses any directional/action button.
 *  - Sub-stepped puck integration (2 sub-steps/tick) eliminates high-speed paddle/mallet tunneling.
 *  - Enforces minimum horizontal speed so the puck never stalls bouncing vertically forever.
 *  - Prevents Air Hockey puck from wedging behind mallets in corners.
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { PadButtonId } from '../../domain/pad-types.js';

const COURT_W = 800;
const COURT_H = 480;
const WIN_SCORE = 7;

export class PongHockeyEngine implements ArcadeGameEngine {
  readonly id = 'pong_hockey' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private variant: 'pong' | 'air_hockey' = 'pong';
  private headline = 'Primeiro a 7 pontos vence!';

  private p1 = { x: 42, y: COURT_H / 2, score: 0, color: '#54D930' };
  private p2 = { x: COURT_W - 42, y: COURT_H / 2, score: 0, color: '#05AFF2', isBot: true };
  private puck = { x: COURT_W / 2, y: COURT_H / 2, vx: 340, vy: 165, r: 12 };
  private inputs: [Set<PadButtonId>, Set<PadButtonId>] = [new Set(), new Set()];
  private serveDir: -1 | 1 = 1;

  constructor() {
    this.reset({ botEnabled: true, variant: 'pong' });
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.variant = options.variant === 'air_hockey' ? 'air_hockey' : 'pong';
    this.status = 'ready';
    this.inputs = [new Set(), new Set()];
    this.p1 = { x: this.variant === 'air_hockey' ? 110 : 38, y: COURT_H / 2, score: 0, color: '#54D930' };
    this.p2 = {
      x: this.variant === 'air_hockey' ? COURT_W - 110 : COURT_W - 38,
      y: COURT_H / 2,
      score: 0,
      color: '#05AFF2',
      isBot: this.botEnabled,
    };
    this.resetPuck(1);
    this.headline = `${this.variant === 'air_hockey' ? 'Air Hockey 2D' : 'Pong Clássico'} — Primeiro a ${WIN_SCORE} vence!`;
  }

  private resetPuck(dir: -1 | 1): void {
    this.serveDir = dir;
    this.puck = {
      x: COURT_W / 2,
      y: COURT_H / 2,
      vx: dir * 350,
      vy: (this.p1.score + this.p2.score) % 2 === 0 ? 155 : -155,
      r: this.variant === 'air_hockey' ? 15 : 11,
    };
  }

  start(): void {
    if (this.status === 'victory' || this.status === 'game_over') {
      this.reset({ botEnabled: this.botEnabled, variant: this.variant });
    }
    this.status = 'playing';
    this.headline = `${this.variant === 'air_hockey' ? 'Air Hockey' : 'Pong'} em andamento!`;
  }

  setInput(input: ArcadePlayerInput): void {
    if (input.button === 'START' && input.pressed && this.status !== 'playing') {
      this.start();
      return;
    }
    if (input.button === 'B' && input.pressed && this.status === 'ready') {
      this.reset({
        botEnabled: this.botEnabled,
        variant: this.variant === 'pong' ? 'air_hockey' : 'pong',
      });
      return;
    }
    if (input.slot !== 0 && input.slot !== 1) return;
    if (input.slot === 1 && input.pressed) {
      this.p2.isBot = false;
    }
    const set = this.inputs[input.slot]!;
    if (input.pressed) set.add(input.button);
    else set.delete(input.button);
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;
    const dt = dtMs / 1000;

    // Move P1
    const k1 = this.inputs[0];
    const sp1 = k1.has('A') ? 540 : 410;
    if (k1.has('up')) this.p1.y -= sp1 * dt;
    if (k1.has('down')) this.p1.y += sp1 * dt;
    if (this.variant === 'air_hockey') {
      if (k1.has('left')) this.p1.x -= sp1 * dt;
      if (k1.has('right')) this.p1.x += sp1 * dt;
      this.p1.x = Math.max(46, Math.min(COURT_W / 2 - 36, this.p1.x));
    }
    this.p1.y = Math.max(54, Math.min(COURT_H - 54, this.p1.y));

    // Move P2 (Human or Bot CPU)
    const k2 = this.inputs[1];
    if (this.p2.isBot) {
      const targetY = this.puck.vx > 0 ? this.puck.y : COURT_H / 2;
      const diffY = targetY - this.p2.y;
      const botSpeed = 345;
      if (Math.abs(diffY) > 10) {
        this.p2.y += Math.sign(diffY) * Math.min(Math.abs(diffY), botSpeed * dt);
      }
      if (this.variant === 'air_hockey') {
        const targetX = this.puck.x > COURT_W / 2 ? Math.max(COURT_W / 2 + 46, this.puck.x) : COURT_W - 110;
        const diffX = targetX - this.p2.x;
        this.p2.x += Math.sign(diffX) * Math.min(Math.abs(diffX), 260 * dt);
        this.p2.x = Math.max(COURT_W / 2 + 36, Math.min(COURT_W - 46, this.p2.x));
      }
    } else {
      const sp2 = k2.has('A') ? 540 : 410;
      if (k2.has('up')) this.p2.y -= sp2 * dt;
      if (k2.has('down')) this.p2.y += sp2 * dt;
      if (this.variant === 'air_hockey') {
        if (k2.has('left')) this.p2.x -= sp2 * dt;
        if (k2.has('right')) this.p2.x += sp2 * dt;
        this.p2.x = Math.max(COURT_W / 2 + 36, Math.min(COURT_W - 46, this.p2.x));
      }
    }
    this.p2.y = Math.max(54, Math.min(COURT_H - 54, this.p2.y));

    // Sub-step puck movement (2x) to prevent high-speed paddle/mallet tunneling
    const subDt = dt / 2;
    for (let s = 0; s < 2; s++) {
      this.puck.x += this.puck.vx * subDt;
      this.puck.y += this.puck.vy * subDt;

      // Top/Bottom bounce
      if (this.puck.y - this.puck.r <= 8) {
        this.puck.y = 8 + this.puck.r;
        this.puck.vy = Math.abs(this.puck.vy);
      } else if (this.puck.y + this.puck.r >= COURT_H - 8) {
        this.puck.y = COURT_H - 8 - this.puck.r;
        this.puck.vy = -Math.abs(this.puck.vy);
      }

      if (this.variant === 'pong') {
        const paddleH = 48;
        if (
          this.puck.vx < 0 &&
          this.puck.x - this.puck.r <= this.p1.x + 12 &&
          this.puck.x + this.puck.r >= this.p1.x - 10 &&
          Math.abs(this.puck.y - this.p1.y) <= paddleH + this.puck.r
        ) {
          const rel = Math.max(-1, Math.min(1, (this.puck.y - this.p1.y) / paddleH));
          const speed = Math.min(680, Math.hypot(this.puck.vx, this.puck.vy) * 1.06);
          this.puck.vx = Math.abs(speed * Math.cos(rel * 0.9));
          this.puck.vy = speed * Math.sin(rel * 0.9);
          this.puck.x = this.p1.x + 12 + this.puck.r;
        }
        if (
          this.puck.vx > 0 &&
          this.puck.x + this.puck.r >= this.p2.x - 12 &&
          this.puck.x - this.puck.r <= this.p2.x + 10 &&
          Math.abs(this.puck.y - this.p2.y) <= paddleH + this.puck.r
        ) {
          const rel = Math.max(-1, Math.min(1, (this.puck.y - this.p2.y) / paddleH));
          const speed = Math.min(680, Math.hypot(this.puck.vx, this.puck.vy) * 1.06);
          this.puck.vx = -Math.abs(speed * Math.cos(rel * 0.9));
          this.puck.vy = speed * Math.sin(rel * 0.9);
          this.puck.x = this.p2.x - 12 - this.puck.r;
        }
      } else {
        // Air Hockey circular mallet collisions + corner bumpers outside goal mouth
        for (const mallet of [this.p1, this.p2]) {
          const dx = this.puck.x - mallet.x;
          const dy = this.puck.y - mallet.y;
          const dist = Math.hypot(dx, dy);
          const minDist = 26 + this.puck.r;
          if (dist > 0.01 && dist < minDist) {
            const nx = dx / dist;
            const ny = dy / dist;
            const speed = Math.max(380, Math.min(700, Math.hypot(this.puck.vx, this.puck.vy) * 1.08));
            this.puck.vx = nx * speed;
            this.puck.vy = ny * speed;
            this.puck.x = Math.max(12 + this.puck.r, Math.min(COURT_W - 12 - this.puck.r, mallet.x + nx * (minDist + 2)));
            this.puck.y = Math.max(10 + this.puck.r, Math.min(COURT_H - 10 - this.puck.r, mallet.y + ny * (minDist + 2)));
          }
        }

        const inGoalMouth = this.puck.y > 140 && this.puck.y < COURT_H - 140;
        if (!inGoalMouth) {
          if (this.puck.x - this.puck.r <= 10) {
            this.puck.x = 10 + this.puck.r;
            this.puck.vx = Math.abs(this.puck.vx);
          } else if (this.puck.x + this.puck.r >= COURT_W - 10) {
            this.puck.x = COURT_W - 10 - this.puck.r;
            this.puck.vx = -Math.abs(this.puck.vx);
          }
        }
      }

      // Prevent vertical stall (enforce minimum horizontal velocity)
      if (Math.abs(this.puck.vx) < 130) {
        this.puck.vx = (this.puck.vx >= 0 ? 1 : -1) * 145;
      }

      // Score detection
      if (this.puck.x < -this.puck.r) {
        this.p2.score += 1;
        if (this.p2.score >= WIN_SCORE) {
          this.status = 'victory';
          this.headline = `🏆 ${this.p2.isBot ? 'BOT P2' : 'Jogador 2'} venceu (${this.p1.score} × ${this.p2.score})!`;
        } else {
          this.resetPuck(-1);
        }
        return;
      } else if (this.puck.x > COURT_W + this.puck.r) {
        this.p1.score += 1;
        if (this.p1.score >= WIN_SCORE) {
          this.status = 'victory';
          this.headline = `🏆 Jogador 1 venceu (${this.p1.score} × ${this.p2.score})!`;
        } else {
          this.resetPuck(1);
        }
        return;
      }
    }
  }

  getStatus(): ArcadeRunStatus {
    return this.status;
  }
  getHeadline(): string {
    return this.headline;
  }
  getVariant(): string {
    return this.variant;
  }
  getSnapshot(): Record<string, unknown> {
    return {
      width: COURT_W,
      height: COURT_H,
      variant: this.variant,
      winScore: WIN_SCORE,
      p1: { ...this.p1 },
      p2: { ...this.p2 },
      puck: { ...this.puck },
    };
  }
}
