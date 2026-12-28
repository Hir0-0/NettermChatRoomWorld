/**
 * Cyberdeck OS Native App: CyberBomb v2 (Local Multiplayer Bomberman Arena)
 *
 * Features:
 *  - Super Bomberman (SNES) grid alignment & smooth corner snapping
 *  - 3 Selectable Arena Modes: Clássico, Gelo & Esteiras, Morte Súbita
 *  - 4 Power-Ups: +B (extra_bomb), +R (blast_range), +S (speed), 👟 KICK (Chute de Bomba)
 *  - Universal Horizontal Mobile Pad QR Code -> http://<IP_LOCAL>:<PORT>/pad
 *  - Physical USB / Bluetooth Gamepad API support (Xbox / PlayStation / 8BitDo — up to 4 pads)
 *  - Lightweight Web Audio API retro SFX with Mute toggle
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const TILE_PX = 48;
  const LOGICAL_W = 13 * TILE_PX;
  const LOGICAL_H = 11 * TILE_PX;
  const MUTE_KEY = 'cyberbomb_sfx_muted';
  const NICK_KEY = 'cyberbomb_pc_nick';

  const SLOT_PRESETS = [
    { slot: 0, color: '#54D930', name: 'P1 · Verde Neon' },
    { slot: 1, color: '#05AFF2', name: 'P2 · Ciano Neon' },
    { slot: 2, color: '#F2A03D', name: 'P3 · Âmbar Neon' },
    { slot: 3, color: '#F25430', name: 'P4 · Coral Neon' },
  ];

  const st = {
    root: null,
    canvas: null,
    ctx2d: null,
    sse: null,
    sseConnected: false,
    arena: null,
    pcPlayerId: null,
    pcSlot: null,
    gamepadPlayers: new Map(), // gamepadIndex -> { playerId, slot, joining }
    lanUrl: '',
    qrSvg: '',
    muted: false,
    audioCtx: null,
    lastEventSeq: 0,
    keyStack: [],
    lastSentDir: null,
    rafId: null,
    keyboardBound: false,
    gamepadBound: false,
  };

  function showToast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isErr ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3000);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ================= RETRO WEB AUDIO API SYNTH =================
  function initMuteState() {
    try {
      st.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      st.muted = false;
    }
  }

  function ensureAudioCtx() {
    if (st.muted) return null;
    try {
      if (!st.audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return null;
        st.audioCtx = new Ctx();
      }
      if (st.audioCtx.state === 'suspended') {
        void st.audioCtx.resume();
      }
      return st.audioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freq, endFreq, durationSec, type, volume, delaySec) {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const start = ctx.currentTime + (delaySec || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'square';
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), start + durationSec);
    }
    gain.gain.setValueAtTime(volume || 0.12, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationSec + 0.01);
  }

  function playExplosionSfx() {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.28);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.5);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.exponentialRampToValueAtTime(110, now + 0.26);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.27);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);

    playTone(130, 38, 0.2, 'sawtooth', 0.16, 0);
  }

  function playSfxForEvent(kind) {
    if (st.muted) return;
    switch (kind) {
      case 'bomb_placed':
        playTone(320, 170, 0.09, 'square', 0.11, 0);
        break;
      case 'bomb_kicked':
        playTone(220, 560, 0.08, 'triangle', 0.14, 0);
        break;
      case 'sudden_death_block':
        playTone(120, 48, 0.11, 'sawtooth', 0.14, 0);
        break;
      case 'explosion':
        playExplosionSfx();
        break;
      case 'powerup_pickup':
        playTone(523, 523, 0.07, 'square', 0.11, 0);
        playTone(659, 659, 0.07, 'square', 0.11, 0.06);
        playTone(880, 1046, 0.12, 'triangle', 0.13, 0.12);
        break;
      case 'player_eliminated':
        playTone(440, 110, 0.28, 'sawtooth', 0.15, 0);
        break;
      case 'round_started':
        playTone(440, 440, 0.08, 'square', 0.1, 0);
        playTone(660, 880, 0.14, 'square', 0.12, 0.09);
        break;
      case 'round_over':
        playTone(523, 523, 0.1, 'square', 0.12, 0);
        playTone(659, 659, 0.1, 'square', 0.12, 0.1);
        playTone(784, 784, 0.1, 'square', 0.12, 0.2);
        playTone(1046, 1046, 0.26, 'triangle', 0.15, 0.3);
        break;
    }
  }

  function processAudioEvents(arena) {
    if (!arena || !Array.isArray(arena.recentEvents)) return;
    if (st.lastEventSeq === 0 && arena.recentEvents.length > 0) {
      st.lastEventSeq = arena.recentEvents[arena.recentEvents.length - 1].seq || 0;
      return;
    }
    const playedKinds = new Set();
    for (const ev of arena.recentEvents) {
      if (ev.seq > st.lastEventSeq) {
        st.lastEventSeq = ev.seq;
        if (!playedKinds.has(ev.kind)) {
          playedKinds.add(ev.kind);
          playSfxForEvent(ev.kind);
        }
      }
    }
  }

  // ================= NETWORK & API HELPERS =================
  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'Resposta inválida' }));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function syncUniversalPadProfile() {
    apiPost('/api/pad/profile', {
      gameId: 'cyberbomb',
      title: 'CyberBomb',
      layout: 'bomberman',
      buttonLabels: { A: 'BOMBA', START: 'START' },
    }).catch(() => {});
  }

  async function refreshLanQr() {
    try {
      const res = await fetch('/api/network/lan?path=/pad');
      const data = await res.json();
      if (res.ok && data.ok) {
        st.lanUrl = data.targetUrl || `${data.lanUrl}/pad`;
        st.qrSvg = data.qrSvg || '';
        renderQrBox();
      }
    } catch {
      st.lanUrl = `${window.location.origin}/pad`;
      renderQrBox();
    }
  }

  function renderQrBox() {
    if (!st.root) return;
    const qrBox = st.root.querySelector('#cb-qr-box');
    const urlEl = st.root.querySelector('#cb-qr-url');
    if (qrBox && st.qrSvg) {
      qrBox.innerHTML = st.qrSvg;
    }
    if (urlEl) {
      urlEl.textContent = st.lanUrl || `${window.location.origin}/pad`;
    }
  }

  function connectSse() {
    if (st.sse) {
      try {
        st.sse.close();
      } catch {}
      st.sse = null;
    }

    const es = new EventSource('/api/bomberman/stream');
    st.sse = es;

    es.onopen = () => {
      st.sseConnected = true;
      updateSseBadge();
    };

    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'bomberman_state' && msg.state) {
          st.arena = msg.state;
          if (st.pcPlayerId && !st.arena.players.some((p) => p.id === st.pcPlayerId)) {
            st.pcPlayerId = null;
            st.pcSlot = null;
          }
          for (const [gpIdx, entry] of st.gamepadPlayers.entries()) {
            if (entry.playerId && !st.arena.players.some((p) => p.id === entry.playerId)) {
              st.gamepadPlayers.delete(gpIdx);
            }
          }
          processAudioEvents(st.arena);
          renderUiFromState();
        }
      } catch {}
    };

    es.onerror = () => {
      st.sseConnected = false;
      updateSseBadge();
    };
  }

  function updateSseBadge() {
    if (!st.root) return;
    const badge = st.root.querySelector('#cb-sse-badge');
    if (!badge) return;
    badge.textContent = st.sseConnected ? 'SSE ONLINE' : 'RECONECTANDO...';
    badge.classList.toggle('is-offline', !st.sseConnected);
  }

  function updateGamepadBadge() {
    if (!st.root) return;
    const badge = st.root.querySelector('#cb-gamepad-badge');
    if (!badge) return;
    const list = OS.gamepad?.listConnected?.() || [];
    if (list.length > 0) {
      badge.textContent = `🎮 ${list.length} USB/BT`;
      badge.title = list.map((g) => g.shortName).join(', ');
      badge.classList.add('is-active');
    } else {
      badge.textContent = '🎮 0 USB/BT';
      badge.title = 'Conecte um controle Xbox, PlayStation ou 8BitDo e aperte A ou START';
      badge.classList.remove('is-active');
    }
  }

  // ================= PC KEYBOARD & USB/BT GAMEPAD CONTROLS =================
  function mapKeyToDirection(code) {
    switch (code) {
      case 'ArrowUp':
      case 'KeyW':
        return 'up';
      case 'ArrowDown':
      case 'KeyS':
        return 'down';
      case 'ArrowLeft':
      case 'KeyA':
        return 'left';
      case 'ArrowRight':
      case 'KeyD':
        return 'right';
      default:
        return null;
    }
  }

  function isCyberBombWindowActive() {
    if (!st.root || !document.body.contains(st.root)) return false;
    if (st.root.closest('.is-hidden')) return false;
    const win = st.root.closest('.os-win') || document.getElementById('win-cyberbomb');
    if (!win) return false;
    if (win.classList.contains('is-hidden') || win.classList.contains('is-minimized')) return false;
    return true;
  }

  function sendPlayerInput(playerId, action, direction) {
    if (!playerId) return;
    const body = direction
      ? { playerId, action, direction }
      : { playerId, action };
    fetch('/api/bomberman/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  }

  function syncDirectionFromKeyStack() {
    const nextDir = st.keyStack.length > 0 ? st.keyStack[st.keyStack.length - 1] : null;
    if (nextDir === st.lastSentDir) return;
    st.lastSentDir = nextDir;
    if (nextDir) {
      sendPlayerInput(st.pcPlayerId, 'MOVE', nextDir);
    } else {
      sendPlayerInput(st.pcPlayerId, 'STOP');
    }
  }

  function bindKeyboardOnce() {
    if (st.keyboardBound) return;
    st.keyboardBound = true;

    window.addEventListener('keydown', (ev) => {
      if (!st.pcPlayerId || !st.arena || st.arena.status !== 'playing') return;
      if (!isCyberBombWindowActive()) return;
      const tag = (ev.target && ev.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const dir = mapKeyToDirection(ev.code);
      if (dir) {
        ev.preventDefault();
        if (!st.keyStack.includes(dir)) {
          st.keyStack.push(dir);
        }
        syncDirectionFromKeyStack();
        return;
      }

      if (ev.code === 'Space' || ev.code === 'Enter' || ev.code === 'KeyE') {
        ev.preventDefault();
        if (!ev.repeat) {
          ensureAudioCtx();
          sendPlayerInput(st.pcPlayerId, 'PLACE_BOMB');
        }
      }
    });

    window.addEventListener('keyup', (ev) => {
      const dir = mapKeyToDirection(ev.code);
      if (!dir) return;
      const idx = st.keyStack.indexOf(dir);
      if (idx !== -1) {
        st.keyStack.splice(idx, 1);
        syncDirectionFromKeyStack();
      }
    });

    window.addEventListener('blur', () => {
      if (st.keyStack.length > 0 || st.lastSentDir) {
        st.keyStack = [];
        st.lastSentDir = null;
        sendPlayerInput(st.pcPlayerId, 'STOP');
      }
    });
  }

  async function joinGamepadToArena(gpIndex) {
    const existing = st.gamepadPlayers.get(gpIndex);
    if (existing && (existing.playerId || existing.joining)) return;
    st.gamepadPlayers.set(gpIndex, { playerId: null, slot: null, joining: true });
    try {
      const nick = `Pad${gpIndex + 1}`;
      const joined = await apiPost('/api/bomberman/join', { nick, deviceType: 'gamepad' });
      st.gamepadPlayers.set(gpIndex, {
        playerId: joined.playerId,
        slot: joined.slot,
        joining: false,
      });
      showToast(`🎮 Controle #${gpIndex + 1} conectado no Slot P${joined.slot + 1}!`);
      playTone(520, 780, 0.09, 'square', 0.1, 0);
    } catch (err) {
      st.gamepadPlayers.delete(gpIndex);
      showToast(err.message || 'Erro ao conectar controle USB/BT.', true);
    }
  }

  function bindGamepadOnce() {
    if (st.gamepadBound || !OS.bus) return;
    st.gamepadBound = true;

    OS.bus.on('gamepad:connected', (ev) => {
      updateGamepadBadge();
      if (isCyberBombWindowActive()) {
        showToast(`🎮 Controle conectado: ${ev.shortName} (aperte A ou START para entrar)`);
      }
    });

    OS.bus.on('gamepad:disconnected', (ev) => {
      updateGamepadBadge();
      const bound = st.gamepadPlayers.get(ev.index);
      if (bound?.playerId) {
        sendPlayerInput(bound.playerId, 'STOP');
      }
    });

    OS.bus.on('gamepad:dir', (ev) => {
      if (!isCyberBombWindowActive() || !st.arena || st.arena.status !== 'playing') return;
      const bound = st.gamepadPlayers.get(ev.index);
      const targetPlayerId = bound?.playerId || (ev.index === 0 ? st.pcPlayerId : null);
      if (!targetPlayerId) return;
      if (ev.direction) {
        sendPlayerInput(targetPlayerId, 'MOVE', ev.direction);
      } else {
        sendPlayerInput(targetPlayerId, 'STOP');
      }
    });

    OS.bus.on('gamepad:button', (ev) => {
      if (!ev.pressed || !isCyberBombWindowActive() || !st.arena) return;
      ensureAudioCtx();
      const bound = st.gamepadPlayers.get(ev.index);
      const targetPlayerId = bound?.playerId || (ev.index === 0 ? st.pcPlayerId : null);

      if (st.arena.status === 'lobby' || st.arena.status === 'round_over') {
        if (!targetPlayerId && (ev.button === 'A' || ev.button === 'START')) {
          void joinGamepadToArena(ev.index);
          return;
        }
        if (targetPlayerId && ev.button === 'START') {
          void apiPost('/api/bomberman/control', { action: 'start' }).catch(() => {});
          return;
        }
        return;
      }

      if (st.arena.status === 'playing' && targetPlayerId) {
        if (ev.button === 'A' || ev.button === 'B' || ev.button === 'X') {
          sendPlayerInput(targetPlayerId, 'PLACE_BOMB');
        }
      }
    });
  }

  // ================= UI RENDERING (LOBBY & HUD) =================
  function renderUiFromState() {
    if (!st.root || !st.arena) return;
    const arena = st.arena;

    const statusBadge = st.root.querySelector('#cb-status-badge');
    if (statusBadge) {
      statusBadge.classList.remove('cb-badge--playing', 'cb-badge--over');
      if (arena.status === 'playing') {
        const modeTag =
          arena.arenaMode === 'ice_conveyors'
            ? 'GELO/ESTEIRAS'
            : arena.arenaMode === 'sudden_death'
            ? 'MORTE SÚBITA'
            : 'CLÁSSICO';
        statusBadge.textContent = `RODADA #${arena.round} · ${modeTag}`;
        statusBadge.classList.add('cb-badge--playing');
      } else if (arena.status === 'round_over') {
        statusBadge.textContent = `RODADA #${arena.round} · ENCERRADA`;
        statusBadge.classList.add('cb-badge--over');
      } else {
        statusBadge.textContent = `LOBBY · ${arena.players.length}/4 JOGADORES`;
      }
    }

    // Sudden Death countdown badge
    const sdBadge = st.root.querySelector('#cb-sd-badge');
    if (sdBadge) {
      if (arena.status === 'playing' && arena.arenaMode === 'sudden_death') {
        sdBadge.classList.remove('is-hidden');
        if (arena.suddenDeathActive) {
          sdBadge.textContent = `☠ MORTE SÚBITA (${arena.suddenDeathProgress}/${arena.suddenDeathTotal})`;
        } else {
          const remSec = Math.max(
            0,
            Math.ceil((arena.suddenDeathStartsAtMs - arena.matchElapsedMs) / 1000),
          );
          sdBadge.textContent = `⏱ FECHAMENTO EM ${remSec}s`;
        }
      } else {
        sdBadge.classList.add('is-hidden');
      }
    }

    const lobbyEl = st.root.querySelector('#cb-lobby-view');
    const arenaEl = st.root.querySelector('#cb-arena-view');
    const btnBackLobby = st.root.querySelector('#cb-btn-lobby-top');
    const inMatch = arena.status === 'playing' || arena.status === 'round_over';
    lobbyEl?.classList.toggle('is-hidden', inMatch);
    arenaEl?.classList.toggle('is-hidden', !inMatch);
    btnBackLobby?.classList.toggle('is-hidden', !inMatch);

    // Highlight selected Arena Mode button
    st.root.querySelectorAll('[data-arena-mode]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.arenaMode === arena.arenaMode);
    });

    const autoChk = st.root.querySelector('#cb-chk-autofill');
    if (autoChk) autoChk.checked = Boolean(arena.autoFillBots);

    const btnJoinPc = st.root.querySelector('#cb-btn-join-pc');
    if (btnJoinPc) {
      if (st.pcPlayerId) {
        btnJoinPc.textContent = `✕ Sair do Slot P${(st.pcSlot ?? 0) + 1}`;
        btnJoinPc.classList.remove('btn--primary');
      } else {
        btnJoinPc.textContent = '⌨ Entrar pelo Teclado (PC)';
        btnJoinPc.classList.add('btn--primary');
      }
    }

    // Render 4 Lobby Slot Cards
    const slotsWrap = st.root.querySelector('#cb-slots-grid');
    if (slotsWrap) {
      const bySlot = new Map(arena.players.map((p) => [p.slot, p]));
      slotsWrap.innerHTML = SLOT_PRESETS.map((preset) => {
        const p = bySlot.get(preset.slot);
        if (!p) {
          return `
            <div class="cb-slot-card is-empty" style="--slot-color:${preset.color}">
              <div class="cb-slot-card__head">
                <span class="cb-slot-card__num">SLOT ${preset.slot + 1}</span>
                <span class="cb-slot-tag cb-slot-tag--empty">LIVRE</span>
              </div>
              <div class="cb-slot-card__nick">Aguardando...</div>
              <div class="cb-slot-card__meta">
                <span>${arena.autoFillBots ? 'Auto-Bot ao iniciar' : 'Vaga vazia'}</span>
                <span>${preset.color}</span>
              </div>
            </div>
          `;
        }
        const isMe = p.id === st.pcPlayerId;
        const badgeCls = p.isBot ? 'cb-slot-tag--bot' : 'cb-slot-tag--human';
        const badgeText = p.isBot
          ? `[BOT · ${(p.botDifficulty || 'normal').toUpperCase()}]`
          : '[HUMANO]';
        const devLabel = p.isBot
          ? 'CPU IA'
          : p.deviceType === 'mobile'
          ? '📱 CELULAR /PAD'
          : p.deviceType === 'gamepad'
          ? '🎮 GAMEPAD USB/BT'
          : '⌨ TECLADO PC';
        return `
          <div class="cb-slot-card${isMe ? ' is-me' : ''}" style="--slot-color:${p.color}">
            <div class="cb-slot-card__head">
              <span class="cb-slot-card__num">SLOT ${p.slot + 1}${isMe ? ' · VOCÊ' : ''}</span>
              <span class="cb-slot-tag ${badgeCls}">${badgeText}</span>
            </div>
            <div class="cb-slot-card__nick">${escapeHtml(p.nick)}</div>
            <div class="cb-slot-card__meta">
              <span>${devLabel}</span>
              <span>🏆 ${p.wins} · 💥 ${p.kills}</span>
            </div>
          </div>
        `;
      }).join('');
    }

    // Render Arena HUD
    const hudWrap = st.root.querySelector('#cb-hud');
    if (hudWrap) {
      hudWrap.innerHTML = arena.players
        .map((p) => {
          const role = p.isBot
            ? 'BOT'
            : p.deviceType === 'mobile'
            ? 'CEL'
            : p.deviceType === 'gamepad'
            ? 'PAD'
            : 'PC';
          const statusTxt = p.alive ? 'VIVO' : 'KO';
          return `
            <div class="cb-hud-card${p.alive ? '' : ' is-dead'}" style="--slot-color:${p.color}">
              <div class="cb-hud-card__top">
                <span class="cb-hud-card__name">${escapeHtml(p.nick)}</span>
                <span>[${role}] ${statusTxt}</span>
              </div>
              <div class="cb-hud-card__stats">
                <span>💣${p.maxBombs} 🔥${p.blastRange} ⚡${p.speed.toFixed(1)}${p.canKick ? ' 👟' : ''}</span>
                <span>🏆 ${p.wins}</span>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Round-over Overlay
    const overlay = st.root.querySelector('#cb-round-overlay');
    if (overlay) {
      if (arena.status === 'round_over') {
        overlay.classList.remove('is-hidden');
        const title = overlay.querySelector('#cb-over-title');
        const sub = overlay.querySelector('#cb-over-sub');
        if (arena.isDraw) {
          if (title) title.textContent = 'EMPATE EXPLOSIVO!';
          if (sub) sub.textContent = 'Todos os participantes foram eliminados simultaneamente.';
        } else {
          const winner = arena.players.find((p) => p.id === arena.winnerId);
          if (title) {
            title.textContent = `🏆 ${arena.winnerNick || 'VENCEDOR'}`;
            title.style.color = winner?.color || '#54D930';
          }
          if (sub) {
            const tag = winner?.isBot
              ? 'BOT CPU'
              : winner?.deviceType === 'mobile'
              ? 'Controle Mobile'
              : winner?.deviceType === 'gamepad'
              ? 'Gamepad USB/BT'
              : 'Teclado PC';
            sub.textContent = `Venceu a Rodada #${arena.round} (${tag}) · Total de vitórias: ${winner?.wins ?? 1}`;
          }
        }
      } else {
        overlay.classList.add('is-hidden');
      }
    }
  }

  // ================= PIXEL / CYBERDECK CANVAS RENDERER =================
  function drawConveyorTile(ctx, px, py, T, mod, nowMs) {
    ctx.fillStyle = '#141e22';
    ctx.fillRect(px, py, T, T);
    ctx.strokeStyle = 'rgba(5, 175, 242, 0.32)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 1.5, py + 1.5, T - 3, T - 3);

    const shift = ((nowMs / 22) % 14) - 7;
    ctx.save();
    ctx.translate(px + T / 2, py + T / 2);
    if (mod === 'conveyor_down') ctx.rotate(Math.PI / 2);
    else if (mod === 'conveyor_left') ctx.rotate(Math.PI);
    else if (mod === 'conveyor_up') ctx.rotate(-Math.PI / 2);

    ctx.strokeStyle = '#05AFF2';
    ctx.lineWidth = 2.5;
    for (const base of [-10, 4]) {
      const ox = base + shift * 0.6;
      ctx.beginPath();
      ctx.moveTo(ox - 5, -8);
      ctx.lineTo(ox + 3, 0);
      ctx.lineTo(ox - 5, 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawArenaFrame(nowMs) {
    st.rafId = requestAnimationFrame(drawArenaFrame);
    if (!st.ctx2d || !st.arena) return;
    if (st.arena.status !== 'playing' && st.arena.status !== 'round_over') return;

    const ctx = st.ctx2d;
    const arena = st.arena;
    const T = TILE_PX;

    ctx.fillStyle = '#090f0b';
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    // 1. Tiles + Surface Modifiers (Ice / Conveyor Belts)
    for (let y = 0; y < arena.height; y++) {
      for (let x = 0; x < arena.width; x++) {
        const px = x * T;
        const py = y * T;
        const idx = y * arena.width + x;
        const tile = arena.tiles[idx];
        const mod = arena.tileModifiers?.[idx] || 'none';

        if (tile === 'wall') {
          ctx.fillStyle = '#1b2620';
          ctx.fillRect(px, py, T, T);
          ctx.fillStyle = '#2a3b31';
          ctx.fillRect(px + 2, py + 2, T - 4, 5);
          ctx.fillRect(px + 2, py + 2, 5, T - 4);
          ctx.fillStyle = '#101813';
          ctx.fillRect(px + 2, py + T - 6, T - 4, 4);
          ctx.fillRect(px + T - 6, py + 2, 4, T - 4);
          ctx.fillStyle = arena.suddenDeathActive ? '#f25430' : '#476252';
          ctx.fillRect(px + 6, py + 6, 3, 3);
          ctx.fillRect(px + T - 9, py + 6, 3, 3);
          ctx.fillRect(px + 6, py + T - 9, 3, 3);
          ctx.fillRect(px + T - 9, py + T - 9, 3, 3);
        } else if (tile === 'brick') {
          ctx.fillStyle = '#33251d';
          ctx.fillRect(px + 1, py + 1, T - 2, T - 2);
          ctx.fillStyle = '#5c3b28';
          ctx.fillRect(px + 3, py + 3, T - 6, T / 2 - 4);
          ctx.fillRect(px + 3, py + T / 2 + 1, T / 2 - 4, T / 2 - 4);
          ctx.fillRect(px + T / 2 + 1, py + T / 2 + 1, T / 2 - 4, T / 2 - 4);
          ctx.strokeStyle = 'rgba(242, 160, 61, 0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 2.5, py + 2.5, T - 5, T - 5);
        } else if (mod === 'ice') {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#11303d' : '#0e2833';
          ctx.fillRect(px, py, T, T);
          ctx.strokeStyle = 'rgba(130, 232, 255, 0.28)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(px + 8, py + 16);
          ctx.lineTo(px + 18, py + 6);
          ctx.moveTo(px + 26, py + 40);
          ctx.lineTo(px + 40, py + 26);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(5, 175, 242, 0.22)';
          ctx.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);
        } else if (mod.startsWith('conveyor_')) {
          drawConveyorTile(ctx, px, py, T, mod, nowMs);
        } else {
          ctx.fillStyle = (x + y) % 2 === 0 ? '#0d1510' : '#0b120e';
          ctx.fillRect(px, py, T, T);
          ctx.strokeStyle = 'rgba(84, 217, 48, 0.06)';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);
        }
      }
    }

    // 2. Power-ups (+B, +R, +S, 👟 KICK)
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 180);
    for (const pu of arena.powerUps) {
      const cx = pu.x * T + T / 2;
      const cy = pu.y * T + T / 2;
      const color =
        pu.kind === 'extra_bomb'
          ? '#05AFF2'
          : pu.kind === 'blast_range'
          ? '#F25430'
          : pu.kind === 'kick'
          ? '#C875FF'
          : '#54D930';
      const label =
        pu.kind === 'extra_bomb'
          ? '+B'
          : pu.kind === 'blast_range'
          ? '+R'
          : pu.kind === 'kick'
          ? '👟'
          : '+S';

      ctx.save();
      ctx.fillStyle = 'rgba(7, 12, 9, 0.92)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 + pulse;
      ctx.beginPath();
      ctx.roundRect(cx - 15, cy - 15, 30, 30, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = 'bold 14px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + 1);
      ctx.restore();
    }

    // 3. Active Bombs (rendered at continuous fx/fy for smooth kicked/conveyor sliding!)
    for (const bomb of arena.bombs) {
      const cx = (typeof bomb.fx === 'number' ? bomb.fx : bomb.x + 0.5) * T;
      const cy = (typeof bomb.fy === 'number' ? bomb.fy : bomb.y + 0.5) * T;
      const ratio = Math.max(0, Math.min(1, bomb.fuseMs / (bomb.maxFuseMs || 2200)));
      const urgency = 1 - ratio;
      const wobble = 1 + Math.sin(nowMs / (110 - urgency * 65)) * (0.06 + urgency * 0.09);
      const r = 15 * wobble;

      ctx.save();
      if (bomb.slideDir) {
        ctx.fillStyle = 'rgba(200, 117, 255, 0.28)';
        ctx.beginPath();
        ctx.arc(cx, cy, r + 9, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = urgency > 0.65 ? 'rgba(242, 84, 48, 0.30)' : 'rgba(242, 160, 61, 0.16)';
      ctx.beginPath();
      ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#141918';
      ctx.strokeStyle = urgency > 0.7 ? '#F25430' : bomb.slideDir ? '#C875FF' : '#F2A03D';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = urgency > 0.7 ? '#FF3B30' : '#54D930';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();

      ctx.fillStyle = '#FFF07C';
      ctx.fillRect(cx - 2, cy - r - 4, 4, 5);
      ctx.restore();
    }

    // 4. Flames
    for (const fl of arena.flames) {
      const px = fl.x * T;
      const py = fl.y * T;
      const alpha = Math.max(0.25, Math.min(1, fl.ttlMs / 450));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#F25430';
      ctx.fillRect(px + 2, py + 2, T - 4, T - 4);
      ctx.fillStyle = '#F2A03D';
      ctx.fillRect(px + 7, py + 7, T - 14, T - 14);
      ctx.fillStyle = '#FFF7B2';
      ctx.fillRect(px + 13, py + 13, T - 26, T - 26);
      ctx.restore();
    }

    // 5. Players
    for (const p of arena.players) {
      if (!p.alive) continue;
      const cx = p.x * T;
      const cy = p.y * T;
      const r = T * 0.34;

      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + r - 1, r * 0.9, r * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();

      if (p.isBot) {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy - r - 7);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx, cy - r - 8, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = p.color;
      ctx.strokeStyle = p.canKick ? '#C875FF' : '#070b08';
      ctx.lineWidth = p.canKick ? 3 : 2.5;
      ctx.beginPath();
      ctx.roundRect(cx - r, cy - r, r * 2, r * 2, p.isBot ? 4 : 9);
      ctx.fill();
      ctx.stroke();

      const vx = p.facing === 'left' ? -5 : p.facing === 'right' ? 5 : 0;
      const vy = p.facing === 'up' ? -5 : p.facing === 'down' ? 4 : 0;
      ctx.fillStyle = '#09110d';
      ctx.fillRect(cx - 8 + vx * 0.6, cy - 4 + vy * 0.6, 16, 7);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 5 + vx * 0.7, cy - 2 + vy * 0.7, 3, 3);
      ctx.fillRect(cx + 2 + vx * 0.7, cy - 2 + vy * 0.7, 3, 3);

      const tag = p.isBot ? `[BOT] ${p.nick}` : p.nick;
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const labelY = cy - r - (p.isBot ? 10 : 4);
      const textW = Math.min(96, ctx.measureText(tag).width + 8);
      ctx.fillStyle = 'rgba(5, 10, 7, 0.82)';
      ctx.fillRect(cx - textW / 2, labelY - 12, textW, 13);
      ctx.fillStyle = p.color;
      ctx.fillText(tag.slice(0, 14), cx, labelY);
      ctx.restore();
    }
  }

  // ================= WINDOW MOUNTING =================
  function mountCyberBombWindow(container) {
    st.root = container;
    initMuteState();

    let savedNick = 'HiroPC';
    try {
      savedNick =
        localStorage.getItem(NICK_KEY) ||
        document.getElementById('hdr-nick')?.textContent?.trim() ||
        'HiroPC';
    } catch {}

    container.innerHTML = `
      <div class="cb-app">
        <div class="cb-topbar">
          <div class="cb-topbar__left">
            <span class="cb-badge" id="cb-status-badge">LOBBY · 0/4</span>
            <span class="cb-badge cb-badge--sd is-hidden" id="cb-sd-badge">☠ MORTE SÚBITA</span>
            <span class="cb-badge cb-badge--sse" id="cb-sse-badge">CONECTANDO...</span>
            <span class="cb-badge cb-badge--pad" id="cb-gamepad-badge">🎮 0 USB/BT</span>
          </div>
          <div class="cb-topbar__right">
            <button type="button" class="btn btn--sm is-hidden" id="cb-btn-lobby-top">← Voltar ao Lobby</button>
            <button type="button" class="btn btn--sm" id="cb-btn-mute">${st.muted ? '🔇 MUDO' : '🔊 SOM ON'}</button>
          </div>
        </div>

        <div class="cb-main">
          <!-- LOBBY VIEW -->
          <div class="cb-lobby" id="cb-lobby-view">
            <section class="cb-panel">
              <h3 class="cb-panel__title">
                <span>SLOTS DA ARENA (1–4 JOGADORES + BOTS)</span>
                <span>SNES GRID v2</span>
              </h3>

              <div class="cb-slots-grid" id="cb-slots-grid"></div>

              <div class="cb-panel__title" style="margin-top:4px">
                <span>MODO DE ARENA</span>
              </div>
              <div class="cb-arena-modes" id="cb-arena-modes">
                <button type="button" class="cb-arena-btn is-selected" data-arena-mode="classic">
                  <strong>🧱 Clássico</strong>
                  <span>Grade SNES limpa com pilares fixos</span>
                </button>
                <button type="button" class="cb-arena-btn" data-arena-mode="ice_conveyors">
                  <strong>❄️ Gelo &amp; Esteiras</strong>
                  <span>Piso escorregadio + esteiras móveis</span>
                </button>
                <button type="button" class="cb-arena-btn" data-arena-mode="sudden_death">
                  <strong>☠️ Morte Súbita</strong>
                  <span>Paredes fechando as bordas no tempo</span>
                </button>
              </div>

              <div class="cb-join-row">
                <input type="text" class="cb-input" id="cb-pc-nick" maxlength="16" value="${escapeHtml(savedNick)}" placeholder="Seu apelido no PC..." />
                <button type="button" class="btn btn--primary btn--sm" id="cb-btn-join-pc">⌨ Entrar pelo Teclado (PC)</button>
              </div>

              <div class="cb-bot-controls">
                <select class="cb-select" id="cb-bot-diff" title="Dificuldade dos Bots">
                  <option value="normal" selected>IA: Normal</option>
                  <option value="easy">IA: Fácil</option>
                </select>
                <button type="button" class="btn btn--sm" id="cb-btn-add-bot">+ Adicionar Bot</button>
                <button type="button" class="btn btn--sm" id="cb-btn-rem-bot">- Remover Bot</button>
                <label class="cb-checkbox">
                  <input type="checkbox" id="cb-chk-autofill" checked />
                  <span>Preencher vagas com Bots (até 4)</span>
                </label>
              </div>

              <div class="cb-start-bar">
                <button type="button" class="btn cb-btn-start" id="cb-btn-start">▶ INICIAR PARTIDA</button>
                <button type="button" class="btn btn--sm" id="cb-btn-reset">↻ Resetar Sala</button>
              </div>
            </section>

            <section class="cb-panel cb-qr-card">
              <h3 class="cb-panel__title" style="width:100%">
                <span>📱 CONTROLE UNIVERSAL (/pad)</span>
              </h3>
              <div class="cb-qr-box" id="cb-qr-box">
                <span style="color:#070b08;font-size:11px">Gerando QR...</span>
              </div>
              <div class="cb-qr-url" id="cb-qr-url">Carregando endereço LAN...</div>
              <div class="cb-qr-actions">
                <button type="button" class="btn btn--sm" id="cb-btn-copy-pad">⎘ Copiar /pad</button>
                <button type="button" class="btn btn--pqc btn--sm" id="cb-btn-open-pad">↗ Abrir /pad</button>
              </div>
              <div class="cb-keys-hint">
                <div><strong>Teclado PC:</strong> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> ou <kbd>Setas</kbd> · <kbd>Espaço</kbd> = Bomba.</div>
                <div style="margin-top:4px"><strong>USB/Bluetooth:</strong> Conecte controle Xbox/PS/8BitDo e aperte <kbd>A</kbd> ou <kbd>START</kbd>.</div>
                <div style="margin-top:4px"><strong>Celular:</strong> Escaneie o QR para abrir o controle horizontal em Tela Cheia com D-Pad em cruz.</div>
              </div>
            </section>
          </div>

          <!-- ARENA VIEW -->
          <div class="cb-arena-wrap is-hidden" id="cb-arena-view">
            <div class="cb-hud" id="cb-hud"></div>
            <div class="cb-stage">
              <canvas class="cb-canvas" id="cb-canvas" width="${LOGICAL_W}" height="${LOGICAL_H}"></canvas>
              <div class="cb-overlay is-hidden" id="cb-round-overlay">
                <div class="cb-overlay__card">
                  <span class="cb-overlay__kicker">CYBERBOMB v2 // FIM DA RODADA</span>
                  <h2 class="cb-overlay__title" id="cb-over-title">VENCEDOR</h2>
                  <p class="cb-overlay__sub" id="cb-over-sub"></p>
                  <div class="cb-overlay__actions">
                    <button type="button" class="btn cb-btn-start" id="cb-btn-next-round">▶ PRÓXIMA RODADA</button>
                    <button type="button" class="btn btn--sm" id="cb-btn-over-lobby">← Lobby</button>
                  </div>
                </div>
              </div>
            </div>
            <div class="cb-footer-tip">
              <span><strong>Controles:</strong> WASD/Setas · Gamepad USB/BT · Celular /pad</span>
              <span><strong>Power-Ups:</strong> <span style="color:#05AFF2">+B Bomba</span> · <span style="color:#F25430">+R Alcance</span> · <span style="color:#54D930">+S Velocidade</span> · <span style="color:#C875FF">👟 Chute</span></span>
            </div>
          </div>
        </div>
      </div>
    `;

    st.canvas = container.querySelector('#cb-canvas');
    st.ctx2d = st.canvas ? st.canvas.getContext('2d') : null;

    // Arena mode buttons
    container.querySelectorAll('[data-arena-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        ensureAudioCtx();
        const mode = btn.dataset.arenaMode;
        try {
          await apiPost('/api/bomberman/control', { action: 'set_arena_mode', arenaMode: mode });
          playTone(460, 620, 0.06, 'square', 0.08, 0);
        } catch (err) {
          showToast(err.message || 'Não foi possível trocar a arena.', true);
        }
      });
    });

    container.querySelector('#cb-btn-mute')?.addEventListener('click', (ev) => {
      st.muted = !st.muted;
      try {
        localStorage.setItem(MUTE_KEY, st.muted ? '1' : '0');
      } catch {}
      ev.currentTarget.textContent = st.muted ? '🔇 MUDO' : '🔊 SOM ON';
      if (!st.muted) playTone(660, 880, 0.08, 'square', 0.1, 0);
    });

    container.querySelector('#cb-btn-join-pc')?.addEventListener('click', async () => {
      ensureAudioCtx();
      try {
        if (st.pcPlayerId) {
          await apiPost('/api/bomberman/control', { action: 'leave', playerId: st.pcPlayerId });
          st.pcPlayerId = null;
          st.pcSlot = null;
          showToast('Você saiu do slot de teclado PC.');
        } else {
          const nickInput = container.querySelector('#cb-pc-nick');
          const nick = (nickInput?.value || 'HiroPC').trim() || 'HiroPC';
          try {
            localStorage.setItem(NICK_KEY, nick);
          } catch {}
          const joined = await apiPost('/api/bomberman/join', { nick, deviceType: 'pc' });
          st.pcPlayerId = joined.playerId;
          st.pcSlot = joined.slot;
          showToast(`Conectado no Slot P${joined.slot + 1} (${nick})!`);
          playTone(520, 780, 0.09, 'square', 0.1, 0);
        }
      } catch (err) {
        showToast(err.message || 'Erro ao entrar na sala.', true);
      }
    });

    container.querySelector('#cb-btn-add-bot')?.addEventListener('click', async () => {
      ensureAudioCtx();
      try {
        const diff = container.querySelector('#cb-bot-diff')?.value || 'normal';
        await apiPost('/api/bomberman/control', { action: 'add_bot', difficulty: diff });
      } catch (err) {
        showToast(err.message || 'Não foi possível adicionar bot.', true);
      }
    });

    container.querySelector('#cb-btn-rem-bot')?.addEventListener('click', async () => {
      try {
        await apiPost('/api/bomberman/control', { action: 'remove_bot' });
      } catch (err) {
        showToast(err.message || 'Nenhum bot para remover.', true);
      }
    });

    container.querySelector('#cb-chk-autofill')?.addEventListener('change', async (ev) => {
      try {
        await apiPost('/api/bomberman/control', {
          action: 'toggle_autofill',
          autoFillBots: Boolean(ev.target.checked),
        });
      } catch (err) {
        showToast(err.message || 'Erro ao alternar auto-fill.', true);
      }
    });

    const startMatchHandler = async () => {
      ensureAudioCtx();
      try {
        if (st.arena && st.arena.players.length === 0) {
          const nick = (container.querySelector('#cb-pc-nick')?.value || 'HiroPC').trim() || 'HiroPC';
          const joined = await apiPost('/api/bomberman/join', { nick, deviceType: 'pc' });
          st.pcPlayerId = joined.playerId;
          st.pcSlot = joined.slot;
        }
        syncUniversalPadProfile();
        await apiPost('/api/bomberman/control', { action: 'start' });
      } catch (err) {
        showToast(err.message || 'Não foi possível iniciar a partida.', true);
      }
    };

    container.querySelector('#cb-btn-start')?.addEventListener('click', startMatchHandler);
    container.querySelector('#cb-btn-next-round')?.addEventListener('click', startMatchHandler);

    const resetHandler = async () => {
      try {
        await apiPost('/api/bomberman/control', { action: 'reset' });
      } catch (err) {
        showToast(err.message || 'Erro ao voltar para o lobby.', true);
      }
    };

    container.querySelector('#cb-btn-reset')?.addEventListener('click', resetHandler);
    container.querySelector('#cb-btn-lobby-top')?.addEventListener('click', resetHandler);
    container.querySelector('#cb-btn-over-lobby')?.addEventListener('click', resetHandler);

    container.querySelector('#cb-btn-copy-pad')?.addEventListener('click', async () => {
      const target = st.lanUrl || `${window.location.origin}/pad`;
      try {
        await navigator.clipboard.writeText(target);
        showToast(`Link copiado: ${target}`);
      } catch {
        showToast(target);
      }
    });

    container.querySelector('#cb-btn-open-pad')?.addEventListener('click', () => {
      const target = st.lanUrl || `${window.location.origin}/pad`;
      window.open(target, '_blank', 'noopener,noreferrer');
    });

    bindKeyboardOnce();
    bindGamepadOnce();
    updateGamepadBadge();
    syncUniversalPadProfile();
    void refreshLanQr();
    connectSse();
    if (!st.rafId) {
      st.rafId = requestAnimationFrame(drawArenaFrame);
    }
  }

  function openCyberBombApp() {
    syncUniversalPadProfile();
    OS.wm?.openCustomWindow({
      id: 'cyberbomb',
      title: 'CyberBomb v2 // Arena SNES LAN',
      shortTitle: 'CyberBomb',
      icon: '💣',
      tag: 'SNES · 1–4P + BOTS',
      accent: '#F25430',
      width: 980,
      height: 680,
      persistent: true,
      mount: mountCyberBombWindow,
    });
  }

  function init() {
    OS.mountCyberBombInto = mountCyberBombWindow;
    OS.syncCyberBombPadProfile = syncUniversalPadProfile;
    OS.registerNativeApp?.('cyberbomb', openCyberBombApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
