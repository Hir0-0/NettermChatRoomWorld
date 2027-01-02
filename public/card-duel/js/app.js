/**
 * Controlador Principal — Etapa 1 (Core + YGOPRODeck API + Loop PokéRogue).
 * Conecta YgoProDeckService, DuelEngine3x3 e PokeRogueRunManager à UI responsiva.
 */

import { BIOMES } from './data/biomes.js';
import { YgoProDeckService } from './services/ygoprodeck-api.js';
import { CardStudioStore } from './services/card-studio-store.js';
import {
  DP_BOOSTER_PACKS,
  DUELIST_AVATARS,
  PokeRogueRunManager,
  STAGE1_RELICS,
} from './engine/run-manager.js';
import {
  getAttributeVisual,
  playDuelEventsFx,
  renderDuelistAvatarSvg,
  renderMonsterHologramHtml,
} from './ui/hologram-fx.js';
import { openCardStudioModal } from './ui/card-studio-modal.js';

const FALLBACK_ART_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 306">' +
      '<rect width="210" height="306" rx="10" fill="#111824" stroke="#38bdf8" stroke-width="3"/>' +
      '<rect x="16" y="48" width="178" height="158" rx="6" fill="#1b2433"/>' +
      '<text x="105" y="134" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-size="14">CARD DUEL</text>' +
      '</svg>',
  );

const apiService = new YgoProDeckService();
const studioStore = new CardStudioStore({ apiService });
const runManager = new PokeRogueRunManager({ apiService });

const ui = {
  screen: 'home', // 'home' | 'duel' | 'gameover'
  speed: 1, // 1 ou 2
  view25d: true,
  selectedHandId: null,
  selectedFieldId: null,
  pendingAttackFromId: null,
  pendingTribute: null, // { instanceId, position, required, chosen: [] }
  inspectedCardId: null,
  inspectedInstance: null,
  newlySummonedKeys: new Set(),
  enemyBusy: false,
  apiSyncOffset: 0,
};

const $ = (id) => document.getElementById(id);

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, isError = false) {
  const host = $('toast-container');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `cd-toast${isError ? ' cd-toast--error' : ''}`;
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function applyBiomeTheme() {
  const info = runManager.getCurrentWaveInfo();
  const themeClass = info?.biome?.themeClass || 'biome-domino';
  document.body.className = `${themeClass}${ui.speed === 2 ? ' speed-2x' : ''}${ui.view25d ? '' : ' view-2d'}`;
}

function updateApiBadge() {
  const el = $('api-status-label');
  if (!el) return;
  const s = apiService.getStatus();
  const sourceLabel =
    s.source === 'api'
      ? 'YGOPRODeck API v7 online'
      : s.source === 'cache'
        ? 'Cache local (YGOPRODeck)'
        : 'Modo offline (24 cartas embutidas)';
  el.textContent = `${sourceLabel} · ${s.totalCards} cartas no pool`;
}

function updateRunBar() {
  const bar = $('run-bar');
  const btnDeck = $('btn-view-deck');
  const btnHome = $('btn-home');
  const run = runManager.run;

  if (!run || ui.screen === 'home') {
    bar.hidden = true;
    btnDeck.hidden = true;
    btnHome.hidden = true;
    return;
  }

  const info = runManager.getCurrentWaveInfo();
  bar.hidden = false;
  btnDeck.hidden = false;
  btnHome.hidden = false;
  btnDeck.textContent = `Meu Deck (${run.deck.length})`;

  $('hud-biome').textContent = info.biome.name;
  const roleTag = info.role === 'boss' ? ' · BOSS' : info.role === 'miniboss' ? ' · RIVAL' : '';
  $('hud-wave').textContent = `${info.waveInBiome} / 10 (Global #${info.globalWave}${roleTag})`;
  $('hud-lp').textContent = `${run.lp} / ${run.maxLp}`;
  $('hud-coins').textContent = `${run.coins} 🪙`;

  const relicsHost = $('hud-relics');
  relicsHost.innerHTML = run.relicIds
    .map((id) => {
      const r = STAGE1_RELICS.find((x) => x.id === id);
      if (!r) return '';
      return `<span class="cd-relic-badge" title="${escapeHtml(r.desc)}">${r.icon} ${escapeHtml(r.name)}</span>`;
    })
    .join('');
}

function inspectCard(cardId, instance = null) {
  ui.inspectedCardId = Number(cardId);
  ui.inspectedInstance = instance;
  renderInspector();
}

function renderInspector() {
  const host = $('card-inspector');
  if (!host) return;
  const card = ui.inspectedCardId ? apiService.getCardById(ui.inspectedCardId) : null;
  const logs = runManager.activeDuel ? runManager.activeDuel.getState().log : [];

  if (!card) {
    host.innerHTML = `
      <div class="cd-inspector__empty">
        <p>Passe o mouse ou clique em qualquer carta para ver detalhes completos, ATK/DEF, atributo e efeito.</p>
      </div>
    `;
    return;
  }

  const inst = ui.inspectedInstance;
  const curAtk = inst ? inst.currentAtk : card.atk;
  const curDef = inst ? inst.currentDef : card.def;
  const boosted = inst && card.atk !== undefined && inst.currentAtk > card.atk;
  const rarityCls = card.rarity === 'Ultra Rare' ? 'cd-tag--ultra' : card.rarity === 'Rare' ? 'cd-tag--rare' : '';

  host.innerHTML = `
    <div class="cd-inspector__art-frame">
      <img class="cd-inspector__art" src="${escapeHtml(card.imageSmall)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(card.name)}" />
    </div>
    <h2 class="cd-inspector__name">${escapeHtml(card.name)}</h2>
    <div class="cd-inspector__tags">
      <span class="cd-tag">${escapeHtml(card.type)}</span>
      ${card.attribute ? `<span class="cd-tag">${escapeHtml(card.attribute)}</span>` : ''}
      ${card.level ? `<span class="cd-tag">Nv ${card.level}</span>` : ''}
      <span class="cd-tag">${escapeHtml(card.race)}</span>
      <span class="cd-tag ${rarityCls}">${escapeHtml(card.rarity)}</span>
    </div>
    ${
      curAtk !== undefined
        ? `
      <div class="cd-inspector__stats">
        <span>ATK <span class="${boosted ? 'cd-stat-up' : ''}">${curAtk}</span>${inst?.permBonusAtk ? ` <small>(+${inst.permBonusAtk} perm)</small>` : ''}</span>
        <span>DEF ${curDef ?? 0}</span>
      </div>
    `
        : ''
    }
    <div class="cd-inspector__desc">${escapeHtml(card.desc || 'Sem efeito adicional.')}</div>
    ${
      logs.length > 0
        ? `
      <div class="cd-inspector__log">
        <div class="cd-label" style="margin-bottom:6px;">LOG DE COMBATE</div>
        <div class="cd-log-list">
          ${logs
            .slice(-14)
            .reverse()
            .map((line) => `<div>› ${escapeHtml(line)}</div>`)
            .join('')}
        </div>
      </div>
    `
        : ''
    }
  `;
}

/* ================= RENDER: MENU INICIAL ================= */
function renderHome() {
  const savedRun = runManager.loadSavedRun();
  const meta = runManager.meta;
  const activeAvatar = runManager.getSelectedAvatar();

  $('main-stage').innerHTML = `
    <div class="cd-home">
      <section class="cd-hero">
        <h2>Loop Roguelite 3×3 Estilo PokéRogue</h2>
        <p>
          Enfrente ondas consecutivas em 4 biomas clássicos com <strong>${4000 + (activeAvatar.bonusMaxLp || 0)} LP persistentes</strong>.
          A vida não restaura totalmente entre duelos — gerencie seu deck, colete 12 Relíquias Passivas,
          gaste Duel Points em Boosters e desbloqueie Avatares com habilidades exclusivas.
        </p>
        <div class="cd-hero__actions">
          <button type="button" class="cd-btn cd-btn--primary" id="btn-new-run">▶ Iniciar Nova Run (${escapeHtml(activeAvatar.name)})</button>
          ${
            savedRun
              ? `<button type="button" class="cd-btn cd-btn--success" id="btn-continue-run">↻ Continuar Run (Onda ${savedRun.wave} · ${savedRun.lp} LP)</button>`
              : ''
          }
          <button type="button" class="cd-btn cd-btn--warning" id="btn-open-dp-shop">✨ Loja de Boosters (${meta.duelPoints} DP)</button>
          <button type="button" class="cd-btn" id="btn-home-studio">🎨 Card Studio (${studioStore.listCards().length})</button>
        </div>
      </section>

      <section class="cd-meta-strip">
        <div class="cd-stat-card">
          <span class="cd-label">DUEL POINTS (DP)</span>
          <strong>${meta.duelPoints}</strong>
        </div>
        <div class="cd-stat-card">
          <span class="cd-label">MELHOR ONDA</span>
          <strong>#${meta.bestWave}</strong>
        </div>
        <div class="cd-stat-card">
          <span class="cd-label">VITÓRIAS · BOOSTERS</span>
          <strong>${meta.totalWins} · ${meta.boostersOpened}</strong>
        </div>
        <div class="cd-stat-card">
          <span class="cd-label">CARTAS INICIAIS EXTRAS</span>
          <strong>${meta.equippedStarterCardIds.length} / 3</strong>
        </div>
      </section>

      <section>
        <div class="cd-label" style="margin-bottom:8px;">AVATARES &amp; PASSIVAS INICIAIS (DESBLOQUEIE COM DP)</div>
        <div class="cd-avatar-grid">
          ${DUELIST_AVATARS.map((av) => {
            const unlocked = meta.unlockedAvatarIds.includes(av.id);
            const selected = meta.selectedAvatarId === av.id;
            return `
              <article class="cd-avatar-card ${selected ? 'is-selected' : ''}" style="--av-color:${av.color};">
                <div class="cd-avatar-card__head">
                  <div class="cd-avatar-card__thumb">${renderDuelistAvatarSvg({ side: 'player', role: 'common', color: av.color })}</div>
                  <div>
                    <strong style="color:${av.color};">${escapeHtml(av.name)}</strong>
                    <div class="cd-combatant-sub">${escapeHtml(av.title)}</div>
                  </div>
                </div>
                <div class="cd-combatant-sub"><strong>${escapeHtml(av.passiveTitle)}:</strong> ${escapeHtml(av.passiveDesc)}</div>
                <button
                  type="button"
                  class="cd-btn ${selected ? 'cd-btn--success' : unlocked ? 'cd-btn--primary' : 'cd-btn--warning'} cd-btn--sm"
                  style="margin-top:auto;"
                  data-avatar-action="${escapeHtml(av.id)}"
                  ${selected ? 'disabled' : !unlocked && meta.duelPoints < av.costDp ? 'disabled' : ''}
                >
                  ${selected ? '✓ Equipado' : unlocked ? 'Selecionar Avatar' : `Desbloquear (${av.costDp} DP)`}
                </button>
              </article>
            `;
          }).join('')}
        </div>
      </section>

      <section>
        <div class="cd-label" style="margin-bottom:8px;">BIOMAS DA CAMPANHA (10 ONDAS CADA)</div>
        <div class="cd-biome-grid">
          ${BIOMES.map(
            (b, i) => `
            <article class="cd-biome-card">
              <span class="cd-label">BIOMA ${i + 1} · ONDAS ${i * 10 + 1}–${(i + 1) * 10}</span>
              <div class="cd-biome-card__name" style="color:${b.accent};">${escapeHtml(b.name)}</div>
              <p class="cd-biome-card__desc">${escapeHtml(b.subtitle)}</p>
              <div class="cd-combatant-sub" style="margin-top:auto;">Boss: <strong>${escapeHtml(b.boss.name)}</strong></div>
            </article>
          `,
          ).join('')}
        </div>
      </section>
    </div>
  `;

  $('btn-new-run')?.addEventListener('click', () => {
    runManager.startNewRun();
    beginCurrentWave();
  });

  $('btn-continue-run')?.addEventListener('click', () => {
    if (runManager.run?.pendingReward) {
      ui.screen = 'duel';
      render();
      openRewardModal();
    } else {
      beginCurrentWave();
    }
  });

  $('btn-open-dp-shop')?.addEventListener('click', () => openMetaShopModal());
  $('btn-home-studio')?.addEventListener('click', () => openStudio());

  $('main-stage').querySelectorAll('[data-avatar-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const avId = btn.dataset.avatarAction;
      const isUnlocked = runManager.meta.unlockedAvatarIds.includes(avId);
      const res = isUnlocked ? runManager.selectAvatar(avId) : runManager.unlockAvatar(avId);
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      toast(isUnlocked ? `Avatar ${res.avatar.name} equipado!` : `🎉 Avatar ${res.avatar.name} desbloqueado e equipado!`);
      renderHome();
    });
  });
}

/* ================= RENDER: ARENA 3x3 ================= */
function beginCurrentWave() {
  clearSelection();
  const started = runManager.startWaveDuel();
  if (!started.ok) {
    toast(started.error, true);
    return;
  }
  ui.screen = 'duel';
  applyBiomeTheme();
  const firstHandCard = started.duelState.sides.player.hand[0];
  if (firstHandCard) inspectCard(firstHandCard.cardId, firstHandCard);
  render();
}

function clearSelection() {
  ui.selectedHandId = null;
  ui.selectedFieldId = null;
  ui.pendingAttackFromId = null;
  ui.pendingTribute = null;
}

function renderDuelArena() {
  const duel = runManager.activeDuel;
  const waveInfo = runManager.getCurrentWaveInfo();
  if (!duel || !waveInfo) {
    renderHome();
    return;
  }

  const s = duel.getState();
  const p = s.sides.player;
  const e = s.sides.enemy;
  const isPlayerTurn = s.activePlayer === 'player' && !s.winner && !ui.enemyBusy;

  const renderMonsterSlotContent = (mon, side, slotIdx) => {
    if (!mon) return '<span class="cd-label" style="opacity:.45;">MONSTRO</span>';
    const def = apiService.getCardById(mon.cardId);
    const hide = side === 'enemy' && mon.faceDown;
    const isDef = mon.position === 'DEF' || mon.position === 'SET_DEF';

    if (hide) {
      return `<div class="cd-board-card ${isDef ? 'is-def' : ''}"><div class="cd-card-back">SET</div></div>`;
    }
    const isNew = ui.newlySummonedKeys.has(`${side}:${slotIdx}`);
    const holoHtml = renderMonsterHologramHtml({
      mon,
      cardDef: def,
      isNewSummon: isNew,
      fallbackSvg: FALLBACK_ART_SVG,
    });
    return `
      ${holoHtml}
      <div class="cd-board-card ${isDef ? 'is-def' : ''}" data-inspect-id="${mon.cardId}" data-inspect-inst="${escapeHtml(mon.instanceId)}">
        <img src="${escapeHtml(def?.imageSmall || FALLBACK_ART_SVG)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(def?.name || mon.cardId)}" />
        <div class="cd-board-card__stats">${mon.currentAtk}/${mon.currentDef}</div>
      </div>
    `;
  };

  const renderStCard = (stCard, side) => {
    if (!stCard) return '<span class="cd-label" style="opacity:.4;">S/T</span>';
    const def = apiService.getCardById(stCard.cardId);
    if (side === 'enemy' && stCard.faceDown) {
      return `<div class="cd-board-card cd-board-card--st"><div class="cd-card-back">TRAP</div></div>`;
    }
    return `
      <div class="cd-board-card cd-board-card--st" data-inspect-id="${stCard.cardId}">
        <img src="${escapeHtml(def?.imageSmall || FALLBACK_ART_SVG)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(def?.name || 'S/T')}" />
      </div>
    `;
  };

  const enemyStHtml = e.spellTrapZones
    .map((c) => `<div class="cd-slot cd-slot--st">${renderStCard(c, 'enemy')}</div>`)
    .join('');

  const enemyMonHtml = e.monsterZones
    .map((m, idx) => {
      const isTarget = Boolean(ui.pendingAttackFromId && m);
      const def = m && !m.faceDown ? apiService.getCardById(m.cardId) : null;
      const attr = def ? getAttributeVisual(def.attribute) : null;
      const styleAttr = attr ? `style="--holo-color:${attr.color};"` : '';
      return `<div class="cd-slot ${isTarget ? 'is-target' : ''} ${attr ? 'has-holo' : ''}" data-slot-side="enemy" data-slot-idx="${idx}" ${styleAttr} ${m ? `data-enemy-mon="${escapeHtml(m.instanceId)}"` : ''}>${renderMonsterSlotContent(m, 'enemy', idx)}</div>`;
    })
    .join('');

  const playerMonHtml = p.monsterZones
    .map((m, idx) => {
      const isSel = Boolean(m && (ui.selectedFieldId === m.instanceId || ui.pendingAttackFromId === m.instanceId));
      const isTribChosen = Boolean(m && ui.pendingTribute?.chosen.includes(m.instanceId));
      const isTribCand = Boolean(m && ui.pendingTribute && !isTribChosen);
      const def = m && !m.faceDown ? apiService.getCardById(m.cardId) : null;
      const attr = def ? getAttributeVisual(def.attribute) : null;
      const styleAttr = attr ? `style="--holo-color:${attr.color};"` : '';
      return `<div class="cd-slot ${isSel || isTribChosen ? 'is-selected' : ''} ${isTribCand ? 'is-target' : ''} ${attr ? 'has-holo' : ''}" data-slot-side="player" data-slot-idx="${idx}" ${styleAttr} ${m ? `data-player-mon="${escapeHtml(m.instanceId)}"` : ''}>${renderMonsterSlotContent(m, 'player', idx)}</div>`;
    })
    .join('');

  const playerStHtml = p.spellTrapZones
    .map((c) => `<div class="cd-slot cd-slot--st">${renderStCard(c, 'player')}</div>`)
    .join('');

  const phases = ['DRAW', 'MAIN', 'BATTLE', 'END'];
  const actionBarHtml = renderActionBar(s);
  const playerHoloColor = runManager.run?.avatarColor || runManager.getSelectedAvatar().color || '#38bdf8';
  const enemyHoloColor =
    waveInfo.role === 'boss' ? '#ef4444' : waveInfo.role === 'miniboss' ? '#f59e0b' : waveInfo.biome.accent;

  $('main-stage').innerHTML = `
    <div class="cd-arena cd-arena--fx" id="cd-arena-root">
      <div class="cd-float-layer" id="cd-float-layer"></div>

      <!-- Barra do Oponente -->
      <div class="cd-combatant-bar">
        <div class="cd-combatant-info">
          <strong>${escapeHtml(e.name)}</strong>
          <span class="cd-tag" style="margin-left:6px;">${escapeHtml(waveInfo.opponent.title)}</span>
          <div class="cd-combatant-sub">"${escapeHtml(waveInfo.opponent.quote)}"${waveInfo.passive ? ` · <strong>${escapeHtml(waveInfo.passive.name)}:</strong> ${escapeHtml(waveInfo.passive.desc)}` : ''}</div>
        </div>
        <div class="cd-lp-block">
          <div class="cd-lp-num ${e.lp <= e.maxLp * 0.3 ? 'is-low' : ''}">${e.lp} LP</div>
          <div class="cd-lp-bar"><div class="cd-lp-bar__fill" style="width:${Math.round((e.lp / Math.max(1, e.maxLp)) * 100)}%"></div></div>
          <div class="cd-combatant-sub">Mão: ${e.hand.length} · Deck: ${e.deckCount}</div>
        </div>
      </div>

      <!-- Palco 2.5D: Avatar Jogador | Tabuleiro Inclinado | Avatar Oponente -->
      <div class="cd-stage-25d">
        <div class="cd-holo-duelist" data-holo-duelist="player" style="--duelist-color:${playerHoloColor};--duelist-glow:rgba(56,189,248,0.3);">
          <div class="cd-holo-duelist__pod">
            <div class="cd-holo-duelist__beam"></div>
            <div class="cd-holo-duelist__figure">${renderDuelistAvatarSvg({ side: 'player', role: 'common', color: playerHoloColor })}</div>
            <div class="cd-holo-duelist__base"></div>
          </div>
          <div class="cd-holo-duelist__label">${escapeHtml(p.name)}</div>
        </div>

        <div class="cd-board-perspective">
          <div class="cd-board">
            <div class="cd-row">
              <div class="cd-slot cd-slot--pile">GY<br/><strong>${e.gy.length}</strong></div>
              ${enemyStHtml}
              <div class="cd-slot cd-slot--pile">DECK<br/><strong>${e.deckCount}</strong></div>
            </div>

            <div class="cd-row">
              <div class="cd-slot cd-slot--pile">ONDA<br/><strong>#${waveInfo.globalWave}</strong></div>
              ${enemyMonHtml}
              <div class="cd-slot cd-slot--pile">MÃO<br/><strong>${e.hand.length}</strong></div>
            </div>

            <!-- Faixa Central de Fases -->
            <div class="cd-phase-bar">
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                <span class="cd-label">TURNO ${s.turn} · ${s.activePlayer === 'player' ? 'SEU TURNO' : 'OPONENTE'}</span>
                <div class="cd-phases">
                  ${phases.map((ph) => `<span class="cd-phase-step ${s.phase === ph ? 'is-active' : ''}">${ph}</span>`).join('')}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${
                  isPlayerTurn
                    ? `
                  <button type="button" class="cd-btn cd-btn--primary cd-btn--sm" id="btn-next-phase">
                    ${s.phase === 'MAIN' && s.turn > 1 ? '⚔ Ir para Battle (Space)' : 'Avançar Fase (Space)'}
                  </button>
                  <button type="button" class="cd-btn cd-btn--warning cd-btn--sm" id="btn-end-turn">Encerrar Turno (E)</button>
                `
                    : ui.enemyBusy
                      ? '<span class="cd-label">Oponente jogando...</span>'
                      : ''
                }
              </div>
            </div>

            <div class="cd-row">
              <div class="cd-slot cd-slot--pile">INVOC.<br/><strong>${p.normalSummonsLeft}</strong></div>
              ${playerMonHtml}
              <div class="cd-slot cd-slot--pile">GY<br/><strong>${p.gy.length}</strong></div>
            </div>

            <div class="cd-row">
              <div class="cd-slot cd-slot--pile">ESC.<br/><strong>${p.shield}</strong></div>
              ${playerStHtml}
              <div class="cd-slot cd-slot--pile">DECK<br/><strong>${p.deckCount}</strong></div>
            </div>
          </div>
        </div>

        <div class="cd-holo-duelist" data-holo-duelist="enemy" style="--duelist-color:${enemyHoloColor};--duelist-glow:${waveInfo.role === 'boss' ? 'rgba(239,68,68,0.34)' : 'rgba(245,158,11,0.3)'};">
          <div class="cd-holo-duelist__pod">
            <div class="cd-holo-duelist__beam"></div>
            <div class="cd-holo-duelist__figure">${renderDuelistAvatarSvg({ side: 'enemy', role: waveInfo.role, color: enemyHoloColor })}</div>
            <div class="cd-holo-duelist__base"></div>
          </div>
          <div class="cd-holo-duelist__label">${escapeHtml(e.name)}</div>
        </div>
      </div>

      <!-- Barra Contextual de Ações -->
      <div class="cd-action-bar">${actionBarHtml}</div>

      <!-- Mão do Jogador -->
      <div class="cd-hand">
        ${p.hand
          .map((hc) => {
            const def = apiService.getCardById(hc.cardId);
            const isSel = ui.selectedHandId === hc.instanceId;
            return `
              <div class="cd-hand-card ${isSel ? 'is-selected' : ''}" data-hand-card="${escapeHtml(hc.instanceId)}" data-inspect-id="${hc.cardId}" data-inspect-inst="${escapeHtml(hc.instanceId)}">
                <img src="${escapeHtml(def?.imageSmall || FALLBACK_ART_SVG)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(def?.name || hc.cardId)}" />
                <div class="cd-hand-card__foot">${escapeHtml(def?.name || `#${hc.cardId}`)}</div>
              </div>
            `;
          })
          .join('')}
      </div>

      <!-- Barra do Jogador -->
      <div class="cd-combatant-bar">
        <div class="cd-combatant-info">
          <strong>${escapeHtml(p.name)}</strong>
          ${p.shield > 0 ? `<span class="cd-tag cd-tag--rare" style="margin-left:6px;">🛡 Escudo +${p.shield}</span>` : ''}
          <div class="cd-combatant-sub">LP persistente da Run · Atalhos: Space (fase) · E (encerrar turno)</div>
        </div>
        <div class="cd-lp-block">
          <div class="cd-lp-num ${p.lp <= 1200 ? 'is-low' : ''}">${p.lp} LP</div>
          <div class="cd-lp-bar"><div class="cd-lp-bar__fill" style="width:${Math.round((p.lp / Math.max(1, p.maxLp)) * 100)}%"></div></div>
        </div>
      </div>
    </div>
  `;

  bindDuelEvents();
}

function renderActionBar(s) {
  if (s.winner) {
    return `
      <strong style="color:${s.winner === 'player' ? 'var(--success)' : 'var(--danger)'};">${escapeHtml(s.winReason)}</strong>
      <button type="button" class="cd-btn cd-btn--primary cd-btn--sm" id="btn-post-duel">
        ${s.winner === 'player' ? 'Escolher Recompensa →' : 'Ver Resumo da Run →'}
      </button>
    `;
  }
  if (s.activePlayer !== 'player' || ui.enemyBusy) {
    return '<span>Turno do oponente em andamento...</span>';
  }

  const p = s.sides.player;
  const e = s.sides.enemy;

  if (ui.pendingTribute) {
    const falta = ui.pendingTribute.required - ui.pendingTribute.chosen.length;
    return `
      <span style="color:var(--warning);">Selecione ${falta} tributo(s) clicando em seus monstros no campo (${ui.pendingTribute.chosen.length}/${ui.pendingTribute.required}).</span>
      <button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="btn-cancel-action">Cancelar</button>
    `;
  }

  if (ui.pendingAttackFromId) {
    return `
      <span style="color:var(--danger);">Clique em um monstro do oponente destacado em vermelho para atacar!</span>
      <button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="btn-cancel-action">Cancelar</button>
    `;
  }

  if (ui.selectedHandId) {
    const card = p.hand.find((c) => c.instanceId === ui.selectedHandId);
    const def = card ? apiService.getCardById(card.cardId) : null;
    if (card && def && s.phase === 'MAIN') {
      const btns = [];
      if (def.frameType === 'spell') {
        btns.push(`<button type="button" class="cd-btn cd-btn--primary cd-btn--sm" data-do-spell="${escapeHtml(card.instanceId)}">✨ Ativar ${escapeHtml(def.name)}</button>`);
        btns.push(`<button type="button" class="cd-btn cd-btn--sm" data-do-setst="${escapeHtml(card.instanceId)}">Baixar S/T</button>`);
      } else if (def.frameType === 'trap') {
        btns.push(`<button type="button" class="cd-btn cd-btn--warning cd-btn--sm" data-do-setst="${escapeHtml(card.instanceId)}">⚡ Baixar Armadilha (${escapeHtml(def.name)})</button>`);
      } else if (p.normalSummonsLeft > 0) {
        const req = runManager.activeDuel.getRequiredTributes(def.id);
        const tribTxt = req > 0 ? ` (${req} trib.)` : '';
        btns.push(`<button type="button" class="cd-btn cd-btn--success cd-btn--sm" data-do-summon="${escapeHtml(card.instanceId)}" data-pos="ATK">⚔ Invocar ATK${tribTxt}</button>`);
        btns.push(`<button type="button" class="cd-btn cd-btn--sm" data-do-summon="${escapeHtml(card.instanceId)}" data-pos="SET_DEF">🛡 Baixar DEF${tribTxt}</button>`);
      }
      if (btns.length > 0) {
        return `${btns.join('')}<button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="btn-cancel-action">Cancelar</button>`;
      }
    }
  }

  if (ui.selectedFieldId) {
    const mon = p.monsterZones.find((m) => m?.instanceId === ui.selectedFieldId);
    if (mon) {
      const btns = [];
      if (s.phase === 'BATTLE' && s.turn > 1 && !mon.faceDown && mon.position === 'ATK' && !mon.hasAttacked) {
        const enemyHasMon = e.monsterZones.some(Boolean);
        btns.push(
          `<button type="button" class="cd-btn cd-btn--danger cd-btn--sm" data-do-attack="${escapeHtml(mon.instanceId)}">⚔ ${enemyHasMon ? 'Atacar Monstro' : 'ATAQUE DIRETO!'}</button>`,
        );
      }
      if (s.phase === 'MAIN' && mon.summonedTurn < s.turn) {
        btns.push(`<button type="button" class="cd-btn cd-btn--sm" data-do-pos="${escapeHtml(mon.instanceId)}">↔ Trocar Posição</button>`);
      }
      if (btns.length > 0) {
        return `${btns.join('')}<button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="btn-cancel-action">Cancelar</button>`;
      }
    }
  }

  return `<span>Clique em uma carta na mão ou no campo para agir (${s.phase === 'MAIN' ? 'Invoque, ative Magias ou baixe Armadilhas' : 'Selecione um monstro em ATK para atacar'}).</span>`;
}

function bindDuelEvents() {
  const stage = $('main-stage');
  if (!stage) return;

  // Hover de inspeção
  stage.querySelectorAll('[data-inspect-id]').forEach((el) => {
    el.addEventListener('mouseenter', () => {
      const cid = Number(el.dataset.inspectId);
      const instId = el.dataset.inspectInst;
      const s = runManager.activeDuel?.getState();
      let inst = null;
      if (instId && s) {
        inst =
          s.sides.player.hand.find((c) => c.instanceId === instId) ||
          s.sides.player.monsterZones.find((c) => c?.instanceId === instId) ||
          s.sides.enemy.monsterZones.find((c) => c?.instanceId === instId) ||
          null;
      }
      inspectCard(cid, inst);
    });
  });

  // Seleção de carta na mão
  stage.querySelectorAll('[data-hand-card]').forEach((el) => {
    el.addEventListener('click', () => {
      clearSelection();
      ui.selectedHandId = el.dataset.handCard;
      renderDuelArena();
    });
  });

  // Seleção de monstro aliado (ou escolha de tributo)
  stage.querySelectorAll('[data-player-mon]').forEach((el) => {
    el.addEventListener('click', () => {
      const instId = el.dataset.playerMon;
      if (ui.pendingTribute) {
        if (!ui.pendingTribute.chosen.includes(instId)) {
          ui.pendingTribute.chosen.push(instId);
          if (ui.pendingTribute.chosen.length >= ui.pendingTribute.required) {
            const pt = ui.pendingTribute;
            executePlayerAction(() =>
              runManager.activeDuel.summonMonster('player', pt.instanceId, {
                position: pt.position,
                tributeIds: pt.chosen,
              }),
            );
            return;
          }
        }
        renderDuelArena();
        return;
      }
      clearSelection();
      ui.selectedFieldId = instId;
      renderDuelArena();
    });
  });

  // Alvo inimigo no ataque
  stage.querySelectorAll('[data-enemy-mon]').forEach((el) => {
    el.addEventListener('click', () => {
      if (!ui.pendingAttackFromId) return;
      const attackerId = ui.pendingAttackFromId;
      const targetId = el.dataset.enemyMon;
      executePlayerAction(() => runManager.activeDuel.declareAttack('player', attackerId, targetId));
    });
  });

  // Ações da barra contextual
  stage.querySelectorAll('[data-do-summon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const instId = btn.dataset.doSummon;
      const pos = btn.dataset.pos === 'SET_DEF' ? 'SET_DEF' : 'ATK';
      const handCard = runManager.activeDuel.getState().sides.player.hand.find((c) => c.instanceId === instId);
      const req = handCard ? runManager.activeDuel.getRequiredTributes(handCard.cardId) : 0;
      if (req > 0) {
        ui.pendingTribute = { instanceId: instId, position: pos, required: req, chosen: [] };
        renderDuelArena();
        return;
      }
      executePlayerAction(() => runManager.activeDuel.summonMonster('player', instId, { position: pos }));
    });
  });

  stage.querySelectorAll('[data-do-spell]').forEach((btn) => {
    btn.addEventListener('click', () => {
      executePlayerAction(() => runManager.activeDuel.activateSpell('player', btn.dataset.doSpell));
    });
  });

  stage.querySelectorAll('[data-do-setst]').forEach((btn) => {
    btn.addEventListener('click', () => {
      executePlayerAction(() => runManager.activeDuel.setSpellTrap('player', btn.dataset.doSetst));
    });
  });

  stage.querySelectorAll('[data-do-pos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      executePlayerAction(() => runManager.activeDuel.changePosition('player', btn.dataset.doPos));
    });
  });

  stage.querySelectorAll('[data-do-attack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const attackerId = btn.dataset.doAttack;
      const enemyHasMon = runManager.activeDuel.getState().sides.enemy.monsterZones.some(Boolean);
      if (!enemyHasMon) {
        executePlayerAction(() => runManager.activeDuel.declareAttack('player', attackerId, null));
        return;
      }
      ui.pendingAttackFromId = attackerId;
      renderDuelArena();
    });
  });

  stage.querySelector('#btn-next-phase')?.addEventListener('click', () => {
    executePlayerAction(() => runManager.activeDuel.advancePhase('player'));
  });

  stage.querySelector('#btn-end-turn')?.addEventListener('click', () => {
    executePlayerAction(() => runManager.activeDuel.endTurn('player'));
  });

  stage.querySelector('#btn-cancel-action')?.addEventListener('click', () => {
    clearSelection();
    renderDuelArena();
  });

  stage.querySelector('#btn-post-duel')?.addEventListener('click', () => {
    handleDuelFinished();
  });
}

function applyEventsAndRender(events) {
  ui.newlySummonedKeys.clear();
  for (const ev of events || []) {
    if (ev.kind === 'SUMMON' && !ev.faceDown) {
      ui.newlySummonedKeys.add(`${ev.side}:${ev.slot}`);
    }
  }
  render();
  const arenaEl = $('cd-arena-root');
  if (arenaEl && events?.length) {
    playDuelEventsFx({
      arenaEl,
      events,
      speed: ui.speed,
      cardLookup: (id) => apiService.getCardById(id),
      fallbackSvg: FALLBACK_ART_SVG,
    });
  }
  ui.newlySummonedKeys.clear();
}

function executePlayerAction(fn) {
  if (!runManager.activeDuel) return;
  const res = fn();
  if (!res.ok) {
    toast(res.error || 'Ação inválida.', true);
    return;
  }
  clearSelection();
  applyEventsAndRender(res.events || []);

  if (res.state.winner) {
    setTimeout(() => handleDuelFinished(), ui.speed === 2 ? 320 : 650);
    return;
  }

  if (res.state.activePlayer === 'enemy') {
    scheduleEnemyTurn();
  }
}

function scheduleEnemyTurn() {
  ui.enemyBusy = true;
  renderDuelArena();
  const delay = ui.speed === 2 ? 220 : 540;
  setTimeout(() => {
    if (!runManager.activeDuel) {
      ui.enemyBusy = false;
      return;
    }
    const after = runManager.activeDuel.runEnemyTurn();
    const enemyEvents = runManager.activeDuel.consumeEvents();
    ui.enemyBusy = false;
    applyEventsAndRender(enemyEvents);
    if (after.winner) {
      setTimeout(() => handleDuelFinished(), ui.speed === 2 ? 320 : 650);
    }
  }, delay);
}

function handleDuelFinished() {
  const settled = runManager.settleCurrentDuel();
  if (!settled) return;

  if (settled.outcome === 'victory') {
    updateRunBar();
    openRewardModal();
  } else {
    ui.screen = 'gameover';
    render();
  }
}

/* ================= MODAL DE RECOMPENSA PÓS-DUELO ================= */
function openRewardModal() {
  const run = runManager.run;
  const reward = run?.pendingReward;
  if (!reward) return;

  const overlay = $('modal-overlay');
  const box = $('modal-content');
  overlay.hidden = false;

  box.innerHTML = `
    <div class="cd-modal__head">
      <div>
        <span class="cd-label">VITÓRIA NA ONDA #${reward.waveCleared} · +${reward.coinsAwarded} MOEDAS</span>
        <h3>Escolha sua Recompensa Pós-Duelo</h3>
        <div class="cd-combatant-sub">LP Persistente restante: <strong>${run.lp}/${run.maxLp}</strong> · Saldo: <strong>${run.coins} 🪙</strong></div>
      </div>
      <button type="button" class="cd-btn cd-btn--warning" id="btn-reroll-reward" ${run.coins < reward.rerollCost ? 'disabled' : ''}>
        ↻ Re-roll (${reward.rerollCost} 🪙)
      </button>
    </div>

    <div class="cd-reward-grid">
      ${reward.choices
        .map((ch) => {
          const card = ch.cardId ? apiService.getCardById(ch.cardId) : null;
          const visual = card
            ? `<img class="cd-reward-card__img" src="${escapeHtml(card.imageSmall)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(card.name)}" />`
            : `<div class="cd-reward-card__icon">${ch.kind === 'HEAL_LP' ? '✚' : '★'}</div>`;
          return `
            <article class="cd-reward-card" data-pick-reward="${escapeHtml(ch.id)}" ${ch.cardId ? `data-modal-inspect="${ch.cardId}"` : ''}>
              ${visual}
              <strong>${escapeHtml(ch.title)}</strong>
              <div class="cd-combatant-sub">${escapeHtml(ch.subtitle)}</div>
              <button type="button" class="cd-btn cd-btn--primary cd-btn--sm" style="margin-top:auto;">Escolher</button>
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  box.querySelectorAll('[data-modal-inspect]').forEach((el) => {
    el.addEventListener('mouseenter', () => inspectCard(Number(el.dataset.modalInspect)));
  });

  box.querySelectorAll('[data-pick-reward]').forEach((el) => {
    el.addEventListener('click', () => {
      const res = runManager.chooseReward(el.dataset.pickReward);
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      overlay.hidden = true;
      toast(`Avançando para a Onda #${res.run.wave} (${res.nextWaveInfo.biome.name})!`);
      beginCurrentWave();
    });
  });

  box.querySelector('#btn-reroll-reward')?.addEventListener('click', () => {
    const res = runManager.rerollRewards();
    if (!res.ok) {
      toast(res.error, true);
      return;
    }
    updateRunBar();
    openRewardModal();
  });
}

function openStudio() {
  openCardStudioModal({
    overlayEl: $('modal-overlay'),
    boxEl: $('modal-content'),
    studioStore,
    runManager,
    fallbackSvg: FALLBACK_ART_SVG,
    toast,
    onChanged: () => render(),
    onInspect: (id) => inspectCard(id),
  });
}

function openDeckModal() {
  const run = runManager.run;
  if (!run) return;
  const overlay = $('modal-overlay');
  const box = $('modal-content');
  overlay.hidden = false;

  box.innerHTML = `
    <div class="cd-modal__head">
      <div>
        <span class="cd-label">DECK PERSISTENTE DA RUN</span>
        <h3>Meu Deck (${run.deck.length} cartas)</h3>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        <button type="button" class="cd-btn cd-btn--primary cd-btn--sm" id="btn-deck-open-studio">🎨 Card Studio</button>
        <button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="btn-close-modal">Fechar</button>
      </div>
    </div>
    <div class="cd-deck-grid">
      ${run.deck
        .map((entry) => {
          const card = apiService.getCardById(entry.cardId);
          return `
            <div class="cd-deck-item" data-modal-inspect="${entry.cardId}">
              <img src="${escapeHtml(card?.imageSmall || FALLBACK_ART_SVG)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(card?.name || entry.cardId)}" />
              <div class="cd-deck-item__meta">
                <div>${escapeHtml(card?.name || `#${entry.cardId}`)}</div>
                ${entry.bonusAtk > 0 ? `<div class="cd-stat-up">+${entry.bonusAtk} ATK perm</div>` : ''}
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  box.querySelectorAll('[data-modal-inspect]').forEach((el) => {
    el.addEventListener('mouseenter', () => inspectCard(Number(el.dataset.modalInspect)));
    el.addEventListener('click', () => inspectCard(Number(el.dataset.modalInspect)));
  });

  box.querySelector('#btn-deck-open-studio')?.addEventListener('click', () => openStudio());

  box.querySelector('#btn-close-modal')?.addEventListener('click', () => {
    overlay.hidden = true;
  });
}

function openMetaShopModal(lastPull = null) {
  const overlay = $('modal-overlay');
  const box = $('modal-content');
  const meta = runManager.meta;
  overlay.hidden = false;

  box.innerHTML = `
    <div class="cd-modal__head">
      <div>
        <span class="cd-label">META-PROGRESSÃO · DUEL POINTS (DP)</span>
        <h3>✨ Loja de Boosters &amp; Cartas Iniciais (${meta.duelPoints} DP)</h3>
        <div class="cd-combatant-sub">Abra Boosters para desbloquear cartas permanentes e equipe até 3 delas no seu deck inicial!</div>
      </div>
      <button type="button" class="cd-btn cd-btn--ghost" id="btn-close-modal">Fechar</button>
    </div>

    <div class="cd-reward-grid">
      ${DP_BOOSTER_PACKS.map(
        (pk) => `
        <article class="cd-reward-card" style="border-color:${pk.accent};">
          <span class="cd-label" style="color:${pk.accent};">${pk.guaranteedUltra ? 'ULTRA GARANTIDA' : '3 CARTAS'}</span>
          <strong>${escapeHtml(pk.name)}</strong>
          <div class="cd-combatant-sub">${escapeHtml(pk.desc)}</div>
          <button
            type="button"
            class="cd-btn cd-btn--primary cd-btn--sm"
            style="margin-top:auto;"
            data-buy-dp-pack="${escapeHtml(pk.id)}"
            ${meta.duelPoints < pk.costDp ? 'disabled' : ''}
          >
            Abrir (${pk.costDp} DP)
          </button>
        </article>
      `,
      ).join('')}
    </div>

    ${
      lastPull
        ? `
      <div style="padding:12px;border-radius:8px;background:var(--bg-slot);border:1px solid var(--warning);">
        <div class="cd-label" style="color:var(--warning);margin-bottom:8px;">✨ CARTAS REVELADAS — ${escapeHtml(lastPull.pack.name)}</div>
        <div class="cd-reward-grid">
          ${lastPull.pulled
            .map(
              (item) => `
            <div class="cd-reward-card" data-modal-inspect="${item.card.id}">
              <img class="cd-reward-card__img" src="${escapeHtml(item.card.imageSmall)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(item.card.name)}" />
              <strong>${escapeHtml(item.card.name)}</strong>
              <div class="cd-combatant-sub">${escapeHtml(item.card.rarity)}${item.isNew ? ' · 🆕 DESBLOQUEADA' : ''}</div>
            </div>
          `,
            )
            .join('')}
        </div>
      </div>
    `
        : ''
    }

    <div>
      <div class="cd-label" style="margin-bottom:8px;">CARTAS DESBLOQUEADAS (${meta.unlockedStarterCardIds.length}) — CLIQUE PARA EQUIPAR NO DECK INICIAL (${meta.equippedStarterCardIds.length}/3)</div>
      ${
        meta.unlockedStarterCardIds.length === 0
          ? '<div class="cd-combatant-sub">Nenhuma carta extra desbloqueada ainda. Vença ondas para ganhar DP e abra seu primeiro Booster!</div>'
          : `
        <div class="cd-deck-grid">
          ${meta.unlockedStarterCardIds
            .map((cid) => {
              const card = apiService.getCardById(cid);
              const eq = meta.equippedStarterCardIds.includes(cid);
              return `
                <div class="cd-deck-item ${eq ? 'is-equipped' : ''}" data-toggle-starter="${cid}" data-modal-inspect="${cid}">
                  <img src="${escapeHtml(card?.imageSmall || FALLBACK_ART_SVG)}" onerror="this.src='${FALLBACK_ART_SVG}'" alt="${escapeHtml(card?.name || cid)}" />
                  <div class="cd-deck-item__meta">
                    <div>${escapeHtml(card?.name || `#${cid}`)}</div>
                    <div style="color:${eq ? 'var(--success)' : 'var(--text-secondary)'};">${eq ? '✓ NO DECK INICIAL' : '+ Equipar'}</div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
      }
    </div>
  `;

  box.querySelectorAll('[data-modal-inspect]').forEach((el) => {
    el.addEventListener('mouseenter', () => inspectCard(Number(el.dataset.modalInspect)));
  });

  box.querySelectorAll('[data-buy-dp-pack]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const res = runManager.openDpBooster(btn.dataset.buyDpPack);
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      toast(`✨ ${res.pack.name} aberto! ${res.pulled.length} cartas adicionadas à sua coleção.`);
      openMetaShopModal(res);
      if (ui.screen === 'home') renderHome();
    });
  });

  box.querySelectorAll('[data-toggle-starter]').forEach((el) => {
    el.addEventListener('click', () => {
      const res = runManager.toggleEquippedStarterCard(Number(el.dataset.toggleStarter));
      if (!res.ok) {
        toast(res.error, true);
        return;
      }
      openMetaShopModal(lastPull);
      if (ui.screen === 'home') renderHome();
    });
  });

  box.querySelector('#btn-close-modal')?.addEventListener('click', () => {
    overlay.hidden = true;
    if (ui.screen === 'home') renderHome();
  });
}

function renderGameOver() {
  const run = runManager.run;
  $('main-stage').innerHTML = `
    <div class="cd-home">
      <section class="cd-hero">
        <h2>Fim da Run — Onda #${run?.wave || 1}</h2>
        <p>Seus Pontos de Vida chegaram a 0. Você converteu seu progresso em <strong>+${run?.dpEarned || 0} Duel Points (DP)</strong> para sua conta!</p>
        <div class="cd-meta-strip" style="margin-bottom:16px;">
          <div class="cd-stat-card"><span class="cd-label">ONDAS VENCIDAS</span><strong>${run?.wavesCleared || 0}</strong></div>
          <div class="cd-stat-card"><span class="cd-label">DP GANHOS</span><strong>+${run?.dpEarned || 0}</strong></div>
          <div class="cd-stat-card"><span class="cd-label">DP TOTAIS</span><strong>${runManager.meta.duelPoints}</strong></div>
        </div>
        <div class="cd-hero__actions">
          <button type="button" class="cd-btn cd-btn--primary" id="btn-retry-run">▶ Nova Run</button>
          <button type="button" class="cd-btn cd-btn--warning" id="btn-gameover-shop">✨ Loja de Boosters (${runManager.meta.duelPoints} DP)</button>
          <button type="button" class="cd-btn" id="btn-back-home">Voltar ao Menu</button>
        </div>
      </section>
    </div>
  `;

  $('btn-retry-run')?.addEventListener('click', () => {
    runManager.startNewRun();
    beginCurrentWave();
  });
  $('btn-gameover-shop')?.addEventListener('click', () => openMetaShopModal());
  $('btn-back-home')?.addEventListener('click', () => {
    ui.screen = 'home';
    render();
  });
}

function render() {
  applyBiomeTheme();
  updateApiBadge();
  updateRunBar();

  if (ui.screen === 'home') renderHome();
  else if (ui.screen === 'duel') renderDuelArena();
  else renderGameOver();

  renderInspector();
}

/* ================= CONTROLES GLOBAIS & ATALHOS ================= */
function bindGlobalControls() {
  $('btn-card-studio')?.addEventListener('click', () => openStudio());

  $('btn-view-toggle')?.addEventListener('click', () => {
    ui.view25d = !ui.view25d;
    $('btn-view-toggle').textContent = `Vista: ${ui.view25d ? '2.5D' : '2D'}`;
    applyBiomeTheme();
    toast(`Tabuleiro alterado para perspectiva ${ui.view25d ? '2.5D inclinada' : '2D plana'}.`);
  });

  $('btn-speed-toggle')?.addEventListener('click', () => {
    ui.speed = ui.speed === 1 ? 2 : 1;
    $('btn-speed-toggle').textContent = `Velocidade: ${ui.speed}x`;
    applyBiomeTheme();
    toast(`Velocidade de animações e IA ajustada para ${ui.speed}x.`);
  });

  $('btn-view-deck')?.addEventListener('click', openDeckModal);

  $('btn-home')?.addEventListener('click', () => {
    ui.screen = 'home';
    $('modal-overlay').hidden = true;
    render();
  });

  $('btn-sync-api')?.addEventListener('click', async () => {
    const btn = $('btn-sync-api');
    btn.disabled = true;
    btn.textContent = 'Sincronizando...';
    const res = await apiService.syncPool({ num: 100, offset: ui.apiSyncOffset, force: true });
    btn.disabled = false;
    btn.textContent = '↻ Sincronizar API';
    if (res.ok) {
      ui.apiSyncOffset += 100;
      toast(`YGOPRODeck sincronizada! +${res.added} novas cartas (total: ${res.total}).`);
    } else {
      toast(`Modo offline/cache mantido (${res.error}).`, true);
    }
    updateApiBadge();
    if (ui.screen === 'home') renderHome();
  });

  // Atalhos rápidos de teclado na arena
  window.addEventListener('keydown', (ev) => {
    if (ui.screen !== 'duel' || !$('modal-overlay').hidden || ui.enemyBusy) return;
    if (!runManager.activeDuel) return;
    const s = runManager.activeDuel.getState();
    if (s.winner || s.activePlayer !== 'player') return;

    if (ev.code === 'Space' || ev.code === 'Enter') {
      ev.preventDefault();
      executePlayerAction(() => runManager.activeDuel.advancePhase('player'));
    } else if (ev.code === 'KeyE') {
      ev.preventDefault();
      executePlayerAction(() => runManager.activeDuel.endTurn('player'));
    }
  });
}

async function init() {
  bindGlobalControls();
  render();

  // Sincronização leve não-bloqueante da YGOPRODeck API v7 (usa cache se já salvo)
  const syncRes = await apiService.syncPool({ num: 100, offset: 0 });
  updateApiBadge();
  if (syncRes.ok && syncRes.source === 'api' && syncRes.added > 0) {
    toast(`YGOPRODeck API carregada: ${syncRes.total} cartas prontas!`);
    if (ui.screen === 'home') renderHome();
  }
}

void init();
