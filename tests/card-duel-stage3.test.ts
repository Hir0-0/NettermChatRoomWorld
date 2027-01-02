import { describe, expect, it } from 'vitest';
import {
  DP_BOOSTER_PACKS,
  DUELIST_AVATARS,
  RELICS_CATALOG,
} from '../public/card-duel/js/data/meta-catalog.js';
import { getBiomeForWave } from '../public/card-duel/js/data/biomes.js';
import { YgoProDeckService } from '../public/card-duel/js/services/ygoprodeck-api.js';
import { DuelEngine3x3 } from '../public/card-duel/js/engine/duel-engine.js';
import { buildBiomeEnemyDeck, executeSmartEnemyTurn } from '../public/card-duel/js/engine/biome-ai.js';
import { PokeRogueRunManager } from '../public/card-duel/js/engine/run-manager.js';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('Card Duel! Next Gen Duelist — Etapa 3 (12 Relíquias + IA Temática + Bosses + Meta-Progressão DP)', () => {
  it('aplica relíquias avançadas no duelo real (tribute_discount, first_strike_burn, light_dark_prism, battle_scavenge e vampiric_drain)', () => {
    expect(RELICS_CATALOG.length).toBe(12);
    expect(DUELIST_AVATARS.length).toBe(5);
    expect(DP_BOOSTER_PACKS.length).toBe(3);

    const api = new YgoProDeckService({ fetchImpl: null, storage: createMemoryStorage() });
    const engine = new DuelEngine3x3({
      cardLookup: (id: number) => api.getCardById(id),
      playerLp: 3000,
      playerMaxLp: 4000,
      enemyLp: 3000,
      shuffleDecks: false,
      playerRelicIds: [
        'tribute_discount',
        'first_strike_burn',
        'light_dark_prism',
        'battle_scavenge',
        'vampiric_drain',
      ],
      // Summoned Skull (Lv6 DARK -> 0 tributos com tribute_discount, 2500 + 300 light_dark_prism = 2800 ATK!)
      playerDeckEntries: [
        { cardId: 70781052, bonusAtk: 0 },
        { cardId: 89631139, bonusAtk: 0 },
        { cardId: 43096270, bonusAtk: 0 },
        { cardId: 11091375, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
      ],
      enemyDeckEntries: [
        { cardId: 91152256, bonusAtk: 0 }, // Celtic Guardian 1400 ATK
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
      ],
    });

    // first_strike_burn causou 400 de dano no início do duelo (3000 -> 2600)
    expect(engine.getState().sides.enemy.lp).toBe(2600);
    // tribute_discount: Lv6 = 0 tributos, Lv8 = 1 tributo
    expect(engine.getRequiredTributes(70781052, 'player')).toBe(0);
    expect(engine.getRequiredTributes(89631139, 'player')).toBe(1);

    const skull = engine.getState().sides.player.hand[0]!;
    expect(engine.summonMonster('player', skull.instanceId).ok).toBe(true);
    expect(engine.getState().sides.player.monsterZones[0]?.currentAtk).toBe(2800); // 2500 + 300 DARK prism

    // Turno 1 -> IA joga Turno 2 (invoca Celtic Guardian) -> Turno 3 Player destrói em batalha
    engine.endTurn('player');
    engine.runEnemyTurn();

    const handBeforeKill = engine.getState().sides.player.hand.length;
    const lpBeforeKill = engine.getState().sides.player.lp;
    engine.advancePhase('player'); // MAIN -> BATTLE
    const attacker = engine.getState().sides.player.monsterZones[0]!;
    const target = engine.getState().sides.enemy.monsterZones.find(Boolean)!;
    expect(engine.declareAttack('player', attacker.instanceId, target.instanceId).ok).toBe(true);

    // battle_scavenge (+1 carta) e vampiric_drain (+200 LP)!
    expect(engine.getState().sides.player.hand.length).toBe(handBeforeKill + 1);
    expect(engine.getState().sides.player.lp).toBe(lpBeforeKill + 200);
  });

  it('gera decks temáticos por bioma para Onda 5 (Rival) e Onda 10 (Boss) e executa IA tática sem travamento', () => {
    const api = new YgoProDeckService({ fetchImpl: null, storage: createMemoryStorage() });
    const pool = api.getAllCards();

    const wave5 = getBiomeForWave(5);
    const wave10 = getBiomeForWave(10);
    const wave30 = getBiomeForWave(30); // Boss Reino das Sombras

    const deck5 = buildBiomeEnemyDeck(wave5, pool, (id: number) => api.getCardById(id));
    const deck10 = buildBiomeEnemyDeck(wave10, pool, (id: number) => api.getCardById(id));
    const deck30 = buildBiomeEnemyDeck(wave30, pool, (id: number) => api.getCardById(id));

    expect(deck5.length).toBe(16);
    expect(deck10.length).toBe(16);
    expect(deck10.some((d: { cardId: number }) => d.cardId === 89631139)).toBe(true); // Blue-Eyes no Boss de Domino
    expect(deck30.some((d: { cardId: number }) => d.cardId === 74677422)).toBe(true); // Red-Eyes no Boss das Sombras

    // Simular turno completo do Boss usando Raigeki -> Invocar -> Atacar direto!
    const engine = new DuelEngine3x3({
      cardLookup: (id: number) => api.getCardById(id),
      playerLp: 4000,
      enemyLp: 5000,
      shuffleDecks: false,
      enemyRole: 'boss',
      enemyPassive: wave10.passive,
      playerDeckEntries: Array(10).fill({ cardId: 91152256, bonusAtk: 0 }),
      enemyDeckEntries: [
        { cardId: 12580477, bonusAtk: 0 }, // Raigeki
        { cardId: 43096270, bonusAtk: 0 }, // Alexandrite (2000 + 250 boss_domino = 2250)
        { cardId: 44095762, bonusAtk: 0 }, // Mirror Force
        { cardId: 55144522, bonusAtk: 0 }, // Pot of Greed
        { cardId: 11091375, bonusAtk: 0 },
        { cardId: 11091375, bonusAtk: 0 },
        { cardId: 11091375, bonusAtk: 0 },
      ],
    });

    // Player invoca Celtic Guardian no Turno 1 e encerra
    engine.summonMonster('player', engine.getState().sides.player.hand[0]!.instanceId);
    engine.endTurn('player');

    // Boss joga Turno 2: ativa Pot of Greed + Raigeki (limpa Celtic Guardian) + invoca Alexandrite + baixa Mirror Force + ataca direto!
    const afterBoss = executeSmartEnemyTurn(engine, 'boss');
    expect(afterBoss.sides.player.monsterZones.filter(Boolean).length).toBe(0);
    expect(afterBoss.sides.player.lp).toBeLessThan(4000);
    expect(afterBoss.sides.enemy.spellTrapZones.some(Boolean)).toBe(true);
    expect(afterBoss.activePlayer).toBe('player');
  });

  it('persiste Meta-Progressão: Loja de Boosters (DP), cartas iniciais equipáveis, Avatares com passivas e relíquia reroll_coupon', () => {
    const storage = createMemoryStorage();
    const api = new YgoProDeckService({ fetchImpl: null, storage });
    const manager = new PokeRogueRunManager({ apiService: api, storage });

    // Conceder DP para testar loja e desbloqueios
    manager.meta.duelPoints = 500;
    manager.saveMeta();

    // 1. Abrir Cofre Ultra Holográfico (200 DP -> 3 cartas com 1 Ultra Rare garantida!)
    const packRes = manager.openDpBooster('ultra_holo_vault');
    expect(packRes.ok).toBe(true);
    if (packRes.ok) {
      expect(packRes.pulled.length).toBe(3);
      expect(packRes.pulled.some((p: { card: { rarity: string } }) => p.card.rarity === 'Ultra Rare')).toBe(true);
      expect(manager.meta.duelPoints).toBe(300);
      expect(manager.meta.unlockedStarterCardIds.length).toBeGreaterThanOrEqual(1);
    }

    // 2. Equipar primeira carta desbloqueada no deck inicial
    const firstUnlocked = manager.meta.unlockedStarterCardIds[0]!;
    expect(manager.toggleEquippedStarterCard(firstUnlocked).ok).toBe(true);
    expect(manager.meta.equippedStarterCardIds).toContain(firstUnlocked);

    // 3. Desbloquear Avatar 'draco_ace' (150 DP -> vem com tribute_discount + Blue-Eyes no deck inicial!)
    const avRes = manager.unlockAvatar('draco_ace');
    expect(avRes.ok).toBe(true);
    expect(manager.meta.duelPoints).toBe(150);
    expect(manager.getSelectedAvatar().id).toBe('draco_ace');

    // 4. Recarregar em NOVA instância para validar persistência da meta-progressão em localStorage
    const reloaded = new PokeRogueRunManager({ apiService: api, storage });
    expect(reloaded.getSelectedAvatar().id).toBe('draco_ace');
    expect(reloaded.meta.equippedStarterCardIds).toContain(firstUnlocked);

    // 5. Iniciar nova Run com Draco Ace -> deve trazer tribute_discount + Blue-Eyes + carta equipada!
    const run = reloaded.startNewRun({ seed: 909 });
    expect(run.relicIds).toContain('tribute_discount');
    expect(run.deck.some((e: { cardId: number }) => e.cardId === 89631139)).toBe(true);
    expect(run.deck.some((e: { cardId: number }) => e.cardId === firstUnlocked)).toBe(true);

    // 6. Testar relíquia reroll_coupon (1º Re-roll gratuito) e recovery_pulse (+350 LP pós-vitória)
    run.relicIds.push('reroll_coupon', 'recovery_pulse');
    reloaded.startWaveDuel();
    reloaded.activeDuel!.applyDamage('player', 1000, 'Dano de teste');
    reloaded.activeDuel!.finishDuel('player', 'Vitória de teste');
    const settled = reloaded.settleCurrentDuel();
    expect(settled?.outcome).toBe('victory');
    expect(reloaded.run!.lp).toBe(3350); // 4000 - 1000 + 350 recovery_pulse
    expect(reloaded.run!.pendingReward!.rerollCost).toBe(0); // 1º re-roll gratuito!
  });
});
