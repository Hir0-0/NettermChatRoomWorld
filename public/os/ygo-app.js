/**
 * DUEL DECK // YGO ROGUELITE — Native Cyberdeck OS App (Etapa 4)
 * Fusão visual & mecânica: YGOPro2 + Card Duel: Next Gen Duelist + YGOIdle.
 *
 * Recursos:
 *  - Menu / Mapa procedural de 3 Atos (DUEL, ELITE, PACK_SHOP, SHRINE, BOSS)
 *  - Abertura animada de Booster Packs (rasgar pacote + virar 5 cartas com brilho por raridade)
 *  - Mesa de Duelo completa (zonas clicáveis, Extra Deck, Chain LIFO, ataque/alvo, LP animado)
 *  - Painel lateral fixo de inspeção de carta (arte oficial cacheada + stats buff/debuff + texto PSCT)
 *  - Deckbuilder com busca nas 13.000+ cartas oficiais YGOProDeck + Modo Duelo Livre (Sandbox)
 *  - SFX via Web Audio API com override automático por arquivos em data/ygo-assets/sfx/
 *  - Override automático de Playmats, Sleeves e Avatares em data/ygo-assets/
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const FALLBACK_CARD_SVG =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 306">' +
        '<rect width="210" height="306" rx="10" fill="#0f172a" stroke="#f2a03d" stroke-width="4"/>' +
        '<rect x="14" y="16" width="182" height="24" rx="4" fill="#1e293b"/>' +
        '<rect x="18" y="50" width="174" height="156" rx="4" fill="#172554" stroke="#05aff2" stroke-width="2"/>' +
        '<text x="105" y="136" text-anchor="middle" fill="#ffd08a" font-family="monospace" font-size="14">DUEL DECK</text>' +
        '<rect x="14" y="218" width="182" height="72" rx="4" fill="#111827" stroke="#334155"/>' +
        '</svg>',
    );

  const st = {
    root: null,
    tab: 'run', // 'run' | 'duel' | 'boosters' | 'deck' | 'free' | 'assets'
    fullscreen: false,
    muted: false,
    catalog: null,
    profile: null,
    run: null,
    duel: null,
    assets: null,
    cardCache: new Map(), // cardId -> YgoCard
    inspectedCard: null,
    inspectedInstance: null,

    // UI transient state
    newRunDeckMin: 20,
    boosterPackOpen: null, // { result, revealed: boolean[], ripping: boolean }
    selectedHandId: null,
    selectedFieldId: null,
    pendingAttackFromId: null,
    pendingTributeFor: null, // { instanceId, required, chosen: string[], position }
    flashBanner: null,
    lastLp: { player: 8000, ai: 8000 },
    displayedLp: { player: 8000, ai: 8000 },

    // Deckbuilder & Search state
    deckDraftMain: [],
    deckDraftExtra: [],
    searchResults: [],
    searchQuery: '',
    searchFrame: '',
    searchSyncRemote: false,
    searchLoading: false,

    // Free Duel Sandbox state
    freeDeckMain: [],
    freeDeckExtra: [],
    freeTheme: 'Dragon',
    freeDifficulty: 'Duelist',
    freeSearchResults: [],
    freeSearchQuery: '',
  };

  let audioCtx = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, isError) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast${isError ? ' toast--error' : ''}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function cardImgUrl(cardId) {
    return `/api/ygo/card-image/${encodeURIComponent(String(cardId))}`;
  }

  function rarityClass(rarity) {
    const r = String(rarity || 'Common').toLowerCase();
    if (r.includes('secret')) return 'secret';
    if (r.includes('ultra')) return 'ultra';
    if (r.includes('super')) return 'super';
    if (r.includes('rare')) return 'rare';
    return 'common';
  }

  /* ================= AUDIO SFX (WEB AUDIO + data/ygo-assets/sfx/ OVERRIDE) ================= */
  function playSfx(cue) {
    if (st.muted) return;

    // Override automático por arquivo local em data/ygo-assets/sfx/
    const localSfx = st.assets?.sfx || [];
    const customFile = localSfx.find((item) => item.name.toLowerCase().includes(cue.toLowerCase()));
    if (customFile && customFile.url) {
      try {
        const audio = new Audio(customFile.url);
        audio.volume = 0.65;
        void audio.play().catch(() => {});
        return;
      } catch {}
    }

    // Fallback sintético via Web Audio API
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') void audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      const profiles = {
        click: { type: 'triangle', f1: 520, f2: 680, dur: 0.06, vol: 0.08 },
        summon: { type: 'sawtooth', f1: 220, f2: 660, dur: 0.24, vol: 0.14 },
        attack: { type: 'sawtooth', f1: 480, f2: 140, dur: 0.22, vol: 0.16 },
        damage: { type: 'square', f1: 180, f2: 75, dur: 0.28, vol: 0.16 },
        chain: { type: 'sine', f1: 720, f2: 1180, dur: 0.2, vol: 0.13 },
        pack: { type: 'triangle', f1: 300, f2: 960, dur: 0.3, vol: 0.14 },
        flip: { type: 'sine', f1: 600, f2: 920, dur: 0.11, vol: 0.1 },
        victory: { type: 'triangle', f1: 440, f2: 880, dur: 0.45, vol: 0.16 },
        defeat: { type: 'sawtooth', f1: 280, f2: 95, dur: 0.45, vol: 0.14 },
      };
      const p = profiles[cue] || profiles.click;
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.f1, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, p.f2), now + p.dur);
      gain.gain.setValueAtTime(p.vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
      osc.start(now);
      osc.stop(now + p.dur);
    } catch {}
  }

  /* ================= API HELPERS ================= */
  async function apiGet(url) {
    const res = await fetch(url);
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }
    return data;
  }

  async function apiPost(url, body, method = 'POST') {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }
    return data;
  }

  function cacheCards(cards) {
    if (!cards) return;
    if (Array.isArray(cards)) {
      for (const c of cards) {
        if (c && typeof c.id === 'number') st.cardCache.set(c.id, c);
      }
    } else if (typeof cards === 'object') {
      for (const c of Object.values(cards)) {
        if (c && typeof c.id === 'number') st.cardCache.set(c.id, c);
      }
    }
  }

  async function loadInitialData() {
    try {
      const [catRes, profRes, runRes, assetsRes, cardsRes] = await Promise.all([
        apiGet('/api/ygo/catalog'),
        apiGet('/api/ygo/profile'),
        apiGet('/api/ygo/run'),
        apiGet('/api/ygo/assets'),
        apiGet('/api/ygo/cards?limit=150'),
      ]);
      st.catalog = catRes.catalog;
      st.profile = profRes.profile;
      st.run = runRes.run;
      st.duel = runRes.duel;
      st.assets = assetsRes.assets;
      cacheCards(cardsRes.cards);
      st.searchResults = cardsRes.cards || [];
      st.freeSearchResults = cardsRes.cards || [];

      if (st.duel) {
        cacheCards(st.duel.cards);
        st.lastLp.player = st.duel.state.players.player.lp;
        st.lastLp.ai = st.duel.state.players.ai.lp;
        st.displayedLp.player = st.lastLp.player;
        st.displayedLp.ai = st.lastLp.ai;
        if (!st.duel.state.winner) st.tab = 'duel';
      }

      if (st.run) {
        syncDeckDraftFromRun();
      }

      // Pré-carregar deck padrão no Sandbox Free Duel
      if (st.freeDeckMain.length === 0 && st.catalog?.starters?.[0]) {
        st.freeDeckMain = [...st.catalog.starters[0].mainDeckIds];
        st.freeDeckExtra = [...st.catalog.starters[0].extraDeckIds];
      }

      if (!st.inspectedCard && st.searchResults[0]) {
        st.inspectedCard = st.searchResults[0];
      }

      render();
    } catch (err) {
      showToast(`Erro ao carregar DUEL DECK: ${err.message}`, true);
    }
  }

  function syncDeckDraftFromRun() {
    if (!st.run) return;
    st.deckDraftMain = [...(st.run.deckCardIds || [])];
    st.deckDraftExtra = [...(st.run.extraDeckCardIds || [])];
  }

  function inspectCardById(cardId, instance) {
    const def = st.cardCache.get(Number(cardId));
    if (def) {
      st.inspectedCard = def;
      st.inspectedInstance = instance || null;
      renderInspector();
    }
  }

  function triggerAttackBanner(text) {
    st.flashBanner = text;
    render();
    setTimeout(() => {
      st.flashBanner = null;
      const el = st.root?.querySelector('.ygo-attack-banner');
      if (el) el.remove();
    }, 900);
  }

  function animateLpChange(side, fromLp, toLp) {
    if (fromLp === toLp) return;
    const steps = 14;
    let frame = 0;
    const diff = toLp - fromLp;
    const timer = setInterval(() => {
      frame += 1;
      const val = frame >= steps ? toLp : Math.round(fromLp + (diff * frame) / steps);
      st.displayedLp[side] = val;
      const el = st.root?.querySelector(`[data-lp-side="${side}"]`);
      if (el) {
        el.textContent = `${val} LP`;
        el.classList.toggle('is-low', val <= 2000);
        if (diff < 0 && frame <= 5) el.classList.add('is-hit');
        else el.classList.remove('is-hit');
      }
      if (frame >= steps) clearInterval(timer);
    }, 28);
  }

  /* ================= DUEL ACTIONS ================= */
  async function dispatchDuel(action, sfxCue) {
    try {
      if (sfxCue) playSfx(sfxCue);
      const prevPlayerLp = st.duel?.state?.players?.player?.lp ?? 8000;
      const prevAiLp = st.duel?.state?.players?.ai?.lp ?? 8000;

      const data = await apiPost('/api/ygo/duel/action', action);
      st.duel = data.duel;
      if (data.run !== undefined && st.duel?.mode === 'run') {
        st.run = data.run;
        syncDeckDraftFromRun();
      }
      cacheCards(st.duel.cards);

      st.selectedHandId = null;
      st.selectedFieldId = null;
      st.pendingAttackFromId = null;
      st.pendingTributeFor = null;

      const newPlayerLp = st.duel.state.players.player.lp;
      const newAiLp = st.duel.state.players.ai.lp;
      if (newPlayerLp < prevPlayerLp || newAiLp < prevAiLp) {
        playSfx('damage');
      }
      if (st.duel.state.chain?.length > 0) {
        playSfx('chain');
      }
      if (st.duel.state.winner === 'player') {
        playSfx('victory');
        showToast('🏆 VITÓRIA NO DUELO!');
      } else if (st.duel.state.winner === 'ai') {
        playSfx('defeat');
        showToast('💀 Derrota no duelo.', true);
      }

      render();
      animateLpChange('player', prevPlayerLp, newPlayerLp);
      animateLpChange('ai', prevAiLp, newAiLp);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  /* ================= RENDERERS ================= */
  function renderTopbar() {
    const hasDuel = Boolean(st.duel);
    return `
      <header class="ygo-topbar">
        <div class="ygo-brand">
          <span style="font-size:18px;">🃏</span>
          <span class="ygo-brand__title">DUEL DECK // ROGUELITE</span>
          <span class="ygo-brand__sub">YGOPro2 · YGOIdle · NextGen</span>
        </div>
        <nav class="ygo-nav">
          <button type="button" class="ygo-tab ${st.tab === 'run' ? 'is-active' : ''}" data-ygo-tab="run">🗺 Run &amp; Mapa</button>
          <button type="button" class="ygo-tab ${st.tab === 'duel' ? 'is-active' : ''}" data-ygo-tab="duel">⚔ Duelo${hasDuel ? ' ●' : ''}</button>
          <button type="button" class="ygo-tab ${st.tab === 'boosters' ? 'is-active' : ''}" data-ygo-tab="boosters">✨ Boosters</button>
          <button type="button" class="ygo-tab ${st.tab === 'deck' ? 'is-active' : ''}" data-ygo-tab="deck">📚 Deckbuilder</button>
          <button type="button" class="ygo-tab ${st.tab === 'free' ? 'is-active' : ''}" data-ygo-tab="free">🧪 Duelo Livre</button>
          <button type="button" class="ygo-tab ${st.tab === 'assets' ? 'is-active' : ''}" data-ygo-tab="assets">🎨 Assets</button>
        </nav>
        <div class="ygo-topbar__tools">
          <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-btn-mute" title="Ativar/Silenciar SFX">${st.muted ? '🔇 Mudo' : '🔊 SFX'}</button>
          <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-btn-fs" title="Tela Cheia">${st.fullscreen ? '⤢ Sair Full' : '⛶ Tela Cheia'}</button>
        </div>
      </header>
    `;
  }

  function renderHudStrip() {
    if (!st.run) {
      const stats = st.profile?.stats || { runsWon: 0, duelsWon: 0, boostersOpened: 0 };
      const colCount = st.profile?.collectionCardIds?.length || 0;
      return `
        <div class="ygo-hud-strip">
          <span class="ygo-hud-stat">COLEÇÃO: <strong>${colCount}</strong> cartas</span>
          <span class="ygo-hud-stat ygo-hud-stat--dp">BOOSTERS ABERTOS: <strong>${stats.boostersOpened}</strong></span>
          <span class="ygo-hud-stat ygo-hud-stat--act">DUELOS VENCIDOS: <strong>${stats.duelsWon}</strong> · RUNS VENCIDAS: <strong>${stats.runsWon}</strong></span>
        </div>
      `;
    }

    const relicsHtml = (st.run.relics || [])
      .map(
        (r) =>
          `<span class="ygo-relic-pill" title="${escapeHtml(r.name)}: ${escapeHtml(r.description)}">${escapeHtml(r.icon)} ${escapeHtml(r.name)}</span>`,
      )
      .join('');

    return `
      <div class="ygo-hud-strip">
        <span class="ygo-hud-stat ygo-hud-stat--act">ATO <strong>${st.run.act}/3</strong></span>
        <span class="ygo-hud-stat">LP RUN: <strong>${st.run.lp}/${st.run.maxLp}</strong></span>
        <span class="ygo-hud-stat ygo-hud-stat--dp">STAR CHIPS / DP: <strong>${st.run.dp}</strong></span>
        <span class="ygo-hud-stat">DECK: <strong>${st.run.deckCardIds.length}</strong> (mín. ${st.run.deckMinSize}) · EXTRA: <strong>${st.run.extraDeckCardIds.length}</strong></span>
        <div class="ygo-relic-bar">${relicsHtml || '<span style="opacity:.6">Sem relíquias</span>'}</div>
      </div>
    `;
  }

  function renderRunTab() {
    // 1. Sem run ativa -> Menu de Início de Run
    if (!st.run || st.run.status !== 'active') {
      const starters = st.catalog?.starters || [];
      const history = st.profile?.history || [];
      return `
        <div class="ygo-hero">
          <h2>DUEL DECK // CAMPAIGN ROGUELITE</h2>
          <p>Enfrente 3 Atos procedurais, rasgue Booster Packs estilo YGOIdle, colete 22 Relíquias poderosas e enfrente Chefes com artes oficiais YGOProDeck.</p>
          <div style="display:flex;gap:10px;align-items:center;margin-top:10px;flex-wrap:wrap;">
            <span style="font-family:'JetBrains Mono',monospace;font-size:11px;">Modo do Deck:</span>
            <button type="button" class="ygo-btn ygo-btn--sm ${st.newRunDeckMin === 20 ? 'ygo-btn--gold' : ''}" data-set-min="20">⚡ Roguelike Rápido (mín. 20 cartas)</button>
            <button type="button" class="ygo-btn ygo-btn--sm ${st.newRunDeckMin === 40 ? 'ygo-btn--gold' : ''}" data-set-min="40">🏛 Clássico Oficial (mín. 40 cartas)</button>
          </div>
        </div>

        <div class="ygo-starter-grid">
          ${starters
            .map(
              (s) => `
            <article class="ygo-panel ${s.isDraft ? 'ygo-panel--highlight' : ''}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="font-family:'Space Grotesk',sans-serif;font-size:14px;color:#ffd08a;">${escapeHtml(s.name)}</strong>
                <span class="ygo-chip">${escapeHtml(s.theme)}</span>
              </div>
              <p style="margin:0;font-size:11.5px;color:rgba(230,237,243,.8);flex:1;">${escapeHtml(s.subtitle)}</p>
              <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#7dd3fc;">
                DP Inicial: ${s.startingDp} · ${s.isDraft ? '6 Boosters Grátis' : `${s.mainDeckIds.length} Main + ${s.extraDeckIds.length} Extra`}
              </div>
              <button type="button" class="ygo-btn ygo-btn--green" data-start-run="${escapeHtml(s.id)}">▶ Iniciar Run</button>
            </article>
          `,
            )
            .join('')}
        </div>

        ${
          history.length > 0
            ? `
          <div class="ygo-panel" style="margin-top:14px;">
            <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#05aff2;">HISTÓRICO DE RUNS (${history.length})</strong>
            <div style="display:flex;flex-direction:column;gap:4px;font-family:'JetBrains Mono',monospace;font-size:11px;">
              ${history
                .slice(0, 6)
                .map(
                  (h) => `
                <div style="display:flex;justify-content:space-between;padding:4px 6px;background:rgba(255,255,255,.03);border-radius:4px;">
                  <span>${h.status === 'victory' ? '🏆 VITÓRIA' : h.status === 'defeat' ? '💀 DERROTA' : '🏳 ABANDONADA'} · ${escapeHtml(h.starterId)}</span>
                  <span>Ato ${h.actReached}/3 · ${h.wins} vitórias · ${h.relicsCount} relíquias</span>
                </div>
              `,
                )
                .join('')}
            </div>
          </div>
        `
            : ''
        }
      `;
    }

    // 2. Modo Draft pendente
    if (st.run.draftPacksRemaining > 0) {
      return `
        <div class="ygo-panel ygo-panel--highlight">
          <h3 style="margin:0;color:#ffd08a;">✨ MODO DRAFT ATIVO — ${st.run.draftPacksRemaining} Booster(s) Grátis Restantes!</h3>
          <p style="margin:0;font-size:12px;">Abra todos os seus pacotes iniciais para montar automaticamente seu deck (atualmente com ${st.run.deckCardIds.length} cartas no Main Deck e ${st.run.extraDeckCardIds.length} no Extra Deck).</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
            ${(st.catalog?.boosters || [])
              .map(
                (p) =>
                  `<button type="button" class="ygo-btn ygo-btn--gold" data-open-draft-pack="${escapeHtml(p.id)}">✨ Abrir ${escapeHtml(p.name)} (GRÁTIS)</button>`,
              )
              .join('')}
          </div>
        </div>
        ${st.boosterPackOpen ? renderBoosterStage() : ''}
      `;
    }

    // 3. Recompensa pós-duelo pendente
    if (st.run.pendingReward) {
      const rw = st.run.pendingReward;
      return `
        <div class="ygo-panel ygo-panel--highlight">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <h3 style="margin:0;color:#54d930;">🏆 RECOMPENSAS DO DUELO (+${rw.dpAwarded} DP)</h3>
            <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-reward-skip">Continuar para o Mapa →</button>
          </div>

          ${
            !rw.cardClaimed && rw.cardChoices.length > 0
              ? `
            <div>
              <strong style="font-size:11px;font-family:'JetBrains Mono',monospace;color:#7dd3fc;">Escolha 1 carta para adicionar ao Deck:</strong>
              <div class="ygo-pull-row" style="grid-template-columns:repeat(${rw.cardChoices.length}, minmax(110px, 150px));">
                ${rw.cardChoices
                  .map((cid) => {
                    const c = st.cardCache.get(cid);
                    return `
                    <div class="ygo-pull-card is-revealed rarity-${rarityClass(c?.rarity)}" data-inspect-card="${cid}">
                      <img class="ygo-pull-card__art" src="${cardImgUrl(cid)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c?.name || cid)}" />
                      <div class="ygo-pull-card__foot">
                        <div>${escapeHtml(c?.name || `#${cid}`)}</div>
                        <button type="button" class="ygo-btn ygo-btn--green ygo-btn--sm" style="margin-top:4px;width:100%;" data-claim-card="${cid}">+ Pegar</button>
                      </div>
                    </div>
                  `;
                  })
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          ${
            !rw.relicClaimed && rw.relicChoices.length > 0
              ? `
            <div style="margin-top:10px;">
              <strong style="font-size:11px;font-family:'JetBrains Mono',monospace;color:#e9d5ff;">Escolha 1 Relíquia Roguelike:</strong>
              <div class="ygo-starter-grid" style="margin-top:6px;">
                ${rw.relicChoices
                  .map(
                    (r) => `
                  <div class="ygo-panel">
                    <strong>${escapeHtml(r.icon)} ${escapeHtml(r.name)}</strong>
                    <p style="margin:0;font-size:11px;opacity:.85;">${escapeHtml(r.description)}</p>
                    <button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-claim-relic="${escapeHtml(r.id)}">Equipar Relíquia</button>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          ${
            !rw.boosterClaimed && rw.freeBoosterPackId
              ? `
            <div style="margin-top:10px;">
              <button type="button" class="ygo-btn ygo-btn--gold" id="ygo-reward-booster">✨ Abrir Booster de Recompensa (${escapeHtml(rw.freeBoosterPackId)})</button>
            </div>
          `
              : ''
          }
        </div>
        ${st.boosterPackOpen ? renderBoosterStage() : ''}
      `;
    }

    // 4. Loja ativa (PACK_SHOP)
    if (st.run.activeShop) {
      const shop = st.run.activeShop;
      return `
        <div class="ygo-panel ygo-panel--highlight">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <h3 style="margin:0;color:#e9d5ff;">🛒 LOJA DE BOOSTERS &amp; CARTAS — Saldo: ${st.run.dp} DP</h3>
            <button type="button" class="ygo-btn ygo-btn--green" id="ygo-shop-leave">Sair da Loja e Avançar →</button>
          </div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#ffd08a;">Cartas Avulsas:</div>
          <div class="ygo-pull-row" style="grid-template-columns:repeat(4, minmax(110px, 160px));">
            ${shop.singleCards
              .map((o) => {
                const c = st.cardCache.get(o.cardId);
                return `
                <div class="ygo-pull-card is-revealed rarity-${rarityClass(c?.rarity)}" data-inspect-card="${o.cardId}">
                  <img class="ygo-pull-card__art" src="${cardImgUrl(o.cardId)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c?.name || o.cardId)}" />
                  <div class="ygo-pull-card__foot">
                    <div>${escapeHtml(c?.name || `#${o.cardId}`)}</div>
                    <button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" style="margin-top:4px;width:100%;" data-shop-buy-card="${escapeHtml(o.offerId)}" ${o.sold || st.run.dp < o.priceDp ? 'disabled' : ''}>
                      ${o.sold ? 'VENDIDA' : `Comprar (${o.priceDp} DP)`}
                    </button>
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>

          <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#7dd3fc;margin-top:8px;">Boosters Temáticos:</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${shop.packs
              .map((pk) => {
                const pDef = st.catalog?.boosters?.find((b) => b.id === pk.packId);
                return `<button type="button" class="ygo-btn" data-shop-buy-pack="${escapeHtml(pk.packId)}" ${st.run.dp < pk.priceDp ? 'disabled' : ''}>✨ ${escapeHtml(pDef?.name || pk.packId)} (${pk.priceDp} DP)</button>`;
              })
              .join('')}
          </div>

          <div style="margin-top:10px;border-top:1px solid rgba(255,255,255,.1);padding-top:8px;">
            <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#fda4af;">Remover 1 carta do Deck (${shop.removeCardPriceDp} DP · mín. ${st.run.deckMinSize} cartas):</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
              ${[...new Set(st.run.deckCardIds)]
                .slice(0, 12)
                .map((cid) => {
                  const c = st.cardCache.get(cid);
                  return `<button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" data-shop-remove="${cid}" ${st.run.dp < shop.removeCardPriceDp || st.run.deckCardIds.length <= st.run.deckMinSize ? 'disabled' : ''}>✕ ${escapeHtml(c?.name || `#${cid}`)}</button>`;
                })
                .join('')}
            </div>
          </div>
        </div>
        ${st.boosterPackOpen ? renderBoosterStage() : ''}
      `;
    }

    // 5. Santuário ativo (SHRINE)
    if (st.run.activeShrineNodeId) {
      const uniqueDeckCards = [...new Set(st.run.deckCardIds)].slice(0, 12);
      return `
        <div class="ygo-panel ygo-panel--highlight">
          <h3 style="margin:0;color:#6ee7b7;">⛩ SANTUÁRIO CYBERDECK — Escolha 1 Bênção</h3>
          <div class="ygo-starter-grid" style="margin-top:6px;">
            <div class="ygo-panel">
              <strong>✚ Restaurar LP Persistente</strong>
              <p style="margin:0;font-size:11px;opacity:.85;">Recupera 30% do seu LP máximo (45% com Bênção do Santuário).</p>
              <button type="button" class="ygo-btn ygo-btn--green" id="ygo-shrine-heal">Curar LP</button>
            </div>
            <div class="ygo-panel">
              <strong>✨ Evoluir Carta para Foil (+100 DP)</strong>
              <select id="ygo-shrine-foil-sel" class="ygo-select">
                ${uniqueDeckCards.map((cid) => `<option value="${cid}">${escapeHtml(st.cardCache.get(cid)?.name || `#${cid}`)}</option>`).join('')}
              </select>
              <button type="button" class="ygo-btn ygo-btn--gold" id="ygo-shrine-foil">Aplicar Foil</button>
            </div>
            <div class="ygo-panel">
              <strong>⧉ Duplicar Carta do Deck</strong>
              <select id="ygo-shrine-dup-sel" class="ygo-select">
                ${uniqueDeckCards.map((cid) => `<option value="${cid}">${escapeHtml(st.cardCache.get(cid)?.name || `#${cid}`)}</option>`).join('')}
              </select>
              <button type="button" class="ygo-btn" id="ygo-shrine-dup">Duplicar Carta</button>
            </div>
          </div>
        </div>
      `;
    }

    // 6. Mapa de 3 Atos
    const actsHtml = [1, 2, 3]
      .map((act) => {
        const actNodes = st.run.mapNodes.filter((n) => n.act === act);
        const rowsHtml = [0, 1, 2, 3, 4]
          .map((row) => {
            const rowNodes = actNodes.filter((n) => n.row === row);
            return `
              <div class="ygo-map-row">
                ${rowNodes
                  .map((n) => {
                    const icon =
                      n.type === 'BOSS'
                        ? '👑'
                        : n.type === 'ELITE'
                          ? '⚡'
                          : n.type === 'PACK_SHOP'
                            ? '🛒'
                            : n.type === 'SHRINE'
                              ? '⛩'
                              : '⚔';
                    return `
                      <button
                        type="button"
                        class="ygo-node-btn ygo-node-btn--${n.type} ${n.available ? 'is-available' : ''} ${n.completed ? 'is-completed' : ''}"
                        data-map-node="${escapeHtml(n.id)}"
                        ${!n.available || n.completed ? 'disabled' : ''}
                      >
                        <div>${icon} ${escapeHtml(n.label)}</div>
                        ${n.opponentArchetype ? `<div style="opacity:.7;font-size:9.5px;margin-top:2px;">Deck: ${escapeHtml(n.opponentArchetype)}</div>` : ''}
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            `;
          })
          .join('');

        return `
          <section class="ygo-act-col ${st.run.act === act ? 'is-current' : ''}">
            <div class="ygo-act-col__head">
              <span>ATO ${act}</span>
              <span>${st.run.act === act ? '● ATUAL' : act < st.run.act ? '✓ CONCLUÍDO' : 'BLOQUEADO'}</span>
            </div>
            ${rowsHtml}
          </section>
        `;
      })
      .join('');

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <div>
          <strong style="font-family:'Space Grotesk',sans-serif;font-size:15px;color:#ffd08a;">MAPA DA CAMPANHA (3 ATOS)</strong>
          <span style="margin-left:8px;font-family:'JetBrains Mono',monospace;font-size:11px;opacity:.75;">Vitórias: ${st.run.wins} · Seed: ${escapeHtml(st.run.seed)}</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="ygo-btn ygo-btn--sm" data-ygo-tab="deck">📚 Editar Deck</button>
          <button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" id="ygo-btn-abandon">🏳 Abandonar Run</button>
        </div>
      </div>
      <div class="ygo-map-acts">${actsHtml}</div>
    `;
  }

  function renderBoosterStage() {
    const open = st.boosterPackOpen;
    if (!open) return '';
    const sleeve = st.assets?.sleeves?.[0]?.url || '';
    const allRevealed = open.revealed.every(Boolean);

    return `
      <div class="ygo-pack-stage ${open.ripping ? 'is-ripping' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <strong style="color:#ffd08a;font-family:'Space Grotesk',sans-serif;">✨ ${escapeHtml(open.result.pack.name)} — Clique nas cartas para revelar!</strong>
          </div>
          <div style="display:flex;gap:6px;">
            ${!allRevealed ? '<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" id="ygo-reveal-all">✨ Virar Todas</button>' : ''}
            <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-close-pack">Fechar</button>
          </div>
        </div>
        <div class="ygo-pull-row">
          ${open.result.cards
            .map((item, idx) => {
              const rev = open.revealed[idx];
              const rc = rarityClass(item.pulledRarity);
              if (!rev) {
                return `
                  <div class="ygo-pull-card" data-reveal-idx="${idx}">
                    ${
                      sleeve
                        ? `<img class="ygo-pull-card__art" src="${escapeHtml(sleeve)}" alt="Verso" />`
                        : `<div class="ygo-pull-card__back"><span>◈</span><span>VIRAR</span></div>`
                    }
                    <div class="ygo-pull-card__foot">Carta #${idx + 1}</div>
                  </div>
                `;
              }
              return `
                <div class="ygo-pull-card is-revealed rarity-${rc}" data-inspect-card="${item.card.id}">
                  <img class="ygo-pull-card__art" src="${cardImgUrl(item.card.id)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(item.card.name)}" />
                  <div class="ygo-pull-card__foot">
                    <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(item.card.name)}</div>
                    <span class="ygo-chip ygo-chip--rarity-${rc}" style="font-size:8.5px;margin-top:2px;display:inline-block;">${escapeHtml(item.pulledRarity)}${item.isNewToCollection ? ' · NOVA' : ''}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  function renderBoostersTab() {
    const packs = st.catalog?.boosters || [];
    const dp = st.run?.dp ?? 0;
    const hasVip = Boolean(st.run?.relics?.some((r) => r.id === 'merchant_vip'));

    return `
      <div class="ygo-hero" style="padding:12px 14px;">
        <h2 style="font-size:16px;">✨ LOJA DE BOOSTER PACKS (YGOIdle)</h2>
        <p>${st.run ? `Saldo da Run: ${dp} DP${hasVip ? ' (VIP -20% ativo!)' : ''}${st.run.draftPacksRemaining > 0 ? ` · ${st.run.draftPacksRemaining} Draft Packs GRÁTIS!` : ''}` : 'Modo Coleção Livre: abra pacotes para descobrir cartas oficiais e expandir sua coleção local!'}</p>
      </div>
      <div class="ygo-booster-grid">
        ${packs
          .map((p) => {
            const finalPrice = hasVip ? Math.floor(p.priceDp * 0.8) : p.priceDp;
            const isFreeDraft = Boolean(st.run && st.run.draftPacksRemaining > 0);
            const cantAfford = Boolean(st.run && !isFreeDraft && dp < finalPrice);
            return `
              <article class="ygo-pack-foil" style="--pack-accent:${escapeHtml(p.accentColor)}">
                <div>
                  <span class="ygo-chip">${p.tier === 'ultra' ? 'ULTRA GARANTIDA' : '5 CARTAS'}</span>
                  <h4 style="margin:8px 0 4px;font-family:'Space Grotesk',sans-serif;font-size:15px;">${escapeHtml(p.name)}</h4>
                  <p style="margin:0;font-size:11px;opacity:.82;">${escapeHtml(p.description)}</p>
                </div>
                <button type="button" class="ygo-btn ygo-btn--gold" data-open-booster="${escapeHtml(p.id)}" ${cantAfford ? 'disabled' : ''}>
                  ${isFreeDraft ? '✨ Abrir Draft (GRÁTIS)' : st.run ? `✨ Rasgar (${finalPrice} DP)` : '✨ Abrir (Coleção)'}
                </button>
              </article>
            `;
          })
          .join('')}
      </div>
      ${st.boosterPackOpen ? renderBoosterStage() : ''}
    `;
  }

  function renderDuelTab() {
    if (!st.duel) {
      return `
        <div class="ygo-panel" style="align-items:center;text-align:center;padding:30px;">
          <h3 style="margin:0;color:#ffd08a;">Nenhum duelo ativo no momento</h3>
          <p style="font-size:12px;opacity:.8;">Selecione um nó de Duelo no Mapa da Run ou inicie um Duelo Livre no Sandbox.</p>
          <div style="display:flex;gap:8px;">
            <button type="button" class="ygo-btn ygo-btn--gold" data-ygo-tab="run">🗺 Ir para Mapa da Run</button>
            <button type="button" class="ygo-btn" data-ygo-tab="free">🧪 Iniciar Duelo Livre</button>
          </div>
        </div>
      `;
    }

    const d = st.duel;
    const s = d.state;
    const pBoard = s.players.player;
    const aiBoard = s.players.ai;
    const matUrl = st.assets?.mats?.[0]?.url || '';
    const sleeveUrl = st.assets?.sleeves?.[0]?.url || '';
    const oppAvatar = st.assets?.avatars?.[0]?.url || '';
    const playerAvatar = st.assets?.avatars?.[1]?.url || '';

    const renderFieldCard = (inst, side, isMonster) => {
      if (!inst) return '<span style="font-size:9px;opacity:.25;font-family:monospace;">—</span>';
      const hideIdentity = side === 'ai' && inst.faceDown;
      const def = st.cardCache.get(inst.cardId);
      const isDef = inst.position === 'DEF' || inst.position === 'SET_DEF';
      const atkDelta = (inst.currentAtk ?? 0) - (def?.atk ?? inst.currentAtk ?? 0);
      const atkCls = atkDelta > 0 ? 'ygo-stat-buff' : atkDelta < 0 ? 'ygo-stat-debuff' : '';
      const overlayCount = inst.overlays?.length || 0;

      if (hideIdentity) {
        return `
          <div class="ygo-field-card ${isDef ? 'is-defense' : ''}">
            ${sleeveUrl ? `<img src="${escapeHtml(sleeveUrl)}" alt="Oculta" />` : `<div class="ygo-pull-card__back" style="height:100%;font-size:8px;">SET</div>`}
          </div>
        `;
      }

      return `
        <div class="ygo-field-card ${isDef ? 'is-defense' : ''}" data-inspect-card="${inst.cardId}" data-inspect-inst="${escapeHtml(inst.instanceId)}">
          <img src="${cardImgUrl(inst.cardId)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(def?.name || inst.cardId)}" />
          ${overlayCount > 0 ? `<span class="ygo-field-card__badge">OV:${overlayCount}</span>` : ''}
          ${
            isMonster
              ? `<div class="ygo-field-card__stats"><span class="${atkCls}">${inst.currentAtk}</span>/${inst.currentDef}</div>`
              : `<div class="ygo-field-card__stats">${inst.faceDown ? 'SET' : 'ON'}</div>`
          }
        </div>
      `;
    };

    const aiSTHtml = aiBoard.spellTrapZones
      .map((z) => `<div class="ygo-zone-slot ygo-zone-slot--st">${renderFieldCard(z, 'ai', false)}</div>`)
      .join('');
    const aiMonHtml = aiBoard.monsterZones
      .map((z) => {
        const isTarget = Boolean(st.pendingAttackFromId && z);
        return `<div class="ygo-zone-slot ${isTarget ? 'is-valid-target' : ''}" ${z ? `data-opp-mon="${escapeHtml(z.instanceId)}"` : ''}>${renderFieldCard(z, 'ai', true)}</div>`;
      })
      .join('');

    const playerMonHtml = pBoard.monsterZones
      .map((z) => {
        const isSelected = Boolean(z && (st.selectedFieldId === z.instanceId || st.pendingAttackFromId === z.instanceId));
        const isTribPicked = Boolean(z && st.pendingTributeFor?.chosen.includes(z.instanceId));
        const isTribMode = Boolean(z && st.pendingTributeFor);
        return `<div class="ygo-zone-slot ${isSelected || isTribPicked ? 'is-selected' : ''} ${isTribMode && !isTribPicked ? 'is-valid-target' : ''}" ${z ? `data-player-mon="${escapeHtml(z.instanceId)}"` : ''}>${renderFieldCard(z, 'player', true)}</div>`;
      })
      .join('');
    const playerSTHtml = pBoard.spellTrapZones
      .map((z) => {
        const isSelected = Boolean(z && st.selectedFieldId === z.instanceId);
        return `<div class="ygo-zone-slot ygo-zone-slot--st ${isSelected ? 'is-selected' : ''}" ${z ? `data-player-st="${escapeHtml(z.instanceId)}"` : ''}>${renderFieldCard(z, 'player', false)}</div>`;
      })
      .join('');

    const phases = ['DP', 'SP', 'MP1', 'BP', 'MP2', 'EP'];
    const isPlayerTurn = s.activePlayer === 'player' && !s.winner;
    const isChainOpenForPlayer = Boolean(s.pendingWindow && s.pendingWindow.responder === 'player');
    const canUseHeart =
      isPlayerTurn &&
      !s.pendingWindow &&
      (s.activeRelicIds?.player || []).includes('heart_of_the_cards');

    const contextualDockHtml = renderContextualActionDock(d);

    return `
      <div class="ygo-duel-arena" ${matUrl ? `style="background-image:url('${escapeHtml(matUrl)}');"` : ''}>
        ${st.flashBanner ? `<div class="ygo-attack-banner">${escapeHtml(st.flashBanner)}</div>` : ''}

        <!-- Oponente HUD -->
        <div class="ygo-duelist-bar">
          <div class="ygo-duelist-id">
            <div class="ygo-avatar">${oppAvatar ? `<img src="${escapeHtml(oppAvatar)}" alt="Oponente" />` : '🤖'}</div>
            <div>
              <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:13px;">${escapeHtml(aiBoard.name)} <span class="ygo-chip">${escapeHtml(d.opponentDifficulty)}</span></div>
              <div style="font-size:10.5px;opacity:.78;">"${escapeHtml(d.opponentQuote)}"${d.bossSkill ? ` · <strong style="color:#fda4af;">${escapeHtml(d.bossSkill)}</strong>` : ''}</div>
            </div>
          </div>
          <div class="ygo-lp-box">
            <div class="ygo-lp-value ${aiBoard.lp <= 2000 ? 'is-low' : ''}" data-lp-side="ai">${st.displayedLp.ai} LP</div>
            <div class="ygo-lp-bar"><div class="ygo-lp-bar__fill" style="width:${Math.min(100, Math.round((aiBoard.lp / Math.max(1, aiBoard.maxLp)) * 100))}%"></div></div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:9.5px;opacity:.75;">Mão: ${aiBoard.hand.length} · Deck: ${aiBoard.deck.length} · GY: ${aiBoard.gy.length}</div>
          </div>
        </div>

        <!-- Banner de Vitória / Derrota -->
        ${
          s.winner
            ? `
          <div class="ygo-chain-banner" style="border-color:${s.winner === 'player' ? '#54d930' : '#f25430'};background:rgba(10,16,30,.95);">
            <strong>${s.winner === 'player' ? '🏆 VITÓRIA!' : '💀 DERROTA'} — ${escapeHtml(s.winReason || '')}</strong>
            <div style="display:flex;gap:6px;">
              ${d.mode === 'run' ? '<button type="button" class="ygo-btn ygo-btn--green" data-ygo-tab="run">Continuar Run / Recompensas →</button>' : '<button type="button" class="ygo-btn ygo-btn--gold" data-ygo-tab="free">Novo Duelo Livre</button>'}
            </div>
          </div>
        `
            : ''
        }

        <!-- Banner de Chain LIFO -->
        ${
          isChainOpenForPlayer
            ? `
          <div class="ygo-chain-banner">
            <div>
              <strong>⚡ CORRENTE (CHAIN ${s.chain.length}) — Janela ${escapeHtml(s.pendingWindow.kind)}</strong>
              <div style="font-size:11px;">Você pode ativar uma resposta reativa agora ou passar a prioridade:</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${(d.eligibleChainResponseIds || [])
                .map((instId) => {
                  const inst =
                    pBoard.spellTrapZones.find((c) => c?.instanceId === instId) ||
                    pBoard.hand.find((c) => c.instanceId === instId) ||
                    pBoard.monsterZones.find((c) => c?.instanceId === instId);
                  const cDef = inst ? st.cardCache.get(inst.cardId) : null;
                  return `<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-chain-activate="${escapeHtml(instId)}">⚡ Ativar ${escapeHtml(cDef?.name || instId)}</button>`;
                })
                .join('')}
              <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-chain-pass">Passar</button>
            </div>
          </div>
        `
            : ''
        }

        <!-- Tabuleiro 2D Nítido -->
        <div class="ygo-board-grid">
          <div class="ygo-zone-row">
            <div class="ygo-zone-slot ygo-zone-slot--pile">GY<br/><strong>${aiBoard.gy.length}</strong></div>
            ${aiSTHtml}
            <div class="ygo-zone-slot ygo-zone-slot--pile">EXTRA<br/><strong>${aiBoard.extraDeck.length}</strong></div>
          </div>
          <div class="ygo-zone-row">
            <div class="ygo-zone-slot ygo-zone-slot--pile">BAN<br/><strong>${aiBoard.banished.length}</strong></div>
            ${aiMonHtml}
            <div class="ygo-zone-slot ygo-zone-slot--pile">DECK<br/><strong>${aiBoard.deck.length}</strong></div>
          </div>

          <!-- Faixa Central de Fases & Ações -->
          <div class="ygo-phase-strip">
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#ffd08a;">TURNO ${s.turn} · ${s.activePlayer === 'player' ? 'SEU TURNO' : 'TURNO IA'}</strong>
              <div class="ygo-phases">
                ${phases.map((ph) => `<span class="ygo-phase-pill ${s.phase === ph ? 'is-now' : ''}">${ph}</span>`).join('')}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${
                isPlayerTurn && !s.pendingWindow
                  ? `
                <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-duel-next-phase">${s.phase === 'MP1' && s.turn > 1 ? '⚔ Battle Phase' : s.phase === 'BP' ? 'Main Phase 2' : 'Avançar Fase'}</button>
                <button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" id="ygo-duel-end-turn">⏭ Encerrar Turno</button>
              `
                  : ''
              }
              ${
                canUseHeart
                  ? `
                <button type="button" class="ygo-btn ygo-btn--sm" data-use-heart="monster" title="Relíquia Coração das Cartas (1x/duelo)">♥ Puxar Monstro</button>
                <button type="button" class="ygo-btn ygo-btn--sm" data-use-heart="spell" title="Relíquia Coração das Cartas (1x/duelo)">♥ Puxar Magia</button>
              `
                  : ''
              }
              ${!s.winner ? '<button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" id="ygo-duel-surrender">🏳 Render</button>' : ''}
            </div>
          </div>

          <div class="ygo-zone-row">
            <div class="ygo-zone-slot ygo-zone-slot--pile">EXTRA<br/><strong>${pBoard.extraDeck.length}</strong></div>
            ${playerMonHtml}
            <div class="ygo-zone-slot ygo-zone-slot--pile">GY<br/><strong>${pBoard.gy.length}</strong></div>
          </div>
          <div class="ygo-zone-row">
            <div class="ygo-zone-slot ygo-zone-slot--pile">BAN<br/><strong>${pBoard.banished.length}</strong></div>
            ${playerSTHtml}
            <div class="ygo-zone-slot ygo-zone-slot--pile">DECK<br/><strong>${pBoard.deck.length}</strong></div>
          </div>
        </div>

        <!-- Barra Contextual de Ações da Carta Selecionada / Extra Deck -->
        ${contextualDockHtml}

        <!-- Mão do Jogador -->
        <div class="ygo-hand">
          ${pBoard.hand
            .map((hc) => {
              const def = st.cardCache.get(hc.cardId);
              const isSel = st.selectedHandId === hc.instanceId;
              return `
                <div class="ygo-hand-card ${isSel ? 'is-selected' : ''}" data-hand-card="${escapeHtml(hc.instanceId)}" data-inspect-card="${hc.cardId}">
                  <img src="${cardImgUrl(hc.cardId)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(def?.name || hc.cardId)}" />
                  <div class="ygo-hand-card__tag">${escapeHtml(def?.name || `#${hc.cardId}`)}</div>
                </div>
              `;
            })
            .join('')}
        </div>

        <!-- Jogador HUD -->
        <div class="ygo-duelist-bar">
          <div class="ygo-duelist-id">
            <div class="ygo-avatar" style="border-color:#54d930;">${playerAvatar ? `<img src="${escapeHtml(playerAvatar)}" alt="Você" />` : '⚡'}</div>
            <div>
              <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:13px;">${escapeHtml(pBoard.name)}</div>
              <div style="font-size:10.5px;opacity:.78;">Normal Summons restantes: <strong>${pBoard.normalSummonsLeft}</strong> · Extra Deck: ${pBoard.extraDeck.length}</div>
            </div>
          </div>
          <div class="ygo-lp-box">
            <div class="ygo-lp-value ${pBoard.lp <= 2000 ? 'is-low' : ''}" data-lp-side="player">${st.displayedLp.player} LP</div>
            <div class="ygo-lp-bar"><div class="ygo-lp-bar__fill" style="width:${Math.min(100, Math.round((pBoard.lp / Math.max(1, pBoard.maxLp)) * 100))}%"></div></div>
          </div>
        </div>
      </div>
    `;
  }

  function renderContextualActionDock(duelView) {
    const s = duelView.state;
    if (s.winner || s.activePlayer !== 'player' || s.pendingWindow) return '';
    const pBoard = s.players.player;
    const aiBoard = s.players.ai;
    const buttons = [];

    // Modo seleção de tributos
    if (st.pendingTributeFor) {
      const rem = st.pendingTributeFor.required - st.pendingTributeFor.chosen.length;
      return `
        <div class="ygo-action-dock">
          <span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#ffd08a;">
            Selecione ${rem} tributo(s) clicando em seus monstros no campo (${st.pendingTributeFor.chosen.length}/${st.pendingTributeFor.required})
          </span>
          <button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" id="ygo-cancel-selection">Cancelar</button>
        </div>
      `;
    }

    // Modo seleção de alvo de ataque
    if (st.pendingAttackFromId) {
      return `
        <div class="ygo-action-dock">
          <span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#fda4af;">
            ⚔ Clique em um monstro do oponente destacado em vermelho para atacar!
          </span>
          <button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" id="ygo-cancel-selection">Cancelar</button>
        </div>
      `;
    }

    // Carta da mão selecionada
    if (st.selectedHandId) {
      const hc = pBoard.hand.find((c) => c.instanceId === st.selectedHandId);
      const def = hc ? st.cardCache.get(hc.cardId) : null;
      if (hc && def) {
        const isSpellOrTrap = def.frameType === 'spell' || def.frameType === 'trap';
        if (s.phase === 'MP1' || s.phase === 'MP2') {
          if (isSpellOrTrap) {
            if (def.frameType === 'spell') {
              buttons.push(`<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-act-hand="${escapeHtml(hc.instanceId)}">✨ Ativar ${escapeHtml(def.name)}</button>`);
            }
            buttons.push(`<button type="button" class="ygo-btn ygo-btn--sm" data-set-st="${escapeHtml(hc.instanceId)}">▣ Baixar na Zona S/T</button>`);
          } else {
            if (pBoard.normalSummonsLeft > 0) {
              buttons.push(`<button type="button" class="ygo-btn ygo-btn--green ygo-btn--sm" data-summon-hand="${escapeHtml(hc.instanceId)}" data-pos="ATK">⚔ Invocar ATK</button>`);
              buttons.push(`<button type="button" class="ygo-btn ygo-btn--sm" data-summon-hand="${escapeHtml(hc.instanceId)}" data-pos="SET_DEF">🛡 Baixar DEF</button>`);
            }
            if (def.id === 70095154) {
              buttons.push(`<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-ss-hand="${escapeHtml(hc.instanceId)}">⚡ Special Summon (Cyber Dragon)</button>`);
            }
          }
        }
      }
    }

    // Carta do campo selecionada
    if (st.selectedFieldId) {
      const mon = pBoard.monsterZones.find((m) => m?.instanceId === st.selectedFieldId);
      const stCard = pBoard.spellTrapZones.find((c) => c?.instanceId === st.selectedFieldId);
      if (mon) {
        const def = st.cardCache.get(mon.cardId);
        if (s.phase === 'BP' && s.turn > 1 && !mon.faceDown && mon.position === 'ATK' && !mon.hasAttacked) {
          const oppHasMon = aiBoard.monsterZones.some(Boolean);
          buttons.push(
            `<button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" data-begin-attack="${escapeHtml(mon.instanceId)}">⚔ ${oppHasMon ? 'Atacar Monstro' : 'ATAQUE DIRETO!'}</button>`,
          );
        }
        if (s.phase === 'MP1' || s.phase === 'MP2') {
          if (mon.faceDown && mon.summonedTurn < s.turn) {
            buttons.push(`<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-flip-mon="${escapeHtml(mon.instanceId)}">🔄 Flip Summon</button>`);
          } else if (!mon.faceDown && mon.summonedTurn < s.turn && mon.changedPositionTurn < s.turn && def?.frameType !== 'link') {
            buttons.push(`<button type="button" class="ygo-btn ygo-btn--sm" data-pos-mon="${escapeHtml(mon.instanceId)}">↔ Trocar ATK/DEF</button>`);
          }
          if (!mon.faceDown && (mon.overlays?.length || 0) > 0) {
            buttons.push(`<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-detach-xyz="${escapeHtml(mon.instanceId)}">◈ Desacoplar Xyz</button>`);
          }
          if (!mon.faceDown && def && def.frameType !== 'normal') {
            buttons.push(`<button type="button" class="ygo-btn ygo-btn--sm" data-act-field="${escapeHtml(mon.instanceId)}">⚡ Ativar Efeito</button>`);
          }
        }
      } else if (stCard) {
        buttons.push(`<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-act-field="${escapeHtml(stCard.instanceId)}">✨ Ativar Carta Baixada</button>`);
      }
    }

    // Extra Deck disponível em MP1/MP2
    if ((s.phase === 'MP1' || s.phase === 'MP2') && (duelView.availableExtraSummons?.length || 0) > 0) {
      for (const opt of duelView.availableExtraSummons) {
        if (opt.method === 'fusion') continue; // Fusion via Polymerization
        buttons.push(
          `<button type="button" class="ygo-btn ygo-btn--gold ygo-btn--sm" data-extra-summon="${escapeHtml(opt.extraCardInstanceId)}" data-extra-method="${escapeHtml(opt.method)}">★ ${opt.method.toUpperCase()}: ${escapeHtml(opt.extraCardName)}</button>`,
        );
      }
    }

    if (buttons.length === 0) {
      return `
        <div class="ygo-action-dock" style="opacity:.75;font-family:'JetBrains Mono',monospace;font-size:10.5px;">
          Clique em uma carta na mão ou no campo para ver ações válidas (${s.phase}).
        </div>
      `;
    }

    return `<div class="ygo-action-dock">${buttons.join('')}<button type="button" class="ygo-btn ygo-btn--sm" id="ygo-cancel-selection">✕</button></div>`;
  }

  function renderDeckTab() {
    if (!st.run) {
      return `
        <div class="ygo-panel">
          <h3 style="margin:0;color:#ffd08a;">📚 Deckbuilder da Run</h3>
          <p style="font-size:12px;">Inicie uma Run para editar seu deck roguelike, ou use a aba <strong>🧪 Duelo Livre</strong> para montar qualquer deck usando as 13.000+ cartas oficiais.</p>
          <button type="button" class="ygo-btn ygo-btn--gold" data-ygo-tab="run">🗺 Ir para Menu da Run</button>
        </div>
      `;
    }

    const allowedSet = new Set([...(st.run.collectionCardIds || []), ...(st.profile?.collectionCardIds || [])]);
    const poolCards = st.searchResults.filter((c) => allowedSet.has(c.id));

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px;">
        <div>
          <strong style="color:#ffd08a;font-family:'Space Grotesk',sans-serif;">📚 DECKBUILDER DA RUN</strong>
          <span style="margin-left:8px;font-family:'JetBrains Mono',monospace;font-size:11px;">Main: ${st.deckDraftMain.length} (mín. ${st.run.deckMinSize}) · Extra: ${st.deckDraftExtra.length}/15</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="ygo-btn ygo-btn--green ygo-btn--sm" id="ygo-save-deck">💾 Salvar Deck</button>
          <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-reset-deck">↺ Reverter</button>
        </div>
      </div>

      <div class="ygo-deck-layout">
        <div class="ygo-panel">
          <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#54d930;">SEU DECK ATUAL (clique para remover)</strong>
          <div class="ygo-card-thumb-grid">
            ${st.deckDraftMain
              .map((cid, idx) => {
                const c = st.cardCache.get(cid);
                return `<div class="ygo-thumb" data-deck-remove-main="${idx}" data-inspect-card="${cid}"><img src="${cardImgUrl(cid)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c?.name || cid)}" /></div>`;
              })
              .join('')}
          </div>
          <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#a855f7;margin-top:6px;">EXTRA DECK (${st.deckDraftExtra.length}/15)</strong>
          <div class="ygo-card-thumb-grid" style="max-height:140px;">
            ${st.deckDraftExtra
              .map((cid, idx) => {
                const c = st.cardCache.get(cid);
                return `<div class="ygo-thumb" data-deck-remove-extra="${idx}" data-inspect-card="${cid}"><img src="${cardImgUrl(cid)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c?.name || cid)}" /></div>`;
              })
              .join('')}
          </div>
        </div>

        <div class="ygo-panel">
          <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#05aff2;">SUA COLEÇÃO DESBLOQUEADA (${poolCards.length} exibidas — clique para adicionar)</strong>
          <div class="ygo-search-row">
            <input type="text" class="ygo-input" id="ygo-deck-search" placeholder="Filtrar coleção..." value="${escapeHtml(st.searchQuery)}" />
            <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-deck-search-btn">Buscar</button>
          </div>
          <div class="ygo-card-thumb-grid">
            ${poolCards
              .map((c) => {
                const used =
                  st.deckDraftMain.filter((id) => id === c.id).length +
                  st.deckDraftExtra.filter((id) => id === c.id).length;
                return `
                  <div class="ygo-thumb" data-deck-add="${c.id}" data-inspect-card="${c.id}">
                    <img src="${cardImgUrl(c.id)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c.name)}" />
                    ${used > 0 ? `<span class="ygo-thumb__count">${used}/3</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderFreeDuelTab() {
    const themes = st.catalog?.aiThemes || ['Dragon', 'Spellcaster', 'Cyber', 'Fiend', 'Zombie', 'Hero', 'Machine', 'Burn'];
    const starters = (st.catalog?.starters || []).filter((s) => !s.isDraft);

    return `
      <div class="ygo-hero" style="padding:12px 14px;">
        <h2 style="font-size:16px;">🧪 MODO DUELO LIVRE // SANDBOX (13.000+ CARTAS OFICIAIS)</h2>
        <p>Monte qualquer deck buscando direto no banco YGOProDeck (online + cache local) e teste contra qualquer arquétipo de IA fora da run.</p>
        <div class="ygo-search-row" style="margin-top:8px;margin-bottom:0;">
          <select id="ygo-free-theme" class="ygo-select">
            ${themes.map((t) => `<option value="${t}" ${st.freeTheme === t ? 'selected' : ''}>IA Arquétipo: ${t}</option>`).join('')}
          </select>
          <select id="ygo-free-diff" class="ygo-select">
            ${['Novice', 'Duelist', 'Elite', 'Boss'].map((df) => `<option value="${df}" ${st.freeDifficulty === df ? 'selected' : ''}>Dificuldade: ${df}</option>`).join('')}
          </select>
          <button type="button" class="ygo-btn ygo-btn--green" id="ygo-start-free-duel">⚔ Iniciar Duelo Livre (${st.freeDeckMain.length} cartas)</button>
        </div>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
        <span style="font-family:'JetBrains Mono',monospace;font-size:11px;align-self:center;">Presets rápidos:</span>
        ${starters.map((s) => `<button type="button" class="ygo-btn ygo-btn--sm" data-free-preset="${escapeHtml(s.id)}">${escapeHtml(s.name)}</button>`).join('')}
        <button type="button" class="ygo-btn ygo-btn--danger ygo-btn--sm" id="ygo-free-clear">Limpar Deck</button>
      </div>

      <div class="ygo-deck-layout">
        <div class="ygo-panel">
          <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#54d930;">DECK LIVRE — Main (${st.freeDeckMain.length}) / Extra (${st.freeDeckExtra.length})</strong>
          <div class="ygo-card-thumb-grid">
            ${st.freeDeckMain
              .map((cid, idx) => `<div class="ygo-thumb" data-free-rem-main="${idx}" data-inspect-card="${cid}"><img src="${cardImgUrl(cid)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="#${cid}" /></div>`)
              .join('')}
          </div>
          ${
            st.freeDeckExtra.length > 0
              ? `
            <strong style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#a855f7;">Extra Deck (${st.freeDeckExtra.length})</strong>
            <div class="ygo-card-thumb-grid" style="max-height:110px;">
              ${st.freeDeckExtra
                .map((cid, idx) => `<div class="ygo-thumb" data-free-rem-extra="${idx}" data-inspect-card="${cid}"><img src="${cardImgUrl(cid)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="#${cid}" /></div>`)
                .join('')}
            </div>
          `
              : ''
          }
        </div>

        <div class="ygo-panel">
          <strong style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#05aff2;">BANCO OFICIAL YGOPRODECK (clique para adicionar)</strong>
          <div class="ygo-search-row">
            <input type="text" class="ygo-input" id="ygo-free-search" placeholder="Ex: Blue-Eyes, Dark Magician, Hero, Dragon..." value="${escapeHtml(st.freeSearchQuery)}" />
            <label style="display:flex;align-items:center;gap:4px;font-size:10.5px;font-family:'JetBrains Mono',monospace;">
              <input type="checkbox" id="ygo-free-sync" ${st.searchSyncRemote ? 'checked' : ''} /> API Online
            </label>
            <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-free-search-btn">${st.searchLoading ? '...' : 'Buscar'}</button>
          </div>
          <div class="ygo-card-thumb-grid">
            ${st.freeSearchResults
              .map((c) => {
                const used =
                  st.freeDeckMain.filter((id) => id === c.id).length +
                  st.freeDeckExtra.filter((id) => id === c.id).length;
                return `
                  <div class="ygo-thumb" data-free-add="${c.id}" data-inspect-card="${c.id}">
                    <img src="${cardImgUrl(c.id)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c.name)}" />
                    ${used > 0 ? `<span class="ygo-thumb__count">${used}/3</span>` : ''}
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  function renderAssetsTab() {
    const a = st.assets || { rootDir: 'data/ygo-assets', mats: [], sleeves: [], sfx: [], avatars: [], totalFiles: 0 };
    return `
      <div class="ygo-panel ygo-panel--highlight">
        <h3 style="margin:0;color:#ffd08a;">🎨 ASSETS LOCAIS CUSTOMIZADOS (OVERRIDE AUTOMÁTICO)</h3>
        <p style="font-size:12px;margin:0;">
          Basta copiar seus arquivos de <strong>Card Duel: Next Gen Duelist</strong> (ou próprios) para as subpastas abaixo — o jogo detecta e aplica automaticamente sem alterar código!
        </p>
        <div class="ygo-starter-grid" style="margin-top:8px;">
          <div class="ygo-panel">
            <strong>🗺 Playmats (<code>data/ygo-assets/mats/</code>)</strong>
            <div style="font-size:11px;opacity:.8;">PNG/JPG/WEBP aplicado como fundo da mesa de duelo.</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#54d930;">Detectados: ${a.mats.length} ${a.mats.map((x) => x.fileName).join(', ')}</div>
          </div>
          <div class="ygo-panel">
            <strong>🃏 Sleeves (<code>data/ygo-assets/sleeves/</code>)</strong>
            <div style="font-size:11px;opacity:.8;">Verso das cartas viradas para baixo e nos Booster Packs.</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#54d930;">Detectados: ${a.sleeves.length} ${a.sleeves.map((x) => x.fileName).join(', ')}</div>
          </div>
          <div class="ygo-panel">
            <strong>🔊 SFX (<code>data/ygo-assets/sfx/</code>)</strong>
            <div style="font-size:11px;opacity:.8;">MP3/WAV/OGG com nomes contendo: <code>summon</code>, <code>attack</code>, <code>damage</code>, <code>chain</code>, <code>pack</code>, <code>flip</code>, <code>victory</code>, <code>defeat</code>.</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#54d930;">Detectados: ${a.sfx.length} ${a.sfx.map((x) => x.fileName).join(', ')}</div>
          </div>
          <div class="ygo-panel">
            <strong>👤 Avatares (<code>data/ygo-assets/avatars/</code>)</strong>
            <div style="font-size:11px;opacity:.8;">Retratos de duelistas exibidos no HUD da mesa de duelo.</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:10px;color:#54d930;">Detectados: ${a.avatars.length} ${a.avatars.map((x) => x.fileName).join(', ')}</div>
          </div>
        </div>
        <div style="margin-top:8px;">
          <button type="button" class="ygo-btn ygo-btn--sm" id="ygo-reload-assets">↻ Recarregar Assets Locais</button>
        </div>
      </div>
    `;
  }

  function renderInspectorHtml() {
    const c = st.inspectedCard;
    const inst = st.inspectedInstance;
    const logs = st.duel?.state?.log || [];

    if (!c) {
      return `
        <div class="ygo-inspector__art-wrap">
          <img class="ygo-inspector__art" src="${FALLBACK_CARD_SVG}" alt="Inspeção" />
        </div>
        <h4 class="ygo-inspector__name">Inspeção de Carta</h4>
        <div class="ygo-inspector__desc">Passe o mouse ou clique em qualquer carta para inspecionar a arte oficial em alta resolução, atributos, ATK/DEF e texto completo.</div>
      `;
    }

    const baseAtk = c.atk;
    const baseDef = c.def;
    const curAtk = inst ? inst.currentAtk : baseAtk;
    const curDef = inst ? inst.currentDef : baseDef;
    const atkCls = baseAtk !== undefined && curAtk !== undefined ? (curAtk > baseAtk ? 'ygo-stat-buff' : curAtk < baseAtk ? 'ygo-stat-debuff' : '') : '';
    const defCls = baseDef !== undefined && curDef !== undefined ? (curDef > baseDef ? 'ygo-stat-buff' : curDef < baseDef ? 'ygo-stat-debuff' : '') : '';
    const rc = rarityClass(c.rarity);

    return `
      <div class="ygo-inspector__art-wrap">
        <img class="ygo-inspector__art" src="${cardImgUrl(c.id)}" onerror="this.src='${FALLBACK_CARD_SVG}'" alt="${escapeHtml(c.name)}" />
      </div>
      <h4 class="ygo-inspector__name">${escapeHtml(c.name)}</h4>
      <div class="ygo-inspector__meta">
        <span class="ygo-chip">${escapeHtml(c.type)}</span>
        ${c.attribute ? `<span class="ygo-chip">${escapeHtml(c.attribute)}</span>` : ''}
        ${c.race ? `<span class="ygo-chip">${escapeHtml(c.race)}</span>` : ''}
        ${c.level ? `<span class="ygo-chip">★${c.level}</span>` : ''}
        ${c.rank ? `<span class="ygo-chip">☆Rank ${c.rank}</span>` : ''}
        ${c.linkval ? `<span class="ygo-chip">LINK-${c.linkval}</span>` : ''}
        <span class="ygo-chip ygo-chip--rarity-${rc}">${escapeHtml(c.rarity)}</span>
      </div>
      ${
        curAtk !== undefined || curDef !== undefined
          ? `
        <div class="ygo-inspector__stats">
          ${curAtk !== undefined ? `<span>ATK <span class="${atkCls}">${curAtk}</span>${baseAtk !== undefined && curAtk !== baseAtk ? ` <small style="opacity:.6">(${baseAtk})</small>` : ''}</span>` : ''}
          ${curDef !== undefined ? `<span>DEF <span class="${defCls}">${curDef}</span></span>` : ''}
        </div>
      `
          : ''
      }
      <div class="ygo-inspector__desc">${escapeHtml(c.desc || 'Sem descrição.')}</div>
      ${
        logs.length > 0
          ? `
        <div class="ygo-duel-log">
          <div class="ygo-duel-log__title">📜 Log do Duelo (${logs.length})</div>
          <div class="ygo-duel-log__list">
            ${logs
              .slice(-18)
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

  function renderInspector() {
    const el = st.root?.querySelector('#ygo-inspector');
    if (el) el.innerHTML = renderInspectorHtml();
  }

  function render() {
    if (!st.root) return;
    st.root.className = `ygo-app${st.fullscreen ? ' is-fullscreen' : ''}`;

    let stageHtml = '';
    if (st.tab === 'run') stageHtml = renderRunTab();
    else if (st.tab === 'duel') stageHtml = renderDuelTab();
    else if (st.tab === 'boosters') stageHtml = renderBoostersTab();
    else if (st.tab === 'deck') stageHtml = renderDeckTab();
    else if (st.tab === 'free') stageHtml = renderFreeDuelTab();
    else stageHtml = renderAssetsTab();

    st.root.innerHTML = `
      ${renderTopbar()}
      ${renderHudStrip()}
      <div class="ygo-body">
        <main class="ygo-stage">${stageHtml}</main>
        <aside class="ygo-inspector" id="ygo-inspector">${renderInspectorHtml()}</aside>
      </div>
    `;

    bindEvents();
  }

  /* ================= EVENT BINDING ================= */
  function bindEvents() {
    if (!st.root) return;

    // Tabs
    st.root.querySelectorAll('[data-ygo-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        playSfx('click');
        st.tab = btn.dataset.ygoTab;
        render();
      });
    });

    // Mute & Fullscreen
    st.root.querySelector('#ygo-btn-mute')?.addEventListener('click', () => {
      st.muted = !st.muted;
      render();
    });
    st.root.querySelector('#ygo-btn-fs')?.addEventListener('click', () => {
      st.fullscreen = !st.fullscreen;
      render();
    });

    // Hover / click inspection
    st.root.querySelectorAll('[data-inspect-card]').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        const cid = Number(el.dataset.inspectCard);
        const instId = el.dataset.inspectInst;
        let inst = null;
        if (instId && st.duel) {
          const s = st.duel.state;
          inst =
            s.players.player.monsterZones.find((m) => m?.instanceId === instId) ||
            s.players.ai.monsterZones.find((m) => m?.instanceId === instId) ||
            null;
        }
        inspectCardById(cid, inst);
      });
    });

    // Run setup
    st.root.querySelectorAll('[data-set-min]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.newRunDeckMin = Number(btn.dataset.setMin) === 40 ? 40 : 20;
        render();
      });
    });

    st.root.querySelectorAll('[data-start-run]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('summon');
          const data = await apiPost('/api/ygo/run/start', {
            starterId: btn.dataset.startRun,
            deckMinSize: st.newRunDeckMin,
          });
          st.run = data.run;
          st.duel = null;
          st.boosterPackOpen = null;
          syncDeckDraftFromRun();
          showToast('Run iniciada com sucesso!');
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    st.root.querySelector('#ygo-btn-abandon')?.addEventListener('click', async () => {
      try {
        const data = await apiPost('/api/ygo/run/abandon', {});
        st.profile = data.profile;
        st.run = null;
        st.duel = null;
        showToast('Run encerrada.');
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Map nodes
    st.root.querySelectorAll('[data-map-node]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('click');
          const data = await apiPost('/api/ygo/run/node', { nodeId: btn.dataset.mapNode });
          st.run = data.run;
          if (data.duel) {
            st.duel = data.duel;
            cacheCards(st.duel.cards);
            st.displayedLp.player = st.duel.state.players.player.lp;
            st.displayedLp.ai = st.duel.state.players.ai.lp;
            st.tab = 'duel';
            playSfx('summon');
          }
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    // Boosters (tab + draft)
    const handleOpenBooster = async (packId, source) => {
      try {
        playSfx('pack');
        const data = await apiPost('/api/ygo/run/booster', { packId, source });
        if (data.run) {
          st.run = data.run;
          syncDeckDraftFromRun();
        }
        cacheCards(data.result.cards.map((x) => x.card));
        st.boosterPackOpen = {
          result: data.result,
          revealed: data.result.cards.map(() => false),
          ripping: true,
        };
        render();
        setTimeout(() => {
          if (st.boosterPackOpen) st.boosterPackOpen.ripping = false;
        }, 450);
      } catch (err) {
        showToast(err.message, true);
      }
    };

    st.root.querySelectorAll('[data-open-booster]').forEach((btn) => {
      btn.addEventListener('click', () => void handleOpenBooster(btn.dataset.openBooster, 'auto'));
    });
    st.root.querySelectorAll('[data-open-draft-pack]').forEach((btn) => {
      btn.addEventListener('click', () => void handleOpenBooster(btn.dataset.openDraftPack, 'draft'));
    });

    st.root.querySelectorAll('[data-reveal-idx]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.revealIdx);
        if (st.boosterPackOpen && idx >= 0) {
          playSfx('flip');
          st.boosterPackOpen.revealed[idx] = true;
          const pulled = st.boosterPackOpen.result.cards[idx];
          if (pulled?.card) inspectCardById(pulled.card.id);
          render();
        }
      });
    });

    st.root.querySelector('#ygo-reveal-all')?.addEventListener('click', () => {
      if (!st.boosterPackOpen) return;
      playSfx('flip');
      st.boosterPackOpen.revealed = st.boosterPackOpen.revealed.map(() => true);
      render();
    });

    st.root.querySelector('#ygo-close-pack')?.addEventListener('click', () => {
      st.boosterPackOpen = null;
      render();
    });

    // Rewards
    st.root.querySelectorAll('[data-claim-card]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('click');
          const data = await apiPost('/api/ygo/run/reward', { cardId: Number(btn.dataset.claimCard) });
          st.run = data.run;
          syncDeckDraftFromRun();
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    st.root.querySelectorAll('[data-claim-relic]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('summon');
          const data = await apiPost('/api/ygo/run/reward', { relicId: btn.dataset.claimRelic });
          st.run = data.run;
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    st.root.querySelector('#ygo-reward-booster')?.addEventListener('click', async () => {
      try {
        playSfx('pack');
        const data = await apiPost('/api/ygo/run/reward', { openBooster: true });
        st.run = data.run;
        if (data.boosterResult) {
          cacheCards(data.boosterResult.cards.map((x) => x.card));
          st.boosterPackOpen = {
            result: data.boosterResult,
            revealed: data.boosterResult.cards.map(() => false),
            ripping: true,
          };
        }
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    st.root.querySelector('#ygo-reward-skip')?.addEventListener('click', async () => {
      try {
        const data = await apiPost('/api/ygo/run/reward', { skip: true });
        st.run = data.run;
        st.boosterPackOpen = null;
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Shop
    st.root.querySelector('#ygo-shop-leave')?.addEventListener('click', async () => {
      try {
        const data = await apiPost('/api/ygo/run/shop', { action: 'leave' });
        st.run = data.run;
        st.boosterPackOpen = null;
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    st.root.querySelectorAll('[data-shop-buy-card]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('click');
          const data = await apiPost('/api/ygo/run/shop', { action: 'buy_card', offerId: btn.dataset.shopBuyCard });
          st.run = data.run;
          syncDeckDraftFromRun();
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    st.root.querySelectorAll('[data-shop-buy-pack]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('pack');
          const data = await apiPost('/api/ygo/run/shop', { action: 'buy_pack', packId: btn.dataset.shopBuyPack });
          st.run = data.run;
          if (data.boosterResult) {
            cacheCards(data.boosterResult.cards.map((x) => x.card));
            st.boosterPackOpen = {
              result: data.boosterResult,
              revealed: data.boosterResult.cards.map(() => false),
              ripping: true,
            };
          }
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    st.root.querySelectorAll('[data-shop-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          playSfx('click');
          const data = await apiPost('/api/ygo/run/shop', { action: 'remove_card', cardId: Number(btn.dataset.shopRemove) });
          st.run = data.run;
          syncDeckDraftFromRun();
          render();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    // Shrine
    st.root.querySelector('#ygo-shrine-heal')?.addEventListener('click', async () => {
      try {
        playSfx('summon');
        const data = await apiPost('/api/ygo/run/shrine', { action: 'heal' });
        st.run = data.run;
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    st.root.querySelector('#ygo-shrine-foil')?.addEventListener('click', async () => {
      const sel = st.root.querySelector('#ygo-shrine-foil-sel');
      try {
        playSfx('pack');
        const data = await apiPost('/api/ygo/run/shrine', { action: 'foil', cardId: Number(sel?.value) });
        st.run = data.run;
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });
    st.root.querySelector('#ygo-shrine-dup')?.addEventListener('click', async () => {
      const sel = st.root.querySelector('#ygo-shrine-dup-sel');
      try {
        playSfx('click');
        const data = await apiPost('/api/ygo/run/shrine', { action: 'duplicate', cardId: Number(sel?.value) });
        st.run = data.run;
        syncDeckDraftFromRun();
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Duel board interactions
    st.root.querySelector('#ygo-duel-next-phase')?.addEventListener('click', () => {
      void dispatchDuel({ type: 'ADVANCE_PHASE', side: 'player' }, 'click');
    });
    st.root.querySelector('#ygo-duel-end-turn')?.addEventListener('click', () => {
      void dispatchDuel({ type: 'END_TURN', side: 'player' }, 'click');
    });
    st.root.querySelector('#ygo-duel-surrender')?.addEventListener('click', () => {
      void dispatchDuel({ type: 'SURRENDER', side: 'player' }, 'defeat');
    });
    st.root.querySelector('#ygo-chain-pass')?.addEventListener('click', () => {
      void dispatchDuel({ type: 'PASS_RESPONSE', side: 'player' }, 'click');
    });
    st.root.querySelectorAll('[data-chain-activate]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'CHAIN_ACTIVATE', side: 'player', instanceId: btn.dataset.chainActivate }, 'chain');
      });
    });
    st.root.querySelectorAll('[data-use-heart]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel(
          { type: 'USE_RELIC', side: 'player', relicId: 'heart_of_the_cards', choice: btn.dataset.useHeart },
          'pack',
        );
      });
    });

    st.root.querySelectorAll('[data-hand-card]').forEach((el) => {
      el.addEventListener('click', () => {
        playSfx('click');
        st.selectedHandId = el.dataset.handCard;
        st.selectedFieldId = null;
        st.pendingAttackFromId = null;
        st.pendingTributeFor = null;
        render();
      });
    });

    st.root.querySelectorAll('[data-player-mon]').forEach((el) => {
      el.addEventListener('click', () => {
        const instId = el.dataset.playerMon;
        if (st.pendingTributeFor) {
          if (!st.pendingTributeFor.chosen.includes(instId)) {
            st.pendingTributeFor.chosen.push(instId);
            if (st.pendingTributeFor.chosen.length >= st.pendingTributeFor.required) {
              const tf = st.pendingTributeFor;
              void dispatchDuel(
                {
                  type: 'NORMAL_SUMMON',
                  side: 'player',
                  instanceId: tf.instanceId,
                  position: tf.position,
                  tributeIds: tf.chosen,
                },
                'summon',
              );
              return;
            }
          }
          render();
          return;
        }
        playSfx('click');
        st.selectedFieldId = instId;
        st.selectedHandId = null;
        st.pendingAttackFromId = null;
        render();
      });
    });

    st.root.querySelectorAll('[data-player-st]').forEach((el) => {
      el.addEventListener('click', () => {
        playSfx('click');
        st.selectedFieldId = el.dataset.playerSt;
        st.selectedHandId = null;
        st.pendingAttackFromId = null;
        render();
      });
    });

    st.root.querySelectorAll('[data-opp-mon]').forEach((el) => {
      el.addEventListener('click', () => {
        if (!st.pendingAttackFromId) return;
        const targetId = el.dataset.oppMon;
        const attackerId = st.pendingAttackFromId;
        triggerAttackBanner('⚔ ATAQUE DECLARADO!');
        void dispatchDuel({ type: 'DECLARE_ATTACK', side: 'player', attackerId, targetId }, 'attack');
      });
    });

    st.root.querySelectorAll('[data-summon-hand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const instId = btn.dataset.summonHand;
        const pos = btn.dataset.pos === 'SET_DEF' ? 'SET_DEF' : 'ATK';
        const hc = st.duel?.state?.players?.player?.hand?.find((c) => c.instanceId === instId);
        const def = hc ? st.cardCache.get(hc.cardId) : null;
        const level = def?.level || 4;
        const hasReduced = (st.duel?.state?.activeRelicIds?.player || []).includes('reduced_tribute');
        const req = level <= 4 ? 0 : level <= 6 ? (hasReduced ? 0 : 1) : hasReduced ? 1 : 2;
        if (req > 0) {
          st.pendingTributeFor = { instanceId: instId, required: req, chosen: [], position: pos };
          render();
          return;
        }
        void dispatchDuel({ type: 'NORMAL_SUMMON', side: 'player', instanceId: instId, position: pos }, 'summon');
      });
    });

    st.root.querySelectorAll('[data-ss-hand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'SPECIAL_SUMMON_HAND', side: 'player', instanceId: btn.dataset.ssHand }, 'summon');
      });
    });

    st.root.querySelectorAll('[data-act-hand], [data-act-field]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const instId = btn.dataset.actHand || btn.dataset.actField;
        void dispatchDuel({ type: 'ACTIVATE_CARD', side: 'player', instanceId: instId }, 'chain');
      });
    });

    st.root.querySelectorAll('[data-set-st]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'SET_SPELL_TRAP', side: 'player', instanceId: btn.dataset.setSt }, 'click');
      });
    });

    st.root.querySelectorAll('[data-begin-attack]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const attackerId = btn.dataset.beginAttack;
        const oppHasMon = st.duel?.state?.players?.ai?.monsterZones?.some(Boolean);
        if (!oppHasMon) {
          triggerAttackBanner('⚔ ATAQUE DIRETO!');
          void dispatchDuel({ type: 'DECLARE_ATTACK', side: 'player', attackerId }, 'attack');
          return;
        }
        st.pendingAttackFromId = attackerId;
        render();
      });
    });

    st.root.querySelectorAll('[data-flip-mon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'FLIP_SUMMON', side: 'player', instanceId: btn.dataset.flipMon }, 'flip');
      });
    });

    st.root.querySelectorAll('[data-pos-mon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'CHANGE_POSITION', side: 'player', instanceId: btn.dataset.posMon }, 'click');
      });
    });

    st.root.querySelectorAll('[data-detach-xyz]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void dispatchDuel({ type: 'DETACH_XYZ', side: 'player', instanceId: btn.dataset.detachXyz }, 'chain');
      });
    });

    st.root.querySelectorAll('[data-extra-summon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const extraId = btn.dataset.extraSummon;
        const opt = st.duel?.availableExtraSummons?.find((o) => o.extraCardInstanceId === extraId);
        if (!opt) return;
        triggerAttackBanner(`★ ${opt.method.toUpperCase()} SUMMON: ${opt.extraCardName}!`);
        void dispatchDuel(
          {
            type: 'EXTRA_SUMMON',
            side: 'player',
            method: opt.method,
            extraCardInstanceId: opt.extraCardInstanceId,
            materialIds: opt.materialIds,
          },
          'summon',
        );
      });
    });

    st.root.querySelector('#ygo-cancel-selection')?.addEventListener('click', () => {
      st.selectedHandId = null;
      st.selectedFieldId = null;
      st.pendingAttackFromId = null;
      st.pendingTributeFor = null;
      render();
    });

    // Deckbuilder events
    st.root.querySelectorAll('[data-deck-remove-main]').forEach((el) => {
      el.addEventListener('click', () => {
        st.deckDraftMain.splice(Number(el.dataset.deckRemoveMain), 1);
        render();
      });
    });
    st.root.querySelectorAll('[data-deck-remove-extra]').forEach((el) => {
      el.addEventListener('click', () => {
        st.deckDraftExtra.splice(Number(el.dataset.deckRemoveExtra), 1);
        render();
      });
    });
    st.root.querySelectorAll('[data-deck-add]').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = Number(el.dataset.deckAdd);
        const c = st.cardCache.get(cid);
        const count =
          st.deckDraftMain.filter((id) => id === cid).length +
          st.deckDraftExtra.filter((id) => id === cid).length;
        if (count >= 3) {
          showToast('Máximo de 3 cópias por carta.', true);
          return;
        }
        if (c?.isExtraDeck) {
          if (st.deckDraftExtra.length < 15) st.deckDraftExtra.push(cid);
        } else if (st.deckDraftMain.length < 60) {
          st.deckDraftMain.push(cid);
        }
        render();
      });
    });

    st.root.querySelector('#ygo-save-deck')?.addEventListener('click', async () => {
      try {
        const data = await apiPost(
          '/api/ygo/run/deck',
          { deckCardIds: st.deckDraftMain, extraDeckCardIds: st.deckDraftExtra },
          'PUT',
        );
        st.run = data.run;
        syncDeckDraftFromRun();
        showToast('Deck da run salvo com sucesso!');
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    st.root.querySelector('#ygo-reset-deck')?.addEventListener('click', () => {
      syncDeckDraftFromRun();
      render();
    });

    st.root.querySelector('#ygo-deck-search-btn')?.addEventListener('click', async () => {
      const inp = st.root.querySelector('#ygo-deck-search');
      st.searchQuery = inp ? inp.value.trim() : '';
      try {
        const data = await apiGet(`/api/ygo/cards?q=${encodeURIComponent(st.searchQuery)}&limit=150`);
        cacheCards(data.cards);
        st.searchResults = data.cards;
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Free Duel Sandbox events
    st.root.querySelector('#ygo-free-theme')?.addEventListener('change', (ev) => {
      st.freeTheme = ev.target.value;
    });
    st.root.querySelector('#ygo-free-diff')?.addEventListener('change', (ev) => {
      st.freeDifficulty = ev.target.value;
    });
    st.root.querySelectorAll('[data-free-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = st.catalog?.starters?.find((s) => s.id === btn.dataset.freePreset);
        if (preset) {
          st.freeDeckMain = [...preset.mainDeckIds];
          st.freeDeckExtra = [...preset.extraDeckIds];
          render();
        }
      });
    });
    st.root.querySelector('#ygo-free-clear')?.addEventListener('click', () => {
      st.freeDeckMain = [];
      st.freeDeckExtra = [];
      render();
    });
    st.root.querySelectorAll('[data-free-rem-main]').forEach((el) => {
      el.addEventListener('click', () => {
        st.freeDeckMain.splice(Number(el.dataset.freeRemMain), 1);
        render();
      });
    });
    st.root.querySelectorAll('[data-free-rem-extra]').forEach((el) => {
      el.addEventListener('click', () => {
        st.freeDeckExtra.splice(Number(el.dataset.freeRemExtra), 1);
        render();
      });
    });
    st.root.querySelectorAll('[data-free-add]').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = Number(el.dataset.freeAdd);
        const c = st.cardCache.get(cid);
        const count =
          st.freeDeckMain.filter((id) => id === cid).length +
          st.freeDeckExtra.filter((id) => id === cid).length;
        if (count >= 3) {
          showToast('Máximo de 3 cópias por carta.', true);
          return;
        }
        if (c?.isExtraDeck) {
          if (st.freeDeckExtra.length < 15) st.freeDeckExtra.push(cid);
        } else if (st.freeDeckMain.length < 60) {
          st.freeDeckMain.push(cid);
        }
        render();
      });
    });

    st.root.querySelector('#ygo-free-search-btn')?.addEventListener('click', async () => {
      const inp = st.root.querySelector('#ygo-free-search');
      const chk = st.root.querySelector('#ygo-free-sync');
      st.freeSearchQuery = inp ? inp.value.trim() : '';
      st.searchSyncRemote = Boolean(chk?.checked);
      st.searchLoading = true;
      render();
      try {
        const url = `/api/ygo/cards?q=${encodeURIComponent(st.freeSearchQuery)}&limit=120${st.searchSyncRemote ? '&syncRemote=true' : ''}`;
        const data = await apiGet(url);
        cacheCards(data.cards);
        st.freeSearchResults = data.cards;
      } catch (err) {
        showToast(err.message, true);
      } finally {
        st.searchLoading = false;
        render();
      }
    });

    st.root.querySelector('#ygo-start-free-duel')?.addEventListener('click', async () => {
      try {
        playSfx('summon');
        const data = await apiPost('/api/ygo/duel/free', {
          playerDeckIds: st.freeDeckMain,
          playerExtraDeckIds: st.freeDeckExtra,
          opponentTheme: st.freeTheme,
          difficulty: st.freeDifficulty,
        });
        st.duel = data.duel;
        cacheCards(st.duel.cards);
        st.displayedLp.player = st.duel.state.players.player.lp;
        st.displayedLp.ai = st.duel.state.players.ai.lp;
        st.tab = 'duel';
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // Assets reload
    st.root.querySelector('#ygo-reload-assets')?.addEventListener('click', async () => {
      try {
        const res = await apiGet('/api/ygo/assets');
        st.assets = res.assets;
        showToast(`Assets recarregados (${st.assets.totalFiles} arquivo(s)).`);
        render();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  /* ================= WINDOW REGISTRATION ================= */
  function openYgoApp() {
    if (!OS.wm) return;
    OS.wm.openCustomWindow({
      id: 'ygo-roguelike',
      title: 'DUEL DECK // YGO ROGUELIKE',
      shortTitle: 'Duel Deck',
      icon: '🃏',
      tag: 'ROGUELITE · YGOPRO',
      accent: '#F2A03D',
      width: 1180,
      height: 740,
      persistent: true,
      mount(container) {
        container.innerHTML = '';
        const wrap = document.createElement('div');
        wrap.className = 'ygo-app';
        container.appendChild(wrap);
        st.root = wrap;
        render();
        void loadInitialData();
      },
    });
    if (st.root) {
      void loadInitialData();
    }
  }

  function init() {
    OS.registerNativeApp?.('ygo-roguelike', openYgoApp);
    OS.registerArcadeGame?.({
      id: 'ygo-roguelike',
      icon: '🃏',
      title: 'DUEL DECK // YGO ROGUELIKE',
      description:
        'Yu-Gi-Oh! Roguelike (YGOPro2 + YGOIdle + Next Gen Duelist) com artes oficiais YGOProDeck, Extra Deck, Chain LIFO, 22 relíquias, Booster Packs e 3 Atos.',
      accent: '#F2A03D',
      open: openYgoApp,
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
