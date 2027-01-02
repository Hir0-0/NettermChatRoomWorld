/**
 * IA Duelista (`YgoAiService`) e Gerador de Decks Temáticos — Camada Application (REA, ZERO I/O).
 *
 * Recursos:
 *  - 4 níveis de dificuldade: `Novice`, `Duelist`, `Elite`, `Boss`.
 *  - Decisão pura de próxima ação baseada no estado atual do `YgoDuelEngine`:
 *      * Invocações Especiais da mão (Cyber Dragon), Normal Summon/Set com tributos inteligentes,
 *        Flip Summons (Man-Eater Bug, Magician of Faith) e Invocações do Extra Deck (Fusion/Synchro/Xyz/Link).
 *      * Uso estratégico de Magias (compra, remoção de monstros/backrow, revive, buff/debuff, fusão).
 *      * Set de Armadilhas defensivas e ativação reativa na pilha de Corrente (Chain LIFO).
 *      * Ordem ótima de ataques na Battle Phase (letal primeiro, remoção de ameaças, ataques seguros).
 *  - Gerador de decks temáticos em 8 arquétipos puxando cartas reais do catálogo oficial YGOProDeck
 *    (com suporte tanto ao pool curado offline quanto às 13.000+ cartas da API).
 */

import type { YgoCard, YgoFieldCardInstance, YgoPlayerSide } from '../../domain/ygo-types.js';
import {
  YgoDuelEngine,
  type YgoDuelAction,
  type YgoDuelSnapshot,
} from './ygo-duel-engine.js';
import { resolveCardEffect } from './ygo-effect-resolver.js';

export type YgoAiDifficulty = 'Novice' | 'Duelist' | 'Elite' | 'Boss';

export type YgoAiTheme =
  | 'Dragon'
  | 'Spellcaster'
  | 'Cyber'
  | 'Fiend'
  | 'Zombie'
  | 'Hero'
  | 'Machine'
  | 'Burn';

export const YGO_AI_THEMES: readonly YgoAiTheme[] = [
  'Dragon',
  'Spellcaster',
  'Cyber',
  'Fiend',
  'Zombie',
  'Hero',
  'Machine',
  'Burn',
];

export interface YgoThemedDeckResult {
  readonly theme: YgoAiTheme;
  readonly duelistName: string;
  readonly title: string;
  readonly introQuote: string;
  readonly mainDeck: readonly number[];
  readonly extraDeck: readonly number[];
}

export interface YgoAiTurnResult {
  readonly actionsTaken: number;
  readonly pausedForOpponentResponse: boolean;
  readonly state: YgoDuelSnapshot;
}

interface ThemeProfile {
  readonly duelistName: string;
  readonly title: string;
  readonly introQuote: string;
  readonly preferredRaces: readonly string[];
  readonly preferredKeywords: readonly string[];
  readonly preferredSpellTrapNames: readonly string[];
}

const THEME_PROFILES: Record<YgoAiTheme, ThemeProfile> = {
  Dragon: {
    duelistName: 'Kaiba-99 // DRACO',
    title: 'Soberano dos Dragões',
    introQuote: 'Três mil de ATK não negociam. Prepare-se para a rajada branca!',
    preferredRaces: ['Dragon'],
    preferredKeywords: ['blue-eyes', 'red-eyes', 'dragon', 'white stone'],
    preferredSpellTrapNames: ['Pot of Greed', 'Monster Reborn', 'Raigeki', 'Polymerization', 'Mirror Force', 'Call of the Haunted'],
  },
  Spellcaster: {
    duelistName: 'Arcana // MAGUS',
    title: 'Mestre do Círculo Arcano',
    introQuote: 'Cada magia na minha mão é uma armadilha já fechada sobre você.',
    preferredRaces: ['Spellcaster'],
    preferredKeywords: ['dark magician', 'magician', 'breaker', 'spell'],
    preferredSpellTrapNames: ['Pot of Greed', 'Graceful Charity', 'Dark Hole', 'Monster Reborn', 'Book of Moon', 'Solemn Judgment'],
  },
  Cyber: {
    duelistName: 'Zane // CYBER-X',
    title: 'Engenheiro de Fusão Cyber',
    introQuote: 'Respeite o poder da fusão perfeita. Cyber End Dragon vai atravessar sua defesa!',
    preferredRaces: ['Machine', 'Cyberse'],
    preferredKeywords: ['cyber', 'jinzo', 'decode', 'synchron'],
    preferredSpellTrapNames: ['Polymerization', 'Pot of Greed', 'Mystical Space Typhoon', 'Raigeki', 'Mirror Force', 'Bottomless Trap Hole'],
  },
  Fiend: {
    duelistName: 'Bakura // ABYSS',
    title: 'Colecionador das Sombras',
    introQuote: 'O Cemitério é apenas uma segunda mão para quem domina os Demônios.',
    preferredRaces: ['Fiend', 'Beast-Warrior'],
    preferredKeywords: ['summoned skull', 'archfiend', 'vorse', 'sangan', 'kuriboh', 'la jinn'],
    preferredSpellTrapNames: ['Dark Hole', 'Monster Reborn', 'Call of the Haunted', 'Torrential Tribute', 'Axe of Despair', 'Compulsory Evacuation Device'],
  },
  Zombie: {
    duelistName: 'Bonz // NECRO',
    title: 'Tecelão da Cripta',
    introQuote: 'Destrua meus monstros quantas vezes quiser — eles sempre retornam!',
    preferredRaces: ['Zombie', 'Fiend', 'Insect'],
    preferredKeywords: ['zombie', 'vampire', 'skull', 'man-eater', 'sangan'],
    preferredSpellTrapNames: ['Monster Reborn', 'Call of the Haunted', 'Dark Hole', 'Book of Moon', 'Torrential Tribute', 'Trap Hole'],
  },
  Hero: {
    duelistName: 'Jaden // NOVA-HERO',
    title: 'Duelista da Academia',
    introQuote: 'Hora do show! Vamos fundir nossos HERÓIS e virar este duelo!',
    preferredRaces: ['Warrior'],
    preferredKeywords: ['hero', 'neos', 'avian', 'burstinatrix', 'sparkman', 'clayman', 'celtic'],
    preferredSpellTrapNames: ['Polymerization', 'Pot of Greed', 'Monster Reborn', 'Swords of Revealing Light', 'Mirror Force', 'Sakuretsu Armor'],
  },
  Machine: {
    duelistName: 'Keith // MECHA-0',
    title: 'Comandante Blindado',
    introQuote: 'Engrenagens calibradas, armadilhas silenciadas por Jinzo. Sem escapatória.',
    preferredRaces: ['Machine', 'Warrior'],
    preferredKeywords: ['jinzo', 'cyber', 'synchron', 'gear', 'gadget', 'machine'],
    preferredSpellTrapNames: ['Axe of Despair', 'Heavy Storm', 'Mystical Space Typhoon', 'Raigeki', 'Scapegoat', 'Solemn Judgment'],
  },
  Burn: {
    duelistName: 'Marik // PYRO-LOCK',
    title: 'Arquiteto do Dano Direto',
    introQuote: 'Não preciso vencer no combate quando seus Pontos de Vida evaporam sozinhos.',
    preferredRaces: ['Pyro', 'Fiend', 'Spellcaster', 'Insect'],
    preferredKeywords: ['burn', 'flame', 'kuriboh', 'man-eater', 'magician of faith', 'cylinder'],
    preferredSpellTrapNames: ['Magic Cylinder', 'Swords of Revealing Light', 'Mirror Force', 'Sakuretsu Armor', 'Scapegoat', 'Pot of Greed', 'Graceful Charity', 'Compulsory Evacuation Device'],
  },
};

function opposite(side: YgoPlayerSide): YgoPlayerSide {
  return side === 'player' ? 'ai' : 'player';
}

function difficultyRank(difficulty: YgoAiDifficulty): number {
  switch (difficulty) {
    case 'Novice':
      return 1;
    case 'Duelist':
      return 2;
    case 'Elite':
      return 3;
    case 'Boss':
      return 4;
  }
}

/**
 * Constrói um deck temático real usando cartas do banco oficial/pool fornecido.
 */
export function buildAiThemedDeck(
  theme: YgoAiTheme,
  cardPool: readonly YgoCard[],
  options?: { readonly deckSize?: number; readonly difficulty?: YgoAiDifficulty },
): YgoThemedDeckResult {
  const profile = THEME_PROFILES[theme];
  const targetSize = Math.max(15, Math.min(40, options?.deckSize ?? 20));
  const rank = difficultyRank(options?.difficulty ?? 'Duelist');

  const mainMonsters = cardPool.filter(
    (c) => !c.isExtraDeck && c.frameType !== 'spell' && c.frameType !== 'trap' && c.frameType !== 'skill',
  );
  const spellsAndTraps = cardPool.filter((c) => c.frameType === 'spell' || c.frameType === 'trap');
  const extras = cardPool.filter((c) => c.isExtraDeck);

  // Pontuação de afinidade temática
  const scoreMonster = (c: YgoCard): number => {
    let score = 0;
    const text = `${c.name} ${c.archetype ?? ''} ${c.race}`.toLowerCase();
    if (profile.preferredRaces.some((r) => c.race.toLowerCase() === r.toLowerCase())) score += 50;
    for (const kw of profile.preferredKeywords) {
      if (text.includes(kw)) score += 35;
    }
    // Evitar partes isoladas de Exodia em decks comuns da IA
    if (text.includes('forbidden one')) score -= 500;
    // Curva equilibrada: valoriza nível 4 forte + chefões em dificuldades maiores
    const lvl = c.level ?? 4;
    if (lvl <= 4) score += Math.min(25, Math.floor((c.atk ?? 0) / 100));
    else if (rank >= 2) score += Math.min(22, Math.floor((c.atk ?? 0) / 140));
    return score;
  };

  const scoreSpellTrap = (c: YgoCard): number => {
    let score = 10;
    const lower = c.name.toLowerCase();
    if (profile.preferredSpellTrapNames.some((n) => n.toLowerCase() === lower)) {
      score += 60;
    }
    const resolved = resolveCardEffect(c);
    if (resolved.layer === 'curated') score += 20;
    if (theme === 'Burn' && resolved.ops.some((op) => op.op === 'DAMAGE' || op.op === 'LOCK_OPPONENT_ATTACKS' || op.op === 'NEGATE_ATTACK')) {
      score += 55;
    }
    if (rank === 1 && (lower.includes('solemn') || lower.includes('raigeki'))) {
      score -= 30; // Novice usa menos cartas opressoras
    }
    return score;
  };

  const rankedMonsters = [...mainMonsters].sort((a, b) => scoreMonster(b) - scoreMonster(a));
  const rankedST = [...spellsAndTraps].sort((a, b) => scoreSpellTrap(b) - scoreSpellTrap(a));

  const mainDeck: number[] = [];
  const copies = new Map<number, number>();
  const maxCopies = targetSize <= 20 ? 2 : 3;

  const tryAdd = (card: YgoCard | undefined): boolean => {
    if (!card) return false;
    const count = copies.get(card.id) ?? 0;
    if (count >= maxCopies) return false;
    mainDeck.push(card.id);
    copies.set(card.id, count + 1);
    return true;
  };

  // Proporção: ~60% monstros (maioria nível <= 4 + alguns tributos), ~40% Magias/Armadilhas
  const monsterQuota = Math.round(targetSize * 0.6);
  const lowLevelMonsters = rankedMonsters.filter((m) => (m.level ?? 4) <= 4);
  const highLevelMonsters = rankedMonsters.filter((m) => (m.level ?? 4) >= 5);

  const highQuota = Math.max(1, Math.floor(monsterQuota * 0.25));
  const lowQuota = monsterQuota - highQuota;

  for (let pass = 0; pass < maxCopies && mainDeck.length < lowQuota; pass += 1) {
    for (const m of lowLevelMonsters) {
      if (mainDeck.length >= lowQuota) break;
      tryAdd(m);
    }
  }
  for (let pass = 0; pass < maxCopies && mainDeck.length < monsterQuota; pass += 1) {
    for (const m of highLevelMonsters) {
      if (mainDeck.length >= monsterQuota) break;
      tryAdd(m);
    }
  }

  // Magias e Armadilhas
  for (let pass = 0; pass < maxCopies && mainDeck.length < targetSize; pass += 1) {
    for (const st of rankedST) {
      if (mainDeck.length >= targetSize) break;
      tryAdd(st);
    }
  }

  // Preenchimento final caso o pool fornecido seja muito pequeno
  let safetyIdx = 0;
  while (mainDeck.length < targetSize && cardPool.length > 0) {
    const candidate = rankedMonsters[safetyIdx % Math.max(1, rankedMonsters.length)] ?? cardPool[safetyIdx % cardPool.length];
    if (candidate && !candidate.isExtraDeck) {
      mainDeck.push(candidate.id);
    }
    safetyIdx += 1;
    if (safetyIdx > targetSize * 4) break;
  }

  // Extra Deck temático (até 4-6 cartas conforme dificuldade)
  const extraLimit = rank >= 3 ? 5 : 3;
  const rankedExtras = [...extras].sort((a, b) => scoreMonster(b) - scoreMonster(a));
  const extraDeck = rankedExtras.slice(0, extraLimit).map((c) => c.id);

  return {
    theme,
    duelistName: profile.duelistName,
    title: profile.title,
    introQuote: profile.introQuote,
    mainDeck,
    extraDeck,
  };
}

/**
 * Decide se a IA deve responder a uma janela de Chain aberta (`SUMMON`, `ATTACK`, `SPELL_TRAP`).
 */
export function decideAiChainResponse(
  engine: YgoDuelEngine,
  difficulty: YgoAiDifficulty,
  side: YgoPlayerSide = 'ai',
): YgoDuelAction {
  const state = engine.getState();
  const win = state.pendingWindow;
  if (!win || win.responder !== side) {
    return { type: 'PASS_RESPONSE', side };
  }

  const eligible = engine.getEligibleChainResponses(side);
  if (eligible.length === 0) {
    return { type: 'PASS_RESPONSE', side };
  }

  const rank = difficultyRank(difficulty);
  const oppSide = opposite(side);
  const selfBoard = state.players[side];
  const oppBoard = state.players[oppSide];

  // Avaliar cada resposta elegível
  let bestChoice: { instanceId: string; score: number } | null = null;

  for (const card of eligible) {
    const def = engine.getCardDef(card.cardId);
    if (!def) continue;
    const resolved = resolveCardEffect(def);
    let score = 0;

    if (win.kind === 'ATTACK') {
      const attacker = oppBoard.monsterZones.find((m) => m?.instanceId === win.attackerId);
      const attackerAtk = attacker?.currentAtk ?? 1500;
      const isDirect = !win.targetId;
      const isLethal = isDirect && attackerAtk >= selfBoard.lp;

      if (resolved.ops.some((op) => op.op === 'DESTROY_ALL_MONSTERS')) {
        // Mirror Force: excelente contra múltiplos monstros ou ataque forte
        const oppAtkCount = oppBoard.monsterZones.filter((m) => m && !m.faceDown && m.position === 'ATK').length;
        score = 80 + oppAtkCount * 20 + (isLethal ? 50 : 0);
      } else if (resolved.ops.some((op) => op.op === 'NEGATE_ATTACK' && op.burnAttackerAtk)) {
        // Magic Cylinder
        score = attackerAtk >= 1200 || attackerAtk >= oppBoard.lp ? 90 : 50;
      } else if (resolved.ops.some((op) => op.op === 'DESTROY_TARGET_MONSTER' || op.op === 'BOUNCE_MONSTER')) {
        score = attackerAtk >= 1400 || isLethal ? 75 : 40;
      } else if (resolved.ops.some((op) => op.op === 'NEGATE_ATTACK')) {
        // Kuriboh / Utopia / Waboku
        score = isLethal || isDirect || attackerAtk >= 1800 ? 70 : 25;
      } else if (resolved.ops.some((op) => op.op === 'FLIP_FACEDOWN')) {
        score = attackerAtk >= 1600 ? 60 : 20;
      }
    } else if (win.kind === 'SUMMON') {
      const summoned = oppBoard.monsterZones.find((m) => m?.instanceId === win.triggerInstanceId);
      const atk = summoned?.currentAtk ?? 0;
      if (resolved.ops.some((op) => op.op === 'DESTROY_TARGET_MONSTER')) {
        score = atk >= 1500 ? 85 : atk >= 1000 ? 55 : 0;
      } else if (resolved.ops.some((op) => op.op === 'DESTROY_ALL_MONSTERS')) {
        // Torrential Tribute: só se oponente tem mais monstros no campo que a IA
        const myMons = selfBoard.monsterZones.filter(Boolean).length;
        const oppMons = oppBoard.monsterZones.filter(Boolean).length;
        score = oppMons > myMons ? 80 : 10;
      }
    } else if (win.kind === 'SPELL_TRAP') {
      const topLink = state.chain[state.chain.length - 1];
      if (topLink && topLink.activator !== side && resolved.ops.some((op) => op.op === 'NEGATE_PREVIOUS_CHAIN')) {
        // Negar ameaças fortes (Raigeki, Dark Hole, Mirror Force, Monster Reborn, Pot of Greed)
        const threatDef = engine.getCardDef(topLink.cardId);
        const threatRes = threatDef ? resolveCardEffect(threatDef) : null;
        const isHighThreat =
          threatRes?.ops.some(
            (op) =>
              op.op === 'DESTROY_ALL_MONSTERS' ||
              op.op === 'DESTROY_ALL_ST' ||
              op.op === 'REVIVE_GY' ||
              op.op === 'DRAW' ||
              op.op === 'NEGATE_ATTACK',
          ) ?? false;
        score = isHighThreat ? (rank >= 3 ? 90 : 65) : 20;
      }
    }

    // Novice só reage quando muito óbvio
    const threshold = rank === 1 ? 75 : rank === 2 ? 45 : 35;
    if (score >= threshold && (!bestChoice || score > bestChoice.score)) {
      bestChoice = { instanceId: card.instanceId, score };
    }
  }

  if (bestChoice) {
    return {
      type: 'CHAIN_ACTIVATE',
      side,
      instanceId: bestChoice.instanceId,
    };
  }

  return { type: 'PASS_RESPONSE', side };
}

/**
 * Decide a próxima ação tática da IA no seu turno (função pura determinística).
 */
export function decideNextAiAction(
  engine: YgoDuelEngine,
  difficulty: YgoAiDifficulty,
  side: YgoPlayerSide = 'ai',
  blockedActionKeys?: ReadonlySet<string>,
): YgoDuelAction {
  const state = engine.getState();

  // 1. Janela de Chain pendente
  if (state.pendingWindow) {
    if (state.pendingWindow.responder === side) {
      return decideAiChainResponse(engine, difficulty, side);
    }
    return { type: 'PASS_RESPONSE', side };
  }

  if (state.activePlayer !== side) {
    return { type: 'PASS_RESPONSE', side };
  }

  const rank = difficultyRank(difficulty);
  const selfBoard = state.players[side];
  const oppBoard = state.players[opposite(side)];
  const myMonsters = selfBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const oppMonsters = oppBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const openMonsterSlots = 5 - myMonsters.length;
  const openStSlots = selfBoard.spellTrapZones.filter((z) => z === null).length;

  const isBlocked = (key: string): boolean => Boolean(blockedActionKeys?.has(key));

  /* ================= MAIN PHASE 1 ================= */
  if (state.phase === 'MP1') {
    // A) Ativar Magias úteis da mão (compra, board wipe, remoção, revive, fusão, buff, burn)
    const spellAction = pickBestMainPhaseSpell(engine, side, rank, isBlocked);
    if (spellAction) return spellAction;

    // B) Special Summon da mão (ex.: Cyber Dragon quando só oponente tem monstro)
    for (const card of selfBoard.hand) {
      if (engine.canSpecialSummonFromHand(side, card.cardId)) {
        const key = `SS_HAND:${card.instanceId}`;
        if (!isBlocked(key)) {
          return { type: 'SPECIAL_SUMMON_HAND', side, instanceId: card.instanceId, position: 'ATK' };
        }
      }
    }

    // C) Flip Summon de monstros SET_DEF de turno anterior (ex.: Man-Eater Bug / Magician of Faith)
    if (rank >= 2) {
      for (const mon of myMonsters) {
        if (!mon.faceDown || mon.summonedTurn === state.turn) continue;
        const def = engine.getCardDef(mon.cardId);
        if (!def) continue;
        const resolved = resolveCardEffect(def);
        const key = `FLIP:${mon.instanceId}`;
        if (resolved.timing === 'ON_FLIP' && !isBlocked(key)) {
          // Man-Eater Bug só vira se houver monstro inimigo
          const needsOppMon = resolved.ops.some((op) => op.op === 'DESTROY_TARGET_MONSTER' || op.op === 'BOUNCE_MONSTER');
          if (!needsOppMon || oppMonsters.length > 0) {
            const bestOpp = [...oppMonsters].sort((a, b) => b.currentAtk - a.currentAtk)[0];
            return {
              type: 'FLIP_SUMMON',
              side,
              instanceId: mon.instanceId,
              ...(bestOpp ? { targetInstanceId: bestOpp.instanceId } : {}),
            };
          }
        }
      }
    }

    // D) Normal Summon / Tribute Summon / Set defensivo
    if (selfBoard.normalSummonsLeft > 0) {
      const summonAction = pickBestNormalSummon(engine, side, rank, openMonsterSlots, isBlocked);
      if (summonAction) return summonAction;
    }

    // E) Extra Deck Summons (Synchro, Xyz, Link) em Elite / Boss (ou Duelist quando melhora ATK)
    if (rank >= 2) {
      const extraOptions = engine.getAvailableExtraSummons(side);
      for (const opt of extraOptions) {
        if (opt.method === 'fusion') continue; // Fusion é disparada por Polymerization
        const key = `EXTRA:${opt.extraCardInstanceId}`;
        if (isBlocked(key)) continue;
        const extraDef = engine.getCardDef(opt.extraCardId);
        if (!extraDef) continue;
        const matTotalAtk = opt.materialIds.reduce((acc, mid) => {
          const m = myMonsters.find((x) => x.instanceId === mid);
          return acc + (m?.currentAtk ?? 0);
        }, 0);
        const extraAtk = extraDef.atk ?? 0;
        // Só consome materiais se o monstro Extra for mais forte que o maior material ou em Elite/Boss
        if (extraAtk >= 2200 && (rank >= 3 || extraAtk > matTotalAtk * 0.6)) {
          return {
            type: 'EXTRA_SUMMON',
            side,
            method: opt.method,
            extraCardInstanceId: opt.extraCardInstanceId,
            materialIds: opt.materialIds,
            position: 'ATK',
          };
        }
      }
    }

    // F) Mudar monstros em DEF para ATK se for seguro atacar (turno > 1 e não bloqueado)
    if (state.turn > 1 && state.attackLockTurns[side] === 0 && rank >= 2) {
      const highestOppAtk = oppMonsters.reduce((mx, m) => Math.max(mx, m.faceDown ? 1500 : m.currentAtk), 0);
      for (const mon of myMonsters) {
        if (mon.faceDown || mon.position !== 'DEF') continue;
        if (mon.summonedTurn === state.turn || mon.changedPositionTurn === state.turn) continue;
        if (mon.currentAtk > highestOppAtk && mon.currentAtk >= 1400) {
          const key = `POS:${mon.instanceId}`;
          if (!isBlocked(key)) {
            return { type: 'CHANGE_POSITION', side, instanceId: mon.instanceId };
          }
        }
      }
    }

    // G) Baixar Armadilhas e Quick-Play Spells defensivas na zona S/T
    if (openStSlots > 0) {
      const trapToSet = selfBoard.hand.find((c) => {
        if (isBlocked(`SET_ST:${c.instanceId}`)) return false;
        const d = engine.getCardDef(c.cardId);
        return d?.frameType === 'trap';
      });
      if (trapToSet) {
        return { type: 'SET_SPELL_TRAP', side, instanceId: trapToSet.instanceId };
      }
    }

    // H) Ir para Battle Phase se Turno > 1 e existir atacante apto (e ataques não bloqueados)
    const canAttackThisTurn =
      state.turn > 1 &&
      state.attackLockTurns[side] === 0 &&
      myMonsters.some((m) => !m.faceDown && m.position === 'ATK' && !m.hasAttacked);

    if (canAttackThisTurn) {
      return { type: 'ADVANCE_PHASE', side };
    }

    return { type: 'END_TURN', side };
  }

  /* ================= BATTLE PHASE ================= */
  if (state.phase === 'BP') {
    if (state.attackLockTurns[side] === 0) {
      const attackAction = pickBestAttack(engine, side, rank, isBlocked);
      if (attackAction) return attackAction;
    }
    return { type: 'ADVANCE_PHASE', side };
  }

  /* ================= MAIN PHASE 2 ================= */
  if (state.phase === 'MP2') {
    // Baixar armadilhas restantes compradas ou guardadas
    if (openStSlots > 0) {
      const trapToSet = selfBoard.hand.find((c) => {
        if (isBlocked(`SET_ST:${c.instanceId}`)) return false;
        const d = engine.getCardDef(c.cardId);
        return d?.frameType === 'trap';
      });
      if (trapToSet) {
        return { type: 'SET_SPELL_TRAP', side, instanceId: trapToSet.instanceId };
      }
    }
    return { type: 'END_TURN', side };
  }

  return { type: 'ADVANCE_PHASE', side };
}

/**
 * Executa o turno completo da IA com proteção absoluta contra loops infinitos.
 * Pausa automaticamente se uma janela de resposta (`pendingWindow`) abrir para o oponente humano.
 */
export function playAiTurn(
  engine: YgoDuelEngine,
  difficulty: YgoAiDifficulty,
  side: YgoPlayerSide = 'ai',
  maxSteps = 40,
): YgoAiTurnResult {
  const initialTurn = engine.getState().turn;
  const blocked = new Set<string>();
  let actionsTaken = 0;

  while (actionsTaken < maxSteps) {
    const state = engine.getState();
    if (state.winner) {
      return { actionsTaken, pausedForOpponentResponse: false, state };
    }

    // Se há janela aberta para o OUTRO jogador, pausar para o humano decidir!
    if (state.pendingWindow && state.pendingWindow.responder !== side) {
      return { actionsTaken, pausedForOpponentResponse: true, state };
    }

    // Se o turno já passou para o outro jogador e não há janela para a IA, encerramos
    if (!state.pendingWindow && (state.activePlayer !== side || state.turn !== initialTurn)) {
      return { actionsTaken, pausedForOpponentResponse: false, state };
    }

    const action = decideNextAiAction(engine, difficulty, side, blocked);
    const res = engine.dispatch(action);
    actionsTaken += 1;

    if (!res.ok) {
      // Marcar ação problemática para não repetir e forçar avanço se necessário
      const key = actionFingerprint(action);
      blocked.add(key);
      if (action.type === 'END_TURN' || action.type === 'ADVANCE_PHASE' || action.type === 'PASS_RESPONSE') {
        break;
      }
    }
  }

  // Fallback de segurança caso atinja o teto de passos ainda no turno da IA
  const finalState = engine.getState();
  if (!finalState.winner && !finalState.pendingWindow && finalState.activePlayer === side) {
    engine.dispatch({ type: 'END_TURN', side });
  }

  return {
    actionsTaken,
    pausedForOpponentResponse: Boolean(engine.getState().pendingWindow && engine.getState().pendingWindow?.responder !== side),
    state: engine.getState(),
  };
}

/* ================= HEURÍSTICAS INTERNAS DA IA ================= */

function pickBestMainPhaseSpell(
  engine: YgoDuelEngine,
  side: YgoPlayerSide,
  rank: number,
  isBlocked: (key: string) => boolean,
): YgoDuelAction | null {
  const state = engine.getState();
  const selfBoard = state.players[side];
  const oppBoard = state.players[opposite(side)];
  const myMons = selfBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const oppMons = oppBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const oppST = oppBoard.spellTrapZones.filter((s): s is YgoFieldCardInstance => s !== null);
  const openSt = selfBoard.spellTrapZones.filter((z) => z === null).length;

  let best: { action: YgoDuelAction; score: number } | null = null;

  for (const card of selfBoard.hand) {
    const def = engine.getCardDef(card.cardId);
    if (!def || def.frameType !== 'spell') continue;
    if (openSt === 0 && def.race !== 'Field') continue;
    const key = `ACT:${card.instanceId}`;
    if (isBlocked(key)) continue;

    const resolved = resolveCardEffect(def);
    let score = 0;
    let targetInstanceId: string | undefined;
    let fusionExtraInstanceId: string | undefined;
    let fusionMaterialIds: readonly string[] | undefined;

    for (const op of resolved.ops) {
      if (op.op === 'DRAW' && selfBoard.deck.length >= op.count) {
        score += 95;
      } else if (op.op === 'DESTROY_ALL_MONSTERS') {
        if (op.scope === 'opponent' && oppMons.length > 0) score += 90 + oppMons.length * 10;
        else if (op.scope === 'all' && oppMons.length > myMons.length) score += 80;
      } else if (op.op === 'DESTROY_TARGET_MONSTER' && oppMons.length > 0) {
        const strongest = [...oppMons].sort((a, b) => b.currentAtk - a.currentAtk)[0];
        targetInstanceId = strongest?.instanceId;
        score += 75;
      } else if ((op.op === 'DESTROY_ALL_ST' || op.op === 'DESTROY_TARGET_ST') && oppST.length > 0) {
        const firstSt = oppST[0];
        targetInstanceId = firstSt?.instanceId;
        score += 65;
      } else if (op.op === 'REVIVE_GY' && myMons.length < 5) {
        const gyHasMonster =
          selfBoard.gy.some((g) => isMonster(engine, g.cardId)) ||
          (op.scope === 'either' && oppBoard.gy.some((g) => isMonster(engine, g.cardId)));
        if (gyHasMonster) score += 85;
      } else if (op.op === 'FUSION_SUMMON' && rank >= 2) {
        const fusionOpt = engine.getAvailableExtraSummons(side).find((o) => o.method === 'fusion');
        if (fusionOpt) {
          fusionExtraInstanceId = fusionOpt.extraCardInstanceId;
          fusionMaterialIds = fusionOpt.materialIds;
          score += 88;
        }
      } else if (op.op === 'BUFF_ATK' && myMons.length > 0) {
        const strongestAlly = [...myMons].sort((a, b) => b.currentAtk - a.currentAtk)[0];
        targetInstanceId = strongestAlly?.instanceId;
        score += 60;
      } else if (op.op === 'DEBUFF_ATK' && oppMons.length > 0) {
        const strongestOpp = [...oppMons].sort((a, b) => b.currentAtk - a.currentAtk)[0];
        targetInstanceId = strongestOpp?.instanceId;
        score += 55;
      } else if (op.op === 'DAMAGE' && op.target === 'opponent') {
        score += op.amount >= oppBoard.lp ? 150 : 62;
      } else if (op.op === 'HEAL' && selfBoard.lp < selfBoard.maxLp) {
        score += 45;
      } else if (op.op === 'LOCK_OPPONENT_ATTACKS' && oppMons.length > 0 && state.attackLockTurns[opposite(side)] === 0) {
        score += 70;
      } else if (op.op === 'TAKE_CONTROL_MONSTER' && oppMons.length > 0 && myMons.length < 5) {
        const strongestOpp = [...oppMons].sort((a, b) => b.currentAtk - a.currentAtk)[0];
        targetInstanceId = strongestOpp?.instanceId;
        score += 86;
      } else if (op.op === 'SPAWN_TOKENS' && myMons.length === 0 && oppMons.length > 0) {
        score += 58;
      } else if (op.op === 'SEARCH_DECK' && selfBoard.deck.length > 0) {
        score += 72;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = {
        score,
        action: {
          type: 'ACTIVATE_CARD',
          side,
          instanceId: card.instanceId,
          ...(targetInstanceId ? { targetInstanceId } : {}),
          ...(fusionExtraInstanceId ? { fusionExtraInstanceId } : {}),
          ...(fusionMaterialIds ? { fusionMaterialIds } : {}),
        },
      };
    }
  }

  return best?.action ?? null;
}

function pickBestNormalSummon(
  engine: YgoDuelEngine,
  side: YgoPlayerSide,
  rank: number,
  openMonsterSlots: number,
  isBlocked: (key: string) => boolean,
): YgoDuelAction | null {
  const state = engine.getState();
  const selfBoard = state.players[side];
  const oppBoard = state.players[opposite(side)];
  const myMons = selfBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const oppMons = oppBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);
  const maxOppAtk = oppMons.reduce((mx, m) => Math.max(mx, m.faceDown ? 1200 : m.currentAtk), 0);

  let best: { action: YgoDuelAction; score: number } | null = null;

  for (const card of selfBoard.hand) {
    const def = engine.getCardDef(card.cardId);
    if (!def || !isMonster(engine, def.id) || def.isExtraDeck) continue;
    const key = `NS:${card.instanceId}`;
    if (isBlocked(key)) continue;

    const reqTributes = engine.getRequiredTributes(side, def.id);
    if (reqTributes === 0 && openMonsterSlots === 0) continue;
    if (reqTributes > myMons.length) continue;

    const atk = def.atk ?? 0;
    const defStat = def.def ?? 0;
    const resolved = resolveCardEffect(def);

    if (reqTributes > 0) {
      // Escolher os tributos de menor ATK
      const sortedWeakest = [...myMons].sort((a, b) => a.currentAtk - b.currentAtk);
      const tributes = sortedWeakest.slice(0, reqTributes);
      const maxTribAtk = tributes.reduce((mx, t) => Math.max(mx, t.currentAtk), 0);
      // Só tributa se o novo monstro realmente melhorar a mesa
      if (atk <= maxTribAtk && !(def.id === 77585513 && oppBoard.spellTrapZones.some(Boolean))) {
        continue;
      }
      const score = atk + (rank >= 2 ? 350 : 100);
      if (!best || score > best.score) {
        best = {
          score,
          action: {
            type: 'NORMAL_SUMMON',
            side,
            instanceId: card.instanceId,
            position: 'ATK',
            tributeIds: tributes.map((t) => t.instanceId),
          },
        };
      }
      continue;
    }

    // Nível 1-4 (0 tributos)
    const isFlipOrWall =
      resolved.timing === 'ON_FLIP' ||
      (defStat > atk + 400 && atk < 1200) ||
      (oppMons.length > 0 && atk < maxOppAtk && defStat >= maxOppAtk);

    const position: 'ATK' | 'SET_DEF' = isFlipOrWall ? 'SET_DEF' : 'ATK';
    const score = position === 'ATK' ? atk + (resolved.timing === 'ON_SUMMON' ? 250 : 0) : defStat + 200;

    if (!best || score > best.score) {
      best = {
        score,
        action: {
          type: 'NORMAL_SUMMON',
          side,
          instanceId: card.instanceId,
          position,
        },
      };
    }
  }

  return best?.action ?? null;
}

function pickBestAttack(
  engine: YgoDuelEngine,
  side: YgoPlayerSide,
  rank: number,
  isBlocked: (key: string) => boolean,
): YgoDuelAction | null {
  const state = engine.getState();
  const selfBoard = state.players[side];
  const oppBoard = state.players[opposite(side)];

  const readyAttackers = selfBoard.monsterZones.filter(
    (m): m is YgoFieldCardInstance =>
      m !== null && !m.faceDown && m.position === 'ATK' && !m.hasAttacked && m.currentAtk > 0,
  );
  if (readyAttackers.length === 0) return null;

  const oppMons = oppBoard.monsterZones.filter((m): m is YgoFieldCardInstance => m !== null);

  // Sem monstros inimigos -> ataque direto! (Elite/Boss atacam com menor primeiro contra possíveis surpresas, ou maior se letal)
  if (oppMons.length === 0) {
    const sorted = [...readyAttackers].sort((a, b) =>
      a.currentAtk >= oppBoard.lp ? -1 : b.currentAtk >= oppBoard.lp ? 1 : rank >= 3 ? a.currentAtk - b.currentAtk : b.currentAtk - a.currentAtk,
    );
    for (const att of sorted) {
      if (!isBlocked(`ATK:${att.instanceId}:DIRECT`)) {
        return { type: 'DECLARE_ATTACK', side, attackerId: att.instanceId };
      }
    }
    return null;
  }

  // Com monstros inimigos: encontrar melhor par (atacante -> defensor)
  let bestPair: { attackerId: string; targetId: string; score: number } | null = null;

  for (const att of readyAttackers) {
    for (const defMon of oppMons) {
      if (isBlocked(`ATK:${att.instanceId}:${defMon.instanceId}`)) continue;

      if (defMon.faceDown) {
        // Estima DEF desconhecida ~1300
        if (att.currentAtk >= 1400 || rank === 1) {
          const score = 400 + (att.currentAtk - 1300) * 0.2;
          if (!bestPair || score > bestPair.score) {
            bestPair = { attackerId: att.instanceId, targetId: defMon.instanceId, score };
          }
        }
      } else if (defMon.position === 'ATK') {
        if (att.currentAtk > defMon.currentAtk) {
          const dmg = att.currentAtk - defMon.currentAtk;
          const lethalBonus = dmg >= oppBoard.lp ? 5000 : 0;
          // Prioriza destruir o monstro mais forte que este atacante consegue vencer (otimiza dano total)
          const score = lethalBonus + 1000 + defMon.currentAtk + dmg * 0.5;
          if (!bestPair || score > bestPair.score) {
            bestPair = { attackerId: att.instanceId, targetId: defMon.instanceId, score };
          }
        } else if (att.currentAtk === defMon.currentAtk && rank >= 3 && defMon.currentAtk >= 2400) {
          // Troca 1-por-1 contra boss inimigo se conveniente
          const score = 500;
          if (!bestPair || score > bestPair.score) {
            bestPair = { attackerId: att.instanceId, targetId: defMon.instanceId, score };
          }
        }
      } else {
        // DEF virado para cima
        if (att.currentAtk > defMon.currentDef) {
          const score = 800 + defMon.currentDef * 0.5;
          if (!bestPair || score > bestPair.score) {
            bestPair = { attackerId: att.instanceId, targetId: defMon.instanceId, score };
          }
        }
      }
    }
  }

  if (bestPair) {
    return {
      type: 'DECLARE_ATTACK',
      side,
      attackerId: bestPair.attackerId,
      targetId: bestPair.targetId,
    };
  }

  return null;
}

function isMonster(engine: YgoDuelEngine, cardId: number): boolean {
  const def = engine.getCardDef(cardId);
  if (!def) return false;
  return def.frameType !== 'spell' && def.frameType !== 'trap' && def.frameType !== 'skill';
}

function actionFingerprint(action: YgoDuelAction): string {
  switch (action.type) {
    case 'NORMAL_SUMMON':
      return `NS:${action.instanceId}`;
    case 'SPECIAL_SUMMON_HAND':
      return `SS_HAND:${action.instanceId}`;
    case 'FLIP_SUMMON':
      return `FLIP:${action.instanceId}`;
    case 'CHANGE_POSITION':
      return `POS:${action.instanceId}`;
    case 'SET_SPELL_TRAP':
      return `SET_ST:${action.instanceId}`;
    case 'ACTIVATE_CARD':
      return `ACT:${action.instanceId}`;
    case 'EXTRA_SUMMON':
      return `EXTRA:${action.extraCardInstanceId}`;
    case 'DECLARE_ATTACK':
      return `ATK:${action.attackerId}:${action.targetId ?? 'DIRECT'}`;
    default:
      return action.type;
  }
}
