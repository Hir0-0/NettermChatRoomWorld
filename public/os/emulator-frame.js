/**
 * Isolated EmulatorJS WebAssembly Runtime Frame.
 *
 * Receives local ROM ArrayBuffer via postMessage (no permanent upload required),
 * boots EmulatorJS (gba | snes | arcade), bridges Universal Mobile /pad & Gamepad API inputs,
 * and exchanges binary Save States with the parent Arcade Hub for server persistence.
 */
(function () {
  'use strict';

  const BUTTON_TO_RETRO_IDX = {
    B: 0,
    Y: 1,
    SELECT: 2,
    START: 3,
    up: 4,
    down: 5,
    left: 6,
    right: 7,
    A: 8,
    X: 9,
    L: 10,
    R: 11,
  };

  const BUTTON_TO_KEY = {
    B: { key: 'z', code: 'KeyZ', keyCode: 90 },
    Y: { key: 'a', code: 'KeyA', keyCode: 65 },
    SELECT: { key: 'v', code: 'KeyV', keyCode: 86 },
    START: { key: 'Enter', code: 'Enter', keyCode: 13 },
    up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    A: { key: 'x', code: 'KeyX', keyCode: 88 },
    X: { key: 's', code: 'KeyS', keyCode: 83 },
    L: { key: 'q', code: 'KeyQ', keyCode: 81 },
    R: { key: 'e', code: 'KeyE', keyCode: 69 },
  };

  let booted = false;
  let romObjectUrl = null;

  function postParent(payload, transfer) {
    try {
      window.parent.postMessage(payload, window.location.origin, transfer || []);
    } catch {
      try {
        window.parent.postMessage(payload, '*');
      } catch {}
    }
  }

  function setIdleMessage(title, desc, hidden) {
    const box = document.getElementById('emu-idle');
    const tEl = document.getElementById('emu-idle-title');
    const dEl = document.getElementById('emu-idle-desc');
    if (tEl && title) tEl.textContent = title;
    if (dEl && desc) dEl.textContent = desc;
    if (box) box.classList.toggle('is-hidden', Boolean(hidden));
  }

  function setCrt(enabled) {
    document.getElementById('emu-crt-layer')?.classList.toggle('is-on', Boolean(enabled));
  }

  function injectVirtualInput(button, pressed, playerSlot) {
    const retroIdx = BUTTON_TO_RETRO_IDX[button];
    const pIdx = typeof playerSlot === 'number' && playerSlot >= 0 && playerSlot < 4 ? playerSlot : 0;

    // 1. Direct EmulatorJS RetroArch input hook (works even without canvas keyboard focus!)
    try {
      const gm = window.EJS_emulator?.gameManager;
      if (gm && typeof gm.simulateInput === 'function' && retroIdx !== undefined) {
        gm.simulateInput(pIdx, retroIdx, pressed ? 1 : 0);
        return;
      }
    } catch {}

    // 2. KeyboardEvent fallback bound to EJS_defaultControls
    const spec = BUTTON_TO_KEY[button];
    if (!spec) return;
    const ev = new KeyboardEvent(pressed ? 'keydown' : 'keyup', {
      key: spec.key,
      code: spec.code,
      keyCode: spec.keyCode,
      which: spec.keyCode,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ev);
    document.dispatchEvent(ev);
  }

  function bootEmulator(msg) {
    if (booted) return;
    booted = true;

    const core = msg.core || 'snes';
    const gameTitle = msg.gameTitle || 'ROM Local';
    const loaderBase = msg.loaderBase || 'https://cdn.emulatorjs.org/stable/data/';
    setCrt(msg.crtEnabled !== false);

    if (romObjectUrl) {
      URL.revokeObjectURL(romObjectUrl);
      romObjectUrl = null;
    }

    const blob = new Blob([msg.romBuffer], { type: 'application/octet-stream' });
    romObjectUrl = URL.createObjectURL(blob);

    setIdleMessage(
      `CARREGANDO NÚCLEO ${String(core).toUpperCase()}...`,
      `Inicializando WebAssembly para "${gameTitle}"...`,
      false,
    );

    window.EJS_player = '#ejs-stage';
    window.EJS_core = core;
    window.EJS_gameName = gameTitle;
    window.EJS_gameUrl = romObjectUrl;
    window.EJS_pathtodata = loaderBase;
    window.EJS_startOnLoaded = true;
    window.EJS_color = '#54D930';
    window.EJS_backgroundColor = '#050806';
    window.EJS_AdUrl = '';
    window.EJS_Buttons = {
      playPause: true,
      restart: true,
      mute: true,
      settings: true,
      fullscreen: true,
      saveState: false,
      loadState: false,
      screenRecord: false,
      gamepad: true,
      cheat: false,
      volume: true,
      saveSavFiles: false,
      loadSavFiles: false,
      quickSave: false,
      quickLoad: false,
      screenshot: true,
      cacheManager: false,
    };

    window.EJS_defaultControls = {
      0: {
        0: { value: 'z', value2: 'BUTTON_2' },
        1: { value: 'a', value2: 'BUTTON_4' },
        2: { value: 'v', value2: 'SELECT' },
        3: { value: 'enter', value2: 'START' },
        4: { value: 'up arrow', value2: 'DPAD_UP' },
        5: { value: 'down arrow', value2: 'DPAD_DOWN' },
        6: { value: 'left arrow', value2: 'DPAD_LEFT' },
        7: { value: 'right arrow', value2: 'DPAD_RIGHT' },
        8: { value: 'x', value2: 'BUTTON_1' },
        9: { value: 's', value2: 'BUTTON_3' },
        10: { value: 'q', value2: 'LEFT_TOP_SHOULDER' },
        11: { value: 'e', value2: 'RIGHT_TOP_SHOULDER' },
      },
    };

    window.EJS_onGameStart = () => {
      setIdleMessage('', '', true);
      postParent({ type: 'ejs:ready', core, gameTitle });
    };

    const script = document.createElement('script');
    script.src = `${loaderBase.replace(/\/+$/, '')}/loader.js`;
    script.async = true;
    script.onload = () => {
      // Hide idle screen after loader mounts its UI
      setTimeout(() => setIdleMessage('', '', true), 500);
      postParent({ type: 'ejs:loaded', core, gameTitle });
    };
    script.onerror = () => {
      setIdleMessage(
        'NÚCLEO WEBASSEMBLY INDISPONÍVEL OFFLINE',
        `Não foi possível carregar ${script.src}. Verifique o acesso à internet ou coloque os arquivos do EmulatorJS em public/vendor/emulatorjs/.`,
        false,
      );
      postParent({
        type: 'ejs:error',
        message: 'Falha ao carregar loader.js do EmulatorJS (sem rede ou CDN bloqueada).',
      });
    };
    document.body.appendChild(script);
  }

  function handleSaveStateRequest(slot) {
    try {
      const gm = window.EJS_emulator?.gameManager;
      if (!gm || typeof gm.getState !== 'function') {
        postParent({
          type: 'ejs:error',
          message: 'Inicie o jogo no emulador antes de gravar um Save State.',
        });
        return;
      }
      const stateBytes = gm.getState();
      if (!stateBytes || !stateBytes.byteLength) {
        postParent({
          type: 'ejs:error',
          message: 'O núcleo ainda não retornou dados de estado para salvar.',
        });
        return;
      }
      const copy = new Uint8Array(stateBytes);
      postParent(
        { type: 'ejs:state-data', slot, buffer: copy.buffer },
        [copy.buffer],
      );
    } catch (err) {
      postParent({
        type: 'ejs:error',
        message: `Erro ao extrair Save State: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  function handleLoadStateRequest(slot, buffer) {
    try {
      const gm = window.EJS_emulator?.gameManager;
      if (!gm || typeof gm.loadState !== 'function') {
        postParent({
          type: 'ejs:error',
          message: 'Inicie a ROM antes de carregar um Save State.',
        });
        return;
      }
      gm.loadState(new Uint8Array(buffer));
      postParent({ type: 'ejs:state-loaded', slot });
    } catch (err) {
      postParent({
        type: 'ejs:error',
        message: `Erro ao aplicar Save State: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  window.addEventListener('message', (ev) => {
    if (ev.origin && ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ejs:boot' && msg.romBuffer) {
      bootEmulator(msg);
    } else if (msg.type === 'ejs:input') {
      injectVirtualInput(msg.button, Boolean(msg.pressed), msg.slot);
    } else if (msg.type === 'ejs:crt') {
      setCrt(Boolean(msg.enabled));
    } else if (msg.type === 'ejs:save-state') {
      handleSaveStateRequest(msg.slot || 1);
    } else if (msg.type === 'ejs:load-state' && msg.buffer) {
      handleLoadStateRequest(msg.slot || 1, msg.buffer);
    }
  });

  window.addEventListener('beforeunload', () => {
    if (romObjectUrl) {
      URL.revokeObjectURL(romObjectUrl);
      romObjectUrl = null;
    }
  });

  postParent({ type: 'ejs:frame-mounted' });
})();
