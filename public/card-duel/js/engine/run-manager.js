/**
 * Gerenciador de Run estilo PokéRogue (`PokeRogueRunManager`) — Etapas 1 & 3:
 *  - Biomas de 10 ondas (Onda 5 = Mini-Boss/Rival, Onda 10 = Líder de Bioma/Boss)
 *  - LP Persistente: inicia em 4000 LP (+bônus do Avatar) e NÃO restaura totalmente entre ondas!
 *  - 12 Relíquias Passivas, Upgrades Permanentes (+300 ATK) e Re-roll com moedas (ou 1º grátis via relíquia)
 *  - IA temática por Bioma (`buildBiomeEnemyDeck` + `enemyRole`)
 *  - Meta-Progressão com Duel Points (DP): Loja de Boosters, desbloqueio de Cartas Iniciais (até 3 equipáveis)
 *    e 5 Avatares desbloqueáveis com passivas próprias persistidos em `localStorage`.
 */

import { getBiomeForWave } from '../data/biomes.js';
import { STARTER_DECK_IDS } from '../data/fallback-cards.js';
import {
  AVATAR_BY_ID,
  DP_BOOSTER_PACKS,
  DUELIST_AVATARS,
  RELICS_CATALOG,
} from '../data/meta-catalog.js';
import { buildBiomeEnemyDeck } from './biome-ai.js';
import { DuelEngine3x3 } from './duel-engine.js';

const RUN_SAVE_KEY = 'card_duel_pokerogue_run_v1';
const META_SAVE_KEY = 'card_duel_pokerogue_meta_v1';

export const STAGE1_RELICS = RELICS_CATALOG;
export { RELICS_CATALOG, DUELIST_AVATARS, DP_BOOSTER_PACKS };

function getSafeStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {}
  return null;
}

export class PokeRogueRunManager {
  constructor(options) {
    this.apiService = options.apiService;
    this.storage = options.storage !== undefined ? options.storage : getSafeStorage();
    this.run = null;
    this.activeDuel = null;
    this.meta = this.loadMeta();
  }

  loadMeta() {
    const empty = {
      duelPoints: 0,
      bestWave: 0,
      totalWins: 0,
      runsPlayed: 0,
      boostersOpened: 0,
      unlockedAvatarIds: ['hiro_novice'],
      selectedAvatarId: 'hiro_novice',
      unlockedStarterCardIds: [],
      equippedStarterCardIds: [],
    };
    if (!this.storage) return empty;
    try {
      const raw = this.storage.getItem(META_SAVE_KEY);
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      const unlockedAvatars = Array.isArray(parsed.unlockedAvatarIds)
        ? [...new Set(['hiro_novice', ...parsed.unlockedAvatarIds])]
        : ['hiro_novice'];
      const selectedAvatar = unlockedAvatars.includes(parsed.selectedAvatarId)
        ? parsed.selectedAvatarId
        : 'hiro_novice';

      return {
        duelPoints: Number(parsed.duelPoints || 0),
        bestWave: Number(parsed.bestWave || 0),
        totalWins: Number(parsed.totalWins || 0),
        runsPlayed: Number(parsed.runsPlayed || 0),
        boostersOpened: Number(parsed.boostersOpened || 0),
        unlockedAvatarIds: unlockedAvatars,
        selectedAvatarId: selectedAvatar,
        unlockedStarterCardIds: Array.isArray(parsed.unlockedStarterCardIds)
          ? [...new Set(parsed.unlockedStarterCardIds.map(Number).filter(Number.isInteger))]
          : [],
        equippedStarterCardIds: Array.isArray(parsed.equippedStarterCardIds)
          ? parsed.equippedStarterCardIds.map(Number).filter(Number.isInteger).slice(0, 3)
          : [],
      };
    } catch {
      return empty;
    }
  }

  saveMeta() {
    if (!this.storage) return;
    try {
      this.storage.setItem(META_SAVE_KEY, JSON.stringify(this.meta));
    } catch {}
  }

  loadSavedRun() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(RUN_SAVE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.status === 'active') {
        this.run = parsed;
        return this.run;
      }
    } catch {}
    return null;
  }

  saveRun() {
    if (!this.storage) return;
    try {
      if (!this.run || this.run.status !== 'active') {
        this.storage.removeItem(RUN_SAVE_KEY);
      } else {
        this.storage.setItem(RUN_SAVE_KEY, JSON.stringify(this.run));
      }
    } catch {}
  }

  /* ================= META-PROGRESSÃO (AVATARES & LOJA DE BOOSTERS DP) ================= */

  getSelectedAvatar() {
    return AVATAR_BY_ID.get(this.meta.selectedAvatarId) || DUELIST_AVATARS[0];
  }

  unlockAvatar(avatarId) {
    const avatar = AVATAR_BY_ID.get(avatarId);
    if (!avatar) return { ok: false, error: 'Avatar não encontrado.' };
    if (this.meta.unlockedAvatarIds.includes(avatar.id)) {
      this.meta.selectedAvatarId = avatar.id;
      this.saveMeta();
      return { ok: true, avatar, meta: this.meta };
    }
    if (this.meta.duelPoints < avatar.costDp) {
      return {
        ok: false,
        error: `DP insuficiente: precisa de ${avatar.costDp} DP (saldo: ${this.meta.duelPoints} DP).`,
      };
    }
    this.meta.duelPoints -= avatar.costDp;
    this.meta.unlockedAvatarIds.push(avatar.id);
    this.meta.selectedAvatarId = avatar.id;
    this.saveMeta();
    return { ok: true, avatar, meta: this.meta };
  }

  selectAvatar(avatarId) {
    if (!this.meta.unlockedAvatarIds.includes(avatarId)) {
      return { ok: false, error: 'Desbloqueie este Avatar com DP antes de selecioná-lo.' };
    }
    this.meta.selectedAvatarId = avatarId;
    this.saveMeta();
    return { ok: true, avatar: this.getSelectedAvatar(), meta: this.meta };
  }

  /**
   * Abre um Booster Pack da Meta-Loja gastando Duel Points (DP) e desbloqueia cartas iniciais!
   */
  openDpBooster(packId) {
    const pack = DP_BOOSTER_PACKS.find((p) => p.id === packId);
    if (!pack) return { ok: false, error: 'Pacote de Booster inválido.' };
    if (this.meta.duelPoints < pack.costDp) {
      return {
        ok: false,
        error: `DP insuficiente: precisa de ${pack.costDp} DP (saldo: ${this.meta.duelPoints} DP).`,
      };
    }

    const pool = this.apiService.getAllCards();
    if (pool.length === 0) return { ok: false, error: 'Pool de cartas indisponível.' };

    const preferredPool = pool.filter((c) => pack.preferredRaces.includes(c.race) || c.frameType === 'spell' || c.frameType === 'trap');
    const ultraPool = pool.filter((c) => c.rarity === 'Ultra Rare');
    const pulled = [];
    const seen = new Set();

    for (let i = 0; i < pack.cardsPerPack; i += 1) {
      const isLast = i === pack.cardsPerPack - 1;
      let candidates = [];
      if (isLast && pack.guaranteedUltra && ultraPool.length > 0) {
        candidates = ultraPool.filter((c) => !seen.has(c.id));
      } else if (preferredPool.length >= 3 && Math.random() < 0.7) {
        candidates = preferredPool.filter((c) => !seen.has(c.id));
      } else {
        candidates = pool.filter((c) => !seen.has(c.id));
      }
      if (candidates.length === 0) candidates = pool;

      const card = candidates[Math.floor(Math.random() * candidates.length)];
      seen.add(card.id);
      const isNew = !this.meta.unlockedStarterCardIds.includes(card.id);
      if (isNew) {
        this.meta.unlockedStarterCardIds.push(card.id);
      }
      pulled.push({ card, isNew });
    }

    this.meta.duelPoints -= pack.costDp;
    this.meta.boostersOpened += 1;
    this.saveMeta();

    return {
      ok: true,
      pack,
      pulled,
      meta: this.meta,
    };
  }

  /**
   * Equipa ou desequipa até 3 cartas desbloqueadas em Boosters para entrar no deck inicial das novas Runs.
   */
  toggleEquippedStarterCard(cardId) {
    const id = Number(cardId);
    if (!this.meta.unlockedStarterCardIds.includes(id)) {
      return { ok: false, error: 'Abra Boosters de DP para desbloquear esta carta primeiro.' };
    }
    const idx = this.meta.equippedStarterCardIds.indexOf(id);
    if (idx !== -1) {
      this.meta.equippedStarterCardIds.splice(idx, 1);
      this.saveMeta();
      return { ok: true, equipped: false, meta: this.meta };
    }
    if (this.meta.equippedStarterCardIds.length >= 3) {
      return { ok: false, error: 'Você pode equipar no máximo 3 cartas iniciais extras.' };
    }
    this.meta.equippedStarterCardIds.push(id);
    this.saveMeta();
    return { ok: true, equipped: true, meta: this.meta };
  }

  /**
   * Adiciona uma carta criada no Card Studio diretamente ao Deck da Run ativa.
   */
  addCustomCardToRunDeck(cardId) {
    const id = Number(cardId);
    if (!this.run || this.run.status !== 'active') {
      return { ok: false, error: 'Inicie uma Run ativa para adicionar esta carta ao deck da run.' };
    }
    if (!this.apiService.getCardById(id)) {
      return { ok: false, error: 'Carta não encontrada no catálogo.' };
    }
    this.run.deck.push({
      uid: `c_${this.run.nextUid++}`,
      cardId: id,
      bonusAtk: 0,
    });
    this.saveRun();
    return { ok: true, run: this.run };
  }

  /**
   * Libera uma carta customizada na coleção inicial para poder ser equipada em futuras Runs.
   */
  unlockCustomStarterCard(cardId) {
    const id = Number(cardId);
    if (!this.meta.unlockedStarterCardIds.includes(id)) {
      this.meta.unlockedStarterCardIds.push(id);
      this.saveMeta();
    }
    return { ok: true, meta: this.meta };
  }

  /* ================= LOOP POKÉROGUE (RUN & ONDAS) ================= */

  /**
   * Inicia uma nova Run PokéRogue aplicando a passiva do Avatar selecionado + cartas iniciais equipadas.
   */
  startNewRun({ playerName, seed = Date.now() } = {}) {
    const avatar = this.getSelectedAvatar();
    let uidSeq = 1;

    const initialIds = [
      ...STARTER_DECK_IDS,
      ...(avatar.bonusStarterCardIds || []),
      ...(this.meta.equippedStarterCardIds || []),
    ];

    const deck = initialIds
      .filter((id) => Boolean(this.apiService.getCardById(id)))
      .map((cardId) => ({
        uid: `c_${uidSeq++}`,
        cardId,
        bonusAtk: 0,
      }));

    const maxLp = 4000 + (avatar.bonusMaxLp || 0);

    this.run = {
      runId: `run_${Date.now()}`,
      seed,
      avatarId: avatar.id,
      avatarColor: avatar.color,
      playerName: playerName || avatar.name,
      wave: 1,
      lp: maxLp,
      maxLp,
      coins: 100 + (avatar.bonusCoins || 0),
      dpEarned: 0,
      relicIds: [...(avatar.startingRelicIds || [])],
      deck,
      nextUid: uidSeq,
      wavesCleared: 0,
      status: 'active',
      pendingReward: null,
    };

    this.meta.runsPlayed += 1;
    this.saveMeta();
    this.saveRun();
    this.activeDuel = null;
    return this.run;
  }

  getCurrentWaveInfo() {
    if (!this.run) return null;
    return getBiomeForWave(this.run.wave);
  }

  startWaveDuel() {
    if (!this.run || this.run.status !== 'active') {
      return { ok: false, error: 'Nenhuma run ativa.' };
    }
    if (this.run.pendingReward) {
      return { ok: false, error: 'Escolha sua recompensa pós-duelo antes da próxima onda.' };
    }

    const waveInfo = this.getCurrentWaveInfo();
    const enemyDeck = buildBiomeEnemyDeck(
      waveInfo,
      this.apiService.getAllCards(),
      (id) => this.apiService.getCardById(id),
    );

    this.activeDuel = new DuelEngine3x3({
      cardLookup: (id) => this.apiService.getCardById(id),
      playerName: this.run.playerName,
      enemyName: waveInfo.opponent.name,
      playerLp: this.run.lp,
      playerMaxLp: this.run.maxLp,
      enemyLp: waveInfo.enemyLp,
      playerDeckEntries: this.run.deck,
      enemyDeckEntries: enemyDeck,
      playerRelicIds: this.run.relicIds,
      enemyPassive: waveInfo.passive,
      enemyRole: waveInfo.role,
      seed: this.run.seed + this.run.wave * 97,
    });

    return {
      ok: true,
      waveInfo,
      duelState: this.activeDuel.getState(),
    };
  }

  settleCurrentDuel() {
    if (!this.run || !this.activeDuel) return null;
    const state = this.activeDuel.getState();
    if (!state.winner) return null;

    const waveInfo = this.getCurrentWaveInfo();

    if (state.winner !== 'player') {
      const dpBonus = Math.max(25, this.run.wavesCleared * 35);
      this.run.lp = 0;
      this.run.dpEarned += dpBonus;
      this.run.status = 'gameover';

      this.meta.duelPoints += this.run.dpEarned;
      this.meta.bestWave = Math.max(this.meta.bestWave, this.run.wave);
      this.saveMeta();
      this.saveRun();
      return { outcome: 'defeat', run: this.run, dpBonus, waveInfo };
    }

    // Vitória! LP persiste exatamente como terminou (+350 apenas se tiver a relíquia Pulso de Recuperação)
    const recoveryBonus = this.run.relicIds.includes('recovery_pulse') ? 350 : 0;
    this.run.lp = Math.max(1, Math.min(this.run.maxLp, state.sides.player.lp + recoveryBonus));
    this.run.wavesCleared += 1;
    this.meta.totalWins += 1;
    this.meta.bestWave = Math.max(this.meta.bestWave, this.run.wave);

    const baseCoins =
      waveInfo.role === 'boss' ? 160 : waveInfo.role === 'miniboss' ? 95 : 45 + waveInfo.waveInBiome * 5;
    const coinsAwarded = this.run.relicIds.includes('coin_magnet') ? Math.round(baseCoins * 1.3) : baseCoins;
    const dpWave = waveInfo.role === 'boss' ? 120 : waveInfo.role === 'miniboss' ? 55 : 20;

    this.run.coins += coinsAwarded;
    this.run.dpEarned += dpWave;

    const initialRerollCost = this.run.relicIds.includes('reroll_coupon') ? 0 : 40;

    this.run.pendingReward = {
      waveCleared: this.run.wave,
      role: waveInfo.role,
      coinsAwarded,
      rerollCost: initialRerollCost,
      rerollsUsed: 0,
      choices: this.generateRewardChoices(waveInfo),
    };

    this.saveMeta();
    this.saveRun();
    return {
      outcome: 'victory',
      run: this.run,
      reward: this.run.pendingReward,
      waveInfo,
    };
  }

  generateRewardChoices(waveInfo, rerollOffset = 0) {
    const pool = this.apiService.getAllCards();
    const choices = [];
    const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

    // 1. Nova Carta 1
    const rareChance = waveInfo.role === 'boss' ? 0.9 : waveInfo.role === 'miniboss' ? 0.6 : 0.32;
    const card1Pool = pool.filter((c) => (Math.random() < rareChance ? c.rarity !== 'Common' : true));
    const card1 = pickRandom(card1Pool.length > 0 ? card1Pool : pool);
    if (card1) {
      choices.push({
        id: `rew_card1_${Date.now()}_${rerollOffset}`,
        kind: 'CARD',
        title: card1.name,
        subtitle: `Nova Carta · ${card1.rarity}`,
        cardId: card1.id,
        rarity: card1.rarity,
      });
    }

    // 2. Nova Carta 2
    const card2Pool = pool.filter(
      (c) => c.id !== card1?.id && (c.rarity === 'Ultra Rare' || c.frameType === 'spell' || c.frameType === 'trap'),
    );
    const card2 = pickRandom(card2Pool.length > 0 ? card2Pool : pool);
    if (card2) {
      choices.push({
        id: `rew_card2_${Date.now()}_${rerollOffset}`,
        kind: 'CARD',
        title: card2.name,
        subtitle: `Nova Carta · ${card2.rarity}`,
        cardId: card2.id,
        rarity: card2.rarity,
      });
    }

    // 3. Upgrade Permanente (+300 ATK; +400 ATK em Boss!)
    const deckMonsters = this.run.deck.filter((entry) => {
      const def = this.apiService.getCardById(entry.cardId);
      return def && def.frameType !== 'spell' && def.frameType !== 'trap';
    });
    const upgradeTarget = pickRandom(deckMonsters);
    if (upgradeTarget) {
      const targetDef = this.apiService.getCardById(upgradeTarget.cardId);
      const boost = waveInfo.role === 'boss' ? 400 : 300;
      choices.push({
        id: `rew_upg_${Date.now()}_${rerollOffset}`,
        kind: 'UPGRADE_ATK',
        title: `+${boost} ATK em ${targetDef?.name || 'Monstro'}`,
        subtitle: `Upgrade Permanente (atual +${upgradeTarget.bonusAtk} ATK)`,
        targetUid: upgradeTarget.uid,
        cardId: upgradeTarget.cardId,
        amount: boost,
      });
    }

    // 4. Relíquia Passiva (entre as 12 do catálogo!) ou Cura de LP
    const availableRelics = RELICS_CATALOG.filter((r) => !this.run.relicIds.includes(r.id));
    const offerRelic =
      availableRelics.length > 0 &&
      (waveInfo.role === 'miniboss' || waveInfo.role === 'boss' || this.run.lp >= this.run.maxLp * 0.8 || Math.random() < 0.55);

    if (offerRelic) {
      const relic = pickRandom(availableRelics);
      choices.push({
        id: `rew_relic_${Date.now()}_${rerollOffset}`,
        kind: 'RELIC',
        title: `${relic.icon} ${relic.name}`,
        subtitle: relic.desc,
        relicId: relic.id,
      });
    } else {
      const healAmount = waveInfo.role === 'boss' ? 1800 : 1200;
      choices.push({
        id: `rew_heal_${Date.now()}_${rerollOffset}`,
        kind: 'HEAL_LP',
        title: `Recuperar +${healAmount} LP`,
        subtitle: `LP atual: ${this.run.lp}/${this.run.maxLp} (LP persistente da run)`,
        amount: healAmount,
      });
    }

    if (this.run.lp < this.run.maxLp * 0.5 && !choices.some((c) => c.kind === 'HEAL_LP')) {
      choices.push({
        id: `rew_heal_emerg_${Date.now()}_${rerollOffset}`,
        kind: 'HEAL_LP',
        title: 'Kit de Emergência (+1200 LP)',
        subtitle: `LP crítico (${this.run.lp}/${this.run.maxLp}) — restaura vida persistente`,
        amount: 1200,
      });
    }

    return choices;
  }

  rerollRewards() {
    if (!this.run?.pendingReward) {
      return { ok: false, error: 'Nenhuma tela de recompensa ativa.' };
    }
    const cost = this.run.pendingReward.rerollCost;
    if (this.run.coins < cost) {
      return { ok: false, error: `Moedas insuficientes (precisa de ${cost}, saldo: ${this.run.coins}).` };
    }

    this.run.coins -= cost;
    this.run.pendingReward.rerollsUsed += 1;
    this.run.pendingReward.rerollCost = cost === 0 ? 40 : cost + 25;
    const waveInfo = getBiomeForWave(this.run.pendingReward.waveCleared);
    this.run.pendingReward.choices = this.generateRewardChoices(waveInfo, this.run.pendingReward.rerollsUsed);

    this.saveRun();
    return { ok: true, run: this.run, reward: this.run.pendingReward };
  }

  chooseReward(choiceId) {
    if (!this.run?.pendingReward) {
      return { ok: false, error: 'Nenhuma recompensa pendente.' };
    }
    const choice = this.run.pendingReward.choices.find((c) => c.id === choiceId);
    if (!choice) {
      return { ok: false, error: 'Opção de recompensa inválida.' };
    }

    if (choice.kind === 'CARD') {
      this.run.deck.push({
        uid: `c_${this.run.nextUid++}`,
        cardId: choice.cardId,
        bonusAtk: 0,
      });
    } else if (choice.kind === 'UPGRADE_ATK') {
      const target = this.run.deck.find((e) => e.uid === choice.targetUid);
      if (target) {
        target.bonusAtk += Number(choice.amount || 300);
      }
    } else if (choice.kind === 'HEAL_LP') {
      this.run.lp = Math.min(this.run.maxLp, this.run.lp + Number(choice.amount || 1000));
    } else if (choice.kind === 'RELIC') {
      if (!this.run.relicIds.includes(choice.relicId)) {
        this.run.relicIds.push(choice.relicId);
      }
    }

    this.run.pendingReward = null;
    this.run.wave += 1;
    this.activeDuel = null;
    this.saveRun();

    return { ok: true, run: this.run, nextWaveInfo: this.getCurrentWaveInfo() };
  }
}
