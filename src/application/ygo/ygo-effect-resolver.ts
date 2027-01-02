/**
 * Motor de Efeitos em 2 Camadas (`YgoEffectResolver`):
 *  - Camada 1: Scripts Exatos Curados (`ygo-curated-effects.ts` — 155+ cartas icônicas e staples).
 *  - Camada 2: Parser Automático de Texto PSCT para qualquer das 13.000+ cartas do banco oficial,
 *    convertendo padrões comuns (`draw X`, `destroy`, `gain/lose ATK`, `Special Summon`, `inflict damage`,
 *    `negate`, `banish`, `return to the hand`, `gain LP`) em operações executáveis reais.
 */

import type { YgoCard } from '../../domain/ygo-types.js';
import {
  findCuratedEffectScript,
  type CuratedCardEffectScript,
  type YgoEffectOp,
  type YgoEffectTiming,
} from './ygo-curated-effects.js';

export interface ResolvedCardEffect {
  readonly layer: 'curated' | 'psct-parser' | 'vanilla';
  readonly timing: YgoEffectTiming;
  readonly ops: readonly YgoEffectOp[];
  readonly summary: string;
}

/**
 * Camada 2: Analisa texto PSCT de qualquer carta não presente no catálogo curado.
 */
export function parsePsctCardEffect(card: YgoCard): ResolvedCardEffect {
  if (card.frameType === 'normal' || card.frameType === 'normal_pendulum') {
    return {
      layer: 'vanilla',
      timing: 'IGNITION',
      ops: [],
      summary: 'Monstro Normal (sem efeito ativável).',
    };
  }

  const desc = card.desc || '';
  const lower = desc.toLowerCase();
  const ops: YgoEffectOp[] = [];
  const notes: string[] = [];

  // Inferir timing pelo tipo/texto
  let timing: YgoEffectTiming = 'IGNITION';
  if (lower.includes('flip:')) {
    timing = 'ON_FLIP';
  } else if (card.frameType === 'trap' && (lower.includes('declares an attack') || lower.includes('when an opponent\'s monster attacks'))) {
    timing = 'ON_ATTACK_DECLARE';
  } else if (card.frameType === 'trap' && (lower.includes('summons') || lower.includes('is summoned'))) {
    timing = 'ON_OPPONENT_SUMMON';
  } else if (card.race === 'Counter' || lower.includes('negate the activation')) {
    timing = 'ON_SPELL_TRAP_ACTIVATE';
  } else if (card.race === 'Equip') {
    timing = 'EQUIP';
  } else if (card.race === 'Quick-Play' || card.frameType === 'trap' || lower.includes('quick effect')) {
    timing = 'QUICK';
  } else if (lower.includes('when this card is normal summoned') || lower.includes('if this card is summoned')) {
    timing = 'ON_SUMMON';
  } else if (lower.includes('sent to the gy') || lower.includes('destroyed by battle')) {
    timing = 'ON_DESTROYED_TO_GY';
  }

  // 1. Negação na Chain
  if (/\bnegate\b/.test(lower)) {
    if (lower.includes('attack')) {
      ops.push({ op: 'NEGATE_ATTACK' });
      notes.push('nega ataque');
    } else {
      ops.push({ op: 'NEGATE_PREVIOUS_CHAIN', destroySource: lower.includes('destroy') });
      notes.push('nega ativação');
    }
  }

  // 2. Comprar cartas (`draw 1 card`, `draw 2 cards`)
  const drawMatch = /\bdraw\s+(\d+)\s+card/i.exec(desc);
  if (drawMatch?.[1]) {
    const count = Math.max(1, Math.min(3, Number.parseInt(drawMatch[1], 10)));
    ops.push({ op: 'DRAW', count });
    notes.push(`compra ${count} carta(s)`);
  }

  // 3. Destruição / Banimento
  const isBanish = /\bbanish\b/.test(lower);
  if (lower.includes('destroy all monsters your opponent controls')) {
    ops.push({ op: 'DESTROY_ALL_MONSTERS', scope: 'opponent' });
    notes.push('destrói monstros inimigos');
  } else if (lower.includes('destroy all monsters on the field')) {
    ops.push({ op: 'DESTROY_ALL_MONSTERS', scope: 'all' });
    notes.push('destrói todos os monstros');
  } else if (lower.includes('destroy all spell') || lower.includes('destroy all trap')) {
    ops.push({ op: 'DESTROY_ALL_ST', scope: lower.includes('opponent') ? 'opponent' : 'all' });
    notes.push('destrói Magias/Armadilhas');
  } else if (/\bdestroy\b/.test(lower) || isBanish) {
    if (lower.includes('spell/trap') || lower.includes('spell or trap')) {
      ops.push({ op: 'DESTROY_TARGET_ST', scope: 'opponent', banish: isBanish });
      notes.push(isBanish ? 'bane 1 Magia/Armadilha' : 'destrói 1 Magia/Armadilha');
    } else if (lower.includes('monster') || lower.includes('target') || lower.includes('card')) {
      ops.push({ op: 'DESTROY_TARGET_MONSTER', scope: 'opponent', banish: isBanish });
      notes.push(isBanish ? 'bane 1 monstro inimigo' : 'destrói 1 monstro inimigo');
    }
  }

  // 4. Buff / Debuff de ATK (`gains 500 ATK`, `loses 400 ATK`)
  const gainAtkMatch = /\bgains?\s+(\d{2,4})\s+atk\b/i.exec(desc);
  if (gainAtkMatch?.[1]) {
    const amount = Math.min(2500, Number.parseInt(gainAtkMatch[1], 10));
    ops.push({ op: 'BUFF_ATK', amount, target: card.race === 'Equip' ? 'self_best' : 'self_best' });
    notes.push(`+${amount} ATK`);
  }
  const loseAtkMatch = /\bloses?\s+(\d{2,4})\s+atk\b/i.exec(desc);
  if (loseAtkMatch?.[1]) {
    const amount = Math.min(2500, Number.parseInt(loseAtkMatch[1], 10));
    ops.push({ op: 'DEBUFF_ATK', amount, target: 'opponent_best' });
    notes.push(`-${amount} ATK no oponente`);
  }

  // 5. Dano de efeito / Cura de LP
  const dmgMatch = /\binflict\s+(\d{2,4})\s+damage\b/i.exec(desc);
  if (dmgMatch?.[1]) {
    const amount = Math.min(3000, Number.parseInt(dmgMatch[1], 10));
    ops.push({ op: 'DAMAGE', amount, target: 'opponent' });
    notes.push(`causa ${amount} de dano`);
  }
  const healMatch = /\bgain\s+(\d{2,4})\s+lp\b/i.exec(desc);
  if (healMatch?.[1]) {
    const amount = Math.min(3000, Number.parseInt(healMatch[1], 10));
    ops.push({ op: 'HEAL', amount });
    notes.push(`recupera ${amount} LP`);
  }

  // 6. Special Summon (do GY ou da mão)
  if (lower.includes('special summon')) {
    if (lower.includes('gy') || lower.includes('graveyard')) {
      ops.push({ op: 'REVIVE_GY', scope: 'self', position: 'ATK' });
      notes.push('revive monstro do GY');
    } else if (lower.includes('from your hand')) {
      ops.push({ op: 'SPECIAL_SUMMON_HAND' });
      notes.push('Invoca Especialmente da mão');
    } else if (lower.includes('fusion')) {
      ops.push({ op: 'FUSION_SUMMON' });
      notes.push('Invocação-Fusão');
    }
  }

  // 7. Bounce (`return ... to the hand`)
  if (lower.includes('return') && lower.includes('to the hand')) {
    ops.push({ op: 'BOUNCE_MONSTER', scope: 'opponent' });
    notes.push('devolve monstro para a mão');
  }

  // 8. Busca no Deck (`add 1 ... from your deck to your hand`)
  if (lower.includes('from your deck to your hand') && ops.length === 0) {
    ops.push({ op: 'SEARCH_DECK', frameType: 'monster' });
    notes.push('busca carta do Deck');
  }

  // 9. Garantia de "nenhuma carta morta": fallback tático leve para Spells/Traps de efeito exótico
  if (ops.length === 0 && (card.frameType === 'spell' || card.frameType === 'trap')) {
    if (card.frameType === 'spell') {
      ops.push({ op: 'BUFF_ATK', amount: 300, target: 'self_best' });
      notes.push('impulso tático (+300 ATK)');
    } else {
      ops.push({ op: 'DEBUFF_ATK', amount: 400, target: 'opponent_best' });
      notes.push('armadilha tática (-400 ATK)');
    }
  }

  return {
    layer: 'psct-parser',
    timing,
    ops,
    summary: notes.length > 0 ? `[PSCT] ${notes.join('; ')}.` : '[PSCT] Efeito passivo/contextual.',
  };
}

/**
 * Resolve o efeito executável de qualquer carta do banco oficial:
 * 1º busca na Camada 1 (155+ scripts exatos);
 * 2º se ausente, aplica Camada 2 (Parser Automático PSCT).
 */
export function resolveCardEffect(card: YgoCard): ResolvedCardEffect {
  const curated: CuratedCardEffectScript | null = findCuratedEffectScript(card);
  if (curated) {
    return {
      layer: 'curated',
      timing: curated.timing,
      ops: curated.ops,
      summary: curated.summary,
    };
  }
  return parsePsctCardEffect(card);
}
