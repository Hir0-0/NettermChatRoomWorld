/**
 * Pure REA Domain types for the Universal Horizontal Mobile Controller (/pad).
 * Zero I/O dependencies — adapts button layouts dynamically per active game or emulator.
 */

export type PadLayoutProfile = 'bomberman' | 'arcade_full' | 'dpad_2btn' | 'dpad_4btn';

export const ALL_PAD_LAYOUTS: readonly PadLayoutProfile[] = [
  'bomberman',
  'arcade_full',
  'dpad_2btn',
  'dpad_4btn',
];

export type PadButtonId =
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'A'
  | 'B'
  | 'X'
  | 'Y'
  | 'L'
  | 'R'
  | 'START'
  | 'SELECT';

export const ALL_PAD_BUTTONS: readonly PadButtonId[] = [
  'up',
  'down',
  'left',
  'right',
  'A',
  'B',
  'X',
  'Y',
  'L',
  'R',
  'START',
  'SELECT',
];

export interface PadProfileConfig {
  readonly gameId: string;
  readonly title: string;
  readonly layout: PadLayoutProfile;
  readonly buttonLabels: Readonly<Partial<Record<PadButtonId, string>>>;
}

export interface UniversalPadInputEvent {
  readonly seq: number;
  readonly clientId: string;
  readonly playerId?: string;
  readonly slot?: number;
  readonly button: PadButtonId;
  readonly pressed: boolean;
  readonly timestamp: number;
}

export type PadHubEvent =
  | { readonly type: 'pad_profile'; readonly profile: PadProfileConfig }
  | { readonly type: 'pad_input'; readonly input: UniversalPadInputEvent };

export const DEFAULT_BOMBERMAN_PAD_PROFILE: PadProfileConfig = {
  gameId: 'cyberbomb',
  title: 'CyberBomb',
  layout: 'bomberman',
  buttonLabels: {
    A: 'BOMBA',
    START: 'START',
  },
};

export const ARCADE_FULL_PAD_PROFILE: PadProfileConfig = {
  gameId: 'arcade',
  title: 'Arcade / Emulador',
  layout: 'arcade_full',
  buttonLabels: {
    A: 'A',
    B: 'B',
    X: 'X',
    Y: 'Y',
    L: 'L',
    R: 'R',
    START: 'START',
    SELECT: 'SELECT',
  },
};

export function visibleButtonsForLayout(layout: PadLayoutProfile): readonly PadButtonId[] {
  switch (layout) {
    case 'bomberman':
      return ['up', 'down', 'left', 'right', 'A', 'START'];
    case 'dpad_2btn':
      return ['up', 'down', 'left', 'right', 'A', 'B', 'START', 'SELECT'];
    case 'dpad_4btn':
      return ['up', 'down', 'left', 'right', 'A', 'B', 'X', 'Y', 'START', 'SELECT'];
    case 'arcade_full':
      return ['up', 'down', 'left', 'right', 'A', 'B', 'X', 'Y', 'L', 'R', 'START', 'SELECT'];
  }
}
