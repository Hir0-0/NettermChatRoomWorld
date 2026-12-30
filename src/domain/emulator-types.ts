/**
 * Pure REA Domain types and system catalog for WebAssembly Emulators
 * (GBA, SNES, PlayStation 1 / PS1) and Server-Side Save States.
 */

export type EmulatorSystemId = 'gba' | 'snes' | 'psx';

export const ALL_EMULATOR_SYSTEMS: readonly EmulatorSystemId[] = ['gba', 'snes', 'psx'];

export const MAX_SAVE_STATE_SLOTS = 5;
export const MAX_SAVE_STATE_BYTES = 16 * 1024 * 1024; // 16 MiB per state slot

export interface EmulatorSystemInfo {
  readonly id: EmulatorSystemId;
  readonly name: string;
  readonly shortName: string;
  readonly ejsCore: string;
  readonly extensions: readonly string[];
  readonly padLayout: 'arcade_full';
  readonly accent: string;
  readonly description: string;
}

export const EMULATOR_SYSTEM_CATALOG: readonly EmulatorSystemInfo[] = [
  {
    id: 'gba',
    name: 'Game Boy Advance (GBA)',
    shortName: 'GBA',
    ejsCore: 'gba',
    extensions: ['.gba', '.gb', '.gbc', '.zip'],
    padLayout: 'arcade_full',
    accent: '#05AFF2',
    description: 'Núcleo WebAssembly mGBA — suporta ROMs .gba/.gb/.gbc/.zip com Save States no servidor.',
  },
  {
    id: 'snes',
    name: 'Super Nintendo (SNES)',
    shortName: 'SNES',
    ejsCore: 'snes',
    extensions: ['.sfc', '.smc', '.fig', '.zip'],
    padLayout: 'arcade_full',
    accent: '#54D930',
    description: 'Núcleo WebAssembly Snes9x — clássico 16-bit com D-Pad + A/B/X/Y/L/R completo.',
  },
  {
    id: 'psx',
    name: 'PlayStation 1 (PS1)',
    shortName: 'PS1',
    ejsCore: 'psx',
    extensions: ['.chd', '.pbp', '.iso', '.bin', '.img', '.cue', '.zip'],
    padLayout: 'arcade_full',
    accent: '#F2A03D',
    description: 'Núcleo WebAssembly PCSX-ReARMed — suporta .chd, .pbp, .iso, .bin, .img e .zip (com BIOS opcional).',
  },
];

export interface SaveStateSummary {
  readonly id: string;
  readonly gameKey: string;
  readonly system: EmulatorSystemId;
  readonly gameTitle: string;
  readonly slot: number;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly updatedAt: string;
}

export interface SaveStateRecord {
  readonly summary: SaveStateSummary;
  readonly data: Buffer;
}

export function isValidEmulatorSystem(value: string): value is EmulatorSystemId {
  return ALL_EMULATOR_SYSTEMS.includes(value as EmulatorSystemId);
}

/**
 * Normalizes a ROM/game identifier into a safe filesystem directory key (no traversal).
 */
export function sanitizeGameKey(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 72);
  return cleaned || 'rom_desconhecida';
}
