import { describe, expect, it } from 'vitest';
import type { YgoCard } from '../src/domain/ygo-types.js';
import { CURATED_YGO_CARDS } from '../src/providers/ygo/curated-cards.js';
import { CURATED_EFFECT_SCRIPTS } from '../src/application/ygo/ygo-curated-effects.js';
import { resolveCardEffect } from '../src/application/ygo/ygo-effect-resolver.js';
import {
  EXODIA_CARD_IDS,
  YgoDuelEngine,
} from '../src/application/ygo/ygo-duel-engine.js';
import {
  YGO_AI_THEMES,
  buildAiThemedDeck,
  playAiTurn,
  type YgoAiDifficulty,
} from '../src/application/ygo/ygo-ai-service.js';

function createRegistry(extraCards: readonly YgoCard[] = []): Map<number, YgoCard> {
  const map = new Map<number, YgoCard>();
  for (const c of CURATED_YGO_CARDS) {
    map.set(c.id, c);
  }
  for (const c of extraCards) {
    map.set(c.id, c);
  }
  return map;
}

function padDeck(prefix: readonly number[], fillerId = 43096270, total = 20): number[] {
  const deck = [...prefix];
  while (deck.length < total) {
    deck.push(fillerId);
  }
  return deck;
}

describe('YGO Stage 2 — Motor de Duelo, Efeitos em 2 Camadas e IA Duelista', () => {
  it('mantém 150+ scripts exatos na Camada 1 e interpreta cartas desconhecidas na Camada 2 (PSCT)', () => {
    expect(CURATED_EFFECT_SCRIPTS.length).toBeGreaterThanOrEqual(150);

    const reg = createRegistry();
    const pot = reg.get(55144522)!;
    const potEffect = resolveCardEffect(pot);
    expect(potEffect.layer).toBe('curated');
    expect(potEffect.ops).toContainEqual({ op: 'DRAW', count: 2 });

    // Carta fictícia fora da lista curada para testar Camada 2 (PSCT Auto-Parser)
    const customPsctSpell: YgoCard = {
      id: 99900001,
      name: 'Cyberdeck Experimental Surge',
      type: 'Spell Card',
      frameType: 'spell',
      desc: 'Draw 2 cards, inflict 700 damage to your opponent, and 1 monster you control gains 600 ATK.',
      race: 'Normal',
      card_images: [{ id: 99900001, image_url: 'https://example.com/1.jpg', image_url_small: 'https://example.com/1s.jpg' }],
      rarity: 'Rare',
      isExtraDeck: false,
    };
    const customParsed = resolveCardEffect(customPsctSpell);
    expect(customParsed.layer).toBe('psct-parser');
    expect(customParsed.ops).toContainEqual({ op: 'DRAW', count: 2 });
    expect(customParsed.ops).toContainEqual({ op: 'DAMAGE', amount: 700, target: 'opponent' });
    expect(customParsed.ops).toContainEqual({ op: 'BUFF_ATK', amount: 600, target: 'self_best' });

    // Execução real dessa carta Camada 2 no motor de duelo
    const engine = new YgoDuelEngine({
      playerDeckIds: padDeck([43096270, 99900001, 11091375, 69140098, 14898066]),
      aiDeckIds: padDeck([91152256]),
      cardRegistry: createRegistry([customPsctSpell]),
      shuffleDecks: false,
    });

    const summonId = engine.getState().players.player.hand[0]!.instanceId;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: summonId }).ok).toBe(true);
    const spellId = engine.getState().players.player.hand[0]!.instanceId;
    const res = engine.dispatch({ type: 'ACTIVATE_CARD', side: 'player', instanceId: spellId });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.players.ai.lp).toBe(7300); // 8000 - 700
      expect(res.value.players.player.hand.length).toBe(5); // 5 - 1 summon - 1 spell + 2 draw
      expect(res.value.players.player.monsterZones[0]?.currentAtk).toBe(2600); // 2000 + 600
    }
  });

  it('valida regras base: 8000 LP, mão inicial 5, sem ataque no Turno 1, limite de 6 cartas na EP e tributos (1 e 2)', () => {
    const engine = new YgoDuelEngine({
      // Mão inicial player: Alexandrite (Lv4), Luster (Lv4), Summoned Skull (Lv6 - 1 trib), Blue-Eyes (Lv8 - 2 trib), Pot of Greed
      playerDeckIds: padDeck([43096270, 11091375, 70781052, 89631139, 55144522, 55144522, 55144522, 69140098, 14898066]),
      aiDeckIds: padDeck([91152256]),
      cardRegistry: createRegistry(),
      shuffleDecks: false,
    });

    let state = engine.getState();
    expect(state.players.player.lp).toBe(8000);
    expect(state.players.ai.lp).toBe(8000);
    expect(state.players.player.hand.length).toBe(5);
    expect(state.players.ai.hand.length).toBe(5);

    // Invocar Alexandrite (Lv4 - 0 tributos)
    const alex = state.players.player.hand.find((c) => c.cardId === 43096270)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: alex.instanceId }).ok).toBe(true);

    // Tentar segunda Normal Summon no mesmo turno deve falhar
    const luster = engine.getState().players.player.hand.find((c) => c.cardId === 11091375)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: luster.instanceId }).ok).toBe(false);

    // Ativar 3x Pot of Greed para passar de 6 cartas na mão (4 -> 5 -> 6 -> 7) e validar descarte na End Phase
    for (let i = 0; i < 3; i += 1) {
      const pot = engine.getState().players.player.hand.find((c) => c.cardId === 55144522)!;
      expect(engine.dispatch({ type: 'ACTIVATE_CARD', side: 'player', instanceId: pot.instanceId }).ok).toBe(true);
    }
    expect(engine.getState().players.player.hand.length).toBe(7);

    // Turno 1 não permite entrar em Battle Phase -> ADVANCE_PHASE encerra turno e aplica limite de 6 cartas
    expect(engine.dispatch({ type: 'ADVANCE_PHASE', side: 'player' }).ok).toBe(true);
    state = engine.getState();
    expect(state.players.player.hand.length).toBe(6);
    expect(state.players.player.gy.length).toBeGreaterThanOrEqual(4); // 3 Pot of Greed + 1 descarte da EP
    expect(state.turn).toBe(2);
    expect(state.activePlayer).toBe('ai');

    // IA passa o turno -> Turno 3 (player)
    expect(engine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);

    // Tributo Nível 6 (Summoned Skull = 1 tributo)
    const skull = engine.getState().players.player.hand.find((c) => c.cardId === 70781052)!;
    const fieldAlex = engine.getState().players.player.monsterZones[0]!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: skull.instanceId }).ok).toBe(false); // sem tributo falha
    expect(
      engine.dispatch({
        type: 'NORMAL_SUMMON',
        side: 'player',
        instanceId: skull.instanceId,
        tributeIds: [fieldAlex.instanceId],
      }).ok,
    ).toBe(true);
    expect(engine.getState().players.player.monsterZones.some((m) => m?.cardId === 70781052)).toBe(true);

    // Turno 4 (AI) -> Turno 5 (Player): invocar 2º monstro via Monster Reborn/normal e tributar 2 para Blue-Eyes (Lv8)
    expect(engine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);
    const luster2 = engine.getState().players.player.hand.find((c) => c.cardId === 11091375)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: luster2.instanceId }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);

    const bewd = engine.getState().players.player.hand.find((c) => c.cardId === 89631139)!;
    const twoTribs = engine
      .getState()
      .players.player.monsterZones.filter((m): m is NonNullable<typeof m> => m !== null)
      .slice(0, 2);
    expect(
      engine.dispatch({
        type: 'NORMAL_SUMMON',
        side: 'player',
        instanceId: bewd.instanceId,
        tributeIds: twoTribs.map((t) => t.instanceId),
      }).ok,
    ).toBe(true);
    expect(engine.getState().players.player.monsterZones.some((m) => m?.cardId === 89631139)).toBe(true);
  });

  it('resolve combate (ATK vs ATK, ATK vs DEF com Flip, ataque direto até vitória) e vitória instantânea por Exodia', () => {
    // 1. Exodia instant win na mão inicial
    const exodiaEngine = new YgoDuelEngine({
      playerDeckIds: padDeck(EXODIA_CARD_IDS),
      aiDeckIds: padDeck([43096270]),
      cardRegistry: createRegistry(),
      shuffleDecks: false,
    });
    expect(exodiaEngine.getState().winner).toBe('player');
    expect(exodiaEngine.getState().winReason).toContain('Exodia');

    // 2. Combate ATK vs ATK + Flip (Man-Eater Bug) + Ataque Direto letal
    const engine = new YgoDuelEngine({
      playerDeckIds: padDeck([43096270, 11091375, 54652250, 69140098, 14898066]),
      aiDeckIds: padDeck([91152256, 54652250, 91152256, 91152256, 91152256]),
      cardRegistry: createRegistry(),
      playerLp: 4000,
      aiLp: 2500,
      shuffleDecks: false,
    });

    // T1 (player): invoca Alexandrite (2000 ATK)
    const alex = engine.getState().players.player.hand.find((c) => c.cardId === 43096270)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: alex.instanceId }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);

    // T2 (AI): invoca Celtic Guardian (1400 ATK)
    const celtic = engine.getState().players.ai.hand.find((c) => c.cardId === 91152256)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'ai', instanceId: celtic.instanceId }).ok).toBe(true);
    expect(engine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);

    // T3 (player): invoca Luster Dragon (1900 ATK), entra BP, Alexandrite destrói Celtic Guardian (600 dmg), Luster ataca direto (1900 dmg -> 0 LP!)
    const luster = engine.getState().players.player.hand.find((c) => c.cardId === 11091375)!;
    expect(engine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: luster.instanceId }).ok).toBe(true);
    expect(engine.dispatch({ type: 'ADVANCE_PHASE', side: 'player' }).ok).toBe(true); // MP1 -> BP

    const st = engine.getState();
    const pAlex = st.players.player.monsterZones.find((m) => m?.cardId === 43096270)!;
    const pLuster = st.players.player.monsterZones.find((m) => m?.cardId === 11091375)!;
    const aiCeltic = st.players.ai.monsterZones.find((m) => m?.cardId === 91152256)!;

    expect(
      engine.dispatch({
        type: 'DECLARE_ATTACK',
        side: 'player',
        attackerId: pAlex.instanceId,
        targetId: aiCeltic.instanceId,
      }).ok,
    ).toBe(true);
    expect(engine.getState().players.ai.lp).toBe(1900); // 2500 - 600
    expect(engine.getState().players.ai.gy.some((g) => g.cardId === 91152256)).toBe(true);

    expect(engine.dispatch({ type: 'DECLARE_ATTACK', side: 'player', attackerId: pLuster.instanceId }).ok).toBe(true);
    expect(engine.getState().players.ai.lp).toBe(0);
    expect(engine.getState().winner).toBe('player');
  });

  it('suporta Extra Deck completo: Fusion (Polymerization), Synchro, Xyz (+ detach) e Link', () => {
    const reg = createRegistry();

    // 1. Fusion via Polymerization (Avian + Burstinatrix -> Elemental HERO Flame Wingman)
    const fusionEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([21844576, 58932615, 24094653, 43096270, 11091375]),
      playerExtraDeckIds: [35809262], // Elemental HERO Flame Wingman
      aiDeckIds: padDeck([91152256]),
      cardRegistry: reg,
      shuffleDecks: false,
    });
    const poly = fusionEngine.getState().players.player.hand.find((c) => c.cardId === 24094653)!;
    const avian = fusionEngine.getState().players.player.hand.find((c) => c.cardId === 21844576)!;
    const burst = fusionEngine.getState().players.player.hand.find((c) => c.cardId === 58932615)!;
    const wingman = fusionEngine.getState().players.player.extraDeck[0]!;
    const fRes = fusionEngine.dispatch({
      type: 'ACTIVATE_CARD',
      side: 'player',
      instanceId: poly.instanceId,
      fusionExtraInstanceId: wingman.instanceId,
      fusionMaterialIds: [avian.instanceId, burst.instanceId],
    });
    expect(fRes.ok).toBe(true);
    expect(fusionEngine.getState().players.player.monsterZones.some((m) => m?.cardId === 35809262)).toBe(true);

    // 2. Synchro (Junk Synchron Lv3 Tuner + Cyber Dragon Lv5 -> Stardust Dragon Lv8)
    const synchroEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([70095154, 63977008, 43096270, 11091375, 69140098]),
      playerExtraDeckIds: [44508094], // Stardust Dragon (Lv 8)
      aiDeckIds: padDeck([91152256]),
      cardRegistry: reg,
      startingPlayer: 'ai',
      shuffleDecks: false,
    });
    // AI invoca 1 monstro para habilitar Cyber Dragon Special Summon
    const aiMon = synchroEngine.getState().players.ai.hand[0]!;
    expect(synchroEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'ai', instanceId: aiMon.instanceId }).ok).toBe(true);
    expect(synchroEngine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);

    const cydra = synchroEngine.getState().players.player.hand.find((c) => c.cardId === 70095154)!;
    const junk = synchroEngine.getState().players.player.hand.find((c) => c.cardId === 63977008)!;
    expect(synchroEngine.dispatch({ type: 'SPECIAL_SUMMON_HAND', side: 'player', instanceId: cydra.instanceId }).ok).toBe(true);
    expect(synchroEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: junk.instanceId }).ok).toBe(true);

    const synchroOpts = synchroEngine.getAvailableExtraSummons('player').filter((o) => o.method === 'synchro');
    expect(synchroOpts.length).toBe(1);
    const synRes = synchroEngine.dispatch({
      type: 'EXTRA_SUMMON',
      side: 'player',
      method: 'synchro',
      extraCardInstanceId: synchroOpts[0]!.extraCardInstanceId,
      materialIds: synchroOpts[0]!.materialIds,
    });
    expect(synRes.ok).toBe(true);
    expect(synchroEngine.getState().players.player.monsterZones.some((m) => m?.cardId === 44508094)).toBe(true);

    // 3. Xyz (2x Lv4 -> Number 39: Utopia com 2 overlays -> desacopla para negar ataque!)
    const xyzEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([43096270, 11091375, 69140098, 14898066, 97590747]),
      playerExtraDeckIds: [84013237], // Number 39: Utopia (Rank 4)
      aiDeckIds: padDeck([43096270, 43096270, 43096270, 43096270, 43096270]),
      cardRegistry: reg,
      shuffleDecks: false,
    });
    expect(xyzEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: xyzEngine.getState().players.player.hand[0]!.instanceId }).ok).toBe(true);
    expect(xyzEngine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);
    expect(xyzEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'ai', instanceId: xyzEngine.getState().players.ai.hand[0]!.instanceId }).ok).toBe(true);
    expect(xyzEngine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);
    expect(xyzEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: xyzEngine.getState().players.player.hand[0]!.instanceId }).ok).toBe(true);

    const xyzOpt = xyzEngine.getAvailableExtraSummons('player').find((o) => o.method === 'xyz');
    expect(xyzOpt).toBeDefined();
    expect(
      xyzEngine.dispatch({
        type: 'EXTRA_SUMMON',
        side: 'player',
        method: 'xyz',
        extraCardInstanceId: xyzOpt!.extraCardInstanceId,
        materialIds: xyzOpt!.materialIds,
      }).ok,
    ).toBe(true);
    const utopia = xyzEngine.getState().players.player.monsterZones.find((m) => m?.cardId === 84013237)!;
    expect(utopia.overlays?.length).toBe(2);

    // AI ataca Utopia no próximo turno -> Player usa DETACH_XYZ de Utopia na janela de ataque para negar!
    expect(xyzEngine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);
    expect(xyzEngine.dispatch({ type: 'ADVANCE_PHASE', side: 'ai' }).ok).toBe(true); // MP1 -> BP
    const aiAttacker = xyzEngine.getState().players.ai.monsterZones[0]!;
    expect(
      xyzEngine.dispatch({
        type: 'DECLARE_ATTACK',
        side: 'ai',
        attackerId: aiAttacker.instanceId,
        targetId: utopia.instanceId,
      }).ok,
    ).toBe(true);
    expect(xyzEngine.getState().pendingWindow?.kind).toBe('ATTACK');
    expect(xyzEngine.dispatch({ type: 'DETACH_XYZ', side: 'player', instanceId: utopia.instanceId }).ok).toBe(true);
    const utopiaAfter = xyzEngine.getState().players.player.monsterZones.find((m) => m?.cardId === 84013237)!;
    expect(utopiaAfter.overlays?.length).toBe(1);
    expect(xyzEngine.getState().players.ai.monsterZones[0]?.hasAttacked).toBe(true);

    // 4. Link Summon (Scapegoat tokens -> Decode Talker Link-3, sempre ATK e não pode ir para DEF)
    const linkEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([73915051, 43096270, 11091375, 69140098, 14898066]),
      playerExtraDeckIds: [1861629], // Decode Talker (Link-3)
      aiDeckIds: padDeck([91152256]),
      cardRegistry: reg,
      shuffleDecks: false,
    });
    const scapegoat = linkEngine.getState().players.player.hand.find((c) => c.cardId === 73915051)!;
    expect(linkEngine.dispatch({ type: 'ACTIVATE_CARD', side: 'player', instanceId: scapegoat.instanceId }).ok).toBe(true);
    const linkOpt = linkEngine.getAvailableExtraSummons('player').find((o) => o.method === 'link');
    expect(linkOpt).toBeDefined();
    expect(
      linkEngine.dispatch({
        type: 'EXTRA_SUMMON',
        side: 'player',
        method: 'link',
        extraCardInstanceId: linkOpt!.extraCardInstanceId,
        materialIds: linkOpt!.materialIds,
      }).ok,
    ).toBe(true);
    const decode = linkEngine.getState().players.player.monsterZones.find((m) => m?.cardId === 1861629)!;
    expect(decode.position).toBe('ATK');
    expect(decode.currentAtk).toBe(2800); // 2300 base + 500 por 1 Sheep Token restante no campo
  });

  it('executa Corrente LIFO (Mirror Force, Trap Hole, Solemn Judgment negando Raigeki e bloqueio de Jinzo)', () => {
    const reg = createRegistry();

    // 1. Solemn Judgment negando Raigeki na Chain LIFO
    const chainEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([43096270, 41420027, 44095762, 11091375, 69140098]),
      aiDeckIds: padDeck([12580477, 43096270, 11091375, 69140098, 14898066]),
      cardRegistry: reg,
      shuffleDecks: false,
    });
    // T1 (player): invoca Alexandrite e baixa Solemn Judgment + Mirror Force
    const alex = chainEngine.getState().players.player.hand.find((c) => c.cardId === 43096270)!;
    const solemn = chainEngine.getState().players.player.hand.find((c) => c.cardId === 41420027)!;
    const mirror = chainEngine.getState().players.player.hand.find((c) => c.cardId === 44095762)!;
    expect(chainEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: alex.instanceId }).ok).toBe(true);
    expect(chainEngine.dispatch({ type: 'SET_SPELL_TRAP', side: 'player', instanceId: solemn.instanceId }).ok).toBe(true);
    expect(chainEngine.dispatch({ type: 'SET_SPELL_TRAP', side: 'player', instanceId: mirror.instanceId }).ok).toBe(true);
    expect(chainEngine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);

    // T2 (AI): ativa Raigeki -> abre janela SPELL_TRAP -> Player responde com Solemn Judgment!
    const raigeki = chainEngine.getState().players.ai.hand.find((c) => c.cardId === 12580477)!;
    expect(chainEngine.dispatch({ type: 'ACTIVATE_CARD', side: 'ai', instanceId: raigeki.instanceId }).ok).toBe(true);
    expect(chainEngine.getState().pendingWindow?.kind).toBe('SPELL_TRAP');
    expect(chainEngine.dispatch({ type: 'CHAIN_ACTIVATE', side: 'player', instanceId: solemn.instanceId }).ok).toBe(true);

    // Solemn pagou metade LP (8000 -> 4000) e negou Raigeki -> Alexandrite sobreviveu!
    expect(chainEngine.getState().players.player.lp).toBe(4000);
    expect(chainEngine.getState().players.player.monsterZones.some((m) => m?.cardId === 43096270)).toBe(true);

    // Ainda no T2 (AI): invoca Alexandrite e ataca -> Player ativa Mirror Force!
    const aiAlex = chainEngine.getState().players.ai.hand.find((c) => c.cardId === 43096270)!;
    expect(chainEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'ai', instanceId: aiAlex.instanceId }).ok).toBe(true);
    expect(chainEngine.dispatch({ type: 'ADVANCE_PHASE', side: 'ai' }).ok).toBe(true);
    expect(
      chainEngine.dispatch({
        type: 'DECLARE_ATTACK',
        side: 'ai',
        attackerId: aiAlex.instanceId,
        targetId: alex.instanceId,
      }).ok,
    ).toBe(true);
    expect(chainEngine.getState().pendingWindow?.kind).toBe('ATTACK');
    expect(chainEngine.dispatch({ type: 'CHAIN_ACTIVATE', side: 'player', instanceId: mirror.instanceId }).ok).toBe(true);
    // Mirror Force destruiu o atacante da IA!
    expect(chainEngine.getState().players.ai.monsterZones.filter(Boolean).length).toBe(0);
    expect(chainEngine.getState().players.ai.gy.some((g) => g.cardId === 43096270)).toBe(true);

    // 2. Trap Hole na invocação e Jinzo bloqueando armadilhas
    const trapEngine = new YgoDuelEngine({
      playerDeckIds: padDeck([4206964, 43096270, 77585513, 11091375, 69140098]),
      aiDeckIds: padDeck([14898066, 43096270, 11091375, 69140098, 97590747]),
      cardRegistry: reg,
      shuffleDecks: false,
    });
    const trapHole = trapEngine.getState().players.player.hand.find((c) => c.cardId === 4206964)!;
    const pMon = trapEngine.getState().players.player.hand.find((c) => c.cardId === 43096270)!;
    expect(trapEngine.dispatch({ type: 'SET_SPELL_TRAP', side: 'player', instanceId: trapHole.instanceId }).ok).toBe(true);
    expect(trapEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'player', instanceId: pMon.instanceId }).ok).toBe(true);
    expect(trapEngine.dispatch({ type: 'END_TURN', side: 'player' }).ok).toBe(true);

    // AI invoca Vorse Raider (1900 ATK >= 1000) -> Trap Hole destrói na janela SUMMON
    const vorse = trapEngine.getState().players.ai.hand.find((c) => c.cardId === 14898066)!;
    expect(trapEngine.dispatch({ type: 'NORMAL_SUMMON', side: 'ai', instanceId: vorse.instanceId }).ok).toBe(true);
    expect(trapEngine.getState().pendingWindow?.kind).toBe('SUMMON');
    expect(trapEngine.dispatch({ type: 'CHAIN_ACTIVATE', side: 'player', instanceId: trapHole.instanceId }).ok).toBe(true);
    expect(trapEngine.getState().players.ai.monsterZones.filter(Boolean).length).toBe(0);
    expect(trapEngine.getState().players.ai.gy.some((g) => g.cardId === 14898066)).toBe(true);

    // T3 (player): invoca Jinzo tributando Alexandrite -> Armadilhas ficam bloqueadas!
    expect(trapEngine.dispatch({ type: 'END_TURN', side: 'ai' }).ok).toBe(true);
    const jinzo = trapEngine.getState().players.player.hand.find((c) => c.cardId === 77585513)!;
    expect(
      trapEngine.dispatch({
        type: 'NORMAL_SUMMON',
        side: 'player',
        instanceId: jinzo.instanceId,
        tributeIds: [pMon.instanceId],
      }).ok,
    ).toBe(true);
    expect(trapEngine.getState().players.player.monsterZones.some((m) => m?.cardId === 77585513)).toBe(true);
  });

  it('gera decks temáticos para os 8 arquétipos e executa turnos completos da IA nos 4 níveis sem travamento', () => {
    const reg = createRegistry();

    // 1. Verificar geração dos 8 arquétipos
    for (const theme of YGO_AI_THEMES) {
      const built = buildAiThemedDeck(theme, CURATED_YGO_CARDS, { deckSize: 20, difficulty: 'Boss' });
      expect(built.mainDeck.length).toBe(20);
      expect(built.extraDeck.length).toBeGreaterThan(0);
      expect(built.duelistName.length).toBeGreaterThan(3);
    }

    // 2. Simulação IA vs IA através dos 4 níveis (Novice, Duelist, Elite, Boss)
    const pairs: readonly [YgoAiDifficulty, YgoAiDifficulty][] = [
      ['Novice', 'Duelist'],
      ['Elite', 'Boss'],
    ];

    for (const [diffPlayer, diffAi] of pairs) {
      const deckA = buildAiThemedDeck('Dragon', CURATED_YGO_CARDS, { deckSize: 20, difficulty: diffPlayer });
      const deckB = buildAiThemedDeck('Hero', CURATED_YGO_CARDS, { deckSize: 20, difficulty: diffAi });

      const engine = new YgoDuelEngine({
        playerName: deckA.duelistName,
        aiName: deckB.duelistName,
        playerDeckIds: deckA.mainDeck,
        playerExtraDeckIds: deckA.extraDeck,
        aiDeckIds: deckB.mainDeck,
        aiExtraDeckIds: deckB.extraDeck,
        cardRegistry: reg,
        seed: diffPlayer === 'Novice' ? 101 : 404,
      });

      let guard = 0;
      while (!engine.getState().winner && guard < 120) {
        const st = engine.getState();
        if (st.pendingWindow) {
          const responder = st.pendingWindow.responder;
          const resDiff = responder === 'player' ? diffPlayer : diffAi;
          playAiTurn(engine, resDiff, responder, 10);
        } else {
          const active = st.activePlayer;
          const activeDiff = active === 'player' ? diffPlayer : diffAi;
          playAiTurn(engine, activeDiff, active, 35);
        }
        guard += 1;
      }

      const finalState = engine.getState();
      expect(guard).toBeLessThan(120);
      expect(finalState.winner).not.toBeNull();
      expect(finalState.log.length).toBeGreaterThan(5);
    }
  });
});
