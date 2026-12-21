/**
 * Cyberdeck OS Desktop, Taskbar, Portfolio App Launcher, "+ Instalar App",
 * CRT/Scanlines Toggle, and Quick Command Palette (Ctrl+K).
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const CRT_STORAGE_KEY = 'cyberdeck_crt_mode';
  const LOCAL_CUSTOM_APPS_KEY = 'cyberdeck_custom_apps_v1';

  const state = {
    apps: [],
    paletteResults: [],
    paletteIndex: 0,
    commsSnapshot: null,
  };

  const $ = (id) => document.getElementById(id);

  function showOsToast(msg, isError) {
    const stack = $('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isError ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3200);
  }

  // ================= CRT / SCANLINES TOGGLE =================
  function applyCrtSetting(enabled) {
    document.documentElement.setAttribute('data-crt', enabled ? 'on' : 'off');
    try {
      localStorage.setItem(CRT_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {}
    const btn = $('tb-btn-crt');
    if (btn) {
      btn.textContent = enabled ? '[CRT ON]' : '[CRT OFF]';
      btn.classList.toggle('is-active', enabled);
    }
  }

  function initCrtSetting() {
    let enabled = true;
    try {
      const stored = localStorage.getItem(CRT_STORAGE_KEY);
      if (stored === 'off') enabled = false;
    } catch {}
    applyCrtSetting(enabled);
  }

  // ================= CLOCK =================
  function startClock() {
    const elTime = $('tb-clock-time');
    const elDate = $('tb-clock-date');
    const tick = () => {
      const now = new Date();
      if (elTime) {
        elTime.textContent = now.toLocaleTimeString('pt-BR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
      }
      if (elDate) {
        elDate.textContent = now.toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
        });
      }
    };
    tick();
    setInterval(tick, 1000);
  }

  // ================= APP REGISTRY & DESKTOP ICONS =================
  function loadLocalFallbackApps() {
    try {
      const raw = localStorage.getItem(LOCAL_CUSTOM_APPS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveLocalFallbackApps(customApps) {
    try {
      localStorage.setItem(LOCAL_CUSTOM_APPS_KEY, JSON.stringify(customApps));
    } catch {}
  }

  async function loadApps() {
    try {
      const res = await fetch('/api/apps');
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.apps)) {
        state.apps = data.apps;
        renderDesktopIcons();
        return;
      }
    } catch {}

    // Fallback to static apps.json + localStorage if API is unavailable
    try {
      const res = await fetch('/apps.json');
      const builtins = await res.json();
      const custom = loadLocalFallbackApps();
      state.apps = [...(Array.isArray(builtins) ? builtins : []), ...custom];
    } catch {
      state.apps = [
        {
          id: 'comms',
          name: 'Comms // NetTerm BBS',
          shortName: 'Comms',
          icon: '⇄',
          kind: 'native',
          category: 'Sistema',
          accent: '#54D930',
          builtin: true,
        },
      ];
    }
    renderDesktopIcons();
  }

  const nativeAppLaunchers = new Map();

  OS.registerNativeApp = function registerNativeApp(appId, openerFn) {
    nativeAppLaunchers.set(appId, openerFn);
  };

  function launchApp(app) {
    if (!app) return;
    if (app.id === 'comms') {
      OS.wm?.openOrFocus('comms');
      return;
    }
    if (app.kind === 'native') {
      const opener = nativeAppLaunchers.get(app.id);
      if (opener) {
        opener(app);
        return;
      }
      OS.wm?.openOrFocus(app.id);
      return;
    }
    OS.wm?.openIframeApp(app, {
      onUninstall: (targetApp) => void uninstallApp(targetApp),
    });
  }

  async function uninstallApp(app) {
    if (!app || app.builtin) return;
    OS.wm?.close(app.id);
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(app.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.apps)) {
        state.apps = data.apps;
        renderDesktopIcons();
        showOsToast(`App "${app.name}" removido do desktop.`);
        return;
      }
    } catch {}

    state.apps = state.apps.filter((a) => a.id !== app.id);
    saveLocalFallbackApps(state.apps.filter((a) => !a.builtin));
    renderDesktopIcons();
    showOsToast(`App "${app.name}" removido localmente.`);
  }

  function renderDesktopIcons() {
    const grid = $('os-desktop-icons');
    if (!grid) return;
    grid.innerHTML = '';

    for (const app of state.apps) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'desktop-icon';
      btn.dataset.appId = app.id;
      btn.title = `${app.name}${app.description ? ' — ' + app.description : ''}`;
      btn.style.setProperty('--icon-accent', app.accent || '#05AFF2');

      const glyph = document.createElement('span');
      glyph.className = 'desktop-icon__glyph';
      glyph.textContent = app.icon || '◈';

      const label = document.createElement('span');
      label.className = 'desktop-icon__label';
      label.textContent = app.shortName || app.name;

      const tag = document.createElement('span');
      tag.className = 'desktop-icon__cat mono';
      tag.textContent = app.category || 'APP';

      btn.append(glyph, label, tag);
      btn.addEventListener('click', () => launchApp(app));
      grid.appendChild(btn);
    }

    // "+ Instalar App" icon right on the desktop
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'desktop-icon desktop-icon--install';
    addBtn.id = 'desktop-btn-install-app';
    addBtn.title = 'Instalar nova URL / Web App no desktop do Cyberdeck';
    addBtn.innerHTML =
      '<span class="desktop-icon__glyph">+</span>' +
      '<span class="desktop-icon__label">Instalar App</span>' +
      '<span class="desktop-icon__cat mono">NOVA URL</span>';
    addBtn.addEventListener('click', () => openInstallModal());
    grid.appendChild(addBtn);
  }

  // ================= TASKBAR WINDOWS & COMMS STATUS =================
  function renderTaskbarWindows(winList) {
    const container = $('tb-windows');
    if (!container) return;
    container.innerHTML = '';

    for (const w of winList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tb-win-btn${w.focused ? ' is-focused' : ''}${w.minimized ? ' is-minimized' : ''}`;
      btn.style.setProperty('--win-accent', w.accent || '#05AFF2');
      btn.title = w.minimized ? `Restaurar ${w.title}` : `Focar / Minimizar ${w.title}`;

      const icon = document.createElement('span');
      icon.className = 'tb-win-btn__icon';
      icon.textContent = w.icon;

      const text = document.createElement('span');
      text.className = 'tb-win-btn__title';
      text.textContent = w.title;

      btn.append(icon, text);
      btn.addEventListener('click', () => OS.wm?.toggleFromTaskbar(w.id));
      container.appendChild(btn);
    }
  }

  function syncTaskbarCommsStatus(snapshot) {
    state.commsSnapshot = snapshot;
    const dot = $('tb-conn-dot');
    const label = $('tb-conn-label');
    const cryptoEl = $('tb-crypto-label');
    if (!snapshot) return;

    const { connection, sessions } = snapshot;
    if (dot) {
      dot.className = 'status-dot';
      if (connection.status === 'connected') dot.classList.add('is-online');
      else if (connection.status === 'connecting') dot.classList.add('is-connecting');
      else if (connection.status === 'error') dot.classList.add('is-error');
    }
    if (label) {
      label.textContent = connection.connected
        ? `${(connection.mode || '').toUpperCase()} ${connection.displayEndpoint}`
        : 'OFFLINE';
    }
    if (cryptoEl) {
      cryptoEl.textContent =
        sessions && sessions.length > 0 ? `E2EE:${sessions.length}` : 'PQC OK';
    }
  }

  // ================= "+ INSTALAR APP" MODAL =================
  function openInstallModal() {
    const modal = $('modal-install-app');
    if (!modal) return;
    const errBox = $('install-app-error');
    if (errBox) errBox.classList.add('is-hidden');
    modal.classList.add('is-open');
    $('input-app-name')?.focus();
  }

  function closeInstallModal() {
    $('modal-install-app')?.classList.remove('is-open');
  }

  async function handleInstallSubmit(ev) {
    ev.preventDefault();
    const errBox = $('install-app-error');
    if (errBox) errBox.classList.add('is-hidden');

    const payload = {
      name: $('input-app-name').value.trim(),
      url: $('input-app-url').value.trim(),
      icon: $('input-app-icon').value.trim() || '⌘',
      category: $('input-app-category').value.trim() || 'Web',
      accent: $('input-app-accent').value || '#05AFF2',
      description: $('input-app-desc').value.trim(),
    };

    try {
      const res = await fetch('/api/apps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Erro HTTP ${res.status}`);
      }
      state.apps = data.apps;
      renderDesktopIcons();
      $('form-install-app').reset();
      closeInstallModal();
      showOsToast(`App "${data.app.name}" instalado no desktop.`);
      if ($('input-app-open-now')?.checked !== false) {
        launchApp(data.app);
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message;
        errBox.classList.remove('is-hidden');
      }
      showOsToast(err.message, true);
    }
  }

  // ================= COMMAND PALETTE (CTRL+K) =================
  function buildPaletteCommands() {
    const commands = [];

    // Installed apps
    for (const app of state.apps) {
      commands.push({
        id: `open-${app.id}`,
        icon: app.icon || '◈',
        title: `Abrir ${app.name}`,
        subtitle: `${app.category || 'App'}${app.url ? ' · ' + app.url : ' · Nativo'}`,
        keywords: `${app.name} ${app.shortName} ${app.category} ${app.description || ''}`.toLowerCase(),
        run: () => launchApp(app),
      });
    }

    // Comms direct actions
    commands.push(
      {
        id: 'comms-connect',
        icon: '⇄',
        title: 'Comms: Configurar Conexão TCP / P2P Hamachi',
        subtitle: 'Abrir modal de rede e perfis salvos',
        keywords: 'conectar servidor cliente hamachi p2p rede porta 4040',
        run: () => {
          OS.wm?.openOrFocus('comms');
          $('side-btn-connection')?.click();
        },
      },
      {
        id: 'comms-profile',
        icon: '◈',
        title: 'Comms: Editar Perfil & Identidade PQC',
        subtitle: 'Alterar nick, status, badge, cor e avatar',
        keywords: 'perfil nick usuario avatar badge cor fingerprint',
        run: () => {
          OS.wm?.openOrFocus('comms');
          $('side-btn-profile')?.click();
        },
      },
      {
        id: 'comms-crypto',
        icon: '⛨',
        title: 'Comms: Inspecionar CifraChain PQC & Safety Numbers',
        subtitle: 'ML-KEM-768 + ECDH P-256 + ML-DSA-65 + AES-256-GCM',
        keywords: 'crypto cifra cifrachain seguranca chaves fingerprint safety number',
        run: () => {
          OS.wm?.openOrFocus('comms');
          $('side-btn-crypto')?.click();
        },
      },
      {
        id: 'comms-sticker',
        icon: '▤',
        title: 'Comms: Enviar Figurinha em Arte ASCII Colorida',
        subtitle: 'Abrir estúdio de figurinhas (PNG/JPG/WEBP)',
        keywords: 'figurinha sticker ascii imagem colorida foto',
        run: () => {
          OS.wm?.openOrFocus('comms');
          $('side-btn-send-sticker')?.click();
        },
      },
      {
        id: 'comms-users',
        icon: '◎',
        title: 'Comms: Ver Usuários / Peers Online',
        subtitle: 'Listar participantes conectados e status E2EE',
        keywords: 'usuarios peers online sala lista',
        run: () => {
          OS.wm?.openOrFocus('comms');
          $('side-btn-users')?.click();
        },
      },
      // Cyberdeck OS actions
      {
        id: 'os-install-app',
        icon: '+',
        title: 'OS: + Instalar Novo App Web (URL)',
        subtitle: 'Adicionar projeto ou ferramenta ao desktop',
        keywords: 'instalar app url adicionar novo desktop',
        run: () => openInstallModal(),
      },
      {
        id: 'os-toggle-crt',
        icon: '▦',
        title: 'OS: Alternar Efeito CRT / Scanlines',
        subtitle: 'Ligar ou desligar scanlines e vinheta retrô',
        keywords: 'crt scanlines retro efeito visual tela',
        run: () => {
          const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
          applyCrtSetting(!isOn);
        },
      },
      {
        id: 'os-toggle-theme',
        icon: '◐',
        title: 'OS: Alternar Tema CRT Dark / Creme Light',
        subtitle: 'Identidade visual ヒロ // HIRO',
        keywords: 'tema dark light escuro claro creme cores',
        run: () => $('btn-theme-toggle')?.click(),
      },
      {
        id: 'os-cascade',
        icon: '❐',
        title: 'OS: Organizar Janelas em Cascata',
        subtitle: 'Reposicionar todas as janelas abertas',
        keywords: 'organizar cascata janelas alinhar',
        run: () => OS.wm?.cascadeAll(),
      },
      {
        id: 'os-minimize-all',
        icon: '_',
        title: 'OS: Minimizar Todas as Janelas (Mostrar Desktop)',
        subtitle: 'Limpar visão para ícones do desktop',
        keywords: 'minimizar desktop mostrar icones esconder janelas',
        run: () => OS.wm?.minimizeAll(),
      },
    );

    return commands;
  }

  function renderPaletteList(query) {
    const list = $('palette-list');
    if (!list) return;
    const q = (query || '').trim().toLowerCase();
    const all = buildPaletteCommands();
    state.paletteResults = q
      ? all.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.subtitle.toLowerCase().includes(q) ||
            c.keywords.includes(q),
        )
      : all;

    if (state.paletteIndex >= state.paletteResults.length) {
      state.paletteIndex = 0;
    }

    list.innerHTML = '';
    if (state.paletteResults.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty mono';
      empty.textContent = 'Nenhum comando ou aplicativo encontrado.';
      list.appendChild(empty);
      return;
    }

    state.paletteResults.forEach((cmd, idx) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `palette-item${idx === state.paletteIndex ? ' is-selected' : ''}`;
      item.innerHTML = `
        <span class="palette-item__icon">${cmd.icon}</span>
        <span class="palette-item__body">
          <strong>${cmd.title}</strong>
          <small class="mono">${cmd.subtitle}</small>
        </span>
      `;
      item.addEventListener('mouseenter', () => {
        state.paletteIndex = idx;
        list.querySelectorAll('.palette-item').forEach((el, i) => {
          el.classList.toggle('is-selected', i === idx);
        });
      });
      item.addEventListener('click', () => {
        closePalette();
        cmd.run();
      });
      list.appendChild(item);
    });
  }

  function openPalette() {
    const modal = $('modal-palette');
    if (!modal) return;
    modal.classList.add('is-open');
    const input = $('palette-input');
    if (input) {
      input.value = '';
      state.paletteIndex = 0;
      renderPaletteList('');
      input.focus();
    }
  }

  function closePalette() {
    $('modal-palette')?.classList.remove('is-open');
  }

  // ================= BOOTSTRAP =================
  function bootstrapOs() {
    initCrtSetting();
    startClock();

    // Register existing Comms interface as a native floating Cyberdeck OS window
    OS.wm?.registerNativeWindow({
      id: 'comms',
      elementId: 'win-comms',
      title: 'Comms',
      icon: '⇄',
      accent: '#54D930',
      width: 1080,
      height: 640,
    });

    OS.bus?.on('wm:changed', renderTaskbarWindows);
    OS.bus?.on('comms:state', syncTaskbarCommsStatus);
    renderTaskbarWindows(OS.wm?.listWindows() || []);

    // Taskbar button bindings
    $('tb-btn-launcher')?.addEventListener('click', openPalette);
    $('tb-btn-palette')?.addEventListener('click', openPalette);
    $('tb-btn-install')?.addEventListener('click', openInstallModal);
    $('tb-btn-crt')?.addEventListener('click', () => {
      const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
      applyCrtSetting(!isOn);
    });
    $('tb-btn-theme')?.addEventListener('click', () => {
      $('btn-theme-toggle')?.click();
      syncTaskbarThemeBtn();
    });
    $('tb-btn-comms-status')?.addEventListener('click', () => {
      OS.wm?.openOrFocus('comms');
      $('side-btn-connection')?.click();
    });

    // Keep taskbar theme button label in sync with Comms header toggle
    function syncTaskbarThemeBtn() {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const tbTheme = $('tb-btn-theme');
      if (tbTheme) tbTheme.textContent = cur === 'dark' ? '[DARK]' : '[CREME]';
    }
    $('btn-theme-toggle')?.addEventListener('click', () => setTimeout(syncTaskbarThemeBtn, 0));
    syncTaskbarThemeBtn();

    // Install App modal bindings
    $('form-install-app')?.addEventListener('submit', (ev) => void handleInstallSubmit(ev));
    document.querySelectorAll('#modal-install-app [data-close-modal]').forEach((b) => {
      b.addEventListener('click', closeInstallModal);
    });

    // Palette bindings
    const palInput = $('palette-input');
    palInput?.addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPaletteList(palInput.value);
    });
    palInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (state.paletteResults.length > 0) {
          state.paletteIndex = (state.paletteIndex + 1) % state.paletteResults.length;
          renderPaletteList(palInput.value);
        }
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (state.paletteResults.length > 0) {
          state.paletteIndex =
            (state.paletteIndex - 1 + state.paletteResults.length) % state.paletteResults.length;
          renderPaletteList(palInput.value);
        }
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        const selected = state.paletteResults[state.paletteIndex];
        if (selected) {
          closePalette();
          selected.run();
        }
      } else if (ev.key === 'Escape') {
        closePalette();
      }
    });

    $('modal-palette')?.addEventListener('click', (ev) => {
      if (ev.target === $('modal-palette')) closePalette();
    });

    // Global Ctrl+K / Cmd+K shortcut
    document.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        const pal = $('modal-palette');
        if (pal?.classList.contains('is-open')) closePalette();
        else openPalette();
      }
    });

    void loadApps();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrapOs);
  } else {
    bootstrapOs();
  }

  OS.desktop = {
    openPalette,
    openInstallModal,
    launchAppById(id) {
      const app = state.apps.find((a) => a.id === id);
      if (app) launchApp(app);
    },
  };
})();
