import { describe, expect, it } from 'vitest';
import {
  ATTRIBUTE_VISUALS,
  getAttributeVisual,
  renderDuelistAvatarSvg,
  renderMonsterHologramHtml,
} from '../public/card-duel/js/ui/hologram-fx.js';
import { FALLBACK_CARDS } from '../public/card-duel/js/data/fallback-cards.js';
import { YgoProDeckService } from '../public/card-duel/js/services/ygoprodeck-api.js';
import { DuelEngine3x3 } from '../public/card-duel/js/engine/duel-engine.js';

describe('Card Duel! Next Gen Duelist — Etapa 2 (UI 2.5D + Hologramas + Animações)', () => {
  it('mapeia cores e brilhos distintos para todos os atributos holográficos', () => {
    const attrs = ['LIGHT', 'DARK', 'FIRE', 'WATER', 'EARTH', 'WIND', 'DIVINE'] as const;
    for (const attr of attrs) {
      const vis = getAttributeVisual(attr);
      expect(vis.color).toMatch(/^#[0-9a-f]{6}$/i);
      expect(vis.glow).toContain('rgba(');
      expect(ATTRIBUTE_VISUALS[attr]).toBeDefined();
    }
    expect(getAttributeVisual('LIGHT').color).not.toBe(getAttributeVisual('DARK').color);
    expect(getAttributeVisual('FIRE').color).not.toBe(getAttributeVisual('WATER').color);
  });

  it('projeta holograma de monstro usando image_url_cropped, scanlines, cor do atributo e oculta monstros face-down', () => {
    const bewd = FALLBACK_CARDS.find((c: { id: number }) => c.id === 89631139)!;

    const html = renderMonsterHologramHtml({
      mon: { instanceId: 'p-1', position: 'ATK', faceDown: false, currentAtk: 3000, currentDef: 2500 },
      cardDef: {
        ...bewd,
        imageCropped: bewd.card_images[0]!.image_url_cropped,
      },
      isNewSummon: true,
    });

    expect(html).toContain('cards_cropped/89631139.jpg');
    expect(html).toContain('cd-monster-holo__scanlines');
    expect(html).toContain('is-summoning');
    expect(html).toContain('ATK 3000');
    expect(html).toContain(getAttributeVisual('LIGHT').color);

    const hiddenHtml = renderMonsterHologramHtml({
      mon: { instanceId: 'p-2', position: 'SET_DEF', faceDown: true, currentAtk: 800, currentDef: 2000 },
      cardDef: bewd,
      isNewSummon: false,
    });
    expect(hiddenHtml).toBe('');
  });

  it('gera avatares holográficos diferenciados para Jogador, Rival e Boss e acumula eventos no turno da IA', () => {
    const playerSvg = renderDuelistAvatarSvg({ side: 'player', role: 'common', color: '#38bdf8' });
    const bossSvg = renderDuelistAvatarSvg({ side: 'enemy', role: 'boss', color: '#ef4444' });
    expect(playerSvg).toContain('<svg');
    expect(bossSvg).toContain('M26 28 L34 12'); // coroa do Líder de Bioma (Boss)
    expect(playerSvg).not.toContain('M26 28 L34 12');

    // Validar que runEnemyTurn() acumula eventos (SUMMON / ATTACK / DAMAGE) para alimentar o playDuelEventsFx
    const api = new YgoProDeckService({ fetchImpl: null, storage: null });
    const engine = new DuelEngine3x3({
      cardLookup: (id: number) => api.getCardById(id),
      playerLp: 4000,
      enemyLp: 3000,
      shuffleDecks: false,
      playerDeckEntries: Array(12).fill({ cardId: 91152256, bonusAtk: 0 }),
      enemyDeckEntries: Array(12).fill({ cardId: 43096270, bonusAtk: 0 }),
    });

    // Player passa Turno 1 -> IA joga Turno 2 (invoca Alexandrite e ataca direto!)
    engine.endTurn('player');
    engine.runEnemyTurn();
    const enemyEvents = engine.consumeEvents();

    expect(enemyEvents.some((e: { kind: string }) => e.kind === 'SUMMON')).toBe(true);
    expect(enemyEvents.some((e: { kind: string }) => e.kind === 'ATTACK')).toBe(true);
    expect(enemyEvents.some((e: { kind: string }) => e.kind === 'DAMAGE')).toBe(true);
  });
});
