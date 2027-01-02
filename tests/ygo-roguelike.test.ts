import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { YgoDuelEngine } from '../src/application/ygo/ygo-duel-engine.js';
import {
  YGO_BOOSTER_PACKS,
  YGO_RELICS_CATALOG,
  YGO_STARTER_DECKS,
} from '../src/application/ygo/ygo-roguelike-catalog.js';
import {
  YgoRoguelikeService,
  generateProceduralRunMap,
  rollBoosterSlotRarity,
} from '../src/application/ygo/ygo-roguelike-service.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { CURATED_YGO_CARDS } from '../src/providers/ygo/curated-cards.js';
import { LocalYgoSaveStore } from '../src/providers/ygo/ygo-save-store.js';
import { YgoProDeckProvider } from '../src/providers/ygo/ygoprodeck-provider.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('YGO Stage 3 — Camada Roguelike, Mapa 3 Atos, Boosters, Relíquias, Save e Rotas HTTP', () => {
  it('gera mapa procedural conectado em 3 Atos com todos os tipos de nó e mantém catálogo >= 20 relíquias', () => {
    expect(YGO_RELICS_CATALOG.length).toBeGreaterThanOrEqual(20);
    expect(YGO_STARTER_DECKS.length).toBeGreaterThanOrEqual(5); // 4 starters + Draft Aleatório
    expect(YGO_BOOSTER_PACKS.length).toBeGreaterThanOrEqual(5);

    const map = generateProceduralRunMap('seed-cyberdeck-2027');
    expect(map.length).toBe(27); // 3 atos * (2+2+2+2+1)

    const nodeTypes = new Set(map.map((n) => n.type));
    expect(nodeTypes.has('DUEL')).toBe(true);
    expect(nodeTypes.has('ELITE')).toBe(true);
    expect(nodeTypes.has('PACK_SHOP')).toBe(true);
    expect(nodeTypes.has('SHRINE')).toBe(true);
    expect(nodeTypes.has('BOSS')).toBe(true);

    // Todos os nós apontados por nextIds existem no mapa
    const ids = new Set(map.map((n) => n.id));
    for (const node of map) {
      for (const nxt of node.nextIds) {
        expect(ids.has(nxt)).toBe(true);
      }
    }

    // Ato 1 linha 0 começa disponível; Boss do Ato 1 conecta ao Ato 2
    const act1Start = map.filter((n) => n.act === 1 && n.row === 0);
    expect(act1Start.length).toBe(2);
    expect(act1Start.every((n) => n.available)).toBe(true);
    const act1Boss = map.find((n) => n.act === 1 && n.type === 'BOSS')!;
    expect(act1Boss.nextIds).toEqual(['a2-r0-c0', 'a2-r0-c1']);
  });

  it('valida tabela de raridade dos Booster Packs, modo Draft (6 boosters) e persistência em disco', async () => {
    // Tabela de raridade: Ultra Vault garante Ultra Rare ou Secret Rare no 5º slot
    let rngState = 42;
    const rng = () => {
      rngState = (Math.imul(1664525, rngState) + 1013904223) >>> 0;
      return rngState / 0x100000000;
    };
    for (let i = 0; i < 30; i += 1) {
      const slot5 = rollBoosterSlotRarity(4, 'ultra', false, rng);
      expect(['Ultra Rare', 'Secret Rare']).toContain(slot5);
      const stdSlot5 = rollBoosterSlotRarity(4, 'standard', false, rng);
      expect(['Super Rare', 'Ultra Rare', 'Secret Rare']).toContain(stdSlot5);
    }

    const tmp = await makeTempDir('ygo-stage3-draft-');
    const db = new YgoProDeckProvider({
      cacheDir: path.join(tmp, 'cache'),
      assetsDir: path.join(tmp, 'assets'),
    });
    const saveStore = new LocalYgoSaveStore({ savesDir: path.join(tmp, 'saves') });
    const service = new YgoRoguelikeService({ database: db, saveStore });

    // Iniciar modo Draft Aleatório (6 boosters grátis)
    const started = await service.startRun({ starterId: 'random_draft', deckMinSize: 20, seed: 'draft-test' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.draftPacksRemaining).toBe(6);
    expect(started.value.deckCardIds.length).toBe(0);

    // Tentar entrar no mapa antes de abrir os 6 boosters deve ser bloqueado
    const earlyNode = await service.selectMapNode('a1-r0-c0');
    expect(earlyNode.ok).toBe(false);

    // Abrir os 6 boosters de draft grátis
    for (let i = 0; i < 6; i += 1) {
      const packId = i === 5 ? 'ultra_vault' : 'legend_of_cyberdeck';
      const opened = await service.openBooster({ packId, source: 'draft' });
      expect(opened.ok).toBe(true);
      if (opened.ok) {
        expect(opened.value.result.cards.length).toBe(5);
        expect(opened.value.result.draftPacksRemaining).toBe(5 - i);
      }
    }

    // Recarregar em uma NOVA instância do serviço para provar persistência real em disco
    const reloadedService = new YgoRoguelikeService({ database: db, saveStore });
    const profile = await reloadedService.getProfile();
    expect(profile.activeRun).not.toBeNull();
    expect(profile.activeRun?.draftPacksRemaining).toBe(0);
    expect(profile.stats.boostersOpened).toBe(6);
    expect(profile.collectionCardIds.length).toBeGreaterThanOrEqual(10);
    expect((profile.activeRun?.deckCardIds.length ?? 0) + (profile.activeRun?.extraDeckCardIds.length ?? 0)).toBeGreaterThanOrEqual(20);

    // Conferir arquivos físicos criados em saves/
    const profileFile = await fs.readFile(path.join(tmp, 'saves', 'profile.json'), 'utf8');
    expect(JSON.parse(profileFile).stats.boostersOpened).toBe(6);
    const runSnapshotFiles = await fs.readdir(path.join(tmp, 'saves', 'runs'));
    expect(runSnapshotFiles.length).toBe(1);
  });

  it('aplica relíquias roguelike dentro do duelo real (Tributo Reduzido, Forja Sombria, Linhagem Dracônica, Pulso de Ignição e Coração das Cartas)', () => {
    const registry = new Map(CURATED_YGO_CARDS.map((c) => [c.id, c]));
    const engine = new YgoDuelEngine({
      // Mão inicial: Summoned Skull (Lv6 -> 0 tributos com reduced_tribute!), Alexandrite Dragon (2000 + 300 dark_forge + 400 dragon_bloodline = 2700 ATK!)
      playerDeckIds: [
        70781052, 43096270, 11091375, 69140098, 14898066,
        55144522, 83764718, 43096270, 43096270, 43096270,
        43096270, 43096270, 43096270, 43096270, 43096270,
        43096270, 43096270, 43096270, 43096270, 43096270,
      ],
      aiDeckIds: Array(20).fill(91152256),
      cardRegistry: registry,
      shuffleDecks: false,
      playerRelicIds: [
        'reduced_tribute',
        'dark_forge',
        'dragon_bloodline',
        'opening_burn',
        'heart_of_the_cards',
        'vitality_core',
      ],
    });

    const initial = engine.getState();
    // vitality_core (+1000 LP) e opening_burn (-500 LP no oponente)
    expect(initial.players.player.lp).toBe(9000);
    expect(initial.players.ai.lp).toBe(7500);

    // Summoned Skull (Lv 6) invocado SEM tributos graças a reduced_tribute
    const skull = initial.players.player.hand.find((c) => c.cardId === 70781052)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: skull.instanceId }).ok).toBe(true);
    const fieldSkull = engine.getState().players.player.monsterZones.find((m) => m?.cardId === 70781052)!;
    expect(fieldSkull.currentAtk).toBe(2800); // 2500 + 300 dark_forge

    // Coração das Cartas (1x por duelo) puxa Magia (Pot of Greed) direto do Deck!
    const heartRes = engine.dispatch({
      type: 'USE_RELIC',
      side: 'player',
      relicId: 'heart_of_the_cards',
      choice: 'spell',
    });
    expect(heartRes.ok).toBe(true);
    if (heartRes.ok) {
      expect(heartRes.value.players.player.hand.some((c) => c.cardId === 55144522)).toBe(true);
    }
    // Segunda tentativa no mesmo duelo deve ser bloqueada
    expect(
      engine.dispatch({
        type: 'USE_RELIC',
        side: 'player',
        relicId: 'heart_of_the_cards',
        choice: 'monster',
      }).ok,
    ).toBe(false);

    // Próximo turno do player: invocar Alexandrite Dragon -> 2000 + 300 (dark_forge) + 400 (dragon_bloodline) = 2700 ATK!
    expect(engine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);
    const alex = engine.getState().players.player.hand.find((c) => c.cardId === 43096270)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: alex.instanceId }).ok).toBe(true);
    const fieldAlex = engine.getState().players.player.monsterZones.find((m) => m?.cardId === 43096270)!;
    expect(fieldAlex.currentAtk).toBe(2700);
  });

  it('expõe rotas HTTP completas de run, deckbuilder (20/40), boosters e duelo ativo/livre', async () => {
    const tmp = await makeTempDir('ygo-stage3-http-');
    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmp, 'downloads'),
      identityPath: path.join(tmp, 'identity.json'),
      historyPath: path.join(tmp, 'history.jsonl'),
      customAppsPath: path.join(tmp, 'custom-apps.json'),
      osStorageDir: path.join(tmp, 'os-storage'),
      browserBookmarksPath: path.join(tmp, 'bookmarks.json'),
      homelabStorePath: path.join(tmp, 'homelab.json'),
      assistantDir: path.join(tmp, 'assistant'),
      sessionSnapshotsDir: path.join(tmp, 'sessions'),
      ygoCacheDir: path.join(tmp, 'ygo-cache'),
      ygoAssetsDir: path.join(tmp, 'ygo-assets'),
      ygoSavesDir: path.join(tmp, 'ygo-saves'),
    });

    const startedServer = await runtime.server.start();
    const base = `http://127.0.0.1:${startedServer.port}`;

    try {
      // 1. GET /api/ygo/catalog
      const catRes = await fetch(`${base}/api/ygo/catalog`);
      expect(catRes.status).toBe(200);
      const catJson = (await catRes.json()) as { ok: boolean; catalog: { relics: unknown[]; starters: unknown[] } };
      expect(catJson.ok).toBe(true);
      expect(catJson.catalog.relics.length).toBeGreaterThanOrEqual(20);
      expect(catJson.catalog.starters.length).toBe(5);

      // 2. POST /api/ygo/run/start (modo 20 cartas)
      const startRes = await fetch(`${base}/api/ygo/run/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ starterId: 'dragons_wrath', deckMinSize: 20, seed: 'http-seed-1' }),
      });
      expect(startRes.status).toBe(200);
      const startJson = (await startRes.json()) as { ok: boolean; run: { deckCardIds: number[]; dp: number } };
      expect(startJson.ok).toBe(true);
      expect(startJson.run.deckCardIds.length).toBe(20);

      // 3. POST /api/ygo/run/booster (compra booster na run com DP inicial)
      const packRes = await fetch(`${base}/api/ygo/run/booster`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packId: 'legend_of_cyberdeck', source: 'shop', autoAddToDeck: true }),
      });
      expect(packRes.status).toBe(200);
      const packJson = (await packRes.json()) as { ok: boolean; result: { cards: unknown[]; remainingDp: number } };
      expect(packJson.ok).toBe(true);
      expect(packJson.result.cards.length).toBe(5);
      expect(packJson.result.remainingDp).toBe(80); // 180 - 100

      // 4. PUT /api/ygo/run/deck (rejeita deck < 20 e aceita deck válido >= 20)
      const badDeckRes = await fetch(`${base}/api/ygo/run/deck`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deckCardIds: [89631139], extraDeckCardIds: [] }),
      });
      expect(badDeckRes.status).toBe(400);

      const goodDeckRes = await fetch(`${base}/api/ygo/run/deck`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deckCardIds: startJson.run.deckCardIds,
          extraDeckCardIds: [23995346, 44508094],
        }),
      });
      expect(goodDeckRes.status).toBe(200);

      // 5. POST /api/ygo/run/node (entrar no primeiro duelo do Ato 1)
      const nodeRes = await fetch(`${base}/api/ygo/run/node`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId: 'a1-r0-c0' }),
      });
      expect(nodeRes.status).toBe(200);
      const nodeJson = (await nodeRes.json()) as { ok: boolean; duel: { state: { turn: number } } };
      expect(nodeJson.ok).toBe(true);
      expect(nodeJson.duel.state.turn).toBe(1);

      // 6. GET /api/ygo/duel/state + POST /api/ygo/duel/action (END_TURN avança turno da IA automaticamente!)
      const stateRes = await fetch(`${base}/api/ygo/duel/state`);
      expect(stateRes.status).toBe(200);

      const actRes = await fetch(`${base}/api/ygo/duel/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'END_TURN', side: 'player' }),
      });
      expect(actRes.status).toBe(200);
      const actJson = (await actRes.json()) as { ok: boolean; duel: { state: { turn: number } } };
      expect(actJson.ok).toBe(true);
      expect(actJson.duel.state.turn).toBeGreaterThanOrEqual(2);

      // 7. POST /api/ygo/duel/free (modo Sandbox Duelo Livre)
      const freeRes = await fetch(`${base}/api/ygo/duel/free`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerDeckIds: startJson.run.deckCardIds,
          opponentTheme: 'Cyber',
          difficulty: 'Elite',
        }),
      });
      expect(freeRes.status).toBe(200);
      const freeJson = (await freeRes.json()) as { ok: boolean; duel: { mode: string; opponentTheme: string } };
      expect(freeJson.ok).toBe(true);
      expect(freeJson.duel.mode).toBe('free');
      expect(freeJson.duel.opponentTheme).toBe('Cyber');

      // 8. Etapa 4: verificar entrega de /os/ygo-app.js, /os/ygo.css e registro em /api/apps
      const jsRes = await fetch(`${base}/os/ygo-app.js`);
      expect(jsRes.status).toBe(200);
      const cssRes = await fetch(`${base}/os/ygo.css`);
      expect(cssRes.status).toBe(200);
      const appsRes = await fetch(`${base}/api/apps`);
      const appsJson = (await appsRes.json()) as { ok: boolean; apps: Array<{ id: string; kind: string }> };
      expect(appsJson.ok).toBe(true);
      expect(appsJson.apps.some((a) => a.id === 'ygo-roguelike' && a.kind === 'native')).toBe(true);
    } finally {
      await runtime.server.stop();
    }
  });
});
