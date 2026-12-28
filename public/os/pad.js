/**
 * Cyberdeck OS // Universal Horizontal Mobile Controller (/pad)
 *
 * - Attempts automatic Fullscreen API + Screen Orientation Lock ('landscape') upon connecting
 * - Classic Cross (+) D-Pad with multi-touch PointerEvents (tap or slide smoothly across arms)
 * - Adaptive layout synced in real time via /api/pad/stream SSE:
 *     * 'bomberman'   -> Classic Cross D-Pad + BOMBA (A) + START
 *     * 'arcade_full' -> Classic Cross D-Pad + A, B, X, Y, L, R, START, SELECT
 *     * 'dpad_2btn' / 'dpad_4btn'
 * - Discreet top mini-HUD + haptic feedback
 */
(function () {
  'use strict';

  const NICK_STORAGE_KEY = 'cyberbomb_mobile_nick';
  const CLIENT_ID_KEY = 'cyberdeck_pad_client_id';
  const $ = (id) => document.getElementById(id);

  function getOrCreateClientId() {
    try {
      const existing = localStorage.getItem(CLIENT_ID_KEY);
      if (existing) return existing;
      const created = `pad_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(CLIENT_ID_KEY, created);
      return created;
    } catch {
      return `pad_${Date.now().toString(36)}`;
    }
  }

  const urlParams = new URLSearchParams(window.location.search);
  const forcedLayout = urlParams.get('layout');

  const st = {
    clientId: getOrCreateClientId(),
    playerId: null,
    slot: null,
    color: '#54D930',
    nick: '',
    profile: {
      gameId: 'cyberbomb',
      title: 'CyberBomb',
      layout: forcedLayout || 'bomberman',
      buttonLabels: { A: 'BOMBA', START: 'START' },
    },
    arena: null,
    bombSse: null,
    padSse: null,
    dpadPointerId: null,
    activeDir: null,
    activeButtons: new Map(), // pointerId -> { el, button }
    lastAlive: true,
    lastPowerScore: 0,
    lastRoundOverNotified: 0,
    keyStack: [],
  };

  function vibrate(pattern) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {}
  }

  async function enterLandscapeFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement) {
        if (typeof el.requestFullscreen === 'function') {
          await el.requestFullscreen();
        } else if (typeof el.webkitRequestFullscreen === 'function') {
          el.webkitRequestFullscreen();
        }
      }
    } catch {
      // Some mobile browsers restrict fullscreen; gracefully continue
    }
    try {
      if (screen.orientation && typeof screen.orientation.lock === 'function') {
        await screen.orientation.lock('landscape');
      }
    } catch {
      // Orientation lock is best-effort (iOS Safari ignores silently)
    }
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
    } catch {}
    await enterLandscapeFullscreen();
  }

  function showConnectError(msg) {
    const el = $('pad-connect-error');
    if (!el) return;
    if (!msg) {
      el.classList.add('is-hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('is-hidden');
    }
  }

  function applyLayoutProfile(profile) {
    if (!profile) return;
    const effectiveLayout = forcedLayout || profile.layout || 'bomberman';
    st.profile = {
      ...profile,
      layout: effectiveLayout,
      buttonLabels: profile.buttonLabels || {},
    };
    document.body.setAttribute('data-layout', effectiveLayout);
    $('pad-shell')?.setAttribute('data-layout', effectiveLayout);
    const tag = $('pad-game-tag');
    if (tag) {
      tag.textContent = (st.profile.title || 'CYBERBOMB').toUpperCase().slice(0, 14);
    }
    const bombLabel = $('pad-bomb-label');
    if (bombLabel) {
      bombLabel.textContent = st.profile.buttonLabels.A || 'BOMBA';
    }
    const faceMap = {
      A: '.upad-face-btn--a',
      B: '.upad-face-btn--b',
      X: '.upad-face-btn--x',
      Y: '.upad-face-btn--y',
    };
    for (const [btnKey, selector] of Object.entries(faceMap)) {
      const el = document.querySelector(selector);
      if (el) {
        el.textContent = (st.profile.buttonLabels[btnKey] || btnKey).slice(0, 6);
      }
    }
    const isBomb = effectiveLayout === 'bomberman';
    $('pad-slot-select')?.classList.toggle('is-hidden', isBomb);
    $('pad-slot-label')?.classList.toggle('is-hidden', isBomb);
  }

  // ================= LOW-LATENCY INPUT DISPATCH =================
  function sendBombermanInput(action, direction) {
    if (!st.playerId) return;
    const payload = direction
      ? { playerId: st.playerId, action, direction }
      : { playerId: st.playerId, action };
    fetch('/api/bomberman/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }

  function sendUniversalPadInput(button, pressed) {
    fetch('/api/pad/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: st.clientId,
        playerId: st.playerId || undefined,
        slot: typeof st.slot === 'number' ? st.slot : undefined,
        button,
        pressed: Boolean(pressed),
      }),
      keepalive: true,
    }).catch(() => {});
  }

  function setDirection(nextDir) {
    const prevDir = st.activeDir;
    if (nextDir === prevDir) return;
    st.activeDir = nextDir;

    document.querySelectorAll('.upad-cross__arm').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.dir === nextDir);
    });

    if (st.profile.layout === 'bomberman' && st.playerId) {
      if (nextDir) sendBombermanInput('MOVE', nextDir);
      else sendBombermanInput('STOP');
    } else {
      if (prevDir) sendUniversalPadInput(prevDir, false);
      if (nextDir) sendUniversalPadInput(nextDir, true);
    }
  }

  function resolveCrossDirection(ev, crossEl) {
    const rect = crossEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = ev.clientX - cx;
    const dy = ev.clientY - cy;
    const radius = Math.min(rect.width, rect.height) / 2;
    const deadzone = radius * 0.14;
    if (Math.hypot(dx, dy) < deadzone) return null;
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx > 0 ? 'right' : 'left';
    }
    return dy > 0 ? 'down' : 'up';
  }

  function handleActionButton(button, pressed) {
    if (pressed) vibrate(button === 'A' ? 32 : 18);

    if (st.profile.layout === 'bomberman') {
      if (button === 'A' && pressed) {
        sendBombermanInput('PLACE_BOMB');
      } else if (button === 'START' && pressed) {
        if (st.arena && (st.arena.status === 'lobby' || st.arena.status === 'round_over')) {
          void handleStartClick();
        }
      }
      return;
    }

    sendUniversalPadInput(button, pressed);
  }

  function bindTouchControls() {
    const cross = $('pad-dpad');
    if (cross) {
      cross.addEventListener('pointerdown', (ev) => {
        if (st.dpadPointerId !== null) return;
        ev.preventDefault();
        st.dpadPointerId = ev.pointerId;
        try {
          cross.setPointerCapture(ev.pointerId);
        } catch {}
        setDirection(resolveCrossDirection(ev, cross));
      });

      cross.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== st.dpadPointerId) return;
        ev.preventDefault();
        setDirection(resolveCrossDirection(ev, cross));
      });

      const onCrossEnd = (ev) => {
        if (ev.pointerId !== st.dpadPointerId) return;
        ev.preventDefault();
        st.dpadPointerId = null;
        setDirection(null);
      };
      cross.addEventListener('pointerup', onCrossEnd);
      cross.addEventListener('pointercancel', onCrossEnd);
      cross.addEventListener('lostpointercapture', onCrossEnd);
    }

    // Bind every action/shoulder/system button independently for true multi-touch
    document.querySelectorAll('[data-pad-btn]').forEach((btnEl) => {
      const button = btnEl.dataset.padBtn;
      if (!button) return;

      btnEl.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        try {
          btnEl.setPointerCapture(ev.pointerId);
        } catch {}
        st.activeButtons.set(ev.pointerId, { el: btnEl, button });
        btnEl.classList.add('is-pressed');
        handleActionButton(button, true);
      });

      const releaseBtn = (ev) => {
        const entry = st.activeButtons.get(ev.pointerId);
        if (!entry) return;
        st.activeButtons.delete(ev.pointerId);
        entry.el.classList.remove('is-pressed');
        handleActionButton(entry.button, false);
      };

      btnEl.addEventListener('pointerup', releaseBtn);
      btnEl.addEventListener('pointercancel', releaseBtn);
      btnEl.addEventListener('lostpointercapture', releaseBtn);
    });

    // Keyboard testing fallback when opening /pad on desktop browser
    window.addEventListener('keydown', (ev) => {
      if ($('pad-gamepad-screen')?.classList.contains('is-hidden')) return;
      const dirMap = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      };
      const dir = dirMap[ev.code];
      if (dir) {
        ev.preventDefault();
        if (!st.keyStack.includes(dir)) st.keyStack.push(dir);
        setDirection(st.keyStack[st.keyStack.length - 1]);
      } else if (ev.code === 'Space' && !ev.repeat) {
        ev.preventDefault();
        handleActionButton('A', true);
      } else if (ev.code === 'Enter' && !ev.repeat) {
        ev.preventDefault();
        handleActionButton('START', true);
      }
    });

    window.addEventListener('keyup', (ev) => {
      const dirMap = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      };
      const dir = dirMap[ev.code];
      if (dir) {
        const idx = st.keyStack.indexOf(dir);
        if (idx !== -1) st.keyStack.splice(idx, 1);
        setDirection(st.keyStack.length > 0 ? st.keyStack[st.keyStack.length - 1] : null);
      } else if (ev.code === 'Space') {
        handleActionButton('A', false);
      }
    });
  }

  // ================= SSE SYNC & MINI-HUD =================
  function applyArenaState(arena) {
    st.arena = arena;

    const preview = $('pad-lobby-preview');
    if (preview) {
      const modeName =
        arena.arenaMode === 'ice_conveyors'
          ? 'Gelo/Esteiras'
          : arena.arenaMode === 'sudden_death'
          ? 'Morte Súbita'
          : 'Clássico';
      const phase =
        arena.status === 'playing'
          ? `Em partida (#${arena.round} · ${modeName})`
          : arena.status === 'round_over'
          ? `Rodada #${arena.round} encerrada`
          : `Lobby pronto (${modeName})`;
      const humans = arena.players.filter((p) => !p.isBot).length;
      const bots = arena.players.filter((p) => p.isBot).length;
      preview.textContent = `${phase} · ${humans} humano(s), ${bots} bot(s) / 4`;
    }

    if (!st.playerId) return;

    const me = arena.players.find((p) => p.id === st.playerId);
    if (!me) {
      st.playerId = null;
      $('pad-gamepad-screen')?.classList.add('is-hidden');
      $('pad-connect-screen')?.classList.remove('is-hidden');
      return;
    }

    st.color = me.color;
    document.documentElement.style.setProperty('--player-color', me.color);

    const shell = $('pad-shell');
    const pill = $('pad-status-pill');
    const bannerTxt = $('pad-banner-text');

    $('pad-slot-dot').textContent = `P${me.slot + 1}`;
    $('pad-player-nick').textContent = me.nick;
    $('pad-stat-bombs').textContent = String(me.maxBombs);
    $('pad-stat-range').textContent = String(me.blastRange);
    $('pad-stat-wins').textContent = String(me.wins);
    $('pad-stat-kick')?.classList.toggle('is-hidden', !me.canKick);

    const powerScore =
      me.maxBombs + me.blastRange + Math.round(me.speed * 10) + (me.canKick ? 5 : 0);
    if (st.lastPowerScore > 0 && powerScore > st.lastPowerScore && arena.status === 'playing') {
      vibrate([25, 30, 25]);
    }
    st.lastPowerScore = powerScore;

    if (st.lastAlive && !me.alive && arena.status === 'playing') {
      vibrate([120, 45, 140]);
    }
    st.lastAlive = me.alive;

    shell?.classList.remove('is-dead', 'is-winner');
    pill?.classList.remove('is-dead', 'is-winner');

    if (arena.status === 'lobby') {
      if (pill) pill.textContent = 'LOBBY';
      if (bannerTxt) bannerTxt.textContent = 'APERTE START';
    } else if (arena.status === 'playing') {
      if (me.alive) {
        if (pill) pill.textContent = arena.suddenDeathActive ? 'MORTE SÚBITA' : 'VIVO';
        if (bannerTxt) bannerTxt.textContent = `RODADA #${arena.round}`;
      } else {
        if (pill) {
          pill.textContent = 'KO';
          pill.classList.add('is-dead');
        }
        shell?.classList.add('is-dead');
        if (bannerTxt) bannerTxt.textContent = 'ELIMINADO';
      }
    } else if (arena.status === 'round_over') {
      if (arena.isDraw) {
        if (pill) pill.textContent = 'EMPATE';
        if (bannerTxt) bannerTxt.textContent = 'START = REVANCHE';
      } else if (arena.winnerId === me.id) {
        if (pill) {
          pill.textContent = '🏆 VENCEU!';
          pill.classList.add('is-winner');
        }
        shell?.classList.add('is-winner');
        if (bannerTxt) bannerTxt.textContent = 'START = PRÓXIMA';
        if (st.lastRoundOverNotified !== arena.round) {
          st.lastRoundOverNotified = arena.round;
          vibrate([50, 40, 50, 40, 120]);
        }
      } else {
        if (pill) {
          pill.textContent = 'KO';
          pill.classList.add('is-dead');
        }
        shell?.classList.add('is-dead');
        if (bannerTxt) bannerTxt.textContent = `WIN: ${(arena.winnerNick || '').slice(0, 10)}`;
      }
    }
  }

  function connectStreams() {
    if (st.bombSse) {
      try {
        st.bombSse.close();
      } catch {}
    }
    st.bombSse = new EventSource('/api/bomberman/stream');
    st.bombSse.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'bomberman_state' && msg.state) {
          applyArenaState(msg.state);
        }
      } catch {}
    };

    if (st.padSse) {
      try {
        st.padSse.close();
      } catch {}
    }
    st.padSse = new EventSource('/api/pad/stream');
    st.padSse.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'pad_profile' && msg.profile) {
          applyLayoutProfile(msg.profile);
        }
      } catch {}
    };
  }

  // ================= JOIN / START / LEAVE =================
  async function handleJoinSubmit(ev) {
    ev.preventDefault();
    showConnectError('');
    const nick = ($('pad-nick-input')?.value || '').trim();
    if (!nick) {
      showConnectError('Digite um apelido para conectar.');
      return;
    }

    try {
      localStorage.setItem(NICK_STORAGE_KEY, nick);
    } catch {}

    // Trigger Fullscreen + Landscape Orientation Lock inside user tap gesture
    void enterLandscapeFullscreen();

    const btn = $('pad-btn-connect');
    if (btn) btn.disabled = true;

    try {
      if (st.profile.layout === 'bomberman') {
        const res = await fetch('/api/bomberman/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nick, deviceType: 'mobile' }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        st.playerId = data.playerId;
        st.slot = data.slot;
        st.color = data.color;
        st.nick = data.nick;
        st.lastAlive = true;
        st.lastPowerScore = 0;

        document.documentElement.style.setProperty('--player-color', data.color);
        $('pad-connect-screen')?.classList.add('is-hidden');
        $('pad-gamepad-screen')?.classList.remove('is-hidden');
        vibrate(40);
        if (data.state) applyArenaState(data.state);
      } else {
        // Non-Bomberman universal mode (emulators / Stage 5 native arcade games)
        const selectedSlot = Number.parseInt($('pad-slot-select')?.value || '1', 10);
        st.nick = nick;
        st.slot = Number.isInteger(selectedSlot) && selectedSlot >= 0 && selectedSlot <= 3 ? selectedSlot : 0;
        const slotColors = ['#54D930', '#05AFF2', '#F2A03D', '#F25430'];
        st.color = slotColors[st.slot] || '#54D930';
        document.documentElement.style.setProperty('--player-color', st.color);
        $('pad-slot-dot').textContent = `P${st.slot + 1}`;
        $('pad-player-nick').textContent = nick;
        $('pad-status-pill').textContent = 'CONECTADO';
        $('pad-banner-text').textContent = 'START = INICIAR';
        $('pad-connect-screen')?.classList.add('is-hidden');
        $('pad-gamepad-screen')?.classList.remove('is-hidden');
        vibrate(40);
      }
    } catch (err) {
      showConnectError(err.message || 'Falha ao conectar.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function handleStartClick() {
    try {
      await fetch('/api/bomberman/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      vibrate(30);
    } catch {}
  }

  async function handleLeaveClick() {
    const pid = st.playerId;
    st.playerId = null;
    setDirection(null);
    if (pid) {
      try {
        await fetch('/api/bomberman/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'leave', playerId: pid }),
        });
      } catch {}
    }
    $('pad-gamepad-screen')?.classList.add('is-hidden');
    $('pad-connect-screen')?.classList.remove('is-hidden');
  }

  function init() {
    let savedNick = 'MobileP2';
    try {
      savedNick = localStorage.getItem(NICK_STORAGE_KEY) || savedNick;
    } catch {}
    const input = $('pad-nick-input');
    if (input) input.value = savedNick;

    applyLayoutProfile(st.profile);

    $('pad-join-form')?.addEventListener('submit', handleJoinSubmit);
    $('pad-btn-fs')?.addEventListener('click', () => void toggleFullscreen());
    $('pad-btn-leave')?.addEventListener('click', () => void handleLeaveClick());
    $('pad-slot-dot')?.addEventListener('click', () => {
      if (st.profile.layout === 'bomberman') return;
      st.slot = ((typeof st.slot === 'number' ? st.slot : 0) + 1) % 4;
      const slotColors = ['#54D930', '#05AFF2', '#F2A03D', '#F25430'];
      st.color = slotColors[st.slot] || '#54D930';
      document.documentElement.style.setProperty('--player-color', st.color);
      $('pad-slot-dot').textContent = `P${st.slot + 1}`;
      vibrate(20);
    });

    bindTouchControls();
    connectStreams();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
