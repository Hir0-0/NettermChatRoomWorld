/**
 * Adão OS Desktop, Taskbar, App Launcher, "+ Instalar App",
 * CRT/Scanlines Toggle, and Quick Command Palette (Ctrl+K).
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  window.AdaoOS = OS;
  const CRT_STORAGE_KEY = 'cyberdeck_crt_mode';
  const LOCAL_CUSTOM_APPS_KEY = 'cyberdeck_custom_apps_v1';

  const state = {
    apps: [],
    profile: 'personal',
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
        if (data.profile === 'business' || data.profile === 'personal') {
          state.profile = data.profile;
        }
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
          name: 'Comms // Adão P2P',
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
    if (isMobileViewport()) {
      hideMobileFilesPanel();
      if (app.id !== 'comms' && app.id !== 'ecosim') {
        document.body.classList.remove('os-mobile-show-apps');
      }
    }
    if (app.id === 'comms') {
      OS.wm?.openOrFocus('comms');
      setMobileTabActive('comms');
      return;
    }
    if (app.kind === 'native') {
      const opener = nativeAppLaunchers.get(app.id);
      if (opener) {
        opener(app);
        if (app.id === 'ecosim') setMobileTabActive('ecosim');
        return;
      }
      OS.wm?.openOrFocus(app.id);
      return;
    }
    if (app.openMode === 'popup') {
      const pop = OS.wm?.openPopupApp(app);
      if (pop) {
        showOsToast(`"${app.name}" aberto em janela popup externa.`);
        return;
      }
      showOsToast('Popup bloqueado pelo navegador — abrindo janela interna com atalho.', true);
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
      if (app.hiddenFromDesktop) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'desktop-icon';
      btn.dataset.appId = app.id;
      const modeSuffix = app.openMode === 'popup' ? ' [POPUP]' : '';
      btn.title = `${app.name}${modeSuffix}${app.description ? ' — ' + app.description : ''}`;
      btn.style.setProperty('--icon-accent', app.accent || '#05AFF2');

      const glyph = document.createElement('span');
      glyph.className = 'desktop-icon__glyph';
      glyph.textContent = app.icon || '◈';

      const label = document.createElement('span');
      label.className = 'desktop-icon__label';
      label.textContent = app.shortName || app.name;

      const tag = document.createElement('span');
      tag.className = 'desktop-icon__cat mono';
      tag.textContent = app.openMode === 'popup' ? 'POPUP ↗' : app.category || 'APP';

      btn.append(glyph, label, tag);
      btn.addEventListener('click', () => launchApp(app));
      grid.appendChild(btn);
    }

    // "+ Instalar App" icon right on the desktop
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'desktop-icon desktop-icon--install';
    addBtn.id = 'desktop-btn-install-app';
    addBtn.title = 'Instalar nova URL / Web App no desktop do Adão OS';
    addBtn.innerHTML =
      '<span class="desktop-icon__glyph">+</span>' +
      '<span class="desktop-icon__label">Instalar App</span>' +
      '<span class="desktop-icon__cat mono">NOVA URL</span>';
    addBtn.addEventListener('click', () => openInstallModal());
    grid.appendChild(addBtn);

    // Mobile-only quick actions shown inside the dedicated Mobile Shell "Apps / Menu" screen
    const mobileTools = [
      {
        icon: '🎮',
        label: 'Controle /pad',
        cat: 'GAMEPAD',
        accent: '#F25430',
        onClick: () => {
          window.location.href = '/pad';
        },
      },
      {
        icon: '📱',
        label: 'Wi-Fi / QR',
        cat: 'CONECTAR',
        accent: '#54D930',
        onClick: () => openWifiModal(),
      },
      {
        icon: '◐',
        label: 'Temas OS',
        cat: 'VISUAL',
        accent: '#05AFF2',
        onClick: () => OS.themes?.openModal?.(),
      },
      {
        icon: '▦',
        label: 'CRT',
        cat: 'SCANLINES',
        accent: '#F2A03D',
        onClick: () => {
          const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
          applyCrtSetting(!isOn);
        },
      },
    ];
    for (const tool of mobileTools) {
      const mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'desktop-icon desktop-icon--mobile-only';
      mBtn.style.setProperty('--icon-accent', tool.accent);
      mBtn.innerHTML =
        `<span class="desktop-icon__glyph">${tool.icon}</span>` +
        `<span class="desktop-icon__label">${tool.label}</span>` +
        `<span class="desktop-icon__cat mono">${tool.cat}</span>`;
      mBtn.addEventListener('click', tool.onClick);
      grid.appendChild(mBtn);
    }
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

  // ================= "+ INSTALAR APP" MODAL + X-FRAME-OPTIONS HINT =================
  function updateInstallEmbedHint() {
    const hintEl = $('install-app-embed-hint');
    const urlInput = $('input-app-url');
    const openModeSelect = $('input-app-open-mode');
    if (!hintEl || !urlInput) return;

    const val = urlInput.value.trim();
    if (!val || !OS.wm?.analyzeEmbedUrl) {
      hintEl.classList.add('is-hidden');
      hintEl.innerHTML = '';
      return;
    }

    const info = OS.wm.analyzeEmbedUrl(val);
    if (!info.iframeBlockedLikely) {
      hintEl.classList.add('is-hidden');
      hintEl.innerHTML = '';
      return;
    }

    hintEl.classList.remove('is-hidden');
    hintEl.innerHTML = '';

    const msg = document.createElement('div');
    msg.textContent = `[!] ${info.reason} Recomendamos abrir em Janela Externa/Popup.`;
    hintEl.appendChild(msg);

    const actions = document.createElement('div');
    actions.className = 'embed-compat-hint__actions';

    const btnPop = document.createElement('button');
    btnPop.type = 'button';
    btnPop.className = 'btn btn--sm btn--primary';
    btnPop.textContent = 'Usar Modo Popup ❐';
    btnPop.addEventListener('click', () => {
      if (openModeSelect) openModeSelect.value = 'popup';
      showOsToast('Modo de abertura definido para Janela Externa / Popup.');
    });
    actions.appendChild(btnPop);

    if (info.suggestedEmbedUrl) {
      const btnEmbed = document.createElement('button');
      btnEmbed.type = 'button';
      btnEmbed.className = 'btn btn--sm btn--pqc';
      btnEmbed.textContent = 'Converter para Embed YouTube ▶';
      btnEmbed.addEventListener('click', () => {
        urlInput.value = info.suggestedEmbedUrl;
        if (openModeSelect) openModeSelect.value = 'iframe';
        updateInstallEmbedHint();
        showOsToast('URL convertida para player embed do YouTube (compatível com iframe).');
      });
      actions.appendChild(btnEmbed);
    }

    hintEl.appendChild(actions);
  }

  function openInstallModal() {
    const modal = $('modal-install-app');
    if (!modal) return;
    const errBox = $('install-app-error');
    if (errBox) errBox.classList.add('is-hidden');
    updateInstallEmbedHint();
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
      openMode: $('input-app-open-mode')?.value === 'popup' ? 'popup' : 'iframe',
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
      updateInstallEmbedHint();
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

  // ================= CONECTAR CELULAR (WI-FI / QR CODE LOCAL) =================
  async function loadWifiLanInfo(selectedIp) {
    const qrBox = $('wifi-qr-container');
    const urlInput = $('wifi-lan-url');
    const selectEl = $('wifi-iface-select');

    try {
      const qs = selectedIp ? `?ip=${encodeURIComponent(selectedIp)}` : '';
      const res = await fetch(`/api/network/lan${qs}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao detectar IP local');

      if (urlInput) urlInput.value = data.lanUrl;
      if (qrBox && data.qrSvg) qrBox.innerHTML = data.qrSvg;

      if (selectEl) {
        selectEl.innerHTML = '';
        const list = Array.isArray(data.interfaces) ? data.interfaces : [];
        if (list.length === 0) {
          const opt = document.createElement('option');
          opt.value = data.primaryIp;
          opt.textContent = `Localhost (${data.primaryIp})`;
          selectEl.appendChild(opt);
        } else {
          for (const iface of list) {
            const opt = document.createElement('option');
            opt.value = iface.address;
            opt.textContent = `${iface.name} [${iface.kind.toUpperCase()}] — ${iface.address}`;
            if (iface.address === data.primaryIp) opt.selected = true;
            selectEl.appendChild(opt);
          }
        }
      }
    } catch (err) {
      if (qrBox) {
        qrBox.innerHTML = `<span class="mono">Erro: ${err.message}</span>`;
      }
    }
  }

  function renderWifiPeers(peers) {
    const list = $('wifi-peers-list');
    const countEl = $('wifi-peers-count');
    if (countEl) countEl.textContent = String((peers || []).length);
    if (!list) return;
    list.innerHTML = '';

    if (!peers || peers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'wifi-peer-empty mono';
      empty.textContent = 'Aguardando dispositivos na mesma rede Wi-Fi...';
      list.appendChild(empty);
      return;
    }

    for (const p of peers) {
      const row = document.createElement('div');
      row.className = 'wifi-peer-row';
      const left = document.createElement('div');
      left.className = 'wifi-peer-row__id';
      const av = document.createElement('span');
      av.className = 'msg-avatar';
      av.textContent = p.avatar || (p.deviceType === 'mobile' ? '📱' : '◈');
      const nick = document.createElement('strong');
      nick.className = `nick-${p.color || 'cyan'}`;
      nick.textContent = p.nick;
      left.append(av, nick);

      const tag = document.createElement('span');
      tag.className = 'badge-pill';
      tag.textContent = p.deviceType === 'mobile' ? 'CELULAR' : 'PC';

      row.append(left, tag);
      list.appendChild(row);
    }
  }

  function openWifiModal() {
    const modal = $('modal-wifi-connect');
    if (!modal) return;
    modal.classList.add('is-open');
    void loadWifiLanInfo();
    OS.bus?.emit('wifi:request-peers');
  }

  function closeWifiModal() {
    $('modal-wifi-connect')?.classList.remove('is-open');
  }

  // ================= DEDICATED MOBILE SHELL (<= 768px) =================
  function isMobileViewport() {
    return window.innerWidth <= 768;
  }

  function showMobileFilesPanel() {
    $('os-wifi-files-panel')?.classList.remove('is-hidden');
    document.body.classList.remove('os-mobile-show-apps');
    setMobileTabActive('files');
    OS.bus?.emit('wifi:refresh-files');
  }

  function hideMobileFilesPanel() {
    $('os-wifi-files-panel')?.classList.add('is-hidden');
  }

  function setMobileTabActive(tabName) {
    document.querySelectorAll('#os-mobile-nav [data-mob-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mobTab === tabName);
    });
  }

  function switchMobileTab(tabName) {
    setMobileTabActive(tabName);
    if (tabName === 'files') {
      showMobileFilesPanel();
      return;
    }
    hideMobileFilesPanel();

    if (tabName === 'wifi') {
      openWifiModal();
      return;
    }

    if (tabName === 'apps') {
      document.body.classList.add('os-mobile-show-apps');
      OS.wm?.minimizeAll();
      return;
    }

    document.body.classList.remove('os-mobile-show-apps');
    if (tabName === 'comms') {
      OS.wm?.openOrFocus('comms');
    } else if (tabName === 'ecosim') {
      const eco = state.apps.find((a) => a.id === 'ecosim');
      if (eco) launchApp(eco);
      else OS.wm?.openOrFocus('ecosim');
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
        subtitle: `${app.category || 'App'}${app.openMode === 'popup' ? ' · Popup' : ''}${app.url ? ' · ' + app.url : ' · Nativo'}`,
        keywords: `${app.name} ${app.shortName} ${app.category} ${app.description || ''}`.toLowerCase(),
        run: () => launchApp(app),
      });
    }

    // Comms & Wi-Fi direct actions
    commands.push(
      {
        id: 'os-wifi-qr',
        icon: '📱',
        title: 'Wi-Fi: Conectar Celular (QR Code & URL LAN)',
        subtitle: 'Abrir QR Code local e dispositivos conectados na rede Wi-Fi',
        keywords: 'wifi celular qr code mobile lan espelhamento ip',
        run: () => openWifiModal(),
      },
      {
        id: 'os-wifi-files',
        icon: '⇧',
        title: 'Wi-Fi: Troca Rápida de Arquivos (PC ↔ Celular)',
        subtitle: 'Enviar ou baixar arquivos instantaneamente na rede local',
        keywords: 'arquivos wifi celular pc upload download transferir',
        run: () => showMobileFilesPanel(),
      },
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
      // Adão OS actions
      {
        id: 'os-about',
        icon: '◈',
        title: 'OS: Sobre o Adão Web OS',
        subtitle: `Perfil ativo: ${state.profile.toUpperCase()} · Arquitetura REA + CifraChain PQC`,
        keywords: 'sobre about adao versao perfil personal business os',
        run: () =>
          showOsToast(
            `Adão Web OS v1.0 · Perfil: ${state.profile.toUpperCase()} · REA + CifraChain PQC`,
          ),
      },
      {
        id: 'os-install-app',
        icon: '+',
        title: 'OS: + Instalar Novo App Web (URL)',
        subtitle: 'Adicionar projeto ou ferramenta (iframe ou popup)',
        keywords: 'instalar app url adicionar novo desktop popup iframe',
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
        id: 'os-theme-picker',
        icon: '◐',
        title: 'OS: Abrir Seletor de Temas (Blade Runner / 2077 / Loop / CRT / Minimal)',
        subtitle: 'Troca visual em tempo real sem reiniciar nenhum app',
        keywords: 'tema temas visual skin blade runner cyberpunk 2077 tales loop hiro crt obsidian minimal aparencia',
        run: () => OS.themes?.openModal?.(),
      },
      ...(OS.themes?.list?.() || []).map((t) => ({
        id: `os-theme-${t.id}`,
        icon: '◈',
        title: `Tema: ${t.name}`,
        subtitle: `${t.tag} · ${t.description}`,
        keywords: `tema skin ${t.name} ${t.id} ${t.shortLabel} ${t.polarity}`.toLowerCase(),
        run: () => {
          OS.themes?.apply?.(t.id);
          showOsToast(`Tema aplicado: ${t.name}`);
        },
      })),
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
      // Sessão Portável (Export/Import com SHA-256 e CifraChain CCHY1)
      {
        id: 'session-export-encrypted',
        icon: '⛨',
        title: 'Sessão: Exportar Snapshot Cifrado (CifraChain .adao.json)',
        subtitle: 'Empacota janelas, Zine, favoritos e apps com CifraChain CCHY1 + SHA-256',
        keywords: 'sessao session exportar backup cifrado cifrachain snapshot salvar adao',
        run: () => void exportSessionNow({ encrypt: true, saveToDisk: true, download: true }),
      },
      {
        id: 'session-export-plain',
        icon: '⇩',
        title: 'Sessão: Exportar Snapshot JSON (Texto Plano + SHA-256)',
        subtitle: 'Exporta arquivo portátil .adao.json verificável por SHA-256',
        keywords: 'sessao session exportar json plano backup portatil snapshot',
        run: () => void exportSessionNow({ encrypt: false, saveToDisk: true, download: true }),
      },
      {
        id: 'session-restore-disk',
        icon: '↺',
        title: 'Sessão: Restaurar Última Sessão Salva no Disco',
        subtitle: 'Carrega latest-session.adao.json (janelas, notas, favoritos e apps)',
        keywords: 'sessao session restaurar ultimo backup disco latest carregar',
        run: () => void importLatestSessionFromDisk(),
      },
      {
        id: 'session-import-file',
        icon: '⇧',
        title: 'Sessão: Importar Arquivo de Sessão (.adao.json)',
        subtitle: 'Seleciona um snapshot local cifrado ou plano para restaurar o workspace',
        keywords: 'sessao session importar arquivo carregar backup restaurar adao',
        run: () => pickAndImportSessionFile(),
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
    OS.bus?.on('wifi:peers', renderWifiPeers);
    renderTaskbarWindows(OS.wm?.listWindows() || []);

    // Taskbar button bindings
    $('tb-btn-launcher')?.addEventListener('click', openPalette);
    $('tb-btn-palette')?.addEventListener('click', openPalette);
    $('tb-btn-install')?.addEventListener('click', openInstallModal);
    $('tb-btn-wifi')?.addEventListener('click', openWifiModal);
    $('tb-btn-crt')?.addEventListener('click', () => {
      const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
      applyCrtSetting(!isOn);
    });
    $('tb-btn-theme')?.addEventListener('click', () => {
      if (OS.themes?.openModal) {
        OS.themes.openModal();
      } else {
        $('btn-theme-toggle')?.click();
      }
    });
    $('tb-btn-comms-status')?.addEventListener('click', () => {
      OS.wm?.openOrFocus('comms');
      $('side-btn-connection')?.click();
    });

    // Wi-Fi QR modal bindings
    $('wifi-iface-select')?.addEventListener('change', (ev) => {
      void loadWifiLanInfo(ev.target.value);
    });
    $('btn-wifi-refresh')?.addEventListener('click', () => {
      void loadWifiLanInfo($('wifi-iface-select')?.value);
    });
    $('btn-wifi-copy-url')?.addEventListener('click', () => {
      const urlVal = $('wifi-lan-url')?.value || '';
      if (!urlVal) return;
      navigator.clipboard?.writeText(urlVal).then(
        () => showOsToast(`URL Wi-Fi copiada: ${urlVal}`),
        () => showOsToast(`URL Wi-Fi: ${urlVal}`),
      );
    });
    $('btn-wifi-open-files')?.addEventListener('click', () => {
      closeWifiModal();
      showMobileFilesPanel();
    });
    document.querySelectorAll('#modal-wifi-connect [data-close-modal]').forEach((b) => {
      b.addEventListener('click', closeWifiModal);
    });
    $('modal-wifi-connect')?.addEventListener('click', (ev) => {
      if (ev.target === $('modal-wifi-connect')) closeWifiModal();
    });

    // Wi-Fi Files Panel bindings
    $('side-btn-wifi-files')?.addEventListener('click', showMobileFilesPanel);
    $('btn-wifi-files-close')?.addEventListener('click', () => {
      hideMobileFilesPanel();
      if (isMobileViewport()) setMobileTabActive('comms');
    });

    // Mobile Bottom Navigation bindings (< 768px)
    document.querySelectorAll('#os-mobile-nav [data-mob-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchMobileTab(btn.dataset.mobTab));
    });

    // Keep taskbar theme button label in sync with Theme Engine
    function syncTaskbarThemeBtn() {
      const tbTheme = $('tb-btn-theme');
      if (!tbTheme) return;
      const activeTheme = OS.themes?.getCurrent?.();
      if (activeTheme) {
        tbTheme.textContent = `◐ ${activeTheme.shortLabel}`;
      } else {
        const cur = document.documentElement.getAttribute('data-theme') || 'dark';
        tbTheme.textContent = cur === 'dark' ? '[DARK]' : '[CREME]';
      }
    }
    OS.bus?.on('theme:changed', syncTaskbarThemeBtn);
    syncTaskbarThemeBtn();

    // Install App modal bindings
    $('input-app-url')?.addEventListener('input', updateInstallEmbedHint);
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

    // Persistência automática discreta ao fechar aba/navegador
    window.addEventListener('beforeunload', () => {
      try {
        if (typeof navigator.sendBeacon === 'function') {
          const body = JSON.stringify({
            encrypt: true,
            saveToDisk: true,
            clientState: collectClientSessionState(),
          });
          navigator.sendBeacon(
            '/api/session/export',
            new Blob([body], { type: 'application/json' }),
          );
        }
      } catch {}
    });

    void loadApps();
  }

  // ================= SESSÃO PORTÁVEL (EXPORT / IMPORT .ADAO.JSON) =================
  const ZINE_STORAGE_KEY = 'cyberdeck_zine_drafts_v1';

  function collectClientSessionState() {
    const rawWindows = OS.wm?.listWindows?.() || [];
    const windows = rawWindows.map((w) => ({
      id: String(w.id),
      title: typeof w.title === 'string' ? w.title : undefined,
      minimized: Boolean(w.minimized),
      maximized: Boolean(w.maximized),
    }));

    let zineDrafts = [];
    try {
      const rawZine = localStorage.getItem(ZINE_STORAGE_KEY);
      if (rawZine) {
        const parsed = JSON.parse(rawZine);
        if (Array.isArray(parsed)) {
          zineDrafts = parsed
            .filter((d) => d && typeof d.id === 'string' && typeof d.body === 'string')
            .map((d) => ({
              id: d.id,
              title: typeof d.title === 'string' ? d.title : 'Sem título',
              body: d.body,
              updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : undefined,
            }));
        }
      }
    } catch {}

    const themeAttr = document.documentElement.getAttribute('data-theme');
    const skinAttr = OS.themes?.getCurrentId?.() || document.documentElement.getAttribute('data-skin');
    const crtAttr = document.documentElement.getAttribute('data-crt');

    return {
      windows,
      zineDrafts,
      theme: themeAttr === 'light' ? 'light' : 'dark',
      ...(skinAttr ? { skin: skinAttr } : {}),
      crt: crtAttr === 'off' ? 'off' : 'on',
    };
  }

  function triggerJsonFileDownload(filename, payloadObj) {
    const blob = new Blob([JSON.stringify(payloadObj, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function exportSessionNow(opts = {}) {
    const encrypt = opts.encrypt !== false;
    const saveToDisk = opts.saveToDisk !== false;
    const download = Boolean(opts.download);
    const silent = Boolean(opts.silent);

    try {
      const res = await fetch('/api/session/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          encrypt,
          saveToDisk,
          clientState: collectClientSessionState(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Erro HTTP ${res.status}`);
      }

      if (download && data.envelope) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const modeTag = encrypt ? 'pqc' : 'plain';
        triggerJsonFileDownload(`adao-session-${modeTag}-${stamp}.adao.json`, data.envelope);
      }

      if (!silent) {
        const modeLabel = data.summary?.encrypted ? 'CifraChain CCHY1' : 'JSON + SHA-256';
        showOsToast(`Sessão exportada (${modeLabel}).`);
      }
      return data;
    } catch (err) {
      if (!silent) {
        showOsToast(`Falha ao exportar sessão: ${err.message}`, true);
      }
      return null;
    }
  }

  function applyRestoredSession(data) {
    if (!data || !data.payload) return;

    if (Array.isArray(data.apps)) {
      state.apps = data.apps;
      renderDesktopIcons();
    }

    const cs = data.payload.clientState || {};
    if (cs.crt === 'on' || cs.crt === 'off') {
      applyCrtSetting(cs.crt === 'on');
    }

    if (typeof cs.skin === 'string' && OS.themes?.apply) {
      OS.themes.apply(cs.skin);
    } else if (cs.theme === 'dark' || cs.theme === 'light') {
      if (OS.themes?.apply) {
        OS.themes.apply(cs.theme);
      } else {
        document.documentElement.setAttribute('data-theme', cs.theme);
      }
    }

    if (Array.isArray(cs.zineDrafts) && cs.zineDrafts.length > 0) {
      try {
        localStorage.setItem(ZINE_STORAGE_KEY, JSON.stringify(cs.zineDrafts));
      } catch {}
    }

    if (Array.isArray(cs.windows)) {
      for (const winSnap of cs.windows) {
        if (!winSnap || typeof winSnap.id !== 'string') continue;
        const app = state.apps.find((a) => a.id === winSnap.id);
        if (app && app.openMode !== 'popup') {
          launchApp(app);
        } else if (winSnap.id === 'comms') {
          OS.wm?.openOrFocus('comms');
        }
      }
    }

    OS.bus?.emit('session:restored', data);
  }

  async function importSessionEnvelope(envelope) {
    try {
      const res = await fetch('/api/session/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ envelope }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Erro HTTP ${res.status}`);
      }
      applyRestoredSession(data);
      const r = data.restored || {};
      showOsToast(
        `Sessão restaurada (+${r.customAppsAdded || 0} apps, +${r.bookmarksAdded || 0} favoritos, ${r.windowsCount || 0} janelas).`,
      );
      return data;
    } catch (err) {
      showOsToast(`Falha ao importar sessão: ${err.message}`, true);
      return null;
    }
  }

  async function importLatestSessionFromDisk() {
    try {
      const res = await fetch('/api/session/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fromDisk: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Erro HTTP ${res.status}`);
      }
      applyRestoredSession(data);
      const r = data.restored || {};
      showOsToast(
        `Última sessão restaurada (+${r.customAppsAdded || 0} apps, +${r.bookmarksAdded || 0} favoritos, ${r.windowsCount || 0} janelas).`,
      );
      return data;
    } catch (err) {
      showOsToast(`Falha ao restaurar sessão: ${err.message}`, true);
      return null;
    }
  }

  function pickAndImportSessionFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,.adao.json,application/json';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const envelope = JSON.parse(text);
        await importSessionEnvelope(envelope);
      } catch (err) {
        showOsToast(`Arquivo de sessão inválido: ${err.message}`, true);
      }
    });
    input.click();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrapOs);
  } else {
    bootstrapOs();
  }

  OS.desktop = {
    openPalette,
    openInstallModal,
    openWifiModal,
    openWifiFilesPanel: showMobileFilesPanel,
    setCrt: applyCrtSetting,
    launchAppById(id) {
      const app = state.apps.find((a) => a.id === id);
      if (app) launchApp(app);
    },
  };

  OS.session = {
    collectClientState: collectClientSessionState,
    exportNow: exportSessionNow,
    importLatest: importLatestSessionFromDisk,
    importEnvelope: importSessionEnvelope,
    importFromFile: pickAndImportSessionFile,
    applyRestoredState: applyRestoredSession,
  };
})();
