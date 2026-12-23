/**
 * Cyberdeck OS Native App: CyberBomb (Local Multiplayer Bomberman Arena)
 *
 * Features:
 *  - Lobby with LAN QR Code -> http://<IP_LOCAL>:<PORT>/bomberman-pad
 *  - 4 Neon Slots showing color, nick, [HUMANO] / [BOT], wins & device
 *  - PC Keyboard join (WASD / Arrows + Space/Enter), +Bot / -Bot, autoFillBots
 *  - Responsive pixel-cyberdeck 13x11 Canvas arena synced via /api/bomberman/stream SSE
 *  - Lightweight Web Audio API retro SFX (bomb, explosion, power-up, KO, victory) with Mute toggle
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
    lanUrl: '',
    qrSvg: '',
    muted: false,
    audioCtx: null,
    lastEventSeq: 0,
    keyStack: [],
    lastSentDir: null,
    rafId: null,
    keyboardBound: false,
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

    // Sub-bass punch
    playTone(130, 38, 0.2, 'sawtooth', 0.16, 0);
  }

  function playSfxForEvent(kind) {
    if (st.muted) return;
    switch (kind) {
      case 'bomb_placed':
        playTone(320, 170, 0.09, 'square', 0.11, 0);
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
      // Do not replay stale historical events when first connecting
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

  async function refreshLanQr() {
    try {
      const res = await fetch('/api/network/lan?path=/bomberman-pad');
      const data = await res.json();
      if (res.ok && data.ok) {
        st.lanUrl = data.targetUrl || `${data.lanUrl}/bomberman-pad`;
        st.qrSvg = data.qrSvg || '';
        renderQrBox();
      }
    } catch {
      st.lanUrl = `${window.location.origin}/bomberman-pad`;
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
      urlEl.textContent = st.lanUrl || `${window.location.origin}/bomberman-pad`;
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
          // Clear pcPlayerId if we were removed
          if (st.pcPlayerId && !st.arena.players.some((p) => p.id === st.pcPlayerId)) {
            st.pcPlayerId = null;
            st.pcSlot = null;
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

  // ================= PC KEYBOARD CONTROLS =================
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
    const win = document.getElementById('win-cyberbomb');
    if (!win) return false;
    if (win.classList.contains('is-hidden') || win.classList.contains('is-minimized')) return false;
    return true;
  }

  function sendPcInput(action, direction) {
    if (!st.pcPlayerId) return;
    const body = direction
      ? { playerId: st.pcPlayerId, action, direction }
      : { playerId: st.pcPlayerId, action };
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
      sendPcInput('MOVE', nextDir);
    } else {
      sendPcInput('STOP');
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
          sendPcInput('PLACE_BOMB');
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
        sendPcInput('STOP');
      }
    });
  }

  // ================= UI RENDERING (LOBBY & HUD) =================
  function renderUiFromState() {
    if (!st.root || !st.arena) return;
    const arena = st.arena;

    // Topbar status badge
    const statusBadge = st.root.querySelector('#cb-status-badge');
    if (statusBadge) {
      statusBadge.classList.remove('cb-badge--playing', 'cb-badge--over');
      if (arena.status === 'playing') {
        statusBadge.textContent = `RODADA #${arena.round} · EM ANDAMENTO`;
        statusBadge.classList.add('cb-badge--playing');
      } else if (arena.status === 'round_over') {
        statusBadge.textContent = `RODADA #${arena.round} · ENCERRADA`;
        statusBadge.classList.add('cb-badge--over');
      } else {
        statusBadge.textContent = `LOBBY · ${arena.players.length}/4 JOGADORES`;
      }
    }

    // Switch between Lobby view and Arena view
    const lobbyEl = st.root.querySelector('#cb-lobby-view');
    const arenaEl = st.root.querySelector('#cb-arena-view');
    const btnBackLobby = st.root.querySelector('#cb-btn-lobby-top');
    const inMatch = arena.status === 'playing' || arena.status === 'round_over';
    lobbyEl?.classList.toggle('is-hidden', inMatch);
    arenaEl?.classList.toggle('is-hidden', !inMatch);
    btnBackLobby?.classList.toggle('is-hidden', !inMatch);

    // Sync autofill checkbox
    const autoChk = st.root.querySelector('#cb-chk-autofill');
    if (autoChk) autoChk.checked = Boolean(arena.autoFillBots);

    // Sync PC Join/Leave button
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
        const devLabel = p.isBot ? 'CPU IA' : p.deviceType === 'mobile' ? '📱 CELULAR' : '⌨ TECLADO PC';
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
          const role = p.isBot ? 'BOT' : p.deviceType === 'mobile' ? 'CEL' : 'PC';
          const statusTxt = p.alive ? 'VIVO' : 'KO';
          return `
            <div class="cb-hud-card${p.alive ? '' : ' is-dead'}" style="--slot-color:${p.color}">
              <div class="cb-hud-card__top">
                <span class="cb-hud-card__name">${escapeHtml(p.nick)}</span>
                <span>[${role}] ${statusTxt}</span>
              </div>
              <div class="cb-hud-card__stats">
                <span>💣${p.maxBombs} 🔥${p.blastRange} ⚡${p.speed.toFixed(1)}</span>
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
            const tag = winner?.isBot ? 'BOT CPU' : winner?.deviceType === 'mobile' ? 'Controle Mobile' : 'Teclado PC';
            sub.textContent = `Venceu a Rodada #${arena.round} (${tag}) · Total de vitórias: ${winner?.wins ?? 1}`;
          }
        }
      } else {
        overlay.classList.add('is-hidden');
      }
    }
  }

  // ================= PIXEL / CYBERDECK CANVAS RENDERER =================
  function drawArenaFrame(nowMs) {
    st.rafId = requestAnimationFrame(drawArenaFrame);
    if (!st.ctx2d || !st.arena) return;
    if (st.arena.status !== 'playing' && st.arena.status !== 'round_over') return;

    const ctx = st.ctx2d;
    const arena = st.arena;
    const T = TILE_PX;

    // 1. Floor grid
    ctx.fillStyle = '#090f0b';
    ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

    for (let y = 0; y < arena.height; y++) {
      for (let x = 0; x < arena.width; x++) {
        const px = x * T;
        const py = y * T;
        const tile = arena.tiles[y * arena.width + x];

        if (tile === 'wall') {
          // Fixed cyberdeck metallic pillar
          ctx.fillStyle = '#1b2620';
          ctx.fillRect(px, py, T, T);
          ctx.fillStyle = '#2a3b31';
          ctx.fillRect(px + 2, py + 2, T - 4, 5);
          ctx.fillRect(px + 2, py + 2, 5, T - 4);
          ctx.fillStyle = '#101813';
          ctx.fillRect(px + 2, py + T - 6, T - 4, 4);
          ctx.fillRect(px + T - 6, py + 2, 4, T - 4);
          // Corner rivets
          ctx.fillStyle = '#476252';
          ctx.fillRect(px + 6, py + 6, 3, 3);
          ctx.fillRect(px + T - 9, py + 6, 3, 3);
          ctx.fillRect(px + 6, py + T - 9, 3, 3);
          ctx.fillRect(px + T - 9, py + T - 9, 3, 3);
        } else if (tile === 'brick') {
          // Destructible cyber-crate / brick
          ctx.fillStyle = '#33251d';
          ctx.fillRect(px + 1, py + 1, T - 2, T - 2);
          ctx.fillStyle = '#5c3b28';
          ctx.fillRect(px + 3, py + 3, T - 6, T / 2 - 4);
          ctx.fillRect(px + 3, py + T / 2 + 1, T / 2 - 4, T / 2 - 4);
          ctx.fillRect(px + T / 2 + 1, py + T / 2 + 1, T / 2 - 4, T / 2 - 4);
          // Neon seam highlight
          ctx.strokeStyle = 'rgba(242, 160, 61, 0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 2.5, py + 2.5, T - 5, T - 5);
        } else {
          // Empty arena floor
          ctx.fillStyle = (x + y) % 2 === 0 ? '#0d1510' : '#0b120e';
          ctx.fillRect(px, py, T, T);
          ctx.strokeStyle = 'rgba(84, 217, 48, 0.06)';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);
        }
      }
    }

    // 2. Power-ups (pulsing neon badges)
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 180);
    for (const pu of arena.powerUps) {
      const cx = pu.x * T + T / 2;
      const cy = pu.y * T + T / 2;
      const color =
        pu.kind === 'extra_bomb' ? '#05AFF2' : pu.kind === 'blast_range' ? '#F25430' : '#54D930';
      const label = pu.kind === 'extra_bomb' ? '+B' : pu.kind === 'blast_range' ? '+R' : '+S';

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

    // 3. Active Bombs (pulsing dark orb + glowing fuse arc)
    for (const bomb of arena.bombs) {
      const cx = bomb.x * T + T / 2;
      const cy = bomb.y * T + T / 2;
      const ratio = Math.max(0, Math.min(1, bomb.fuseMs / (bomb.maxFuseMs || 2200)));
      const urgency = 1 - ratio;
      const wobble = 1 + Math.sin(nowMs / (110 - urgency * 65)) * (0.06 + urgency * 0.09);
      const r = 15 * wobble;

      // Danger glow
      ctx.save();
      ctx.fillStyle = urgency > 0.65 ? 'rgba(242, 84, 48, 0.30)' : 'rgba(242, 160, 61, 0.16)';
      ctx.beginPath();
      ctx.arc(cx, cy, r + 6, 0, Math.PI * 2);
      ctx.fill();

      // Bomb shell
      ctx.fillStyle = '#141918';
      ctx.strokeStyle = urgency > 0.7 ? '#F25430' : '#F2A03D';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Countdown progress arc
      ctx.strokeStyle = urgency > 0.7 ? '#FF3B30' : '#54D930';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
      ctx.stroke();

      // Spark tip
      ctx.fillStyle = '#FFF07C';
      ctx.fillRect(cx - 2, cy - r - 4, 4, 5);
      ctx.restore();
    }

    // 4. Flames (neon plasma cross blasts)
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

    // 5. Players (Humans + Bots with neon armor, directional visor & badges)
    for (const p of arena.players) {
      if (!p.alive) continue;
      const cx = p.x * T;
      const cy = p.y * T;
      const r = T * 0.34;

      ctx.save();
      // Drop shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + r - 1, r * 0.9, r * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();

      // Bot antenna if CPU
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

      // Cyber helmet / body
      ctx.fillStyle = p.color;
      ctx.strokeStyle = '#070b08';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(cx - r, cy - r, r * 2, r * 2, p.isBot ? 4 : 9);
      ctx.fill();
      ctx.stroke();

      // Visor oriented by facing direction
      const vx = p.facing === 'left' ? -5 : p.facing === 'right' ? 5 : 0;
      const vy = p.facing === 'up' ? -5 : p.facing === 'down' ? 4 : 0;
      ctx.fillStyle = '#09110d';
      ctx.fillRect(cx - 8 + vx * 0.6, cy - 4 + vy * 0.6, 16, 7);
      // Glowing cyber eyes
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - 5 + vx * 0.7, cy - 2 + vy * 0.7, 3, 3);
      ctx.fillRect(cx + 2 + vx * 0.7, cy - 2 + vy * 0.7, 3, 3);

      // Name + [BOT] indicator above sprite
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
      savedNick = localStorage.getItem(NICK_KEY) || document.getElementById('hdr-nick')?.textContent?.trim() || 'HiroPC';
    } catch {}

    container.innerHTML = `
      <div class="cb-app">
        <div class="cb-topbar">
          <div class="cb-topbar__left">
            <span class="cb-badge" id="cb-status-badge">LOBBY · 0/4</span>
            <span class="cb-badge cb-badge--sse" id="cb-sse-badge">CONECTANDO...</span>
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
                <span>13×11 CLÁSSICO</span>
              </h3>

              <div class="cb-slots-grid" id="cb-slots-grid"></div>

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
                <span>📱 CONTROLE NO CELULAR (LAN)</span>
              </h3>
              <div class="cb-qr-box" id="cb-qr-box">
                <span style="color:#070b08;font-size:11px">Gerando QR...</span>
              </div>
              <div class="cb-qr-url" id="cb-qr-url">Carregando endereço LAN...</div>
              <div class="cb-qr-actions">
                <button type="button" class="btn btn--sm" id="cb-btn-copy-pad">⎘ Copiar Link</button>
                <button type="button" class="btn btn--pqc btn--sm" id="cb-btn-open-pad">↗ Abrir Pad</button>
              </div>
              <div class="cb-keys-hint">
                <div><strong>Teclado PC:</strong> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> ou <kbd>Setas</kbd> para mover · <kbd>Espaço</kbd> para soltar bomba.</div>
                <div style="margin-top:4px"><strong>Celular:</strong> Escaneie o QR Code no mesmo Wi-Fi. Se a sala estiver cheia com Bots, o humano substitui um Bot automaticamente.</div>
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
                  <span class="cb-overlay__kicker">CYBERBOMB // FIM DA RODADA</span>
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
              <span><strong>Controles PC:</strong> WASD / Setas = Mover · Espaço = Bomba</span>
              <span><strong>Power-Ups:</strong> <span style="color:#05AFF2">+B Bomba</span> · <span style="color:#F25430">+R Alcance</span> · <span style="color:#54D930">+S Velocidade</span></span>
            </div>
          </div>
        </div>
      </div>
    `;

    st.canvas = container.querySelector('#cb-canvas');
    st.ctx2d = st.canvas ? st.canvas.getContext('2d') : null;

    // Event bindings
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
        // Convenience: if nobody is in the room at all yet, auto-join the PC host before starting
        if (st.arena && st.arena.players.length === 0) {
          const nick = (container.querySelector('#cb-pc-nick')?.value || 'HiroPC').trim() || 'HiroPC';
          const joined = await apiPost('/api/bomberman/join', { nick, deviceType: 'pc' });
          st.pcPlayerId = joined.playerId;
          st.pcSlot = joined.slot;
        }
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
      const target = st.lanUrl || `${window.location.origin}/bomberman-pad`;
      try {
        await navigator.clipboard.writeText(target);
        showToast(`Link copiado: ${target}`);
      } catch {
        showToast(target);
      }
    });

    container.querySelector('#cb-btn-open-pad')?.addEventListener('click', () => {
      const target = st.lanUrl || `${window.location.origin}/bomberman-pad`;
      window.open(target, '_blank', 'noopener,noreferrer');
    });

    bindKeyboardOnce();
    void refreshLanQr();
    connectSse();
    if (!st.rafId) {
      st.rafId = requestAnimationFrame(drawArenaFrame);
    }
  }

  function openCyberBombApp() {
    OS.wm?.openCustomWindow({
      id: 'cyberbomb',
      title: 'CyberBomb // Arena Multiplayer LAN',
      shortTitle: 'CyberBomb',
      icon: '💣',
      tag: 'GAME · 1–4P + BOTS',
      accent: '#F25430',
      width: 960,
      height: 660,
      persistent: true,
      mount: mountCyberBombWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('cyberbomb', openCyberBombApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
