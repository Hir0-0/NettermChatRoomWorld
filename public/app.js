/**
 * NetTerm CifraChain Web UI Client
 * Connects via REST + SSE to UiSessionController, keeping visual controls
 * (Connection Modal, Profile Modal, Crypto Inspector, Right Action Sidebar,
 * Colored ASCII Sticker Studio) 100% synchronized with terminal commands.
 */

(function () {
  'use strict';

  const STORAGE_SHORTCUTS_KEY = 'netterm_cifrachain_shortcuts_v1';
  const STORAGE_PROFILE_KEY = 'netterm_cifrachain_profile_v1';
  const DEFAULT_SHORTCUTS = [
    {
      id: 'default-server',
      name: 'Sala BBS Local (4040)',
      mode: 'server',
      host: '0.0.0.0',
      port: 4040,
      roomName: 'NetTerm CifraChain BBS',
      peerAddress: '',
      strictE2ee: false,
    },
    {
      id: 'default-client',
      name: 'Cliente Localhost (4040)',
      mode: 'client',
      host: '127.0.0.1',
      port: 4040,
      roomName: 'NetTerm CifraChain BBS',
      peerAddress: '',
      strictE2ee: false,
    },
    {
      id: 'default-p2p',
      name: 'Hamachi / P2P Direto (4040)',
      mode: 'p2p',
      host: '0.0.0.0',
      port: 4040,
      roomName: 'P2P Direto',
      peerAddress: '',
      strictE2ee: false,
    },
  ];

  function getOrCreateClientId() {
    try {
      const existing = sessionStorage.getItem('cyberdeck_wifi_client_id');
      if (existing) return existing;
      const generated = `dev_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
      sessionStorage.setItem('cyberdeck_wifi_client_id', generated);
      return generated;
    } catch {
      return `dev_${Math.random().toString(36).slice(2, 8)}`;
    }
  }

  function detectDeviceType() {
    const ua = navigator.userAgent || '';
    if (window.innerWidth < 768 || /Android|iPhone|iPad|iPod|Mobile/i.test(ua)) {
      return 'mobile';
    }
    return 'pc';
  }

  const MY_CLIENT_ID = getOrCreateClientId();
  const MY_DEVICE_TYPE = detectDeviceType();
  window.CyberdeckOS = window.CyberdeckOS || {};
  window.CyberdeckOS.clientId = MY_CLIENT_ID;
  window.CyberdeckOS.getLocalNick = () => getActiveDeviceProfile().nick;

  const state = {
    snapshot: null,
    localProfile: null, // per-browser distinct profile for PC <-> Mobile Wi-Fi chat
    wifiPeers: [],
    wifiFiles: [],
    seenWifiMsgIds: new Set(),
    seenWifiFileIds: new Set(),
    selectedConnMode: 'server',
    selectedProfileColor: 'green',
    selectedProfileAvatar: MY_DEVICE_TYPE === 'mobile' ? '📱' : 'ヒロ',
    stickerDraft: null, // { fileName, dataB64, sticker }
    shortcuts: loadShortcuts(),
    eventSource: null,
  };

  // DOM references
  const $ = (id) => document.getElementById(id);

  const elFeed = $('chat-feed');
  const elWelcome = $('welcome-card');
  const elLegacyBanner = $('legacy-banner');
  const elProgressBanner = $('progress-banner');
  const elProgressLabel = $('progress-label');
  const elProgressPct = $('progress-pct');
  const elProgressFill = $('progress-fill');
  const elDropzone = $('chat-dropzone');
  const elDropOverlay = $('drop-overlay');
  const elComposerForm = $('composer-form');
  const elComposerInput = $('composer-input');
  const elHiddenFile = $('hidden-file-input');
  const elHiddenSticker = $('hidden-sticker-input');

  function loadShortcuts() {
    try {
      const raw = localStorage.getItem(STORAGE_SHORTCUTS_KEY);
      if (!raw) return [...DEFAULT_SHORTCUTS];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_SHORTCUTS];
    } catch {
      return [...DEFAULT_SHORTCUTS];
    }
  }

  function saveShortcuts() {
    try {
      localStorage.setItem(STORAGE_SHORTCUTS_KEY, JSON.stringify(state.shortcuts));
    } catch {}
  }

  function loadStoredProfile() {
    try {
      const raw = localStorage.getItem(STORAGE_PROFILE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function persistProfile(profile) {
    try {
      localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(profile));
    } catch {}
  }

  function getActiveDeviceProfile() {
    if (state.localProfile && state.localProfile.nick) {
      return state.localProfile;
    }
    if (MY_DEVICE_TYPE === 'mobile') {
      return {
        nick: `celular_${MY_CLIENT_ID.slice(-4)}`,
        status: 'Online · Wi-Fi Mobile',
        color: 'cyan',
        badge: 'WIFI',
        avatar: '📱',
      };
    }
    if (state.snapshot?.profile) {
      return state.snapshot.profile;
    }
    return {
      nick: `pc_${MY_CLIENT_ID.slice(-4)}`,
      status: 'Online · Cyberdeck PC',
      color: 'green',
      badge: 'PQC',
      avatar: 'ヒロ',
    };
  }

  function showToast(message, isError = false) {
    const stack = $('toast-stack');
    const div = document.createElement('div');
    div.className = `toast${isError ? ' toast--error' : ''}`;
    div.textContent = message;
    stack.appendChild(div);
    setTimeout(() => {
      div.remove();
    }, 3400);
  }

  function formatTime(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function modeDisplayLabel(mode) {
    if (mode === 'server') return 'Servidor TCP (BBS + E2EE)';
    if (mode === 'client') return 'Cliente TCP (E2EE)';
    if (mode === 'p2p') return 'P2P Direto (Hamachi / LAN)';
    return 'Desconectado';
  }

  // ================= API HELPERS =================
  async function apiPost(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload ?? {}),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }
    return data;
  }

  // ================= THEME TOGGLE (Portfolio parity) =================
  function syncThemeButton() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    $('btn-theme-toggle').textContent = current === 'dark' ? '[CRT DARK]' : '[CREME LIGHT]';
  }

  $('btn-theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('lv-theme', next);
    } catch {}
    syncThemeButton();
  });

  // ================= MODALS =================
  function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.classList.add('is-open');
    if (id === 'modal-connection') renderSavedShortcuts();
    if (id === 'modal-profile') syncProfileModalFromState();
    if (id === 'modal-crypto') renderCryptoModal();
    if (id === 'modal-users') renderUsersModal();
  }

  function closeAllModals() {
    document.querySelectorAll('.modal.is-open').forEach((m) => m.classList.remove('is-open'));
  }

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeAllModals);
  });

  document.querySelectorAll('.modal').forEach((modal) => {
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeAllModals();
    });
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') closeAllModals();
  });

  // ================= RENDER SNAPSHOT =================
  function applySnapshot(snapshot) {
    state.snapshot = snapshot;
    window.CyberdeckOS?.bus?.emit('comms:state', snapshot);
    const { connection, profile, identity, users, hasLegacyClients, sessions } = snapshot;

    // Header chips
    const dot = $('hdr-conn-dot');
    dot.className = 'status-dot';
    if (connection.status === 'connected') dot.classList.add('is-online');
    else if (connection.status === 'connecting') dot.classList.add('is-connecting');
    else if (connection.status === 'error') dot.classList.add('is-error');

    $('hdr-conn-label').textContent = connection.connected
      ? `${(connection.mode || '').toUpperCase()} · ${connection.displayEndpoint}`
      : 'DESCONECTADO';

    const shownProfile = state.localProfile && state.localProfile.nick ? state.localProfile : profile;
    $('hdr-avatar').textContent = shownProfile.avatar || '◈';
    $('hdr-nick').textContent = shownProfile.nick;
    $('hdr-badge').textContent = shownProfile.badge || 'PQC';
    $('hdr-badge').classList.toggle('is-hidden', !shownProfile.badge);

    // Stage metadata bar
    $('meta-mode').textContent = modeDisplayLabel(connection.mode);
    $('meta-endpoint').textContent = connection.connected ? connection.displayEndpoint : '—';
    $('meta-fp').textContent = identity.fingerprint.slice(0, 24) + '...';
    const totalOnline = Math.max(users.length, state.wifiPeers.length);
    $('meta-users-count').textContent = String(totalOnline);
    $('side-users-badge').textContent = String(totalOnline);

    // Legacy client warning
    elLegacyBanner.classList.toggle('is-hidden', !hasLegacyClients);

    // Sidebar dynamic controls
    const toggleBtn = $('side-btn-toggle-conn');
    if (connection.connected) {
      $('side-toggle-icon').textContent = '■';
      $('side-toggle-label').textContent = 'Desconectar';
      toggleBtn.classList.add('side-btn--danger');
    } else {
      $('side-toggle-icon').textContent = '▶';
      $('side-toggle-label').textContent = 'Conectar Rápido';
      toggleBtn.classList.remove('side-btn--danger');
    }

    $('side-crypto-state').textContent =
      sessions.length > 0 ? `${sessions.length} E2EE` : connection.connected ? 'ATIVO' : 'PRONTA';
    $('side-crypto-fp').textContent = identity.fingerprint;

    // Sync connection modal status box
    const modalDot = $('modal-conn-dot');
    modalDot.className = dot.className;
    $('modal-conn-status-text').textContent = connection.connected
      ? `Conectado · ${modeDisplayLabel(connection.mode)} em ${connection.displayEndpoint}`
      : connection.status === 'error'
        ? `Erro: ${connection.lastError || 'falha de conexão'}`
        : 'Desconectado — configure o modo abaixo para iniciar';
    $('btn-conn-disconnect').classList.toggle('is-hidden', !connection.connected);

    if ($('modal-crypto').classList.contains('is-open')) renderCryptoModal();
    if ($('modal-users').classList.contains('is-open')) renderUsersModal();
  }

  // ================= CHAT FEED RENDERERS =================
  function hideWelcomeIfNeeded() {
    if (elWelcome && !elWelcome.classList.contains('is-hidden')) {
      elWelcome.classList.add('is-hidden');
    }
  }

  function scrollToBottom() {
    elFeed.scrollTop = elFeed.scrollHeight;
  }

  function appendSystemMessage(level, message, timestamp) {
    hideWelcomeIfNeeded();
    const row = document.createElement('div');
    row.className = 'msg-row msg-row--system';

    const line = document.createElement('div');
    line.className = `sys-line sys-line--${level || 'info'}`;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'sys-line__time mono';
    timeSpan.textContent = `[${formatTime(timestamp)}]`;

    const textSpan = document.createElement('span');
    textSpan.textContent = message;

    line.append(timeSpan, textSpan);
    row.appendChild(line);
    elFeed.appendChild(row);
    scrollToBottom();
  }

  function appendChatMessage(ev) {
    hideWelcomeIfNeeded();
    const row = document.createElement('div');
    row.className = `msg-row${ev.isSelf ? ' msg-row--self' : ''}`;

    const card = document.createElement('article');
    card.className = `msg-card${ev.scope === 'private' ? ' msg-card--pm' : ''}`;

    const head = document.createElement('div');
    head.className = 'msg-card__head';

    const avatar = document.createElement('span');
    avatar.className = 'msg-avatar';
    avatar.textContent = ev.senderAvatar || '◈';

    const nick = document.createElement('span');
    nick.className = `msg-nick nick-${ev.senderColor || 'cyan'}`;
    nick.textContent =
      ev.scope === 'private'
        ? ev.isSelf
          ? `${ev.senderNick} → ${ev.targetNick}`
          : `${ev.senderNick} (PM)`
        : ev.senderNick;

    head.append(avatar, nick);

    if (ev.senderBadge) {
      const badge = document.createElement('span');
      badge.className = 'badge-pill';
      badge.textContent = ev.senderBadge;
      head.appendChild(badge);
    }

    const lock = document.createElement('span');
    const isLegacy = !ev.encrypted;
    lock.className = `msg-lock${isLegacy ? ' msg-lock--legacy' : ev.scope === 'private' ? ' msg-lock--pm' : ''}`;
    lock.textContent = ev.e2eeTag || (isLegacy ? 'LEGADO' : 'E2EE');
    head.appendChild(lock);

    const time = document.createElement('span');
    time.className = 'msg-time mono';
    time.textContent = formatTime(ev.timestamp);
    head.appendChild(time);

    const body = document.createElement('div');
    body.className = 'msg-body';
    body.textContent = ev.body;

    card.append(head, body);
    row.appendChild(card);
    elFeed.appendChild(row);
    scrollToBottom();
  }

  function renderColoredRowsInto(container, rows) {
    container.innerHTML = '';
    for (const rowSpans of rows) {
      const lineEl = document.createElement('span');
      lineEl.className = 'sticker-art__row';
      for (const seg of rowSpans) {
        const span = document.createElement('span');
        if (seg.fg) span.style.color = seg.fg;
        span.textContent = seg.text;
        lineEl.appendChild(span);
      }
      container.appendChild(lineEl);
    }
  }

  function appendAsciiSticker(ev) {
    hideWelcomeIfNeeded();
    const row = document.createElement('div');
    row.className = `msg-row${ev.isSelf ? ' msg-row--self' : ''}`;

    const wrap = document.createElement('div');
    wrap.className = 'sticker-wrap';

    const header = document.createElement('div');
    header.className = 'sticker-header';

    const avatar = document.createElement('span');
    avatar.className = 'msg-avatar';
    avatar.textContent = ev.senderAvatar || '◈';

    const nick = document.createElement('span');
    nick.className = `msg-nick nick-${ev.senderColor || 'cyan'}`;
    nick.textContent = ev.senderNick;

    header.append(avatar, nick);
    if (ev.senderBadge) {
      const badge = document.createElement('span');
      badge.className = 'badge-pill';
      badge.textContent = ev.senderBadge;
      header.appendChild(badge);
    }

    const time = document.createElement('span');
    time.className = 'msg-time mono';
    time.textContent = formatTime(ev.timestamp);
    header.appendChild(time);

    const bubble = document.createElement('div');
    bubble.className = 'sticker-bubble';

    const art = document.createElement('pre');
    art.className = 'sticker-art';
    renderColoredRowsInto(art, ev.rows || []);

    const meta = document.createElement('div');
    meta.className = 'sticker-meta mono';

    const info = document.createElement('span');
    info.textContent = `${ev.fileName} · ${ev.width}x${ev.height} · ${ev.encrypted ? 'E2EE ⛨' : 'PLANO'}`;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'sticker-copy-btn';
    copyBtn.textContent = 'Copiar ASCII';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(ev.plainText || '').then(
        () => showToast('Arte ASCII copiada para a área de transferência.'),
        () => showToast('Não foi possível copiar automaticamente.', true),
      );
    });

    meta.append(info, copyBtn);
    bubble.append(art, meta);
    wrap.append(header, bubble);
    row.appendChild(wrap);
    elFeed.appendChild(row);
    scrollToBottom();
  }

  // ================= CONNECTION MODAL LOGIC =================
  function selectConnectionMode(mode) {
    state.selectedConnMode = mode;
    document.querySelectorAll('[data-conn-mode]').forEach((card) => {
      card.classList.toggle('is-selected', card.dataset.connMode === mode);
    });

    const hostInput = $('input-conn-host');
    const hostLabel = $('label-conn-host');
    const roomField = $('field-room-name');
    const peerField = $('field-peer-address');
    const strictField = $('field-strict-e2ee');
    const submitBtn = $('btn-conn-submit');

    if (mode === 'server') {
      hostLabel.textContent = 'Host / IP de Bind';
      if (!hostInput.value || hostInput.value === '127.0.0.1') hostInput.value = '0.0.0.0';
      roomField.classList.remove('is-hidden');
      peerField.classList.add('is-hidden');
      strictField.classList.remove('is-hidden');
      submitBtn.textContent = 'Iniciar Servidor TCP →';
    } else if (mode === 'client') {
      hostLabel.textContent = 'Host / IP do Servidor';
      if (!hostInput.value || hostInput.value === '0.0.0.0') hostInput.value = '127.0.0.1';
      roomField.classList.add('is-hidden');
      peerField.classList.add('is-hidden');
      strictField.classList.add('is-hidden');
      submitBtn.textContent = 'Conectar ao Servidor →';
    } else {
      hostLabel.textContent = 'IP Local de Escuta (0.0.0.0 ou Hamachi)';
      if (!hostInput.value || hostInput.value === '127.0.0.1') hostInput.value = '0.0.0.0';
      roomField.classList.add('is-hidden');
      peerField.classList.remove('is-hidden');
      strictField.classList.remove('is-hidden');
      submitBtn.textContent = 'Iniciar Nó P2P / Hamachi →';
    }
  }

  document.querySelectorAll('[data-conn-mode]').forEach((btn) => {
    btn.addEventListener('click', () => selectConnectionMode(btn.dataset.connMode));
  });

  function readConnectionForm() {
    return {
      mode: state.selectedConnMode,
      host: $('input-conn-host').value.trim(),
      port: Number.parseInt($('input-conn-port').value, 10) || 4040,
      roomName: $('input-conn-room').value.trim() || 'NetTerm CifraChain BBS',
      peerAddress: $('input-conn-peer').value.trim(),
      strictE2ee: $('input-conn-strict').checked,
    };
  }

  function applyConnectionToForm(cfg) {
    selectConnectionMode(cfg.mode || 'server');
    $('input-conn-host').value = cfg.host || (cfg.mode === 'client' ? '127.0.0.1' : '0.0.0.0');
    $('input-conn-port').value = String(cfg.port || 4040);
    $('input-conn-room').value = cfg.roomName || 'NetTerm CifraChain BBS';
    $('input-conn-peer').value = cfg.peerAddress || '';
    $('input-conn-strict').checked = Boolean(cfg.strictE2ee);
  }

  async function triggerConnect(cfg) {
    const errBox = $('modal-conn-error');
    errBox.classList.add('is-hidden');
    try {
      const data = await apiPost('/api/connect', cfg);
      applySnapshot(data.snapshot);
      showToast(`Conectado em ${data.snapshot.connection.displayEndpoint}`);
      closeAllModals();
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('is-hidden');
      showToast(err.message, true);
    }
  }

  $('form-connection').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await triggerConnect(readConnectionForm());
  });

  $('btn-conn-disconnect').addEventListener('click', async () => {
    try {
      const data = await apiPost('/api/disconnect', {});
      applySnapshot(data.snapshot);
      showToast('Sessão desconectada.');
    } catch (err) {
      showToast(err.message, true);
    }
  });

  function renderSavedShortcuts() {
    const list = $('saved-profiles-list');
    list.innerHTML = '';
    for (const item of state.shortcuts) {
      const row = document.createElement('div');
      row.className = 'shortcut-row';

      const info = document.createElement('div');
      info.className = 'shortcut-row__info';
      const title = document.createElement('strong');
      title.textContent = item.name;
      const sub = document.createElement('span');
      sub.className = 'mono';
      sub.textContent = `${item.mode.toUpperCase()} · ${item.host}:${item.port}${item.peerAddress ? ` → ${item.peerAddress}` : ''}`;
      info.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'shortcut-row__actions';

      const btnLoad = document.createElement('button');
      btnLoad.type = 'button';
      btnLoad.className = 'btn btn--sm';
      btnLoad.textContent = 'Carregar';
      btnLoad.addEventListener('click', () => applyConnectionToForm(item));

      const btnGo = document.createElement('button');
      btnGo.type = 'button';
      btnGo.className = 'btn btn--sm btn--primary';
      btnGo.textContent = 'Conectar';
      btnGo.addEventListener('click', () => {
        applyConnectionToForm(item);
        void triggerConnect(item);
      });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn--sm btn--danger';
      btnDel.textContent = '×';
      btnDel.title = 'Remover atalho';
      btnDel.addEventListener('click', () => {
        state.shortcuts = state.shortcuts.filter((s) => s.id !== item.id);
        saveShortcuts();
        renderSavedShortcuts();
      });

      actions.append(btnLoad, btnGo, btnDel);
      row.append(info, actions);
      list.appendChild(row);
    }
  }

  $('btn-save-shortcut').addEventListener('click', () => {
    const nameInput = $('input-shortcut-name');
    const cfg = readConnectionForm();
    const name = nameInput.value.trim() || `${cfg.mode.toUpperCase()} ${cfg.host}:${cfg.port}`;
    state.shortcuts.unshift({
      id: `sc-${Date.now()}`,
      name,
      ...cfg,
    });
    saveShortcuts();
    nameInput.value = '';
    renderSavedShortcuts();
    showToast(`Atalho "${name}" salvo localmente.`);
  });

  // ================= PROFILE MODAL LOGIC =================
  function updateProfilePreview() {
    const nick = $('input-prof-nick').value.trim() || 'anon';
    const badge = $('input-prof-badge').value.trim().toUpperCase();
    const status = $('input-prof-status').value.trim() || 'Online · CifraChain PQC';
    const avatar = state.selectedProfileAvatar || '◈';

    $('prev-avatar').textContent = avatar;
    const prevNick = $('prev-nick');
    prevNick.textContent = nick;
    prevNick.className = `nick-${state.selectedProfileColor}`;
    const prevBadge = $('prev-badge');
    prevBadge.textContent = badge;
    prevBadge.classList.toggle('is-hidden', !badge);
    $('prev-status').textContent = status;
  }

  function syncProfileModalFromState() {
    const profile = getActiveDeviceProfile();
    const identity = state.snapshot?.identity || { fingerprint: '—', peerId: '—' };
    $('input-prof-nick').value = profile.nick;
    $('input-prof-badge').value = profile.badge || '';
    $('input-prof-status').value = profile.status || '';
    state.selectedProfileColor = profile.color || 'green';
    state.selectedProfileAvatar = profile.avatar || 'ヒロ';
    $('input-prof-avatar').value = profile.avatar || '';
    $('prof-crypto-fp').textContent = identity.fingerprint;
    $('prof-peer-id').textContent = identity.peerId;

    document.querySelectorAll('#profile-color-swatches .swatch').forEach((s) => {
      s.classList.toggle('is-selected', s.dataset.color === state.selectedProfileColor);
    });
    document.querySelectorAll('#profile-avatar-picker .avatar-opt').forEach((a) => {
      a.classList.toggle('is-selected', a.dataset.avatar === state.selectedProfileAvatar);
    });
    updateProfilePreview();
  }

  document.querySelectorAll('#profile-color-swatches .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      state.selectedProfileColor = sw.dataset.color;
      document.querySelectorAll('#profile-color-swatches .swatch').forEach((s) => {
        s.classList.toggle('is-selected', s === sw);
      });
      updateProfilePreview();
    });
  });

  document.querySelectorAll('#profile-avatar-picker .avatar-opt').forEach((opt) => {
    opt.addEventListener('click', () => {
      state.selectedProfileAvatar = opt.dataset.avatar;
      $('input-prof-avatar').value = opt.dataset.avatar;
      document.querySelectorAll('#profile-avatar-picker .avatar-opt').forEach((a) => {
        a.classList.toggle('is-selected', a === opt);
      });
      updateProfilePreview();
    });
  });

  ['input-prof-nick', 'input-prof-badge', 'input-prof-status'].forEach((id) => {
    $(id).addEventListener('input', updateProfilePreview);
  });

  $('input-prof-avatar').addEventListener('input', (ev) => {
    const val = ev.target.value.trim();
    if (val) state.selectedProfileAvatar = Array.from(val).slice(0, 2).join('');
    updateProfilePreview();
  });

  $('form-profile').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const payload = {
      nick: $('input-prof-nick').value.trim(),
      badge: $('input-prof-badge').value.trim(),
      status: $('input-prof-status').value.trim(),
      color: state.selectedProfileColor,
      avatar: state.selectedProfileAvatar,
    };
    try {
      state.localProfile = { ...payload };
      persistProfile(state.localProfile);
      await syncWifiPresence();
      // Keep host TCP controller profile synced when editing from PC
      if (MY_DEVICE_TYPE === 'pc') {
        const data = await apiPost('/api/profile', payload);
        state.localProfile = { ...data.profile };
        persistProfile(state.localProfile);
        applySnapshot(data.snapshot);
      } else if (state.snapshot) {
        applySnapshot(state.snapshot);
      }
      showToast(`Perfil "${state.localProfile.nick}" salvo e sincronizado.`);
      closeAllModals();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  $('btn-copy-fp').addEventListener('click', () => {
    const fp = state.snapshot?.identity?.fingerprint;
    if (!fp) return;
    navigator.clipboard?.writeText(fp).then(
      () => showToast('Fingerprint PQC copiado.'),
      () => showToast('Não foi possível copiar.', true),
    );
  });

  // ================= CRYPTO & USERS MODALS =================
  function renderCryptoModal() {
    if (!state.snapshot) return;
    const { identity, sessions, downloadsDir } = state.snapshot;
    $('crypto-suite-label').textContent = identity.algorithm;
    $('crypto-local-fp').textContent = identity.fingerprint;
    $('crypto-downloads-dir').textContent = downloadsDir;

    const list = $('crypto-sessions-list');
    list.innerHTML = '';
    if (!sessions || sessions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'session-card mono';
      empty.textContent = 'Nenhuma sessão TCP/P2P estabelecida no momento. Conecte-se a uma sala ou peer para iniciar o handshake híbrido ML-KEM-768 + ECDH P-256.';
      list.appendChild(empty);
      return;
    }

    for (const { peerNick, snapshot } of sessions) {
      const card = document.createElement('div');
      card.className = 'session-card';

      const head = document.createElement('div');
      head.className = 'session-card__head';
      const title = document.createElement('strong');
      title.textContent = `${peerNick} · Sessão ${snapshot.sessionId}`;

      const trust = document.createElement('span');
      trust.className = `msg-lock${snapshot.verified ? '' : ' msg-lock--legacy'}`;
      trust.textContent = snapshot.verified ? 'VERIFICADO ✓' : 'NÃO VERIFICADO';
      head.append(title, trust);

      const details = document.createElement('div');
      details.className = 'user-row__meta mono';
      details.innerHTML =
        `Safety Number: <strong>${snapshot.safetyNumber || 'N/A'}</strong><br>` +
        `FP Remoto: ${snapshot.remoteFingerprint || 'N/A'}<br>` +
        `Frames TX/RX: ${snapshot.txSeq} / ${snapshot.rxSeq} (anti-replay AES-256-GCM ativo)`;

      card.append(head, details);

      if (!snapshot.verified && !peerNick.startsWith('SERVER(')) {
        const btnVerify = document.createElement('button');
        btnVerify.type = 'button';
        btnVerify.className = 'btn btn--sm btn--primary';
        btnVerify.textContent = `Confirmar Safety Number (${peerNick})`;
        btnVerify.addEventListener('click', async () => {
          try {
            const res = await apiPost('/api/crypto/verify', { nick: peerNick });
            applySnapshot(res.snapshot);
            showToast(`Peer ${peerNick} marcado como verificado.`);
          } catch (err) {
            showToast(err.message, true);
          }
        });
        card.appendChild(btnVerify);
      }

      list.appendChild(card);
    }
  }

  function renderUsersModal() {
    if (!state.snapshot) return;
    const { users } = state.snapshot;
    const list = $('modal-users-list');
    list.innerHTML = '';

    if (!users || users.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'user-row mono';
      empty.textContent = 'Nenhum usuário ou peer conectado no momento.';
      list.appendChild(empty);
      return;
    }

    for (const u of users) {
      const row = document.createElement('div');
      row.className = 'user-row';

      const head = document.createElement('div');
      head.className = 'user-row__head';

      const idPart = document.createElement('div');
      idPart.className = 'user-row__identity';

      const av = document.createElement('span');
      av.className = 'msg-avatar';
      av.textContent = u.avatar || (u.transportMode === 'legacy-bbs' ? '>' : '◈');

      const nick = document.createElement('strong');
      nick.className = `nick-${u.color || 'cyan'}`;
      nick.textContent = u.nick;

      idPart.append(av, nick);
      if (u.badge) {
        const badge = document.createElement('span');
        badge.className = 'badge-pill';
        badge.textContent = u.badge;
        idPart.appendChild(badge);
      }

      const modeBadge = document.createElement('span');
      modeBadge.className = `msg-lock${u.transportMode === 'legacy-bbs' ? ' msg-lock--legacy' : ''}`;
      modeBadge.textContent =
        u.transportMode === 'legacy-bbs'
          ? 'LEGADO / PLANO'
          : u.verified
            ? 'E2EE VERIFICADO'
            : 'E2EE PQC';

      head.append(idPart, modeBadge);

      const meta = document.createElement('div');
      meta.className = 'user-row__meta mono';
      meta.textContent = `${u.status || 'Online'} · FP: ${u.fingerprint ? u.fingerprint.slice(0, 19) : 'sem-chave'}`;

      const actions = document.createElement('div');
      actions.className = 'shortcut-row__actions';

      const pmBtn = document.createElement('button');
      pmBtn.type = 'button';
      pmBtn.className = 'btn btn--sm btn--pqc';
      pmBtn.textContent = 'Mensagem Privada';
      pmBtn.addEventListener('click', () => {
        closeAllModals();
        elComposerInput.value = `/msg ${u.nick} `;
        elComposerInput.focus();
      });
      actions.appendChild(pmBtn);

      if (u.transportMode === 'cifrachain-e2ee' && !u.verified) {
        const verBtn = document.createElement('button');
        verBtn.type = 'button';
        verBtn.className = 'btn btn--sm';
        verBtn.textContent = 'Verificar';
        verBtn.addEventListener('click', async () => {
          try {
            const res = await apiPost('/api/crypto/verify', { nick: u.nick });
            applySnapshot(res.snapshot);
            showToast(`Peer ${u.nick} verificado.`);
          } catch (err) {
            showToast(err.message, true);
          }
        });
        actions.appendChild(verBtn);
      }

      row.append(head, meta, actions);
      list.appendChild(row);
    }
  }

  // ================= COLORED ASCII STICKER STUDIO (PNG / JPG / WEBP) =================
  /**
   * Normalizes any browser-decodable image (including WEBP, PNG, JPG, GIF, BMP)
   * into a compact PNG base64 buffer via native Canvas before sending to backend.
   */
  async function imageFileToPngBase64(file) {
    const bitmap = await createImageBitmap(file);
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(16, Math.round(bitmap.width * scale));
    const h = Math.max(16, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.split(',')[1];
  }

  async function refreshStickerPreview() {
    if (!state.stickerDraft?.dataB64) return;
    const mode = $('select-sticker-mode').value;
    const width = Number.parseInt($('range-sticker-width').value, 10) || 42;
    $('sticker-width-val').textContent = String(width);

    try {
      const res = await apiPost('/api/sticker/preview', {
        dataB64: state.stickerDraft.dataB64,
        mode,
        width,
      });
      state.stickerDraft.sticker = res.sticker;
      renderColoredRowsInto($('sticker-preview-art'), res.sticker.rows);
      $('sticker-preview-dims').textContent =
        `${state.stickerDraft.fileName} · ${res.sticker.width}x${res.sticker.height} (${res.sticker.mode})`;
      $('btn-sticker-send').disabled = false;
    } catch (err) {
      showToast(err.message, true);
    }
  }

  async function loadImageIntoStickerModal(file) {
    try {
      const dataB64 = await imageFileToPngBase64(file);
      state.stickerDraft = {
        fileName: file.name || `colada_${Date.now()}.png`,
        dataB64,
        sticker: null,
      };
      $('sticker-file-name').textContent = state.stickerDraft.fileName;
      openModal('modal-sticker');
      await refreshStickerPreview();
    } catch (err) {
      showToast(`Erro ao decodificar imagem: ${err.message}`, true);
    }
  }

  $('btn-sticker-pick').addEventListener('click', () => elHiddenSticker.click());
  $('select-sticker-mode').addEventListener('change', () => void refreshStickerPreview());
  $('range-sticker-width').addEventListener('input', () => {
    $('sticker-width-val').textContent = $('range-sticker-width').value;
  });
  $('range-sticker-width').addEventListener('change', () => void refreshStickerPreview());

  elHiddenSticker.addEventListener('change', (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (file) void loadImageIntoStickerModal(file);
  });

  $('btn-sticker-send').addEventListener('click', async () => {
    if (!state.stickerDraft?.dataB64) return;
    const mode = $('select-sticker-mode').value;
    const width = Number.parseInt($('range-sticker-width').value, 10) || 42;
    const prof = getActiveDeviceProfile();
    try {
      if (state.snapshot?.connection?.connected && MY_DEVICE_TYPE === 'pc') {
        await apiPost('/api/sticker/send', {
          fileName: state.stickerDraft.fileName,
          dataB64: state.stickerDraft.dataB64,
          mode,
          width,
        });
        showToast('Figurinha ASCII colorida enviada via E2EE.');
      } else {
        await apiPost('/api/wifi/sticker', {
          clientId: MY_CLIENT_ID,
          senderNick: prof.nick,
          senderAvatar: prof.avatar,
          senderColor: prof.color,
          senderBadge: prof.badge,
          deviceType: MY_DEVICE_TYPE,
          fileName: state.stickerDraft.fileName,
          dataB64: state.stickerDraft.dataB64,
          mode,
          width,
        });
        showToast('Figurinha ASCII colorida enviada na rede Wi-Fi.');
      }
      closeAllModals();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // ================= ENCRYPTED & WI-FI FILE UPLOAD (PC <-> CELULAR) =================
  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado'));
      reader.readAsDataURL(file);
    });
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  const MAX_WIFI_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB

  function appendWifiFileMessage(fileInfo) {
    if (!fileInfo || (fileInfo.id && state.seenWifiFileIds.has(fileInfo.id))) return;
    if (fileInfo.id) state.seenWifiFileIds.add(fileInfo.id);
    hideWelcomeIfNeeded();
    const isSelf = fileInfo.senderClientId === MY_CLIENT_ID;
    const row = document.createElement('div');
    row.className = `msg-row${isSelf ? ' msg-row--self' : ''}`;

    const card = document.createElement('article');
    card.className = 'msg-card msg-card--wifi-file';

    const head = document.createElement('div');
    head.className = 'msg-card__head';
    const av = document.createElement('span');
    av.className = 'msg-avatar';
    av.textContent = fileInfo.deviceType === 'mobile' ? '📱' : '💻';
    const nick = document.createElement('span');
    nick.className = 'msg-nick nick-cyan';
    nick.textContent = fileInfo.senderNick;
    const tag = document.createElement('span');
    tag.className = 'msg-lock';
    tag.textContent = fileInfo.isImage ? 'IMAGEM WI-FI' : 'ARQUIVO WI-FI';
    const time = document.createElement('span');
    time.className = 'msg-time mono';
    time.textContent = formatTime(fileInfo.uploadedAt);
    head.append(av, nick, tag, time);

    card.appendChild(head);

    // Inline image preview when the shared file is an image
    const isImg = Boolean(fileInfo.isImage || (fileInfo.mimeType || '').startsWith('image/'));
    if (isImg) {
      const previewSrc = fileInfo.previewUrl || `${fileInfo.downloadUrl}?inline=1`;
      const previewWrap = document.createElement('a');
      previewWrap.className = 'wifi-file-preview-wrap';
      previewWrap.href = fileInfo.downloadUrl;
      previewWrap.setAttribute('download', fileInfo.fileName);
      previewWrap.title = `Clique para baixar ${fileInfo.fileName}`;

      const img = document.createElement('img');
      img.className = 'wifi-file-preview';
      img.src = previewSrc;
      img.alt = fileInfo.fileName;
      img.loading = 'lazy';
      previewWrap.appendChild(img);
      card.appendChild(previewWrap);
    }

    const body = document.createElement('div');
    body.className = 'wifi-file-msg-body';

    const meta = document.createElement('div');
    meta.className = 'wifi-file-msg-meta';
    const nameEl = document.createElement('strong');
    nameEl.textContent = fileInfo.fileName;
    const infoEl = document.createElement('small');
    infoEl.className = 'mono';
    infoEl.textContent = `${formatBytes(fileInfo.sizeBytes)} · SHA-256: ${String(fileInfo.sha256 || '').slice(0, 14)}...`;
    meta.append(nameEl, infoEl);

    const dlBtn = document.createElement('a');
    dlBtn.className = 'btn btn--primary btn--sm';
    dlBtn.href = fileInfo.downloadUrl;
    dlBtn.setAttribute('download', fileInfo.fileName);
    dlBtn.textContent = '⇩ Baixar';

    body.append(meta, dlBtn);
    card.appendChild(body);
    row.appendChild(card);
    elFeed.appendChild(row);
    scrollToBottom();
  }

  function renderWifiFilesPanel(files) {
    state.wifiFiles = Array.isArray(files) ? files : [];
    const badge = $('side-wifi-files-badge');
    if (badge) badge.textContent = String(state.wifiFiles.length);
    const mobBadge = $('mob-files-badge');
    if (mobBadge) {
      mobBadge.textContent = String(state.wifiFiles.length);
      mobBadge.classList.toggle('is-hidden', state.wifiFiles.length === 0);
    }

    const list = $('wifi-files-list');
    if (!list) return;
    list.innerHTML = '';

    if (state.wifiFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'wifi-files-empty mono';
      empty.textContent = 'Nenhum arquivo compartilhado na rede Wi-Fi ainda. Clique em "⇧ Enviar Arquivo" acima para transferir até 25 MB entre PC e Celular.';
      list.appendChild(empty);
      return;
    }

    for (const f of state.wifiFiles) {
      const row = document.createElement('div');
      row.className = 'wifi-file-row';

      const leftWrap = document.createElement('div');
      leftWrap.className = 'wifi-file-row__left';

      const isImg = Boolean(f.isImage || (f.mimeType || '').startsWith('image/'));
      if (isImg) {
        const thumb = document.createElement('img');
        thumb.className = 'wifi-file-thumb';
        thumb.src = f.previewUrl || `${f.downloadUrl}?inline=1`;
        thumb.alt = f.fileName;
        thumb.loading = 'lazy';
        leftWrap.appendChild(thumb);
      }

      const info = document.createElement('div');
      info.className = 'wifi-file-row__info';
      const title = document.createElement('strong');
      title.textContent = f.fileName;
      const sub = document.createElement('small');
      sub.className = 'mono';
      sub.textContent = `${f.deviceType === 'mobile' ? '📱' : '💻'} ${f.senderNick} · ${formatBytes(f.sizeBytes)} · ${formatTime(f.uploadedAt)}`;
      info.append(title, sub);
      leftWrap.appendChild(info);

      const actions = document.createElement('div');
      actions.className = 'wifi-file-row__actions';

      const dl = document.createElement('a');
      dl.className = 'btn btn--primary btn--sm';
      dl.href = f.downloadUrl;
      dl.setAttribute('download', f.fileName);
      dl.textContent = '⇩ Baixar';

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn--danger btn--sm';
      del.textContent = '×';
      del.title = 'Remover da lista Wi-Fi';
      del.addEventListener('click', async () => {
        try {
          const res = await fetch(`/api/wifi/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' });
          const data = await res.json();
          if (res.ok && data.ok) {
            renderWifiFilesPanel(data.files);
          }
        } catch {}
      });

      actions.append(dl, del);
      row.append(leftWrap, actions);
      list.appendChild(row);
    }
  }

  async function sendEncryptedFile(file) {
    if (!file) return;
    if (file.size > MAX_WIFI_UPLOAD_BYTES) {
      showToast(`Arquivo muito grande (${formatBytes(file.size)}). Limite máximo: 25 MB.`, true);
      return;
    }

    const prof = getActiveDeviceProfile();
    elProgressBanner.classList.remove('is-hidden');
    elProgressLabel.textContent = `Enviando Wi-Fi: ${file.name} (${formatBytes(file.size)})`;
    elProgressPct.textContent = '...';
    elProgressFill.style.width = '45%';

    try {
      // Raw binary upload directly to POST /api/wifi/files (supports up to 25 MB without base64 bloat)
      const res = await fetch('/api/wifi/files', {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-File-Mime': encodeURIComponent(file.type || 'application/octet-stream'),
          'X-Sender-Nick': encodeURIComponent(prof.nick),
          'X-Client-Id': encodeURIComponent(MY_CLIENT_ID),
          'X-Device-Type': encodeURIComponent(MY_DEVICE_TYPE),
        },
        body: file,
      });
      const wifiRes = await res.json();
      if (!res.ok || !wifiRes.ok) {
        throw new Error(wifiRes.error || `Erro HTTP ${res.status} ao enviar arquivo`);
      }

      elProgressPct.textContent = '100%';
      elProgressFill.style.width = '100%';
      setTimeout(() => elProgressBanner.classList.add('is-hidden'), 900);

      if (wifiRes.files) renderWifiFilesPanel(wifiRes.files);
      if (wifiRes.file) appendWifiFileMessage(wifiRes.file);

      // Also transmit over active TCP / P2P E2EE session when connected (up to 15 MB)
      if (state.snapshot?.connection?.connected && file.size <= 15 * 1024 * 1024) {
        const dataB64 = await fileToBase64(file);
        await apiPost('/api/file/send', {
          fileName: file.name,
          dataB64,
        });
        showToast(`Arquivo "${file.name}" enviado (E2EE TCP + Wi-Fi Download).`);
      } else {
        showToast(`Arquivo "${file.name}" enviado para todos os dispositivos Wi-Fi!`);
      }
    } catch (err) {
      elProgressBanner.classList.add('is-hidden');
      showToast(err.message, true);
    }
  }

  elHiddenFile.addEventListener('change', (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (file) void sendEncryptedFile(file);
  });

  $('btn-wifi-upload-pick')?.addEventListener('click', () => elHiddenFile.click());

  // ================= DRAG & DROP + CTRL+V PASTE =================
  let dragDepth = 0;

  elDropzone.addEventListener('dragenter', (ev) => {
    ev.preventDefault();
    dragDepth += 1;
    elDropOverlay.classList.remove('is-hidden');
  });

  elDropzone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
  });

  elDropzone.addEventListener('dragleave', (ev) => {
    ev.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) elDropOverlay.classList.add('is-hidden');
  });

  elDropzone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    elDropOverlay.classList.add('is-hidden');
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    if (file.type.startsWith('image/')) {
      void loadImageIntoStickerModal(file);
    } else {
      void sendEncryptedFile(file);
    }
  });

  document.addEventListener('paste', (ev) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          ev.preventDefault();
          void loadImageIntoStickerModal(file);
          return;
        }
      }
    }
  });

  // ================= WI-FI PRESENCE SYNC =================
  async function syncWifiPresence() {
    const prof = getActiveDeviceProfile();
    try {
      const res = await apiPost('/api/wifi/presence', {
        clientId: MY_CLIENT_ID,
        nick: prof.nick,
        avatar: prof.avatar,
        color: prof.color,
        badge: prof.badge,
        deviceType: MY_DEVICE_TYPE,
      });
      if (res.peers) {
        state.wifiPeers = res.peers;
        window.CyberdeckOS?.bus?.emit('wifi:peers', res.peers);
        if (state.snapshot) applySnapshot(state.snapshot);
      }
    } catch {}
  }

  // ================= COMPOSER (CHAT + WI-FI BRIDGE + TERMINAL COMMANDS) =================
  elComposerForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const raw = elComposerInput.value.trim();
    if (!raw) return;
    elComposerInput.value = '';

    if (raw === '/clear' || raw === '/limpar') {
      clearVisualFeed();
      return;
    }

    // Handle /nick locally on mobile/secondary devices too so each device keeps its own nick
    if (raw.startsWith('/nick ') && MY_DEVICE_TYPE === 'mobile') {
      const nextNick = raw.slice(6).trim().slice(0, 20);
      if (nextNick) {
        const cur = getActiveDeviceProfile();
        state.localProfile = { ...cur, nick: nextNick };
        persistProfile(state.localProfile);
        await syncWifiPresence();
        if (state.snapshot) applySnapshot(state.snapshot);
        appendSystemMessage('info', `[*] Apelido deste dispositivo atualizado para ${nextNick}.`, new Date().toISOString());
        return;
      }
    }

    const isSlashCmd = raw.startsWith('/');
    const tcpConnected = Boolean(state.snapshot?.connection?.connected);
    const prof = getActiveDeviceProfile();
    const sameAsHostTcpNick =
      tcpConnected && state.snapshot?.profile?.nick === prof.nick && MY_DEVICE_TYPE === 'pc';

    try {
      if (isSlashCmd || sameAsHostTcpNick) {
        const res = await apiPost('/api/command', { input: raw });
        if (res.snapshot) {
          if (isSlashCmd && MY_DEVICE_TYPE === 'pc') {
            state.localProfile = { ...res.snapshot.profile };
            persistProfile(state.localProfile);
            void syncWifiPresence();
          }
          applySnapshot(res.snapshot);
        }
      } else {
        // Direct real-time Wi-Fi multi-device chat (PC <-> Celular with distinct nicknames)
        await apiPost('/api/wifi/chat', {
          clientId: MY_CLIENT_ID,
          senderNick: prof.nick,
          senderAvatar: prof.avatar,
          senderColor: prof.color,
          senderBadge: prof.badge,
          deviceType: MY_DEVICE_TYPE,
          body: raw,
        });
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });

  function clearVisualFeed() {
    elFeed.innerHTML = '';
    appendSystemMessage('info', 'Histórico visual do terminal limpo.', new Date().toISOString());
  }

  // ================= BUTTON WIRING (HEADER + WELCOME + RIGHT SIDEBAR) =================
  $('hdr-conn-chip').addEventListener('click', () => openModal('modal-connection'));
  $('hdr-crypto-chip').addEventListener('click', () => openModal('modal-crypto'));
  $('hdr-profile-chip').addEventListener('click', () => openModal('modal-profile'));

  $('welcome-btn-connect').addEventListener('click', () => openModal('modal-connection'));
  $('welcome-btn-profile').addEventListener('click', () => openModal('modal-profile'));
  $('welcome-btn-sticker').addEventListener('click', () => openModal('modal-sticker'));

  $('side-btn-connection').addEventListener('click', () => openModal('modal-connection'));
  $('side-btn-profile').addEventListener('click', () => openModal('modal-profile'));
  $('side-btn-users').addEventListener('click', () => openModal('modal-users'));
  $('side-btn-crypto').addEventListener('click', () => openModal('modal-crypto'));
  $('side-btn-clear').addEventListener('click', clearVisualFeed);
  $('side-btn-send-file').addEventListener('click', () => elHiddenFile.click());
  $('side-btn-send-sticker').addEventListener('click', () => openModal('modal-sticker'));
  $('btn-composer-file').addEventListener('click', () => elHiddenFile.click());
  $('btn-composer-sticker').addEventListener('click', () => openModal('modal-sticker'));

  $('side-btn-toggle-conn').addEventListener('click', async () => {
    if (state.snapshot?.connection?.connected) {
      try {
        const res = await apiPost('/api/disconnect', {});
        applySnapshot(res.snapshot);
        showToast('Desconectado.');
      } catch (err) {
        showToast(err.message, true);
      }
    } else {
      openModal('modal-connection');
    }
  });

  $('side-btn-copy-endpoint').addEventListener('click', () => {
    const ep = state.snapshot?.connection?.connected
      ? state.snapshot.connection.displayEndpoint
      : `${$('input-conn-host').value}:${$('input-conn-port').value}`;
    navigator.clipboard?.writeText(ep).then(
      () => showToast(`Endpoint copiado: ${ep}`),
      () => showToast(`Endpoint: ${ep}`),
    );
  });

  // ================= SSE STREAM INITIALIZATION =================
  function renderWifiChatMessage(msg) {
    if (!msg || (msg.id && state.seenWifiMsgIds.has(msg.id))) return;
    if (msg.id) state.seenWifiMsgIds.add(msg.id);
    appendChatMessage({
      isSelf: msg.clientId === MY_CLIENT_ID,
      scope: 'public',
      senderNick: msg.senderNick,
      senderAvatar: msg.senderAvatar,
      senderColor: msg.senderColor,
      senderBadge: msg.senderBadge || (msg.deviceType === 'mobile' ? 'CEL' : 'PC'),
      encrypted: true,
      e2eeTag: msg.deviceType === 'mobile' ? 'WI-FI 📱' : 'WI-FI 💻',
      body: msg.body,
      timestamp: msg.timestamp,
    });
  }

  function connectEventStream() {
    if (state.eventSource) {
      try {
        state.eventSource.close();
      } catch {}
    }
    const es = new EventSource(`/api/events?clientId=${encodeURIComponent(MY_CLIENT_ID)}`);
    state.eventSource = es;

    es.onmessage = (msgEv) => {
      try {
        const ev = JSON.parse(msgEv.data);
        switch (ev.type) {
          case 'state_snapshot':
            applySnapshot(ev.snapshot);
            break;
          case 'wifi_state':
            state.wifiPeers = Array.isArray(ev.peers) ? ev.peers : [];
            window.CyberdeckOS?.bus?.emit('wifi:peers', state.wifiPeers);
            renderWifiFilesPanel(ev.files || []);
            if (Array.isArray(ev.messages)) {
              for (const m of ev.messages) renderWifiChatMessage(m);
            }
            if (Array.isArray(ev.files) && ev.files.length > 0) {
              // Render previously uploaded Wi-Fi files chronologically in Comms
              const chrono = [...ev.files].reverse();
              for (const f of chrono) appendWifiFileMessage(f);
            }
            if (ev.ecosimSync) {
              window.CyberdeckOS?.bus?.emit('ecosim:remote-sync', ev.ecosimSync);
            }
            if (state.snapshot) applySnapshot(state.snapshot);
            break;
          case 'wifi_peers':
            state.wifiPeers = Array.isArray(ev.peers) ? ev.peers : [];
            window.CyberdeckOS?.bus?.emit('wifi:peers', state.wifiPeers);
            if (state.snapshot) applySnapshot(state.snapshot);
            break;
          case 'wifi_chat':
            if (ev.peers) {
              state.wifiPeers = ev.peers;
              window.CyberdeckOS?.bus?.emit('wifi:peers', ev.peers);
            }
            renderWifiChatMessage(ev.message);
            break;
          case 'wifi_sticker':
            appendAsciiSticker({
              ...ev,
              isSelf: ev.clientId === MY_CLIENT_ID,
            });
            break;
          case 'wifi_file':
            if (ev.files) renderWifiFilesPanel(ev.files);
            if (ev.file) appendWifiFileMessage(ev.file);
            break;
          case 'wifi_files_updated':
            renderWifiFilesPanel(ev.files || []);
            break;
          case 'ecosim_event':
            if (ev.event) {
              window.CyberdeckOS?.bus?.emit('ecosim:remote', ev.event);
            }
            break;
          case 'assistant_ui_command':
            if (ev.command) {
              window.CyberdeckOS?.bus?.emit('assistant:ui-command', ev.command);
            }
            break;
          case 'chat':
            appendChatMessage(ev);
            break;
          case 'ascii_sticker':
            appendAsciiSticker(ev);
            break;
          case 'system':
            appendSystemMessage(ev.level, ev.message, ev.timestamp);
            break;
          case 'file_progress': {
            const p = ev.progress;
            elProgressBanner.classList.remove('is-hidden');
            elProgressLabel.textContent = `${p.direction === 'send' ? 'Enviando' : 'Recebendo'} E2EE: ${p.fileName}`;
            elProgressPct.textContent = `${p.percent}%`;
            elProgressFill.style.width = `${p.percent}%`;
            if (p.percent >= 100) {
              setTimeout(() => elProgressBanner.classList.add('is-hidden'), 1200);
            }
            break;
          }
          case 'file_received':
            elProgressBanner.classList.add('is-hidden');
            appendSystemMessage(
              'info',
              `[ARQUIVO E2EE VERIFICADO SHA-256] "${ev.fileName}" de ${ev.senderNick} salvo em ${ev.savedPath}`,
              new Date().toISOString(),
            );
            break;
          case 'disconnected':
            appendSystemMessage('warn', `Conexão encerrada (${ev.reason}).`, new Date().toISOString());
            break;
        }
      } catch {}
    };
  }

  // Resync Wi-Fi chat, files & EcoSim when a smartphone wakes up or returns to tab
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      void syncWifiPresence();
      const res = await fetch('/api/wifi/state');
      const data = await res.json();
      if (res.ok && data.ok) {
        if (Array.isArray(data.peers)) {
          state.wifiPeers = data.peers;
          window.CyberdeckOS?.bus?.emit('wifi:peers', data.peers);
        }
        if (Array.isArray(data.files)) {
          renderWifiFilesPanel(data.files);
          for (const f of [...data.files].reverse()) appendWifiFileMessage(f);
        }
        if (Array.isArray(data.messages)) {
          for (const m of data.messages) renderWifiChatMessage(m);
        }
        if (data.ecosimSync) {
          window.CyberdeckOS?.bus?.emit('ecosim:remote-sync', data.ecosimSync);
        }
      }
    } catch {}
  });

  async function bootstrap() {
    syncThemeButton();
    selectConnectionMode('server');
    renderSavedShortcuts();

    // Restore per-device profile first so mobile & PC keep distinct nicknames
    const storedProfile = loadStoredProfile();
    if (storedProfile && storedProfile.nick) {
      state.localProfile = { ...storedProfile };
    } else if (MY_DEVICE_TYPE === 'mobile') {
      state.localProfile = getActiveDeviceProfile();
    }

    // Hydrate initial PQC fingerprint & state immediately
    try {
      const res = await fetch('/api/state');
      const data = await res.json();
      if (data?.ok && data.snapshot) {
        if (!state.localProfile && MY_DEVICE_TYPE === 'pc') {
          state.localProfile = { ...data.snapshot.profile };
        }
        applySnapshot(data.snapshot);
      }
    } catch {}

    connectEventStream();

    if (storedProfile && storedProfile.nick && MY_DEVICE_TYPE === 'pc') {
      try {
        const res = await apiPost('/api/profile', storedProfile);
        state.localProfile = { ...res.profile };
        applySnapshot(res.snapshot);
      } catch {}
    }

    // Register presence on Wi-Fi Bridge & keep alive
    await syncWifiPresence();
    setInterval(() => void syncWifiPresence(), 20000);

    window.CyberdeckOS?.bus?.on('wifi:request-peers', () => {
      window.CyberdeckOS?.bus?.emit('wifi:peers', state.wifiPeers);
    });
    window.CyberdeckOS?.bus?.on('wifi:refresh-files', async () => {
      try {
        const res = await fetch('/api/wifi/files');
        const data = await res.json();
        if (data?.ok && Array.isArray(data.files)) {
          renderWifiFilesPanel(data.files);
        }
      } catch {}
    });
  }

  void bootstrap();
})();
