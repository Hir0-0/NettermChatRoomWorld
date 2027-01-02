/**
 * REA Provider: Banco Oficial YGOProDeck (`https://db.ygoprodeck.com/api/v7/cardinfo.php`)
 * + Cache Persistente em Disco (`data/ygo-cache/cards.json` e `data/ygo-cache/images/<id>.jpg`)
 * + Override Automático de Assets Locais (`data/ygo-assets/{mats,sleeves,sfx,avatars}`).
 *
 * Zero dependências npm extras — utiliza `fetch` nativo do Node 22 com `fetchImpl` injetável para testes.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { YgoCardSearchQuery } from '../../contracts/ygo-contract.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  YGO_ASSET_CATEGORIES,
  normalizeYgoProDeckCard,
  type YgoAssetCategory,
  type YgoCard,
  type YgoLocalAssetItem,
  type YgoLocalAssetsCatalog,
} from '../../domain/ygo-types.js';
import type {
  YgoCardImageOutput,
  YgoCardSearchResult,
  YgoDatabasePort,
  YgoDatabaseStats,
} from '../../ports/ygo-port.js';
import { CURATED_YGO_CARDS } from './curated-cards.js';

export const YGOPRODECK_API_BASE = 'https://db.ygoprodeck.com/api/v7/cardinfo.php';

const ASSET_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm',
};

const ASSET_ALLOWED_EXTS: Record<YgoAssetCategory, ReadonlySet<string>> = {
  mats: new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']),
  sleeves: new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']),
  avatars: new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']),
  sfx: new Set(['.mp3', '.wav', '.ogg', '.m4a', '.webm']),
};

export interface YgoFetchLike {
  (input: string, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    headers: { get(name: string): string | null };
    json(): Promise<unknown>;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
}

export interface YgoProDeckProviderOptions {
  readonly cacheDir?: string;
  readonly assetsDir?: string;
  readonly apiBaseUrl?: string;
  readonly fetchImpl?: YgoFetchLike;
  readonly timeoutMs?: number;
  /** Quando false, nunca faz chamadas externas (útil em modo 100% offline/testes) */
  readonly allowRemote?: boolean;
}

export class YgoProDeckProvider implements YgoDatabasePort {
  readonly cacheDir: string;
  readonly imagesCacheDir: string;
  readonly cardsCachePath: string;
  readonly assetsDir: string;

  private readonly apiBaseUrl: string;
  private readonly fetchImpl: YgoFetchLike;
  private readonly timeoutMs: number;
  private readonly allowRemote: boolean;

  private initialized = false;
  /** Mapa completo indexado por ID (fallback curado + cache persistido em disco) */
  private readonly cardsById = new Map<number, YgoCard>();
  /** Apenas IDs efetivamente baixados/cacheados da API oficial em disco */
  private readonly diskCachedIds = new Set<number>();

  constructor(options?: YgoProDeckProviderOptions) {
    this.cacheDir = path.resolve(options?.cacheDir ?? path.join(process.cwd(), 'data', 'ygo-cache'));
    this.imagesCacheDir = path.join(this.cacheDir, 'images');
    this.cardsCachePath = path.join(this.cacheDir, 'cards.json');
    this.assetsDir = path.resolve(
      options?.assetsDir ?? path.join(process.cwd(), 'data', 'ygo-assets'),
    );
    this.apiBaseUrl = (options?.apiBaseUrl ?? YGOPRODECK_API_BASE).replace(/\/+$/, '');
    this.fetchImpl = options?.fetchImpl ?? (globalThis.fetch as unknown as YgoFetchLike);
    this.timeoutMs = options?.timeoutMs ?? 8000;
    this.allowRemote = options?.allowRemote !== false;

    for (const card of CURATED_YGO_CARDS) {
      this.cardsById.set(card.id, card);
    }
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    await fs.mkdir(this.imagesCacheDir, { recursive: true });
    for (const cat of YGO_ASSET_CATEGORIES) {
      await fs.mkdir(path.join(this.assetsDir, cat), { recursive: true });
    }

    // Cria guia curto em data/ygo-assets/README.txt se ainda não existir
    const readmePath = path.join(this.assetsDir, 'README.txt');
    try {
      await fs.access(readmePath);
    } catch {
      const guide = [
        'DUEL DECK // ROGUELITE — Override Local de Assets',
        '==================================================',
        'Coloque seus arquivos locais nas subpastas abaixo para substituir automaticamente',
        'os padroes visuais e sonoros do jogo sem alterar nenhum codigo:',
        '',
        '  mats/     -> Playmats de fundo (.png, .jpg, .webp, .svg)',
        '  sleeves/  -> Verso/capa das cartas (.png, .jpg, .webp, .svg)',
        '  avatars/  -> Retratos de duelistas/oponentes (.png, .jpg, .webp, .gif)',
        '  sfx/      -> Efeitos sonoros (.mp3, .wav, .ogg): summon, attack, damage, draw, pack, win',
        '',
      ].join('\n');
      await fs.writeFile(readmePath, guide, 'utf8').catch(() => {});
    }

    // Carrega cache persistente de cartas (data/ygo-cache/cards.json)
    try {
      const raw = await fs.readFile(this.cardsCachePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cards?: unknown[] }).cards)
          ? (parsed as { cards: unknown[] }).cards
          : [];

      for (const item of list) {
        const normalized = normalizeYgoProDeckCard(item);
        if (normalized) {
          this.cardsById.set(normalized.id, normalized);
          this.diskCachedIds.add(normalized.id);
        }
      }
    } catch {
      // Primeiro boot sem cards.json em disco ainda
    }
  }

  private async persistCardsCache(): Promise<void> {
    const cachedCards: YgoCard[] = [];
    for (const id of this.diskCachedIds) {
      const card = this.cardsById.get(id);
      if (card) cachedCards.push(card);
    }
    cachedCards.sort((a, b) => a.id - b.id);
    const payload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      count: cachedCards.length,
      cards: cachedCards,
    };
    await fs.mkdir(this.cacheDir, { recursive: true });
    await fs.writeFile(this.cardsCachePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  private matchesQuery(card: YgoCard, query: YgoCardSearchQuery): boolean {
    if (query.name) {
      const needle = query.name.toLowerCase();
      if (!card.name.toLowerCase().includes(needle)) return false;
    }
    if (query.q) {
      const needle = query.q.toLowerCase();
      const hay = `${card.name} ${card.archetype ?? ''} ${card.race} ${card.type} ${card.desc}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    if (query.archetype) {
      const needle = query.archetype.toLowerCase();
      const arch = (card.archetype ?? '').toLowerCase();
      if (!arch.includes(needle) && !card.name.toLowerCase().includes(needle)) return false;
    }
    if (query.type) {
      const needle = query.type.toLowerCase();
      if (!card.type.toLowerCase().includes(needle)) return false;
    }
    if (query.frameType && card.frameType !== query.frameType) {
      return false;
    }
    if (query.attribute && card.attribute !== query.attribute) {
      return false;
    }
    if (query.race) {
      const needle = query.race.toLowerCase();
      if (card.race.toLowerCase() !== needle) return false;
    }
    if (query.level !== undefined) {
      const cardLevel = card.level ?? card.rank ?? card.linkval;
      if (cardLevel !== query.level) return false;
    }
    if (query.minAtk !== undefined) {
      if (card.atk === undefined || card.atk < query.minAtk) return false;
    }
    if (query.maxAtk !== undefined) {
      if (card.atk === undefined || card.atk > query.maxAtk) return false;
    }
    if (query.extraDeckOnly && !card.isExtraDeck) {
      return false;
    }
    if (query.mainDeckOnly && card.isExtraDeck) {
      return false;
    }
    return true;
  }

  private buildRemoteApiUrl(query: YgoCardSearchQuery): string {
    const url = new URL(this.apiBaseUrl);
    if (query.name) url.searchParams.set('fname', query.name);
    else if (query.q) url.searchParams.set('fname', query.q);
    if (query.archetype) url.searchParams.set('archetype', query.archetype);
    if (query.type) url.searchParams.set('type', query.type);
    if (query.attribute) url.searchParams.set('attribute', query.attribute);
    if (query.race) url.searchParams.set('race', query.race);
    if (query.level !== undefined) url.searchParams.set('level', String(query.level));
    return url.toString();
  }

  private async fetchRemoteCards(targetUrl: string): Promise<YgoCard[]> {
    if (!this.allowRemote || typeof this.fetchImpl !== 'function') return [];
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(targetUrl, { signal: ctrl.signal });
      if (!res.ok) return [];
      const data = (await res.json()) as { data?: unknown[] };
      if (!Array.isArray(data?.data)) return [];
      const normalizedList: YgoCard[] = [];
      for (const raw of data.data) {
        const card = normalizeYgoProDeckCard(raw);
        if (card) {
          this.cardsById.set(card.id, card);
          this.diskCachedIds.add(card.id);
          normalizedList.push(card);
        }
      }
      if (normalizedList.length > 0) {
        await this.persistCardsCache();
      }
      return normalizedList;
    } catch {
      // Degradação silenciosa para uso offline
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async searchCards(query: YgoCardSearchQuery): Promise<Result<YgoCardSearchResult, DomainError>> {
    await this.ensureInitialized();

    let source: YgoCardSearchResult['source'] =
      this.diskCachedIds.size > 0 ? 'cache' : 'curated-fallback';

    // Sincroniza sob demanda com a API oficial YGOProDeck quando solicitado
    if (query.syncRemote && this.allowRemote) {
      const fetched = await this.fetchRemoteCards(this.buildRemoteApiUrl(query));
      if (fetched.length > 0) {
        source = 'remote';
      }
    }

    const matched: YgoCard[] = [];
    for (const card of this.cardsById.values()) {
      if (this.matchesQuery(card, query)) {
        matched.push(card);
      }
    }

    // Se nada foi encontrado localmente mas há filtros de busca e rede permitida, tenta buscar na API oficial
    if (
      matched.length === 0 &&
      !query.syncRemote &&
      this.allowRemote &&
      (query.q || query.name || query.archetype || query.type || query.attribute || query.race)
    ) {
      const fetched = await this.fetchRemoteCards(this.buildRemoteApiUrl(query));
      if (fetched.length > 0) {
        source = 'remote';
        for (const card of this.cardsById.values()) {
          if (this.matchesQuery(card, query)) {
            matched.push(card);
          }
        }
      }
    }

    matched.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    const paged = matched.slice(query.offset, query.offset + query.limit);

    return ok({
      cards: paged,
      total: matched.length,
      source,
      cachedTotal: this.diskCachedIds.size,
    });
  }

  async getCardById(
    cardId: number,
    options?: { allowRemote?: boolean },
  ): Promise<Result<YgoCard, DomainError>> {
    await this.ensureInitialized();
    const existing = this.cardsById.get(cardId);
    if (existing) return ok(existing);

    const shouldTryRemote = options?.allowRemote !== false && this.allowRemote;
    if (shouldTryRemote) {
      const url = new URL(this.apiBaseUrl);
      url.searchParams.set('id', String(cardId));
      await this.fetchRemoteCards(url.toString());
      const fetched = this.cardsById.get(cardId);
      if (fetched) return ok(fetched);
    }

    return err(domainError('VALIDATION_ERROR', `Carta ID ${cardId} não encontrada no banco YGO.`));
  }

  async getCardImage(cardId: number): Promise<Result<YgoCardImageOutput, DomainError>> {
    await this.ensureInitialized();
    const cachedFile = path.join(this.imagesCacheDir, `${cardId}.jpg`);

    // 1. Tenta servir instantaneamente do cache em disco
    try {
      const buf = await fs.readFile(cachedFile);
      if (buf.length > 0) {
        return ok({ buffer: buf, contentType: 'image/jpeg', fromCache: true });
      }
    } catch {
      // Cache miss — prossegue para download oficial
    }

    if (!this.allowRemote || typeof this.fetchImpl !== 'function') {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Imagem da carta ${cardId} não está no cache local e o modo remoto está desativado.`,
        ),
      );
    }

    const card = this.cardsById.get(cardId);
    const imageUrl =
      card?.card_images[0]?.image_url ??
      `https://images.ygoprodeck.com/images/cards/${cardId}.jpg`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(imageUrl, { signal: ctrl.signal });
      if (!res.ok) {
        return err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `YGOProDeck retornou HTTP ${res.status} para a arte da carta ${cardId}.`,
          ),
        );
      }
      const arr = await res.arrayBuffer();
      const buffer = Buffer.from(arr);
      if (buffer.length < 16) {
        return err(
          domainError('FILE_INTEGRITY_MISMATCH', `Imagem baixada para carta ${cardId} está vazia.`),
        );
      }
      const contentType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';

      // Grava no cache persistente em disco para carregamentos futuros instantâneos/offline
      await fs.mkdir(this.imagesCacheDir, { recursive: true });
      await fs.writeFile(cachedFile, buffer);

      return ok({ buffer, contentType, fromCache: false });
    } catch (cause) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Falha ao baixar imagem da carta ${cardId}: ${cause instanceof Error ? cause.message : String(cause)}`,
          cause,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async listLocalAssets(): Promise<YgoLocalAssetsCatalog> {
    await this.ensureInitialized();
    const buckets: Record<YgoAssetCategory, YgoLocalAssetItem[]> = {
      mats: [],
      sleeves: [],
      sfx: [],
      avatars: [],
    };

    for (const cat of YGO_ASSET_CATEGORIES) {
      const dir = path.join(this.assetsDir, cat);
      const allowed = ASSET_ALLOWED_EXTS[cat];
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const ext = path.extname(entry.name).toLowerCase();
          if (!allowed.has(ext)) continue;
          try {
            const st = await fs.stat(path.join(dir, entry.name));
            buckets[cat].push({
              category: cat,
              name: path.basename(entry.name, ext),
              fileName: entry.name,
              url: `/api/ygo/assets/${cat}/${encodeURIComponent(entry.name)}`,
              sizeBytes: st.size,
              ext,
            });
          } catch {
            // Ignora arquivo transitório ilegível
          }
        }
        buckets[cat].sort((a, b) => a.fileName.localeCompare(b.fileName, 'en', { sensitivity: 'base' }));
      } catch {
        // Subpasta ainda vazia
      }
    }

    const totalFiles =
      buckets.mats.length + buckets.sleeves.length + buckets.sfx.length + buckets.avatars.length;

    return {
      rootDir: this.assetsDir,
      mats: buckets.mats,
      sleeves: buckets.sleeves,
      sfx: buckets.sfx,
      avatars: buckets.avatars,
      totalFiles,
    };
  }

  async readLocalAsset(
    category: YgoAssetCategory,
    fileName: string,
  ): Promise<Result<{ readonly buffer: Buffer; readonly contentType: string }, DomainError>> {
    await this.ensureInitialized();
    const ext = path.extname(fileName).toLowerCase();
    if (!ASSET_ALLOWED_EXTS[category].has(ext)) {
      return err(
        domainError('VALIDATION_ERROR', `Extensão "${ext || '(vazia)'}" não permitida em ${category}/.`),
      );
    }

    const baseDir = path.resolve(this.assetsDir, category);
    const fullPath = path.resolve(baseDir, fileName);
    if (!fullPath.startsWith(baseDir + path.sep)) {
      return err(domainError('VALIDATION_ERROR', 'Acesso negado fora da pasta de assets YGO.'));
    }

    try {
      const buffer = await fs.readFile(fullPath);
      const contentType = ASSET_MIME_BY_EXT[ext] ?? 'application/octet-stream';
      return ok({ buffer, contentType });
    } catch {
      return err(domainError('FILE_IO_ERROR', `Asset local não encontrado: ${category}/${fileName}`));
    }
  }

  async getDatabaseStats(): Promise<YgoDatabaseStats> {
    await this.ensureInitialized();
    let cachedImages = 0;
    try {
      const imgEntries = await fs.readdir(this.imagesCacheDir, { withFileTypes: true });
      cachedImages = imgEntries.filter((e) => e.isFile() && /\.(jpg|jpeg|png|webp)$/i.test(e.name)).length;
    } catch {
      cachedImages = 0;
    }
    const assets = await this.listLocalAssets();
    return {
      cachedCards: this.diskCachedIds.size,
      curatedCards: CURATED_YGO_CARDS.length,
      totalIndexedCards: this.cardsById.size,
      cachedImages,
      assetsCount: assets.totalFiles,
      cacheDir: this.cacheDir,
      assetsDir: this.assetsDir,
    };
  }
}
