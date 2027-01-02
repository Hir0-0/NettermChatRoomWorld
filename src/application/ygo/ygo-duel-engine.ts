/**
 * Motor de Duelo YGOPro2-Style (`YgoDuelEngine`) — Camada Application (REA, ZERO I/O).
 *
 * Regras suportadas:
 *  - Duelo 1v1 (8000 LP, mão inicial 5 cartas, limite de 6 na End Phase, Turno 1 sem ataque).
 *  - Fases: DP -> SP -> MP1 -> BP -> MP2 -> EP.
 *  - 1 Normal Summon/Set por turno, Tributos (Nv 5-6 = 1 tributo, Nv 7+ = 2 tributos),
 *    Special Summon da mão (ex.: Cyber Dragon), Flip Summon, mudança de posição ATK <-> DEF.
 *  - Extra Deck completo: Fusion (Polymerization / efeito / invocação guiada), Synchro (Tuner + soma de níveis),
 *    Xyz (mesmo nível + overlays + detach) e Link (soma de rating, sempre em ATK).
 *  - Pilha de Corrente (Chain LIFO) com janelas de resposta para Quick-Play Spells, Traps,
 *    Counter Traps (ex.: Solemn Judgment), Hand Traps (Kuriboh) e Quick Effects (Utopia / Stardust).
 *  - Combate completo: ATK vs ATK, ATK vs DEF (com revelação de SET_DEF e trigger ON_FLIP),
 *    dano perfurante (Cyber End Dragon), dano de efeito Flame Wingman, ataque direto, GY, Banished e Exodia.
 *  - Hooks prontos para Relíquias Roguelike da Etapa 3 (sem dependência de I/O).
 */

import { domainError, err as resultErr, ok, type ErrorCode, type Result } from '../../domain/result.js';

function err(code: ErrorCode, message: string): Result<never> {
  return resultErr(domainError(code, message));
}
import type {
  YgoCard,
  YgoCardPosition,
  YgoChainLink,
  YgoDuelState,
  YgoFieldCardInstance,
  YgoPhase,
  YgoPlayerBoard,
  YgoPlayerSide,
  YgoZoneName,
} from '../../domain/ygo-types.js';
import {
  resolveCardEffect,
  type ResolvedCardEffect,
} from './ygo-effect-resolver.js';
import type { YgoEffectOp } from './ygo-curated-effects.js';

export const EXODIA_CARD_IDS: readonly number[] = [
  33396948, // Exodia the Forbidden One
  7902349,  // Left Arm of the Forbidden One
  70903634, // Right Arm of the Forbidden One
  44519536, // Left Leg of the Forbidden One
  8124921,  // Right Leg of the Forbidden One
];

export type YgoExtraSummonMethod = 'fusion' | 'synchro' | 'xyz' | 'link';

export type YgoDuelAction =
  | { readonly type: 'ADVANCE_PHASE'; readonly side: YgoPlayerSide }
  | { readonly type: 'END_TURN'; readonly side: YgoPlayerSide }
  | {
      readonly type: 'NORMAL_SUMMON';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
      readonly position?: 'ATK' | 'SET_DEF';
      readonly tributeIds?: readonly string[];
    }
  | {
      readonly type: 'SPECIAL_SUMMON_HAND';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
      readonly position?: 'ATK' | 'DEF';
    }
  | {
      readonly type: 'FLIP_SUMMON';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
      readonly targetInstanceId?: string;
    }
  | {
      readonly type: 'CHANGE_POSITION';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
    }
  | {
      readonly type: 'SET_SPELL_TRAP';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
    }
  | {
      readonly type: 'ACTIVATE_CARD';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
      readonly targetInstanceId?: string;
      readonly fusionExtraInstanceId?: string;
      readonly fusionMaterialIds?: readonly string[];
    }
  | {
      readonly type: 'EXTRA_SUMMON';
      readonly side: YgoPlayerSide;
      readonly method: YgoExtraSummonMethod;
      readonly extraCardInstanceId: string;
      readonly materialIds: readonly string[];
      readonly position?: 'ATK' | 'DEF';
    }
  | {
      readonly type: 'DETACH_XYZ';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
    }
  | {
      readonly type: 'DECLARE_ATTACK';
      readonly side: YgoPlayerSide;
      readonly attackerId: string;
      readonly targetId?: string;
    }
  | {
      readonly type: 'CHAIN_ACTIVATE';
      readonly side: YgoPlayerSide;
      readonly instanceId: string;
      readonly targetInstanceId?: string;
    }
  | {
      readonly type: 'PASS_RESPONSE';
      readonly side: YgoPlayerSide;
    }
  | {
      readonly type: 'USE_RELIC';
      readonly side: YgoPlayerSide;
      readonly relicId: string;
      readonly choice?: 'monster' | 'spell';
    }
  | { readonly type: 'SURRENDER'; readonly side: YgoPlayerSide };

export interface YgoPendingResponseWindow {
  readonly kind: 'SUMMON' | 'ATTACK' | 'SPELL_TRAP';
  readonly responder: YgoPlayerSide;
  readonly triggerSide: YgoPlayerSide;
  readonly triggerInstanceId?: string;
  readonly attackerId?: string;
  readonly targetId?: string;
  readonly passedSides: readonly YgoPlayerSide[];
}

export interface YgoDuelEvent {
  readonly kind:
    | 'SUMMON'
    | 'EXTRA_SUMMON'
    | 'ATTACK'
    | 'DAMAGE'
    | 'HEAL'
    | 'DESTROY'
    | 'CHAIN'
    | 'CHAIN_RESOLVE'
    | 'PHASE'
    | 'DRAW'
    | 'EFFECT'
    | 'WIN';
  readonly side: YgoPlayerSide;
  readonly message: string;
  readonly amount?: number;
  readonly cardId?: number;
}

export interface YgoExtraSummonOption {
  readonly method: YgoExtraSummonMethod;
  readonly extraCardInstanceId: string;
  readonly extraCardId: number;
  readonly extraCardName: string;
  readonly materialIds: readonly string[];
}

export interface YgoDuelSnapshot extends YgoDuelState {
  readonly pendingWindow: YgoPendingResponseWindow | null;
  readonly attackLockTurns: Readonly<Record<YgoPlayerSide, number>>;
  readonly events: readonly YgoDuelEvent[];
  readonly activeRelicIds: Readonly<Record<YgoPlayerSide, readonly string[]>>;
}

export interface YgoDuelSetupOptions {
  readonly duelId?: string;
  readonly playerName?: string;
  readonly aiName?: string;
  readonly playerDeckIds: readonly number[];
  readonly playerExtraDeckIds?: readonly number[];
  readonly aiDeckIds: readonly number[];
  readonly aiExtraDeckIds?: readonly number[];
  readonly cardRegistry: ReadonlyMap<number, YgoCard>;
  readonly playerLp?: number;
  readonly aiLp?: number;
  readonly startingPlayer?: YgoPlayerSide;
  readonly seed?: number;
  readonly shuffleDecks?: boolean;
  readonly allowResponseWindows?: boolean;
  readonly playerRelicIds?: readonly string[];
  readonly aiRelicIds?: readonly string[];
}

interface MutableFieldCard {
  instanceId: string;
  cardId: number;
  owner: YgoPlayerSide;
  controller: YgoPlayerSide;
  position: YgoCardPosition;
  faceDown: boolean;
  currentAtk: number;
  currentDef: number;
  atkMod: number;
  defMod: number;
  summonedTurn: number;
  hasAttacked: boolean;
  changedPositionTurn: number;
  overlays: MutableFieldCard[];
  counters: Record<string, number>;
  /** Modificador contínuo recalculado (Dark Magician Girl, Decode Talker, Relíquias) */
  continuousAtkBonus: number;
  /** Se já ativou efeito de ignição neste turno */
  activatedEffectTurn: number;
  /** Se é Token gerado por efeito (desaparece ao sair do campo, sem ir ao GY) */
  isToken?: boolean;
  tokenName?: string;
}

interface MutablePlayerBoard {
  side: YgoPlayerSide;
  name: string;
  lp: number;
  maxLp: number;
  hand: MutableFieldCard[];
  deck: MutableFieldCard[];
  extraDeck: MutableFieldCard[];
  monsterZones: (MutableFieldCard | null)[];
  spellTrapZones: (MutableFieldCard | null)[];
  fieldZone: MutableFieldCard | null;
  gy: MutableFieldCard[];
  banished: MutableFieldCard[];
  normalSummonsLeft: number;
}

interface InternalChainLink {
  linkNumber: number;
  activator: YgoPlayerSide;
  cardId: number;
  instanceId: string;
  sourceZone: YgoZoneName;
  effectSummary: string;
  resolved: ResolvedCardEffect;
  targets: string[];
  negated: boolean;
  fusionExtraInstanceId?: string;
  fusionMaterialIds?: readonly string[];
}

function opposite(side: YgoPlayerSide): YgoPlayerSide {
  return side === 'player' ? 'ai' : 'player';
}

function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1337;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

export class YgoDuelEngine {
  private readonly duelId: string;
  private readonly registry: ReadonlyMap<number, YgoCard>;
  private readonly rng: () => number;
  private readonly allowResponseWindows: boolean;
  private readonly relics: Record<YgoPlayerSide, string[]>;
  private readonly usedRelics: Record<YgoPlayerSide, Set<string>>;

  private nextInstanceSeq = 1;
  private turn = 1;
  private activePlayer: YgoPlayerSide;
  private phase: YgoPhase = 'MP1';
  private players: Record<YgoPlayerSide, MutablePlayerBoard>;
  private chain: InternalChainLink[] = [];
  private pendingWindow: YgoPendingResponseWindow | null = null;
  private pendingAttackNegated = false;
  private pendingEndBattlePhase = false;
  private attackLockTurns: Record<YgoPlayerSide, number> = { player: 0, ai: 0 };
  private winner: YgoPlayerSide | 'draw' | null = null;
  private winReason: string | undefined;
  private log: string[] = [];
  private events: YgoDuelEvent[] = [];

  constructor(options: YgoDuelSetupOptions) {
    this.duelId = options.duelId ?? `duel-${Date.now()}`;
    this.registry = options.cardRegistry;
    this.rng = createSeededRng(options.seed ?? 20270101);
    this.allowResponseWindows = options.allowResponseWindows ?? true;
    this.activePlayer = options.startingPlayer ?? 'player';
    this.relics = {
      player: [...(options.playerRelicIds ?? [])],
      ai: [...(options.aiRelicIds ?? [])],
    };
    this.usedRelics = {
      player: new Set<string>(),
      ai: new Set<string>(),
    };

    const playerLp = Math.max(100, options.playerLp ?? 8000);
    const aiLp = Math.max(100, options.aiLp ?? 8000);

    this.players = {
      player: this.createBoard(
        'player',
        options.playerName ?? 'Duelista',
        playerLp,
        options.playerDeckIds,
        options.playerExtraDeckIds ?? [],
        options.shuffleDecks ?? true,
      ),
      ai: this.createBoard(
        'ai',
        options.aiName ?? 'Oponente IA',
        aiLp,
        options.aiDeckIds,
        options.aiExtraDeckIds ?? [],
        options.shuffleDecks ?? true,
      ),
    };

    // Relíquia de início de duelo (ex.: +1000 LP extra ou +1 carta inicial)
    this.applyDuelStartRelics('player');
    this.applyDuelStartRelics('ai');

    // Mão inicial de 5 cartas para cada jogador
    this.drawCards('player', 5, false);
    this.drawCards('ai', 5, false);

    if (this.hasRelic('player', 'extra_opening_card')) {
      this.drawCards('player', 1, false);
    }
    if (this.hasRelic('ai', 'extra_opening_card')) {
      this.drawCards('ai', 1, false);
    }

    this.pushLog(`Duelo iniciado! Turno 1 — ${this.players[this.activePlayer].name} começa (MP1).`);
    this.pushEvent({
      kind: 'PHASE',
      side: this.activePlayer,
      message: `Turno 1 iniciado (${this.phase}).`,
    });

    this.checkExodiaWin();
  }

  /* ================= API PÚBLICA ================= */

  public getState(): YgoDuelSnapshot {
    this.recalculateContinuousStats();
    return {
      duelId: this.duelId,
      turn: this.turn,
      activePlayer: this.activePlayer,
      phase: this.phase,
      players: {
        player: this.snapshotBoard(this.players.player),
        ai: this.snapshotBoard(this.players.ai),
      },
      chain: this.chain.map((c): YgoChainLink => ({
        linkNumber: c.linkNumber,
        activator: c.activator,
        cardId: c.cardId,
        instanceId: c.instanceId,
        sourceZone: c.sourceZone,
        effectSummary: c.effectSummary,
        targets: [...c.targets],
        negated: c.negated,
      })),
      winner: this.winner,
      ...(this.winReason ? { winReason: this.winReason } : {}),
      log: [...this.log],
      pendingWindow: this.pendingWindow ? { ...this.pendingWindow, passedSides: [...this.pendingWindow.passedSides] } : null,
      attackLockTurns: { ...this.attackLockTurns },
      events: [...this.events],
      activeRelicIds: {
        player: [...this.relics.player],
        ai: [...this.relics.ai],
      },
    };
  }

  public getCardDef(cardId: number): YgoCard | undefined {
    return this.registry.get(cardId);
  }

  public dispatch(action: YgoDuelAction): Result<YgoDuelSnapshot> {
    if (this.winner) {
      return err('VALIDATION_ERROR', `O duelo já terminou (${this.winReason ?? this.winner}).`);
    }

    if (action.type === 'SURRENDER') {
      this.declareWinner(opposite(action.side), `${this.players[action.side].name} rendeu-se.`);
      return ok(this.getState());
    }

    // Se houver janela de resposta (Chain) aberta, apenas respostas ou PASS_RESPONSE ou DETACH_XYZ de resposta são aceitos
    if (this.pendingWindow) {
      if (action.type === 'PASS_RESPONSE') {
        return this.handlePassResponse(action.side);
      }
      if (action.type === 'CHAIN_ACTIVATE') {
        return this.handleChainActivate(action.side, action.instanceId, action.targetInstanceId);
      }
      if (action.type === 'DETACH_XYZ') {
        return this.handleDetachXyz(action.side, action.instanceId);
      }
      return err(
        'VALIDATION_ERROR',
        `Janela de resposta (${this.pendingWindow.kind}) aberta para ${this.pendingWindow.responder}. Responda com CHAIN_ACTIVATE ou PASS_RESPONSE.`,
      );
    }

    if (action.side !== this.activePlayer) {
      return err('VALIDATION_ERROR', `Não é o turno de ${action.side}. Turno ativo: ${this.activePlayer}.`);
    }

    switch (action.type) {
      case 'ADVANCE_PHASE':
        return this.handleAdvancePhase(action.side);
      case 'END_TURN':
        return this.handleEndTurn(action.side);
      case 'NORMAL_SUMMON':
        return this.handleNormalSummon(action);
      case 'SPECIAL_SUMMON_HAND':
        return this.handleSpecialSummonHand(action);
      case 'FLIP_SUMMON':
        return this.handleFlipSummon(action);
      case 'CHANGE_POSITION':
        return this.handleChangePosition(action.side, action.instanceId);
      case 'SET_SPELL_TRAP':
        return this.handleSetSpellTrap(action.side, action.instanceId);
      case 'ACTIVATE_CARD':
        return this.handleActivateCard(action);
      case 'EXTRA_SUMMON':
        return this.handleExtraSummon(action);
      case 'DETACH_XYZ':
        return this.handleDetachXyz(action.side, action.instanceId);
      case 'DECLARE_ATTACK':
        return this.handleDeclareAttack(action.side, action.attackerId, action.targetId);
      case 'USE_RELIC':
        return this.handleUseRelic(action.side, action.relicId, action.choice);
      case 'CHAIN_ACTIVATE':
      case 'PASS_RESPONSE':
        return err('VALIDATION_ERROR', 'Nenhuma janela de Chain aberta no momento.');
    }
  }

  /**
   * Lista todas as invocações válidas do Extra Deck (Fusion/Synchro/Xyz/Link) para `side`.
   */
  public getAvailableExtraSummons(side: YgoPlayerSide): YgoExtraSummonOption[] {
    const board = this.players[side];
    const options: YgoExtraSummonOption[] = [];
    const fieldMonsters = this.getFieldMonsters(board);
    const hasOpenZone = this.findOpenZone(board.monsterZones) !== -1;

    for (const extra of board.extraDeck) {
      const def = this.registry.get(extra.cardId);
      if (!def) continue;

      if (def.frameType === 'synchro' || def.frameType === 'synchro_pendulum') {
        const targetLevel = def.level ?? 0;
        if (targetLevel <= 0) continue;
        const mats = this.findSynchroMaterials(fieldMonsters, targetLevel);
        if (mats) {
          options.push({
            method: 'synchro',
            extraCardInstanceId: extra.instanceId,
            extraCardId: def.id,
            extraCardName: def.name,
            materialIds: mats.map((m) => m.instanceId),
          });
        }
      } else if (def.frameType === 'xyz' || def.frameType === 'xyz_pendulum') {
        const targetRank = def.rank ?? def.level ?? 0;
        if (targetRank <= 0) continue;
        const matching = fieldMonsters.filter((m) => !m.faceDown && (this.registry.get(m.cardId)?.level ?? 0) === targetRank);
        if (matching.length >= 2) {
          const m0 = matching[0];
          const m1 = matching[1];
          if (m0 && m1) {
            options.push({
              method: 'xyz',
              extraCardInstanceId: extra.instanceId,
              extraCardId: def.id,
              extraCardName: def.name,
              materialIds: [m0.instanceId, m1.instanceId],
            });
          }
        }
      } else if (def.frameType === 'link') {
        const rating = def.linkval ?? 2;
        const faceUp = fieldMonsters.filter((m) => !m.faceDown);
        const picked = this.findLinkMaterials(faceUp, rating);
        if (picked) {
          options.push({
            method: 'link',
            extraCardInstanceId: extra.instanceId,
            extraCardId: def.id,
            extraCardName: def.name,
            materialIds: picked.map((m) => m.instanceId),
          });
        }
      } else if (def.frameType === 'fusion' || def.frameType === 'fusion_pendulum') {
        // Fusão disponível via Polymerization ou materiais da mão/campo (exige ao menos 2 monstros)
        const handMonsters = board.hand.filter((c) => this.isMonsterCard(c.cardId));
        const pool = [...fieldMonsters, ...handMonsters];
        if (pool.length >= 2 && (hasOpenZone || fieldMonsters.length >= 1)) {
          const m0 = pool[0];
          const m1 = pool[1];
          if (m0 && m1) {
            options.push({
              method: 'fusion',
              extraCardInstanceId: extra.instanceId,
              extraCardId: def.id,
              extraCardName: def.name,
              materialIds: [m0.instanceId, m1.instanceId],
            });
          }
        }
      }
    }

    return options;
  }

  /**
   * Retorna todas as cartas que `side` pode ativar em resposta à janela de Chain atual.
   */
  public getEligibleChainResponses(side: YgoPlayerSide): MutableFieldCard[] {
    if (!this.pendingWindow) return [];
    const board = this.players[side];
    const jinzoActive = this.isTrapNegatedByJinzo();
    const responses: MutableFieldCard[] = [];
    const kind = this.pendingWindow.kind;

    // 1. Cartas baixadas na Zona de Magia/Armadilha (Armadilhas baixadas em turno anterior ou Quick-Play)
    for (const st of board.spellTrapZones) {
      if (!st) continue;
      const def = this.registry.get(st.cardId);
      if (!def) continue;
      if (this.chain.some((l) => l.instanceId === st.instanceId)) continue;

      const isTrap = def.frameType === 'trap';
      const isQuickSpell = def.frameType === 'spell' && def.race === 'Quick-Play';
      if (!isTrap && !isQuickSpell) continue;
      if (isTrap && jinzoActive) continue;
      if (isTrap && st.summonedTurn === this.turn) continue; // Armadilhas não ativam no mesmo turno em que são baixadas

      const resolved = resolveCardEffect(def);
      if (this.isTimingCompatibleWithWindow(resolved.timing, kind, side)) {
        // Verificar requisito específico (ex.: Trap Hole precisa de ATK >= 1000 do monstro invocado)
        if (this.canActivateTrapInWindow(resolved, side)) {
          responses.push(st);
        }
      }
    }

    // 2. Quick-Play Spells da mão (somente no próprio turno) e Hand Traps (Kuriboh / Ash)
    for (const hc of board.hand) {
      const def = this.registry.get(hc.cardId);
      if (!def) continue;
      if (this.chain.some((l) => l.instanceId === hc.instanceId)) continue;
      const resolved = resolveCardEffect(def);

      if (kind === 'ATTACK' && resolved.timing === 'HAND_TRAP_ATTACK' && side !== this.activePlayer) {
        responses.push(hc);
      } else if (kind === 'SPELL_TRAP' && resolved.timing === 'ON_SPELL_TRAP_ACTIVATE' && def.frameType === 'effect') {
        responses.push(hc);
      } else if (
        def.frameType === 'spell' &&
        def.race === 'Quick-Play' &&
        side === this.activePlayer &&
        this.findOpenZone(board.spellTrapZones) !== -1 &&
        this.isTimingCompatibleWithWindow(resolved.timing, kind, side)
      ) {
        responses.push(hc);
      }
    }

    // 3. Monstros no campo com efeito reativo (Utopia em ATTACK com overlay, Stardust Dragon em SPELL_TRAP)
    for (const mon of board.monsterZones) {
      if (!mon || mon.faceDown) continue;
      if (this.chain.some((l) => l.instanceId === mon.instanceId)) continue;
      const def = this.registry.get(mon.cardId);
      if (!def) continue;
      const resolved = resolveCardEffect(def);
      if (kind === 'ATTACK' && def.id === 84013237 && mon.overlays.length > 0) {
        responses.push(mon);
      } else if (kind === 'SPELL_TRAP' && resolved.timing === 'ON_SPELL_TRAP_ACTIVATE') {
        responses.push(mon);
      }
    }

    return responses;
  }

  public getRequiredTributes(side: YgoPlayerSide, cardId: number): number {
    const def = this.registry.get(cardId);
    const level = def?.level ?? 4;
    const reduced = this.hasRelic(side, 'reduced_tribute');
    if (level <= 4) return 0;
    if (level <= 6) return reduced ? 0 : 1;
    return reduced ? 1 : 2;
  }

  public canSpecialSummonFromHand(side: YgoPlayerSide, cardId: number): boolean {
    const board = this.players[side];
    const opp = this.players[opposite(side)];
    if (this.findOpenZone(board.monsterZones) === -1) return false;
    const def = this.registry.get(cardId);
    if (!def) return false;
    // Cyber Dragon (70095154): só se o oponente controlar monstro e você não
    if (def.id === 70095154 || def.name.toLowerCase() === 'cyber dragon') {
      return this.getFieldMonsters(board).length === 0 && this.getFieldMonsters(opp).length > 0;
    }
    return false;
  }

  /* ================= HANDLERS DE FASE E TURNO ================= */

  private handleAdvancePhase(side: YgoPlayerSide): Result<YgoDuelSnapshot> {
    if (this.phase === 'DP') {
      this.phase = 'SP';
      this.pushEvent({ kind: 'PHASE', side, message: 'Standby Phase (SP).' });
      return ok(this.getState());
    }
    if (this.phase === 'SP') {
      this.phase = 'MP1';
      this.pushEvent({ kind: 'PHASE', side, message: 'Main Phase 1 (MP1).' });
      return ok(this.getState());
    }
    if (this.phase === 'MP1') {
      if (this.turn === 1) {
        // Regra oficial: jogador do Turno 1 não tem Battle Phase -> vai para EP
        return this.handleEndTurn(side);
      }
      this.phase = 'BP';
      this.pushLog(`${this.players[side].name} entrou na Battle Phase (BP).`);
      this.pushEvent({ kind: 'PHASE', side, message: 'Battle Phase (BP).' });
      return ok(this.getState());
    }
    if (this.phase === 'BP') {
      this.phase = 'MP2';
      this.pushLog(`${this.players[side].name} entrou na Main Phase 2 (MP2).`);
      this.pushEvent({ kind: 'PHASE', side, message: 'Main Phase 2 (MP2).' });
      return ok(this.getState());
    }
    if (this.phase === 'MP2') {
      this.phase = 'EP';
      return this.handleEndTurn(side);
    }
    return this.handleEndTurn(side);
  }

  private handleEndTurn(side: YgoPlayerSide): Result<YgoDuelSnapshot> {
    const board = this.players[side];
    this.phase = 'EP';

    // Limite de 6 cartas na mão durante a End Phase
    while (board.hand.length > 6) {
      const discarded = board.hand.pop();
      if (discarded) {
        board.gy.push(discarded);
        this.pushLog(
          `${board.name} descartou ${this.cardName(discarded)} (limite de 6 cartas na End Phase).`,
        );
      }
    }

    // Decrementa bloqueio de ataques (ex.: Swords of Revealing Light) ao final do turno do afetado
    if (this.attackLockTurns[side] > 0) {
      this.attackLockTurns[side] -= 1;
    }

    // Passa o turno
    const nextSide = opposite(side);
    this.activePlayer = nextSide;
    this.turn += 1;
    this.phase = 'DP';

    const nextBoard = this.players[nextSide];
    nextBoard.normalSummonsLeft = this.hasRelic(nextSide, 'double_summon_relic') ? 2 : 1;
    for (const mon of nextBoard.monsterZones) {
      if (mon) {
        mon.hasAttacked = false;
      }
    }

    // Draw Phase: compra 1 carta (Deck-Out = derrota)
    const drew = this.drawCards(nextSide, 1, true);
    if (!drew) {
      return ok(this.getState());
    }

    // Relíquia de cura por turno (ex.: regeneration_core)
    if (this.hasRelic(nextSide, 'regeneration_core')) {
      this.healLp(nextSide, 300, 'Relíquia Núcleo de Regeneração');
    }

    this.phase = 'MP1';
    this.pushLog(`Turno ${this.turn} — ${nextBoard.name} comprou 1 carta e entrou na MP1.`);
    this.pushEvent({ kind: 'PHASE', side: nextSide, message: `Turno ${this.turn} — MP1.` });

    this.checkExodiaWin();
    return ok(this.getState());
  }

  /* ================= INVOCAÇÕES E POSIÇÕES ================= */

  private handleNormalSummon(action: {
    readonly side: YgoPlayerSide;
    readonly instanceId: string;
    readonly position?: 'ATK' | 'SET_DEF';
    readonly tributeIds?: readonly string[];
  }): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Normal Summon/Set só é permitido em MP1 ou MP2.');
    }
    const board = this.players[action.side];
    if (board.normalSummonsLeft <= 0) {
      return err('VALIDATION_ERROR', 'Você já usou sua Normal Summon/Set neste turno.');
    }

    const handIdx = board.hand.findIndex((c) => c.instanceId === action.instanceId);
    if (handIdx === -1) {
      return err('VALIDATION_ERROR', 'Carta não encontrada na mão.');
    }
    const cardInst = board.hand[handIdx];
    if (!cardInst) return err('VALIDATION_ERROR', 'Carta inválida.');
    const def = this.registry.get(cardInst.cardId);
    if (!def || !this.isMonsterCard(def.id) || def.isExtraDeck) {
      return err('VALIDATION_ERROR', 'Apenas monstros do Main Deck podem ser Invocados Normalmente.');
    }

    const requiredTributes = this.getRequiredTributes(action.side, def.id);
    const tributeIds = action.tributeIds ?? [];
    if (tributeIds.length < requiredTributes) {
      return err(
        'VALIDATION_ERROR',
        `${def.name} (Nível ${def.level ?? '?'}) exige ${requiredTributes} tributo(s).`,
      );
    }

    // Validar tributos
    const tributeSlots: number[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < requiredTributes; i += 1) {
      const tid = tributeIds[i];
      if (!tid || seen.has(tid)) {
        return err('VALIDATION_ERROR', 'Lista de tributos inválida ou duplicada.');
      }
      seen.add(tid);
      const slotIdx = board.monsterZones.findIndex((m) => m?.instanceId === tid);
      if (slotIdx === -1) {
        return err('VALIDATION_ERROR', `Tributo ${tid} não encontrado no campo.`);
      }
      tributeSlots.push(slotIdx);
    }

    if (requiredTributes === 0 && this.findOpenZone(board.monsterZones) === -1) {
      return err('VALIDATION_ERROR', 'Todas as 5 zonas de monstros estão ocupadas.');
    }

    // Executar tributos (enviados ao GY)
    for (const slotIdx of tributeSlots) {
      const trib = board.monsterZones[slotIdx];
      if (trib) {
        board.monsterZones[slotIdx] = null;
        this.sendToGy(trib);
      }
    }

    const zoneIdx = this.findOpenZone(board.monsterZones);
    if (zoneIdx === -1) {
      return err('VALIDATION_ERROR', 'Nenhuma zona de monstro livre disponível.');
    }

    const position: 'ATK' | 'SET_DEF' = action.position ?? 'ATK';
    board.hand.splice(handIdx, 1);
    cardInst.position = position;
    cardInst.faceDown = position === 'SET_DEF';
    cardInst.summonedTurn = this.turn;
    cardInst.hasAttacked = false;
    cardInst.changedPositionTurn = this.turn;
    board.monsterZones[zoneIdx] = cardInst;
    board.normalSummonsLeft -= 1;

    this.recalculateContinuousStats();

    if (position === 'SET_DEF') {
      this.pushLog(`${board.name} baixou 1 monstro em Defesa fechada.`);
      this.pushEvent({ kind: 'SUMMON', side: action.side, message: `${board.name} baixou um monstro.`, cardId: def.id });
      return ok(this.getState());
    }

    this.pushLog(
      `${board.name} Invocou Normalmente ${def.name} (ATK ${cardInst.currentAtk}/${cardInst.currentDef})${requiredTributes > 0 ? ` tributando ${requiredTributes}` : ''}.`,
    );
    this.pushEvent({
      kind: 'SUMMON',
      side: action.side,
      message: `Normal Summon: ${def.name}`,
      cardId: def.id,
    });

    // Disparar efeito ON_SUMMON da própria carta
    const resolved = resolveCardEffect(def);
    if (resolved.timing === 'ON_SUMMON' && resolved.ops.length > 0) {
      this.executeOps(action.side, resolved.ops, cardInst);
    }

    // Abrir janela de resposta ON_OPPONENT_SUMMON se oponente puder responder (ex.: Trap Hole / Torrential Tribute)
    this.maybeOpenResponseWindow('SUMMON', action.side, cardInst.instanceId);

    return ok(this.getState());
  }

  private handleSpecialSummonHand(action: {
    readonly side: YgoPlayerSide;
    readonly instanceId: string;
    readonly position?: 'ATK' | 'DEF';
  }): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Special Summon da mão só é permitido em MP1 ou MP2.');
    }
    const board = this.players[action.side];
    const handIdx = board.hand.findIndex((c) => c.instanceId === action.instanceId);
    if (handIdx === -1) return err('VALIDATION_ERROR', 'Carta não encontrada na mão.');
    const cardInst = board.hand[handIdx];
    if (!cardInst) return err('VALIDATION_ERROR', 'Carta inválida.');

    if (!this.canSpecialSummonFromHand(action.side, cardInst.cardId)) {
      return err('VALIDATION_ERROR', 'Condições de Invocação Especial da mão não atendidas.');
    }

    const zoneIdx = this.findOpenZone(board.monsterZones);
    if (zoneIdx === -1) return err('VALIDATION_ERROR', 'Nenhuma zona de monstro disponível.');

    board.hand.splice(handIdx, 1);
    cardInst.position = action.position ?? 'ATK';
    cardInst.faceDown = false;
    cardInst.summonedTurn = this.turn;
    cardInst.hasAttacked = false;
    cardInst.changedPositionTurn = this.turn;
    board.monsterZones[zoneIdx] = cardInst;

    this.recalculateContinuousStats();
    this.pushLog(`${board.name} Invocou Especialmente ${this.cardName(cardInst)} da mão!`);
    this.pushEvent({
      kind: 'SUMMON',
      side: action.side,
      message: `Special Summon: ${this.cardName(cardInst)}`,
      cardId: cardInst.cardId,
    });

    this.maybeOpenResponseWindow('SUMMON', action.side, cardInst.instanceId);
    return ok(this.getState());
  }

  private handleFlipSummon(action: {
    readonly side: YgoPlayerSide;
    readonly instanceId: string;
    readonly targetInstanceId?: string;
  }): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Flip Summon só é permitido em MP1 ou MP2.');
    }
    const board = this.players[action.side];
    const mon = board.monsterZones.find((m) => m?.instanceId === action.instanceId);
    if (!mon) return err('VALIDATION_ERROR', 'Monstro não encontrado no campo.');
    if (!mon.faceDown || mon.position !== 'SET_DEF') {
      return err('VALIDATION_ERROR', 'Este monstro já está virado para cima.');
    }
    if (mon.summonedTurn === this.turn) {
      return err('VALIDATION_ERROR', 'Não é possível realizar Flip Summon no mesmo turno em que o monstro foi baixado.');
    }

    mon.faceDown = false;
    mon.position = 'ATK';
    mon.changedPositionTurn = this.turn;
    this.recalculateContinuousStats();

    this.pushLog(`${board.name} realizou Flip Summon de ${this.cardName(mon)}!`);
    this.pushEvent({
      kind: 'SUMMON',
      side: action.side,
      message: `Flip Summon: ${this.cardName(mon)}`,
      cardId: mon.cardId,
    });

    const def = this.registry.get(mon.cardId);
    if (def) {
      const resolved = resolveCardEffect(def);
      if (resolved.timing === 'ON_FLIP' && resolved.ops.length > 0) {
        this.executeOps(action.side, resolved.ops, mon, action.targetInstanceId);
      }
    }

    this.maybeOpenResponseWindow('SUMMON', action.side, mon.instanceId);
    return ok(this.getState());
  }

  private handleChangePosition(side: YgoPlayerSide, instanceId: string): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Mudança de posição só é permitida em MP1 ou MP2.');
    }
    const board = this.players[side];
    const mon = board.monsterZones.find((m) => m?.instanceId === instanceId);
    if (!mon) return err('VALIDATION_ERROR', 'Monstro não encontrado no campo.');
    if (mon.faceDown) {
      return err('VALIDATION_ERROR', 'Use FLIP_SUMMON para virar um monstro em Defesa fechada.');
    }
    if (mon.summonedTurn === this.turn) {
      return err('VALIDATION_ERROR', 'Não é possível trocar a posição no mesmo turno da invocação.');
    }
    if (mon.changedPositionTurn === this.turn) {
      return err('VALIDATION_ERROR', 'Este monstro já mudou de posição neste turno.');
    }
    const def = this.registry.get(mon.cardId);
    if (def?.frameType === 'link') {
      return err('VALIDATION_ERROR', 'Monstros Link não podem entrar em posição de Defesa.');
    }

    mon.position = mon.position === 'ATK' ? 'DEF' : 'ATK';
    mon.changedPositionTurn = this.turn;
    this.pushLog(`${board.name} colocou ${this.cardName(mon)} em posição de ${mon.position}.`);
    return ok(this.getState());
  }

  /* ================= EXTRA DECK (FUSION / SYNCHRO / XYZ / LINK) ================= */

  private handleExtraSummon(action: {
    readonly side: YgoPlayerSide;
    readonly method: YgoExtraSummonMethod;
    readonly extraCardInstanceId: string;
    readonly materialIds: readonly string[];
    readonly position?: 'ATK' | 'DEF';
  }): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Invocação do Extra Deck só é permitida em MP1 ou MP2.');
    }
    const board = this.players[action.side];
    const extraIdx = board.extraDeck.findIndex((c) => c.instanceId === action.extraCardInstanceId);
    if (extraIdx === -1) return err('VALIDATION_ERROR', 'Monstro não encontrado no Extra Deck.');
    const extraInst = board.extraDeck[extraIdx];
    if (!extraInst) return err('VALIDATION_ERROR', 'Carta Extra Deck inválida.');
    const extraDef = this.registry.get(extraInst.cardId);
    if (!extraDef) return err('VALIDATION_ERROR', 'Definição da carta Extra Deck não encontrada.');

    const uniqueMatIds = [...new Set(action.materialIds)];
    if (uniqueMatIds.length === 0) {
      return err('VALIDATION_ERROR', 'Selecione os materiais para a Invocação do Extra Deck.');
    }

    if (action.method === 'synchro') {
      if (extraDef.frameType !== 'synchro' && extraDef.frameType !== 'synchro_pendulum') {
        return err('VALIDATION_ERROR', `${extraDef.name} não é um monstro Synchro.`);
      }
      const mats = this.collectFieldMonsters(board, uniqueMatIds);
      if (!mats || mats.length < 2) {
        return err('VALIDATION_ERROR', 'Synchro exige ao menos 2 monstros no campo (1 Tuner + 1 não-Tuner).');
      }
      const hasTuner = mats.some((m) => (this.registry.get(m.cardId)?.type ?? '').toLowerCase().includes('tuner'));
      const hasNonTuner = mats.some((m) => !(this.registry.get(m.cardId)?.type ?? '').toLowerCase().includes('tuner'));
      const sumLevel = mats.reduce((acc, m) => acc + (this.registry.get(m.cardId)?.level ?? 0), 0);
      if (!hasTuner || !hasNonTuner || sumLevel !== (extraDef.level ?? 0)) {
        return err(
          'VALIDATION_ERROR',
          `Materiais Synchro inválidos: precisa de Tuner + não-Tuner somando nível ${extraDef.level ?? '?'} (soma atual: ${sumLevel}).`,
        );
      }
      for (const m of mats) {
        this.removeMonsterFromField(board, m.instanceId, 'gy');
      }
      return this.completeExtraSummon(board, extraIdx, extraInst, extraDef, 'SYNCHRO', action.position ?? 'ATK');
    }

    if (action.method === 'xyz') {
      if (extraDef.frameType !== 'xyz' && extraDef.frameType !== 'xyz_pendulum') {
        return err('VALIDATION_ERROR', `${extraDef.name} não é um monstro Xyz.`);
      }
      const mats = this.collectFieldMonsters(board, uniqueMatIds);
      const targetRank = extraDef.rank ?? extraDef.level ?? 0;
      if (!mats || mats.length < 2) {
        return err('VALIDATION_ERROR', 'Xyz exige ao menos 2 monstros de mesmo nível no campo.');
      }
      const allSameLevel = mats.every((m) => !m.faceDown && (this.registry.get(m.cardId)?.level ?? 0) === targetRank);
      if (!allSameLevel) {
        return err('VALIDATION_ERROR', `Materiais Xyz precisam ser monstros virados para cima de Nível ${targetRank}.`);
      }
      // Anexa os materiais como overlays (NÃO vão ao GY)
      for (const m of mats) {
        this.removeMonsterFromField(board, m.instanceId, 'detach');
      }
      extraInst.overlays = [...mats];
      return this.completeExtraSummon(board, extraIdx, extraInst, extraDef, 'XYZ', action.position ?? 'ATK');
    }

    if (action.method === 'link') {
      if (extraDef.frameType !== 'link') {
        return err('VALIDATION_ERROR', `${extraDef.name} não é um monstro Link.`);
      }
      const mats = this.collectFieldMonsters(board, uniqueMatIds);
      const rating = extraDef.linkval ?? 2;
      if (!mats || mats.length === 0) {
        return err('VALIDATION_ERROR', 'Link Summon exige monstros no campo como material.');
      }
      const totalRating = this.computeLinkRatingSum(mats);
      if (totalRating < rating) {
        return err('VALIDATION_ERROR', `Materiais insuficientes para Link-${rating} (soma atual: ${totalRating}).`);
      }
      for (const m of mats) {
        this.removeMonsterFromField(board, m.instanceId, 'gy');
      }
      // Link monsters são sempre invocados em posição de ATK
      return this.completeExtraSummon(board, extraIdx, extraInst, extraDef, 'LINK', 'ATK');
    }

    // Fusion (chamado diretamente ou via Polymerization)
    if (extraDef.frameType !== 'fusion' && extraDef.frameType !== 'fusion_pendulum') {
      return err('VALIDATION_ERROR', `${extraDef.name} não é um monstro de Fusão.`);
    }
    const fusionMats = this.collectHandOrFieldMonsters(board, uniqueMatIds);
    if (!fusionMats || fusionMats.length < 2) {
      return err('VALIDATION_ERROR', 'Fusão exige ao menos 2 monstros da mão ou campo.');
    }
    for (const m of fusionMats) {
      this.consumeHandOrFieldMonsterToGy(board, m.instanceId);
    }
    return this.completeExtraSummon(board, extraIdx, extraInst, extraDef, 'FUSION', action.position ?? 'ATK');
  }

  private completeExtraSummon(
    board: MutablePlayerBoard,
    extraIdx: number,
    extraInst: MutableFieldCard,
    extraDef: YgoCard,
    label: string,
    position: 'ATK' | 'DEF',
  ): Result<YgoDuelSnapshot> {
    const zoneIdx = this.findOpenZone(board.monsterZones);
    if (zoneIdx === -1) {
      return err('VALIDATION_ERROR', 'Nenhuma zona de monstro disponível para completar a Invocação do Extra Deck.');
    }

    board.extraDeck.splice(extraIdx, 1);
    extraInst.position = extraDef.frameType === 'link' ? 'ATK' : position;
    extraInst.faceDown = false;
    extraInst.summonedTurn = this.turn;
    extraInst.hasAttacked = false;
    extraInst.changedPositionTurn = this.turn;
    board.monsterZones[zoneIdx] = extraInst;

    this.recalculateContinuousStats();
    this.pushLog(`${board.name} realizou ${label} SUMMON de ${extraDef.name} (ATK ${extraInst.currentAtk})!`);
    this.pushEvent({
      kind: 'EXTRA_SUMMON',
      side: board.side,
      message: `${label} Summon: ${extraDef.name}`,
      cardId: extraDef.id,
    });

    const resolved = resolveCardEffect(extraDef);
    if (resolved.timing === 'ON_SUMMON' && resolved.ops.length > 0) {
      this.executeOps(board.side, resolved.ops, extraInst);
    }

    this.maybeOpenResponseWindow('SUMMON', board.side, extraInst.instanceId);
    return ok(this.getState());
  }

  private handleDetachXyz(side: YgoPlayerSide, instanceId: string): Result<YgoDuelSnapshot> {
    const board = this.players[side];
    const mon = board.monsterZones.find((m) => m?.instanceId === instanceId);
    if (!mon) return err('VALIDATION_ERROR', 'Monstro Xyz não encontrado no campo.');
    if (mon.overlays.length === 0) {
      return err('VALIDATION_ERROR', `${this.cardName(mon)} não possui materiais Xyz (overlays) para desacoplar.`);
    }

    const detached = mon.overlays.pop();
    if (detached) {
      this.sendToGy(detached);
    }

    // Se estamos numa janela de ataque e é Utopia (84013237), entra na Chain para negar ataque!
    if (this.pendingWindow?.kind === 'ATTACK' && mon.cardId === 84013237) {
      const def = this.registry.get(mon.cardId);
      const resolved = def ? resolveCardEffect(def) : { layer: 'curated' as const, timing: 'ON_ATTACK_DECLARE' as const, ops: [{ op: 'NEGATE_ATTACK' as const }], summary: 'Nega o ataque.' };
      this.pushChainLink(side, mon, 'MONSTER_ZONE', resolved, []);
      this.pushLog(`${board.name} desacoplou 1 material de ${this.cardName(mon)} para negar o ataque!`);
      this.advanceOrResolveChainAfterActivation(side);
      return ok(this.getState());
    }

    // Uso genérico em Main Phase (ex.: Castel / Tornado Dragon / buff tático)
    const def = this.registry.get(mon.cardId);
    if (def) {
      const resolved = resolveCardEffect(def);
      if (resolved.ops.length > 0) {
        this.executeOps(side, resolved.ops, mon);
      } else {
        mon.atkMod += 300;
      }
    }
    this.recalculateContinuousStats();
    this.pushLog(`${board.name} desacoplou 1 material Xyz de ${this.cardName(mon)}.`);
    return ok(this.getState());
  }

  /* ================= MAGIAS, ARMADILHAS & CORRENTE (CHAIN LIFO) ================= */

  private handleSetSpellTrap(side: YgoPlayerSide, instanceId: string): Result<YgoDuelSnapshot> {
    if (this.phase !== 'MP1' && this.phase !== 'MP2') {
      return err('VALIDATION_ERROR', 'Baixar Magia/Armadilha só é permitido em MP1 ou MP2.');
    }
    const board = this.players[side];
    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx === -1) return err('VALIDATION_ERROR', 'Carta não encontrada na mão.');
    const cardInst = board.hand[handIdx];
    if (!cardInst) return err('VALIDATION_ERROR', 'Carta inválida.');
    const def = this.registry.get(cardInst.cardId);
    if (!def || (def.frameType !== 'spell' && def.frameType !== 'trap')) {
      return err('VALIDATION_ERROR', 'Apenas Magias e Armadilhas podem ser baixadas na zona S/T.');
    }

    const zoneIdx = this.findOpenZone(board.spellTrapZones);
    if (zoneIdx === -1) return err('VALIDATION_ERROR', 'Todas as 5 zonas de Magia/Armadilha estão ocupadas.');

    board.hand.splice(handIdx, 1);
    cardInst.position = 'SET_ST';
    cardInst.faceDown = true;
    cardInst.summonedTurn = this.turn;
    board.spellTrapZones[zoneIdx] = cardInst;

    this.pushLog(`${board.name} baixou 1 carta na Zona de Magia/Armadilha.`);
    return ok(this.getState());
  }

  private handleActivateCard(action: {
    readonly side: YgoPlayerSide;
    readonly instanceId: string;
    readonly targetInstanceId?: string;
    readonly fusionExtraInstanceId?: string;
    readonly fusionMaterialIds?: readonly string[];
  }): Result<YgoDuelSnapshot> {
    const board = this.players[action.side];
    const found = this.findActivatableCard(board, action.instanceId);
    if (!found) {
      return err('VALIDATION_ERROR', 'Carta ativável não encontrada na mão ou no campo.');
    }

    const { cardInst, zone, index } = found;
    const def = this.registry.get(cardInst.cardId);
    if (!def) return err('VALIDATION_ERROR', 'Carta desconhecida.');

    const resolved = resolveCardEffect(def);

    // Monstros de ignição no campo (ex.: Exiled Force, Chaos Sorcerer, Dark Armed Dragon)
    if (zone === 'MONSTER_ZONE') {
      if (this.phase !== 'MP1' && this.phase !== 'MP2') {
        return err('VALIDATION_ERROR', 'Efeitos de ignição de monstros só podem ser ativados em MP1/MP2.');
      }
      if (cardInst.faceDown) {
        return err('VALIDATION_ERROR', 'Monstros virados para baixo não podem ativar efeitos de ignição.');
      }
      if (cardInst.activatedEffectTurn === this.turn) {
        return err('VALIDATION_ERROR', 'O efeito deste monstro já foi usado neste turno.');
      }
      if (resolved.ops.length === 0) {
        return err('VALIDATION_ERROR', `${def.name} não possui efeito ativável.`);
      }
      cardInst.activatedEffectTurn = this.turn;
      this.pushChainLink(action.side, cardInst, zone, resolved, action.targetInstanceId ? [action.targetInstanceId] : []);
      this.openOrResolveSpellTrapWindow(action.side, cardInst.instanceId);
      return ok(this.getState());
    }

    // Magia ou Armadilha
    if (def.frameType !== 'spell' && def.frameType !== 'trap') {
      // Cyber Dragon da mão via ACTIVATE_CARD
      if (zone === 'HAND' && this.canSpecialSummonFromHand(action.side, def.id)) {
        return this.handleSpecialSummonHand({ side: action.side, instanceId: cardInst.instanceId });
      }
      return err('VALIDATION_ERROR', `${def.name} não pode ser ativado diretamente.`);
    }

    if (def.frameType === 'trap') {
      if (zone === 'HAND') {
        return err('VALIDATION_ERROR', 'Armadilhas precisam ser baixadas antes de serem ativadas.');
      }
      if (this.isTrapNegatedByJinzo()) {
        return err('VALIDATION_ERROR', 'Jinzo está no campo: Armadilhas não podem ser ativadas!');
      }
      if (cardInst.summonedTurn === this.turn) {
        return err('VALIDATION_ERROR', 'Armadilhas não podem ser ativadas no mesmo turno em que foram baixadas.');
      }
      if (resolved.timing === 'ON_ATTACK_DECLARE' || resolved.timing === 'ON_OPPONENT_SUMMON' || resolved.timing === 'ON_SPELL_TRAP_ACTIVATE') {
        return err('VALIDATION_ERROR', `${def.name} só pode ser ativada em resposta ao gatilho correspondente.`);
      }
      cardInst.faceDown = false;
      cardInst.position = 'FACEUP_ST';
    } else {
      // Spell
      if (this.phase !== 'MP1' && this.phase !== 'MP2' && def.race !== 'Quick-Play') {
        return err('VALIDATION_ERROR', 'Magias Normais só podem ser ativadas em MP1 ou MP2.');
      }
      if (zone === 'HAND') {
        const stSlot = this.findOpenZone(board.spellTrapZones);
        if (stSlot === -1 && def.race !== 'Field') {
          return err('VALIDATION_ERROR', 'Todas as zonas de Magia/Armadilha estão ocupadas.');
        }
        board.hand.splice(index, 1);
        cardInst.faceDown = false;
        cardInst.position = 'FACEUP_ST';
        cardInst.summonedTurn = this.turn;
        if (def.race === 'Field') {
          if (board.fieldZone) this.sendToGy(board.fieldZone);
          board.fieldZone = cardInst;
        } else {
          board.spellTrapZones[stSlot] = cardInst;
        }
      } else {
        cardInst.faceDown = false;
        cardInst.position = 'FACEUP_ST';
      }
    }

    this.pushChainLink(
      action.side,
      cardInst,
      zone === 'HAND' ? 'SPELL_TRAP_ZONE' : zone,
      resolved,
      action.targetInstanceId ? [action.targetInstanceId] : [],
      action.fusionExtraInstanceId,
      action.fusionMaterialIds,
    );

    this.openOrResolveSpellTrapWindow(action.side, cardInst.instanceId);
    return ok(this.getState());
  }

  private handleChainActivate(
    side: YgoPlayerSide,
    instanceId: string,
    targetInstanceId?: string,
  ): Result<YgoDuelSnapshot> {
    if (!this.pendingWindow) {
      return err('VALIDATION_ERROR', 'Nenhuma janela de Chain aberta.');
    }
    if (this.pendingWindow.responder !== side) {
      return err('VALIDATION_ERROR', `Aguardando resposta de ${this.pendingWindow.responder}.`);
    }

    const eligible = this.getEligibleChainResponses(side);
    const cardInst = eligible.find((c) => c.instanceId === instanceId);
    if (!cardInst) {
      return err('VALIDATION_ERROR', 'Carta não é uma resposta válida para esta janela da Chain.');
    }

    const board = this.players[side];
    const def = this.registry.get(cardInst.cardId);
    if (!def) return err('VALIDATION_ERROR', 'Carta desconhecida.');
    const resolved = resolveCardEffect(def);

    // Determinar zona e custo de ativação
    let sourceZone: YgoZoneName = 'SPELL_TRAP_ZONE';
    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx !== -1) {
      if (def.frameType === 'spell' && def.race === 'Quick-Play') {
        const slot = this.findOpenZone(board.spellTrapZones);
        if (slot === -1) return err('VALIDATION_ERROR', 'Sem zona S/T livre para Quick-Play.');
        board.hand.splice(handIdx, 1);
        cardInst.faceDown = false;
        cardInst.position = 'FACEUP_ST';
        board.spellTrapZones[slot] = cardInst;
        sourceZone = 'SPELL_TRAP_ZONE';
      } else {
        // Hand Trap (Kuriboh, Ash Blossom, Honest, etc.) -> descartada da mão para GY
        board.hand.splice(handIdx, 1);
        this.sendToGy(cardInst);
        sourceZone = 'HAND';
      }
    } else if (board.monsterZones.some((m) => m?.instanceId === instanceId)) {
      sourceZone = 'MONSTER_ZONE';
      if (def.id === 84013237 && cardInst.overlays.length > 0) {
        const detached = cardInst.overlays.pop();
        if (detached) this.sendToGy(detached);
      } else if (def.id === 44508094) {
        // Stardust Dragon tributa a si mesmo para negar
        this.removeMonsterFromField(board, cardInst.instanceId, 'gy');
      }
    } else {
      cardInst.faceDown = false;
      cardInst.position = 'FACEUP_ST';
      sourceZone = 'SPELL_TRAP_ZONE';
    }

    this.pushChainLink(
      side,
      cardInst,
      sourceZone,
      resolved,
      targetInstanceId ? [targetInstanceId] : [],
    );

    this.advanceOrResolveChainAfterActivation(side);
    return ok(this.getState());
  }

  private handlePassResponse(side: YgoPlayerSide): Result<YgoDuelSnapshot> {
    if (!this.pendingWindow) {
      return err('VALIDATION_ERROR', 'Nenhuma janela de resposta aberta.');
    }
    if (this.pendingWindow.responder !== side) {
      return err('VALIDATION_ERROR', `Aguardando resposta de ${this.pendingWindow.responder}.`);
    }

    const passed = new Set(this.pendingWindow.passedSides);
    passed.add(side);
    const other = opposite(side);

    // Se há links na chain e o outro jogador ainda não passou e possui resposta válida, passa prioridade a ele
    if (this.chain.length > 0 && !passed.has(other)) {
      this.pendingWindow = {
        ...this.pendingWindow,
        responder: other,
        passedSides: [...passed],
      };
      if (this.getEligibleChainResponses(other).length > 0) {
        return ok(this.getState());
      }
    }

    this.resolvePendingWindowAndChain();
    return ok(this.getState());
  }

  private openOrResolveSpellTrapWindow(activator: YgoPlayerSide, instanceId: string): void {
    const opp = opposite(activator);
    if (this.allowResponseWindows) {
      this.pendingWindow = {
        kind: 'SPELL_TRAP',
        responder: opp,
        triggerSide: activator,
        triggerInstanceId: instanceId,
        passedSides: [],
      };
      if (this.getEligibleChainResponses(opp).length > 0) {
        return;
      }
      this.pendingWindow = null;
    }
    this.resolveChainLifo();
  }

  private maybeOpenResponseWindow(
    kind: 'SUMMON' | 'ATTACK',
    triggerSide: YgoPlayerSide,
    triggerInstanceId?: string,
    attackerId?: string,
    targetId?: string,
  ): boolean {
    if (!this.allowResponseWindows) return false;
    const opp = opposite(triggerSide);
    this.pendingWindow = {
      kind,
      responder: opp,
      triggerSide,
      triggerInstanceId,
      attackerId,
      targetId,
      passedSides: [],
    };
    if (this.getEligibleChainResponses(opp).length > 0) {
      return true;
    }
    this.pendingWindow = null;
    return false;
  }

  private advanceOrResolveChainAfterActivation(activator: YgoPlayerSide): void {
    const other = opposite(activator);
    if (this.pendingWindow) {
      this.pendingWindow = {
        ...this.pendingWindow,
        responder: other,
        passedSides: [],
      };
      if (this.getEligibleChainResponses(other).length > 0) {
        return;
      }
    }
    this.resolvePendingWindowAndChain();
  }

  private resolvePendingWindowAndChain(): void {
    const windowCopy = this.pendingWindow;
    this.pendingWindow = null;

    if (this.chain.length > 0) {
      this.resolveChainLifo(windowCopy ?? undefined);
    }

    if (this.winner) {
      this.pendingAttackNegated = false;
      this.pendingEndBattlePhase = false;
      return;
    }

    if (windowCopy?.kind === 'ATTACK' && windowCopy.attackerId) {
      if (this.pendingAttackNegated) {
        const attacker = this.findMonsterById(windowCopy.triggerSide, windowCopy.attackerId);
        if (attacker) attacker.hasAttacked = true;
        this.pushLog('O ataque foi negado pela Corrente!');
        if (this.pendingEndBattlePhase && this.phase === 'BP') {
          this.phase = 'MP2';
          this.pushLog('Battle Phase encerrada pelo efeito!');
        }
      } else {
        this.executeBattleResolution(windowCopy.triggerSide, windowCopy.attackerId, windowCopy.targetId);
      }
    }

    this.pendingAttackNegated = false;
    this.pendingEndBattlePhase = false;
  }

  /**
   * Resolve a pilha de Chain estritamente em ordem LIFO (do topo N até o Link 1).
   */
  private resolveChainLifo(windowCtx?: YgoPendingResponseWindow): void {
    const links = [...this.chain];
    this.chain = [];

    for (let i = links.length - 1; i >= 0; i -= 1) {
      const link = links[i];
      if (!link) continue;
      const def = this.registry.get(link.cardId);

      if (link.negated) {
        this.pushLog(`Chain Link ${link.linkNumber} (${def?.name ?? link.cardId}) foi NEGADO!`);
        this.cleanupResolvedSpellTrap(link.activator, link.instanceId, def);
        continue;
      }

      if (def?.frameType === 'trap' && this.isTrapNegatedByJinzo()) {
        this.pushLog(`Chain Link ${link.linkNumber} (${def.name}) negado por Jinzo!`);
        this.cleanupResolvedSpellTrap(link.activator, link.instanceId, def);
        continue;
      }

      this.pushLog(`Resolvendo Chain Link ${link.linkNumber}: ${def?.name ?? link.cardId} — ${link.effectSummary}`);
      this.pushEvent({
        kind: 'CHAIN_RESOLVE',
        side: link.activator,
        message: `CL${link.linkNumber} resolvido: ${def?.name ?? link.cardId}`,
        cardId: link.cardId,
      });

      const sourceCard = this.findCardAnywhere(link.activator, link.instanceId);
      this.executeOps(
        link.activator,
        link.resolved.ops,
        sourceCard,
        link.targets[0],
        {
          previousLink: i > 0 ? links[i - 1] : undefined,
          windowCtx,
          fusionExtraInstanceId: link.fusionExtraInstanceId,
          fusionMaterialIds: link.fusionMaterialIds,
        },
      );

      this.cleanupResolvedSpellTrap(link.activator, link.instanceId, def);

      if (this.winner) break;
    }

    this.recalculateContinuousStats();
    this.checkExodiaWin();
  }

  private cleanupResolvedSpellTrap(side: YgoPlayerSide, instanceId: string, def?: YgoCard): void {
    if (!def) return;
    if (def.frameType !== 'spell' && def.frameType !== 'trap') return;
    // Continuous / Equip / Field / Swords of Revealing Light permanecem no campo (ou são limpas se negadas)
    const staysOnField =
      def.race === 'Continuous' ||
      def.race === 'Field' ||
      def.race === 'Equip' ||
      def.id === 72302403; // Swords of Revealing Light
    if (staysOnField) return;

    const board = this.players[side];
    const idx = board.spellTrapZones.findIndex((c) => c?.instanceId === instanceId);
    if (idx !== -1) {
      const card = board.spellTrapZones[idx];
      board.spellTrapZones[idx] = null;
      if (card) this.sendToGy(card);
    }
  }

  /* ================= BATTLE PHASE ================= */

  private handleDeclareAttack(
    side: YgoPlayerSide,
    attackerId: string,
    targetId?: string,
  ): Result<YgoDuelSnapshot> {
    if (this.turn === 1) {
      return err('VALIDATION_ERROR', 'Não é possível atacar no Turno 1.');
    }
    if (this.phase !== 'BP') {
      return err('VALIDATION_ERROR', 'Ataques só podem ser declarados na Battle Phase (BP).');
    }
    if (this.attackLockTurns[side] > 0) {
      return err('VALIDATION_ERROR', 'Seus ataques estão bloqueados por efeito (ex.: Swords of Revealing Light).');
    }

    const board = this.players[side];
    const opp = this.players[opposite(side)];
    const attacker = this.findMonsterById(side, attackerId);
    if (!attacker) return err('VALIDATION_ERROR', 'Monstro atacante não encontrado no campo.');
    if (attacker.faceDown || attacker.position !== 'ATK') {
      return err('VALIDATION_ERROR', 'Apenas monstros virados para cima em posição de ATK podem atacar.');
    }
    if (attacker.hasAttacked) {
      return err('VALIDATION_ERROR', `${this.cardName(attacker)} já atacou neste turno.`);
    }

    const oppMonsters = this.getFieldMonsters(opp);
    if (targetId) {
      const target = oppMonsters.find((m) => m.instanceId === targetId);
      if (!target) {
        return err('VALIDATION_ERROR', 'Alvo de ataque não encontrado no campo do oponente.');
      }
    } else if (oppMonsters.length > 0) {
      return err('VALIDATION_ERROR', 'Não é possível declarar ataque direto enquanto o oponente controlar monstros.');
    }

    this.pushLog(
      targetId
        ? `${board.name} declarou ataque com ${this.cardName(attacker)}!`
        : `${board.name} declarou ATAQUE DIRETO com ${this.cardName(attacker)}!`,
    );
    this.pushEvent({
      kind: 'ATTACK',
      side,
      message: `${this.cardName(attacker)} atacou!`,
      cardId: attacker.cardId,
    });

    // Janela de resposta na declaração de ataque (Mirror Force, Sakuretsu, Magic Cylinder, Kuriboh, Utopia)
    const opened = this.maybeOpenResponseWindow('ATTACK', side, attacker.instanceId, attacker.instanceId, targetId);
    if (opened) {
      return ok(this.getState());
    }

    this.executeBattleResolution(side, attacker.instanceId, targetId);
    return ok(this.getState());
  }

  private executeBattleResolution(
    side: YgoPlayerSide,
    attackerId: string,
    targetId?: string,
  ): void {
    const oppSide = opposite(side);
    const board = this.players[side];
    const opp = this.players[oppSide];

    const attacker = this.findMonsterById(side, attackerId);
    if (!attacker || attacker.faceDown || attacker.position !== 'ATK') {
      return; // Atacante foi destruído, devolvido ou virado para baixo na Chain
    }

    attacker.hasAttacked = true;
    this.recalculateContinuousStats();

    // Ataque direto
    if (!targetId) {
      if (this.getFieldMonsters(opp).length > 0) {
        this.pushLog('Campo do oponente mudou (replay): ataque direto cancelado.');
        return;
      }
      const dmg = Math.max(0, attacker.currentAtk);
      this.inflictDamage(oppSide, dmg, `Ataque direto de ${this.cardName(attacker)}`);
      return;
    }

    const defender = this.findMonsterById(oppSide, targetId);
    if (!defender) {
      this.pushLog('O alvo do ataque deixou o campo antes do cálculo de dano.');
      return;
    }

    // Se o defensor estava SET_DEF, revelar antes do cálculo de dano e disparar ON_FLIP depois
    let triggeredFlip = false;
    if (defender.faceDown) {
      defender.faceDown = false;
      defender.position = 'DEF';
      triggeredFlip = true;
      this.pushLog(`${this.cardName(defender)} foi revelado em Defesa (DEF ${defender.currentDef})!`);
    }

    this.recalculateContinuousStats();
    const attackerDef = this.registry.get(attacker.cardId);
    const defenderDef = this.registry.get(defender.cardId);
    const attackerIndestructible = this.hasPassive(attacker.cardId, 'INDESTRUCTIBLE_BATTLE_PASSIVE');
    const defenderIndestructible = this.hasPassive(defender.cardId, 'INDESTRUCTIBLE_BATTLE_PASSIVE');
    const attackerPiercing = this.hasPassive(attacker.cardId, 'PIERCING_PASSIVE');

    if (defender.position === 'ATK') {
      if (attacker.currentAtk > defender.currentAtk) {
        const diff = attacker.currentAtk - defender.currentAtk;
        this.inflictDamage(oppSide, diff, `${this.cardName(attacker)} venceu batalha contra ${this.cardName(defender)}`);
        if (!defenderIndestructible) {
          this.destroyMonsterOnField(oppSide, defender.instanceId, false);
          this.onMonsterDestroyedInBattle(side, attacker, defenderDef);
        }
      } else if (attacker.currentAtk < defender.currentAtk) {
        const diff = defender.currentAtk - attacker.currentAtk;
        this.inflictDamage(side, diff, `${this.cardName(defender)} contra-atacou ${this.cardName(attacker)}`);
        if (!attackerIndestructible) {
          this.destroyMonsterOnField(side, attacker.instanceId, false);
        }
      } else {
        this.pushLog(`Empate de ATK (${attacker.currentAtk}): ambos os monstros são destruídos!`);
        if (!attackerIndestructible) this.destroyMonsterOnField(side, attacker.instanceId, false);
        if (!defenderIndestructible) this.destroyMonsterOnField(oppSide, defender.instanceId, false);
      }
    } else {
      // ATK vs DEF
      if (attacker.currentAtk > defender.currentDef) {
        if (!defenderIndestructible) {
          this.destroyMonsterOnField(oppSide, defender.instanceId, false);
          this.onMonsterDestroyedInBattle(side, attacker, defenderDef);
        }
        if (attackerPiercing) {
          const pierce = attacker.currentAtk - defender.currentDef;
          const mult = attackerDef?.name.toLowerCase().includes('chaos max') ? 2 : 1;
          this.inflictDamage(oppSide, pierce * mult, `Dano perfurante de ${this.cardName(attacker)}`);
        }
      } else if (attacker.currentAtk < defender.currentDef) {
        const recoil = defender.currentDef - attacker.currentAtk;
        this.inflictDamage(side, recoil, `Defesa impenetrável de ${this.cardName(defender)}`);
      } else {
        this.pushLog(`ATK (${attacker.currentAtk}) igual à DEF (${defender.currentDef}): nenhum monstro destruído.`);
      }
    }

    // Efeito FLIP após cálculo de dano (se o defensor foi virado nesta batalha)
    if (triggeredFlip && defenderDef && !this.winner) {
      const resolved = resolveCardEffect(defenderDef);
      if (resolved.timing === 'ON_FLIP' && resolved.ops.length > 0) {
        this.executeOps(oppSide, resolved.ops, defender);
      }
    }

    // Evitar unused warning de board
    void board;
  }

  private onMonsterDestroyedInBattle(
    killerSide: YgoPlayerSide,
    attacker: MutableFieldCard,
    destroyedDef?: YgoCard,
  ): void {
    // Elemental HERO Flame Wingman (35809262): dano igual ao ATK original do monstro destruído
    if (attacker.cardId === 35809262 && destroyedDef?.atk) {
      this.inflictDamage(
        opposite(killerSide),
        destroyedDef.atk,
        `Efeito de ${this.cardName(attacker)} (dano igual ao ATK de ${destroyedDef.name})`,
      );
    }

    // Relíquia Reciclagem (battle_draw): compra 1 carta ao destruir monstro em batalha
    if (this.hasRelic(killerSide, 'battle_draw')) {
      this.drawCards(killerSide, 1, false);
      this.pushLog(`Relíquia Reciclagem ativada: ${this.players[killerSide].name} comprou 1 carta.`);
    }
  }

  /* ================= EXECUÇÃO DE OPERAÇÕES (CAMADA 1 + CAMADA 2) ================= */

  private executeOps(
    activator: YgoPlayerSide,
    ops: readonly YgoEffectOp[],
    sourceCard?: MutableFieldCard,
    preferredTargetId?: string,
    ctx?: {
      previousLink?: InternalChainLink;
      windowCtx?: YgoPendingResponseWindow;
      fusionExtraInstanceId?: string;
      fusionMaterialIds?: readonly string[];
    },
  ): void {
    const oppSide = opposite(activator);
    const selfBoard = this.players[activator];
    const oppBoard = this.players[oppSide];

    for (const op of ops) {
      if (this.winner) break;

      switch (op.op) {
        case 'DRAW': {
          if (op.target === 'both') {
            this.drawCards(activator, op.count, false);
            this.drawCards(oppSide, op.count, false);
          } else {
            this.drawCards(activator, op.count, false);
          }
          break;
        }

        case 'DISCARD': {
          const targetBoard = op.target === 'opponent' ? oppBoard : selfBoard;
          for (let i = 0; i < op.count; i += 1) {
            const card = targetBoard.hand.pop();
            if (card) {
              this.sendToGy(card);
              this.pushLog(`${targetBoard.name} descartou ${this.cardName(card)}.`);
            }
          }
          break;
        }

        case 'DESTROY_ALL_MONSTERS': {
          if (op.scope === 'opponent' || op.scope === 'all') {
            for (const m of [...this.getFieldMonsters(oppBoard)]) {
              this.destroyMonsterOnField(oppSide, m.instanceId, false);
            }
          }
          if (op.scope === 'all') {
            for (const m of [...this.getFieldMonsters(selfBoard)]) {
              this.destroyMonsterOnField(activator, m.instanceId, false);
            }
          }
          if (op.scope === 'opponent_atk') {
            for (const m of [...this.getFieldMonsters(oppBoard)]) {
              if (!m.faceDown && m.position === 'ATK') {
                this.destroyMonsterOnField(oppSide, m.instanceId, false);
              }
            }
          }
          break;
        }

        case 'DESTROY_ALL_ST': {
          if (op.scope === 'opponent' || op.scope === 'all') {
            this.destroyAllSpellTraps(oppBoard, sourceCard?.instanceId);
          }
          if (op.scope === 'all') {
            this.destroyAllSpellTraps(selfBoard, sourceCard?.instanceId);
          }
          break;
        }

        case 'DESTROY_TARGET_MONSTER': {
          let targetSide: YgoPlayerSide = oppSide;
          let target: MutableFieldCard | undefined;

          if (op.scope === 'attacker' && ctx?.windowCtx?.attackerId) {
            targetSide = ctx.windowCtx.triggerSide;
            target = this.findMonsterById(targetSide, ctx.windowCtx.attackerId);
          } else if (op.scope === 'summoned' && ctx?.windowCtx?.triggerInstanceId) {
            targetSide = ctx.windowCtx.triggerSide;
            target = this.findMonsterById(targetSide, ctx.windowCtx.triggerInstanceId);
          } else if (preferredTargetId) {
            target = this.findMonsterById(oppSide, preferredTargetId);
            if (!target && op.scope === 'any') {
              targetSide = activator;
              target = this.findMonsterById(activator, preferredTargetId);
            }
          }

          if (!target) {
            const oppMons = this.getFieldMonsters(oppBoard);
            oppMons.sort((a, b) => b.currentAtk - a.currentAtk);
            target = oppMons[0];
            targetSide = oppSide;
          }

          if (target) {
            if (op.minAtk !== undefined && target.currentAtk < op.minAtk) {
              this.pushLog(`${this.cardName(target)} possui ATK (${target.currentAtk}) abaixo do requisito (${op.minAtk}).`);
            } else {
              this.destroyMonsterOnField(targetSide, target.instanceId, Boolean(op.banish));
            }
          }
          break;
        }

        case 'DESTROY_TARGET_ST': {
          let targetSide: YgoPlayerSide = oppSide;
          let targetIdx = -1;
          if (preferredTargetId) {
            targetIdx = oppBoard.spellTrapZones.findIndex((c) => c?.instanceId === preferredTargetId);
            if (targetIdx === -1 && op.scope === 'any') {
              targetSide = activator;
              targetIdx = selfBoard.spellTrapZones.findIndex((c) => c?.instanceId === preferredTargetId);
            }
          }
          if (targetIdx === -1) {
            targetSide = oppSide;
            targetIdx = oppBoard.spellTrapZones.findIndex((c) => c !== null);
          }
          const tBoard = this.players[targetSide];
          if (targetIdx !== -1) {
            const st = tBoard.spellTrapZones[targetIdx];
            tBoard.spellTrapZones[targetIdx] = null;
            if (st) {
              if (op.banish) {
                tBoard.banished.push(st);
                this.pushLog(`${this.cardName(st)} foi banida!`);
              } else {
                this.sendToGy(st);
                this.pushLog(`${this.cardName(st)} foi destruída!`);
              }
            }
          }
          break;
        }

        case 'DAMAGE': {
          if (op.target === 'both') {
            this.inflictDamage(oppSide, op.amount, 'Dano de efeito');
            this.inflictDamage(activator, op.amount, 'Dano de efeito');
          } else if (op.target === 'self') {
            this.inflictDamage(activator, op.amount, 'Dano de efeito');
          } else if (op.target === 'attacker_atk' && ctx?.windowCtx?.attackerId) {
            const attacker = this.findMonsterById(ctx.windowCtx.triggerSide, ctx.windowCtx.attackerId);
            if (attacker) {
              this.inflictDamage(ctx.windowCtx.triggerSide, attacker.currentAtk, 'Dano refletido');
            }
          } else {
            this.inflictDamage(oppSide, op.amount, 'Dano de efeito');
          }
          break;
        }

        case 'HEAL': {
          if (op.target === 'both') {
            // Upstart Goblin cura o oponente; demais efeitos curam o ativador
            this.healLp(oppSide, op.amount, 'Efeito de carta');
          } else {
            this.healLp(activator, op.amount, 'Efeito de carta');
          }
          break;
        }

        case 'PAY_LP': {
          const cost = op.halfLp ? Math.floor(selfBoard.lp / 2) : op.amount;
          selfBoard.lp = Math.max(1, selfBoard.lp - cost);
          this.pushLog(`${selfBoard.name} pagou ${cost} LP (LP restante: ${selfBoard.lp}).`);
          break;
        }

        case 'BUFF_ATK': {
          const defBoost = op.defAmount ?? 0;
          if (op.target === 'source' && sourceCard) {
            sourceCard.atkMod += op.amount;
            sourceCard.defMod += defBoost;
          } else if (op.target === 'self_all') {
            for (const m of this.getFieldMonsters(selfBoard)) {
              m.atkMod += op.amount;
              m.defMod += defBoost;
            }
          } else {
            const target =
              (preferredTargetId ? this.findMonsterById(activator, preferredTargetId) : undefined) ??
              this.getBestMonster(selfBoard);
            if (target) {
              target.atkMod += op.amount;
              target.defMod += defBoost;
              this.pushLog(`${this.cardName(target)} ganhou +${op.amount} ATK!`);
            }
          }
          this.recalculateContinuousStats();
          break;
        }

        case 'DEBUFF_ATK': {
          if (op.target === 'opponent_all') {
            for (const m of this.getFieldMonsters(oppBoard)) {
              m.atkMod -= op.amount;
            }
          } else {
            const target =
              (preferredTargetId ? this.findMonsterById(oppSide, preferredTargetId) : undefined) ??
              this.getBestMonster(oppBoard);
            if (target) {
              target.atkMod -= op.amount;
              this.pushLog(`${this.cardName(target)} perdeu ${op.amount} ATK!`);
            }
          }
          this.recalculateContinuousStats();
          break;
        }

        case 'REVIVE_GY': {
          const zoneIdx = this.findOpenZone(selfBoard.monsterZones);
          if (zoneIdx === -1) break;
          const gyPool: { board: MutablePlayerBoard; card: MutableFieldCard; idx: number }[] = [];
          selfBoard.gy.forEach((c, idx) => {
            if (this.isEligibleRevive(c.cardId, op.maxLevel)) {
              gyPool.push({ board: selfBoard, card: c, idx });
            }
          });
          if (op.scope === 'either') {
            oppBoard.gy.forEach((c, idx) => {
              if (this.isEligibleRevive(c.cardId, op.maxLevel)) {
                gyPool.push({ board: oppBoard, card: c, idx });
              }
            });
          }
          if (gyPool.length === 0) break;

          let chosen = preferredTargetId ? gyPool.find((g) => g.card.instanceId === preferredTargetId) : undefined;
          if (!chosen) {
            gyPool.sort((a, b) => (this.registry.get(b.card.cardId)?.atk ?? 0) - (this.registry.get(a.card.cardId)?.atk ?? 0));
            chosen = gyPool[0];
          }
          if (chosen) {
            chosen.board.gy.splice(chosen.idx, 1);
            chosen.card.controller = activator;
            chosen.card.position = op.position ?? 'ATK';
            chosen.card.faceDown = false;
            chosen.card.summonedTurn = this.turn;
            chosen.card.hasAttacked = false;
            chosen.card.atkMod = 0;
            chosen.card.defMod = 0;
            selfBoard.monsterZones[zoneIdx] = chosen.card;
            this.recalculateContinuousStats();
            this.pushLog(`${selfBoard.name} reviveu ${this.cardName(chosen.card)} do Cemitério!`);
          }
          break;
        }

        case 'SPECIAL_SUMMON_HAND': {
          const zoneIdx = this.findOpenZone(selfBoard.monsterZones);
          if (zoneIdx === -1) break;
          const idx = selfBoard.hand.findIndex((c) => {
            const d = this.registry.get(c.cardId);
            if (!d || !this.isMonsterCard(d.id) || d.isExtraDeck) return false;
            if (op.maxLevel !== undefined && (d.level ?? 12) > op.maxLevel) return false;
            if (op.race && d.race.toLowerCase() !== op.race.toLowerCase()) return false;
            return true;
          });
          if (idx !== -1) {
            const mon = selfBoard.hand.splice(idx, 1)[0];
            if (mon) {
              mon.position = 'ATK';
              mon.faceDown = false;
              mon.summonedTurn = this.turn;
              mon.hasAttacked = false;
              selfBoard.monsterZones[zoneIdx] = mon;
              this.recalculateContinuousStats();
              this.pushLog(`${selfBoard.name} Invocou Especialmente ${this.cardName(mon)} da mão!`);
            }
          }
          break;
        }

        case 'SEARCH_DECK': {
          const idx = selfBoard.deck.findIndex((c) => {
            const d = this.registry.get(c.cardId);
            if (!d) return false;
            if (op.nameContains && !d.name.toLowerCase().includes(op.nameContains.toLowerCase())) return false;
            if (op.frameType === 'spell' && d.frameType !== 'spell') return false;
            if (op.frameType === 'trap' && d.frameType !== 'trap') return false;
            if (op.frameType === 'monster' && !this.isMonsterCard(d.id)) return false;
            if (op.maxAtk !== undefined && (d.atk ?? 9999) > op.maxAtk) return false;
            return true;
          });
          if (idx !== -1) {
            const card = selfBoard.deck.splice(idx, 1)[0];
            if (card) {
              selfBoard.hand.push(card);
              this.pushLog(`${selfBoard.name} buscou ${this.cardName(card)} do Deck para a mão.`);
            }
          }
          break;
        }

        case 'BOUNCE_MONSTER': {
          const target =
            (preferredTargetId ? this.findMonsterById(oppSide, preferredTargetId) : undefined) ??
            this.getBestMonster(oppBoard);
          if (target) {
            this.removeMonsterFromField(oppBoard, target.instanceId, 'hand');
            this.pushLog(`${this.cardName(target)} foi devolvido à mão!`);
          }
          break;
        }

        case 'FLIP_FACEDOWN': {
          const target =
            (preferredTargetId ? this.findMonsterById(oppSide, preferredTargetId) : undefined) ??
            this.getBestMonster(oppBoard);
          if (target) {
            const d = this.registry.get(target.cardId);
            if (d?.frameType !== 'link') {
              target.position = 'SET_DEF';
              target.faceDown = true;
              this.pushLog(`${this.cardName(target)} foi virado para Defesa fechada!`);
            }
          }
          break;
        }

        case 'NEGATE_ATTACK': {
          this.pendingAttackNegated = true;
          if (op.endBattlePhase) {
            this.pendingEndBattlePhase = true;
          }
          if (op.burnAttackerAtk && ctx?.windowCtx?.attackerId) {
            const attacker = this.findMonsterById(ctx.windowCtx.triggerSide, ctx.windowCtx.attackerId);
            if (attacker) {
              this.inflictDamage(
                ctx.windowCtx.triggerSide,
                attacker.currentAtk,
                `Magic Cylinder refletiu ${attacker.currentAtk} de dano!`,
              );
            }
          }
          break;
        }

        case 'NEGATE_PREVIOUS_CHAIN': {
          if (ctx?.previousLink) {
            ctx.previousLink.negated = true;
            this.pushLog(`Chain Link ${ctx.previousLink.linkNumber} foi negado!`);
          }
          break;
        }

        case 'LOCK_OPPONENT_ATTACKS': {
          this.attackLockTurns[oppSide] = Math.max(this.attackLockTurns[oppSide], op.turns);
          if (op.flipOpponentFaceUp) {
            for (const m of this.getFieldMonsters(oppBoard)) {
              if (m.faceDown) {
                m.faceDown = false;
                m.position = 'DEF';
              }
            }
          }
          this.pushLog(`Ataques de ${oppBoard.name} bloqueados por ${op.turns} turno(s)!`);
          break;
        }

        case 'SPAWN_TOKENS': {
          let spawned = 0;
          for (let i = 0; i < op.count; i += 1) {
            const slot = this.findOpenZone(selfBoard.monsterZones);
            if (slot === -1) break;
            selfBoard.monsterZones[slot] = {
              instanceId: `token-${this.nextInstanceSeq++}`,
              cardId: 73915052, // Sheep Token visual ID
              owner: activator,
              controller: activator,
              position: 'DEF',
              faceDown: false,
              currentAtk: op.atk,
              currentDef: op.def,
              atkMod: 0,
              defMod: 0,
              summonedTurn: this.turn,
              hasAttacked: false,
              changedPositionTurn: this.turn,
              overlays: [],
              counters: {},
              continuousAtkBonus: 0,
              activatedEffectTurn: -1,
              isToken: true,
              tokenName: op.name,
            };
            spawned += 1;
          }
          if (spawned > 0) {
            this.pushLog(`${selfBoard.name} invocou ${spawned}x ${op.name} em Defesa.`);
          }
          break;
        }

        case 'FUSION_SUMMON': {
          const fusionTarget = ctx?.fusionExtraInstanceId
            ? selfBoard.extraDeck.find((c) => c.instanceId === ctx.fusionExtraInstanceId)
            : selfBoard.extraDeck.find((c) => {
                const d = this.registry.get(c.cardId);
                return d?.frameType === 'fusion' || d?.frameType === 'fusion_pendulum';
              });
          if (!fusionTarget) break;

          let materialIds = ctx?.fusionMaterialIds ? [...ctx.fusionMaterialIds] : [];
          if (materialIds.length < 2) {
            const handMons = selfBoard.hand.filter((c) => this.isMonsterCard(c.cardId));
            const fieldMons = this.getFieldMonsters(selfBoard);
            materialIds = [...handMons, ...fieldMons].slice(0, 2).map((c) => c.instanceId);
          }
          if (materialIds.length >= 2) {
            const extraIdx = selfBoard.extraDeck.findIndex((c) => c.instanceId === fusionTarget.instanceId);
            const extraDef = this.registry.get(fusionTarget.cardId);
            if (extraIdx !== -1 && extraDef) {
              for (const mid of materialIds) {
                this.consumeHandOrFieldMonsterToGy(selfBoard, mid);
              }
              this.completeExtraSummon(selfBoard, extraIdx, fusionTarget, extraDef, 'FUSION', 'ATK');
            }
          }
          break;
        }

        case 'TAKE_CONTROL_MONSTER': {
          const freeSlot = this.findOpenZone(selfBoard.monsterZones);
          if (freeSlot === -1) break;
          const target =
            (preferredTargetId ? this.findMonsterById(oppSide, preferredTargetId) : undefined) ??
            this.getBestMonster(oppBoard);
          if (target) {
            const oppSlot = oppBoard.monsterZones.findIndex((m) => m?.instanceId === target.instanceId);
            if (oppSlot !== -1) {
              oppBoard.monsterZones[oppSlot] = null;
              target.controller = activator;
              target.hasAttacked = false;
              selfBoard.monsterZones[freeSlot] = target;
              this.pushLog(`${selfBoard.name} tomou controle de ${this.cardName(target)}!`);
            }
          }
          break;
        }

        case 'RECOVER_GY_SPELL': {
          const idx = selfBoard.gy.findIndex((c) => this.registry.get(c.cardId)?.frameType === 'spell');
          if (idx !== -1) {
            const sp = selfBoard.gy.splice(idx, 1)[0];
            if (sp) {
              selfBoard.hand.push(sp);
              this.pushLog(`${selfBoard.name} recuperou ${this.cardName(sp)} do GY para a mão.`);
            }
          }
          break;
        }

        case 'SEND_DECK_TO_GY': {
          for (let i = 0; i < op.count; i += 1) {
            const idx = selfBoard.deck.findIndex((c) => this.isMonsterCard(c.cardId));
            const chosenIdx = idx !== -1 ? idx : 0;
            const card = selfBoard.deck.splice(chosenIdx, 1)[0];
            if (card) {
              this.sendToGy(card);
              this.pushLog(`${selfBoard.name} enviou ${this.cardName(card)} do Deck ao GY.`);
            }
          }
          break;
        }

        case 'BANISH_GY': {
          const tBoard = op.scope === 'opponent' ? oppBoard : selfBoard;
          for (let i = 0; i < op.count; i += 1) {
            const card = tBoard.gy.pop();
            if (card) {
              tBoard.banished.push(card);
            }
          }
          break;
        }

        case 'PIERCING_PASSIVE':
        case 'NEGATE_TRAPS_PASSIVE':
        case 'INDESTRUCTIBLE_BATTLE_PASSIVE':
        case 'ATK_PER_GY_CARD':
          // Passivas contínuas são avaliadas dinamicamente
          break;
      }
    }
  }

  /* ================= RELÍQUIAS ATIVÁVEIS (HOOK ETAPA 3) ================= */

  private handleUseRelic(
    side: YgoPlayerSide,
    relicId: string,
    choice?: 'monster' | 'spell',
  ): Result<YgoDuelSnapshot> {
    if (!this.hasRelic(side, relicId)) {
      return err('VALIDATION_ERROR', `Relíquia '${relicId}' não está equipada.`);
    }
    if (this.usedRelics[side].has(relicId)) {
      return err('VALIDATION_ERROR', `Relíquia '${relicId}' já foi utilizada neste duelo.`);
    }

    const board = this.players[side];
    if (relicId === 'heart_of_the_cards') {
      const wantSpell = choice === 'spell';
      const idx = board.deck.findIndex((c) => {
        const d = this.registry.get(c.cardId);
        if (!d) return false;
        return wantSpell ? d.frameType === 'spell' || d.frameType === 'trap' : this.isMonsterCard(d.id);
      });
      if (idx === -1) {
        return err('VALIDATION_ERROR', 'Nenhuma carta do tipo escolhido encontrada no Deck.');
      }
      const card = board.deck.splice(idx, 1)[0];
      if (card) {
        board.hand.push(card);
        this.usedRelics[side].add(relicId);
        this.pushLog(`Coração das Cartas! ${board.name} comprou ${this.cardName(card)}.`);
        this.checkExodiaWin();
      }
      return ok(this.getState());
    }

    return err('VALIDATION_ERROR', `Relíquia '${relicId}' é passiva e não requer ativação manual.`);
  }

  private applyDuelStartRelics(side: YgoPlayerSide): void {
    const board = this.players[side];
    if (this.hasRelic(side, 'vitality_core')) {
      board.lp += 1000;
      board.maxLp += 1000;
    }
    if (this.hasRelic(side, 'opening_burn')) {
      this.inflictDamage(opposite(side), 500, 'Relíquia Pulso de Ignição');
    }
  }

  private hasRelic(side: YgoPlayerSide, relicId: string): boolean {
    return this.relics[side].includes(relicId);
  }

  /* ================= HELPERS INTERNOS ================= */

  private createBoard(
    side: YgoPlayerSide,
    name: string,
    lp: number,
    deckIds: readonly number[],
    extraIds: readonly number[],
    shuffle: boolean,
  ): MutablePlayerBoard {
    const deck = deckIds.map((id) => this.instantiateCard(id, side));
    if (shuffle) {
      this.shuffleArray(deck);
    }
    const extraDeck = extraIds.map((id) => this.instantiateCard(id, side));
    return {
      side,
      name,
      lp,
      maxLp: lp,
      hand: [],
      deck,
      extraDeck,
      monsterZones: [null, null, null, null, null],
      spellTrapZones: [null, null, null, null, null],
      fieldZone: null,
      gy: [],
      banished: [],
      normalSummonsLeft: this.hasRelic(side, 'double_summon_relic') ? 2 : 1,
    };
  }

  private instantiateCard(cardId: number, owner: YgoPlayerSide): MutableFieldCard {
    const def = this.registry.get(cardId);
    return {
      instanceId: `${owner}-${this.nextInstanceSeq++}`,
      cardId,
      owner,
      controller: owner,
      position: 'ATK',
      faceDown: false,
      currentAtk: def?.atk ?? 0,
      currentDef: def?.def ?? 0,
      atkMod: 0,
      defMod: 0,
      summonedTurn: 0,
      hasAttacked: false,
      changedPositionTurn: 0,
      overlays: [],
      counters: {},
      continuousAtkBonus: 0,
      activatedEffectTurn: -1,
    };
  }

  private shuffleArray<T>(arr: T[]): void {
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      const tmp = arr[i];
      const swap = arr[j];
      if (tmp !== undefined && swap !== undefined) {
        arr[i] = swap;
        arr[j] = tmp;
      }
    }
  }

  private drawCards(side: YgoPlayerSide, count: number, failOnEmpty: boolean): boolean {
    const board = this.players[side];
    for (let i = 0; i < count; i += 1) {
      const next = board.deck.shift();
      if (!next) {
        if (failOnEmpty) {
          this.declareWinner(opposite(side), `${board.name} ficou sem cartas no Deck (Deck-Out).`);
          return false;
        }
        return true;
      }
      board.hand.push(next);
      this.pushEvent({ kind: 'DRAW', side, message: `${board.name} comprou 1 carta.` });
    }
    this.checkExodiaWin();
    return true;
  }

  private inflictDamage(targetSide: YgoPlayerSide, amount: number, reason: string): void {
    if (amount <= 0) return;
    const board = this.players[targetSide];
    board.lp = Math.max(0, board.lp - amount);
    this.pushLog(`${board.name} sofreu ${amount} de dano (${reason}). LP: ${board.lp}.`);
    this.pushEvent({
      kind: 'DAMAGE',
      side: targetSide,
      amount,
      message: `${board.name} -${amount} LP (${reason})`,
    });
    if (board.lp <= 0) {
      this.declareWinner(opposite(targetSide), `${board.name} chegou a 0 LP (${reason}).`);
    }
  }

  private healLp(targetSide: YgoPlayerSide, amount: number, reason: string): void {
    if (amount <= 0) return;
    const board = this.players[targetSide];
    board.lp += amount;
    if (board.lp > board.maxLp) board.maxLp = board.lp;
    this.pushLog(`${board.name} recuperou +${amount} LP (${reason}). LP: ${board.lp}.`);
    this.pushEvent({
      kind: 'HEAL',
      side: targetSide,
      amount,
      message: `${board.name} +${amount} LP`,
    });
  }

  private declareWinner(winner: YgoPlayerSide | 'draw', reason: string): void {
    if (this.winner) return;
    this.winner = winner;
    this.winReason = reason;
    this.pendingWindow = null;
    this.pushLog(`FIM DE DUELO: ${reason}`);
    this.pushEvent({
      kind: 'WIN',
      side: winner === 'draw' ? 'player' : winner,
      message: reason,
    });
  }

  private checkExodiaWin(): void {
    if (this.winner) return;
    for (const side of ['player', 'ai'] as const) {
      const ids = new Set(this.players[side].hand.map((c) => c.cardId));
      if (EXODIA_CARD_IDS.every((id) => ids.has(id))) {
        this.declareWinner(
          side,
          `${this.players[side].name} reuniu as 5 partes de Exodia, o Proibido!`,
        );
        return;
      }
    }
  }

  private destroyMonsterOnField(side: YgoPlayerSide, instanceId: string, banish: boolean): void {
    const board = this.players[side];
    const slot = board.monsterZones.findIndex((m) => m?.instanceId === instanceId);
    if (slot === -1) return;
    const mon = board.monsterZones[slot];
    if (!mon) return;
    board.monsterZones[slot] = null;

    // Materiais Xyz (overlays) vão para o GY
    while (mon.overlays.length > 0) {
      const ov = mon.overlays.pop();
      if (ov) this.sendToGy(ov);
    }

    if (mon.isToken) {
      this.pushLog(`${this.cardName(mon)} foi destruído e removido do jogo.`);
      return;
    }

    if (banish) {
      this.players[mon.owner].banished.push(mon);
      this.pushLog(`${this.cardName(mon)} foi banido!`);
    } else {
      this.sendToGy(mon);
      this.pushLog(`${this.cardName(mon)} foi destruído e enviado ao Cemitério.`);
    }

    this.pushEvent({
      kind: 'DESTROY',
      side,
      message: `${this.cardName(mon)} ${banish ? 'banido' : 'destruído'}.`,
      cardId: mon.cardId,
    });

    // Disparar ON_DESTROYED_TO_GY se não foi banido
    if (!banish && !this.winner) {
      const def = this.registry.get(mon.cardId);
      if (def) {
        const resolved = resolveCardEffect(def);
        if (resolved.timing === 'ON_DESTROYED_TO_GY' && resolved.ops.length > 0) {
          this.executeOps(mon.owner, resolved.ops, mon);
        }
      }
    }
  }

  private destroyAllSpellTraps(board: MutablePlayerBoard, excludeInstanceId?: string): void {
    for (let i = 0; i < board.spellTrapZones.length; i += 1) {
      const st = board.spellTrapZones[i];
      if (!st || st.instanceId === excludeInstanceId) continue;
      board.spellTrapZones[i] = null;
      this.sendToGy(st);
    }
    if (board.fieldZone && board.fieldZone.instanceId !== excludeInstanceId) {
      this.sendToGy(board.fieldZone);
      board.fieldZone = null;
    }
  }

  private sendToGy(card: MutableFieldCard): void {
    if (card.isToken) return;
    card.faceDown = false;
    card.atkMod = 0;
    card.defMod = 0;
    card.continuousAtkBonus = 0;
    card.controller = card.owner;
    this.players[card.owner].gy.push(card);
  }

  private removeMonsterFromField(
    board: MutablePlayerBoard,
    instanceId: string,
    destination: 'gy' | 'hand' | 'detach',
  ): void {
    const slot = board.monsterZones.findIndex((m) => m?.instanceId === instanceId);
    if (slot === -1) return;
    const mon = board.monsterZones[slot];
    if (!mon) return;
    board.monsterZones[slot] = null;

    if (destination === 'gy') {
      while (mon.overlays.length > 0) {
        const ov = mon.overlays.pop();
        if (ov) this.sendToGy(ov);
      }
      this.sendToGy(mon);
    } else if (destination === 'hand') {
      if (mon.isToken) return;
      const def = this.registry.get(mon.cardId);
      mon.faceDown = false;
      mon.atkMod = 0;
      mon.defMod = 0;
      if (def?.isExtraDeck) {
        this.players[mon.owner].extraDeck.push(mon);
      } else {
        this.players[mon.owner].hand.push(mon);
      }
    }
  }

  private consumeHandOrFieldMonsterToGy(board: MutablePlayerBoard, instanceId: string): void {
    const handIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (handIdx !== -1) {
      const c = board.hand.splice(handIdx, 1)[0];
      if (c) this.sendToGy(c);
      return;
    }
    this.removeMonsterFromField(board, instanceId, 'gy');
  }

  private recalculateContinuousStats(): void {
    const allGy = [...this.players.player.gy, ...this.players.ai.gy];

    for (const side of ['player', 'ai'] as const) {
      const board = this.players[side];
      const fieldMonsters = this.getFieldMonsters(board);
      const hasDarkForge = this.hasRelic(side, 'dark_forge');
      const hasBattleAura = this.hasRelic(side, 'cyber_overclock');
      const hasDragonBlood = this.hasRelic(side, 'dragon_bloodline');
      const hasArcaneConduit = this.hasRelic(side, 'arcane_conduit');
      const hasMachineProto = this.hasRelic(side, 'machine_protocol');
      const hasShadowPact = this.hasRelic(side, 'shadow_pact');
      const hasLightRadiance = this.hasRelic(side, 'light_radiance');
      const hasExtraSurge = this.hasRelic(side, 'extra_deck_surge');

      for (const mon of fieldMonsters) {
        const def = this.registry.get(mon.cardId);
        let bonus = 0;

        if (!mon.faceDown && def) {
          // Dark Magician Girl: +300 por Dark Magician no GY
          if (def.id === 38033121) {
            const dmCount = allGy.filter((g) => {
              const name = (this.registry.get(g.cardId)?.name ?? '').toLowerCase();
              return name === 'dark magician' || name === 'magician of black chaos';
            }).length;
            bonus += dmCount * 300;
          }
          // Dark Paladin: +500 por Dragon no campo/GY
          if (def.name.toLowerCase() === 'dark paladin') {
            const dragonCount = [...allGy, ...this.getFieldMonsters(this.players.player), ...this.getFieldMonsters(this.players.ai)].filter(
              (c) => (this.registry.get(c.cardId)?.race ?? '').toLowerCase() === 'dragon',
            ).length;
            bonus += dragonCount * 500;
          }
          // Decode Talker: +500 por outro monstro aliado no campo
          if (def.id === 1861629) {
            const otherAllies = fieldMonsters.filter((m) => m.instanceId !== mon.instanceId).length;
            bonus += Math.min(3, otherAllies) * 500;
          }
          // Relíquias temáticas por raça / atributo / Extra Deck
          const raceLower = def.race.toLowerCase();
          if (hasDragonBlood && raceLower === 'dragon') bonus += 400;
          if (hasArcaneConduit && raceLower === 'spellcaster') bonus += 400;
          if (hasMachineProto && (raceLower === 'machine' || raceLower === 'cyberse')) bonus += 400;
          if (hasShadowPact && def.attribute === 'DARK') bonus += 400;
          if (hasLightRadiance && def.attribute === 'LIGHT') bonus += 400;
          if (hasExtraSurge && def.isExtraDeck) bonus += 500;
        }

        if (hasDarkForge) bonus += 300;
        if (hasBattleAura) bonus += 200;

        mon.continuousAtkBonus = bonus;
        const baseAtk = mon.isToken ? mon.currentAtk : (def?.atk ?? 0);
        const baseDef = mon.isToken ? mon.currentDef : (def?.def ?? 0);
        if (!mon.isToken) {
          mon.currentAtk = Math.max(0, baseAtk + mon.atkMod + bonus);
          mon.currentDef = Math.max(0, baseDef + mon.defMod);
        }
      }
    }
  }

  private isTrapNegatedByJinzo(): boolean {
    for (const side of ['player', 'ai'] as const) {
      for (const m of this.players[side].monsterZones) {
        if (!m || m.faceDown) continue;
        if (this.hasPassive(m.cardId, 'NEGATE_TRAPS_PASSIVE')) {
          return true;
        }
      }
    }
    return false;
  }

  private hasPassive(
    cardId: number,
    passiveOp: 'PIERCING_PASSIVE' | 'NEGATE_TRAPS_PASSIVE' | 'INDESTRUCTIBLE_BATTLE_PASSIVE',
  ): boolean {
    const def = this.registry.get(cardId);
    if (!def) return false;
    const resolved = resolveCardEffect(def);
    return resolved.ops.some((op) => op.op === passiveOp);
  }

  private isTimingCompatibleWithWindow(
    timing: ResolvedCardEffect['timing'],
    windowKind: YgoPendingResponseWindow['kind'],
    responder: YgoPlayerSide,
  ): boolean {
    if (timing === 'QUICK') return true;
    if (windowKind === 'ATTACK') {
      return timing === 'ON_ATTACK_DECLARE' || timing === 'HAND_TRAP_ATTACK';
    }
    if (windowKind === 'SUMMON') {
      return timing === 'ON_OPPONENT_SUMMON' && this.pendingWindow?.triggerSide !== responder;
    }
    if (windowKind === 'SPELL_TRAP') {
      return timing === 'ON_SPELL_TRAP_ACTIVATE';
    }
    return false;
  }

  private canActivateTrapInWindow(resolved: ResolvedCardEffect, responder: YgoPlayerSide): boolean {
    if (!this.pendingWindow) return false;
    if (this.pendingWindow.kind === 'SUMMON' && this.pendingWindow.triggerInstanceId) {
      const summoned = this.findMonsterById(this.pendingWindow.triggerSide, this.pendingWindow.triggerInstanceId);
      if (!summoned) return false;
      for (const op of resolved.ops) {
        if (op.op === 'DESTROY_TARGET_MONSTER' && op.minAtk !== undefined && summoned.currentAtk < op.minAtk) {
          return false;
        }
      }
    }
    void responder;
    return true;
  }

  private pushChainLink(
    activator: YgoPlayerSide,
    cardInst: MutableFieldCard,
    sourceZone: YgoZoneName,
    resolved: ResolvedCardEffect,
    targets: string[],
    fusionExtraInstanceId?: string,
    fusionMaterialIds?: readonly string[],
  ): void {
    const linkNumber = this.chain.length + 1;
    this.chain.push({
      linkNumber,
      activator,
      cardId: cardInst.cardId,
      instanceId: cardInst.instanceId,
      sourceZone,
      effectSummary: resolved.summary,
      resolved,
      targets,
      negated: false,
      fusionExtraInstanceId,
      fusionMaterialIds,
    });
    this.pushLog(
      `Chain Link ${linkNumber}: ${this.players[activator].name} ativou ${this.cardName(cardInst)}!`,
    );
    this.pushEvent({
      kind: 'CHAIN',
      side: activator,
      message: `CL${linkNumber}: ${this.cardName(cardInst)}`,
      cardId: cardInst.cardId,
    });
  }

  private findActivatableCard(
    board: MutablePlayerBoard,
    instanceId: string,
  ): { cardInst: MutableFieldCard; zone: YgoZoneName; index: number } | null {
    const hIdx = board.hand.findIndex((c) => c.instanceId === instanceId);
    if (hIdx !== -1 && board.hand[hIdx]) {
      return { cardInst: board.hand[hIdx]!, zone: 'HAND', index: hIdx };
    }
    const stIdx = board.spellTrapZones.findIndex((c) => c?.instanceId === instanceId);
    if (stIdx !== -1 && board.spellTrapZones[stIdx]) {
      return { cardInst: board.spellTrapZones[stIdx]!, zone: 'SPELL_TRAP_ZONE', index: stIdx };
    }
    const mIdx = board.monsterZones.findIndex((c) => c?.instanceId === instanceId);
    if (mIdx !== -1 && board.monsterZones[mIdx]) {
      return { cardInst: board.monsterZones[mIdx]!, zone: 'MONSTER_ZONE', index: mIdx };
    }
    return null;
  }

  private findCardAnywhere(side: YgoPlayerSide, instanceId: string): MutableFieldCard | undefined {
    const b = this.players[side];
    return (
      b.monsterZones.find((c) => c?.instanceId === instanceId) ??
      b.spellTrapZones.find((c) => c?.instanceId === instanceId) ??
      b.hand.find((c) => c.instanceId === instanceId) ??
      b.gy.find((c) => c.instanceId === instanceId)
    );
  }

  private findMonsterById(side: YgoPlayerSide, instanceId: string): MutableFieldCard | undefined {
    return this.players[side].monsterZones.find((m) => m?.instanceId === instanceId) ?? undefined;
  }

  private getFieldMonsters(board: MutablePlayerBoard): MutableFieldCard[] {
    return board.monsterZones.filter((m): m is MutableFieldCard => m !== null);
  }

  private getBestMonster(board: MutablePlayerBoard): MutableFieldCard | undefined {
    const mons = this.getFieldMonsters(board);
    mons.sort((a, b) => b.currentAtk - a.currentAtk);
    return mons[0];
  }

  private findOpenZone<T>(zones: (T | null)[]): number {
    return zones.findIndex((z) => z === null);
  }

  private isMonsterCard(cardId: number): boolean {
    const def = this.registry.get(cardId);
    if (!def) return false;
    return def.frameType !== 'spell' && def.frameType !== 'trap' && def.frameType !== 'skill';
  }

  private isEligibleRevive(cardId: number, maxLevel?: number): boolean {
    const def = this.registry.get(cardId);
    if (!def || !this.isMonsterCard(cardId)) return false;
    if (maxLevel !== undefined && (def.level ?? 12) > maxLevel) return false;
    return true;
  }

  private collectFieldMonsters(board: MutablePlayerBoard, ids: readonly string[]): MutableFieldCard[] | null {
    const out: MutableFieldCard[] = [];
    for (const id of ids) {
      const m = board.monsterZones.find((z) => z?.instanceId === id);
      if (!m) return null;
      out.push(m);
    }
    return out;
  }

  private collectHandOrFieldMonsters(board: MutablePlayerBoard, ids: readonly string[]): MutableFieldCard[] | null {
    const out: MutableFieldCard[] = [];
    for (const id of ids) {
      const fm = board.monsterZones.find((z) => z?.instanceId === id);
      if (fm) {
        out.push(fm);
        continue;
      }
      const hm = board.hand.find((h) => h.instanceId === id && this.isMonsterCard(h.cardId));
      if (hm) {
        out.push(hm);
        continue;
      }
      return null;
    }
    return out;
  }

  private findSynchroMaterials(fieldMonsters: MutableFieldCard[], targetLevel: number): MutableFieldCard[] | null {
    const faceUp = fieldMonsters.filter((m) => !m.faceDown && (this.registry.get(m.cardId)?.level ?? 0) > 0);
    // Busca combinação de 2 ou 3 monstros com >= 1 Tuner + >= 1 não-Tuner somando exatamente targetLevel
    const n = faceUp.length;
    for (let mask = 1; mask < 1 << n; mask += 1) {
      const subset: MutableFieldCard[] = [];
      let sum = 0;
      let hasTuner = false;
      let hasNonTuner = false;
      for (let i = 0; i < n; i += 1) {
        if ((mask & (1 << i)) === 0) continue;
        const m = faceUp[i];
        if (!m) continue;
        const def = this.registry.get(m.cardId);
        if (!def || !def.level) continue;
        subset.push(m);
        sum += def.level;
        if (def.type.toLowerCase().includes('tuner')) hasTuner = true;
        else hasNonTuner = true;
      }
      if (subset.length >= 2 && hasTuner && hasNonTuner && sum === targetLevel) {
        return subset;
      }
    }
    return null;
  }

  private computeLinkRatingSum(mats: readonly MutableFieldCard[]): number {
    return mats.reduce((acc, m) => {
      const d = this.registry.get(m.cardId);
      return acc + (d?.frameType === 'link' ? (d.linkval ?? 1) : 1);
    }, 0);
  }

  private findLinkMaterials(faceUp: MutableFieldCard[], targetRating: number): MutableFieldCard[] | null {
    if (faceUp.length === 0) return null;
    const picked: MutableFieldCard[] = [];
    let rating = 0;
    // Prioriza monstros com menor ATK como material Link
    const sorted = [...faceUp].sort((a, b) => a.currentAtk - b.currentAtk);
    for (const m of sorted) {
      picked.push(m);
      const d = this.registry.get(m.cardId);
      rating += d?.frameType === 'link' ? (d.linkval ?? 1) : 1;
      if (rating >= targetRating) return picked;
    }
    return null;
  }

  private cardName(inst: MutableFieldCard): string {
    if (inst.isToken && inst.tokenName) return inst.tokenName;
    return this.registry.get(inst.cardId)?.name ?? `Carta #${inst.cardId}`;
  }

  private pushLog(message: string): void {
    this.log.push(message);
    if (this.log.length > 200) {
      this.log.shift();
    }
  }

  private pushEvent(event: YgoDuelEvent): void {
    this.events.push(event);
    if (this.events.length > 120) {
      this.events.shift();
    }
  }

  private snapshotCard(c: MutableFieldCard): YgoFieldCardInstance {
    return {
      instanceId: c.instanceId,
      cardId: c.cardId,
      owner: c.owner,
      controller: c.controller,
      position: c.position,
      faceDown: c.faceDown,
      currentAtk: c.currentAtk,
      currentDef: c.currentDef,
      atkMod: c.atkMod + c.continuousAtkBonus,
      defMod: c.defMod,
      summonedTurn: c.summonedTurn,
      hasAttacked: c.hasAttacked,
      changedPositionTurn: c.changedPositionTurn,
      overlays: c.overlays.map((o) => this.snapshotCard(o)),
      counters: { ...c.counters },
    };
  }

  private snapshotBoard(b: MutablePlayerBoard): YgoPlayerBoard {
    return {
      side: b.side,
      name: b.name,
      lp: b.lp,
      maxLp: b.maxLp,
      hand: b.hand.map((c) => this.snapshotCard(c)),
      deck: b.deck.map((c) => this.snapshotCard(c)),
      extraDeck: b.extraDeck.map((c) => this.snapshotCard(c)),
      monsterZones: b.monsterZones.map((m) => (m ? this.snapshotCard(m) : null)),
      spellTrapZones: b.spellTrapZones.map((s) => (s ? this.snapshotCard(s) : null)),
      fieldZone: b.fieldZone ? this.snapshotCard(b.fieldZone) : null,
      gy: b.gy.map((c) => this.snapshotCard(c)),
      banished: b.banished.map((c) => this.snapshotCard(c)),
      normalSummonsLeft: b.normalSummonsLeft,
    };
  }
}
