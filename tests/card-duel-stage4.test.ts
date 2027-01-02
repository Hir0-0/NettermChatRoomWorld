import { describe, expect, it } from 'vitest';
import {
  CardStudioStore,
  describeModularEffect,
  sanitizeImageSource,
  validateAndBuildCustomCard,
} from '../public/card-duel/js/services/card-studio-store.js';
import { YgoProDeckService } from '../public/card-duel/js/services/ygoprodeck-api.js';
import { DuelEngine3x3 } from '../public/card-duel/js/engine/duel-engine.js';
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

const SAMPLE_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('Card Duel! Next Gen Duelist — Etapa 4 (Card Studio + Efeitos Modulares + Export/Import JSON)', () => {
  it('valida campos, aceita Base64 e HTTPS, bloqueia URLs perigosas e gera descrição modular automática', () => {
    expect(sanitizeImageSource(SAMPLE_PNG_BASE64)).toBe(SAMPLE_PNG_BASE64);
    expect(sanitizeImageSource('https://example.com/holo.png')).toBe('https://example.com/holo.png');
    expect(sanitizeImageSource('javascript:alert(1)')).toBe('');

    const badUrl = validateAndBuildCustomCard({
      name: 'Exploit Dragon',
      kind: 'monster',
      image: 'javascript:alert(1)',
    });
    expect(badUrl.ok).toBe(false);

    const badName = validateAndBuildCustomCard({ name: 'A', kind: 'monster' });
    expect(badName.ok).toBe(false);

    const okMonster = validateAndBuildCustomCard({
      name: 'Cyber Phoenix',
      kind: 'monster',
      attribute: 'FIRE',
      level: 4,
      atk: 1900,
      def: 1200,
      rarity: 'Ultra Rare',
      image: SAMPLE_PNG_BASE64,
      effectTrigger: 'ON_SUMMON',
      effectAction: 'BUFF_ATK',
      effectValue: 500,
    });
    expect(okMonster.ok).toBe(true);
    expect(okMonster.card.id).toBeGreaterThanOrEqual(900000000);
    expect(okMonster.card.isCustom).toBe(true);
    expect(okMonster.card.imageCropped).toBe(SAMPLE_PNG_BASE64);
    expect(okMonster.card.effect).toEqual({ trigger: 'ON_SUMMON', action: 'BUFF_ATK', value: 500 });
    expect(okMonster.card.desc).toBe(describeModularEffect(okMonster.card.effect));
  });

  it('persiste cartas no localStorage, sincroniza no pool da API e faz round-trip Exportar/Importar JSON', () => {
    const storageA = createMemoryStorage();
    const apiA = new YgoProDeckService({ fetchImpl: null, storage: storageA });
    const storeA = new CardStudioStore({ apiService: apiA, storage: storageA });

    const created1 = storeA.saveCard({
      name: 'Plasma Blade Knight',
      kind: 'monster',
      attribute: 'LIGHT',
      level: 4,
      atk: 1850,
      def: 1300,
      rarity: 'Ultra Rare',
      image: SAMPLE_PNG_BASE64,
      effectTrigger: 'ON_SUMMON',
      effectAction: 'BUFF_ATK',
      effectValue: 400,
    });
    const created2 = storeA.saveCard({
      name: 'Overclock Surge',
      kind: 'spell',
      rarity: 'Rare',
      image: 'https://example.com/surge.webp',
      effectTrigger: 'ON_ACTIVATE',
      effectAction: 'DAMAGE_LP',
      effectValue: 700,
    });

    expect(created1.ok).toBe(true);
    expect(created2.ok).toBe(true);
    expect(apiA.getCardById(created1.card.id)?.name).toBe('Plasma Blade Knight');
    expect(apiA.getCardById(created2.card.id)?.name).toBe('Overclock Surge');

    // Recarregando do mesmo localStorage em nova instância
    const apiReload = new YgoProDeckService({ fetchImpl: null, storage: storageA });
    const storeReload = new CardStudioStore({ apiService: apiReload, storage: storageA });
    expect(storeReload.listCards().length).toBe(2);
    expect(apiReload.getCardById(created1.card.id)?.name).toBe('Plasma Blade Knight');

    // Exportar JSON -> Importar em outro storage limpo
    const exportedJson = storeReload.exportJson();
    const storageB = createMemoryStorage();
    const apiB = new YgoProDeckService({ fetchImpl: null, storage: storageB });
    const storeB = new CardStudioStore({ apiService: apiB, storage: storageB });
    expect(storeB.listCards().length).toBe(0);

    const imp = storeB.importJson(exportedJson);
    expect(imp.ok).toBe(true);
    expect(imp.importedCount).toBe(2);
    expect(apiB.getCardById(created1.card.id)?.imageCropped).toBe(SAMPLE_PNG_BASE64);
    expect(apiB.getCardById(created2.card.id)?.effect?.action).toBe('DAMAGE_LP');

    // Remover carta customizada retira também do pool da API
    const del = storeB.deleteCard(created2.card.id);
    expect(del.ok).toBe(true);
    expect(storeB.listCards().length).toBe(1);
    expect(apiB.getCardById(created2.card.id)).toBeNull();
  });

  it('injeta cartas do Card Studio no Deck da Run e dispara efeitos modulares em um duelo real 3x3', () => {
    const storage = createMemoryStorage();
    const api = new YgoProDeckService({ fetchImpl: null, storage });
    const studio = new CardStudioStore({ apiService: api, storage });
    const manager = new PokeRogueRunManager({ apiService: api, storage });

    const customMonster = studio.saveCard({
      name: 'Neon Cyber Dragon',
      kind: 'monster',
      attribute: 'LIGHT',
      level: 4,
      atk: 1800,
      def: 1500,
      rarity: 'Ultra Rare',
      effectTrigger: 'ON_SUMMON',
      effectAction: 'BUFF_ATK',
      effectValue: 500,
    });
    const customSpell = studio.saveCard({
      name: 'Quantum Burn',
      kind: 'spell',
      rarity: 'Rare',
      effectTrigger: 'ON_ACTIVATE',
      effectAction: 'DAMAGE_LP',
      effectValue: 650,
    });

    expect(customMonster.ok).toBe(true);
    expect(customSpell.ok).toBe(true);

    // Adiciona carta customizada diretamente ao deck de uma Run ativa
    manager.startNewRun();
    const sizeBefore = manager.run.deck.length;
    const addRes = manager.addCustomCardToRunDeck(customMonster.card.id);
    expect(addRes.ok).toBe(true);
    expect(manager.run.deck.length).toBe(sizeBefore + 1);
    expect(manager.run.deck.some((e: any) => e.cardId === customMonster.card.id)).toBe(true);

    // Testa execução real dos efeitos modulares no motor 3x3
    const engine = new DuelEngine3x3({
      cardLookup: (id: number) => api.getCardById(id),
      playerLp: 4000,
      enemyLp: 3000,
      shuffleDecks: false,
      playerDeckEntries: [
        { cardId: customMonster.card.id, bonusAtk: 0 },
        { cardId: customSpell.card.id, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
      ],
      enemyDeckEntries: [
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
        { cardId: 91152256, bonusAtk: 0 },
      ],
    });

    const hand = engine.getState().sides.player.hand;
    const monInst = hand.find((c: any) => c.cardId === customMonster.card.id)!;
    const spellInst = hand.find((c: any) => c.cardId === customSpell.card.id)!;

    // Invocar o monstro custom -> ON_SUMMON + BUFF_ATK (+500 => 1800 + 500 = 2300 ATK)
    expect(engine.summonMonster('player', monInst.instanceId).ok).toBe(true);
    expect(engine.getState().sides.player.monsterZones[0]?.currentAtk).toBe(2300);

    // Ativar a magia custom -> ON_ACTIVATE + DAMAGE_LP (-650 => 3000 -> 2350 LP)
    expect(engine.activateSpell('player', spellInst.instanceId).ok).toBe(true);
    expect(engine.getState().sides.enemy.lp).toBe(2350);
  });
});
