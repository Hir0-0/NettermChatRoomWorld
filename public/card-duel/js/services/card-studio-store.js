/**
 * Etapa 4 — Persistência, Validação e Export/Import JSON do Card Studio (`CardStudioStore`).
 * Permite criar cartas customizadas (Monstro, Magia, Armadilha) com arte Base64 ou URL,
 * construtor modular de efeitos (Gatilho + Ação + Valor), persistência em `localStorage`
 * e injeção direta no pool do `YgoProDeckService`.
 */

export const CUSTOM_CARDS_STORAGE_KEY = 'card_duel_custom_cards_v1';

export const STUDIO_TRIGGERS = [
  { id: 'NONE', label: 'Sem Efeito (Carta Normal)' },
  { id: 'ON_SUMMON', label: 'Ao Invocar (ON_SUMMON)' },
  { id: 'ON_ATTACK', label: 'Ao Atacar (ON_ATTACK)' },
  { id: 'ON_DESTROY', label: 'Ao ser Destruída (ON_DESTROY)' },
  { id: 'ON_ACTIVATE', label: 'Ao Ativar Magia (ON_ACTIVATE)' },
  { id: 'ON_ENEMY_ATTACK', label: 'Armadilha: Ataque Inimigo (ON_ENEMY_ATTACK)' },
];

export const STUDIO_ACTIONS = [
  { id: 'DRAW', label: 'Comprar Cartas (DRAW)', defaultVal: 1, min: 1, max: 3 },
  { id: 'DAMAGE_LP', label: 'Causar Dano ao LP (DAMAGE_LP)', defaultVal: 500, min: 100, max: 2000 },
  { id: 'HEAL_LP', label: 'Curar LP (HEAL_LP)', defaultVal: 600, min: 100, max: 2000 },
  { id: 'BUFF_ATK', label: 'Aumentar ATK (BUFF_ATK)', defaultVal: 400, min: 100, max: 2000 },
  { id: 'DESTROY_ENEMY', label: 'Destruir Monstro Inimigo (DESTROY_ENEMY)', defaultVal: 1, min: 1, max: 1 },
];

const VALID_TRIGGERS = new Set(['ON_SUMMON', 'ON_ATTACK', 'ON_DESTROY', 'ON_ACTIVATE', 'ON_ENEMY_ATTACK']);
const VALID_ACTIONS = new Set(['DRAW', 'DAMAGE_LP', 'HEAL_LP', 'BUFF_ATK', 'DESTROY_ENEMY']);
const VALID_ATTRIBUTES = new Set(['LIGHT', 'DARK', 'FIRE', 'WATER', 'EARTH', 'WIND', 'DIVINE']);
const VALID_RARITIES = new Set(['Common', 'Rare', 'Ultra Rare']);

function getSafeStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {}
  return null;
}

export function sanitizeImageSource(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(str)) {
    return str;
  }
  if (/^https?:\/\//i.test(str)) {
    return str;
  }
  return '';
}

export function describeModularEffect(effect) {
  if (!effect || !effect.trigger || !effect.action) return '';
  const trigMap = {
    ON_SUMMON: 'Ao ser Invocado',
    ON_ATTACK: 'Ao declarar ataque',
    ON_DESTROY: 'Quando destruído em campo',
    ON_ACTIVATE: 'Ao ativar',
    ON_ENEMY_ATTACK: 'Quando o oponente atacar',
  };
  const val = Number(effect.value || 1);
  const actMap = {
    DRAW: `compre ${val} carta(s)`,
    DAMAGE_LP: `cause ${val} de dano ao LP do oponente`,
    HEAL_LP: `recupere ${val} LP`,
    BUFF_ATK: `ganhe +${val} ATK`,
    DESTROY_ENEMY: 'destrua 1 monstro do oponente',
  };
  const t = trigMap[effect.trigger] || effect.trigger;
  const a = actMap[effect.action] || effect.action;
  return `${t}: ${a}.`;
}

/**
 * Valida e normaliza o formulário do Card Studio em uma carta pronta para o motor 3x3 e hologramas 2.5D.
 */
export function validateAndBuildCustomCard(input) {
  if (!input || typeof input !== 'object') {
    return { ok: false, error: 'Dados da carta inválidos.' };
  }

  const name = String(input.name || '').trim().slice(0, 60);
  if (name.length < 2) {
    return { ok: false, error: 'Informe um nome com pelo menos 2 caracteres.' };
  }

  const rawKind = String(input.kind || input.frameType || 'monster').toLowerCase();
  const isSpell = rawKind === 'spell';
  const isTrap = rawKind === 'trap';
  const isMonster = !isSpell && !isTrap;

  const rarity = VALID_RARITIES.has(input.rarity) ? input.rarity : 'Rare';
  const attribute = isMonster
    ? VALID_ATTRIBUTES.has(String(input.attribute || '').toUpperCase())
      ? String(input.attribute).toUpperCase()
      : 'LIGHT'
    : undefined;

  const level = isMonster ? Math.max(1, Math.min(12, Math.floor(Number(input.level ?? 4)))) : undefined;
  const atk = isMonster ? Math.max(0, Math.min(5000, Math.floor(Number(input.atk ?? 1600)))) : undefined;
  const def = isMonster ? Math.max(0, Math.min(5000, Math.floor(Number(input.def ?? 1200)))) : undefined;

  // Construção do efeito modular
  let trigger = String(input.effectTrigger || input.effect?.trigger || 'NONE').toUpperCase();
  const action = String(input.effectAction || input.effect?.action || 'DRAW').toUpperCase();
  const rawVal = Number(input.effectValue ?? input.effect?.value ?? 1);

  if (isSpell && trigger === 'NONE') trigger = 'ON_ACTIVATE';
  if (isTrap && trigger === 'NONE') trigger = 'ON_ENEMY_ATTACK';

  let effect = null;
  if (trigger !== 'NONE' && VALID_TRIGGERS.has(trigger) && VALID_ACTIONS.has(action)) {
    const actMeta = STUDIO_ACTIONS.find((a) => a.id === action);
    const clampedVal = Math.max(
      actMeta?.min ?? 1,
      Math.min(actMeta?.max ?? 2000, Math.floor(Number.isFinite(rawVal) ? rawVal : (actMeta?.defaultVal ?? 1))),
    );
    effect = { trigger, action, value: clampedVal };
  }

  const rawImg = String(input.image || input.imageCropped || input.imageSmall || '').trim();
  if (rawImg && !sanitizeImageSource(rawImg)) {
    return {
      ok: false,
      error: 'Imagem inválida. Use upload de imagem (Base64) ou URL iniciando com http:// ou https://.',
    };
  }
  const safeImg = sanitizeImageSource(rawImg);

  const id =
    Number.isInteger(Number(input.id)) && Number(input.id) >= 900000000
      ? Number(input.id)
      : 900000000 + (Date.now() % 90000000) + Math.floor(Math.random() * 999);

  const frameType = isSpell ? 'spell' : isTrap ? 'trap' : effect ? 'effect' : 'normal';
  const type = isSpell
    ? 'Spell Card'
    : isTrap
      ? 'Trap Card'
      : effect
        ? 'Effect Monster'
        : 'Normal Monster';

  const autoDesc = describeModularEffect(effect);
  const customDesc = String(input.desc || '').trim().slice(0, 320);
  const desc = customDesc || autoDesc || 'Carta criada no Card Studio.';

  const card = {
    id,
    name,
    type,
    frameType,
    desc,
    ...(isMonster ? { atk, def, level, attribute } : {}),
    race: String(input.race || (isMonster ? 'Cyberse' : 'Normal')).trim() || 'Normal',
    rarity,
    isCustom: true,
    ...(effect ? { effect } : {}),
    card_images: [
      {
        id,
        image_url: safeImg,
        image_url_small: safeImg,
        image_url_cropped: safeImg,
      },
    ],
    imageSmall: safeImg,
    imageCropped: safeImg,
  };

  return { ok: true, card };
}

export class CardStudioStore {
  constructor(options = {}) {
    this.storage = options.storage !== undefined ? options.storage : getSafeStorage();
    this.apiService = options.apiService || null;
    this.cards = [];
    this.loadAll();
  }

  loadAll() {
    this.cards = [];
    if (this.storage) {
      try {
        const raw = this.storage.getItem(CUSTOM_CARDS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              const built = validateAndBuildCustomCard(item);
              if (built.ok) this.cards.push(built.card);
            }
          }
        }
      } catch {}
    }
    this.syncIntoApi();
    return [...this.cards];
  }

  persist() {
    if (!this.storage) return;
    try {
      this.storage.setItem(CUSTOM_CARDS_STORAGE_KEY, JSON.stringify(this.cards));
    } catch {}
  }

  syncIntoApi() {
    if (!this.apiService?.registerCustomCard) return;
    for (const card of this.cards) {
      this.apiService.registerCustomCard(card);
    }
  }

  listCards() {
    return [...this.cards];
  }

  saveCard(input) {
    const built = validateAndBuildCustomCard(input);
    if (!built.ok) return built;

    const idx = this.cards.findIndex((c) => c.id === built.card.id);
    if (idx !== -1) this.cards[idx] = built.card;
    else this.cards.unshift(built.card);

    this.persist();
    this.apiService?.registerCustomCard?.(built.card);
    return { ok: true, card: built.card, cards: this.listCards() };
  }

  deleteCard(cardId) {
    const id = Number(cardId);
    const prevLen = this.cards.length;
    this.cards = this.cards.filter((c) => c.id !== id);
    if (this.cards.length === prevLen) {
      return { ok: false, error: 'Carta customizada não encontrada.' };
    }
    this.persist();
    this.apiService?.unregisterCustomCard?.(id);
    return { ok: true, cards: this.listCards() };
  }

  exportJson() {
    return JSON.stringify(
      {
        format: 'CARD_DUEL_STUDIO_V1',
        exportedAt: new Date().toISOString(),
        cards: this.cards,
      },
      null,
      2,
    );
  }

  importJson(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(String(rawText || ''));
    } catch {
      return { ok: false, error: 'JSON inválido. Verifique a formatação do arquivo.' };
    }

    const list = Array.isArray(parsed)
      ? parsed
      : parsed && Array.isArray(parsed.cards)
        ? parsed.cards
        : null;

    if (!list || list.length === 0) {
      return { ok: false, error: 'Nenhuma carta encontrada no JSON importado.' };
    }

    let importedCount = 0;
    const errors = [];

    for (const item of list) {
      const built = validateAndBuildCustomCard(item);
      if (!built.ok) {
        errors.push(built.error);
        continue;
      }
      const idx = this.cards.findIndex((c) => c.id === built.card.id);
      if (idx !== -1) this.cards[idx] = built.card;
      else this.cards.unshift(built.card);
      this.apiService?.registerCustomCard?.(built.card);
      importedCount += 1;
    }

    if (importedCount === 0) {
      return { ok: false, error: errors[0] || 'Nenhuma carta válida pôde ser importada.' };
    }

    this.persist();
    return {
      ok: true,
      importedCount,
      skippedCount: errors.length,
      cards: this.listCards(),
    };
  }
}
