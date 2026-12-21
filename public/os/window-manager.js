/**
 * Cyberdeck OS Floating Window Manager
 * Supports drag, multi-edge/corner resize, z-index focus, minimize, maximize/restore,
 * close, cascade arrange, and iframe app windows with reload & open-in-new-tab bar.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const TASKBAR_HEIGHT = 44;
  const MIN_W = 420;
  const MIN_H = 300;

  let zCounter = 120;
  let cascadeOffset = 0;

  /** @type {Map<string, any>} */
  const windows = new Map();

  function getLayer() {
    return document.getElementById('os-windows-layer');
  }

  function viewportBounds() {
    return {
      w: window.innerWidth,
      h: Math.max(320, window.innerHeight - TASKBAR_HEIGHT),
    };
  }

  function clampRect(x, y, w, h) {
    const vp = viewportBounds();
    const cw = Math.max(MIN_W, Math.min(w, vp.w - 12));
    const ch = Math.max(MIN_H, Math.min(h, vp.h - 12));
    const cx = Math.max(4, Math.min(x, vp.w - Math.min(cw, 160)));
    const cy = Math.max(4, Math.min(y, vp.h - 44));
    return { x: Math.round(cx), y: Math.round(cy), w: Math.round(cw), h: Math.round(ch) };
  }

  function applyRect(win, rect) {
    win.rect = rect;
    win.el.style.left = `${rect.x}px`;
    win.el.style.top = `${rect.y}px`;
    win.el.style.width = `${rect.w}px`;
    win.el.style.height = `${rect.h}px`;
  }

  function emitChange() {
    OS.bus?.emit('wm:changed', wm.listWindows());
  }

  function setIframeDragShield(active) {
    document.body.classList.toggle('os-is-interacting', active);
  }

  function attachDragAndResize(win) {
    const titlebar = win.el.querySelector('.os-win__titlebar');
    if (titlebar) {
      titlebar.addEventListener('pointerdown', (ev) => {
        if (ev.target.closest('button')) return;
        wm.focus(win.id);
        if (win.maximized) return;

        ev.preventDefault();
        const startX = ev.clientX;
        const startY = ev.clientY;
        const orig = { ...win.rect };
        setIframeDragShield(true);

        const onMove = (moveEv) => {
          const vp = viewportBounds();
          const nx = Math.max(-orig.w + 140, Math.min(orig.x + (moveEv.clientX - startX), vp.w - 140));
          const ny = Math.max(0, Math.min(orig.y + (moveEv.clientY - startY), vp.h - 38));
          win.rect.x = Math.round(nx);
          win.rect.y = Math.round(ny);
          win.el.style.left = `${win.rect.x}px`;
          win.el.style.top = `${win.rect.y}px`;
        };

        const onUp = () => {
          setIframeDragShield(false);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      titlebar.addEventListener('dblclick', (ev) => {
        if (ev.target.closest('button')) return;
        wm.toggleMaximize(win.id);
      });
    }

    win.el.addEventListener('pointerdown', () => {
      wm.focus(win.id);
    });

    win.el.querySelectorAll('[data-resize]').forEach((handle) => {
      handle.addEventListener('pointerdown', (ev) => {
        if (win.maximized) return;
        ev.preventDefault();
        ev.stopPropagation();
        wm.focus(win.id);

        const dir = handle.dataset.resize;
        const startX = ev.clientX;
        const startY = ev.clientY;
        const orig = { ...win.rect };
        const vp = viewportBounds();
        setIframeDragShield(true);

        const onMove = (moveEv) => {
          const dx = moveEv.clientX - startX;
          const dy = moveEv.clientY - startY;
          let { x, y, w, h } = orig;

          if (dir.includes('e')) {
            w = Math.max(MIN_W, Math.min(orig.w + dx, vp.w - orig.x));
          }
          if (dir.includes('s')) {
            h = Math.max(MIN_H, Math.min(orig.h + dy, vp.h - orig.y));
          }
          if (dir.includes('w')) {
            const maxLeftShift = orig.w - MIN_W;
            const shift = Math.max(-orig.x, Math.min(dx, maxLeftShift));
            x = orig.x + shift;
            w = orig.w - shift;
          }
          applyRect(win, {
            x: Math.round(x),
            y: Math.round(y),
            w: Math.round(w),
            h: Math.round(h),
          });
        };

        const onUp = () => {
          setIframeDragShield(false);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    });

    // Window titlebar action buttons
    win.el.querySelector('[data-win-action="min"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      wm.minimize(win.id);
    });
    win.el.querySelector('[data-win-action="max"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      wm.toggleMaximize(win.id);
    });
    win.el.querySelector('[data-win-action="close"]')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      wm.close(win.id);
    });
  }

  function createResizeHandlesHtml() {
    return (
      '<div class="os-win__resize os-win__resize--e" data-resize="e"></div>' +
      '<div class="os-win__resize os-win__resize--w" data-resize="w"></div>' +
      '<div class="os-win__resize os-win__resize--s" data-resize="s"></div>' +
      '<div class="os-win__resize os-win__resize--se" data-resize="se" title="Redimensionar"></div>' +
      '<div class="os-win__resize os-win__resize--sw" data-resize="sw"></div>'
    );
  }

  const wm = {
    registerNativeWindow(opts) {
      const el = document.getElementById(opts.elementId);
      if (!el) return null;

      const vp = viewportBounds();
      const desiredW = Math.min(opts.width ?? 1080, vp.w - 130);
      const desiredH = Math.min(opts.height ?? 650, vp.h - 28);
      const startX = Math.max(108, Math.round((vp.w - desiredW) / 2) + 32);
      const startY = Math.max(12, Math.round((vp.h - desiredH) / 2));

      const win = {
        id: opts.id,
        title: opts.title,
        icon: opts.icon || '◈',
        accent: opts.accent || '#54D930',
        el,
        persistent: true,
        open: true,
        minimized: false,
        maximized: false,
        restoreRect: null,
        rect: clampRect(startX, startY, desiredW, desiredH),
        zIndex: ++zCounter,
      };

      el.style.setProperty('--win-accent', win.accent);
      el.style.zIndex = String(win.zIndex);
      applyRect(win, win.rect);
      attachDragAndResize(win);

      windows.set(win.id, win);
      wm.focus(win.id);
      return win;
    },

    openIframeApp(app, callbacks) {
      if (windows.has(app.id)) {
        const existing = windows.get(app.id);
        existing.open = true;
        existing.minimized = false;
        existing.el.classList.remove('is-closed', 'is-minimized');
        wm.focus(app.id);
        return existing;
      }

      const layer = getLayer();
      if (!layer) return null;

      const vp = viewportBounds();
      const offset = (cascadeOffset++ % 5) * 26;
      const w = Math.min(app.defaultWidth || 980, vp.w - 130);
      const h = Math.min(app.defaultHeight || 620, vp.h - 36);
      const x = Math.min(126 + offset, Math.max(12, vp.w - w - 12));
      const y = Math.min(20 + offset, Math.max(8, vp.h - h - 8));

      const el = document.createElement('section');
      el.className = 'os-win os-win--iframe';
      el.id = `win-${app.id}`;
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', app.name);
      el.style.setProperty('--win-accent', app.accent || '#05AFF2');

      const safeUrl = app.url || 'about:blank';
      el.innerHTML = `
        <div class="os-win__titlebar">
          <div class="os-win__title-group">
            <span class="os-win__icon">${escapeHtml(app.icon || '◈')}</span>
            <span class="os-win__title">${escapeHtml(app.name)}</span>
            <span class="os-win__tag mono">${escapeHtml(app.category || 'APP')}</span>
          </div>
          <div class="os-win__controls">
            <button type="button" class="os-win__ctrl" data-win-action="min" title="Minimizar">_</button>
            <button type="button" class="os-win__ctrl" data-win-action="max" title="Maximizar / Restaurar">□</button>
            <button type="button" class="os-win__ctrl os-win__ctrl--close" data-win-action="close" title="Fechar">×</button>
          </div>
        </div>
        <div class="os-iframe-bar">
          <div class="os-iframe-bar__actions">
            <button type="button" class="os-mini-btn" data-iframe-reload title="Recarregar aplicativo">↻ Recarregar</button>
            <a class="os-mini-btn os-mini-btn--accent" href="${escapeAttr(safeUrl)}" target="_blank" rel="noopener noreferrer" title="Abrir em nova aba do navegador">↗ Nova Aba</a>
            ${!app.builtin ? '<button type="button" class="os-mini-btn os-mini-btn--danger" data-iframe-uninstall title="Remover app personalizado do desktop">× Desinstalar</button>' : ''}
          </div>
          <span class="os-iframe-bar__url mono" title="${escapeAttr(safeUrl)}">${escapeHtml(safeUrl)}</span>
        </div>
        <div class="os-win__body os-win__body--iframe">
          <iframe class="os-iframe" src="${escapeAttr(safeUrl)}" title="${escapeAttr(app.name)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allow="clipboard-read; clipboard-write; fullscreen"></iframe>
          <div class="os-iframe-shield" aria-hidden="true"></div>
        </div>
        ${createResizeHandlesHtml()}
      `;

      layer.appendChild(el);

      const iframe = el.querySelector('iframe');
      el.querySelector('[data-iframe-reload]')?.addEventListener('click', () => {
        if (iframe) {
          iframe.src = safeUrl;
        }
      });

      el.querySelector('[data-iframe-uninstall]')?.addEventListener('click', () => {
        callbacks?.onUninstall?.(app);
      });

      const win = {
        id: app.id,
        title: app.shortName || app.name,
        fullTitle: app.name,
        icon: app.icon || '◈',
        accent: app.accent || '#05AFF2',
        el,
        persistent: false,
        open: true,
        minimized: false,
        maximized: false,
        restoreRect: null,
        rect: clampRect(x, y, w, h),
        zIndex: ++zCounter,
      };

      applyRect(win, win.rect);
      attachDragAndResize(win);
      windows.set(win.id, win);
      wm.focus(win.id);
      return win;
    },

    openCustomWindow(opts) {
      if (windows.has(opts.id)) {
        const existing = windows.get(opts.id);
        existing.open = true;
        existing.minimized = false;
        existing.el.classList.remove('is-closed', 'is-minimized');
        wm.focus(opts.id);
        return existing;
      }

      const layer = getLayer();
      if (!layer) return null;

      const vp = viewportBounds();
      const offset = (cascadeOffset++ % 5) * 26;
      const w = Math.min(opts.width || 640, vp.w - 130);
      const h = Math.min(opts.height || 500, vp.h - 36);
      const x = Math.min(130 + offset, Math.max(12, vp.w - w - 12));
      const y = Math.min(18 + offset, Math.max(8, vp.h - h - 8));

      const el = document.createElement('section');
      el.className = `os-win os-win--native ${opts.className || ''}`.trim();
      el.id = `win-${opts.id}`;
      el.setAttribute('role', 'region');
      el.setAttribute('aria-label', opts.title);
      el.style.setProperty('--win-accent', opts.accent || '#05AFF2');

      el.innerHTML = `
        <div class="os-win__titlebar">
          <div class="os-win__title-group">
            <span class="os-win__icon">${escapeHtml(opts.icon || '◈')}</span>
            <span class="os-win__title">${escapeHtml(opts.title)}</span>
            <span class="os-win__tag mono">${escapeHtml(opts.tag || 'NATIVO')}</span>
          </div>
          <div class="os-win__controls">
            <button type="button" class="os-win__ctrl" data-win-action="min" title="Minimizar">_</button>
            <button type="button" class="os-win__ctrl" data-win-action="max" title="Maximizar / Restaurar">□</button>
            <button type="button" class="os-win__ctrl os-win__ctrl--close" data-win-action="close" title="Fechar">×</button>
          </div>
        </div>
        <div class="os-win__body"></div>
        ${createResizeHandlesHtml()}
      `;

      layer.appendChild(el);
      const bodyEl = el.querySelector('.os-win__body');
      if (typeof opts.mount === 'function' && bodyEl) {
        opts.mount(bodyEl);
      }

      const win = {
        id: opts.id,
        title: opts.shortTitle || opts.title,
        icon: opts.icon || '◈',
        accent: opts.accent || '#05AFF2',
        el,
        bodyEl,
        persistent: Boolean(opts.persistent),
        onClose: opts.onClose,
        open: true,
        minimized: false,
        maximized: false,
        restoreRect: null,
        rect: clampRect(x, y, w, h),
        zIndex: ++zCounter,
      };

      applyRect(win, win.rect);
      attachDragAndResize(win);
      windows.set(win.id, win);
      wm.focus(win.id);
      return win;
    },

    openOrFocus(id) {
      const win = windows.get(id);
      if (!win) return false;
      win.open = true;
      win.minimized = false;
      win.el.classList.remove('is-closed', 'is-minimized');
      wm.focus(id);
      return true;
    },

    focus(id) {
      const win = windows.get(id);
      if (!win || !win.open) return;
      win.minimized = false;
      win.el.classList.remove('is-minimized');
      win.zIndex = ++zCounter;
      win.el.style.zIndex = String(win.zIndex);

      for (const other of windows.values()) {
        other.el.classList.toggle('is-focused', other.id === id);
      }
      emitChange();
    },

    minimize(id) {
      const win = windows.get(id);
      if (!win) return;
      win.minimized = true;
      win.el.classList.add('is-minimized');
      win.el.classList.remove('is-focused');
      emitChange();
    },

    toggleFromTaskbar(id) {
      const win = windows.get(id);
      if (!win) return;
      if (!win.open || win.minimized) {
        wm.openOrFocus(id);
        return;
      }
      if (win.el.classList.contains('is-focused')) {
        wm.minimize(id);
      } else {
        wm.focus(id);
      }
    },

    toggleMaximize(id) {
      const win = windows.get(id);
      if (!win) return;
      if (win.maximized) {
        win.maximized = false;
        win.el.classList.remove('is-maximized');
        if (win.restoreRect) applyRect(win, win.restoreRect);
      } else {
        win.restoreRect = { ...win.rect };
        win.maximized = true;
        win.el.classList.add('is-maximized');
      }
      wm.focus(id);
    },

    close(id) {
      const win = windows.get(id);
      if (!win) return;
      if (win.persistent) {
        // Persistent native apps stay alive in background so live sessions/wallpapers are preserved
        win.open = false;
        win.minimized = false;
        win.el.classList.add('is-closed');
        win.el.classList.remove('is-focused');
      } else {
        win.onClose?.();
        win.el.remove();
        windows.delete(id);
      }
      emitChange();
    },

    minimizeAll() {
      for (const win of windows.values()) {
        if (win.open) {
          win.minimized = true;
          win.el.classList.add('is-minimized');
          win.el.classList.remove('is-focused');
        }
      }
      emitChange();
    },

    cascadeAll() {
      const vp = viewportBounds();
      let i = 0;
      for (const win of windows.values()) {
        if (!win.open) continue;
        win.minimized = false;
        win.maximized = false;
        win.el.classList.remove('is-minimized', 'is-maximized');
        const offset = i * 28;
        const w = Math.min(win.rect.w, vp.w - 140);
        const h = Math.min(win.rect.h, vp.h - 40);
        applyRect(win, clampRect(114 + offset, 16 + offset, w, h));
        win.zIndex = ++zCounter;
        win.el.style.zIndex = String(win.zIndex);
        i += 1;
      }
      emitChange();
    },

    listWindows() {
      return Array.from(windows.values())
        .filter((w) => w.open)
        .map((w) => ({
          id: w.id,
          title: w.title,
          icon: w.icon,
          accent: w.accent,
          minimized: w.minimized,
          maximized: w.maximized,
          focused: w.el.classList.contains('is-focused'),
        }));
    },
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, '&#39;');
  }

  window.addEventListener('resize', () => {
    for (const win of windows.values()) {
      if (win.open && !win.maximized) {
        applyRect(win, clampRect(win.rect.x, win.rect.y, win.rect.w, win.rect.h));
      }
    }
  });

  OS.wm = wm;
})();
