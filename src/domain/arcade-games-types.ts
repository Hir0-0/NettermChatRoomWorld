/**
 * Pure REA Domain types & catalog for the 6 Stage 5 Native Arcade Hub Games:
 *  1. bubble_bobble (Co-op Local 2P / 1P+Bot)
 *  2. pong_hockey   (Pong / Air Hockey PvP or vs Bot)
 *  3. snake_mp      (Snake Multiplayer 2–4P / Bots)
 *  4. tetris_vs     (Tetris / Puyo Versus with garbage lines)
 *  5. pacman_coop   (Pac-Man Co-op maze)
 *  6. dungeon_coop  (Top-Down Procedural Dungeon Crawler Co-op)
 */

import type { PadButtonId, PadLayoutProfile } from './pad-types.js';

export type ArcadeGameId =
  | 'bubble_bobble'
  | 'pong_hockey'
  | 'snake_mp'
  | 'tetris_vs'
  | 'pacman_coop'
  | 'dungeon_coop';

export const ALL_ARCADE_GAME_IDS: readonly ArcadeGameId[] = [
  'bubble_bobble',
  'pong_hockey',
  'snake_mp',
  'tetris_vs',
  'pacman_coop',
  'dungeon_coop',
];

export interface ArcadeGameMeta {
  readonly id: ArcadeGameId;
  readonly title: string;
  readonly shortName: string;
  readonly icon: string;
  readonly accent: string;
  readonly padLayout: PadLayoutProfile;
  readonly buttonLabels: Readonly<Partial<Record<PadButtonId, string>>>;
  readonly maxPlayers: number;
  readonly modeTag: string;
  readonly description: string;
  readonly controlsHint: string;
}

export const ARCADE_GAME_CATALOG: readonly ArcadeGameMeta[] = [
  {
    id: 'bubble_bobble',
    title: 'Bubble Bobble Co-op',
    shortName: 'Bubble Co-op',
    icon: '🫧',
    accent: '#05AFF2',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'PULO', B: 'BOLHA', START: 'START' },
    maxPlayers: 2,
    modeTag: 'CO-OP · 1–2P',
    description: 'Prenda inimigos em bolhas neon, estoure-as para pontuar e avance pelas fases em co-op ou com Bot.',
    controlsHint: 'P1: WASD + Espaço(Pulo) + F(Bolha) · P2: Setas + Enter(Pulo) + Shift(Bolha) · /pad & USB/BT',
  },
  {
    id: 'pong_hockey',
    title: 'Pong / Air Hockey',
    shortName: 'Pong/Hockey',
    icon: '🏒',
    accent: '#54D930',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'TURBO', B: 'MODO', START: 'START' },
    maxPlayers: 2,
    modeTag: 'PVP · VS BOT',
    description: 'Duelo de reflexo rápido: alterne entre Pong clássico e Air Hockey 2D com física elástica até 7 pontos.',
    controlsHint: 'P1: W/S (ou WASD no Hockey) · P2: Setas (ou Bot CPU) · /pad & USB/BT',
  },
  {
    id: 'snake_mp',
    title: 'Snake Multiplayer',
    shortName: 'Snake MP',
    icon: '🐍',
    accent: '#54D930',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'BOOST', B: 'BOOST', START: 'START' },
    maxPlayers: 4,
    modeTag: 'ARENA · 2–4P',
    description: 'Arena competitiva neon para até 4 cobras (humanos + Bots). Coma frutas, cresça e elimine rivais.',
    controlsHint: 'P1: WASD · P2: Setas · P3/P4: /pad ou Gamepad USB/BT',
  },
  {
    id: 'tetris_vs',
    title: 'Tetris Versus',
    shortName: 'Tetris VS',
    icon: '🧱',
    accent: '#F2A03D',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'GIRAR', B: 'CAIR', START: 'START' },
    maxPlayers: 2,
    modeTag: 'VERSUS · LIXO',
    description: 'Duelo de blocos lado a lado (PvP ou vs Bot). Limpe 2+ linhas para enviar linhas de lixo ao oponente!',
    controlsHint: 'P1: A/D mover, S descer, W/Espaço girar, F cair · P2: Setas + Enter(girar) + Shift(cair)',
  },
  {
    id: 'pacman_coop',
    title: 'Pac-Man Co-op',
    shortName: 'Pac Co-op',
    icon: 'ᗧ',
    accent: '#F2A03D',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'DASH', B: 'DASH', START: 'START' },
    maxPlayers: 2,
    modeTag: 'CO-OP · MAZE',
    description: 'Labirinto cooperativo: colete todas as pastilhas com seu parceiro (ou Bot) e vire o jogo com Super-Pastilhas.',
    controlsHint: 'P1: WASD · P2: Setas (ou Bot CPU) · /pad & Gamepad USB/BT',
  },
  {
    id: 'dungeon_coop',
    title: 'Dungeon Crawler Co-op',
    shortName: 'Dungeon',
    icon: '⚔️',
    accent: '#F25430',
    padLayout: 'dpad_2btn',
    buttonLabels: { A: 'ATIRAR', B: 'DASH', START: 'START' },
    maxPlayers: 2,
    modeTag: 'CO-OP · ROGUE',
    description: 'Exploração top-down cooperativa em salas procedurais: derrote monstros, pegue a chave e avance andares.',
    controlsHint: 'P1: WASD + Espaço(Atirar) + F(Dash) · P2: Setas + Enter(Atirar) + Shift(Dash)',
  },
];

export interface ArcadePlayerInput {
  readonly slot: 0 | 1 | 2 | 3;
  readonly button: PadButtonId;
  readonly pressed: boolean;
}

export type ArcadeRunStatus = 'ready' | 'playing' | 'game_over' | 'victory';

export interface ArcadeUnifiedState {
  readonly activeGameId: ArcadeGameId;
  readonly meta: ArcadeGameMeta;
  readonly status: ArcadeRunStatus;
  readonly tick: number;
  readonly botEnabled: boolean;
  readonly variant: string;
  readonly headline: string;
  readonly snapshot: Record<string, unknown>;
}

export interface ArcadeGameEngine {
  readonly id: ArcadeGameId;
  reset(options: { readonly botEnabled: boolean; readonly variant?: string; readonly seed?: number }): void;
  start(): void;
  setInput(input: ArcadePlayerInput): void;
  step(dtMs: number): void;
  getStatus(): ArcadeRunStatus;
  getHeadline(): string;
  getVariant(): string;
  getSnapshot(): Record<string, unknown>;
}

export function isValidArcadeGameId(raw: string): raw is ArcadeGameId {
  return ALL_ARCADE_GAME_IDS.includes(raw as ArcadeGameId);
}

export function getArcadeGameMeta(id: ArcadeGameId): ArcadeGameMeta {
  return ARCADE_GAME_CATALOG.find((g) => g.id === id) ?? ARCADE_GAME_CATALOG[0]!;
}
