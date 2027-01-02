/**
 * Motor Puro de Duelo Speed Duel / Roguelite 3x3 (`DuelEngine3x3`).
 * - Tabuleiro 3x3: 3 zonas de Monstros + 3 zonas de Magias/Armadilhas por lado.
 * - LP persistente configurável (ex.: 4000 LP inicial da run) + escudo de onda por relíquia.
 * - Tributos simplificados: Nível 1–4 (0), Nível 5–6 (1), Nível 7+ (2).
 * - Fases rápidas: DRAW -> MAIN -> BATTLE -> END.
 * - Suporte a upgrades permanentes de +ATK por carta do deck, passivas de Boss e efeitos modulares.
 */

import { executeSmartEnemyTurn } from './biome-ai.js';

export const BOARD_SLOTS = 3;

function createRng(seed) {
  let state = (Number(seed) >>> 0) || 202701;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function opposite(side) {
  return side === 'player' ? 'enemy' : 'player';
}

export class DuelEngine3x3 {
  constructor(options) {
    this.cardLookup = options.cardLookup; // (cardId) => normalizedCard
    this.rng = createRng(options.seed ?? Date.now());
    this.shuffleDecks = options.shuffleDecks ?? true;
    this.nextSeq = 1;

    this.playerRelics = new Set(options.playerRelicIds || []);
    this.enemyPassive = options.enemyPassive || null;
    this.enemyRole = options.enemyRole || 'common';

    this.turn = 1;
    this.activePlayer = options.startingPlayer || 'player';
    this.phase = 'MAIN';
    this.winner = null;
    this.winReason = '';
    this.log = [];
    this.events = [];

    const playerAtkBonus = this.playerRelics.has('power_core') ? 200 : 0;
    const enemyAtkBonus = this.getEnemyPassiveAtkBonus();

    this.sides = {
      player: this.buildSideState({
        side: 'player',
        name: options.playerName || 'Duelista',
        lp: Math.max(1, Number(options.playerLp ?? 4000)),
        maxLp: Math.max(4000, Number(options.playerMaxLp ?? 4000)),
        shield: this.playerRelics.has('wave_shield') ? 500 : 0,
        globalAtkBonus: playerAtkBonus,
        deckEntries: options.playerDeckEntries || [],
      }),
      enemy: this.buildSideState({
        side: 'enemy',
        name: options.enemyName || 'Oponente',
        lp: Math.max(500, Number(options.enemyLp ?? 2600)),
        maxLp: Math.max(500, Number(options.enemyLp ?? 2600)),
        shield: 0,
        globalAtkBonus: enemyAtkBonus,
        deckEntries: options.enemyDeckEntries || [],
      }),
    };

    // Mão inicial ágil de Speed Duel: 4 cartas (+1 com relíquia ou passiva de boss)
    const playerInitialDraw = 4 + (this.playerRelics.has('draw_turn_1') ? 1 : 0);
    const enemyInitialDraw =
      4 + (this.enemyPassive && (this.enemyPassive.id === 'boss_domino' || this.enemyPassive.id === 'boss_cyber') ? 1 : 0);

    this.drawCards('player', playerInitialDraw, false);
    this.drawCards('enemy', enemyInitialDraw, false);

    // Relíquia Pulso de Abertura (400 de dano inicial ao oponente)
    if (this.playerRelics.has('first_strike_burn')) {
      this.applyDamage('enemy', 400, 'Relíquia Pulso de Abertura');
    }

    // Passivas de dano inicial do Bioma Reino das Sombras
    if (this.enemyPassive?.id === 'shadow_drain') {
      this.applyDamage('player', 200, 'Dreno Sombrio (Rival)');
    } else if (this.enemyPassive?.id === 'boss_shadow') {
      this.applyDamage('player', 300, 'Maldição Milenar (Boss)');
    }

    this.pushLog(`Duelo iniciado! Turno 1 — ${this.sides[this.activePlayer].name} na Main Phase.`);
    this.pushEvent({ kind: 'PHASE', side: this.activePlayer, phase: this.phase, text: 'Turno 1 — MAIN' });
  }

  getEnemyPassiveAtkBonus() {
    switch (this.enemyPassive?.id) {
      case 'rival_edge':
        return 150;
      case 'academy_tempo':
      case 'shadow_drain':
        return 200;
      case 'boss_domino':
      case 'cyber_overclock':
        return 250;
      case 'boss_academy':
        return 300;
      case 'boss_shadow':
        return 350;
      case 'boss_cyber':
        return 400;
      default:
        return 0;
    }
  }

  buildSideState({ side, name, lp, maxLp, shield, globalAtkBonus, deckEntries }) {
    const deck = deckEntries.map((entry) => {
      const cardId = typeof entry === 'number' ? entry : entry.cardId;
      const bonusAtk = typeof entry === 'object' ? Number(entry.bonusAtk || 0) : 0;
      const def = this.cardLookup(cardId);
      const baseAtk = def?.atk ?? 0;
      const baseDef = def?.def ?? 0;
      return {
        instanceId: `${side}-${this.nextSeq++}`,
        cardId,
        uid: typeof entry === 'object' ? entry.uid : undefined,
        side,
        position: 'ATK',
        faceDown: false,
        baseAtk,
        baseDef,
        permBonusAtk: bonusAtk,
        tempAtkMod: 0,
        currentAtk: Math.max(0, baseAtk + bonusAtk + globalAtkBonus),
        currentDef: baseDef,
        summonedTurn: 0,
        hasAttacked: false,
      };
    });

    if (this.shuffleDecks) {
      for (let i = deck.length - 1; i > 0; i -= 1) {
        const j = Math.floor(this.rng() * (i + 1));
        const tmp = deck[i];
        deck[i] = deck[j];
        deck[j] = tmp;
      }
    }

    return {
      side,
      name,
      lp,
      maxLp,
      shield,
      globalAtkBonus,
      hand: [],
      deck,
      monsterZones: [null, null, null],
      spellTrapZones: [null, null, null],
      gy: [],
      normalSummonsLeft: 1,
    };
  }

  getRequiredTributes(cardId, side = 'player') {
    const def = this.cardLookup(cardId);
    const level = Number(def?.level ?? 4);
    const hasDiscount = side === 'player' && this.playerRelics.has('tribute_discount');
    if (level <= 4) return 0;
    if (level <= 6) return hasDiscount ? 0 : 1;
    return hasDiscount ? 1 : 2;
  }

  recalcStats() {
    for (const sideKey of ['player', 'enemy']) {
      const s = this.sides[sideKey];
      const hasPrism = sideKey === 'player' && this.playerRelics.has('light_dark_prism');
      for (const mon of s.monsterZones) {
        if (!mon) continue;
        const def = this.cardLookup(mon.cardId);
        const prismBonus =
          hasPrism && !mon.faceDown && (def?.attribute === 'LIGHT' || def?.attribute === 'DARK') ? 300 : 0;
        mon.currentAtk = Math.max(0, mon.baseAtk + mon.permBonusAtk + s.globalAtkBonus + mon.tempAtkMod + prismBonus);
        mon.currentDef = Math.max(0, mon.baseDef);
      }
    }
  }

  getState() {
    this.recalcStats();
    const cloneCard = (c) => (c ? { ...c } : null);
    const cloneSide = (s) => ({
      side: s.side,
      name: s.name,
      lp: s.lp,
      maxLp: s.maxLp,
      shield: s.shield,
      globalAtkBonus: s.globalAtkBonus,
      hand: s.hand.map(cloneCard),
      deckCount: s.deck.length,
      monsterZones: s.monsterZones.map(cloneCard),
      spellTrapZones: s.spellTrapZones.map(cloneCard),
      gy: s.gy.map(cloneCard),
      normalSummonsLeft: s.normalSummonsLeft,
    });

    return {
      turn: this.turn,
      activePlayer: this.activePlayer,
      phase: this.phase,
      winner: this.winner,
      winReason: this.winReason,
      sides: {
        player: cloneSide(this.sides.player),
        enemy: cloneSide(this.sides.enemy),
      },
      enemyPassive: this.enemyPassive,
      log: [...this.log],
      events: [...this.events],
    };
  }

  consumeEvents() {
    const copy = [...this.events];
    this.events = [];
    return copy;
  }

  /* ================= AÇÕES DO JOGADOR / MOTOR ================= */

  advancePhase(side = this.activePlayer) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');

    if (this.phase === 'DRAW') {
      this.phase = 'MAIN';
      this.pushEvent({ kind: 'PHASE', side, phase: 'MAIN', text: 'Main Phase' });
      return this.success();
    }
    if (this.phase === 'MAIN') {
      if (this.turn === 1) {
        return this.endTurn(side);
      }
      this.phase = 'BATTLE';
      this.pushLog(`${this.sides[side].name} entrou na Battle Phase.`);
      this.pushEvent({ kind: 'PHASE', side, phase: 'BATTLE', text: 'Battle Phase' });
      return this.success();
    }
    return this.endTurn(side);
  }

  endTurn(side = this.activePlayer) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');

    const endingBoard = this.sides[side];
    this.phase = 'END';

    // Limite de 6 cartas na mão na End Phase
    while (endingBoard.hand.length > 6) {
      const disc = endingBoard.hand.pop();
      if (disc) {
        endingBoard.gy.push(disc);
        this.pushLog(`${endingBoard.name} descartou ${this.cardName(disc.cardId)} (limite de 6 cartas).`);
      }
    }

    const nextSide = opposite(side);
    this.activePlayer = nextSide;
    this.turn += 1;
    this.phase = 'DRAW';

    const nextBoard = this.sides[nextSide];
    nextBoard.normalSummonsLeft = 1;
    for (const m of nextBoard.monsterZones) {
      if (m) m.hasAttacked = false;
    }

    // Passiva de regeneração do Boss da Academia
    if (nextSide === 'enemy' && this.enemyPassive?.id === 'boss_academy') {
      this.applyHeal('enemy', 200, 'Graduação de Elite');
    }

    // Compra da Draw Phase (se o deck acabar no Speed Duel Roguelite, embaralha o GY de volta para manter fluidez, ou derrota se 0 cartas totais)
    if (nextBoard.deck.length === 0 && nextBoard.gy.length > 0) {
      nextBoard.deck = nextBoard.gy.splice(0, nextBoard.gy.length);
      this.pushLog(`${nextBoard.name} reciclou o Cemitério de volta ao Deck!`);
    }
    const drew = this.drawCards(nextSide, 1, true);
    if (!drew) return this.success();

    this.phase = 'MAIN';
    this.pushLog(`Turno ${this.turn} — ${nextBoard.name} comprou 1 carta (MAIN).`);
    this.pushEvent({ kind: 'PHASE', side: nextSide, phase: 'MAIN', text: `Turno ${this.turn} — MAIN` });
    return this.success();
  }

  summonMonster(side, instanceId, { position = 'ATK', tributeIds = [] } = {}) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');
    if (this.phase !== 'MAIN') return this.fail('Invocações só são permitidas na Main Phase.');

    const board = this.sides[side];
    if (board.normalSummonsLeft <= 0) {
      return this.fail('Você já usou sua invocação normal neste turno.');
    }

    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx === -1) return this.fail('Carta não encontrada na mão.');
    const card = board.hand[handIdx];
    const def = this.cardLookup(card.cardId);
    if (!def || def.frameType === 'spell' || def.frameType === 'trap') {
      return this.fail('Apenas Monstros podem ser invocados na zona de monstros.');
    }

    const reqTribs = this.getRequiredTributes(def.id, side);
    if (tributeIds.length < reqTribs) {
      return this.fail(`${def.name} (Nível ${def.level}) exige ${reqTribs} tributo(s).`);
    }

    const tribSlots = [];
    const seen = new Set();
    for (let i = 0; i < reqTribs; i += 1) {
      const tid = tributeIds[i];
      if (!tid || seen.has(tid)) return this.fail('Tributos inválidos ou duplicados.');
      seen.add(tid);
      const slot = board.monsterZones.findIndex((m) => m?.instanceId === tid);
      if (slot === -1) return this.fail('Tributo selecionado não está no campo.');
      tribSlots.push(slot);
    }

    if (reqTribs === 0 && board.monsterZones.every((z) => z !== null)) {
      return this.fail('Todas as 3 zonas de Monstros estão ocupadas.');
    }

    // Enviar tributos ao Cemitério
    for (const slot of tribSlots) {
      const t = board.monsterZones[slot];
      board.monsterZones[slot] = null;
      if (t) board.gy.push(t);
    }

    const openSlot = board.monsterZones.findIndex((z) => z === null);
    if (openSlot === -1) return this.fail('Nenhuma zona de Monstro livre.');

    board.hand.splice(handIdx, 1);
    card.position = position === 'SET_DEF' ? 'SET_DEF' : 'ATK';
    card.faceDown = card.position === 'SET_DEF';
    card.summonedTurn = this.turn;
    card.hasAttacked = false;
    board.monsterZones[openSlot] = card;
    board.normalSummonsLeft -= 1;
    this.recalcStats();

    if (card.faceDown) {
      this.pushLog(`${board.name} baixou 1 monstro em Defesa fechada.`);
      this.pushEvent({ kind: 'SUMMON', side, slot: openSlot, cardId: def.id, faceDown: true });
      return this.success();
    }

    this.pushLog(
      `${board.name} invocou ${def.name} (ATK ${card.currentAtk})${reqTribs > 0 ? ` com ${reqTribs} tributo(s)` : ''}!`,
    );
    this.pushEvent({ kind: 'SUMMON', side, slot: openSlot, cardId: def.id, faceDown: false });

    if (def.effect?.trigger === 'ON_SUMMON') {
      this.executeEffect(side, def.effect, card);
    }

    return this.success();
  }

  changePosition(side, instanceId) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');
    if (this.phase !== 'MAIN') return this.fail('Troque de posição na Main Phase.');

    const board = this.sides[side];
    const mon = board.monsterZones.find((m) => m?.instanceId === instanceId);
    if (!mon) return this.fail('Monstro não encontrado.');
    if (mon.summonedTurn === this.turn) {
      return this.fail('Não é possível mudar a posição no mesmo turno da invocação.');
    }

    if (mon.faceDown) {
      mon.faceDown = false;
      mon.position = 'ATK';
      this.pushLog(`${board.name} virou ${this.cardName(mon.cardId)} para ATK!`);
    } else {
      mon.position = mon.position === 'ATK' ? 'DEF' : 'ATK';
      this.pushLog(`${board.name} colocou ${this.cardName(mon.cardId)} em ${mon.position}.`);
    }
    return this.success();
  }

  activateSpell(side, instanceId) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');
    if (this.phase !== 'MAIN') return this.fail('Magias só podem ser ativadas na Main Phase.');

    const board = this.sides[side];
    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx === -1) return this.fail('Magia não encontrada na mão.');
    const card = board.hand[handIdx];
    const def = this.cardLookup(card.cardId);
    if (!def || def.frameType !== 'spell') {
      return this.fail('Esta carta não é uma Magia ativável diretamente.');
    }

    board.hand.splice(handIdx, 1);
    board.gy.push(card);
    this.pushLog(`${board.name} ativou a Magia ${def.name}!`);
    this.pushEvent({ kind: 'EFFECT', side, cardId: def.id, text: `${def.name} ativada!` });

    if (def.effect) {
      this.executeEffect(side, def.effect, card);
    }

    return this.success();
  }

  setSpellTrap(side, instanceId) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');
    if (this.phase !== 'MAIN') return this.fail('Baixe Magias/Armadilhas na Main Phase.');

    const board = this.sides[side];
    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx === -1) return this.fail('Carta não encontrada na mão.');
    const card = board.hand[handIdx];
    const def = this.cardLookup(card.cardId);
    if (!def || (def.frameType !== 'spell' && def.frameType !== 'trap')) {
      return this.fail('Apenas Magias e Armadilhas podem ser baixadas na zona S/T.');
    }

    const slot = board.spellTrapZones.findIndex((z) => z === null);
    if (slot === -1) return this.fail('Todas as 3 zonas de Magia/Armadilha estão ocupadas.');

    board.hand.splice(handIdx, 1);
    card.faceDown = true;
    card.position = 'SET_ST';
    card.summonedTurn = this.turn;
    board.spellTrapZones[slot] = card;
    this.pushLog(`${board.name} baixou 1 carta na Zona de Armadilhas/Magias.`);
    return this.success();
  }

  declareAttack(side, attackerId, targetId = null) {
    if (this.winner) return this.fail('O duelo já terminou.');
    if (side !== this.activePlayer) return this.fail('Não é o seu turno.');
    if (this.turn === 1) return this.fail('Não é possível atacar no Turno 1.');
    if (this.phase !== 'BATTLE') return this.fail('Ataques só podem ser declarados na Battle Phase.');

    const board = this.sides[side];
    const oppSide = opposite(side);
    const oppBoard = this.sides[oppSide];

    const attackerSlot = board.monsterZones.findIndex((m) => m?.instanceId === attackerId);
    if (attackerSlot === -1) return this.fail('Monstro atacante não encontrado.');
    const attacker = board.monsterZones[attackerSlot];
    if (attacker.faceDown || attacker.position !== 'ATK') {
      return this.fail('Apenas monstros virados para cima em ATK podem atacar.');
    }
    if (attacker.hasAttacked) {
      return this.fail(`${this.cardName(attacker.cardId)} já atacou neste turno.`);
    }

    const oppMonsters = oppBoard.monsterZones.filter(Boolean);
    if (targetId) {
      const exists = oppMonsters.some((m) => m.instanceId === targetId);
      if (!exists) return this.fail('Alvo de ataque inválido.');
    } else if (oppMonsters.length > 0) {
      return this.fail('Destrua os monstros do oponente antes de atacar diretamente.');
    }

    attacker.hasAttacked = true;
    this.recalcStats();
    this.pushEvent({
      kind: 'ATTACK',
      side,
      attackerSlot,
      attackerCardId: attacker.cardId,
      targetId,
    });

    // Disparar efeito ON_ATTACK do atacante
    const attackerDef = this.cardLookup(attacker.cardId);
    if (attackerDef?.effect?.trigger === 'ON_ATTACK') {
      this.executeEffect(side, attackerDef.effect, attacker);
      if (this.winner) return this.success();
    }

    // Verificar Armadilha reativa baixada do oponente (ex.: Mirror Force, Sakuretsu Armor, Magic Cylinder)
    const trapSlot = oppBoard.spellTrapZones.findIndex((st) => {
      if (!st) return false;
      const d = this.cardLookup(st.cardId);
      return d?.frameType === 'trap' && d.effect?.trigger === 'ON_ENEMY_ATTACK';
    });

    if (trapSlot !== -1) {
      const trapCard = oppBoard.spellTrapZones[trapSlot];
      oppBoard.spellTrapZones[trapSlot] = null;
      oppBoard.gy.push(trapCard);
      const trapDef = this.cardLookup(trapCard.cardId);
      this.pushLog(`⚡ ARMADILHA ATIVADA! ${oppBoard.name} revelou ${trapDef.name}!`);
      this.pushEvent({ kind: 'TRAP_TRIGGER', side: oppSide, cardId: trapDef.id, text: trapDef.name });

      // Relíquia Bastião de Armadilhas (+300 dano extra ao disparar armadilha do jogador)
      if (oppSide === 'player' && this.playerRelics.has('trap_mastery')) {
        this.applyDamage(side, 300, 'Relíquia Bastião de Armadilhas');
      }

      if (trapDef.effect.action === 'DESTROY_ALL_ENEMY') {
        for (let i = 0; i < board.monsterZones.length; i += 1) {
          const m = board.monsterZones[i];
          if (m && !m.faceDown && m.position === 'ATK') {
            this.destroyMonster(side, i);
          }
        }
        return this.success();
      }
      if (trapDef.effect.action === 'DESTROY_ATTACKER') {
        this.destroyMonster(side, attackerSlot);
        return this.success();
      }
      if (trapDef.effect.action === 'REFLECT_ATTACK') {
        this.applyDamage(side, attacker.currentAtk, `${trapDef.name} refletiu o ataque!`);
        return this.success();
      }
      this.executeEffect(oppSide, trapDef.effect, trapCard);
      return this.success();
    }

    // Ataque direto
    if (!targetId) {
      this.pushLog(`${this.cardName(attacker.cardId)} atacou DIRETAMENTE!`);
      this.applyDamage(oppSide, attacker.currentAtk, `Ataque direto de ${this.cardName(attacker.cardId)}`);
      return this.success();
    }

    const defSlot = oppBoard.monsterZones.findIndex((m) => m?.instanceId === targetId);
    const defender = oppBoard.monsterZones[defSlot];
    if (!defender) return this.success();

    if (defender.faceDown) {
      defender.faceDown = false;
      defender.position = 'DEF';
      this.pushLog(`${this.cardName(defender.cardId)} foi revelado em Defesa (DEF ${defender.currentDef})!`);
    }

    const triggerPlayerBattleKillRelics = () => {
      if (side !== 'player' || this.winner) return;
      if (this.playerRelics.has('battle_scavenge')) {
        this.drawCards('player', 1, false);
        this.pushLog('♻ Relíquia Reciclagem Tática: comprou 1 carta!');
      }
      if (this.playerRelics.has('vampiric_drain')) {
        this.applyHeal('player', 200, 'Relíquia Dreno Holográfico');
      }
    };

    if (defender.position === 'ATK') {
      if (attacker.currentAtk > defender.currentAtk) {
        const diff = attacker.currentAtk - defender.currentAtk;
        this.destroyMonster(oppSide, defSlot);
        this.applyDamage(oppSide, diff, `${this.cardName(attacker.cardId)} destruiu ${this.cardName(defender.cardId)}`);
        triggerPlayerBattleKillRelics();
      } else if (attacker.currentAtk < defender.currentAtk) {
        const diff = defender.currentAtk - attacker.currentAtk;
        this.destroyMonster(side, attackerSlot);
        this.applyDamage(side, diff, `${this.cardName(defender.cardId)} contra-atacou!`);
      } else {
        this.pushLog(`Empate de ATK (${attacker.currentAtk}): ambos destruídos!`);
        this.destroyMonster(side, attackerSlot);
        this.destroyMonster(oppSide, defSlot);
      }
    } else {
      // ATK vs DEF
      if (attacker.currentAtk > defender.currentDef) {
        this.destroyMonster(oppSide, defSlot);
        triggerPlayerBattleKillRelics();
      } else if (attacker.currentAtk < defender.currentDef) {
        const recoil = defender.currentDef - attacker.currentAtk;
        this.applyDamage(side, recoil, `Defesa de ${this.cardName(defender.cardId)} bloqueou o golpe!`);
      } else {
        this.pushLog(`Ataque empatou com a DEF (${defender.currentDef}).`);
      }
    }

    return this.success();
  }

  /* ================= IA TÁTICA TEMÁTICA (DELEGADA AO BIOME-AI) ================= */

  runEnemyTurn() {
    return executeSmartEnemyTurn(this, this.enemyRole);
  }

  /* ================= HELPERS INTERNOS ================= */

  executeEffect(side, effect, sourceCard) {
    const opp = opposite(side);
    const board = this.sides[side];
    const oppBoard = this.sides[opp];
    const val = Number(effect.value || 1);

    switch (effect.action) {
      case 'DRAW':
        this.drawCards(side, val, false);
        break;
      case 'DAMAGE_LP':
        this.applyDamage(opp, val, `Efeito de ${this.cardName(sourceCard.cardId)}`);
        break;
      case 'HEAL_LP':
        this.applyHeal(side, val, `Efeito de ${this.cardName(sourceCard.cardId)}`);
        break;
      case 'BUFF_ATK': {
        const target =
          board.monsterZones.find((m) => m?.instanceId === sourceCard.instanceId) ||
          board.monsterZones.filter(Boolean).sort((a, b) => b.currentAtk - a.currentAtk)[0];
        if (target) {
          target.tempAtkMod += val;
          this.recalcStats();
          this.pushLog(`${this.cardName(target.cardId)} ganhou +${val} ATK!`);
        }
        break;
      }
      case 'DESTROY_ENEMY': {
        const targets = oppBoard.monsterZones
          .map((m, idx) => ({ m, idx }))
          .filter((x) => x.m !== null)
          .sort((a, b) => b.m.currentAtk - a.m.currentAtk);
        if (targets[0]) {
          this.destroyMonster(opp, targets[0].idx);
        }
        break;
      }
      case 'DESTROY_ALL_ENEMY': {
        for (let i = 0; i < oppBoard.monsterZones.length; i += 1) {
          if (oppBoard.monsterZones[i]) {
            this.destroyMonster(opp, i);
          }
        }
        break;
      }
      default:
        break;
    }
  }

  destroyMonster(side, slotIdx) {
    const board = this.sides[side];
    const mon = board.monsterZones[slotIdx];
    if (!mon) return;
    board.monsterZones[slotIdx] = null;
    board.gy.push(mon);
    this.pushLog(`${this.cardName(mon.cardId)} foi destruído!`);
    this.pushEvent({ kind: 'DESTROY', side, slot: slotIdx, cardId: mon.cardId });

    const def = this.cardLookup(mon.cardId);
    if (!this.winner && def?.effect?.trigger === 'ON_DESTROY') {
      this.executeEffect(side, def.effect, mon);
    }
  }

  drawCards(side, count, failOnEmpty) {
    const board = this.sides[side];
    for (let i = 0; i < count; i += 1) {
      const next = board.deck.shift();
      if (!next) {
        if (failOnEmpty) {
          this.finishDuel(opposite(side), `${board.name} ficou sem cartas (Deck-Out).`);
          return false;
        }
        return true;
      }
      board.hand.push(next);
    }
    return true;
  }

  applyDamage(targetSide, amount, reason) {
    if (amount <= 0 || this.winner) return;
    const board = this.sides[targetSide];
    let remaining = amount;

    if (board.shield > 0) {
      const absorbed = Math.min(board.shield, remaining);
      board.shield -= absorbed;
      remaining -= absorbed;
      if (absorbed > 0) {
        this.pushLog(`🛡 Escudo absorveu ${absorbed} de dano de ${board.name}!`);
      }
    }

    if (remaining > 0) {
      board.lp = Math.max(0, board.lp - remaining);
      this.pushLog(`${board.name} sofreu -${remaining} LP (${reason}). LP: ${board.lp}`);
      this.pushEvent({ kind: 'DAMAGE', side: targetSide, amount: remaining, text: reason });
    }

    if (board.lp <= 0) {
      this.finishDuel(opposite(targetSide), `${board.name} chegou a 0 LP!`);
    }
  }

  applyHeal(targetSide, amount, reason) {
    if (amount <= 0 || this.winner) return;
    const board = this.sides[targetSide];
    board.lp = Math.min(board.maxLp, board.lp + amount);
    this.pushLog(`${board.name} recuperou +${amount} LP (${reason}). LP: ${board.lp}`);
    this.pushEvent({ kind: 'HEAL', side: targetSide, amount, text: reason });
  }

  finishDuel(winner, reason) {
    if (this.winner) return;
    this.winner = winner;
    this.winReason = reason;
    this.pushLog(`🏁 FIM DO DUELO: ${reason}`);
    this.pushEvent({ kind: 'WIN', side: winner, text: reason });
  }

  cardName(cardId) {
    return this.cardLookup(cardId)?.name || `Carta #${cardId}`;
  }

  pushLog(text) {
    this.log.push(text);
    if (this.log.length > 80) this.log.shift();
  }

  pushEvent(ev) {
    this.events.push(ev);
  }

  success() {
    return { ok: true, state: this.getState(), events: this.consumeEvents() };
  }

  fail(error) {
    return { ok: false, error, state: this.getState(), events: [] };
  }
}
