/**
 * Etapa 3 — IA Temática por Bioma e Bosses (Onda 5 Rival / Onda 10 Líder de Bioma).
 * - Constrói decks inimigos temáticos usando o pool YGOPRODeck + cartas assinatura do Bioma.
 * - Executa turnos táticos diferenciados por papel (`common`, `miniboss`, `boss`),
 *   com priorização de limpeza de campo, letal, tributos inteligentes e postura defensiva.
 */

import { BOARD_SLOTS } from './duel-engine.js';

const BIOME_SIGNATURE_STAPLES = {
  domino_city: {
    miniboss: [70781052, 40619825, 56120475],
    boss: [89631139, 89631139, 55144522, 44095762, 40619825],
  },
  duel_academy: {
    miniboss: [38033121, 55144522, 56120475],
    boss: [46986414, 38033121, 12580477, 84257639, 44095762],
  },
  shadow_realm: {
    miniboss: [74677422, 62279055, 56120475],
    boss: [74677422, 70781052, 62279055, 44095762, 12580477],
  },
  cyber_network: {
    miniboss: [70095154, 70095154, 40619825],
    boss: [89631139, 70095154, 55144522, 12580477, 44095762],
  },
};

/**
 * Monta um deck temático de 16 cartas para a onda atual com base no bioma e no papel do oponente.
 */
export function buildBiomeEnemyDeck(waveInfo, cardPool, cardLookup) {
  const biome = waveInfo.biome;
  const role = waveInfo.role || 'common';
  const deck = [];

  const addIfExists = (id, bonusAtk = 0) => {
    if (cardLookup(id)) {
      deck.push({ cardId: id, bonusAtk });
    }
  };

  // 1. Injetar assinatura e staples do Rival (Onda 5) ou Líder de Bioma (Onda 10)
  if (role === 'miniboss' || role === 'boss') {
    const staples = BIOME_SIGNATURE_STAPLES[biome.id]?.[role] || [];
    for (const id of staples) {
      addIfExists(id, role === 'boss' ? 100 : 0);
    }
    if (waveInfo.signatureCardId && !deck.some((d) => d.cardId === waveInfo.signatureCardId)) {
      addIfExists(waveInfo.signatureCardId, role === 'boss' ? 150 : 50);
    }
  }

  // 2. Pontuar afinidade com o bioma para puxar cartas da API/cache
  const scored = cardPool
    .map((c) => {
      let score = 10;
      if (biome.preferredRaces.includes(c.race)) score += 40;
      if (c.attribute && biome.preferredAttributes.includes(c.attribute)) score += 25;
      if (c.archetype && biome.apiArchetypeQuery && c.archetype.toLowerCase().includes(biome.apiArchetypeQuery.toLowerCase())) {
        score += 45;
      }
      const atk = c.atk ?? 0;
      if (role === 'common' && waveInfo.waveInBiome <= 3 && atk > 2000) score -= 50;
      if (role === 'boss' && atk >= 1900) score += 25;
      return { card: c, score };
    })
    .sort((a, b) => b.score - a.score);

  const lowMonsters = scored.filter(
    (x) => x.card.frameType !== 'spell' && x.card.frameType !== 'trap' && (x.card.level ?? 4) <= 4,
  );
  const midHighMonsters = scored.filter(
    (x) => x.card.frameType !== 'spell' && x.card.frameType !== 'trap' && (x.card.level ?? 4) >= 5,
  );
  const spellTraps = scored.filter((x) => x.card.frameType === 'spell' || x.card.frameType === 'trap');

  const fillFrom = (list, count) => {
    for (let i = 0; i < count && list.length > 0 && deck.length < 16; i += 1) {
      const idx = (i + waveInfo.globalWave * 3) % Math.min(list.length, 12);
      deck.push({ cardId: list[idx].card.id, bonusAtk: 0 });
    }
  };

  fillFrom(lowMonsters, role === 'boss' ? 8 : 10);
  fillFrom(midHighMonsters, role === 'common' ? 2 : 3);
  fillFrom(spellTraps, role === 'boss' ? 4 : 3);

  while (deck.length < 16 && cardPool.length > 0) {
    deck.push({ cardId: cardPool[deck.length % cardPool.length].id, bonusAtk: 0 });
  }

  return deck.slice(0, 16);
}

/**
 * Executa o turno tático inteligente da IA com 3 níveis: `common`, `miniboss` e `boss`.
 * Acumula e devolve todos os eventos para animação 2.5D.
 */
export function executeSmartEnemyTurn(engine, role = 'common') {
  if (engine.winner || engine.activePlayer !== 'enemy') return engine.getState();

  const collectedEvents = [];
  const record = (res) => {
    if (res && Array.isArray(res.events)) {
      collectedEvents.push(...res.events);
    }
  };

  const ai = engine.sides.enemy;
  const player = engine.sides.player;
  const isBoss = role === 'boss';
  const isRival = role === 'miniboss' || isBoss;

  // FASE 1: Magias de Compra primeiro (Pot of Greed) para maximizar opções do turno
  for (const card of [...ai.hand]) {
    if (engine.winner) break;
    const def = engine.cardLookup(card.cardId);
    if (def?.frameType === 'spell' && def.effect?.action === 'DRAW') {
      record(engine.activateSpell('enemy', card.instanceId));
    }
  }

  // FASE 2: Remoção de campo inimigo e dano/cura (Boss/Rival limpam ameaças antes de invocar/atacar)
  for (const card of [...ai.hand]) {
    if (engine.winner) break;
    const def = engine.cardLookup(card.cardId);
    if (!def || def.frameType !== 'spell') continue;
    const eff = def.effect;
    const playerHasMons = player.monsterZones.some(Boolean);
    const shouldPlay =
      eff?.action === 'DAMAGE_LP' ||
      (eff?.action === 'HEAL_LP' && ai.lp < ai.maxLp) ||
      ((eff?.action === 'DESTROY_ENEMY' || eff?.action === 'DESTROY_ALL_ENEMY') && playerHasMons);

    if (shouldPlay) {
      record(engine.activateSpell('enemy', card.instanceId));
    }
  }

  // FASE 3: Virar monstros em DEF para ATK se Boss/Rival tiver superioridade de ATK
  if (!engine.winner && isRival && engine.turn > 1) {
    const maxPlayerAtk = Math.max(
      0,
      ...player.monsterZones.filter(Boolean).map((m) => (m.faceDown ? 1300 : m.currentAtk)),
    );
    for (const mon of ai.monsterZones) {
      if (!mon || mon.summonedTurn === engine.turn) continue;
      if (mon.position !== 'ATK' && mon.currentAtk > maxPlayerAtk) {
        record(engine.changePosition('enemy', mon.instanceId));
      }
    }
  }

  // FASE 4: Normal Summon / Tribute Summon calculado
  if (!engine.winner && ai.normalSummonsLeft > 0) {
    const aiFieldMons = ai.monsterZones.filter(Boolean).sort((a, b) => a.currentAtk - b.currentAtk);
    const maxPlayerAtk = Math.max(
      0,
      ...player.monsterZones.filter(Boolean).map((m) => (m.faceDown ? 1300 : m.currentAtk)),
    );

    const monstersInHand = ai.hand
      .filter((c) => {
        const d = engine.cardLookup(c.cardId);
        return d && d.frameType !== 'spell' && d.frameType !== 'trap';
      })
      .sort((a, b) => {
        const da = engine.cardLookup(a.cardId);
        const db = engine.cardLookup(b.cardId);
        return (db?.atk ?? 0) - (da?.atk ?? 0);
      });

    for (const cand of monstersInHand) {
      const def = engine.cardLookup(cand.cardId);
      const req = engine.getRequiredTributes(def.id, 'enemy');

      if (req > 0 && aiFieldMons.length >= req) {
        const tribs = aiFieldMons.slice(0, req);
        const maxTribAtk = Math.max(...tribs.map((t) => t.currentAtk));
        if ((def.atk ?? 0) + ai.globalAtkBonus > maxTribAtk) {
          record(
            engine.summonMonster('enemy', cand.instanceId, {
              position: 'ATK',
              tributeIds: tribs.map((t) => t.instanceId),
            }),
          );
          break;
        }
      } else if (req === 0 && aiFieldMons.length < BOARD_SLOTS) {
        const projectedAtk = (def.atk ?? 0) + ai.globalAtkBonus;
        const projectedDef = def.def ?? 0;
        const shouldSetDef =
          (projectedDef >= projectedAtk + 400 && projectedAtk < 1300) ||
          (isRival && maxPlayerAtk > projectedAtk && projectedDef >= maxPlayerAtk);
        record(
          engine.summonMonster('enemy', cand.instanceId, {
            position: shouldSetDef ? 'SET_DEF' : 'ATK',
          }),
        );
        break;
      }
    }
  }

  // FASE 5: Magias de Buff de ATK (Axe of Despair, etc.) após já ter monstro em campo!
  for (const card of [...ai.hand]) {
    if (engine.winner) break;
    const def = engine.cardLookup(card.cardId);
    if (def?.frameType === 'spell' && (!def.effect || def.effect.action === 'BUFF_ATK')) {
      if (ai.monsterZones.some(Boolean)) {
        record(engine.activateSpell('enemy', card.instanceId));
      }
    }
  }

  // FASE 6: Baixar Armadilhas (Boss pode baixar até 2 armadilhas!)
  const maxTrapsToSet = isBoss ? 2 : 1;
  let trapsSet = 0;
  for (const card of [...ai.hand]) {
    if (engine.winner || trapsSet >= maxTrapsToSet) break;
    if (!ai.spellTrapZones.some((z) => z === null)) break;
    if (engine.cardLookup(card.cardId)?.frameType === 'trap') {
      record(engine.setSpellTrap('enemy', card.instanceId));
      trapsSet += 1;
    }
  }

  // FASE 7: Battle Phase com ordenação ótima de ataques (Boss busca letal e trocas eficientes!)
  if (!engine.winner && engine.turn > 1) {
    const ready = ai.monsterZones
      .filter((m) => m && !m.faceDown && m.position === 'ATK' && !m.hasAttacked)
      .sort((a, b) => (isBoss ? a.currentAtk - b.currentAtk : b.currentAtk - a.currentAtk));

    if (ready.length > 0) {
      record(engine.advancePhase('enemy')); // MAIN -> BATTLE

      for (const att of [...ready]) {
        if (engine.winner || engine.phase !== 'BATTLE') break;
        if (!ai.monsterZones.some((m) => m?.instanceId === att.instanceId)) continue;

        const pMons = player.monsterZones.filter(Boolean);
        if (pMons.length === 0) {
          record(engine.declareAttack('enemy', att.instanceId, null));
          continue;
        }

        // Boss/Rival escolhem o alvo vencível mais forte que este atacante consegue derrotar
        const beatable = pMons
          .filter((pm) => {
            if (pm.faceDown) return att.currentAtk >= (isBoss ? 1500 : 1300);
            return pm.position === 'ATK' ? att.currentAtk > pm.currentAtk : att.currentAtk > pm.currentDef;
          })
          .sort((a, b) => {
            // Priorizar dano letal se atacar monstro em ATK
            const dmgA = !a.faceDown && a.position === 'ATK' ? att.currentAtk - a.currentAtk : 0;
            const dmgB = !b.faceDown && b.position === 'ATK' ? att.currentAtk - b.currentAtk : 0;
            if (dmgB >= player.lp) return 1;
            if (dmgA >= player.lp) return -1;
            return b.currentAtk - a.currentAtk;
          });

        if (beatable[0]) {
          record(engine.declareAttack('enemy', att.instanceId, beatable[0].instanceId));
        } else if (isBoss) {
          // Boss aceita troca 1-por-1 se tiver outro atacante pronto para bater direto
          const tieTarget = pMons.find((pm) => !pm.faceDown && pm.position === 'ATK' && pm.currentAtk === att.currentAtk);
          const otherReady = ai.monsterZones.some(
            (m) => m && m.instanceId !== att.instanceId && !m.faceDown && m.position === 'ATK' && !m.hasAttacked,
          );
          if (tieTarget && otherReady) {
            record(engine.declareAttack('enemy', att.instanceId, tieTarget.instanceId));
          }
        }
      }
    }
  }

  // FASE 8: Encerrar turno
  if (!engine.winner && engine.activePlayer === 'enemy') {
    record(engine.endTurn('enemy'));
  }

  engine.events = collectedEvents;
  return engine.getState();
}
