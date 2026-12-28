/**
 * Isolated EmulatorJS WebAssembly Runtime Frame.
 *
 * Fixes applied:
 *  - Accepts real same-origin ephemeral RAM ROM URL preserving exact filename/extension (.gba/.sfc/.smc/.zip)
 *    with fallback to a named File object (never an extensionless blob URL).
 *  - Removes incomplete EJS_defaultControls override that crashed EmulatorJS v4 setupKeys().
 *  - Sets EJS_startOnLoaded = false and EJS_threads = false so iframe autoplay/SAB policies never freeze boot.
 *  - Captures runtime errors and waits for EmulatorJS DOM mount / EJS_ready before hiding loading overlay.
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
  let mountObserver = null;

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

    // 2. KeyboardEvent fallback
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

  function watchStageForMount() {
    const stage = document.getElementById('ejs-stage');
    if (!stage) return;
    if (mountObserver) {
      try {
        mountObserver.disconnect();
      } catch {}
    }
    mountObserver = new MutationObserver(() => {
      if (stage.querySelector('canvas, .ejs_start_button, .ejs_parent')) {
        setIdleMessage('', '', true);
        try {
          mountObserver.disconnect();
        } catch {}
      }
    });
    mountObserver.observe(stage, { childList: true, subtree: true });
  }

  function bootEmulator(msg) {
    if (booted) return;
    booted = true;

    const core = msg.core || 'gba';
    const fileName = msg.fileName || `${msg.gameTitle || 'rom'}.${core === 'gba' ? 'gba' : core === 'snes' ? 'sfc' : 'zip'}`;
    const gameTitle = msg.gameTitle || fileName.replace(/\.[^.]+$/, '');
    const loaderBase = (msg.loaderBase || 'https://cdn.emulatorjs.org/stable/data/').replace(/\/+$/, '') + '/';
    setCrt(msg.crtEnabled !== false);

    if (romObjectUrl) {
      URL.revokeObjectURL(romObjectUrl);
      romObjectUrl = null;
    }

    // Prefer same-origin RAM session URL (preserves exact filename & extension for mGBA/Snes9x/FBNeo)
    let gameUrl = '';
    if (typeof msg.romUrl === 'string' && msg.romUrl.trim()) {
      gameUrl = msg.romUrl.trim();
    } else if (msg.romBuffer) {
      // Fallback: named File object (preserves .name extension in EmulatorJS v4)
      const romFile = new File([msg.romBuffer], fileName, { type: 'application/octet-stream' });
      gameUrl = romFile;
    } else {
      setIdleMessage('ERRO AO CARREGAR ROM', 'Nenhum dado de ROM foi recebido.', false);
      postParent({ type: 'ejs:error', message: 'Buffer/URL da ROM ausente.' });
      return;
    }

    setIdleMessage(
      `CARREGANDO NÚCLEO ${String(core).toUpperCase()}...`,
      `Preparando "${fileName}" via WebAssembly (${loaderBase.startsWith('/') ? 'local' : 'CDN'})...`,
      false,
    );

    window.EJS_player = '#ejs-stage';
    window.EJS_core = core;
    window.EJS_gameName = gameTitle;
    window.EJS_gameUrl = gameUrl;
    window.EJS_pathtodata = loaderBase;
    window.EJS_startOnLoaded = false; // Avoid iframe AudioContext autoplay freeze; user clicks Play cleanly
    window.EJS_threads = false; // Works reliably without SharedArrayBuffer COOP/COEP headers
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
      saveSavFiles: true,
      loadSavFiles: true,
      quickSave: false,
      quickLoad: false,
      screenshot: true,
      cacheManager: false,
    };

    // NOTE: Do NOT set a partial window.EJS_defaultControls (missing indices 12..29 crashes EmulatorJS v4!).
    window.EJS_ready = () => {
      setIdleMessage('', '', true);
      postParent({ type: 'ejs:loaded', core, gameTitle });
    };

    window.EJS_onGameStart = () => {
      setIdleMessage('', '', true);
      postParent({ type: 'ejs:ready', core, gameTitle });
    };

    watchStageForMount();

    const script = document.createElement('script');
    script.src = `${loaderBase}loader.js`;
    script.async = true;
    script.onload = () => {
      postParent({ type: 'ejs:loaded', core, gameTitle });
      // Safety hide if EmulatorJS mounted its own UI
      setTimeout(() => {
        const stage = document.getElementById('ejs-stage');
        if (stage && stage.children.length > 0) {
          setIdleMessage('', '', true);
        }
      }, 1200);
    };
    script.onerror = () => {
      setIdleMessage(
        'NÚCLEO WEBASSEMBLY INDISPONÍVEL',
        `Não foi possível carregar ${script.src}. Verifique sua conexão com a internet ou coloque os arquivos do EmulatorJS em public/vendor/emulatorjs/.`,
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
          message: 'Clique em Play e inicie o jogo antes de gravar um Save State.',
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
          message: 'Clique em Play e inicie a ROM antes de carregar um Save State.',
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

  window.addEventListener('error', (ev) => {
    if (!booted) return;
    const msg = ev?.message || 'Erro interno no núcleo do emulador.';
    setIdleMessage('ERRO NO EMULADOR WASM', msg, false);
    postParent({ type: 'ejs:error', message: msg });
  });

  window.addEventListener('message', (ev) => {
    if (ev.origin && ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ejs:boot' && (msg.romUrl || msg.romBuffer)) {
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
    if (mountObserver) {
      try {
        mountObserver.disconnect();
      } catch {}
    }
  });

  postParent({ type: 'ejs:frame-mounted' });
})();
