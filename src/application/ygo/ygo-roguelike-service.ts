/**
 * Motor Roguelike Completo (`YgoRoguelikeService`) — Camada Application (REA, ZERO I/O direto).
 *
 * Depende exclusivamente das portas `YgoDatabasePort` e `YgoSaveStorePort`.
 * Orquestra:
 *  - Início de Run (4 Decks Iniciais + Draft Aleatório de 6 Boosters)
 *  - Mapa procedural conectado em 3 Atos (DUEL, ELITE, PACK_SHOP, SHRINE, BOSS)
 *  - Abertura de Booster Packs com tabela ponderada de raridades (estilo YGOIdle)
 *  - Loja (boosters, cartas avulsas, remoção de cartas ruins) e Santuário (cura, foil, duplicar)
 *  - 22 Relíquias Roguelike aplicadas automaticamente nos duelos reais do `YgoDuelEngine`
 *  - Deckbuilder configurável (mínimo 20 roguelike rápido ou 40 clássico)
 *  - Duelo ativo (Run ou Duelo Livre Sandbox) com avanço automático de turno/Chain da IA
 */

import { domainError, err as resultErr, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  YgoCard,
  YgoMapNode,
  YgoMapNodeType,
  YgoRarity,
  YgoRelic,
} from '../../domain/ygo-types.js';
import type {
  YgoBoosterOpenResult,
  YgoDatabasePort,
  YgoDuelView,
  YgoExtendedRunState,
  YgoPendingReward,
  YgoPulledBoosterCard,
  YgoRoguelikeCatalog,
  YgoRoguelikeServicePort,
  YgoRunHistoryEntry,
  YgoSaveProfile,
  YgoSaveStorePort,
  YgoShopOfferCard,
  YgoShopState,
} from '../../ports/ygo-port.js';
import {
  YGO_AI_THEMES,
  buildAiThemedDeck,
  decideAiChainResponse,
  playAiTurn,
  type YgoAiDifficulty,
  type YgoAiTheme,
} from './ygo-ai-service.js';
import {
  YgoDuelEngine,
  type YgoDuelAction,
} from './ygo-duel-engine.js';
import {
  YGO_ACT_BOSSES,
  YGO_BOOSTER_PACKS,
  YGO_RELICS_CATALOG,
  YGO_RELIC_BY_ID,
  YGO_STARTER_DECKS,
  type YgoBoosterPackDef,
} from './ygo-roguelike-catalog.js';

function fail(message: string): Result<never, DomainError> {
  return resultErr(domainError('VALIDATION_ERROR', message));
}

function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1337;
}

function createRng(seed: string | number): () => number {
  let state = typeof seed === 'number' ? (seed >>> 0) || 1337 : hashSeed(seed);
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface ActiveDuelSession {
  readonly mode: 'run' | 'free';
  readonly nodeId: string | null;
  readonly nodeType: 'DUEL' | 'ELITE' | 'BOSS' | null;
  readonly opponentTitle: string;
  readonly opponentQuote: string;
  readonly opponentDifficulty: YgoAiDifficulty;
  readonly opponentTheme: YgoAiTheme;
  readonly bossSkill?: string;
  readonly engine: YgoDuelEngine;
  readonly cardMap: Map<number, YgoCard>;
  settled: boolean;
}

/**
 * Gera mapa procedural conectado em 3 Atos (5 linhas por Ato: 2-2-2-2-1 Boss = 27 nós).
 */
export function generateProceduralRunMap(seed: string): YgoMapNode[] {
  const rng = createRng(`map:${seed}`);
  const nodes: YgoMapNode[] = [];
  const themes = [...YGO_AI_THEMES];

  const pickTheme = (): YgoAiTheme => {
    const idx = Math.floor(rng() * themes.length);
    return themes[idx] ?? 'Dragon';
  };

  const duelistNamesByTheme: Record<YgoAiTheme, readonly string[]> = {
    Dragon: ['Kaito-Draco', 'Rex-Wyvern', 'Lancer-Blue'],
    Spellcaster: ['Selene-Rune', 'Vex-Arcana', 'Oráculo-07'],
    Cyber: ['Zero-Circuit', 'Kuro-Overclock', 'Pulse-Cyber'],
    Fiend: ['Noctis-Abyss', 'Vesper-Shade', 'Grim-Fiend'],
    Zombie: ['Marrow-Crypt', 'Blight-Necro', 'Ash-Ghoul'],
    Hero: ['Nova-Spark', 'Blaze-Valor', 'Vanguard-X'],
    Machine: ['Gear-Titan', 'Bolt-Sentinel', 'Mecha-V'],
    Burn: ['Ember-Lock', 'Pyro-Cinder', 'Flare-Trap'],
  };

  const pickOpponentName = (theme: YgoAiTheme): string => {
    const list = duelistNamesByTheme[theme];
    return list[Math.floor(rng() * list.length)] ?? `Duelista ${theme}`;
  };

  for (const act of [1, 2, 3] as const) {
    const boss = YGO_ACT_BOSSES.find((b) => b.act === act) ?? YGO_ACT_BOSSES[0]!;
    const idOf = (r: number, c: number) => `a${act}-r${r}-c${c}`;

    const rowDefs: readonly {
      readonly row: number;
      readonly cols: readonly { readonly col: number; readonly type: YgoMapNodeType }[];
    }[] = [
      { row: 0, cols: [{ col: 0, type: 'DUEL' }, { col: 1, type: 'DUEL' }] },
      {
        row: 1,
        cols:
          rng() < 0.5
            ? [{ col: 0, type: 'DUEL' }, { col: 1, type: 'PACK_SHOP' }]
            : [{ col: 0, type: 'PACK_SHOP' }, { col: 1, type: 'DUEL' }],
      },
      {
        row: 2,
        cols:
          rng() < 0.5
            ? [{ col: 0, type: 'ELITE' }, { col: 1, type: 'SHRINE' }]
            : [{ col: 0, type: 'SHRINE' }, { col: 1, type: 'ELITE' }],
      },
      {
        row: 3,
        cols:
          rng() < 0.5
            ? [{ col: 0, type: 'PACK_SHOP' }, { col: 1, type: 'ELITE' }]
            : [{ col: 0, type: 'SHRINE' }, { col: 1, type: 'DUEL' }],
      },
      { row: 4, cols: [{ col: 0, type: 'BOSS' }] },
    ];

    for (const rDef of rowDefs) {
      for (const cDef of rDef.cols) {
        const id = idOf(rDef.row, cDef.col);
        let nextIds: string[] = [];
        if (rDef.row < 3) {
          // Conecta ao mesmo col e opcionalmente faz ponte cruzada para dar escolhas de rota
          nextIds = [idOf(rDef.row + 1, 0), idOf(rDef.row + 1, 1)];
        } else if (rDef.row === 3) {
          nextIds = [idOf(4, 0)];
        } else if (rDef.row === 4 && act < 3) {
          nextIds = [`a${act + 1}-r0-c0`, `a${act + 1}-r0-c1`];
        }

        if (cDef.type === 'BOSS') {
          nodes.push({
            id,
            act,
            row: rDef.row,
            col: cDef.col,
            type: 'BOSS',
            label: `CHEFE ATO ${act}: ${boss.name}`,
            opponentName: boss.name,
            opponentArchetype: boss.theme,
            completed: false,
            available: false,
            nextIds,
          });
        } else if (cDef.type === 'DUEL' || cDef.type === 'ELITE') {
          const theme = pickTheme();
          const oppName = pickOpponentName(theme);
          nodes.push({
            id,
            act,
            row: rDef.row,
            col: cDef.col,
            type: cDef.type,
            label: cDef.type === 'ELITE' ? `ELITE // ${oppName}` : `DUELO // ${oppName}`,
            opponentName: oppName,
            opponentArchetype: theme,
            completed: false,
            available: act === 1 && rDef.row === 0,
            nextIds,
          });
        } else if (cDef.type === 'PACK_SHOP') {
          nodes.push({
            id,
            act,
            row: rDef.row,
            col: cDef.col,
            type: 'PACK_SHOP',
            label: 'LOJA DE BOOSTERS',
            completed: false,
            available: false,
            nextIds,
          });
        } else {
          nodes.push({
            id,
            act,
            row: rDef.row,
            col: cDef.col,
            type: 'SHRINE',
            label: 'SANTUÁRIO // UPGRADE',
            completed: false,
            available: false,
            nextIds,
          });
        }
      }
    }
  }

  return nodes;
}

/**
 * Rola raridade de um slot de Booster Pack (5 cartas) com suporte a `tier` e `luckyFoil`.
 */
export function rollBoosterSlotRarity(
  slotIndex: number,
  tier: 'standard' | 'ultra',
  luckyFoil: boolean,
  rng: () => number,
): YgoRarity {
  const r = rng();
  const boost = luckyFoil ? 0.12 : 0;

  if (tier === 'ultra') {
    if (slotIndex === 4) {
      return r < 0.30 + boost ? 'Secret Rare' : 'Ultra Rare';
    }
    if (slotIndex === 3) {
      if (r < 0.12 + boost * 0.5) return 'Secret Rare';
      if (r < 0.45 + boost) return 'Ultra Rare';
      return 'Super Rare';
    }
    if (r < 0.08 + boost * 0.5) return 'Ultra Rare';
    if (r < 0.35 + boost) return 'Super Rare';
    return 'Rare';
  }

  // Standard pack
  if (slotIndex === 4) {
    if (r < 0.09 + boost * 0.6) return 'Secret Rare';
    if (r < 0.35 + boost) return 'Ultra Rare';
    return 'Super Rare';
  }
  if (slotIndex === 3) {
    if (r < 0.04 + boost * 0.4) return 'Secret Rare';
    if (r < 0.15 + boost * 0.8) return 'Ultra Rare';
    if (r < 0.42 + boost) return 'Super Rare';
    return 'Rare';
  }
  if (r < 0.005 + boost * 0.2) return 'Secret Rare';
  if (r < 0.03 + boost * 0.5) return 'Ultra Rare';
  if (r < 0.12 + boost * 0.7) return 'Super Rare';
  if (r < 0.38) return 'Rare';
  return 'Common';
}

export class YgoRoguelikeService implements YgoRoguelikeServicePort {
  private readonly database: YgoDatabasePort;
  private readonly saveStore: YgoSaveStorePort;
  private activeDuel: ActiveDuelSession | null = null;
  private rollCounter = 1;

  constructor(deps: {
    readonly database: YgoDatabasePort;
    readonly saveStore: YgoSaveStorePort;
  }) {
    this.database = deps.database;
    this.saveStore = deps.saveStore;
  }

  public getCatalog(): YgoRoguelikeCatalog {
    return {
      starters: YGO_STARTER_DECKS,
      boosters: YGO_BOOSTER_PACKS,
      relics: YGO_RELICS_CATALOG,
      bosses: YGO_ACT_BOSSES,
      aiThemes: YGO_AI_THEMES,
    };
  }

  public async getProfile(): Promise<YgoSaveProfile> {
    return this.saveStore.loadProfile();
  }

  public async getActiveRun(): Promise<YgoExtendedRunState | null> {
    const profile = await this.saveStore.loadProfile();
    return profile.activeRun;
  }

  public async startRun(input: {
    readonly starterId: string;
    readonly deckMinSize?: 20 | 40;
    readonly seed?: string;
  }): Promise<Result<YgoExtendedRunState, DomainError>> {
    const starter = YGO_STARTER_DECKS.find((s) => s.id === input.starterId);
    if (!starter) {
      return fail(`Starter deck '${input.starterId}' inválido.`);
    }

    const deckMinSize: 20 | 40 = input.deckMinSize === 40 ? 40 : 20;
    const seed = (input.seed?.trim() || `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`).slice(0, 64);
    const pool = await this.loadCardPool();
    const profile = await this.saveStore.loadProfile();

    let deckCardIds = [...starter.mainDeckIds];
    const extraDeckCardIds = [...starter.extraDeckIds];

    // Se modo clássico (40 cartas) e não for Draft, completa automaticamente o starter até 40 cartas legais
    if (!starter.isDraft && deckMinSize === 40 && deckCardIds.length < 40) {
      const counts = new Map<number, number>();
      for (const id of deckCardIds) counts.set(id, (counts.get(id) ?? 0) + 1);
      const nonExtra = pool.filter((c) => !c.isExtraDeck && !c.name.toLowerCase().includes('forbidden one'));
      let idx = 0;
      while (deckCardIds.length < 40 && idx < nonExtra.length * 4) {
        const cand = nonExtra[idx % nonExtra.length];
        idx += 1;
        if (!cand) break;
        const c = counts.get(cand.id) ?? 0;
        if (c < 3) {
          deckCardIds.push(cand.id);
          counts.set(cand.id, c + 1);
        }
      }
    }

    const startingRelics: YgoRelic[] = [];
    if (starter.startingRelicId) {
      const relic = YGO_RELIC_BY_ID.get(starter.startingRelicId);
      if (relic) startingRelics.push(relic);
    }

    const runCollectionSet = new Set<number>([...deckCardIds, ...extraDeckCardIds]);
    const globalCollectionSet = new Set<number>([...profile.collectionCardIds, ...runCollectionSet]);

    const now = new Date().toISOString();
    const run: YgoExtendedRunState = {
      runId: `run_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      seed,
      act: 1,
      currentNodeId: null,
      lp: 8000,
      maxLp: 8000,
      dp: starter.startingDp,
      starterId: starter.id,
      deckMinSize,
      deckCardIds,
      extraDeckCardIds,
      collectionCardIds: [...runCollectionSet],
      relics: startingRelics,
      mapNodes: generateProceduralRunMap(seed),
      status: 'active',
      wins: 0,
      createdAt: now,
      updatedAt: now,
      draftPacksRemaining: starter.isDraft ? (starter.draftPacks ?? 6) : 0,
      foiledCardIds: [],
      activeShop: null,
      activeShrineNodeId: null,
      pendingReward: null,
      activeDuelNodeId: null,
    };

    this.activeDuel = null;

    const updatedProfile: YgoSaveProfile = {
      ...profile,
      activeRun: run,
      collectionCardIds: [...globalCollectionSet],
      stats: {
        ...profile.stats,
        runsStarted: profile.stats.runsStarted + 1,
      },
      updatedAt: now,
    };

    await this.saveStore.saveProfile(updatedProfile);
    await this.saveStore.saveRunSnapshot(run);
    return ok(run);
  }

  public async abandonRun(): Promise<Result<YgoSaveProfile, DomainError>> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    this.activeDuel = null;

    if (!run) {
      return ok(profile);
    }

    const historyEntry: YgoRunHistoryEntry = {
      runId: run.runId,
      starterId: run.starterId,
      actReached: run.act,
      wins: run.wins,
      status: 'abandoned',
      deckSize: run.deckCardIds.length,
      relicsCount: run.relics.length,
      finishedAt: new Date().toISOString(),
    };

    const updatedProfile: YgoSaveProfile = {
      ...profile,
      activeRun: null,
      history: [historyEntry, ...profile.history].slice(0, 100),
      updatedAt: new Date().toISOString(),
    };

    await this.saveStore.saveProfile(updatedProfile);
    return ok(updatedProfile);
  }

  public async selectMapNode(nodeId: string): Promise<
    Result<{ readonly run: YgoExtendedRunState; readonly duel?: YgoDuelView }, DomainError>
  > {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || run.status !== 'active') {
      return fail('Nenhuma run ativa encontrada. Inicie uma nova run primeiro.');
    }
    if (run.draftPacksRemaining > 0) {
      return fail(`Abra seus ${run.draftPacksRemaining} Booster Packs de Draft antes de entrar no mapa!`);
    }
    if (run.pendingReward) {
      return fail('Resgate ou pule a recompensa pendente antes de avançar para o próximo nó.');
    }
    if (run.activeShop) {
      return fail('Saia da Loja atual antes de avançar para outro nó.');
    }
    if (run.activeShrineNodeId) {
      return fail('Conclua sua escolha no Santuário atual antes de avançar.');
    }

    const node = run.mapNodes.find((n) => n.id === nodeId);
    if (!node) {
      return fail(`Nó '${nodeId}' não encontrado no mapa da run.`);
    }
    if (!node.available || node.completed) {
      return fail(`O nó '${node.label}' não está disponível no momento.`);
    }

    if (node.type === 'PACK_SHOP') {
      const shop = await this.buildShopForNode(run, node.id);
      const updatedRun: YgoExtendedRunState = {
        ...run,
        currentNodeId: node.id,
        activeShop: shop,
        updatedAt: new Date().toISOString(),
      };
      await this.persistRun(profile, updatedRun);
      return ok({ run: updatedRun });
    }

    if (node.type === 'SHRINE') {
      const updatedRun: YgoExtendedRunState = {
        ...run,
        currentNodeId: node.id,
        activeShrineNodeId: node.id,
        updatedAt: new Date().toISOString(),
      };
      await this.persistRun(profile, updatedRun);
      return ok({ run: updatedRun });
    }

    // DUEL / ELITE / BOSS: validar tamanho mínimo do deck
    if (run.deckCardIds.length < run.deckMinSize) {
      return fail(
        `Seu deck possui ${run.deckCardIds.length} cartas, mas o modo atual exige no mínimo ${run.deckMinSize} cartas. Edite seu deck ou abra Boosters.`,
      );
    }

    const duelSession = await this.createRunDuelSession(run, node);
    this.activeDuel = duelSession;

    const updatedRun: YgoExtendedRunState = {
      ...run,
      currentNodeId: node.id,
      activeDuelNodeId: node.id,
      updatedAt: new Date().toISOString(),
    };
    await this.persistRun(profile, updatedRun);

    return ok({
      run: updatedRun,
      duel: this.buildDuelView(duelSession),
    });
  }

  public async openBooster(input: {
    readonly packId: string;
    readonly source?: 'auto' | 'draft' | 'reward' | 'shop' | 'collection';
    readonly autoAddToDeck?: boolean;
  }): Promise<Result<{ readonly result: YgoBoosterOpenResult; readonly run: YgoExtendedRunState | null }, DomainError>> {
    const pack = YGO_BOOSTER_PACKS.find((p) => p.id === input.packId);
    if (!pack) {
      return fail(`Booster Pack '${input.packId}' não encontrado.`);
    }

    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    const pool = await this.loadCardPool();
    if (pool.length === 0) {
      return fail('Catálogo de cartas indisponível para gerar Booster Pack.');
    }

    const source = input.source ?? 'auto';
    let isFreeDraft = false;
    let isFreeReward = false;
    let costDp = pack.priceDp;

    const hasVip = Boolean(run?.relics.some((r) => r.id === 'merchant_vip'));
    if (hasVip) {
      costDp = Math.floor(costDp * 0.8);
    }

    if (source === 'draft' || (source === 'auto' && run && run.draftPacksRemaining > 0)) {
      if (!run || run.draftPacksRemaining <= 0) {
        return fail('Nenhum Booster Pack de Draft disponível.');
      }
      isFreeDraft = true;
      costDp = 0;
    } else if (
      source === 'reward' ||
      (source === 'auto' && run?.pendingReward?.freeBoosterPackId && !run.pendingReward.boosterClaimed)
    ) {
      if (!run?.pendingReward?.freeBoosterPackId || run.pendingReward.boosterClaimed) {
        return fail('Nenhum Booster Pack de recompensa pendente.');
      }
      isFreeReward = true;
      costDp = 0;
    } else if (run) {
      if (run.dp < costDp) {
        return fail(`DP insuficiente: precisa de ${costDp} DP (saldo atual: ${run.dp} DP).`);
      }
    }

    const luckyFoil = Boolean(run?.relics.some((r) => r.id === 'lucky_foil'));
    const rng = createRng(`${run?.seed ?? 'free'}:pack:${pack.id}:${Date.now()}:${this.rollCounter++}`);
    const existingCollection = new Set<number>(profile.collectionCardIds);
    const pulledCards = this.rollBoosterCards(pack, pool, existingCollection, luckyFoil, rng);

    const newGlobalCollection = new Set<number>(profile.collectionCardIds);
    for (const item of pulledCards) {
      newGlobalCollection.add(item.card.id);
    }

    let updatedRun: YgoExtendedRunState | null = run;
    if (run) {
      const nextRunCollection = new Set<number>(run.collectionCardIds);
      const nextMainDeck = [...run.deckCardIds];
      const nextExtraDeck = [...run.extraDeckCardIds];
      const shouldAddToDeck = input.autoAddToDeck ?? isFreeDraft;

      for (const item of pulledCards) {
        nextRunCollection.add(item.card.id);
        if (shouldAddToDeck) {
          if (item.card.isExtraDeck) {
            const count = nextExtraDeck.filter((id) => id === item.card.id).length;
            if (count < 3 && nextExtraDeck.length < 15) nextExtraDeck.push(item.card.id);
          } else {
            const count = nextMainDeck.filter((id) => id === item.card.id).length;
            if (count < 3 && nextMainDeck.length < 60) nextMainDeck.push(item.card.id);
          }
        }
      }

      let pendingReward = run.pendingReward;
      if (isFreeReward && pendingReward) {
        pendingReward = { ...pendingReward, boosterClaimed: true };
        if (this.isRewardFullySettled(pendingReward)) {
          pendingReward = null;
        }
      }

      updatedRun = {
        ...run,
        dp: Math.max(0, run.dp - costDp),
        draftPacksRemaining: isFreeDraft ? Math.max(0, run.draftPacksRemaining - 1) : run.draftPacksRemaining,
        deckCardIds: nextMainDeck,
        extraDeckCardIds: nextExtraDeck,
        collectionCardIds: [...nextRunCollection],
        pendingReward,
        updatedAt: new Date().toISOString(),
      };
    }

    const updatedProfile: YgoSaveProfile = {
      ...profile,
      activeRun: updatedRun,
      collectionCardIds: [...newGlobalCollection],
      stats: {
        ...profile.stats,
        boostersOpened: profile.stats.boostersOpened + 1,
      },
      updatedAt: new Date().toISOString(),
    };

    await this.saveStore.saveProfile(updatedProfile);
    if (updatedRun) {
      await this.saveStore.saveRunSnapshot(updatedRun);
    }

    return ok({
      result: {
        pack,
        cards: pulledCards,
        remainingDp: updatedRun?.dp ?? 0,
        draftPacksRemaining: updatedRun?.draftPacksRemaining ?? 0,
      },
      run: updatedRun,
    });
  }

  public async shopAction(
    input:
      | { readonly action: 'buy_card'; readonly offerId: string }
      | { readonly action: 'buy_pack'; readonly packId: string; readonly autoAddToDeck?: boolean }
      | { readonly action: 'remove_card'; readonly cardId: number }
      | { readonly action: 'leave' },
  ): Promise<Result<{ readonly run: YgoExtendedRunState; readonly boosterResult?: YgoBoosterOpenResult }, DomainError>> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || !run.activeShop) {
      return fail('Você não está em um nó de Loja ativo.');
    }

    const shop = run.activeShop;

    if (input.action === 'leave') {
      const updatedRun = this.completeNodeOnMap(
        { ...run, activeShop: null },
        shop.nodeId,
      );
      await this.persistRun(profile, updatedRun);
      return ok({ run: updatedRun });
    }

    if (input.action === 'buy_pack') {
      const opened = await this.openBooster({
        packId: input.packId,
        source: 'shop',
        autoAddToDeck: input.autoAddToDeck ?? false,
      });
      if (!opened.ok) return opened;
      if (!opened.value.run) return fail('Run não encontrada após compra do booster.');
      return ok({
        run: opened.value.run,
        boosterResult: opened.value.result,
      });
    }

    if (input.action === 'buy_card') {
      const offer = shop.singleCards.find((o) => o.offerId === input.offerId);
      if (!offer) return fail('Oferta de carta não encontrada na Loja.');
      if (offer.sold) return fail('Esta carta já foi comprada.');
      if (run.dp < offer.priceDp) {
        return fail(`DP insuficiente: precisa de ${offer.priceDp} DP (saldo: ${run.dp} DP).`);
      }

      const cardRes = await this.database.getCardById(offer.cardId, { allowRemote: false });
      const isExtra = cardRes.ok ? cardRes.value.isExtraDeck : false;
      const nextMain = [...run.deckCardIds];
      const nextExtra = [...run.extraDeckCardIds];
      if (isExtra) {
        if (nextExtra.length < 15) nextExtra.push(offer.cardId);
      } else if (nextMain.length < 60) {
        nextMain.push(offer.cardId);
      }

      const nextShop: YgoShopState = {
        ...shop,
        singleCards: shop.singleCards.map((o) =>
          o.offerId === offer.offerId ? { ...o, sold: true } : o,
        ),
      };
      const nextRunCol = new Set<number>([...run.collectionCardIds, offer.cardId]);
      const nextGlobalCol = new Set<number>([...profile.collectionCardIds, offer.cardId]);

      const updatedRun: YgoExtendedRunState = {
        ...run,
        dp: run.dp - offer.priceDp,
        deckCardIds: nextMain,
        extraDeckCardIds: nextExtra,
        collectionCardIds: [...nextRunCol],
        activeShop: nextShop,
        updatedAt: new Date().toISOString(),
      };
      await this.persistRun(
        { ...profile, collectionCardIds: [...nextGlobalCol] },
        updatedRun,
      );
      return ok({ run: updatedRun });
    }

    // remove_card
    if (run.dp < shop.removeCardPriceDp) {
      return fail(`DP insuficiente para remoção de carta (${shop.removeCardPriceDp} DP).`);
    }
    const idx = run.deckCardIds.indexOf(input.cardId);
    if (idx === -1) {
      return fail('Carta não encontrada no Main Deck atual.');
    }
    if (run.deckCardIds.length <= run.deckMinSize) {
      return fail(`Não é possível reduzir o deck abaixo do mínimo de ${run.deckMinSize} cartas.`);
    }

    const nextDeck = [...run.deckCardIds];
    nextDeck.splice(idx, 1);

    const updatedRun: YgoExtendedRunState = {
      ...run,
      dp: run.dp - shop.removeCardPriceDp,
      deckCardIds: nextDeck,
      activeShop: {
        ...shop,
        removedCount: shop.removedCount + 1,
        removeCardPriceDp: shop.removeCardPriceDp + 25,
      },
      updatedAt: new Date().toISOString(),
    };
    await this.persistRun(profile, updatedRun);
    return ok({ run: updatedRun });
  }

  public async shrineAction(
    input:
      | { readonly action: 'heal' }
      | { readonly action: 'foil'; readonly cardId: number }
      | { readonly action: 'duplicate'; readonly cardId: number },
  ): Promise<Result<YgoExtendedRunState, DomainError>> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || !run.activeShrineNodeId) {
      return fail('Nenhum Santuário ativo no momento.');
    }

    const shrineNodeId = run.activeShrineNodeId;
    let nextRun: YgoExtendedRunState = { ...run, activeShrineNodeId: null };

    if (input.action === 'heal') {
      const hasBlessing = run.relics.some((r) => r.id === 'shrine_blessing');
      const pct = hasBlessing ? 0.45 : 0.30;
      const healAmount = Math.round(run.maxLp * pct);
      nextRun = {
        ...nextRun,
        lp: Math.min(run.maxLp, run.lp + healAmount),
      };
    } else if (input.action === 'foil') {
      const owns =
        run.deckCardIds.includes(input.cardId) ||
        run.extraDeckCardIds.includes(input.cardId);
      if (!owns) {
        return fail('Escolha uma carta presente no seu deck para evoluir para Foil.');
      }
      const nextFoil = new Set<number>([...run.foiledCardIds, input.cardId]);
      nextRun = {
        ...nextRun,
        foiledCardIds: [...nextFoil],
        dp: run.dp + 100, // bônus de prestígio por evoluir carta para Foil
      };
    } else {
      // duplicate
      const inMain = run.deckCardIds.includes(input.cardId);
      const inExtra = run.extraDeckCardIds.includes(input.cardId);
      if (!inMain && !inExtra) {
        return fail('Escolha uma carta do seu deck para duplicar.');
      }
      if (inMain) {
        const copies = run.deckCardIds.filter((id) => id === input.cardId).length;
        if (copies >= 3) return fail('Esta carta já atingiu o limite máximo de 3 cópias no deck.');
        nextRun = { ...nextRun, deckCardIds: [...run.deckCardIds, input.cardId] };
      } else {
        const copies = run.extraDeckCardIds.filter((id) => id === input.cardId).length;
        if (copies >= 3) return fail('Esta carta já atingiu o limite máximo de 3 cópias no Extra Deck.');
        nextRun = { ...nextRun, extraDeckCardIds: [...run.extraDeckCardIds, input.cardId] };
      }
    }

    nextRun = this.completeNodeOnMap(nextRun, shrineNodeId);
    await this.persistRun(profile, nextRun);
    return ok(nextRun);
  }

  public async claimReward(input: {
    readonly cardId?: number;
    readonly relicId?: string;
    readonly openBooster?: boolean;
    readonly skip?: boolean;
  }): Promise<Result<{ readonly run: YgoExtendedRunState; readonly boosterResult?: YgoBoosterOpenResult }, DomainError>> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || !run.pendingReward) {
      return fail('Nenhuma recompensa pendente para resgatar.');
    }

    const reward = run.pendingReward;

    if (input.skip) {
      const cleared: YgoExtendedRunState = {
        ...run,
        pendingReward: null,
        updatedAt: new Date().toISOString(),
      };
      await this.persistRun(profile, cleared);
      return ok({ run: cleared });
    }

    if (input.openBooster) {
      if (!reward.freeBoosterPackId || reward.boosterClaimed) {
        return fail('Booster de recompensa já resgatado ou indisponível.');
      }
      const opened = await this.openBooster({
        packId: reward.freeBoosterPackId,
        source: 'reward',
        autoAddToDeck: false,
      });
      if (!opened.ok) return opened;
      if (!opened.value.run) return fail('Falha ao atualizar run após abrir booster de recompensa.');
      return ok({ run: opened.value.run, boosterResult: opened.value.result });
    }

    let nextReward: YgoPendingReward = { ...reward };
    let nextDeck = [...run.deckCardIds];
    let nextExtra = [...run.extraDeckCardIds];
    let nextRelics = [...run.relics];
    const nextRunCol = new Set<number>(run.collectionCardIds);
    const nextGlobalCol = new Set<number>(profile.collectionCardIds);

    if (input.cardId !== undefined) {
      if (reward.cardClaimed) return fail('Carta de recompensa já foi escolhida.');
      if (!reward.cardChoices.includes(input.cardId)) {
        return fail('Carta não faz parte das opções de recompensa deste duelo.');
      }
      const cardRes = await this.database.getCardById(input.cardId, { allowRemote: false });
      const isExtra = cardRes.ok ? cardRes.value.isExtraDeck : false;
      if (isExtra) {
        if (nextExtra.length < 15) nextExtra.push(input.cardId);
      } else if (nextDeck.length < 60) {
        nextDeck.push(input.cardId);
      }
      nextRunCol.add(input.cardId);
      nextGlobalCol.add(input.cardId);
      nextReward = { ...nextReward, cardClaimed: true };
    }

    if (input.relicId !== undefined) {
      if (reward.relicClaimed) return fail('Relíquia de recompensa já foi escolhida.');
      const chosen = reward.relicChoices.find((r) => r.id === input.relicId);
      if (!chosen) {
        return fail('Relíquia não faz parte das opções disponíveis.');
      }
      if (!nextRelics.some((r) => r.id === chosen.id)) {
        nextRelics.push(chosen);
      }
      nextReward = { ...nextReward, relicClaimed: true };
    }

    const updatedRun: YgoExtendedRunState = {
      ...run,
      deckCardIds: nextDeck,
      extraDeckCardIds: nextExtra,
      relics: nextRelics,
      collectionCardIds: [...nextRunCol],
      pendingReward: this.isRewardFullySettled(nextReward) ? null : nextReward,
      updatedAt: new Date().toISOString(),
    };

    await this.persistRun(
      { ...profile, collectionCardIds: [...nextGlobalCol] },
      updatedRun,
    );
    return ok({ run: updatedRun });
  }

  public async updateRunDeck(input: {
    readonly deckCardIds: readonly number[];
    readonly extraDeckCardIds: readonly number[];
    readonly deckMinSize?: 20 | 40;
  }): Promise<Result<YgoExtendedRunState, DomainError>> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || run.status !== 'active') {
      return fail('Nenhuma run ativa para editar o deck.');
    }

    const minSize: 20 | 40 = input.deckMinSize === 40 ? 40 : input.deckMinSize === 20 ? 20 : run.deckMinSize;
    if (input.deckCardIds.length < minSize || input.deckCardIds.length > 60) {
      return fail(`O Main Deck deve conter entre ${minSize} e 60 cartas (enviadas: ${input.deckCardIds.length}).`);
    }
    if (input.extraDeckCardIds.length > 15) {
      return fail(`O Extra Deck suporta no máximo 15 cartas (enviadas: ${input.extraDeckCardIds.length}).`);
    }

    // Validar máximo de 3 cópias por carta
    const counts = new Map<number, number>();
    for (const id of [...input.deckCardIds, ...input.extraDeckCardIds]) {
      if (!Number.isInteger(id) || id <= 0) {
        return fail('ID de carta inválido no deck.');
      }
      const nextCount = (counts.get(id) ?? 0) + 1;
      if (nextCount > 3) {
        return fail(`Limite máximo de 3 cópias excedido para a carta #${id}.`);
      }
      counts.set(id, nextCount);
    }

    // Garantir que todas as cartas pertencem à coleção/run do jogador
    const allowed = new Set<number>([...run.collectionCardIds, ...profile.collectionCardIds]);
    for (const id of counts.keys()) {
      if (!allowed.has(id)) {
        return fail(`Carta #${id} ainda não foi desbloqueada nesta run/coleção.`);
      }
    }

    const updatedRun: YgoExtendedRunState = {
      ...run,
      deckMinSize: minSize,
      deckCardIds: [...input.deckCardIds],
      extraDeckCardIds: [...input.extraDeckCardIds],
      updatedAt: new Date().toISOString(),
    };
    await this.persistRun(profile, updatedRun);
    return ok(updatedRun);
  }

  public async startFreeDuel(input: {
    readonly playerDeckIds: readonly number[];
    readonly playerExtraDeckIds?: readonly number[];
    readonly opponentTheme: YgoAiTheme;
    readonly difficulty?: YgoAiDifficulty;
    readonly playerName?: string;
    readonly relicIds?: readonly string[];
  }): Promise<Result<YgoDuelView, DomainError>> {
    if (input.playerDeckIds.length < 15 || input.playerDeckIds.length > 60) {
      return fail('O deck do Duelo Livre deve ter entre 15 e 60 cartas.');
    }

    const pool = await this.loadCardPool();
    const cardMap = await this.buildCardMap(pool, [
      ...input.playerDeckIds,
      ...(input.playerExtraDeckIds ?? []),
    ]);

    const difficulty: YgoAiDifficulty = input.difficulty ?? 'Duelist';
    const aiDeck = buildAiThemedDeck(input.opponentTheme, pool, {
      deckSize: Math.min(40, Math.max(20, input.playerDeckIds.length)),
      difficulty,
    });

    const engine = new YgoDuelEngine({
      duelId: `free_${Date.now()}`,
      playerName: input.playerName?.trim() || 'Duelista',
      aiName: aiDeck.duelistName,
      playerDeckIds: input.playerDeckIds,
      playerExtraDeckIds: input.playerExtraDeckIds ?? [],
      aiDeckIds: aiDeck.mainDeck,
      aiExtraDeckIds: aiDeck.extraDeck,
      cardRegistry: cardMap,
      playerRelicIds: input.relicIds ?? [],
      seed: Date.now() & 0xffffffff,
    });

    this.activeDuel = {
      mode: 'free',
      nodeId: null,
      nodeType: null,
      opponentTitle: aiDeck.title,
      opponentQuote: aiDeck.introQuote,
      opponentDifficulty: difficulty,
      opponentTheme: input.opponentTheme,
      engine,
      cardMap,
      settled: false,
    };

    return ok(this.buildDuelView(this.activeDuel));
  }

  public async getActiveDuel(): Promise<YgoDuelView | null> {
    if (!this.activeDuel) return null;
    return this.buildDuelView(this.activeDuel);
  }

  public async dispatchDuelAction(action: YgoDuelAction): Promise<
    Result<{ readonly duel: YgoDuelView; readonly run: YgoExtendedRunState | null }, DomainError>
  > {
    const session = this.activeDuel;
    if (!session) {
      return fail('Nenhum duelo em andamento.');
    }

    const res = session.engine.dispatch(action);
    if (!res.ok) {
      return res;
    }

    // Automatizar resposta ou turno da IA enquanto não estiver aguardando decisão do jogador
    this.stepAiIfNeeded(session);

    let updatedRun: YgoExtendedRunState | null = null;
    const state = session.engine.getState();

    if (state.winner && session.mode === 'run' && !session.settled) {
      session.settled = true;
      updatedRun = await this.settleCompletedRunDuel(session);
    } else if (session.mode === 'run') {
      updatedRun = await this.getActiveRun();
    }

    return ok({
      duel: this.buildDuelView(session),
      run: updatedRun,
    });
  }

  /* ================= HELPERS INTERNOS ================= */

  private stepAiIfNeeded(session: ActiveDuelSession): void {
    let guard = 0;
    while (guard < 6) {
      const st = session.engine.getState();
      if (st.winner) break;

      if (st.pendingWindow) {
        if (st.pendingWindow.responder === 'ai') {
          const aiResp = decideAiChainResponse(session.engine, session.opponentDifficulty, 'ai');
          session.engine.dispatch(aiResp);
          guard += 1;
          continue;
        }
        // Aguardando resposta do jogador humano
        break;
      }

      if (st.activePlayer === 'ai') {
        const turnResult = playAiTurn(session.engine, session.opponentDifficulty, 'ai', 35);
        guard += 1;
        if (turnResult.pausedForOpponentResponse) {
          break;
        }
        continue;
      }

      break;
    }
  }

  private async settleCompletedRunDuel(session: ActiveDuelSession): Promise<YgoExtendedRunState | null> {
    const profile = await this.saveStore.loadProfile();
    const run = profile.activeRun;
    if (!run || !session.nodeId || !session.nodeType) return run;

    const duelState = session.engine.getState();
    const playerWon = duelState.winner === 'player';

    if (!playerWon) {
      const failedRun: YgoExtendedRunState = {
        ...run,
        lp: 0,
        status: 'defeat',
        activeDuelNodeId: null,
        updatedAt: new Date().toISOString(),
      };
      const entry: YgoRunHistoryEntry = {
        runId: run.runId,
        starterId: run.starterId,
        actReached: run.act,
        wins: run.wins,
        status: 'defeat',
        deckSize: run.deckCardIds.length,
        relicsCount: run.relics.length,
        finishedAt: new Date().toISOString(),
      };
      await this.saveStore.saveRunSnapshot(failedRun);
      await this.saveStore.saveProfile({
        ...profile,
        activeRun: null,
        stats: {
          ...profile.stats,
          duelsLost: profile.stats.duelsLost + 1,
        },
        history: [entry, ...profile.history].slice(0, 100),
        updatedAt: new Date().toISOString(),
      });
      return failedRun;
    }

    // Vitória no duelo!
    const hasMagnet = run.relics.some((r) => r.id === 'star_chip_magnet');
    const hasShield = run.relics.some((r) => r.id === 'duelist_shield');
    const hasScavenge = run.relics.some((r) => r.id === 'tactical_scavenge');

    const baseDp =
      session.nodeType === 'BOSS'
        ? 260 + run.act * 60
        : session.nodeType === 'ELITE'
          ? 160 + run.act * 30
          : 90 + run.act * 20;
    const dpAwarded = hasMagnet ? Math.round(baseDp * 1.35) : baseDp;

    const survivingLp = Math.max(500, Math.min(run.maxLp, duelState.players.player.lp));
    const nextLp = Math.min(run.maxLp, survivingLp + (hasShield ? 500 : 0));

    const pool = await this.loadCardPool();
    const rng = createRng(`${run.seed}:reward:${session.nodeId}:${this.rollCounter++}`);
    const cardChoiceCount = hasScavenge ? 4 : 3;
    const cardChoices = this.pickDistinctCards(pool, cardChoiceCount, rng).map((c) => c.id);

    const ownedRelicIds = new Set(run.relics.map((r) => r.id));
    const availableRelics = YGO_RELICS_CATALOG.filter((r) => !ownedRelicIds.has(r.id));
    const relicChoices =
      session.nodeType === 'ELITE' || session.nodeType === 'BOSS'
        ? this.pickDistinctItems(availableRelics, 3, rng)
        : [];

    const freeBoosterPackId =
      session.nodeType === 'ELITE' || session.nodeType === 'BOSS'
        ? 'ultra_vault'
        : 'legend_of_cyberdeck';

    const pendingReward: YgoPendingReward = {
      nodeId: session.nodeId,
      nodeType: session.nodeType,
      dpAwarded,
      cardChoices,
      relicChoices,
      freeBoosterPackId,
      cardClaimed: session.nodeType !== 'DUEL',
      relicClaimed: relicChoices.length === 0,
      boosterClaimed: false,
    };

    const isFinalBossVictory = session.nodeType === 'BOSS' && run.act === 3;
    const nextAct: 1 | 2 | 3 =
      session.nodeType === 'BOSS' && run.act < 3 ? ((run.act + 1) as 1 | 2 | 3) : run.act;

    let updatedRun = this.completeNodeOnMap(
      {
        ...run,
        act: nextAct,
        lp: session.nodeType === 'BOSS' ? run.maxLp : nextLp, // Recuperação total ao trocar de Ato
        dp: run.dp + dpAwarded,
        wins: run.wins + 1,
        activeDuelNodeId: null,
        pendingReward: isFinalBossVictory ? null : pendingReward,
        status: isFinalBossVictory ? 'victory' : 'active',
        updatedAt: new Date().toISOString(),
      },
      session.nodeId,
    );

    if (isFinalBossVictory) {
      const entry: YgoRunHistoryEntry = {
        runId: updatedRun.runId,
        starterId: updatedRun.starterId,
        actReached: 3,
        wins: updatedRun.wins,
        status: 'victory',
        deckSize: updatedRun.deckCardIds.length,
        relicsCount: updatedRun.relics.length,
        finishedAt: new Date().toISOString(),
      };
      await this.saveStore.saveRunSnapshot(updatedRun);
      await this.saveStore.saveProfile({
        ...profile,
        activeRun: null,
        stats: {
          ...profile.stats,
          runsWon: profile.stats.runsWon + 1,
          duelsWon: profile.stats.duelsWon + 1,
          totalDpEarned: profile.stats.totalDpEarned + dpAwarded,
        },
        history: [entry, ...profile.history].slice(0, 100),
        updatedAt: new Date().toISOString(),
      });
      return updatedRun;
    }

    await this.saveStore.saveRunSnapshot(updatedRun);
    await this.saveStore.saveProfile({
      ...profile,
      activeRun: updatedRun,
      stats: {
        ...profile.stats,
        duelsWon: profile.stats.duelsWon + 1,
        totalDpEarned: profile.stats.totalDpEarned + dpAwarded,
      },
      updatedAt: new Date().toISOString(),
    });
    return updatedRun;
  }

  private async createRunDuelSession(
    run: YgoExtendedRunState,
    node: YgoMapNode,
  ): Promise<ActiveDuelSession> {
    const pool = await this.loadCardPool();
    const theme = (node.opponentArchetype as YgoAiTheme | undefined) ?? 'Dragon';

    let difficulty: YgoAiDifficulty = 'Duelist';
    let bossSkill: string | undefined;
    let aiRelicIds: readonly string[] = [];
    let aiLp = 6000 + node.act * 800;

    if (node.type === 'DUEL') {
      difficulty = node.act === 1 ? 'Novice' : node.act === 2 ? 'Duelist' : 'Elite';
    } else if (node.type === 'ELITE') {
      difficulty = node.act === 1 ? 'Duelist' : 'Elite';
      aiLp = 7500 + node.act * 500;
      aiRelicIds = ['cyber_overclock'];
    } else {
      difficulty = 'Boss';
      const boss = YGO_ACT_BOSSES.find((b) => b.act === node.act) ?? YGO_ACT_BOSSES[0]!;
      bossSkill = `${boss.skillName}: ${boss.skillDescription}`;
      aiRelicIds = boss.relicIds;
      aiLp = boss.lp;
    }

    const aiDeck = buildAiThemedDeck(theme, pool, {
      deckSize: run.deckMinSize,
      difficulty,
    });

    const cardMap = await this.buildCardMap(pool, [
      ...run.deckCardIds,
      ...run.extraDeckCardIds,
      ...aiDeck.mainDeck,
      ...aiDeck.extraDeck,
    ]);

    const engine = new YgoDuelEngine({
      duelId: `duel_${run.runId}_${node.id}_${Date.now()}`,
      playerName: 'CyberDuelist',
      aiName: node.opponentName ?? aiDeck.duelistName,
      playerDeckIds: run.deckCardIds,
      playerExtraDeckIds: run.extraDeckCardIds,
      aiDeckIds: aiDeck.mainDeck,
      aiExtraDeckIds: aiDeck.extraDeck,
      cardRegistry: cardMap,
      playerLp: run.lp,
      aiLp,
      playerRelicIds: run.relics.map((r) => r.id),
      aiRelicIds,
      seed: hashSeed(`${run.seed}:${node.id}:${this.rollCounter++}`),
    });

    return {
      mode: 'run',
      nodeId: node.id,
      nodeType: node.type === 'BOSS' ? 'BOSS' : node.type === 'ELITE' ? 'ELITE' : 'DUEL',
      opponentTitle: node.type === 'BOSS' ? `CHEFE ATO ${node.act}` : aiDeck.title,
      opponentQuote: aiDeck.introQuote,
      opponentDifficulty: difficulty,
      opponentTheme: theme,
      bossSkill,
      engine,
      cardMap,
      settled: false,
    };
  }

  private async buildShopForNode(run: YgoExtendedRunState, nodeId: string): Promise<YgoShopState> {
    const pool = await this.loadCardPool();
    const rng = createRng(`${run.seed}:shop:${nodeId}`);
    const hasVip = run.relics.some((r) => r.id === 'merchant_vip');
    const mult = hasVip ? 0.8 : 1;

    const picked = this.pickDistinctCards(pool, 4, rng);
    const singleCards: YgoShopOfferCard[] = picked.map((card, i) => {
      const basePrice =
        card.rarity === 'Secret Rare'
          ? 220
          : card.rarity === 'Ultra Rare'
            ? 170
            : card.rarity === 'Super Rare'
              ? 120
              : card.rarity === 'Rare'
                ? 85
                : 60;
      return {
        offerId: `offer-${i + 1}-${card.id}`,
        cardId: card.id,
        priceDp: Math.round(basePrice * mult),
        sold: false,
      };
    });

    return {
      nodeId,
      packs: YGO_BOOSTER_PACKS.map((p) => ({
        packId: p.id,
        priceDp: Math.round(p.priceDp * mult),
      })),
      singleCards,
      removeCardPriceDp: Math.round(75 * mult),
      removedCount: 0,
    };
  }

  private completeNodeOnMap(run: YgoExtendedRunState, completedNodeId: string): YgoExtendedRunState {
    const completedNode = run.mapNodes.find((n) => n.id === completedNodeId);
    if (!completedNode) return run;

    const nextUnlockSet = new Set(completedNode.nextIds);
    const updatedNodes = run.mapNodes.map((n): YgoMapNode => {
      if (n.id === completedNodeId) {
        return { ...n, completed: true, available: false };
      }
      // Bloquear nós irmãos na mesma linha do mesmo ato (escolha de ramo estilo Slay the Spire)
      if (n.act === completedNode.act && n.row === completedNode.row && !n.completed) {
        return { ...n, available: false };
      }
      if (nextUnlockSet.has(n.id) && !n.completed) {
        return { ...n, available: true };
      }
      return n;
    });

    return {
      ...run,
      mapNodes: updatedNodes,
      updatedAt: new Date().toISOString(),
    };
  }

  private isRewardFullySettled(reward: YgoPendingReward): boolean {
    const cardsDone = reward.cardClaimed || reward.cardChoices.length === 0;
    const relicsDone = reward.relicClaimed || reward.relicChoices.length === 0;
    const boosterDone = reward.boosterClaimed || !reward.freeBoosterPackId;
    return cardsDone && relicsDone && boosterDone;
  }

  private rollBoosterCards(
    pack: YgoBoosterPackDef,
    pool: readonly YgoCard[],
    existingCollection: ReadonlySet<number>,
    luckyFoil: boolean,
    rng: () => number,
  ): YgoPulledBoosterCard[] {
    const themedPool = pool.filter((c) => {
      if (!pack.preferredRaces && !pack.preferredKeywords) return true;
      const raceHit = pack.preferredRaces?.some((r) => c.race.toLowerCase() === r.toLowerCase()) ?? false;
      const text = `${c.name} ${c.archetype ?? ''} ${c.desc}`.toLowerCase();
      const kwHit = pack.preferredKeywords?.some((kw) => text.includes(kw)) ?? false;
      return raceHit || kwHit;
    });

    const pulled: YgoPulledBoosterCard[] = [];
    const seenInPack = new Set<number>();

    for (let slot = 0; slot < pack.cardsPerPack; slot += 1) {
      const rarity = rollBoosterSlotRarity(slot, pack.tier, luckyFoil, rng);
      const useThemed = themedPool.length >= 5 && rng() < 0.72;
      const sourcePool = useThemed ? themedPool : pool;

      // Priorizar cartas com raridade compatível; fallback para qualquer carta do pool
      let candidates = sourcePool.filter((c) => c.rarity === rarity && !seenInPack.has(c.id));
      if (candidates.length === 0) {
        candidates = pool.filter((c) => c.rarity === rarity && !seenInPack.has(c.id));
      }
      if (candidates.length === 0) {
        candidates = sourcePool.filter((c) => !seenInPack.has(c.id));
      }
      if (candidates.length === 0) {
        candidates = [...pool];
      }

      const chosen = candidates[Math.floor(rng() * candidates.length)] ?? pool[0]!;
      seenInPack.add(chosen.id);
      pulled.push({
        card: chosen,
        pulledRarity: rarity,
        isNewToCollection: !existingCollection.has(chosen.id),
      });
    }

    return pulled;
  }

  private async loadCardPool(): Promise<readonly YgoCard[]> {
    const res = await this.database.searchCards({ limit: 500, offset: 0, syncRemote: false });
    return res.ok ? res.value.cards : [];
  }

  private async buildCardMap(
    pool: readonly YgoCard[],
    extraIds: readonly number[],
  ): Promise<Map<number, YgoCard>> {
    const map = new Map<number, YgoCard>();
    for (const c of pool) map.set(c.id, c);

    for (const id of new Set(extraIds)) {
      if (map.has(id)) continue;
      const fetched = await this.database.getCardById(id, { allowRemote: false });
      if (fetched.ok) {
        map.set(fetched.value.id, fetched.value);
      }
    }
    return map;
  }

  private buildDuelView(session: ActiveDuelSession): YgoDuelView {
    const state = session.engine.getState();
    const cardsRecord: Record<string, YgoCard> = {};
    for (const [id, card] of session.cardMap.entries()) {
      cardsRecord[String(id)] = card;
    }

    return {
      mode: session.mode,
      nodeId: session.nodeId,
      opponentTitle: session.opponentTitle,
      opponentQuote: session.opponentQuote,
      opponentDifficulty: session.opponentDifficulty,
      opponentTheme: session.opponentTheme,
      ...(session.bossSkill ? { bossSkill: session.bossSkill } : {}),
      state,
      availableExtraSummons: session.engine.getAvailableExtraSummons('player'),
      eligibleChainResponseIds: session.engine
        .getEligibleChainResponses('player')
        .map((c) => c.instanceId),
      cards: cardsRecord,
    };
  }

  private pickDistinctCards(pool: readonly YgoCard[], count: number, rng: () => number): YgoCard[] {
    const filtered = pool.filter((c) => !c.name.toLowerCase().includes('forbidden one'));
    return this.pickDistinctItems(filtered.length >= count ? filtered : pool, count, rng);
  }

  private pickDistinctItems<T>(items: readonly T[], count: number, rng: () => number): T[] {
    const copy = [...items];
    const out: T[] = [];
    while (out.length < count && copy.length > 0) {
      const idx = Math.floor(rng() * copy.length);
      const picked = copy.splice(idx, 1)[0];
      if (picked !== undefined) out.push(picked);
    }
    return out;
  }

  private async persistRun(profile: YgoSaveProfile, run: YgoExtendedRunState): Promise<void> {
    await this.saveStore.saveRunSnapshot(run);
    await this.saveStore.saveProfile({
      ...profile,
      activeRun: run,
      updatedAt: new Date().toISOString(),
    });
  }
}
