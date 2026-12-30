/**
 * Cyberdeck OS Native App: Unified Arcade / Game Hub
 *
 * Groups inside a single desktop app:
 *  - Catálogo Unificado (extensible via CyberdeckOS.registerArcadeGame for Stage 5 native games)
 *  - CyberBomb v2 (embedded SNES Bomberman arena + Bots + 3 Arenas)
 *  - Emuladores WebAssembly (GBA, SNES, PlayStation 1 via EmulatorJS):
 *      * Local PC ROM loading in browser memory (zero permanent upload)
 *      * Server-side Save States (5 slots per game via /api/emulators/saves)
 *      * CRT/Scanlines filter, Cyberdeck Bezel, Fullscreen mode
 *      * Universal Mobile /pad (arcade_full A/B/X/Y/L/R/START/SELECT) + USB/BT Gamepad API + PC Keyboard
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const STAGE5_NATIVE_GAMES = [
    {
      id: 'bubble_bobble',
      icon: '🫧',
      title: 'Bubble Bobble Co-op',
      shortName: 'Bubble Co-op',
      accent: '#05AFF2',
      modeTag: 'CO-OP · 1–2P',
      description: 'Prenda inimigos em bolhas neon, estoure-as para pontuar e avance pelas fases em co-op ou com Bot.',
      controlsHint: 'P1: WASD + Espaço(Pulo) + F(Bolha) · P2: Setas + Enter(Pulo) + Shift(Bolha) · /pad & USB/BT',
    },
    {
      id: 'pong_hockey',
      icon: '🏒',
      title: 'Pong / Air Hockey',
      shortName: 'Pong/Hockey',
      accent: '#54D930',
      modeTag: 'PVP · VS BOT',
      description: 'Duelo de reflexo rápido: alterne entre Pong clássico e Air Hockey 2D com física elástica até 7 pontos.',
      controlsHint: 'P1: W/S (ou WASD no Hockey) · P2: Setas (ou Bot CPU) · /pad & USB/BT',
    },
    {
      id: 'snake_mp',
      icon: '🐍',
      title: 'Snake Multiplayer',
      shortName: 'Snake MP',
      accent: '#54D930',
      modeTag: 'ARENA · 2–4P',
      description: 'Arena competitiva neon para até 4 cobras (humanos + Bots). Coma frutas, cresça e elimine rivais.',
      controlsHint: 'P1: WASD · P2: Setas · P3/P4: /pad ou Gamepad USB/BT',
    },
    {
      id: 'tetris_vs',
      icon: '🧱',
      title: 'Tetris Versus',
      shortName: 'Tetris VS',
      accent: '#F2A03D',
      modeTag: 'VERSUS · LIXO',
      description: 'Duelo de blocos lado a lado (PvP ou vs Bot). Limpe 2+ linhas para enviar linhas de lixo ao oponente!',
      controlsHint: 'P1: A/D mover, S descer, W/Espaço girar, F cair · P2: Setas + Enter(girar) + Shift(cair)',
    },
    {
      id: 'pacman_coop',
      icon: 'ᗧ',
      title: 'Pac-Man Co-op',
      shortName: 'Pac Co-op',
      accent: '#F2A03D',
      modeTag: 'CO-OP · MAZE',
      description: 'Labirinto cooperativo: colete todas as pastilhas com seu parceiro (ou Bot) e vire o jogo com Super-Pastilhas.',
      controlsHint: 'P1: WASD · P2: Setas (ou Bot CPU) · /pad & Gamepad USB/BT',
    },
    {
      id: 'dungeon_coop',
      icon: '⚔️',
      title: 'Dungeon Crawler Co-op',
      shortName: 'Dungeon',
      accent: '#F25430',
      modeTag: 'CO-OP · ROGUE',
      description: 'Exploração top-down cooperativa em salas procedurais: derrote monstros, pegue a chave e avance andares.',
      controlsHint: 'P1: WASD + Espaço(Atirar) + F(Dash) · P2: Setas + Enter(Atirar) + Shift(Dash)',
    },
  ];

  const registeredGames = [];

  OS.registerArcadeGame = function registerArcadeGame(gameDef) {
    if (!gameDef || !gameDef.id) return;
    const idx = registeredGames.findIndex((g) => g.id === gameDef.id);
    if (idx !== -1) registeredGames[idx] = gameDef;
    else registeredGames.push(gameDef);
  };

  const st = {
    root: null,
    activeTab: 'catalog', // 'catalog' | 'cyberbomb' | 'arcade' | 'emulators'
    bombermanMounted: false,
    systems: [
      {
        id: 'gba',
        name: 'Game Boy Advance (GBA)',
        shortName: 'GBA',
        ejsCore: 'gba',
        extensions: ['.gba', '.gb', '.gbc', '.zip'],
        accent: '#05AFF2',
        description: 'Portátil 32-bit (mGBA). Suporta .gba, .gb, .gbc e .zip.',
      },
      {
        id: 'snes',
        name: 'Super Nintendo (SNES)',
        shortName: 'SNES',
        ejsCore: 'snes',
        extensions: ['.sfc', '.smc', '.fig', '.zip'],
        accent: '#54D930',
        description: 'Console 16-bit (Snes9x). Suporta .sfc, .smc, .fig e .zip.',
      },
      {
        id: 'psx',
        name: 'PlayStation 1 (PS1)',
        shortName: 'PS1',
        ejsCore: 'psx',
        extensions: ['.chd', '.pbp', '.iso', '.bin', '.img', '.cue', '.zip'],
        accent: '#F2A03D',
        description: 'Console PlayStation 1 (PCSX-ReARMed). Suporta .chd, .pbp, .iso, .bin, .img, .cue e .zip + BIOS opcional.',
      },
    ],
    arcadeCatalog: STAGE5_NATIVE_GAMES.slice(),
    arcadeState: null,
    arcadeSse: null,
    arcadeKeysBound: false,
    heldArcadeKeys: new Map(), // keyCode -> { slot, button }
    loaderBase: 'https://cdn.emulatorjs.org/stable/data/',
    selectedSystem: 'gba',
    romFile: null,
    romFileName: '',
    romBuffer: null,
    romSessionUrl: '',
    biosBuffer: null,
    biosFileName: '',
    pendingBootSeq: 0,
    sentBootSeq: 0,
    gameKey: '',
    gameTitle: '',
    crtEnabled: true,
    bezelEnabled: true,
    saves: [],
    padSse: null,
    padUrl: '',
    padQrSvg: '',
    gamepadBound: false,
    messageBound: false,
    lastGamepadDir: new Map(), // gpIndex -> dir | null
  };

  function showToast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isErr ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function sanitizeKey(str) {
    return (
      String(str || '')
        .toLowerCase()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 56) || 'rom_local'
    );
  }

  function getSystemInfo(id) {
    return st.systems.find((s) => s.id === id) || st.systems[0];
  }

  function isEmulatorTabActive() {
    if (st.activeTab !== 'emulators' || !st.root) return false;
    const win = st.root.closest('.os-win');
    if (!win) return false;
    return !win.classList.contains('is-hidden') && !win.classList.contains('is-minimized');
  }

  function isArcadeTabActive() {
    if (st.activeTab !== 'arcade' || !st.root) return false;
    const win = st.root.closest('.os-win');
    if (!win) return false;
    return !win.classList.contains('is-hidden') && !win.classList.contains('is-minimized');
  }

  // ================= STAGE 5 NATIVE ARCADE GAMES ENGINE BRIDGE =================
  function sendArcadeInput(slot, button, pressed) {
    fetch('/api/arcade/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot, button, pressed: Boolean(pressed) }),
      keepalive: true,
    }).catch(() => {});
  }

  async function selectNativeArcadeGame(gameId, opts) {
    try {
      const res = await fetch('/api/arcade/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameId, ...(opts || {}) }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.state) {
        applyArcadeState(data.state);
      }
    } catch {}
  }

  async function sendArcadeControl(action, extra) {
    try {
      const res = await fetch('/api/arcade/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      const data = await res.json();
      if (res.ok && data.ok && data.state) {
        applyArcadeState(data.state);
      }
    } catch {}
  }

  function renderArcadeGamePills() {
    const wrap = st.root?.querySelector('#ah-arcade-pills');
    if (!wrap) return;
    const activeId = st.arcadeState?.activeGameId || 'bubble_bobble';
    wrap.innerHTML = st.arcadeCatalog
      .map(
        (g) => `
        <button type="button" class="ah-sys-pill${g.id === activeId ? ' is-selected' : ''}" data-arcade-game="${escapeHtml(g.id)}" style="--pill-color:${g.accent || '#54D930'}">
          ${escapeHtml(g.icon)} ${escapeHtml(g.shortName || g.title)}
        </button>
      `,
      )
      .join('');

    wrap.querySelectorAll('[data-arcade-game]').forEach((btn) => {
      btn.addEventListener('click', () => {
        void selectNativeArcadeGame(btn.dataset.arcadeGame);
      });
    });
  }

  function applyArcadeState(state) {
    if (!state) return;
    st.arcadeState = state;
    renderArcadeGamePills();

    const headlineEl = st.root?.querySelector('#ah-arcade-headline');
    if (headlineEl) headlineEl.textContent = state.headline || '';

    const hintEl = st.root?.querySelector('#ah-arcade-controls-hint');
    if (hintEl) hintEl.textContent = state.meta?.controlsHint || '';

    const botBtn = st.root?.querySelector('#ah-arcade-btn-bot');
    if (botBtn) {
      botBtn.textContent = state.botEnabled ? '🤖 Bot P2: ON' : '🤖 Bot P2: OFF';
    }

    const varBtn = st.root?.querySelector('#ah-arcade-btn-variant');
    if (varBtn) {
      const isPong = state.activeGameId === 'pong_hockey';
      varBtn.classList.toggle('is-hidden', !isPong);
      if (isPong) {
        varBtn.textContent =
          state.variant === 'air_hockey' ? '🏒 Modo: Air Hockey' : '🏓 Modo: Pong Clássico';
      }
    }

    const startBtn = st.root?.querySelector('#ah-arcade-btn-start');
    if (startBtn) {
      startBtn.textContent = state.status === 'playing' ? '⚡ Em Jogo' : '▶ Iniciar';
    }

    const canvas = st.root?.querySelector('#ah-arcade-canvas');
    if (canvas && OS.arcadeRenderer) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        OS.arcadeRenderer.render(ctx, canvas.width, canvas.height, state);
      }
    }
  }

  function connectArcadeSse() {
    if (st.arcadeSse) {
      try {
        st.arcadeSse.close();
      } catch {}
    }
    const es = new EventSource('/api/arcade/stream');
    st.arcadeSse = es;
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'arcade_state' && msg.state) {
          applyArcadeState(msg.state);
        }
      } catch {}
    };
  }

  function releaseAllHeldArcadeKeys() {
    if (st.heldArcadeKeys.size === 0) return;
    for (const mapped of st.heldArcadeKeys.values()) {
      sendArcadeInput(mapped.slot, mapped.button, false);
    }
    st.heldArcadeKeys.clear();
  }

  function bindArcadeKeyboardOnce() {
    if (st.arcadeKeysBound) return;
    st.arcadeKeysBound = true;

    const mapKey = (code) => {
      // Player 1 (WASD + Space = A, F/ShiftLeft = B)
      if (code === 'KeyW') return { slot: 0, button: 'up' };
      if (code === 'KeyS') return { slot: 0, button: 'down' };
      if (code === 'KeyA') return { slot: 0, button: 'left' };
      if (code === 'KeyD') return { slot: 0, button: 'right' };
      if (code === 'Space') return { slot: 0, button: 'A' };
      if (code === 'KeyF' || code === 'ShiftLeft') return { slot: 0, button: 'B' };
      // Player 2 (Arrow keys + Enter/KeyK = A, ShiftRight/KeyL = B)
      if (code === 'ArrowUp') return { slot: 1, button: 'up' };
      if (code === 'ArrowDown') return { slot: 1, button: 'down' };
      if (code === 'ArrowLeft') return { slot: 1, button: 'left' };
      if (code === 'ArrowRight') return { slot: 1, button: 'right' };
      if (code === 'Enter' || code === 'KeyK') return { slot: 1, button: 'A' };
      if (code === 'ShiftRight' || code === 'KeyL') return { slot: 1, button: 'B' };
      return null;
    };

    window.addEventListener('keydown', (ev) => {
      if (!isArcadeTabActive()) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const mapped = mapKey(ev.code);
      if (!mapped) return;
      ev.preventDefault();
      if (!ev.repeat) {
        st.heldArcadeKeys.set(ev.code, mapped);
        sendArcadeInput(mapped.slot, mapped.button, true);
      }
    });

    window.addEventListener('keyup', (ev) => {
      const held = st.heldArcadeKeys.get(ev.code);
      if (held) {
        st.heldArcadeKeys.delete(ev.code);
        sendArcadeInput(held.slot, held.button, false);
        return;
      }
      if (!isArcadeTabActive()) return;
      const mapped = mapKey(ev.code);
      if (!mapped) return;
      sendArcadeInput(mapped.slot, mapped.button, false);
    });

    window.addEventListener('blur', releaseAllHeldArcadeKeys);
  }

  // ================= UNIVERSAL /PAD & GAMEPAD BRIDGE =================
  function publishPadProfileForTab(tab) {
    if (tab !== 'arcade') {
      releaseAllHeldArcadeKeys();
    }
    if (tab === 'cyberbomb') {
      OS.syncCyberBombPadProfile?.();
      return;
    }
    if (tab === 'arcade') {
      if (st.arcadeState?.meta) {
        const m = st.arcadeState.meta;
        fetch('/api/pad/profile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gameId: m.id,
            title: m.shortName || m.title,
            layout: m.padLayout || 'dpad_2btn',
            buttonLabels: m.buttonLabels || { A: 'A', B: 'B', START: 'START' },
          }),
        }).catch(() => {});
      } else {
        void selectNativeArcadeGame('bubble_bobble');
      }
      return;
    }
    if (tab === 'emulators') {
      const sys = getSystemInfo(st.selectedSystem);
      fetch('/api/pad/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameId: `emu_${sys.id}`,
          title: sys.shortName,
          layout: 'arcade_full',
          buttonLabels: { A: 'A', B: 'B', X: 'X', Y: 'Y', L: 'L', R: 'R', START: 'START', SELECT: 'SELECT' },
        }),
      }).catch(() => {});
    }
  }

  function sendInputToEmulatorFrame(button, pressed, slot) {
    const iframe = st.root?.querySelector('#ah-emu-iframe');
    if (!iframe?.contentWindow) return;
    iframe.contentWindow.postMessage(
      { type: 'ejs:input', button, pressed: Boolean(pressed), slot: slot || 0 },
      window.location.origin,
    );
  }

  function connectPadSse() {
    if (st.padSse) {
      try {
        st.padSse.close();
      } catch {}
    }
    const es = new EventSource('/api/pad/stream');
    st.padSse = es;
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'pad_input' && msg.input && isEmulatorTabActive()) {
          sendInputToEmulatorFrame(msg.input.button, msg.input.pressed, msg.input.slot || 0);
        }
      } catch {}
    };
  }

  function bindGamepadBridgeOnce() {
    if (st.gamepadBound || !OS.bus) return;
    st.gamepadBound = true;

    const refreshPadBadge = () => {
      const badge = st.root?.querySelector('#ah-gamepad-chip');
      if (!badge) return;
      const list = OS.gamepad?.listConnected?.() || [];
      badge.textContent = `🎮 ${list.length} USB/BT`;
      badge.classList.toggle('is-green', list.length > 0);
    };

    OS.bus.on('gamepad:connected', refreshPadBadge);
    OS.bus.on('gamepad:disconnected', refreshPadBadge);

    OS.bus.on('gamepad:dir', (ev) => {
      const emuActive = isEmulatorTabActive();
      const arcadeActive = isArcadeTabActive();
      if (!emuActive && !arcadeActive) return;
      const prev = st.lastGamepadDir.get(ev.index) || null;
      if (prev && prev !== ev.direction) {
        if (emuActive) sendInputToEmulatorFrame(prev, false, ev.index);
        if (arcadeActive) sendArcadeInput(ev.index % 4, prev, false);
      }
      st.lastGamepadDir.set(ev.index, ev.direction || null);
      if (ev.direction) {
        if (emuActive) sendInputToEmulatorFrame(ev.direction, true, ev.index);
        if (arcadeActive) sendArcadeInput(ev.index % 4, ev.direction, true);
      }
    });

    OS.bus.on('gamepad:button', (ev) => {
      if (isEmulatorTabActive()) {
        sendInputToEmulatorFrame(ev.button, ev.pressed, ev.index);
      } else if (isArcadeTabActive()) {
        sendArcadeInput(ev.index % 4, ev.button, ev.pressed);
      }
    });
  }

  // ================= EMULATOR FRAME & SERVER SAVE STATES =================
  async function loadSystemsAndQr() {
    try {
      const res = await fetch('/api/emulators/systems');
      const data = await res.json();
      if (res.ok && data.ok) {
        if (Array.isArray(data.systems) && data.systems.length > 0) {
          st.systems = data.systems;
        }
        if (data.loaderBase) st.loaderBase = data.loaderBase;
      }
    } catch {}

    try {
      const res = await fetch('/api/network/lan?path=/pad');
      const data = await res.json();
      if (res.ok && data.ok) {
        st.padUrl = data.targetUrl || `${data.lanUrl}/pad`;
        st.padQrSvg = data.qrSvg || '';
      }
    } catch {
      st.padUrl = `${window.location.origin}/pad`;
    }

    renderSystemPills();
    renderPadQrMini();
  }

  async function refreshServerSaves() {
    if (!st.gameKey) {
      st.saves = [];
      renderSaveSlots();
      return;
    }
    try {
      const res = await fetch(`/api/emulators/saves?gameKey=${encodeURIComponent(st.gameKey)}`);
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.saves)) {
        st.saves = data.saves;
      }
    } catch {
      st.saves = [];
    }
    renderSaveSlots();
  }

  function renderSaveSlots() {
    const wrap = st.root?.querySelector('#ah-slots-list');
    if (!wrap) return;
    const bySlot = new Map(st.saves.map((s) => [s.slot, s]));
    const hasRom = Boolean(st.romBuffer && st.gameKey);

    let html = '';
    for (let slot = 1; slot <= 5; slot++) {
      const item = bySlot.get(slot);
      const meta = item
        ? `${formatBytes(item.sizeBytes)} · ${new Date(item.updatedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
        : hasRom
        ? 'Vazio (pronto)'
        : 'Carregue uma ROM';
      html += `
        <div class="ah-save-slot${item ? ' has-data' : ''}">
          <div class="ah-save-slot__meta">
            <strong>SLOT ${slot}</strong>
            <small>${escapeHtml(meta)}</small>
          </div>
          <div class="ah-save-slot__btns">
            <button type="button" class="ah-mini-btn" data-save-slot="${slot}" ${hasRom ? '' : 'disabled'} title="Salvar estado no servidor">💾</button>
            <button type="button" class="ah-mini-btn" data-load-slot="${slot}" ${item && hasRom ? '' : 'disabled'} title="Carregar estado do servidor">📂</button>
            <button type="button" class="ah-mini-btn ah-mini-btn--danger" data-del-slot="${slot}" ${item ? '' : 'disabled'} title="Excluir Save State">🗑</button>
          </div>
        </div>
      `;
    }
    wrap.innerHTML = html;

    wrap.querySelectorAll('[data-save-slot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number.parseInt(btn.dataset.saveSlot, 10);
        const iframe = st.root?.querySelector('#ah-emu-iframe');
        iframe?.contentWindow?.postMessage(
          { type: 'ejs:save-state', slot },
          window.location.origin,
        );
      });
    });

    wrap.querySelectorAll('[data-load-slot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slot = Number.parseInt(btn.dataset.loadSlot, 10);
        await loadSaveStateFromServer(slot);
      });
    });

    wrap.querySelectorAll('[data-del-slot]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slot = Number.parseInt(btn.dataset.delSlot, 10);
        try {
          const res = await fetch(
            `/api/emulators/saves/${encodeURIComponent(st.gameKey)}/${slot}`,
            { method: 'DELETE' },
          );
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao excluir.');
          st.saves = data.saves || [];
          renderSaveSlots();
          showToast(`Slot ${slot} removido do servidor.`);
        } catch (err) {
          showToast(err.message || 'Erro ao excluir save.', true);
        }
      });
    });
  }

  async function uploadSaveStateToServer(slot, arrayBuffer) {
    if (!st.gameKey) return;
    try {
      const res = await fetch('/api/emulators/saves', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Game-Key': encodeURIComponent(st.gameKey),
          'X-System': encodeURIComponent(st.selectedSystem),
          'X-Game-Title': encodeURIComponent(st.gameTitle || st.gameKey),
          'X-Slot': String(slot),
        },
        body: arrayBuffer,
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      st.saves = data.saves || [];
      renderSaveSlots();
      showToast(`💾 Save State gravado no servidor (Slot ${slot} · ${formatBytes(data.save.sizeBytes)})!`);
    } catch (err) {
      showToast(err.message || 'Falha ao gravar Save State no servidor.', true);
    }
  }

  async function loadSaveStateFromServer(slot) {
    if (!st.gameKey) return;
    try {
      const res = await fetch(
        `/api/emulators/saves/${encodeURIComponent(st.gameKey)}/${slot}?raw=1`,
      );
      if (!res.ok) {
        throw new Error(`Slot ${slot} não encontrado no servidor.`);
      }
      const buf = await res.arrayBuffer();
      const iframe = st.root?.querySelector('#ah-emu-iframe');
      iframe?.contentWindow?.postMessage(
        { type: 'ejs:load-state', slot, buffer: buf },
        window.location.origin,
        [buf],
      );
    } catch (err) {
      showToast(err.message || 'Erro ao carregar Save State.', true);
    }
  }

  function recreateEmulatorIframe() {
    const cabinet = st.root?.querySelector('#ah-cabinet');
    if (!cabinet) return null;
    const oldIframe = cabinet.querySelector('#ah-emu-iframe');
    if (oldIframe) {
      oldIframe.onload = null;
      try {
        oldIframe.src = 'about:blank';
      } catch {}
      oldIframe.remove();
    }
    const fresh = document.createElement('iframe');
    fresh.id = 'ah-emu-iframe';
    fresh.className = 'ah-emu-iframe';
    fresh.title = 'Emulador WebAssembly Cyberdeck';
    fresh.setAttribute('allow', 'fullscreen; gamepad; autoplay');
    cabinet.appendChild(fresh);
    return fresh;
  }

  function dispatchBootPayloadToFrame() {
    if (!st.root || !st.romBuffer) return;
    if (st.sentBootSeq === st.pendingBootSeq) return;
    const iframe = st.root.querySelector('#ah-emu-iframe');
    if (!iframe?.contentWindow) return;

    st.sentBootSeq = st.pendingBootSeq;
    const sys = getSystemInfo(st.selectedSystem);
    const copy = st.romBuffer.slice(0);
    const payload = {
      type: 'ejs:boot',
      core: sys.ejsCore,
      fileName: st.romFileName || `${st.gameTitle || 'rom'}.gba`,
      gameTitle: st.gameTitle,
      loaderBase: st.loaderBase,
      romBuffer: copy,
      crtEnabled: st.crtEnabled,
    };
    const transfer = [copy];
    if (sys.ejsCore === 'psx' && st.biosBuffer) {
      const biosCopy = st.biosBuffer.slice(0);
      payload.biosBuffer = biosCopy;
      payload.biosFileName = st.biosFileName;
      transfer.push(biosCopy);
    }
    iframe.contentWindow.postMessage(payload, window.location.origin, transfer);
  }

  function bootCurrentRomInFrame() {
    if (!st.romBuffer || !st.root) return;
    // Destroy old iframe completely and create a fresh instance (zero stale window.EJS_* globals!)
    const iframe = recreateEmulatorIframe();
    if (!iframe) return;

    st.pendingBootSeq += 1;
    iframe.onload = () => {
      dispatchBootPayloadToFrame();
    };
    iframe.src = `/emulator-frame?t=${Date.now()}_${st.pendingBootSeq}`;
  }

  function autoDetectSystemFromFile(fileName) {
    const lower = String(fileName || '').toLowerCase();
    if (lower.endsWith('.gba') || lower.endsWith('.gb') || lower.endsWith('.gbc')) return 'gba';
    if (lower.endsWith('.sfc') || lower.endsWith('.smc') || lower.endsWith('.fig')) return 'snes';
    if (
      lower.endsWith('.chd') ||
      lower.endsWith('.pbp') ||
      lower.endsWith('.iso') ||
      lower.endsWith('.bin') ||
      lower.endsWith('.img') ||
      lower.endsWith('.cue')
    ) {
      return 'psx';
    }
    return st.selectedSystem;
  }

  async function handleBiosFileSelected(file) {
    if (!file) return;
    const buf = await file.arrayBuffer();
    st.biosBuffer = buf;
    st.biosFileName = file.name;
    const biosBtn = st.root?.querySelector('#ah-btn-pick-bios');
    if (biosBtn) {
      biosBtn.textContent = `💿 BIOS: ${file.name.slice(0, 18)}`;
      biosBtn.classList.add('btn--primary');
    }
    showToast(`BIOS PS1 carregada (${file.name} · ${formatBytes(file.size)}).`);
    if (st.romBuffer && st.selectedSystem === 'psx') {
      bootCurrentRomInFrame();
    }
  }

  async function handleRomFileSelected(file) {
    if (!file) return;
    const detected = autoDetectSystemFromFile(file.name);
    st.selectedSystem = detected;
    renderSystemPills();

    const sysInfo = getSystemInfo(st.selectedSystem);
    const bezelLabel = st.root?.querySelector('#ah-bezel-sys');
    if (bezelLabel && sysInfo) bezelLabel.textContent = sysInfo.name.toUpperCase();

    const buf = await file.arrayBuffer();
    st.romFile = file;
    st.romFileName = file.name;
    st.romBuffer = buf;
    st.romSessionUrl = '';
    st.gameTitle = file.name.replace(/\.[^.]+$/, '');
    st.gameKey = `${st.selectedSystem}_${sanitizeKey(file.name)}_${file.size}`;

    const nameEl = st.root?.querySelector('#ah-rom-name');
    const metaEl = st.root?.querySelector('#ah-rom-meta');
    if (nameEl) nameEl.textContent = file.name;
    const biosTag = st.selectedSystem === 'psx' && st.biosFileName ? ` · BIOS: ${st.biosFileName}` : '';
    if (metaEl) metaEl.textContent = `${st.selectedSystem.toUpperCase()} · ${formatBytes(file.size)} · Memória Local (Blob URL)${biosTag}`;

    publishPadProfileForTab('emulators');
    await refreshServerSaves();
    bootCurrentRomInFrame();
    showToast(`ROM pronta (${sysInfo?.shortName || st.selectedSystem.toUpperCase()}): ${file.name} — clique em Play na tela!`);
  }

  function bindFrameMessagesOnce() {
    if (st.messageBound) return;
    st.messageBound = true;

    window.addEventListener('message', (ev) => {
      if (ev.origin && ev.origin !== window.location.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ejs:frame-mounted') {
        if (st.pendingBootSeq > st.sentBootSeq) {
          dispatchBootPayloadToFrame();
        }
      } else if (msg.type === 'ejs:retry') {
        if (st.romBuffer) {
          bootCurrentRomInFrame();
          showToast('Emulador recriado do zero.');
        }
      } else if (msg.type === 'ejs:state-data' && msg.buffer) {
        void uploadSaveStateToServer(msg.slot || 1, msg.buffer);
      } else if (msg.type === 'ejs:state-loaded') {
        showToast(`📂 Save State do Slot ${msg.slot} carregado!`);
      } else if (msg.type === 'ejs:error' && msg.message) {
        showToast(msg.message, true);
      }
    });
  }

  // ================= RENDERING HELPERS =================
  function syncSystemUiHints() {
    const info = getSystemInfo(st.selectedSystem);
    const acceptEl = st.root?.querySelector('#ah-rom-input');
    if (acceptEl && info?.extensions) {
      acceptEl.setAttribute('accept', info.extensions.join(','));
    }
    const biosBtn = st.root?.querySelector('#ah-btn-pick-bios');
    if (biosBtn) {
      biosBtn.classList.toggle('is-hidden', st.selectedSystem !== 'psx');
    }
    if (!st.romBuffer) {
      const metaEl = st.root?.querySelector('#ah-rom-meta');
      if (metaEl && info) {
        metaEl.textContent =
          st.selectedSystem === 'psx'
            ? 'Escolha .chd, .pbp, .iso, .bin, .img, .cue ou .zip (BIOS PS1 opcional)'
            : `Escolha ${(info.extensions || []).join(', ')} do PC`;
      }
    }
  }

  function renderSystemPills() {
    const wrap = st.root?.querySelector('#ah-sys-pills');
    if (!wrap) return;
    wrap.innerHTML = st.systems
      .map(
        (sys) => `
        <button type="button" class="ah-sys-pill${sys.id === st.selectedSystem ? ' is-selected' : ''}" data-emu-sys="${sys.id}" style="--pill-color:${sys.accent || '#54D930'}">
          ${escapeHtml(sys.shortName)}
        </button>
      `,
      )
      .join('');

    syncSystemUiHints();

    wrap.querySelectorAll('[data-emu-sys]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.selectedSystem = btn.dataset.emuSys;
        renderSystemPills();
        publishPadProfileForTab('emulators');
        const info = getSystemInfo(st.selectedSystem);
        const bezelLabel = st.root?.querySelector('#ah-bezel-sys');
        if (bezelLabel) bezelLabel.textContent = info.name.toUpperCase();
        if (st.romBuffer) {
          st.gameKey = `${st.selectedSystem}_${sanitizeKey(st.gameTitle)}_${st.romBuffer.byteLength}`;
          void refreshServerSaves();
          bootCurrentRomInFrame();
        }
      });
    });
  }

  function renderPadQrMini() {
    const svgWrap = st.root?.querySelector('#ah-pad-qr-svg');
    const urlEl = st.root?.querySelector('#ah-pad-qr-url');
    if (svgWrap && st.padQrSvg) svgWrap.innerHTML = st.padQrSvg;
    if (urlEl) urlEl.textContent = st.padUrl || `${window.location.origin}/pad`;

    const svgWrap2 = st.root?.querySelector('#ah-arcade-qr-svg');
    const urlEl2 = st.root?.querySelector('#ah-arcade-qr-url');
    if (svgWrap2 && st.padQrSvg) svgWrap2.innerHTML = st.padQrSvg;
    if (urlEl2) urlEl2.textContent = st.padUrl || `${window.location.origin}/pad`;
  }

  function switchTab(tabId) {
    st.activeTab = tabId;
    st.root?.querySelectorAll('[data-ah-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.ahTab === tabId);
    });
    st.root?.querySelector('#ah-view-catalog')?.classList.toggle('is-hidden', tabId !== 'catalog');
    st.root?.querySelector('#ah-view-cyberbomb')?.classList.toggle('is-hidden', tabId !== 'cyberbomb');
    st.root?.querySelector('#ah-view-arcade')?.classList.toggle('is-hidden', tabId !== 'arcade');
    st.root?.querySelector('#ah-view-emulators')?.classList.toggle('is-hidden', tabId !== 'emulators');

    if (tabId === 'cyberbomb' && !st.bombermanMounted) {
      const mountTarget = st.root?.querySelector('#ah-cyberbomb-host');
      if (mountTarget && typeof OS.mountCyberBombInto === 'function') {
        st.bombermanMounted = true;
        OS.mountCyberBombInto(mountTarget);
      }
    }

    if (tabId === 'arcade') {
      renderArcadeGamePills();
      if (st.arcadeState) applyArcadeState(st.arcadeState);
    }

    publishPadProfileForTab(tabId);
  }

  function openNativeArcadeGame(gameId) {
    switchTab('arcade');
    void selectNativeArcadeGame(gameId);
  }

  function renderCatalog() {
    const extraGamesHtml = registeredGames
      .map(
        (g) => `
        <article class="ah-card" style="--card-accent:${g.accent || '#54D930'}">
          <div class="ah-card__top">
            <span class="ah-card__icon">${escapeHtml(g.icon || '🎮')}</span>
            <span class="ah-card__tag">NATIVO</span>
          </div>
          <h4 class="ah-card__title">${escapeHtml(g.title)}</h4>
          <p class="ah-card__desc">${escapeHtml(g.description || '')}</p>
          <button type="button" class="btn btn--primary btn--sm" data-launch-reg="${escapeHtml(g.id)}">▶ Jogar</button>
        </article>
      `,
      )
      .join('');

    const stage5CardsHtml = st.arcadeCatalog
      .map(
        (g) => `
        <article class="ah-card" style="--card-accent:${g.accent || '#05AFF2'}">
          <div class="ah-card__top">
            <span class="ah-card__icon">${escapeHtml(g.icon)}</span>
            <span class="ah-card__tag">${escapeHtml(g.modeTag || 'NATIVO')}</span>
          </div>
          <h4 class="ah-card__title">${escapeHtml(g.title)}</h4>
          <p class="ah-card__desc">${escapeHtml(g.description || '')}</p>
          <button type="button" class="btn btn--primary btn--sm" data-open-arcade="${escapeHtml(g.id)}">▶ Jogar Agora</button>
        </article>
      `,
      )
      .join('');

    const emuCardsHtml = st.systems
      .map(
        (sys) => `
        <article class="ah-card" style="--card-accent:${sys.accent}">
          <div class="ah-card__top">
            <span class="ah-card__icon">👾</span>
            <span class="ah-card__tag">WASM · ${escapeHtml(sys.shortName)}</span>
          </div>
          <h4 class="ah-card__title">${escapeHtml(sys.name)}</h4>
          <p class="ah-card__desc">${escapeHtml(sys.description || '')}</p>
          <button type="button" class="btn btn--sm" data-open-emu="${sys.id}">▶ Abrir ${escapeHtml(sys.shortName)}</button>
        </article>
      `,
      )
      .join('');

    return `
      <div class="ah-catalog">
        <div class="ah-section-head">
          <h3>🎮 Jogos Nativos Multiplayer &amp; Co-op (1–4P + /pad + Gamepad USB/BT)</h3>
          <span>7 Jogos REA Ativos</span>
        </div>
        <div class="ah-grid">
          <article class="ah-card" style="--card-accent:#F25430">
            <div class="ah-card__top">
              <span class="ah-card__icon">💣</span>
              <span class="ah-card__tag">SNES v2 · ATIVO</span>
            </div>
            <h4 class="ah-card__title">CyberBomb v2</h4>
            <p class="ah-card__desc">Bomberman multiplayer 1–4 jogadores + Bots IA, grade SNES, power-up Chute de Bomba e 3 arenas (Clássico, Gelo/Esteiras e Morte Súbita).</p>
            <button type="button" class="btn btn--primary btn--sm" id="ah-cat-open-bomb">▶ Abrir CyberBomb v2</button>
          </article>
          ${stage5CardsHtml}
          ${extraGamesHtml}
        </div>

        <div class="ah-section-head">
          <h3>👾 Emuladores WebAssembly (ROM Local + Save States no Servidor)</h3>
          <span>GBA · SNES · PS1</span>
        </div>
        <div class="ah-grid">
          ${emuCardsHtml}
        </div>
      </div>
    `;
  }

  // ================= WINDOW MOUNTING =================
  function mountArcadeHubWindow(container) {
    st.root = container;
    st.bombermanMounted = false;

    const initialPads = OS.gamepad?.listConnected?.() || [];

    container.innerHTML = `
      <div class="ah-shell">
        <nav class="ah-nav" aria-label="Navegação do Arcade Hub">
          <div class="ah-tabs">
            <button type="button" class="ah-tab is-active" data-ah-tab="catalog">🕹️ Catálogo</button>
            <button type="button" class="ah-tab" data-ah-tab="cyberbomb">💣 CyberBomb v2</button>
            <button type="button" class="ah-tab" data-ah-tab="arcade">🎮 Jogos Nativos (6)</button>
            <button type="button" class="ah-tab" data-ah-tab="emulators">👾 Emuladores (GBA · SNES · PS1)</button>
          </div>
          <div class="ah-nav-status">
            <span class="ah-chip${initialPads.length > 0 ? ' is-green' : ''}" id="ah-gamepad-chip">🎮 ${initialPads.length} USB/BT</span>
            <button type="button" class="btn btn--sm" id="ah-btn-open-pad">📱 Abrir /pad</button>
          </div>
        </nav>

        <!-- TAB 1: CATÁLOGO UNIFICADO -->
        <section class="ah-view" id="ah-view-catalog">
          ${renderCatalog()}
        </section>

        <!-- TAB 2: CYBERBOMB v2 EMBUTIDO -->
        <section class="ah-view is-hidden" id="ah-view-cyberbomb">
          <div id="ah-cyberbomb-host" style="height:100%;display:flex;flex-direction:column;"></div>
        </section>

        <!-- TAB 3: JOGOS NATIVOS STAGE 5 (6 JOGOS MULTIPLAYER / CO-OP) -->
        <section class="ah-view is-hidden" id="ah-view-arcade">
          <div class="ah-arena-layout">
            <div class="ah-arena-main">
              <div class="ah-emu-toolbar">
                <div class="ah-game-pills" id="ah-arcade-pills"></div>
                <div class="ah-emu-actions">
                  <button type="button" class="btn btn--primary btn--sm" id="ah-arcade-btn-start">▶ Iniciar</button>
                  <button type="button" class="btn btn--sm" id="ah-arcade-btn-reset">↻ Reiniciar</button>
                  <button type="button" class="btn btn--sm" id="ah-arcade-btn-bot">🤖 Bot P2: ON</button>
                  <button type="button" class="btn btn--sm is-hidden" id="ah-arcade-btn-variant">🏓 Modo: Pong</button>
                  <button type="button" class="btn btn--sm" id="ah-arcade-btn-fs">⛶ Tela Cheia</button>
                </div>
              </div>

              <div class="ah-arena-canvas-wrap" id="ah-arcade-stage">
                <canvas id="ah-arcade-canvas" class="ah-arena-canvas" width="800" height="520"></canvas>
              </div>

              <div class="ah-arena-headline">
                <span id="ah-arcade-headline">Selecione um jogo e clique em Iniciar!</span>
              </div>
            </div>

            <aside class="ah-emu-side">
              <div class="ah-side-box">
                <h4><span>🎮 Controles Ativos</span></h4>
                <div class="ah-keymap" id="ah-arcade-controls-hint">
                  P1: WASD + Espaço(A) + F(B) · P2: Setas + Enter(A) + Shift(B) · /pad &amp; Gamepad USB/BT
                </div>
              </div>

              <div class="ah-side-box ah-pad-qr-mini">
                <h4 style="width:100%">
                  <span>📱 Controle Celular (/pad)</span>
                </h4>
                <div class="ah-pad-qr-mini__svg" id="ah-arcade-qr-svg">
                  <span style="color:#070b08;font-size:10px">QR...</span>
                </div>
                <div style="font-size:10px;color:#05aff2;word-break:break-all" id="ah-arcade-qr-url">/pad</div>
                <div class="ah-keymap">
                  O <strong>/pad</strong> adapta automaticamente os botões (ex.: <strong>PULO/BOLHA</strong>, <strong>GIRAR/CAIR</strong>, <strong>ATIRAR/DASH</strong>) para cada jogo!<br/>
                  <strong>USB/BT:</strong> Conecte até 4 controles Xbox/PS/8BitDo.
                </div>
              </div>
            </aside>
          </div>
        </section>

        <!-- TAB 4: EMULADORES WEBASSEMBLY -->
        <section class="ah-view is-hidden" id="ah-view-emulators">
          <div class="ah-emu-layout">
            <div class="ah-emu-left">
              <div class="ah-emu-toolbar">
                <div class="ah-sys-pills" id="ah-sys-pills"></div>
                <div class="ah-emu-actions">
                  <button type="button" class="btn btn--sm" id="ah-btn-crt">📺 CRT: ON</button>
                  <button type="button" class="btn btn--sm" id="ah-btn-bezel">🖥 Moldura: ON</button>
                  <button type="button" class="btn btn--sm" id="ah-btn-fs">⛶ Tela Cheia</button>
                  <button type="button" class="btn btn--sm" id="ah-btn-restart">↻ Reiniciar</button>
                </div>
              </div>

              <div class="ah-rom-bar" id="ah-rom-dropzone">
                <div class="ah-rom-info">
                  <span class="ah-rom-name" id="ah-rom-name">Nenhuma ROM carregada</span>
                  <span style="color:#8ea696" id="ah-rom-meta">Escolha .gba, .sfc, .smc, .chd, .pbp, .iso, .bin ou .zip do PC</span>
                </div>
                <input type="file" id="ah-rom-input" accept=".gba,.gb,.gbc,.sfc,.smc,.fig,.chd,.pbp,.iso,.bin,.img,.cue,.zip" class="is-hidden" />
                <input type="file" id="ah-bios-input" accept=".bin,.rom" class="is-hidden" />
                <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                  <button type="button" class="btn btn--sm is-hidden" id="ah-btn-pick-bios" title="Opcional: selecione scph5501.bin / PSXONPSP660.bin para máxima compatibilidade PS1 (HLE BIOS já funciona sem arquivo)">💿 BIOS PS1 (opcional)</button>
                  <button type="button" class="btn btn--primary btn--sm" id="ah-btn-pick-rom">📂 Escolher ROM do PC</button>
                </div>
              </div>

              <div class="ah-cabinet has-bezel" id="ah-cabinet">
                <div class="ah-bezel-head">
                  <span>ヒロ // CYBERDECK ARCADE CRT</span>
                  <span id="ah-bezel-sys">GAME BOY ADVANCE (GBA)</span>
                </div>
                <iframe
                  id="ah-emu-iframe"
                  class="ah-emu-iframe"
                  src="/emulator-frame"
                  title="Emulador WebAssembly Cyberdeck"
                  allow="fullscreen; gamepad; autoplay"
                ></iframe>
              </div>
            </div>

            <aside class="ah-emu-side">
              <div class="ah-side-box">
                <h4>
                  <span>💾 Save States (Servidor)</span>
                  <button type="button" class="ah-mini-btn" id="ah-btn-refresh-saves" title="Atualizar lista">↻</button>
                </h4>
                <div class="ah-slots-list" id="ah-slots-list"></div>
              </div>

              <div class="ah-side-box ah-pad-qr-mini">
                <h4 style="width:100%">
                  <span>📱 Controle /pad (A/B/X/Y/L/R)</span>
                </h4>
                <div class="ah-pad-qr-mini__svg" id="ah-pad-qr-svg">
                  <span style="color:#070b08;font-size:10px">QR...</span>
                </div>
                <div style="font-size:10px;color:#05aff2;word-break:break-all" id="ah-pad-qr-url">/pad</div>
                <div class="ah-keymap">
                  <strong>Teclado PC:</strong> <kbd>Setas</kbd> D-Pad · <kbd>X</kbd> A · <kbd>Z</kbd> B · <kbd>S</kbd> X · <kbd>A</kbd> Y · <kbd>Q</kbd>/<kbd>E</kbd> L/R · <kbd>Enter</kbd> Start · <kbd>V</kbd> Select.<br/>
                  <strong>USB/BT:</strong> Xbox / PlayStation / 8BitDo nativos.
                </div>
              </div>
            </aside>
          </div>
        </section>
      </div>
    `;

    // Tab navigation
    container.querySelectorAll('[data-ah-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.blur();
        switchTab(btn.dataset.ahTab);
      });
    });

    container.querySelector('#ah-cat-open-bomb')?.addEventListener('click', () => {
      switchTab('cyberbomb');
    });

    container.querySelectorAll('[data-open-arcade]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.blur();
        openNativeArcadeGame(btn.dataset.openArcade);
      });
    });

    container.querySelectorAll('[data-open-emu]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.selectedSystem = btn.dataset.openEmu;
        renderSystemPills();
        const info = getSystemInfo(st.selectedSystem);
        const bezelLabel = container.querySelector('#ah-bezel-sys');
        if (bezelLabel) bezelLabel.textContent = info.name.toUpperCase();
        switchTab('emulators');
      });
    });

    container.querySelectorAll('[data-launch-reg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = registeredGames.find((item) => item.id === btn.dataset.launchReg);
        if (g && typeof g.open === 'function') g.open();
      });
    });

    // Stage 5 Native Arcade Arena toolbar buttons (blur after click so Space/Enter stay purely in-game!)
    container.querySelector('#ah-arcade-btn-start')?.addEventListener('click', (ev) => {
      ev.currentTarget.blur();
      void sendArcadeControl('start');
    });
    container.querySelector('#ah-arcade-btn-reset')?.addEventListener('click', (ev) => {
      ev.currentTarget.blur();
      void sendArcadeControl('reset');
    });
    container.querySelector('#ah-arcade-btn-bot')?.addEventListener('click', (ev) => {
      ev.currentTarget.blur();
      void sendArcadeControl('toggle_bot');
    });
    container.querySelector('#ah-arcade-btn-variant')?.addEventListener('click', (ev) => {
      ev.currentTarget.blur();
      const next = st.arcadeState?.variant === 'air_hockey' ? 'pong' : 'air_hockey';
      void sendArcadeControl('set_variant', { variant: next });
    });
    container.querySelector('#ah-arcade-btn-fs')?.addEventListener('click', async (ev) => {
      ev.currentTarget.blur();
      const stage = container.querySelector('#ah-arcade-stage');
      if (!stage) return;
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await stage.requestFullscreen();
      } catch {}
    });

    container.querySelector('#ah-btn-open-pad')?.addEventListener('click', () => {
      window.open(st.padUrl || `${window.location.origin}/pad`, '_blank', 'noopener,noreferrer');
    });

    // ROM & optional PS1 BIOS File Picker + Drag-and-Drop
    const romInput = container.querySelector('#ah-rom-input');
    const biosInput = container.querySelector('#ah-bios-input');
    const dropzone = container.querySelector('#ah-rom-dropzone');
    container.querySelector('#ah-btn-pick-rom')?.addEventListener('click', () => romInput?.click());
    romInput?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (file) void handleRomFileSelected(file);
      ev.target.value = '';
    });
    container.querySelector('#ah-btn-pick-bios')?.addEventListener('click', () => biosInput?.click());
    biosInput?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (file) void handleBiosFileSelected(file);
      ev.target.value = '';
    });

    if (dropzone) {
      dropzone.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        dropzone.classList.add('is-dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
      dropzone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        dropzone.classList.remove('is-dragover');
        const file = ev.dataTransfer?.files?.[0];
        if (file) void handleRomFileSelected(file);
      });
    }

    // Immersion toggles (CRT, Cyberdeck Bezel, Fullscreen, Restart)
    container.querySelector('#ah-btn-crt')?.addEventListener('click', (ev) => {
      st.crtEnabled = !st.crtEnabled;
      ev.currentTarget.textContent = st.crtEnabled ? '📺 CRT: ON' : '📺 CRT: OFF';
      const iframe = container.querySelector('#ah-emu-iframe');
      iframe?.contentWindow?.postMessage(
        { type: 'ejs:crt', enabled: st.crtEnabled },
        window.location.origin,
      );
    });

    container.querySelector('#ah-btn-bezel')?.addEventListener('click', (ev) => {
      st.bezelEnabled = !st.bezelEnabled;
      ev.currentTarget.textContent = st.bezelEnabled ? '🖥 Moldura: ON' : '🖥 Moldura: OFF';
      container.querySelector('#ah-cabinet')?.classList.toggle('has-bezel', st.bezelEnabled);
    });

    container.querySelector('#ah-btn-fs')?.addEventListener('click', async () => {
      const cab = container.querySelector('#ah-cabinet');
      if (!cab) return;
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await cab.requestFullscreen();
      } catch {}
    });

    container.querySelector('#ah-btn-restart')?.addEventListener('click', () => {
      if (!st.romBuffer) {
        showToast('Carregue uma ROM antes de reiniciar.', true);
        return;
      }
      bootCurrentRomInFrame();
      showToast('Emulador reiniciado.');
    });

    container.querySelector('#ah-btn-refresh-saves')?.addEventListener('click', () => {
      void refreshServerSaves();
    });

    bindFrameMessagesOnce();
    bindGamepadBridgeOnce();
    bindArcadeKeyboardOnce();
    connectPadSse();
    connectArcadeSse();
    renderArcadeGamePills();
    renderSaveSlots();
    void loadSystemsAndQr();
    fetch('/api/arcade/state')
      .then((r) => r.json())
      .then((d) => {
        if (d && d.ok && d.state) applyArcadeState(d.state);
      })
      .catch(() => {});
  }

  function openArcadeHubApp(initialTab) {
    OS.wm?.openCustomWindow({
      id: 'arcade-hub',
      title: 'Arcade // Game Hub & Emuladores',
      shortTitle: 'Arcade Hub',
      icon: '🕹️',
      tag: 'ARCADE · WASM + LAN',
      accent: '#F25430',
      width: 1040,
      height: 700,
      persistent: true,
      mount: mountArcadeHubWindow,
    });
    if (typeof initialTab === 'string') {
      setTimeout(() => switchTab(initialTab), 20);
    }
  }

  function init() {
    OS.openArcadeHub = openArcadeHubApp;
    OS.registerNativeApp?.('arcade-hub', () => openArcadeHubApp());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
