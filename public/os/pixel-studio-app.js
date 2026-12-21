/**
 * Cyberdeck OS Native App: Estúdio Pixel & ASCII
 * - Mini editor 16x16 / 32x32 com pincel, borracha, espelho X e presets
 * - Importador de imagem (PNG/JPG/WEBP) com slider de contraste (50%-200%)
 * - Preview ao vivo e disparo direto como figurinha ASCII colorida E2EE no Comms
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const SWATCHES = ['#54D930', '#05AFF2', '#F2A03D', '#F25430', '#F2E8D5', '#e056fd', '#04B2D9', '#11150f'];

  const st = {
    sourceMode: 'pixel', // 'pixel' | 'image'
    gridSize: 16,
    pixels: [],
    color: '#54D930',
    eraser: false,
    mirrorX: false,
    contrast: 100,
    asciiMode: 'blocks',
    asciiWidth: 34,
    importedBitmap: null,
    importedName: 'pixel-art.png',
    lastPngB64: null,
    rootEl: null,
    canvas: null,
    previewTimer: null,
  };

  function toast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const d = document.createElement('div');
    d.className = `toast${isErr ? ' toast--error' : ''}`;
    d.textContent = msg;
    stack.appendChild(d);
    setTimeout(() => d.remove(), 3200);
  }

  function initGrid(size) {
    st.gridSize = size;
    st.pixels = new Array(size * size).fill(null);
  }

  function seedPreset(name) {
    initGrid(16);
    const set = (x, y, col) => {
      if (x >= 0 && x < 16 && y >= 0 && y < 16) st.pixels[y * 16 + x] = col;
    };
    if (name === 'heart') {
      const rows = [
        '................',
        '..####....####..',
        '.######..######.',
        '################',
        '################',
        '################',
        '.##############.',
        '..############..',
        '...##########...',
        '....########....',
        '.....######.....',
        '......####......',
        '.......##.......',
      ];
      rows.forEach((r, y) => {
        for (let x = 0; x < r.length; x++) {
          if (r[x] === '#') set(x, y + 1, y < 4 ? '#F2A03D' : '#F25430');
        }
      });
    } else if (name === 'bolt') {
      const pts = [
        [9, 1], [8, 2], [9, 2], [7, 3], [8, 3], [6, 4], [7, 4], [5, 5], [6, 5], [7, 5],
        [4, 6], [5, 6], [6, 6], [7, 6], [8, 6], [9, 6], [10, 6], [11, 6],
        [7, 7], [8, 7], [9, 7], [10, 7], [6, 8], [7, 8], [8, 8], [9, 8],
        [6, 9], [7, 9], [8, 9], [5, 10], [6, 10], [7, 10], [5, 11], [6, 11], [4, 12], [5, 12], [4, 13],
      ];
      pts.forEach(([x, y]) => set(x, y, y % 2 === 0 ? '#F2A03D' : '#54D930'));
    } else {
      // Cyberdeck smiley
      for (let i = 3; i <= 12; i++) {
        set(i, 2, '#54D930');
        set(i, 13, '#54D930');
        set(2, i, '#54D930');
        set(13, i, '#54D930');
      }
      set(5, 6, '#05AFF2'); set(6, 6, '#05AFF2');
      set(9, 6, '#05AFF2'); set(10, 6, '#05AFF2');
      set(5, 10, '#F2A03D'); set(6, 11, '#F2A03D'); set(7, 11, '#F2A03D');
      set(8, 11, '#F2A03D'); set(9, 11, '#F2A03D'); set(10, 10, '#F2A03D');
    }
    st.importedName = `pixel_${name}.png`;
    drawCanvas();
    schedulePreview();
  }

  function drawCanvas() {
    if (!st.canvas) return;
    const ctx = st.canvas.getContext('2d');
    const w = st.canvas.width;
    const h = st.canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#090d0a';
    ctx.fillRect(0, 0, w, h);

    if (st.sourceMode === 'image' && st.importedBitmap) {
      ctx.save();
      ctx.filter = `contrast(${st.contrast}%)`;
      ctx.drawImage(st.importedBitmap, 0, 0, w, h);
      ctx.restore();
      return;
    }

    const cell = w / st.gridSize;
    for (let y = 0; y < st.gridSize; y++) {
      for (let x = 0; x < st.gridSize; x++) {
        const col = st.pixels[y * st.gridSize + x];
        if (col) {
          ctx.fillStyle = col;
          ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
    }

    // Subtle grid lines for editing clarity
    ctx.strokeStyle = 'rgba(84, 217, 48, 0.14)';
    ctx.lineWidth = 1;
    for (let i = 1; i < st.gridSize; i++) {
      const p = Math.round(i * cell) + 0.5;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, h);
      ctx.moveTo(0, p);
      ctx.lineTo(w, p);
      ctx.stroke();
    }
  }

  function exportCleanPngBase64() {
    const out = document.createElement('canvas');
    out.width = 128;
    out.height = 128;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#070a07';
    ctx.fillRect(0, 0, 128, 128);

    if (st.sourceMode === 'image' && st.importedBitmap) {
      ctx.filter = `contrast(${st.contrast}%)`;
      ctx.drawImage(st.importedBitmap, 0, 0, 128, 128);
    } else {
      ctx.filter = `contrast(${st.contrast}%)`;
      const cell = 128 / st.gridSize;
      for (let y = 0; y < st.gridSize; y++) {
        for (let x = 0; x < st.gridSize; x++) {
          const col = st.pixels[y * st.gridSize + x];
          if (col) {
            ctx.fillStyle = col;
            ctx.fillRect(x * cell, y * cell, Math.ceil(cell), Math.ceil(cell));
          }
        }
      }
    }
    return out.toDataURL('image/png').split(',')[1];
  }

  function schedulePreview() {
    clearTimeout(st.previewTimer);
    st.previewTimer = setTimeout(() => void refreshAsciiPreview(), 120);
  }

  async function refreshAsciiPreview() {
    const artEl = st.rootEl?.querySelector('#px-ascii-preview');
    if (!artEl) return;
    const pngB64 = exportCleanPngBase64();
    st.lastPngB64 = pngB64;

    try {
      const res = await fetch('/api/sticker/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dataB64: pngB64,
          width: st.asciiWidth,
          mode: st.asciiMode,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) return;

      artEl.innerHTML = '';
      for (const row of data.sticker.rows || []) {
        const line = document.createElement('span');
        line.className = 'sticker-art__row';
        for (const seg of row) {
          const sp = document.createElement('span');
          if (seg.fg) sp.style.color = seg.fg;
          sp.textContent = seg.text;
          line.appendChild(sp);
        }
        artEl.appendChild(line);
      }
    } catch {}
  }

  async function sendToComms() {
    const pngB64 = st.lastPngB64 || exportCleanPngBase64();
    try {
      const res = await fetch('/api/sticker/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: st.importedName || 'pixel-art.png',
          dataB64: pngB64,
          width: st.asciiWidth,
          mode: st.asciiMode,
        }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        toast('Figurinha criada no PixelLab enviada no Comms (E2EE)!');
        return;
      }

      // Fallback to Wi-Fi Bridge broadcast when TCP room is not connected
      const wifiRes = await fetch('/api/wifi/sticker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: OS.clientId || 'pixellab',
          senderNick: OS.getLocalNick?.() || 'PixelLab',
          deviceType: window.innerWidth <= 768 ? 'mobile' : 'pc',
          fileName: st.importedName || 'pixel-art.png',
          dataB64: pngB64,
          width: st.asciiWidth,
          mode: st.asciiMode,
        }),
      });
      const wifiData = await wifiRes.json();
      if (!wifiRes.ok || !wifiData.ok) throw new Error(wifiData.error || data.error || 'Falha ao enviar figurinha');
      toast('Figurinha criada no PixelLab enviada via Wi-Fi no Comms!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function mountPixelStudio(container) {
    if (st.pixels.length === 0) seedPreset('smiley');

    container.innerHTML = `
      <div class="px-app">
        <div class="px-topbar">
          <div class="ecosim-modes">
            <button type="button" class="ecosim-tab is-active" data-px-mode="pixel">Grade Pixel</button>
            <button type="button" class="ecosim-tab" data-px-mode="image">Importar Imagem</button>
          </div>
          <div class="ecosim-controls">
            <button type="button" class="os-mini-btn" data-px-size="16">16×16</button>
            <button type="button" class="os-mini-btn" data-px-size="32">32×32</button>
            <button type="button" class="os-mini-btn" id="px-btn-mirror">Espelho X: OFF</button>
            <button type="button" class="os-mini-btn" id="px-btn-eraser">Borracha</button>
            <button type="button" class="os-mini-btn" id="px-btn-clear">Limpar</button>
          </div>
        </div>

        <div class="px-workspace">
          <div class="px-pane">
            <div class="px-canvas-wrap">
              <canvas class="px-canvas" id="px-canvas" width="240" height="240"></canvas>
            </div>
            <div class="px-colors" id="px-swatches"></div>
            <div class="ecosim-controls">
              <button type="button" class="btn btn--sm" id="px-btn-import">Importar PNG/JPG/WEBP</button>
              <button type="button" class="btn btn--sm" data-px-preset="smiley">☺ Retro</button>
              <button type="button" class="btn btn--sm" data-px-preset="heart">♥ Coração</button>
              <button type="button" class="btn btn--sm" data-px-preset="bolt">⚡ Raio</button>
            </div>
            <input type="file" id="px-file-input" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" />
          </div>

          <div class="px-pane">
            <div class="form-grid-2">
              <label class="field">
                <span>Contraste: <strong id="px-contrast-val">100%</strong></span>
                <input type="range" id="px-contrast" min="50" max="200" value="100" step="5" />
              </label>
              <label class="field">
                <span>Largura ASCII: <strong id="px-width-val">34</strong></span>
                <input type="range" id="px-width" min="20" max="48" value="34" step="2" />
              </label>
            </div>
            <label class="field">
              <span>Estilo ASCII</span>
              <select id="px-ascii-mode">
                <option value="blocks" selected>Blocos (░▒▓█)</option>
                <option value="compact">Compacto (.:+*#@)</option>
                <option value="standard">BBS Padrão</option>
              </select>
            </label>
            <div class="sticker-studio__preview-wrap" style="flex:1;align-items:center">
              <div class="sticker-bubble">
                <pre class="sticker-art" id="px-ascii-preview"></pre>
              </div>
            </div>
          </div>
        </div>

        <div class="ecosim-footer">
          <span class="mono">Crie pixel art ou importe imagem com contraste ajustado</span>
          <button type="button" class="btn btn--sm btn--primary" id="px-btn-send">▤ Disparar Figurinha no Comms →</button>
        </div>
      </div>
    `;

    st.rootEl = container;
    st.canvas = container.querySelector('#px-canvas');

    // Color swatches + free picker
    const swWrap = container.querySelector('#px-swatches');
    for (const hex of SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `px-swatch${hex === st.color ? ' is-active' : ''}`;
      b.style.background = hex;
      b.addEventListener('click', () => {
        st.color = hex;
        st.eraser = false;
        container.querySelector('#px-btn-eraser')?.classList.remove('os-mini-btn--accent');
        swWrap.querySelectorAll('.px-swatch').forEach((s) => s.classList.toggle('is-active', s === b));
      });
      swWrap.appendChild(b);
    }
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = st.color;
    picker.style.width = '30px';
    picker.style.height = '24px';
    picker.addEventListener('input', (ev) => {
      st.color = ev.target.value;
      st.eraser = false;
    });
    swWrap.appendChild(picker);

    // Canvas drawing with precision PointerEvents (touch + mouse)
    let activePointerId = null;
    const paintAt = (ev) => {
      if (st.sourceMode !== 'pixel') return;
      const rect = st.canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = Math.floor(((ev.clientX - rect.left) / rect.width) * st.gridSize);
      const y = Math.floor(((ev.clientY - rect.top) / rect.height) * st.gridSize);
      if (x < 0 || x >= st.gridSize || y < 0 || y >= st.gridSize) return;
      const val = st.eraser ? null : st.color;
      st.pixels[y * st.gridSize + x] = val;
      if (st.mirrorX) {
        st.pixels[y * st.gridSize + (st.gridSize - 1 - x)] = val;
      }
      drawCanvas();
      schedulePreview();
    };

    st.canvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      activePointerId = ev.pointerId;
      st.canvas.setPointerCapture?.(ev.pointerId);
      paintAt(ev);
    });
    st.canvas.addEventListener('pointermove', (ev) => {
      if (activePointerId !== ev.pointerId) return;
      ev.preventDefault();
      paintAt(ev);
    });
    const endDraw = (ev) => {
      if (activePointerId !== null && (ev.pointerId === undefined || activePointerId === ev.pointerId)) {
        activePointerId = null;
      }
    };
    st.canvas.addEventListener('pointerup', endDraw);
    st.canvas.addEventListener('pointercancel', endDraw);
    window.addEventListener('pointerup', endDraw);

    // Mode tabs
    container.querySelectorAll('[data-px-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.sourceMode = btn.dataset.pxMode;
        container.querySelectorAll('[data-px-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
        drawCanvas();
        schedulePreview();
      });
    });

    container.querySelectorAll('[data-px-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const size = Number.parseInt(btn.dataset.pxSize, 10) || 16;
        st.sourceMode = 'pixel';
        initGrid(size);
        drawCanvas();
        schedulePreview();
      });
    });

    container.querySelector('#px-btn-mirror')?.addEventListener('click', (ev) => {
      st.mirrorX = !st.mirrorX;
      ev.target.textContent = `Espelho X: ${st.mirrorX ? 'ON' : 'OFF'}`;
      ev.target.classList.toggle('os-mini-btn--accent', st.mirrorX);
    });

    container.querySelector('#px-btn-eraser')?.addEventListener('click', (ev) => {
      st.eraser = !st.eraser;
      ev.target.classList.toggle('os-mini-btn--accent', st.eraser);
    });

    container.querySelector('#px-btn-clear')?.addEventListener('click', () => {
      st.pixels.fill(null);
      drawCanvas();
      schedulePreview();
    });

    container.querySelectorAll('[data-px-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.sourceMode = 'pixel';
        seedPreset(btn.dataset.pxPreset);
      });
    });

    const fileInput = container.querySelector('#px-file-input');
    container.querySelector('#px-btn-import')?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      try {
        st.importedBitmap?.close?.();
        st.importedBitmap = await createImageBitmap(file);
        st.importedName = file.name;
        st.sourceMode = 'image';
        container.querySelectorAll('[data-px-mode]').forEach((b) => {
          b.classList.toggle('is-active', b.dataset.pxMode === 'image');
        });
        drawCanvas();
        schedulePreview();
      } catch {
        toast('Falha ao importar imagem.', true);
      }
    });

    container.querySelector('#px-contrast')?.addEventListener('input', (ev) => {
      st.contrast = Number.parseInt(ev.target.value, 10) || 100;
      container.querySelector('#px-contrast-val').textContent = `${st.contrast}%`;
      drawCanvas();
      schedulePreview();
    });

    container.querySelector('#px-width')?.addEventListener('input', (ev) => {
      st.asciiWidth = Number.parseInt(ev.target.value, 10) || 34;
      container.querySelector('#px-width-val').textContent = String(st.asciiWidth);
      schedulePreview();
    });

    container.querySelector('#px-ascii-mode')?.addEventListener('change', (ev) => {
      st.asciiMode = ev.target.value;
      schedulePreview();
    });

    container.querySelector('#px-btn-send')?.addEventListener('click', () => void sendToComms());

    drawCanvas();
    schedulePreview();
  }

  function openPixelStudio() {
    OS.wm?.openCustomWindow({
      id: 'pixel-studio',
      title: 'Pixel & ASCII // Estúdio',
      shortTitle: 'PixelLab',
      icon: '▦',
      tag: '16x16 / 32x32',
      accent: '#54D930',
      width: 860,
      height: 600,
      persistent: true,
      mount: mountPixelStudio,
    });
  }

  function init() {
    OS.registerNativeApp?.('pixel-studio', openPixelStudio);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
