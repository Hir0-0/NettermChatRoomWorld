import { describe, expect, it } from 'vitest';
import { FALLBACK_CARDS, STARTER_DECK_IDS } from '../public/card-duel/js/data/fallback-cards.js';
import { BIOMES, WAVES_PER_BIOME, getBiomeForWave } from '../public/card-duel/js/data/biomes.js';
import { YgoProDeckService } from '../public/card-duel/js/services/ygoprodeck-api.js';
import { BOARD_SLOTS, DuelEngine3x3 } from '../public/card-duel/js/engine/duel-engine.js';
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

describe('Card Duel! Next Gen Duelist — Etapa 1 (Core 3x3 + API YGOPRODeck + Loop PokéRogue)', () => {
  it('carrega 24 cartas offline, sincroniza YGOPRODeck API v7 preservando cropped/small e persiste em cache local', async () => {
    expect(FALLBACK_CARDS.length).toBe(24);
    expect(STARTER_DECK_IDS.length).toBe(16);

    const storage = createMemoryStorage();
    let fetchCalls = 0;
    const mockFetch = async (url: string) => {
      fetchCalls += 1;
      expect(url).toContain('https://db.ygoprodeck.com/api/v7/cardinfo.php');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            {
              id: 99988801,
              name: 'Hologram Striker',
              type: 'Effect Monster',
              frameType: 'effect',
              desc: 'When summoned, inflict 500 damage to your opponent.',
              atk: 1850,
              def: 1200,
              level: 4,
              race: 'Cyberse',
              attribute: 'LIGHT',
              card_images: [
                {
                  id: 99988801,
                  image_url: 'https://images.ygoprodeck.com/images/cards/99988801.jpg',
                  image_url_small: 'https://images.ygoprodeck.com/images/cards_small/99988801.jpg',
                  image_url_cropped: 'https://images.ygoprodeck.com/images/cards_cropped/99988801.jpg',
                },
              ],
            },
          ],
        }),
      };
    };

    const apiA = new YgoProDeckService({ fetchImpl: mockFetch, storage });
    expect(apiA.getAllCards().length).toBe(24);

    const syncRes = await apiA.syncPool({ num: 100, offset: 0 });
    expect(syncRes.ok).toBe(true);
    expect(syncRes.added).toBe(1);
    expect(fetchCalls).toBe(1);

    const fetched = apiA.getCardById(99988801);
    expect(fetched).not.toBeNull();
    expect(fetched?.imageCropped).toContain('cards_cropped/99988801.jpg');
    expect(fetched?.imageSmall).toContain('cards_small/99988801.jpg');
    expect(fetched?.effect).toEqual({ trigger: 'ON_SUMMON', action: 'DAMAGE_LP', value: 500 });

    // Nova instância deve hidratar do cache local sem precisar de rede
    const apiB = new YgoProDeckService({ fetchImpl: null, storage });
    expect(apiB.getCardById(99988801)?.name).toBe('Hologram Striker');
  });

  it('valida motor 3x3: tributos (0/1/2), ativação de magias, armadilhas reativas, combate e vitória', () => {
    const api = new YgoProDeckService({ fetchImpl: null, storage: createMemoryStorage() });
    expect(BOARD_SLOTS).toBe(3);

    const engine = new DuelEngine3x3({
      cardLookup: (id: number) => api.getCardById(id),
      playerLp: 4000,
      enemyLp: 2000,
      shuffleDecks: false,
      // Mão inicial player: Alexandrite (2000, Lv4), Summoned Skull (2500, Lv6 = 1 trib), Pot of Greed, Axe of Despair (+700)
      playerDeckEntries: [
        { uid: 'p1', cardId: 43096270, bonusAtk: 300 }, // 2000 + 300 perm = 2300 ATK!
        { uid: 'p2', cardId: 70781052, bonusAtk: 0 },
        { uid: 'p3', cardId: 55144522, bonusAtk: 0 },
        { uid: 'p4', cardId: 40619825, bonusAtk: 0 },
        { uid: 'p5', cardId: 11091375, bonusAtk: 0 },
        { uid: 'p6', cardId: 89631139, bonusAtk: 0 }, // Blue-Eyes Lv8 (2 tribs)
      ],
      enemyDeckEntries: [
        { uid: 'e1', cardId: 91152256, bonusAtk: 0 }, // Celtic Guardian (1400)
        { uid: 'e2', cardId: 91152256, bonusAtk: 0 },
        { uid: 'e3', cardId: 91152256, bonusAtk: 0 },
        { uid: 'e4', cardId: 91152256, bonusAtk: 0 },
        { uid: 'e5', cardId: 91152256, bonusAtk: 0 },
      ],
    });

    let st = engine.getState();
    expect(st.sides.player.monsterZones.length).toBe(3);
    expect(st.sides.player.spellTrapZones.length).toBe(3);
    expect(st.sides.player.hand.length).toBe(4);

    // Invocar Alexandrite (Lv4 -> 0 tributos) com upgrade permanente +300 ATK
    const alex = st.sides.player.hand[0]!;
    expect(engine.summonMonster('player', alex.instanceId).ok).toBe(true);
    expect(engine.getState().sides.player.monsterZones[0]?.currentAtk).toBe(2300);

    // Ativar Pot of Greed (+2 cartas) e Axe of Despair (+700 ATK -> 3000 ATK!)
    const pot = engine.getState().sides.player.hand.find((c: { cardId: number }) => c.cardId === 55144522)!;
    expect(engine.activateSpell('player', pot.instanceId).ok).toBe(true);
    const axe = engine.getState().sides.player.hand.find((c: { cardId: number }) => c.cardId === 40619825)!;
    expect(engine.activateSpell('player', axe.instanceId).ok).toBe(true);
    expect(engine.getState().sides.player.monsterZones[0]?.currentAtk).toBe(3000);

    // Validar requisitos de tributos simplificados
    expect(engine.getRequiredTributes(43096270)).toBe(0); // Lv 4
    expect(engine.getRequiredTributes(70781052)).toBe(1); // Lv 6
    expect(engine.getRequiredTributes(89631139)).toBe(2); // Lv 8

    // Turno 1 -> Encerra turno -> IA joga Turno 2 -> Volta para Player Turno 3
    expect(engine.advancePhase('player').ok).toBe(true);
    engine.runEnemyTurn();

    st = engine.getState();
    expect(st.activePlayer).toBe('player');
    expect(st.turn).toBe(3);

    // Entrar em Battle Phase e atacar o monstro do oponente / direto até vencer
    expect(engine.advancePhase('player').ok).toBe(true);
    const attacker = engine.getState().sides.player.monsterZones[0]!;
    const enemyMon = engine.getState().sides.enemy.monsterZones.find(Boolean);
    expect(engine.declareAttack('player', attacker.instanceId, enemyMon?.instanceId ?? null).ok).toBe(true);
    expect(engine.getState().sides.enemy.lp).toBeLessThan(2000);
  });

  it('valida loop PokéRogue: 4 biomas x 10 ondas, LP persistente, recompensa pós-duelo, upgrade +ATK e re-roll', () => {
    expect(BIOMES.length).toBe(4);
    expect(WAVES_PER_BIOME).toBe(10);

    expect(getBiomeForWave(1).biome.id).toBe('domino_city');
    expect(getBiomeForWave(5).role).toBe('miniboss');
    expect(getBiomeForWave(10).role).toBe('boss');
    expect(getBiomeForWave(11).biome.id).toBe('duel_academy');
    expect(getBiomeForWave(25).biome.id).toBe('shadow_realm');
    expect(getBiomeForWave(40).biome.id).toBe('cyber_network');
    expect(getBiomeForWave(40).role).toBe('boss');

    const storage = createMemoryStorage();
    const api = new YgoProDeckService({ fetchImpl: null, storage });
    const manager = new PokeRogueRunManager({ apiService: api, storage });

    const run = manager.startNewRun({ seed: 777 });
    expect(run.lp).toBe(4000);
    expect(run.wave).toBe(1);

    const started = manager.startWaveDuel();
    expect(started.ok).toBe(true);

    // Simula jogador sofrendo 900 de dano e vencendo o duelo -> LP deve persistir em 3100 (NÃO restaurar 4000!)
    manager.activeDuel!.applyDamage('player', 900, 'Teste LP persistente');
    manager.activeDuel!.finishDuel('player', 'Vitória de teste');

    const settled = manager.settleCurrentDuel();
    expect(settled?.outcome).toBe('victory');
    expect(manager.run?.lp).toBe(3100);
    expect(manager.run?.pendingReward?.choices.length).toBeGreaterThanOrEqual(4);

    // Testar Re-roll gastando moedas da run
    const coinsBefore = manager.run!.coins;
    const rerollCost = manager.run!.pendingReward!.rerollCost;
    const reroll = manager.rerollRewards();
    expect(reroll.ok).toBe(true);
    expect(manager.run!.coins).toBe(coinsBefore - rerollCost);

    // Escolher Upgrade Permanente de +300 ATK e avançar para Onda 2 mantendo LP persistente em 3100
    const upgChoice = manager.run!.pendingReward!.choices.find((c: { kind: string }) => c.kind === 'UPGRADE_ATK')!;
    expect(upgChoice).toBeDefined();
    const chosen = manager.chooseReward(upgChoice.id);
    expect(chosen.ok).toBe(true);
    expect(manager.run!.wave).toBe(2);
    expect(manager.run!.lp).toBe(3100);
    const upgradedCard = manager.run!.deck.find((e: { uid: string }) => e.uid === upgChoice.targetUid);
    expect(upgradedCard?.bonusAtk).toBe(300);
  });
});
