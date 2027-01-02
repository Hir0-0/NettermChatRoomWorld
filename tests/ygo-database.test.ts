import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { normalizeYgoProDeckCard } from '../src/domain/ygo-types.js';
import { YgoProDeckProvider, type YgoFetchLike } from '../src/providers/ygo/ygoprodeck-provider.js';

const FAKE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

describe('DUEL DECK // ROGUELITE — Etapa 1 (YGOProDeck API, Cache em Disco, Fallback Offline e Assets Locais)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('normaliza cartas oficiais (Monstro, Xyz, Link, Spell) e aplica filtros no fallback curado offline', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-ygo-offline-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Normalização pura de payloads da API YGOProDeck v7
    const xyzCard = normalizeYgoProDeckCard({
      id: 84013237,
      name: 'Number 39: Utopia',
      type: 'XYZ Monster',
      frameType: 'xyz',
      desc: '2 Level 4 monsters',
      atk: 2500,
      def: 2000,
      level: 4,
      race: 'Warrior',
      attribute: 'LIGHT',
      archetype: 'Utopia',
    });
    expect(xyzCard).not.toBeNull();
    expect(xyzCard?.rank).toBe(4);
    expect(xyzCard?.level).toBeUndefined();
    expect(xyzCard?.isExtraDeck).toBe(true);

    const provider = new YgoProDeckProvider({
      cacheDir: path.join(tmpDir, 'ygo-cache'),
      assetsDir: path.join(tmpDir, 'ygo-assets'),
      allowRemote: false,
    });

    // 1. Filtro por arquétipo (Blue-Eyes)
    const blueEyes = await provider.searchCards({
      archetype: 'Blue-Eyes',
      limit: 20,
      offset: 0,
      syncRemote: false,
    });
    expect(blueEyes.ok).toBe(true);
    if (!blueEyes.ok) return;
    expect(blueEyes.value.source).toBe('curated-fallback');
    expect(blueEyes.value.cards.some((c) => c.id === 89631139)).toBe(true);
    expect(blueEyes.value.cards.some((c) => c.id === 23995346 && c.isExtraDeck)).toBe(true);

    // 2. Filtro por tipo + atributo + nível + ATK mínimo
    const darkLv7 = await provider.searchCards({
      attribute: 'DARK',
      level: 7,
      minAtk: 2400,
      limit: 20,
      offset: 0,
      syncRemote: false,
    });
    expect(darkLv7.ok).toBe(true);
    if (darkLv7.ok) {
      expect(darkLv7.value.cards.some((c) => c.name === 'Dark Magician')).toBe(true);
      expect(darkLv7.value.cards.some((c) => c.name === 'Red-Eyes Black Dragon')).toBe(true);
      expect(darkLv7.value.cards.every((c) => c.attribute === 'DARK' && c.level === 7)).toBe(true);
    }

    // 3. Filtro Extra Deck vs Spells
    const extraOnly = await provider.searchCards({
      extraDeckOnly: true,
      limit: 20,
      offset: 0,
      syncRemote: false,
    });
    expect(extraOnly.ok).toBe(true);
    if (extraOnly.ok) {
      expect(extraOnly.value.cards.length).toBeGreaterThanOrEqual(5);
      expect(extraOnly.value.cards.every((c) => c.isExtraDeck)).toBe(true);
    }

    const spells = await provider.searchCards({
      frameType: 'spell',
      limit: 30,
      offset: 0,
      syncRemote: false,
    });
    expect(spells.ok).toBe(true);
    if (spells.ok) {
      expect(spells.value.cards.some((c) => c.name === 'Pot of Greed')).toBe(true);
      expect(spells.value.cards.every((c) => c.frameType === 'spell')).toBe(true);
    }
  });

  it('sincroniza com API YGOProDeck mockada, persiste cache em cards.json e reutiliza offline em nova instância', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-ygo-sync-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const cacheDir = path.join(tmpDir, 'ygo-cache');
    const assetsDir = path.join(tmpDir, 'ygo-assets');

    const mockFetch = vi.fn<YgoFetchLike>(async (url) => {
      if (url.includes('cardinfo.php')) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            data: [
              {
                id: 38517737,
                name: 'Blue-Eyes Alternative White Dragon',
                type: 'Effect Monster',
                frameType: 'effect',
                desc: 'Cannot be Normal Summoned/Set. Must first be Special Summoned from your hand by revealing "Blue-Eyes White Dragon" in your hand.',
                atk: 3000,
                def: 2500,
                level: 8,
                race: 'Dragon',
                attribute: 'LIGHT',
                archetype: 'Blue-Eyes',
                card_sets: [{ set_rarity: 'Secret Rare' }],
                card_images: [
                  {
                    id: 38517737,
                    image_url: 'https://images.ygoprodeck.com/images/cards/38517737.jpg',
                    image_url_small: 'https://images.ygoprodeck.com/images/cards_small/38517737.jpg',
                  },
                ],
              },
            ],
          }),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'image/jpeg' },
        json: async () => ({}),
        arrayBuffer: async () =>
          FAKE_JPEG.buffer.slice(FAKE_JPEG.byteOffset, FAKE_JPEG.byteOffset + FAKE_JPEG.byteLength),
      };
    });

    const provider1 = new YgoProDeckProvider({
      cacheDir,
      assetsDir,
      fetchImpl: mockFetch,
      allowRemote: true,
    });

    // Busca remota sob demanda persiste em data/ygo-cache/cards.json
    const synced = await provider1.searchCards({
      name: 'Alternative White Dragon',
      limit: 10,
      offset: 0,
      syncRemote: true,
    });
    expect(synced.ok).toBe(true);
    if (!synced.ok) return;
    expect(synced.value.source).toBe('remote');
    expect(synced.value.cards).toHaveLength(1);
    expect(synced.value.cards[0]?.id).toBe(38517737);
    expect(synced.value.cards[0]?.rarity).toBe('Secret Rare');

    // Nova instância 100% OFFLINE carrega a carta direto do disco sem tocar na rede
    const provider2 = new YgoProDeckProvider({
      cacheDir,
      assetsDir,
      allowRemote: false,
    });
    const offlineLookup = await provider2.getCardById(38517737, { allowRemote: false });
    expect(offlineLookup.ok).toBe(true);
    if (offlineLookup.ok) {
      expect(offlineLookup.value.name).toBe('Blue-Eyes Alternative White Dragon');
    }
  });

  it('expõe rotas HTTP (/api/ygo/cards, /card-image/:id com cache HIT/MISS e /assets override local)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-ygo-http-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const cacheDir = path.join(tmpDir, 'ygo-cache');
    const assetsDir = path.join(tmpDir, 'ygo-assets');

    let imageFetchCount = 0;
    const mockFetch: YgoFetchLike = async () => {
      imageFetchCount += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'image/jpeg' },
        json: async () => ({ data: [] }),
        arrayBuffer: async () =>
          FAKE_JPEG.buffer.slice(FAKE_JPEG.byteOffset, FAKE_JPEG.byteOffset + FAKE_JPEG.byteLength),
      };
    };

    const ygoDatabase = new YgoProDeckProvider({
      cacheDir,
      assetsDir,
      fetchImpl: mockFetch,
      allowRemote: true,
    });

    // Adiciona assets locais de override (playmat + sfx) antes de subir o servidor
    await fs.mkdir(path.join(assetsDir, 'mats'), { recursive: true });
    await fs.mkdir(path.join(assetsDir, 'sfx'), { recursive: true });
    await fs.writeFile(path.join(assetsDir, 'mats', 'cyber-arena.jpg'), FAKE_JPEG);
    await fs.writeFile(path.join(assetsDir, 'sfx', 'summon.wav'), Buffer.from('RIFF....WAVE'));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      ygoDatabase,
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. GET /api/ygo/cards com filtros
    const cardsRes = await fetch(`${addr.url}/api/ygo/cards?archetype=Elemental%20HERO&limit=10`);
    expect(cardsRes.status).toBe(200);
    const cardsJson = (await cardsRes.json()) as {
      ok: boolean;
      cards: Array<{ name: string }>;
      total: number;
    };
    expect(cardsJson.ok).toBe(true);
    expect(cardsJson.total).toBeGreaterThanOrEqual(5);

    // 2. GET /api/ygo/card-image/:id — 1ª chamada MISS (baixa e cacheia), 2ª chamada HIT (disco)
    const img1 = await fetch(`${addr.url}/api/ygo/card-image/89631139`);
    expect(img1.status).toBe(200);
    expect(img1.headers.get('x-ygo-cache')).toBe('MISS');
    expect(Buffer.from(await img1.arrayBuffer()).equals(FAKE_JPEG)).toBe(true);
    expect(imageFetchCount).toBe(1);

    const img2 = await fetch(`${addr.url}/api/ygo/card-image/89631139`);
    expect(img2.status).toBe(200);
    expect(img2.headers.get('x-ygo-cache')).toBe('HIT');
    expect(Buffer.from(await img2.arrayBuffer()).equals(FAKE_JPEG)).toBe(true);
    expect(imageFetchCount).toBe(1); // Nenhuma requisição remota extra!

    // 3. GET /api/ygo/assets lista os arquivos locais colocados em data/ygo-assets/
    const assetsRes = await fetch(`${addr.url}/api/ygo/assets`);
    expect(assetsRes.status).toBe(200);
    const assetsJson = (await assetsRes.json()) as {
      ok: boolean;
      assets: {
        mats: Array<{ fileName: string; url: string }>;
        sfx: Array<{ fileName: string; url: string }>;
        totalFiles: number;
      };
    };
    expect(assetsJson.ok).toBe(true);
    expect(assetsJson.assets.totalFiles).toBe(2);
    expect(assetsJson.assets.mats[0]?.fileName).toBe('cyber-arena.jpg');
    expect(assetsJson.assets.sfx[0]?.fileName).toBe('summon.wav');

    // 4. Serve o asset local diretamente e bloqueia path traversal
    const matRes = await fetch(`${addr.url}${assetsJson.assets.mats[0]!.url}`);
    expect(matRes.status).toBe(200);
    expect(Buffer.from(await matRes.arrayBuffer()).equals(FAKE_JPEG)).toBe(true);

    const badAsset = await fetch(`${addr.url}/api/ygo/assets/mats/..%2FREADME.txt`);
    expect(badAsset.status).toBe(400);

    // 5. GET /api/ygo/stats
    const statsRes = await fetch(`${addr.url}/api/ygo/stats`);
    expect(statsRes.status).toBe(200);
    const statsJson = (await statsRes.json()) as {
      ok: boolean;
      stats: { cachedImages: number; assetsCount: number; curatedCards: number };
    };
    expect(statsJson.ok).toBe(true);
    expect(statsJson.stats.cachedImages).toBe(1);
    expect(statsJson.stats.assetsCount).toBe(2);
    expect(statsJson.stats.curatedCards).toBeGreaterThanOrEqual(50);
  });
});
