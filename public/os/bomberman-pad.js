/**
 * CyberBomb // Dedicated Multi-Touch Mobile Gamepad Controller
 *
 * - Independent PointerEvents tracking for D-Pad (continuous finger slide) and BOMB button
 * - Zero HTTP flooding: only transmits direction changes + discrete PLACE_BOMB events
 * - Live SSE sync (/api/bomberman/stream) for color border, power-up HUD, status & haptics
 */
(function () {
  'use strict';

  const NICK_STORAGE_KEY = 'cyberbomb_mobile_nick';
  const $ = (id) => document.getElementById(id);

  const st = {
    playerId: null,
    slot: null,
    color: '#54D930',
    nick: '',
    arena: null,
    sse: null,
    dpadPointerId: null,
    bombPointerId: null,
    activeDir: null,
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

  function sendInput(action, direction) {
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

  function setDirection(nextDir) {
    if (nextDir === st.activeDir) return;
    st.activeDir = nextDir;

    // Highlight active arrow
    document.querySelectorAll('.pad-dpad__dir').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.dir === nextDir);
    });

    if (nextDir) {
      sendInput('MOVE', nextDir);
    } else {
      sendInput('STOP');
    }
  }

  function updateKnobVisual(dx, dy, maxRadius) {
    const knob = $('pad-dpad-knob');
    if (!knob) return;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxRadius * 0.48);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 1 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 1 ? Math.sin(angle) * clamped : 0;
    knob.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
  }

  function handleDpadPointer(ev) {
    const dpad = $('pad-dpad');
    if (!dpad) return;
    const rect = dpad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = ev.clientX - cx;
    const dy = ev.clientY - cy;
    const radius = Math.min(rect.width, rect.height) / 2;
    const deadzone = radius * 0.16;

    updateKnobVisual(dx, dy, radius);

    if (Math.hypot(dx, dy) < deadzone) {
      setDirection(null);
      return;
    }

    if (Math.abs(dx) >= Math.abs(dy)) {
      setDirection(dx > 0 ? 'right' : 'left');
    } else {
      setDirection(dy > 0 ? 'down' : 'up');
    }
  }

  function releaseDpad() {
    st.dpadPointerId = null;
    updateKnobVisual(0, 0, 1);
    setDirection(null);
  }

  function bindTouchGamepad() {
    const dpad = $('pad-dpad');
    const bombBtn = $('pad-bomb-btn');

    if (dpad) {
      dpad.addEventListener('pointerdown', (ev) => {
        if (st.dpadPointerId !== null) return;
        ev.preventDefault();
        st.dpadPointerId = ev.pointerId;
        try {
          dpad.setPointerCapture(ev.pointerId);
        } catch {}
        handleDpadPointer(ev);
      });

      dpad.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== st.dpadPointerId) return;
        ev.preventDefault();
        handleDpadPointer(ev);
      });

      const onDpadUp = (ev) => {
        if (ev.pointerId !== st.dpadPointerId) return;
        ev.preventDefault();
        releaseDpad();
      };
      dpad.addEventListener('pointerup', onDpadUp);
      dpad.addEventListener('pointercancel', onDpadUp);
      dpad.addEventListener('lostpointercapture', onDpadUp);
    }

    if (bombBtn) {
      bombBtn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        st.bombPointerId = ev.pointerId;
        try {
          bombBtn.setPointerCapture(ev.pointerId);
        } catch {}
        bombBtn.classList.add('is-pressed');
        vibrate(35);
        sendInput('PLACE_BOMB');
      });

      const onBombUp = (ev) => {
        if (ev.pointerId !== st.bombPointerId) return;
        st.bombPointerId = null;
        bombBtn.classList.remove('is-pressed');
      };
      bombBtn.addEventListener('pointerup', onBombUp);
      bombBtn.addEventListener('pointercancel', onBombUp);
      bombBtn.addEventListener('lostpointercapture', onBombUp);
    }

    // Optional keyboard fallback when testing /bomberman-pad in a desktop browser tab
    window.addEventListener('keydown', (ev) => {
      if (!st.playerId) return;
      const map = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      };
      const dir = map[ev.code];
      if (dir) {
        ev.preventDefault();
        if (!st.keyStack.includes(dir)) st.keyStack.push(dir);
        setDirection(st.keyStack[st.keyStack.length - 1]);
      } else if (ev.code === 'Space' && !ev.repeat) {
        ev.preventDefault();
        sendInput('PLACE_BOMB');
      }
    });

    window.addEventListener('keyup', (ev) => {
      const map = {
        ArrowUp: 'up',
        KeyW: 'up',
        ArrowDown: 'down',
        KeyS: 'down',
        ArrowLeft: 'left',
        KeyA: 'left',
        ArrowRight: 'right',
        KeyD: 'right',
      };
      const dir = map[ev.code];
      if (!dir) return;
      const idx = st.keyStack.indexOf(dir);
      if (idx !== -1) st.keyStack.splice(idx, 1);
      setDirection(st.keyStack.length > 0 ? st.keyStack[st.keyStack.length - 1] : null);
    });
  }

  // ================= SSE SYNC & UI FEEDBACK =================
  function applyArenaState(arena) {
    st.arena = arena;

    // Update pre-connect preview
    const preview = $('pad-lobby-preview');
    if (preview) {
      const phase =
        arena.status === 'playing'
          ? `Partida em andamento (Rodada #${arena.round})`
          : arena.status === 'round_over'
          ? `Rodada #${arena.round} encerrada`
          : 'Sala no Lobby (pronta para entrar)';
      const humans = arena.players.filter((p) => !p.isBot).length;
      const bots = arena.players.filter((p) => p.isBot).length;
      preview.textContent = `${phase} · ${humans} humano(s), ${bots} bot(s) / 4 vagas`;
    }

    if (!st.playerId) return;

    const me = arena.players.find((p) => p.id === st.playerId);
    if (!me) {
      // Player left or was reset out of the room
      st.playerId = null;
      $('pad-gamepad-screen')?.classList.add('is-hidden');
      $('pad-connect-screen')?.classList.remove('is-hidden');
      return;
    }

    // Apply player neon color to shell frame
    st.color = me.color;
    document.documentElement.style.setProperty('--player-color', me.color);

    const shell = $('pad-shell');
    const pill = $('pad-status-pill');
    const phaseEl = $('pad-match-phase');
    const banner = $('pad-banner');
    const bannerTxt = $('pad-banner-text');
    const startBtn = $('pad-btn-start');

    $('pad-slot-dot').textContent = `P${me.slot + 1}`;
    $('pad-player-nick').textContent = me.nick;
    $('pad-stat-bombs').textContent = String(me.maxBombs);
    $('pad-stat-range').textContent = String(me.blastRange);
    $('pad-stat-speed').textContent = me.speed.toFixed(1);
    $('pad-stat-wins').textContent = String(me.wins);

    // Haptics on power-up pickup
    const powerScore = me.maxBombs + me.blastRange + Math.round(me.speed * 10);
    if (st.lastPowerScore > 0 && powerScore > st.lastPowerScore && arena.status === 'playing') {
      vibrate([25, 30, 25]);
    }
    st.lastPowerScore = powerScore;

    // Haptics on elimination
    if (st.lastAlive && !me.alive && arena.status === 'playing') {
      vibrate([120, 45, 140]);
    }
    st.lastAlive = me.alive;

    // Status pill & banner
    shell?.classList.remove('is-dead', 'is-winner');
    pill?.classList.remove('is-dead', 'is-winner');

    if (arena.status === 'lobby') {
      if (phaseEl) phaseEl.textContent = `LOBBY · ${arena.players.length}/4`;
      if (pill) pill.textContent = 'NO LOBBY';
      banner?.classList.remove('is-hidden');
      if (bannerTxt) bannerTxt.textContent = 'Conectado! Aguarde o host ou inicie a partida agora.';
      if (startBtn) startBtn.textContent = '▶ INICIAR PARTIDA';
    } else if (arena.status === 'playing') {
      if (phaseEl) phaseEl.textContent = `RODADA #${arena.round}`;
      banner?.classList.add('is-hidden');
      if (me.alive) {
        if (pill) pill.textContent = 'VIVO';
      } else {
        if (pill) {
          pill.textContent = 'ELIMINADO';
          pill.classList.add('is-dead');
        }
        shell?.classList.add('is-dead');
      }
    } else if (arena.status === 'round_over') {
      if (phaseEl) phaseEl.textContent = `FIM DA RODADA #${arena.round}`;
      banner?.classList.remove('is-hidden');
      if (startBtn) startBtn.textContent = '▶ PRÓXIMA RODADA';

      if (arena.isDraw) {
        if (pill) pill.textContent = 'EMPATE';
        if (bannerTxt) bannerTxt.textContent = 'Empate explosivo! Toque para nova rodada.';
      } else if (arena.winnerId === me.id) {
        if (pill) {
          pill.textContent = '🏆 VENCEDOR!';
          pill.classList.add('is-winner');
        }
        shell?.classList.add('is-winner');
        if (bannerTxt) bannerTxt.textContent = 'Você venceu esta rodada!';
        if (st.lastRoundOverNotified !== arena.round) {
          st.lastRoundOverNotified = arena.round;
          vibrate([50, 40, 50, 40, 120]);
        }
      } else {
        if (pill) {
          pill.textContent = 'ELIMINADO';
          pill.classList.add('is-dead');
        }
        shell?.classList.add('is-dead');
        if (bannerTxt) bannerTxt.textContent = `Vencedor: ${arena.winnerNick || 'Outro jogador'}`;
      }
    }
  }

  function connectSse() {
    if (st.sse) {
      try {
        st.sse.close();
      } catch {}
    }
    const es = new EventSource('/api/bomberman/stream');
    st.sse = es;
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'bomberman_state' && msg.state) {
          applyArenaState(msg.state);
        }
      } catch {}
    };
  }

  // ================= JOIN / START / LEAVE ACTIONS =================
  async function handleJoinSubmit(ev) {
    ev.preventDefault();
    showConnectError('');
    const nickInput = $('pad-nick-input');
    const nick = (nickInput?.value || '').trim();
    if (!nick) {
      showConnectError('Digite um apelido para entrar na partida.');
      return;
    }

    try {
      localStorage.setItem(NICK_STORAGE_KEY, nick);
    } catch {}

    const btn = $('pad-btn-connect');
    if (btn) btn.disabled = true;

    try {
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

      if (data.state) {
        applyArenaState(data.state);
      }
    } catch (err) {
      showConnectError(err.message || 'Falha ao conectar na sala.');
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
    if (!st.playerId) return;
    const pid = st.playerId;
    st.playerId = null;
    setDirection(null);
    try {
      await fetch('/api/bomberman/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave', playerId: pid }),
      });
    } catch {}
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

    $('pad-join-form')?.addEventListener('submit', handleJoinSubmit);
    $('pad-btn-start')?.addEventListener('click', handleStartClick);
    $('pad-btn-leave')?.addEventListener('click', handleLeaveClick);

    bindTouchGamepad();
    connectSse();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
