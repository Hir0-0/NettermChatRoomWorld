/**
 * Pure REA Engine #4: Tetris Versus (2-Player Side-by-Side Duel or vs Bot CPU).
 * Clearing 2+ lines sends garbage lines (with 1 open gap) to the opponent!
 *
 * Bugfixes applied:
 *  - Accurate O-piece (fixed), 3x3, and 4x4 I-piece rotation matrices with wall-kick offsets [0, -1, 1, -2, 2].
 *  - Smooth engine-level DAS/ARR hold-repeat for left/right/down (works across keyboard, /pad, and USB/BT pads!).
 *  - Player 2 human takeover when slot 1 presses any control.
 *  - Computes ghostY in snapshot for crisp landing preview in renderer.
 */

import type {
  ArcadeGameEngine,
  ArcadePlayerInput,
  ArcadeRunStatus,
} from '../../domain/arcade-games-types.js';
import type { PadButtonId } from '../../domain/pad-types.js';

const COLS = 10;
const ROWS = 20;

interface PieceShape {
  readonly color: string;
  readonly boxSize: 2 | 3 | 4;
  readonly cells: readonly (readonly [number, number])[];
}

const SHAPES: readonly PieceShape[] = [
  { color: '#05AFF2', boxSize: 4, cells: [[0, 1], [1, 1], [2, 1], [3, 1]] }, // I
  { color: '#F2A03D', boxSize: 2, cells: [[1, 0], [2, 0], [1, 1], [2, 1]] }, // O
  { color: '#C875FF', boxSize: 3, cells: [[1, 0], [0, 1], [1, 1], [2, 1]] }, // T
  { color: '#54D930', boxSize: 3, cells: [[1, 0], [2, 0], [0, 1], [1, 1]] }, // S
  { color: '#F25430', boxSize: 3, cells: [[0, 0], [1, 0], [1, 1], [2, 1]] }, // Z
  { color: '#3B82F6', boxSize: 3, cells: [[0, 0], [0, 1], [1, 1], [2, 1]] }, // J
  { color: '#FF8A3D', boxSize: 3, cells: [[2, 0], [0, 1], [1, 1], [2, 1]] }, // L
];

interface ActivePiece {
  color: string;
  boxSize: 2 | 3 | 4;
  x: number;
  y: number;
  cells: Array<[number, number]>;
}

interface TetrisBoard {
  slot: 0 | 1;
  name: string;
  isBot: boolean;
  alive: boolean;
  grid: Array<string | null>; // ROWS * COLS
  piece: ActivePiece;
  score: number;
  lines: number;
  garbageSent: number;
  pendingGarbage: number;
  fallAccumMs: number;
  heldDir: 'left' | 'right' | null;
  dasMs: number;
  softDropHeld: boolean;
  softDropAccumMs: number;
  botTargetX: number;
  botActMs: number;
}

export class TetrisVsEngine implements ArcadeGameEngine {
  readonly id = 'tetris_vs' as const;
  private status: ArcadeRunStatus = 'ready';
  private botEnabled = true;
  private headline = 'Tetris Versus — Limpe 2+ linhas para enviar lixo ao rival!';
  private boards: [TetrisBoard, TetrisBoard] = [null as unknown as TetrisBoard, null as unknown as TetrisBoard];
  private rngState = 9001;

  constructor() {
    this.reset({ botEnabled: true });
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0xffffffff;
  }

  private createPiece(): ActivePiece {
    const template = SHAPES[Math.floor(this.rand() * SHAPES.length)]!;
    return {
      color: template.color,
      boxSize: template.boxSize,
      x: 3,
      y: 0,
      cells: template.cells.map(([cx, cy]) => [cx, cy]),
    };
  }

  private createBoard(slot: 0 | 1, isBot: boolean): TetrisBoard {
    return {
      slot,
      name: slot === 0 ? 'P1' : isBot ? 'BOT P2' : 'P2',
      isBot,
      alive: true,
      grid: new Array(COLS * ROWS).fill(null),
      piece: this.createPiece(),
      score: 0,
      lines: 0,
      garbageSent: 0,
      pendingGarbage: 0,
      fallAccumMs: 0,
      heldDir: null,
      dasMs: 0,
      softDropHeld: false,
      softDropAccumMs: 0,
      botTargetX: 3,
      botActMs: 0,
    };
  }

  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void {
    this.botEnabled = options.botEnabled;
    this.rngState = (options.seed ?? 9001) >>> 0;
    this.status = 'ready';
    this.boards = [this.createBoard(0, false), this.createBoard(1, this.botEnabled)];
    this.headline = 'Tetris Versus — P1 vs ' + (this.botEnabled ? 'BOT' : 'P2') + '!';
  }

  start(): void {
    if (this.status === 'victory' || this.status === 'game_over') {
      this.reset({ botEnabled: this.botEnabled });
    }
    this.status = 'playing';
    this.headline = 'Duelo de blocos em andamento!';
  }

  private collides(board: TetrisBoard, piece: ActivePiece, dx: number, dy: number, cells = piece.cells): boolean {
    for (const [cx, cy] of cells) {
      const nx = piece.x + cx + dx;
      const ny = piece.y + cy + dy;
      if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
      if (ny >= 0 && board.grid[ny * COLS + nx] !== null) return true;
    }
    return false;
  }

  private rotateCells(piece: ActivePiece): Array<[number, number]> {
    if (piece.boxSize === 2) {
      // O-piece stays stationary without wobbling
      return piece.cells.map(([x, y]) => [x, y]);
    }
    const maxIdx = piece.boxSize - 1; // 2 for 3x3, 3 for 4x4 I-piece
    return piece.cells.map(([x, y]) => [maxIdx - y, x] as [number, number]);
  }

  private computeGhostY(board: TetrisBoard): number {
    let gy = board.piece.y;
    while (!this.collides(board, { ...board.piece, y: gy }, 0, 1)) {
      gy += 1;
    }
    return gy;
  }

  private applyPendingGarbage(board: TetrisBoard): void {
    if (board.pendingGarbage <= 0) return;
    const rows = Math.min(8, board.pendingGarbage);
    board.pendingGarbage = 0;

    for (let i = 0; i < rows; i++) {
      board.grid.splice(0, COLS);
      const gap = Math.floor(this.rand() * COLS);
      for (let x = 0; x < COLS; x++) {
        board.grid.push(x === gap ? null : '#6b7d72');
      }
    }
  }

  private lockAndSpawn(board: TetrisBoard): void {
    for (const [cx, cy] of board.piece.cells) {
      const gx = board.piece.x + cx;
      const gy = board.piece.y + cy;
      if (gy >= 0 && gy < ROWS && gx >= 0 && gx < COLS) {
        board.grid[gy * COLS + gx] = board.piece.color;
      }
    }

    let cleared = 0;
    for (let y = ROWS - 1; y >= 0; y--) {
      let full = true;
      for (let x = 0; x < COLS; x++) {
        if (board.grid[y * COLS + x] === null) {
          full = false;
          break;
        }
      }
      if (full) {
        board.grid.splice(y * COLS, COLS);
        board.grid.unshift(...new Array<string | null>(COLS).fill(null));
        cleared += 1;
        y += 1;
      }
    }

    if (cleared > 0) {
      board.lines += cleared;
      board.score += cleared * cleared * 100;
      const garbage = cleared === 4 ? 4 : cleared >= 2 ? cleared - 1 : 0;
      if (garbage > 0) {
        board.garbageSent += garbage;
        const rival = this.boards[board.slot === 0 ? 1 : 0];
        rival.pendingGarbage += garbage;
        this.headline = `💥 ${board.name} enviou +${garbage} linha(s) de lixo para ${rival.name}!`;
      }
    } else {
      this.applyPendingGarbage(board);
    }

    board.piece = this.createPiece();
    board.fallAccumMs = 0;
    if (this.collides(board, board.piece, 0, 0)) {
      board.alive = false;
      const winner = this.boards[board.slot === 0 ? 1 : 0];
      this.status = 'victory';
      this.headline = `🏆 ${winner.name} venceu o Tetris Versus (${winner.score} pts)!`;
    } else if (board.isBot) {
      board.botTargetX = this.pickBestBotColumn(board);
    }
  }

  private pickBestBotColumn(board: TetrisBoard): number {
    let bestX = 3;
    let bestScore = -Infinity;
    for (let tx = -2; tx < COLS; tx++) {
      const test: ActivePiece = { ...board.piece, x: tx, y: 0 };
      if (this.collides(board, test, 0, 0)) continue;
      let dropY = 0;
      while (!this.collides(board, test, 0, dropY + 1)) dropY += 1;
      const score = dropY * 3 - Math.abs(tx - 4) * 0.2;
      if (score > bestScore) {
        bestScore = score;
        bestX = tx;
      }
    }
    return bestX;
  }

  /** Helper for deterministic garbage line tests */
  injectGarbageForTest(targetSlot: 0 | 1, lines: number): void {
    this.boards[targetSlot].pendingGarbage += lines;
    this.applyPendingGarbage(this.boards[targetSlot]);
  }

  setInput(input: ArcadePlayerInput): void {
    if (input.button === 'START' && input.pressed && this.status !== 'playing') {
      this.start();
      return;
    }
    if (input.slot !== 0 && input.slot !== 1) return;
    const board = this.boards[input.slot];

    // Release held directional states even if not playing
    if (!input.pressed) {
      if (input.button === 'left' && board.heldDir === 'left') board.heldDir = null;
      if (input.button === 'right' && board.heldDir === 'right') board.heldDir = null;
      if (input.button === 'down') board.softDropHeld = false;
      return;
    }

    if (input.slot === 1 && board.isBot) {
      board.isBot = false;
      board.name = 'P2';
    }
    if (this.status !== 'playing' || !board.alive) return;

    const btn: PadButtonId = input.button;
    if (btn === 'left') {
      board.heldDir = 'left';
      board.dasMs = 170;
      if (!this.collides(board, board.piece, -1, 0)) board.piece.x -= 1;
    } else if (btn === 'right') {
      board.heldDir = 'right';
      board.dasMs = 170;
      if (!this.collides(board, board.piece, 1, 0)) board.piece.x += 1;
    } else if (btn === 'down') {
      board.softDropHeld = true;
      board.softDropAccumMs = 0;
      if (!this.collides(board, board.piece, 0, 1)) board.piece.y += 1;
      else this.lockAndSpawn(board);
    } else if (btn === 'A' || btn === 'up') {
      const rotated = this.rotateCells(board.piece);
      const kicks = [0, -1, 1, -2, 2];
      for (const kx of kicks) {
        if (!this.collides(board, board.piece, kx, 0, rotated)) {
          board.piece.x += kx;
          board.piece.cells = rotated;
          break;
        }
      }
    } else if (btn === 'B') {
      while (!this.collides(board, board.piece, 0, 1)) {
        board.piece.y += 1;
      }
      this.lockAndSpawn(board);
    }
  }

  step(dtMs: number): void {
    if (this.status !== 'playing') return;

    for (const board of this.boards) {
      if (!board.alive) continue;

      if (!board.isBot) {
        // Engine-level DAS / ARR for smooth left/right holding across keyboard, /pad, and Gamepad
        if (board.heldDir) {
          board.dasMs -= dtMs;
          while (board.dasMs <= 0) {
            board.dasMs += 65;
            const dx = board.heldDir === 'left' ? -1 : 1;
            if (!this.collides(board, board.piece, dx, 0)) {
              board.piece.x += dx;
            } else {
              break;
            }
          }
        }
        if (board.softDropHeld) {
          board.softDropAccumMs += dtMs;
          if (board.softDropAccumMs >= 65) {
            board.softDropAccumMs -= 65;
            if (!this.collides(board, board.piece, 0, 1)) board.piece.y += 1;
            else this.lockAndSpawn(board);
          }
        }
      } else {
        board.botActMs += dtMs;
        if (board.botActMs >= 160) {
          board.botActMs = 0;
          if (board.piece.x < board.botTargetX && !this.collides(board, board.piece, 1, 0)) {
            board.piece.x += 1;
          } else if (board.piece.x > board.botTargetX && !this.collides(board, board.piece, -1, 0)) {
            board.piece.x -= 1;
          } else if (!this.collides(board, board.piece, 0, 1)) {
            board.piece.y += 1;
          } else {
            this.lockAndSpawn(board);
          }
        }
      }

      board.fallAccumMs += dtMs;
      if (board.fallAccumMs >= 480) {
        board.fallAccumMs -= 480;
        if (!this.collides(board, board.piece, 0, 1)) {
          board.piece.y += 1;
        } else {
          this.lockAndSpawn(board);
        }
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
    return 'versus';
  }
  getSnapshot(): Record<string, unknown> {
    return {
      cols: COLS,
      rows: ROWS,
      boards: this.boards.map((b) => ({
        slot: b.slot,
        name: b.name,
        isBot: b.isBot,
        alive: b.alive,
        score: b.score,
        lines: b.lines,
        garbageSent: b.garbageSent,
        pendingGarbage: b.pendingGarbage,
        grid: [...b.grid],
        piece: {
          ...b.piece,
          cells: b.piece.cells.map(([cx, cy]) => [cx, cy]),
          ghostY: this.computeGhostY(b),
        },
      })),
    };
  }
}
