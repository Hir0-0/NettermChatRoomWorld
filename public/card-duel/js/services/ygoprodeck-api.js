/**
 * Cliente YGOPRODeck API v7 + Cache em localStorage + Fallback Offline (24 cartas).
 * Respeita o rate-limit da API usando requisições leves paginadas (num=100&offset=0)
 * e preserva image_url_cropped (hologramas) e image_url_small (mão/campo).
 */

import { FALLBACK_CARDS } from '../data/fallback-cards.js';

export const YGOPRO_ENDPOINT = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';
const CACHE_STORAGE_KEY = 'card_duel_ygopro_cache_v1';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

/**
 * Infere um efeito executável modular a partir do texto oficial PSCT de cartas vindas da API.
 */
export function inferModularEffect(rawCard) {
  if (rawCard.effect && rawCard.effect.trigger && rawCard.effect.action) {
    return rawCard.effect;
  }
  const frame = String(rawCard.frameType || '').toLowerCase();
  if (frame === 'normal' || frame === 'normal_pendulum') return null;

  const desc = String(rawCard.desc || '');
  const lower = desc.toLowerCase();

  const isSpell = frame === 'spell' || String(rawCard.type || '').toLowerCase().includes('spell');
  const isTrap = frame === 'trap' || String(rawCard.type || '').toLowerCase().includes('trap');

  let trigger = 'ON_SUMMON';
  if (isSpell) trigger = 'ON_ACTIVATE';
  else if (isTrap) {
    trigger = lower.includes('attack') ? 'ON_ENEMY_ATTACK' : 'ON_ACTIVATE';
  } else if (lower.includes('destroyed') || lower.includes('sent to the gy')) {
    trigger = 'ON_DESTROY';
  } else if (lower.includes('declares an attack') || lower.includes('when this card attacks')) {
    trigger = 'ON_ATTACK';
  }

  // 1. Draw X
  const drawMatch = /\bdraw\s+(\d+)\s+card/i.exec(desc);
  if (drawMatch && drawMatch[1]) {
    return { trigger, action: 'DRAW', value: Math.max(1, Math.min(3, parseInt(drawMatch[1], 10))) };
  }

  // 2. Destroy all opponent monsters / Destroy target enemy
  if (lower.includes('destroy all monsters your opponent controls') || lower.includes('destroy all your opponent\'s attack position')) {
    return { trigger, action: 'DESTROY_ALL_ENEMY', value: 3 };
  }
  if (/\bdestroy\b/.test(lower) && (lower.includes('monster') || lower.includes('card'))) {
    if (isTrap && trigger === 'ON_ENEMY_ATTACK') {
      return { trigger, action: 'DESTROY_ATTACKER', value: 1 };
    }
    return { trigger, action: 'DESTROY_ENEMY', value: 1 };
  }

  // 3. Damage LP / Heal LP
  const dmgMatch = /\binflict\s+(\d{2,4})\s+damage\b/i.exec(desc);
  if (dmgMatch && dmgMatch[1]) {
    return { trigger, action: 'DAMAGE_LP', value: Math.min(1500, parseInt(dmgMatch[1], 10)) };
  }
  const healMatch = /\bgain\s+(\d{2,4})\s+lp\b/i.exec(desc);
  if (healMatch && healMatch[1]) {
    return { trigger, action: 'HEAL_LP', value: Math.min(1500, parseInt(healMatch[1], 10)) };
  }

  // 4. Buff ATK
  const atkMatch = /\bgains?\s+(\d{2,4})\s+atk\b/i.exec(desc);
  if (atkMatch && atkMatch[1]) {
    return { trigger, action: 'BUFF_ATK', value: Math.min(1200, parseInt(atkMatch[1], 10)) };
  }

  // Fallback tático leve para Magias/Armadilhas exóticas nunca ficarem "mortas"
  if (isSpell) return { trigger: 'ON_ACTIVATE', action: 'BUFF_ATK', value: 300 };
  if (isTrap) return { trigger: 'ON_ENEMY_ATTACK', action: 'DAMAGE_LP', value: 500 };

  return null;
}

export function inferRarity(rawCard) {
  if (rawCard.rarity === 'Common' || rawCard.rarity === 'Rare' || rawCard.rarity === 'Ultra Rare') {
    return rawCard.rarity;
  }
  const atk = Number(rawCard.atk || 0);
  const lvl = Number(rawCard.level || 0);
  const frame = String(rawCard.frameType || '').toLowerCase();
  if (lvl >= 7 || atk >= 2400) return 'Ultra Rare';
  if (lvl >= 5 || atk >= 1800 || frame === 'spell' || frame === 'trap') return 'Rare';
  return 'Common';
}

export function normalizeApiCard(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id);
  const name = String(raw.name || '').trim();
  const type = String(raw.type || '').trim();
  if (!Number.isInteger(id) || id <= 0 || !name || !type) return null;

  const lowerType = type.toLowerCase();
  // Na Etapa 1 (Speed Duel 3x3), filtramos cartas jogáveis no Main Deck (sem Extra Deck/Skill/Token)
  if (
    lowerType.includes('fusion') ||
    lowerType.includes('synchro') ||
    lowerType.includes('xyz') ||
    lowerType.includes('link') ||
    lowerType.includes('token') ||
    lowerType.includes('skill')
  ) {
    return null;
  }

  const rawFrame = String(raw.frameType || '').toLowerCase();
  const frameType =
    rawFrame === 'spell' || lowerType.includes('spell')
      ? 'spell'
      : rawFrame === 'trap' || lowerType.includes('trap')
        ? 'trap'
        : rawFrame === 'normal' || rawFrame === 'normal_pendulum'
          ? 'normal'
          : 'effect';

  const img0 = Array.isArray(raw.card_images) && raw.card_images[0] ? raw.card_images[0] : {};
  const imageSmall =
    typeof img0.image_url_small === 'string' && img0.image_url_small.startsWith('http')
      ? img0.image_url_small
      : `https://images.ygoprodeck.com/images/cards_small/${id}.jpg`;
  const imageCropped =
    typeof img0.image_url_cropped === 'string' && img0.image_url_cropped.startsWith('http')
      ? img0.image_url_cropped
      : `https://images.ygoprodeck.com/images/cards_cropped/${id}.jpg`;
  const imageFull =
    typeof img0.image_url === 'string' && img0.image_url.startsWith('http')
      ? img0.image_url
      : `https://images.ygoprodeck.com/images/cards/${id}.jpg`;

  const isMonster = frameType !== 'spell' && frameType !== 'trap';
  const normalized = {
    id,
    name,
    type,
    frameType,
    desc: String(raw.desc || '').trim(),
    atk: isMonster ? Math.max(0, Number(raw.atk ?? 1000)) : undefined,
    def: isMonster ? Math.max(0, Number(raw.def ?? 800)) : undefined,
    level: isMonster ? Math.max(1, Math.min(12, Number(raw.level ?? 4))) : undefined,
    race: String(raw.race || 'Normal'),
    attribute: isMonster ? String(raw.attribute || 'EARTH').toUpperCase() : undefined,
    archetype: raw.archetype ? String(raw.archetype) : undefined,
    rarity: inferRarity(raw),
    card_images: [
      {
        id,
        image_url: imageFull,
        image_url_small: imageSmall,
        image_url_cropped: imageCropped,
      },
    ],
    imageSmall,
    imageCropped,
  };

  const effect = inferModularEffect({ ...raw, frameType });
  if (effect) {
    normalized.effect = effect;
  }

  return normalized;
}

export class YgoProDeckService {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.storage = options.storage !== undefined ? options.storage : getSafeLocalStorage();
    this.timeoutMs = options.timeoutMs ?? 5500;
    this.cardMap = new Map();
    this.source = 'fallback';
    this.lastSyncAt = null;

    // Carrega sempre o pacote offline de 24 cartas como base imediata
    for (const c of FALLBACK_CARDS) {
      const norm = normalizeApiCard(c);
      if (norm) this.cardMap.set(norm.id, norm);
    }

    // Hidrata cache persistido em localStorage, se válido
    this.hydrateFromCache();
  }

  hydrateFromCache() {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.cards)) return false;
      const age = Date.now() - Number(parsed.savedAt || 0);
      for (const item of parsed.cards) {
        const norm = normalizeApiCard(item);
        if (norm) this.cardMap.set(norm.id, norm);
      }
      if (parsed.cards.length > 0) {
        this.source = age <= CACHE_TTL_MS ? 'cache' : 'cache-stale';
        this.lastSyncAt = parsed.savedAt || null;
        return age <= CACHE_TTL_MS;
      }
    } catch {
      // Cache corrompido é ignorado silenciosamente
    }
    return false;
  }

  persistCache() {
    if (!this.storage) return;
    try {
      const all = Array.from(this.cardMap.values()).slice(0, 320);
      this.storage.setItem(
        CACHE_STORAGE_KEY,
        JSON.stringify({
          savedAt: Date.now(),
          cards: all,
        }),
      );
    } catch {
      // Quota de storage cheia: mantém funcionando em memória
    }
  }

  /**
   * Busca um lote leve da YGOPRODeck API v7 (`num=100&offset=0` ou por `archetype` / `type`).
   * Nunca lança erro fatal: se offline ou timeout, retorna o pool local/cache intacto.
   */
  async syncPool(params = {}) {
    const force = Boolean(params.force);
    const hasFreshCache = this.source === 'cache' && this.cardMap.size >= 60;
    if (!force && !params.archetype && !params.type && hasFreshCache) {
      return {
        ok: true,
        source: 'cache',
        added: 0,
        total: this.cardMap.size,
      };
    }

    if (!this.fetchImpl) {
      return {
        ok: false,
        source: 'fallback',
        added: 0,
        total: this.cardMap.size,
        error: 'fetch indisponível no ambiente atual',
      };
    }

    const query = new URLSearchParams();
    if (params.archetype) {
      query.set('archetype', params.archetype);
    } else if (params.type) {
      query.set('type', params.type);
    } else {
      query.set('num', String(params.num ?? 100));
      query.set('offset', String(params.offset ?? 0));
    }

    const url = `${YGOPRO_ENDPOINT}?${query.toString()}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : null;

    try {
      const res = await this.fetchImpl(url, controller ? { signal: controller.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res.ok) {
        return {
          ok: false,
          source: this.source,
          added: 0,
          total: this.cardMap.size,
          error: `HTTP ${res.status}`,
        };
      }
      const json = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      let added = 0;
      for (const raw of rows) {
        const norm = normalizeApiCard(raw);
        if (!norm) continue;
        if (!this.cardMap.has(norm.id)) added += 1;
        this.cardMap.set(norm.id, norm);
      }
      this.source = 'api';
      this.lastSyncAt = Date.now();
      this.persistCache();

      return {
        ok: true,
        source: 'api',
        added,
        total: this.cardMap.size,
      };
    } catch (err) {
      if (timer) clearTimeout(timer);
      return {
        ok: false,
        source: this.source,
        added: 0,
        total: this.cardMap.size,
        error: err?.message || 'Falha de rede (modo offline ativo)',
      };
    }
  }

  registerCustomCard(card) {
    if (!card || !Number.isInteger(Number(card.id))) return;
    this.cardMap.set(Number(card.id), card);
  }

  unregisterCustomCard(id) {
    this.cardMap.delete(Number(id));
  }

  getAllCards() {
    return Array.from(this.cardMap.values());
  }

  getCardById(id) {
    return this.cardMap.get(Number(id)) || null;
  }

  getStatus() {
    return {
      source: this.source,
      totalCards: this.cardMap.size,
      fallbackCount: FALLBACK_CARDS.length,
      lastSyncAt: this.lastSyncAt,
    };
  }
}

function getSafeLocalStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {}
  return null;
}
