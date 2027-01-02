/**
 * Entidades puras de domínio do DUEL DECK // ROGUELITE (Yu-Gi-Oh! Roguelike).
 * ZERO I/O: apenas tipos de cartas oficiais (YGOProDeck), zonas do campo, fases,
 * corrente (Chain), relíquias roguelike, estado da Run e assets locais.
 */

export type YgoRarity =
  | 'Common'
  | 'Rare'
  | 'Super Rare'
  | 'Ultra Rare'
  | 'Secret Rare';

export type YgoFrameType =
  | 'normal'
  | 'effect'
  | 'ritual'
  | 'fusion'
  | 'synchro'
  | 'xyz'
  | 'link'
  | 'spell'
  | 'trap'
  | 'token'
  | 'skill'
  | 'normal_pendulum'
  | 'effect_pendulum'
  | 'ritual_pendulum'
  | 'fusion_pendulum'
  | 'synchro_pendulum'
  | 'xyz_pendulum';

export type YgoAttribute =
  | 'DARK'
  | 'LIGHT'
  | 'EARTH'
  | 'WATER'
  | 'FIRE'
  | 'WIND'
  | 'DIVINE';

export interface YgoCardImage {
  readonly id: number;
  readonly image_url: string;
  readonly image_url_small: string;
  readonly image_url_cropped?: string;
}

export interface YgoCard {
  readonly id: number;
  readonly name: string;
  readonly type: string;
  readonly frameType: YgoFrameType;
  readonly desc: string;
  readonly atk?: number;
  readonly def?: number;
  readonly level?: number;
  readonly rank?: number;
  readonly linkval?: number;
  readonly linkmarkers?: readonly string[];
  readonly scale?: number;
  readonly race: string;
  readonly attribute?: YgoAttribute;
  readonly archetype?: string;
  readonly card_images: readonly YgoCardImage[];
  readonly rarity: YgoRarity;
  readonly isExtraDeck: boolean;
}

/* ================= ZONAS, FASES E ESTADO DE DUELO (ESTRUTURA PARA ETAPA 2) ================= */

export type YgoPhase = 'DP' | 'SP' | 'MP1' | 'BP' | 'MP2' | 'EP';

export type YgoZoneName =
  | 'HAND'
  | 'DECK'
  | 'EXTRA_DECK'
  | 'MONSTER_ZONE'
  | 'SPELL_TRAP_ZONE'
  | 'FIELD_ZONE'
  | 'GY'
  | 'BANISHED';

export type YgoCardPosition =
  | 'ATK'
  | 'DEF'
  | 'SET_DEF'
  | 'FACEUP_ST'
  | 'SET_ST';

export type YgoPlayerSide = 'player' | 'ai';

export interface YgoFieldCardInstance {
  readonly instanceId: string;
  readonly cardId: number;
  readonly owner: YgoPlayerSide;
  readonly controller: YgoPlayerSide;
  readonly position: YgoCardPosition;
  readonly faceDown: boolean;
  readonly currentAtk: number;
  readonly currentDef: number;
  readonly atkMod: number;
  readonly defMod: number;
  readonly summonedTurn: number;
  readonly hasAttacked: boolean;
  readonly changedPositionTurn: number;
  readonly overlays?: readonly YgoFieldCardInstance[];
  readonly counters?: Readonly<Record<string, number>>;
}

export interface YgoPlayerBoard {
  readonly side: YgoPlayerSide;
  readonly name: string;
  readonly lp: number;
  readonly maxLp: number;
  readonly hand: readonly YgoFieldCardInstance[];
  readonly deck: readonly YgoFieldCardInstance[];
  readonly extraDeck: readonly YgoFieldCardInstance[];
  /** 5 zonas principais de monstros */
  readonly monsterZones: readonly (YgoFieldCardInstance | null)[];
  /** 5 zonas de magias/armadilhas */
  readonly spellTrapZones: readonly (YgoFieldCardInstance | null)[];
  readonly fieldZone: YgoFieldCardInstance | null;
  readonly gy: readonly YgoFieldCardInstance[];
  readonly banished: readonly YgoFieldCardInstance[];
  readonly normalSummonsLeft: number;
}

export interface YgoChainLink {
  readonly linkNumber: number;
  readonly activator: YgoPlayerSide;
  readonly cardId: number;
  readonly instanceId: string;
  readonly sourceZone: YgoZoneName;
  readonly effectSummary: string;
  readonly targets?: readonly string[];
  readonly negated?: boolean;
}

export interface YgoDuelState {
  readonly duelId: string;
  readonly turn: number;
  readonly activePlayer: YgoPlayerSide;
  readonly phase: YgoPhase;
  readonly players: Readonly<Record<YgoPlayerSide, YgoPlayerBoard>>;
  readonly chain: readonly YgoChainLink[];
  readonly winner: YgoPlayerSide | 'draw' | null;
  readonly winReason?: string;
  readonly log: readonly string[];
}

/* ================= CAMADA ROGUELIKE (ESTRUTURA PARA ETAPA 3) ================= */

export type YgoRelicTrigger =
  | 'duel_start'
  | 'draw_phase'
  | 'summon'
  | 'battle_destroy'
  | 'passive_stats'
  | 'active_once_per_duel';

export interface YgoRelic {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly rarity: YgoRarity;
  readonly trigger: YgoRelicTrigger;
}

export type YgoMapNodeType = 'DUEL' | 'ELITE' | 'PACK_SHOP' | 'SHRINE' | 'BOSS';

export interface YgoMapNode {
  readonly id: string;
  readonly act: 1 | 2 | 3;
  readonly row: number;
  readonly col: number;
  readonly type: YgoMapNodeType;
  readonly label: string;
  readonly opponentName?: string;
  readonly opponentArchetype?: string;
  readonly completed: boolean;
  readonly available: boolean;
  readonly nextIds: readonly string[];
}

export interface YgoRunState {
  readonly runId: string;
  readonly seed: string;
  readonly act: 1 | 2 | 3;
  readonly currentNodeId: string | null;
  readonly lp: number;
  readonly maxLp: number;
  readonly dp: number;
  readonly starterId: string;
  readonly deckMinSize: 20 | 40;
  readonly deckCardIds: readonly number[];
  readonly extraDeckCardIds: readonly number[];
  readonly collectionCardIds: readonly number[];
  readonly relics: readonly YgoRelic[];
  readonly mapNodes: readonly YgoMapNode[];
  readonly status: 'active' | 'victory' | 'defeat';
  readonly wins: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/* ================= ASSETS LOCAIS OVERRIDE (data/ygo-assets/) ================= */

export type YgoAssetCategory = 'mats' | 'sleeves' | 'sfx' | 'avatars';

export const YGO_ASSET_CATEGORIES: readonly YgoAssetCategory[] = [
  'mats',
  'sleeves',
  'sfx',
  'avatars',
];

export interface YgoLocalAssetItem {
  readonly category: YgoAssetCategory;
  readonly name: string;
  readonly fileName: string;
  readonly url: string;
  readonly sizeBytes: number;
  readonly ext: string;
}

export interface YgoLocalAssetsCatalog {
  readonly rootDir: string;
  readonly mats: readonly YgoLocalAssetItem[];
  readonly sleeves: readonly YgoLocalAssetItem[];
  readonly sfx: readonly YgoLocalAssetItem[];
  readonly avatars: readonly YgoLocalAssetItem[];
  readonly totalFiles: number;
}

/* ================= FUNÇÕES PURAS DE DOMÍNIO ================= */

const EXTRA_DECK_FRAMES = new Set<string>([
  'fusion',
  'synchro',
  'xyz',
  'link',
  'fusion_pendulum',
  'synchro_pendulum',
  'xyz_pendulum',
]);

export function isExtraDeckCard(frameType: string, type: string): boolean {
  const f = frameType.toLowerCase();
  if (EXTRA_DECK_FRAMES.has(f)) return true;
  const t = type.toLowerCase();
  return (
    t.includes('fusion') ||
    t.includes('synchro') ||
    t.includes('xyz') ||
    t.includes('link')
  );
}

const VALID_FRAME_TYPES = new Set<YgoFrameType>([
  'normal',
  'effect',
  'ritual',
  'fusion',
  'synchro',
  'xyz',
  'link',
  'spell',
  'trap',
  'token',
  'skill',
  'normal_pendulum',
  'effect_pendulum',
  'ritual_pendulum',
  'fusion_pendulum',
  'synchro_pendulum',
  'xyz_pendulum',
]);

const VALID_ATTRIBUTES = new Set<YgoAttribute>([
  'DARK',
  'LIGHT',
  'EARTH',
  'WATER',
  'FIRE',
  'WIND',
  'DIVINE',
]);

export function inferCardRarity(input: {
  frameType: YgoFrameType;
  atk?: number;
  level?: number;
  rank?: number;
  linkval?: number;
  cardSetsRarity?: string;
}): YgoRarity {
  const raw = (input.cardSetsRarity ?? '').toLowerCase();
  if (raw.includes('secret') || raw.includes('ghost') || raw.includes('starlight')) {
    return 'Secret Rare';
  }
  if (raw.includes('ultra') || raw.includes('ultimate')) return 'Ultra Rare';
  if (raw.includes('super')) return 'Super Rare';
  if (raw.includes('rare') && !raw.includes('common')) return 'Rare';

  // Heurística balanceada para Booster Packs quando a carta não traz raridade explícita
  if (
    input.frameType === 'fusion' ||
    input.frameType === 'synchro' ||
    input.frameType === 'xyz' ||
    input.frameType === 'link'
  ) {
    return (input.atk ?? 0) >= 2800 ? 'Secret Rare' : 'Ultra Rare';
  }
  if ((input.level ?? input.rank ?? 0) >= 7 || (input.atk ?? 0) >= 2500) {
    return 'Ultra Rare';
  }
  if (input.frameType === 'spell' || input.frameType === 'trap') {
    return 'Super Rare';
  }
  if ((input.atk ?? 0) >= 1800) return 'Rare';
  return 'Common';
}

/**
 * Normaliza um objeto cru retornado por `https://db.ygoprodeck.com/api/v7/cardinfo.php`
 * em uma entidade `YgoCard` tipada e segura.
 */
export function normalizeYgoProDeckCard(raw: unknown): YgoCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'number' ? Math.floor(obj.id) : Number.parseInt(String(obj.id ?? ''), 10);
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const type = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (!Number.isInteger(id) || id <= 0 || !name || !type) return null;

  const rawFrame = typeof obj.frameType === 'string' ? obj.frameType.trim().toLowerCase() : 'effect';
  const frameType: YgoFrameType = VALID_FRAME_TYPES.has(rawFrame as YgoFrameType)
    ? (rawFrame as YgoFrameType)
    : type.toLowerCase().includes('spell')
      ? 'spell'
      : type.toLowerCase().includes('trap')
        ? 'trap'
        : 'effect';

  const rawAttr = typeof obj.attribute === 'string' ? obj.attribute.trim().toUpperCase() : undefined;
  const attribute: YgoAttribute | undefined =
    rawAttr && VALID_ATTRIBUTES.has(rawAttr as YgoAttribute) ? (rawAttr as YgoAttribute) : undefined;

  const atk = typeof obj.atk === 'number' && Number.isFinite(obj.atk) ? obj.atk : undefined;
  const def = typeof obj.def === 'number' && Number.isFinite(obj.def) ? obj.def : undefined;
  const levelNum = typeof obj.level === 'number' && Number.isFinite(obj.level) ? obj.level : undefined;
  const isXyz = frameType === 'xyz' || frameType === 'xyz_pendulum';
  const level = isXyz ? undefined : levelNum;
  const rank = isXyz ? levelNum : undefined;
  const linkval =
    typeof obj.linkval === 'number' && Number.isFinite(obj.linkval) ? obj.linkval : undefined;
  const linkmarkers = Array.isArray(obj.linkmarkers)
    ? obj.linkmarkers.filter((m): m is string => typeof m === 'string')
    : undefined;
  const scale = typeof obj.scale === 'number' && Number.isFinite(obj.scale) ? obj.scale : undefined;

  const rawImages = Array.isArray(obj.card_images) ? obj.card_images : [];
  const cardImages: YgoCardImage[] = rawImages
    .filter((img): img is Record<string, unknown> => Boolean(img && typeof img === 'object'))
    .map((img) => ({
      id: typeof img.id === 'number' ? img.id : id,
      image_url:
        typeof img.image_url === 'string' && img.image_url.startsWith('http')
          ? img.image_url
          : `https://images.ygoprodeck.com/images/cards/${id}.jpg`,
      image_url_small:
        typeof img.image_url_small === 'string' && img.image_url_small.startsWith('http')
          ? img.image_url_small
          : `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`,
      ...(typeof img.image_url_cropped === 'string' && img.image_url_cropped.startsWith('http')
        ? { image_url_cropped: img.image_url_cropped }
        : {}),
    }));

  if (cardImages.length === 0) {
    cardImages.push({
      id,
      image_url: `https://images.ygoprodeck.com/images/cards/${id}.jpg`,
      image_url_small: `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`,
      image_url_cropped: `https://images.ygoprodeck.com/images/cards_cropped/${id}.jpg`,
    });
  }

  let firstSetRarity: string | undefined;
  if (Array.isArray(obj.card_sets) && obj.card_sets.length > 0) {
    const first = obj.card_sets[0] as Record<string, unknown> | undefined;
    if (first && typeof first.set_rarity === 'string') {
      firstSetRarity = first.set_rarity;
    }
  }

  const rawRarity = typeof obj.rarity === 'string' ? obj.rarity : undefined;
  const rarity =
    rawRarity === 'Common' ||
    rawRarity === 'Rare' ||
    rawRarity === 'Super Rare' ||
    rawRarity === 'Ultra Rare' ||
    rawRarity === 'Secret Rare'
      ? rawRarity
      : inferCardRarity({
          frameType,
          atk,
          level,
          rank,
          linkval,
          cardSetsRarity: firstSetRarity,
        });

  return {
    id,
    name,
    type,
    frameType,
    desc: typeof obj.desc === 'string' ? obj.desc.trim() : '',
    ...(atk !== undefined ? { atk } : {}),
    ...(def !== undefined ? { def } : {}),
    ...(level !== undefined ? { level } : {}),
    ...(rank !== undefined ? { rank } : {}),
    ...(linkval !== undefined ? { linkval } : {}),
    ...(linkmarkers && linkmarkers.length > 0 ? { linkmarkers } : {}),
    ...(scale !== undefined ? { scale } : {}),
    race: typeof obj.race === 'string' ? obj.race.trim() : 'Normal',
    ...(attribute ? { attribute } : {}),
    ...(typeof obj.archetype === 'string' && obj.archetype.trim()
      ? { archetype: obj.archetype.trim() }
      : {}),
    card_images: cardImages,
    rarity,
    isExtraDeck: isExtraDeckCard(frameType, type),
  };
}
