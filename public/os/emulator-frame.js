/**
 * Isolated EmulatorJS WebAssembly Runtime Frame (Fresh iframe per boot).
 *
 * Bug 2 Fixes:
 *  - Always runs inside a freshly created <iframe> destroyed/recreated from scratch on every ROM load or Restart.
 *  - Receives ROM ArrayBuffer via postMessage, supports direct .gba/.gb/.gbc/.smc/.sfc AND .zip extraction
 *    (keeping Arcade romsets zipped as required by FBNeo/MAME), and creates the Blob URL locally right before
 *    injecting loader.js — revoking it ONLY on beforeunload.
 *  - Disables problematic EmulatorJS IndexedDB caching (window.EJS_disableDatabases = true) + clears stale EJS DBs.
 *  - Runs a 15-second diagnostic timeout that surfaces real failure causes (WASM CDN failure, corrupt HTML/format,
 *    network error) instead of hanging infinitely on "Carregando dados do jogo".
 */
(function () {
  'use strict';

  const DIAGNOSTIC_TIMEOUT_MS = 15000;
  const EXTRACTABLE_ROM_EXTS = ['.gba', '.gb', '.gbc', '.sfc', '.smc', '.fig'];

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
  let gameStarted = false;
  let romObjectUrl = null;
  let mountObserver = null;
  let diagTimer = null;
  let lastFetchError = '';
  let lastRuntimeError = '';
  let currentBootMeta = { core: '', fileName: '', sizeBytes: 0, loaderBase: '' };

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

  function clearDiagnosticTimer() {
    if (diagTimer) {
      clearTimeout(diagTimer);
      diagTimer = null;
    }
  }

  function showDiagnosticError(title, message, extraMeta) {
    clearDiagnosticTimer();
    const panel = document.getElementById('emu-diag');
    const tEl = document.getElementById('emu-diag-title');
    const mEl = document.getElementById('emu-diag-msg');
    const metaEl = document.getElementById('emu-diag-meta');
    if (tEl) tEl.textContent = title || 'ERRO AO CARREGAR EMULADOR';
    if (mEl) mEl.textContent = message || 'Falha desconhecida ao carregar o núcleo ou a ROM.';
    if (metaEl) {
      const lines = [
        `Arquivo: ${currentBootMeta.fileName || '—'} (${currentBootMeta.sizeBytes} bytes) · Núcleo: ${(currentBootMeta.core || '—').toUpperCase()}`,
        `Loader: ${currentBootMeta.loaderBase || '—'}`,
      ];
      if (extraMeta) lines.push(extraMeta);
      if (lastFetchError) lines.push(`Rede: ${lastFetchError}`);
      if (lastRuntimeError) lines.push(`Runtime: ${lastRuntimeError}`);
      metaEl.textContent = lines.join(' | ');
    }
    if (panel) panel.classList.remove('is-hidden');
    postParent({ type: 'ejs:error', message: message || title });
  }

  function hideDiagnosticError() {
    document.getElementById('emu-diag')?.classList.add('is-hidden');
  }

  function armDiagnosticTimeout(phaseLabel) {
    clearDiagnosticTimer();
    diagTimer = setTimeout(() => {
      if (gameStarted) return;
      const stage = document.getElementById('ejs-stage');
      const hasStartBtn = Boolean(stage?.querySelector('.ejs_start_button'));
      if (hasStartBtn && phaseLabel === 'loader') {
        // EmulatorJS is mounted and simply waiting for the user to click Play
        return;
      }
      const statusText = (stage?.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 140);
      const cause = lastFetchError
        ? `Falha de rede ao baixar núcleo WASM/dados: ${lastFetchError}`
        : lastRuntimeError
        ? `Exceção no núcleo WebAssembly: ${lastRuntimeError}`
        : `Tempo limite de 15s atingido durante "${phaseLabel}". Verifique sua conexão com a CDN do EmulatorJS ou se a ROM está íntegra e no console correto (${(currentBootMeta.core || '').toUpperCase()}).`;
      showDiagnosticError(
        'TIMEOUT DE CARREGAMENTO (15s)',
        cause,
        statusText ? `Último estado exibido: "${statusText}"` : '',
      );
    }, DIAGNOSTIC_TIMEOUT_MS);
  }

  function setCrt(enabled) {
    document.getElementById('emu-crt-layer')?.classList.toggle('is-on', Boolean(enabled));
  }

  // Wrap fetch to record real network/CDN failures for 15s diagnostic reporting
  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function wrappedFetch(input, init) {
      const urlStr = typeof input === 'string' ? input : input?.url || '';
      try {
        const res = await origFetch(input, init);
        if (!res.ok && urlStr && !urlStr.startsWith('blob:')) {
          lastFetchError = `HTTP ${res.status} em ${urlStr}`;
        }
        return res;
      } catch (err) {
        if (urlStr && !urlStr.startsWith('blob:')) {
          lastFetchError = `${err instanceof Error ? err.message : String(err)} (${urlStr})`;
        }
        throw err;
      }
    };
  }

  // ================= ZERO-DEPENDENCY IN-MEMORY ZIP EXTRACTOR (GBA / SNES) =================
  function isZipMagic(bytes) {
    return (
      bytes.length >= 22 &&
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      (bytes[2] === 0x03 || bytes[2] === 0x05) &&
      (bytes[3] === 0x04 || bytes[3] === 0x06)
    );
  }

  function looksLikeCorruptedHtmlOrJson(bytes) {
    if (bytes.length < 16) return 'Arquivo vazio ou truncado (< 16 bytes).';
    const head = new TextDecoder('utf-8', { fatal: false })
      .decode(bytes.subarray(0, Math.min(256, bytes.length)))
      .trimStart()
      .toLowerCase();
    if (head.startsWith('<!doctype html') || head.startsWith('<html')) {
      return 'O arquivo selecionado é uma página HTML (download corrompido/bloqueado), não uma ROM válida.';
    }
    if (head.startsWith('{"ok":false') || head.startsWith('{"error":')) {
      return 'O arquivo selecionado contém uma resposta JSON de erro, não uma ROM válida.';
    }
    return null;
  }

  async function inflateRawBytes(compressed) {
    if (typeof DecompressionStream !== 'function') return null;
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    writer.write(compressed);
    writer.close();
    const out = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(out);
  }

  /**
   * For GBA/SNES .zip files, extracts the ROM entry directly in memory so EmulatorJS never hangs
   * trying to download/run external unzip workers on Blob URLs. Leaves Arcade .zip romsets intact.
   */
  async function extractRomFromZipIfApplicable(rawBytes, core) {
    if (core === 'arcade' || !isZipMagic(rawBytes)) {
      return { bytes: rawBytes, extractedName: null, detectedCore: core };
    }

    try {
      const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
      const minPos = Math.max(0, rawBytes.length - 65558);
      let eocdOffset = -1;
      for (let i = rawBytes.length - 22; i >= minPos; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
          eocdOffset = i;
          break;
        }
      }
      if (eocdOffset === -1) return { bytes: rawBytes, extractedName: null, detectedCore: core };

      const totalEntries = view.getUint16(eocdOffset + 10, true);
      let cdPos = view.getUint32(eocdOffset + 16, true);
      const decoder = new TextDecoder('utf-8', { fatal: false });

      for (let i = 0; i < totalEntries; i++) {
        if (cdPos + 46 > rawBytes.length || view.getUint32(cdPos, true) !== 0x02014b50) break;
        const method = view.getUint16(cdPos + 10, true);
        const compSize = view.getUint32(cdPos + 20, true);
        const nameLen = view.getUint16(cdPos + 28, true);
        const extraLen = view.getUint16(cdPos + 30, true);
        const commentLen = view.getUint16(cdPos + 32, true);
        const localOffset = view.getUint32(cdPos + 42, true);
        const entryName = decoder.decode(rawBytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
        cdPos += 46 + nameLen + extraLen + commentLen;

        const lower = entryName.toLowerCase();
        const matchedExt = EXTRACTABLE_ROM_EXTS.find((ext) => lower.endsWith(ext));
        if (!matchedExt) continue;

        if (localOffset + 30 > rawBytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
        const lNameLen = view.getUint16(localOffset + 26, true);
        const lExtraLen = view.getUint16(localOffset + 28, true);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        const compSlice = rawBytes.subarray(dataStart, dataStart + compSize);

        let extracted = null;
        if (method === 0) {
          extracted = compSlice.slice();
        } else if (method === 8) {
          extracted = await inflateRawBytes(compSlice);
        }
        if (extracted && extracted.length > 0) {
          const detectedCore =
            matchedExt === '.gba' || matchedExt === '.gb' || matchedExt === '.gbc'
              ? 'gba'
              : matchedExt === '.sfc' || matchedExt === '.smc' || matchedExt === '.fig'
              ? 'snes'
              : core;
          return {
            bytes: extracted,
            extractedName: entryName.split('/').pop() || entryName,
            detectedCore,
          };
        }
      }
    } catch {
      // Fallback: let EmulatorJS handle the original .zip blob directly
    }

    return { bytes: rawBytes, extractedName: null, detectedCore: core };
  }

  async function clearStaleEmulatorDatabases() {
    try {
      if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
        const dbs = await indexedDB.databases();
        for (const db of dbs) {
          if (db?.name && /emulatorjs|ejs/i.test(db.name)) {
            try {
              indexedDB.deleteDatabase(db.name);
            } catch {}
          }
        }
      }
    } catch {
      // Safe no-op in browsers/contexts where indexedDB.databases() is unavailable
    }
  }

  function injectVirtualInput(button, pressed, playerSlot) {
    const retroIdx = BUTTON_TO_RETRO_IDX[button];
    const pIdx = typeof playerSlot === 'number' && playerSlot >= 0 && playerSlot < 4 ? playerSlot : 0;

    try {
      const gm = window.EJS_emulator?.gameManager;
      if (gm && typeof gm.simulateInput === 'function' && retroIdx !== undefined) {
        gm.simulateInput(pIdx, retroIdx, pressed ? 1 : 0);
        return;
      }
    } catch {}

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

  function watchStageLifecycle() {
    const stage = document.getElementById('ejs-stage');
    if (!stage) return;
    if (mountObserver) {
      try {
        mountObserver.disconnect();
      } catch {}
    }

    // Re-arm the 15s diagnostic timer when the user clicks Start inside EmulatorJS
    stage.addEventListener(
      'click',
      (ev) => {
        if (gameStarted) return;
        const target = ev.target;
        if (target && target.closest && target.closest('.ejs_start_button')) {
          armDiagnosticTimeout('Carregando núcleo WASM e dados do jogo');
        }
      },
      true,
    );

    mountObserver = new MutationObserver(() => {
      if (stage.querySelector('.ejs_start_button')) {
        setIdleMessage('', '', true);
      }
      const canvas = stage.querySelector('canvas');
      if (canvas && canvas.width > 0 && canvas.height > 0 && !stage.querySelector('.ejs_start_button')) {
        setIdleMessage('', '', true);
      }
    });
    mountObserver.observe(stage, { childList: true, subtree: true });
  }

  async function bootEmulator(msg) {
    if (booted) return;
    booted = true;
    gameStarted = false;
    lastFetchError = '';
    lastRuntimeError = '';
    hideDiagnosticError();

    const requestedCore = msg.core || 'gba';
    const rawFileName =
      msg.fileName || `${msg.gameTitle || 'rom'}.${requestedCore === 'gba' ? 'gba' : requestedCore === 'snes' ? 'sfc' : 'zip'}`;
    const loaderBase = (msg.loaderBase || 'https://cdn.emulatorjs.org/stable/data/').replace(/\/+$/, '') + '/';
    setCrt(msg.crtEnabled !== false);

    if (!msg.romBuffer || !(msg.romBuffer instanceof ArrayBuffer)) {
      showDiagnosticError('ROM AUSENTE', 'Nenhum ArrayBuffer de ROM foi recebido pelo iframe.');
      return;
    }

    const rawBytes = new Uint8Array(msg.romBuffer);
    currentBootMeta = {
      core: requestedCore,
      fileName: rawFileName,
      sizeBytes: rawBytes.byteLength,
      loaderBase,
    };

    const badFormatReason = looksLikeCorruptedHtmlOrJson(rawBytes);
    if (badFormatReason) {
      showDiagnosticError('FORMATO DE ROM INVÁLIDO', badFormatReason);
      return;
    }

    setIdleMessage(
      `PREPARANDO NÚCLEO ${String(requestedCore).toUpperCase()}...`,
      `Processando "${rawFileName}" (${(rawBytes.byteLength / 1024).toFixed(1)} KB) em memória local...`,
      false,
    );

    // Clear any previously stuck EmulatorJS IndexedDB caches before boot
    await clearStaleEmulatorDatabases();

    // Extract .gba/.gb/.gbc/.sfc/.smc directly from .zip for GBA/SNES; keep Arcade .zip intact
    const prepared = await extractRomFromZipIfApplicable(rawBytes, requestedCore);
    const effectiveCore = prepared.detectedCore || requestedCore;
    const effectiveFileName = prepared.extractedName || rawFileName;
    const gameTitle = (msg.gameTitle || effectiveFileName.replace(/\.[^.]+$/, '')).trim() || 'ROM Local';

    currentBootMeta.core = effectiveCore;
    currentBootMeta.fileName = effectiveFileName;
    currentBootMeta.sizeBytes = prepared.bytes.byteLength;

    // Create local Blob URL immediately before injecting loader.js (revoked ONLY in beforeunload)
    if (romObjectUrl) {
      URL.revokeObjectURL(romObjectUrl);
      romObjectUrl = null;
    }
    const romBlob = new Blob([prepared.bytes], { type: 'application/octet-stream' });
    romObjectUrl = URL.createObjectURL(romBlob);

    window.EJS_player = '#ejs-stage';
    window.EJS_core = effectiveCore;
    window.EJS_gameName = gameTitle;
    window.EJS_gameUrl = romObjectUrl;
    window.EJS_pathtodata = loaderBase;
    window.EJS_disableDatabases = true; // Prevents infinite "Carregando dados do jogo" IndexedDB lockups
    window.EJS_disableLocalStorage = true;
    window.EJS_startOnLoaded = false; // Avoids iframe AudioContext autoplay freeze
    window.EJS_threads = false; // Works cleanly without SharedArrayBuffer COOP/COEP headers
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

    window.EJS_ready = () => {
      setIdleMessage('', '', true);
      postParent({ type: 'ejs:loaded', core: effectiveCore, gameTitle });
    };

    window.EJS_onGameStart = () => {
      gameStarted = true;
      clearDiagnosticTimer();
      hideDiagnosticError();
      setIdleMessage('', '', true);
      postParent({ type: 'ejs:ready', core: effectiveCore, gameTitle });
    };

    watchStageLifecycle();
    armDiagnosticTimeout('loader');

    const script = document.createElement('script');
    script.src = `${loaderBase}loader.js`;
    script.async = true;
    script.onload = () => {
      postParent({ type: 'ejs:loaded', core: effectiveCore, gameTitle });
    };
    script.onerror = () => {
      showDiagnosticError(
        'NÚCLEO WEBASSEMBLY INDISPONÍVEL',
        `Não foi possível baixar ${script.src}. Verifique o acesso à internet ou coloque os arquivos do EmulatorJS em public/vendor/emulatorjs/.`,
      );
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
    lastRuntimeError = ev?.message || 'Erro interno no núcleo do emulador.';
    if (!gameStarted) {
      showDiagnosticError('ERRO NO EMULADOR WASM', lastRuntimeError);
    }
  });

  window.addEventListener('unhandledrejection', (ev) => {
    if (!booted) return;
    const reason = ev?.reason;
    lastRuntimeError = reason instanceof Error ? reason.message : String(reason || 'Promise rejeitada no emulador.');
    if (!gameStarted) {
      showDiagnosticError('ERRO ASSÍNCRONO NO EMULADOR', lastRuntimeError);
    }
  });

  document.getElementById('emu-diag-retry')?.addEventListener('click', () => {
    postParent({ type: 'ejs:retry' });
  });

  window.addEventListener('message', (ev) => {
    if (ev.origin && ev.origin !== window.location.origin) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ejs:boot' && msg.romBuffer) {
      void bootEmulator(msg);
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
    clearDiagnosticTimer();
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
