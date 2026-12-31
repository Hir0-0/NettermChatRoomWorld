/**
 * Cyberdeck OS Native App: CyberBrowser (Remote Headless Chromium + VPN/Proxy + Privacy Blocker)
 *
 * PC-focused privacy browser streaming real headless Chromium sessions from the OS server:
 *  - Up to 5 simultaneous ephemeral RAM-only sessions (zero host cookies/history)
 *  - Interactive live frame SSE stream + click / wheel / keyboard input relay
 *  - "Nova Identidade" button (destroys cookies/session & rotates hardened User-Agent)
 *  - VPN / Proxy panel (Direct, Cloudflare WARP :40000, Tor :9050, Custom SOCKS5/HTTP) + Exit IP indicator
 *  - Tracker Blocker + UA toggle right in the toolbar
 *  - Internal OS Bookmarks & Internal OS Downloads (never touching Windows Downloads)
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    root: null,
    status: null,
    sessions: [],
    activeSessionId: null,
    bookmarks: [],
    downloads: [],
    sse: null,
    drawerMode: null, // null | 'proxy' | 'downloads'
    busy: false,
  };

  function showToast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isErr ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function apiJson(url, method, body) {
    const res = await fetch(url, {
      method: method || 'GET',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'Resposta inválida' }));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function getActiveSession() {
    return st.sessions.find((s) => s.id === st.activeSessionId) || null;
  }

  function disconnectFrameStream() {
    if (st.sse) {
      try {
        st.sse.close();
      } catch {}
      st.sse = null;
    }
  }

  function connectFrameStream(sessionId) {
    disconnectFrameStream();
    if (!sessionId) return;
    const es = new EventSource(`/api/browser/sessions/${encodeURIComponent(sessionId)}/stream`);
    st.sse = es;
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'browser_frame' && msg.frame && msg.frame.sessionId === st.activeSessionId) {
          renderFrame(msg.frame);
        } else if (msg.type === 'browser_session' && msg.session) {
          upsertSession(msg.session);
          renderToolbarAndTabs();
        } else if (msg.type === 'browser_download') {
          void refreshDownloads();
          showToast(`⬇ Download salvo no OS: ${msg.download.fileName}`);
        }
      } catch {}
    };
  }

  function upsertSession(session) {
    const idx = st.sessions.findIndex((s) => s.id === session.id);
    if (idx !== -1) st.sessions[idx] = session;
    else st.sessions.push(session);
  }

  function renderFrame(frame) {
    if (!st.root || !frame?.dataB64) return;
    const img = st.root.querySelector('#cbr-frame-img');
    const empty = st.root.querySelector('#cbr-empty');
    if (img) {
      img.src = `data:image/jpeg;base64,${frame.dataB64}`;
      img.dataset.vpW = String(frame.width || 1200);
      img.dataset.vpH = String(frame.height || 720);
      img.classList.remove('is-hidden');
    }
    empty?.classList.add('is-hidden');

    const urlInput = st.root.querySelector('#cbr-url-input');
    if (urlInput && document.activeElement !== urlInput && frame.url) {
      urlInput.value = frame.url;
    }
  }

  async function refreshAllState() {
    try {
      const data = await apiJson('/api/browser/status', 'GET');
      st.status = data.status;
      st.sessions = data.sessions || [];
      st.bookmarks = data.bookmarks || [];
      st.downloads = data.downloads || [];

      if (st.activeSessionId && !st.sessions.some((s) => s.id === st.activeSessionId)) {
        st.activeSessionId = st.sessions[0]?.id || null;
      } else if (!st.activeSessionId && st.sessions[0]) {
        st.activeSessionId = st.sessions[0].id;
      }

      renderToolbarAndTabs();
      renderBookmarks();
      renderDrawer();

      if (st.activeSessionId) {
        connectFrameStream(st.activeSessionId);
      } else {
        disconnectFrameStream();
      }
    } catch (err) {
      showToast(err.message || 'Erro ao consultar CyberBrowser.', true);
    }
  }

  async function refreshDownloads() {
    try {
      const data = await apiJson('/api/browser/downloads', 'GET');
      st.downloads = data.downloads || [];
      renderToolbarAndTabs();
      if (st.drawerMode === 'downloads') renderDrawer();
    } catch {}
  }

  async function openNewSession(initialUrl) {
    if (st.busy) return;
    st.busy = true;
    try {
      const data = await apiJson('/api/browser/sessions', 'POST', {
        url: initialUrl || 'https://duckduckgo.com/',
        trackerBlockEnabled: true,
      });
      st.sessions = data.sessions || [];
      st.status = data.status || st.status;
      st.activeSessionId = data.session.id;
      renderToolbarAndTabs();
      connectFrameStream(st.activeSessionId);
      showToast('Nova sessão efêmera (RAM) iniciada.');
    } catch (err) {
      showToast(err.message || 'Falha ao abrir sessão do CyberBrowser.', true);
    } finally {
      st.busy = false;
    }
  }

  async function closeSession(sessionId) {
    try {
      const data = await apiJson(`/api/browser/sessions/${encodeURIComponent(sessionId)}`, 'DELETE');
      st.sessions = data.sessions || [];
      st.status = data.status || st.status;
      if (st.activeSessionId === sessionId) {
        st.activeSessionId = st.sessions[0]?.id || null;
        if (st.activeSessionId) connectFrameStream(st.activeSessionId);
        else disconnectFrameStream();
      }
      renderToolbarAndTabs();
    } catch (err) {
      showToast(err.message || 'Erro ao fechar sessão.', true);
    }
  }

  async function navigateActive(url) {
    if (!st.activeSessionId) {
      await openNewSession(url);
      return;
    }
    try {
      const data = await apiJson(
        `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/navigate`,
        'POST',
        { url },
      );
      upsertSession(data.session);
      renderToolbarAndTabs();
    } catch (err) {
      showToast(err.message || 'Falha ao navegar.', true);
    }
  }

  async function sendSessionInput(payload) {
    if (!st.activeSessionId) return;
    try {
      const data = await apiJson(
        `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/input`,
        'POST',
        payload,
      );
      if (data.frame) renderFrame(data.frame);
    } catch {}
  }

  function renderToolbarAndTabs() {
    if (!st.root) return;
    const active = getActiveSession();
    const maxSess = st.status?.maxSessions || 5;

    // Tabs strip
    const tabsEl = st.root.querySelector('#cbr-tabstrip');
    if (tabsEl) {
      const tabsHtml = st.sessions
        .map(
          (s, idx) => `
          <div class="cbr-tab${s.id === st.activeSessionId ? ' is-active' : ''}" data-select-sess="${s.id}">
            <span class="cbr-tab__title">🔒 ${escapeHtml(s.title || `Sessão ${idx + 1}`)}</span>
            <button type="button" class="cbr-tab__close" data-close-sess="${s.id}" title="Destruir sessão RAM">×</button>
          </div>
        `,
        )
        .join('');
      tabsEl.innerHTML = `
        ${tabsHtml}
        <button type="button" class="cbr-tab-new" id="cbr-btn-new-tab" ${st.sessions.length >= maxSess ? 'disabled' : ''}>
          + Nova Sessão (${st.sessions.length}/${maxSess})
        </button>
      `;

      tabsEl.querySelectorAll('[data-select-sess]').forEach((el) => {
        el.addEventListener('click', (ev) => {
          if (ev.target.closest('[data-close-sess]')) return;
          st.activeSessionId = el.dataset.selectSess;
          renderToolbarAndTabs();
          connectFrameStream(st.activeSessionId);
        });
      });

      tabsEl.querySelectorAll('[data-close-sess]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void closeSession(btn.dataset.closeSess);
        });
      });

      tabsEl.querySelector('#cbr-btn-new-tab')?.addEventListener('click', () => {
        void openNewSession();
      });
    }

    // Navigation & Privacy controls
    const urlInput = st.root.querySelector('#cbr-url-input');
    if (urlInput && active && document.activeElement !== urlInput) {
      urlInput.value = active.url || '';
    }

    const backBtn = st.root.querySelector('#cbr-btn-back');
    const fwdBtn = st.root.querySelector('#cbr-btn-fwd');
    if (backBtn) backBtn.disabled = !active || !active.canGoBack;
    if (fwdBtn) fwdBtn.disabled = !active || !active.canGoForward;

    const blockerBtn = st.root.querySelector('#cbr-btn-blocker');
    if (blockerBtn) {
      const on = active ? active.trackerBlockEnabled : true;
      const blocked = active?.blockedCount || 0;
      const stripped = active?.strippedParamsCount || 0;
      const totalClean = blocked + stripped;
      blockerBtn.textContent = on
        ? `🛡 LIMPA: ON${totalClean > 0 ? ` (${totalClean})` : ''}`
        : '🛡 LIMPA: OFF';
      blockerBtn.classList.toggle('is-warn', !on);
    }

    const fpBtn = st.root.querySelector('#cbr-btn-fp');
    if (fpBtn) {
      const fpOn = active ? active.antiFingerprintEnabled !== false : true;
      fpBtn.textContent = fpOn ? '🧬 ANTI-FP: ON' : '🧬 ANTI-FP: OFF';
      fpBtn.classList.toggle('is-warn', !fpOn);
    }

    const vpnBtn = st.root.querySelector('#cbr-btn-vpn');
    const proxy = st.status?.proxy;
    if (vpnBtn && proxy) {
      const modeTag = proxy.killSwitchTripped
        ? 'KILL-SWITCH'
        : proxy.proxyActive
        ? `${proxy.mode.toUpperCase()}${proxy.killSwitchEnabled ? '🔒' : ''}`
        : proxy.fallbackActive
        ? 'FALLBACK'
        : 'DIRETO';
      vpnBtn.textContent = `🌐 ${modeTag} · IP: ${proxy.exitIp || '...'}`;
      vpnBtn.classList.toggle('is-danger', Boolean(proxy.killSwitchTripped));
      vpnBtn.classList.toggle('is-warn', !proxy.killSwitchTripped && Boolean(proxy.fallbackActive));
      vpnBtn.classList.toggle('is-cyan', !proxy.killSwitchTripped && !proxy.fallbackActive);
    }

    const dlBtn = st.root.querySelector('#cbr-btn-downloads');
    if (dlBtn) {
      dlBtn.textContent = `⬇ Downloads (${st.downloads.length})`;
    }

    // Show empty state if no active session
    const img = st.root.querySelector('#cbr-frame-img');
    const empty = st.root.querySelector('#cbr-empty');
    if (!active) {
      img?.classList.add('is-hidden');
      empty?.classList.remove('is-hidden');
    }

    // Status bar
    const statusLeft = st.root.querySelector('#cbr-status-left');
    const statusRight = st.root.querySelector('#cbr-status-right');
    if (statusLeft) {
      const rulesCount = st.status?.blockRuleCount || 0;
      statusLeft.textContent = active
        ? `ID RAM: ${active.identityNonce} · Bloqueios: ${active.blockedCount || 0} ads/trackers · URLs limpas: ${active.strippedParamsCount || 0} params`
        : st.status?.available
        ? `Chromium Headless CDP pronto · ${rulesCount} regras Internet Limpa · 100% RAM`
        : 'Chromium/Edge não detectado — defina CYBERBROWSER_CHROME_PATH';
    }
    if (statusRight) {
      const dnsTag = proxy?.dnsStatus ? ` · DNS: ${proxy.dnsStatus}` : '';
      statusRight.textContent = `${proxy?.statusMessage || 'Privacidade efêmera ativa'}${dnsTag}`;
    }
  }

  function renderBookmarks() {
    const bar = st.root?.querySelector('#cbr-bookmarks');
    if (!bar) return;
    if (st.bookmarks.length === 0) {
      bar.innerHTML = '<span style="color:#8ea696">Favoritos internos do OS (vazio — clique em ★ para salvar)</span>';
      return;
    }
    bar.innerHTML = st.bookmarks
      .map(
        (b) => `
        <span class="cbr-bm-chip">
          <button type="button" data-open-bm="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">★ ${escapeHtml(b.title)}</button>
          <button type="button" data-del-bm="${escapeHtml(b.id)}" title="Remover favorito">×</button>
        </span>
      `,
      )
      .join('');

    bar.querySelectorAll('[data-open-bm]').forEach((btn) => {
      btn.addEventListener('click', () => void navigateActive(btn.dataset.openBm));
    });

    bar.querySelectorAll('[data-del-bm]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const data = await apiJson(
            `/api/browser/bookmarks/${encodeURIComponent(btn.dataset.delBm)}`,
            'DELETE',
          );
          st.bookmarks = data.bookmarks || [];
          renderBookmarks();
        } catch (err) {
          showToast(err.message || 'Erro ao remover favorito.', true);
        }
      });
    });
  }

  function renderDrawer() {
    const drawer = st.root?.querySelector('#cbr-drawer');
    if (!drawer) return;
    if (!st.drawerMode) {
      drawer.classList.add('is-hidden');
      drawer.innerHTML = '';
      return;
    }
    drawer.classList.remove('is-hidden');

    if (st.drawerMode === 'proxy') {
      const proxy = st.status?.proxy || {};
      const active = getActiveSession();
      const hostVpns = Array.isArray(proxy.hostVpnInterfaces) && proxy.hostVpnInterfaces.length > 0
        ? proxy.hostVpnInterfaces.join(', ')
        : 'nenhuma detectada';
      let currentHost = '';
      try {
        if (active?.url && /^https?:\/\//i.test(active.url)) {
          currentHost = new URL(active.url).hostname.replace(/^www\./, '');
        }
      } catch {}
      const allowlisted = Array.isArray(active?.allowlistedDomains) ? active.allowlistedDomains : [];
      const isCurrentAllowlisted = Boolean(currentHost && allowlisted.includes(currentHost));

      drawer.innerHTML = `
        <div class="cbr-drawer__row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <strong style="color:#05aff2">🌐 INTERNET LIMPA // VPN NATIVA, KILL-SWITCH &amp; DNS</strong>
          <span style="color:#94a89a">${escapeHtml(proxy.statusMessage || '')}</span>
        </div>
        <div class="cbr-drawer__row" style="flex-wrap:wrap;gap:6px">
          <button type="button" class="btn btn--sm" data-proxy-preset="direct">Direto</button>
          <button type="button" class="btn btn--sm" data-proxy-preset="wireguard">WireGuard (host / :1080)</button>
          <button type="button" class="btn btn--sm" data-proxy-preset="warp">Cloudflare WARP (:40000)</button>
          <button type="button" class="btn btn--sm" data-proxy-preset="tor">Tor Local (:9050)</button>
          <button type="button" class="btn btn--pqc btn--sm" id="cbr-btn-check-ip">↻ Verificar IP/DNS</button>
        </div>
        <div class="cbr-drawer__row" style="flex-wrap:wrap;gap:8px;align-items:center">
          <input type="text" class="cbr-url-input" id="cbr-custom-proxy" value="${escapeHtml(proxy.configuredProxyUrl || '')}" placeholder="socks5://127.0.0.1:40000 ou http://proxy:8080" />
          <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:#f2e8d5;cursor:pointer">
            <input type="checkbox" id="cbr-killswitch-chk" ${proxy.killSwitchEnabled ? 'checked' : ''} />
            🔒 Kill-Switch (bloquear se VPN cair)
          </label>
          <button type="button" class="btn btn--primary btn--sm" id="cbr-btn-apply-proxy">Aplicar VPN/Proxy</button>
          <button type="button" class="btn btn--sm" id="cbr-btn-close-drawer">Fechar</button>
        </div>
        <div class="cbr-drawer__row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:11px;color:#94a89a">
          <span>Interfaces VPN no host: <strong style="color:#54d930">${escapeHtml(hostVpns)}</strong> · DNS: <strong>${escapeHtml(proxy.dnsStatus || 'Sistema')}</strong> · Regras ativas: <strong>${st.status?.blockRuleCount || 0}</strong></span>
          ${
            currentHost
              ? `<button type="button" class="btn btn--sm" id="cbr-btn-allow-site">${isCurrentAllowlisted ? `🛡 Reativar bloqueio em ${escapeHtml(currentHost)}` : `⚠ Pausar bloqueio só em ${escapeHtml(currentHost)} (RAM)`}</button>`
              : ''
          }
        </div>
      `;

      const isKillSwitchChecked = () => Boolean(drawer.querySelector('#cbr-killswitch-chk')?.checked);
      const applyProxy = async (mode, proxyUrl) => {
        try {
          const data = await apiJson('/api/browser/proxy', 'POST', {
            mode,
            proxyUrl,
            killSwitchEnabled: mode === 'direct' ? false : isKillSwitchChecked(),
          });
          if (st.status) st.status.proxy = data.proxy;
          renderToolbarAndTabs();
          renderDrawer();
          showToast(data.proxy.statusMessage, data.proxy.fallbackActive || data.proxy.killSwitchTripped);
        } catch (err) {
          showToast(err.message || 'Erro ao configurar proxy.', true);
        }
      };

      drawer.querySelectorAll('[data-proxy-preset]').forEach((btn) => {
        btn.addEventListener('click', () => void applyProxy(btn.dataset.proxyPreset));
      });
      drawer.querySelector('#cbr-btn-apply-proxy')?.addEventListener('click', () => {
        const val = drawer.querySelector('#cbr-custom-proxy')?.value?.trim() || '';
        const mode = val ? 'custom' : (proxy.mode || 'direct');
        void applyProxy(mode, val || undefined);
      });
      drawer.querySelector('#cbr-btn-allow-site')?.addEventListener('click', async () => {
        if (!st.activeSessionId || !currentHost) return;
        try {
          const data = await apiJson(
            `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/allowlist`,
            'POST',
            { domain: currentHost },
          );
          upsertSession(data.session);
          renderToolbarAndTabs();
          renderDrawer();
          showToast(`Exceção RAM atualizada para ${currentHost}. Recarregue a página se necessário.`);
        } catch (err) {
          showToast(err.message || 'Erro ao atualizar exceção.', true);
        }
      });
      drawer.querySelector('#cbr-btn-check-ip')?.addEventListener('click', async () => {
        try {
          const data = await apiJson('/api/browser/exit-ip', 'POST', {});
          if (st.status) st.status.proxy = data.proxy;
          renderToolbarAndTabs();
          renderDrawer();
          showToast(`IP de saída: ${data.proxy.exitIp}`);
        } catch {}
      });
      drawer.querySelector('#cbr-btn-close-drawer')?.addEventListener('click', () => {
        st.drawerMode = null;
        renderDrawer();
      });
      return;
    }

    if (st.drawerMode === 'downloads') {
      const listHtml =
        st.downloads.length === 0
          ? '<div style="color:#8ea696">Nenhum arquivo baixado ainda. Downloads ficam salvos apenas no storage interno do OS.</div>'
          : st.downloads
              .map(
                (d) => `
              <div class="cbr-dl-item">
                <span>📄 ${escapeHtml(d.fileName)} <small style="color:#8ea696">(${formatBytes(d.sizeBytes)})</small></span>
                <a class="btn btn--sm" href="/api/browser/downloads/${encodeURIComponent(d.fileName)}" download="${escapeHtml(d.fileName)}">⬇ Baixar</a>
              </div>
            `,
              )
              .join('');

      drawer.innerHTML = `
        <div class="cbr-drawer__row" style="justify-content:space-between">
          <strong style="color:#54d930">⬇ DOWNLOADS INTERNOS DO WEB OS</strong>
          <div>
            <button type="button" class="btn btn--sm" id="cbr-btn-ref-dl">↻ Atualizar</button>
            <button type="button" class="btn btn--sm" id="cbr-btn-close-drawer">Fechar</button>
          </div>
        </div>
        <div class="cbr-dl-list">${listHtml}</div>
      `;

      drawer.querySelector('#cbr-btn-ref-dl')?.addEventListener('click', () => void refreshDownloads());
      drawer.querySelector('#cbr-btn-close-drawer')?.addEventListener('click', () => {
        st.drawerMode = null;
        renderDrawer();
      });
    }
  }

  function mapClickToViewport(ev, img) {
    const rect = img.getBoundingClientRect();
    const vpW = Number(img.dataset.vpW) || 1200;
    const vpH = Number(img.dataset.vpH) || 720;
    const rx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const ry = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
    return { x: Math.round(rx * vpW), y: Math.round(ry * vpH) };
  }

  // ================= WINDOW MOUNTING =================
  function mountCyberBrowserWindow(container) {
    st.root = container;

    container.innerHTML = `
      <div class="cbr-shell">
        <div class="cbr-mobile-notice">
          ⚠ CyberBrowser é otimizado para uso no PC (sessões Chromium remotas consomem mais banda/tela).
        </div>

        <div class="cbr-tabstrip" id="cbr-tabstrip"></div>

        <div class="cbr-toolbar">
          <button type="button" class="cbr-nav-btn" id="cbr-btn-back" title="Voltar">←</button>
          <button type="button" class="cbr-nav-btn" id="cbr-btn-fwd" title="Avançar">→</button>
          <button type="button" class="cbr-nav-btn" id="cbr-btn-reload" title="Recarregar">↻</button>
          <button type="button" class="cbr-nav-btn" id="cbr-btn-home" title="Página Inicial">⌂</button>

          <form class="cbr-url-form" id="cbr-url-form" autocomplete="off">
            <input type="text" class="cbr-url-input" id="cbr-url-input" placeholder="Digite uma URL ou pesquisa segura (DuckDuckGo)..." />
            <button type="submit" class="cbr-nav-btn" title="Ir">Ir</button>
            <button type="button" class="cbr-nav-btn" id="cbr-btn-star" title="Salvar nos Favoritos Internos do OS">★</button>
          </form>

          <button type="button" class="cbr-pill-btn" id="cbr-btn-blocker" title="Ligar/Desligar Adblock, Anti-Rastreadores e limpeza de URLs">🛡 LIMPA: ON</button>
          <button type="button" class="cbr-pill-btn" id="cbr-btn-fp" title="Ligar/Desligar proteção Anti-Fingerprint (Canvas/WebGL) e bloqueio WebRTC">🧬 ANTI-FP: ON</button>
          <button type="button" class="cbr-pill-btn is-cyan" id="cbr-btn-vpn" title="Configurar VPN Nativa, Kill-Switch e ver IP/DNS de saída">🌐 DIRETO · IP: ...</button>
          <button type="button" class="cbr-pill-btn is-cyan" id="cbr-btn-downloads" title="Downloads internos do OS">⬇ Downloads (0)</button>
          <button type="button" class="cbr-pill-btn is-danger" id="cbr-btn-new-id" title="Destruir cookies/histórico em RAM e abrir nova identidade limpa">🔄 Nova Identidade</button>
        </div>

        <div class="cbr-bookmarks" id="cbr-bookmarks"></div>
        <div class="cbr-drawer is-hidden" id="cbr-drawer"></div>

        <div class="cbr-stage" id="cbr-stage" tabindex="0">
          <img class="cbr-frame-img is-hidden" id="cbr-frame-img" alt="Tela remota do CyberBrowser" />
          <div class="cbr-empty" id="cbr-empty">
            <h3>🌐 CYBERBROWSER // INTERNET LIMPA (ADÃO OS)</h3>
            <p>
              Navegador Chromium headless isolado em RAM (até 5 sessões simultâneas). Adblock e anti-rastreadores ativos por padrão, proteção Anti-Fingerprint/WebRTC, limpeza automática de parâmetros de rastreio e VPN nativa com Kill-Switch (WireGuard, WARP, Tor, SOCKS5).
            </p>
            <button type="button" class="btn btn--primary" id="cbr-btn-start-first">▶ Iniciar Sessão Privada (RAM)</button>
          </div>
        </div>

        <div class="cbr-statusbar">
          <span id="cbr-status-left">Conectando ao motor Chromium CDP...</span>
          <span id="cbr-status-right">Storage interno · Zero rastros locais</span>
        </div>
      </div>
    `;

    // Form navigation
    container.querySelector('#cbr-url-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const val = container.querySelector('#cbr-url-input')?.value?.trim() || '';
      if (val) void navigateActive(val);
    });

    container.querySelector('#cbr-btn-start-first')?.addEventListener('click', () => {
      void openNewSession();
    });

    container.querySelector('#cbr-btn-home')?.addEventListener('click', () => {
      void navigateActive('https://duckduckgo.com/');
    });

    container.querySelector('#cbr-btn-back')?.addEventListener('click', async () => {
      if (!st.activeSessionId) return;
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/back`,
          'POST',
          {},
        );
        upsertSession(data.session);
        renderToolbarAndTabs();
      } catch {}
    });

    container.querySelector('#cbr-btn-fwd')?.addEventListener('click', async () => {
      if (!st.activeSessionId) return;
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/forward`,
          'POST',
          {},
        );
        upsertSession(data.session);
        renderToolbarAndTabs();
      } catch {}
    });

    container.querySelector('#cbr-btn-reload')?.addEventListener('click', async () => {
      if (!st.activeSessionId) return;
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/reload`,
          'POST',
          {},
        );
        upsertSession(data.session);
        renderToolbarAndTabs();
      } catch {}
    });

    container.querySelector('#cbr-btn-star')?.addEventListener('click', async () => {
      const active = getActiveSession();
      const url = active?.url || container.querySelector('#cbr-url-input')?.value?.trim();
      if (!url || url === 'about:blank') {
        showToast('Abra uma página válida antes de favoritar.', true);
        return;
      }
      try {
        const data = await apiJson('/api/browser/bookmarks', 'POST', {
          title: active?.title || url,
          url,
        });
        st.bookmarks = data.bookmarks || [];
        renderBookmarks();
        showToast('★ Favorito salvo internamente no OS.');
      } catch (err) {
        showToast(err.message || 'Erro ao salvar favorito.', true);
      }
    });

    container.querySelector('#cbr-btn-blocker')?.addEventListener('click', async () => {
      if (!st.activeSessionId) return;
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/blocker`,
          'POST',
          {},
        );
        upsertSession(data.session);
        renderToolbarAndTabs();
        showToast(
          data.session.trackerBlockEnabled
            ? '🛡 Modo Internet Limpa (Adblock + Rastreadores + GPC) ativado.'
            : '🛡 Bloqueador desativado nesta sessão (modo compatibilidade).',
        );
      } catch (err) {
        showToast(err.message || 'Erro ao alternar bloqueador.', true);
      }
    });

    container.querySelector('#cbr-btn-fp')?.addEventListener('click', async () => {
      if (!st.activeSessionId) return;
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/fingerprint`,
          'POST',
          {},
        );
        upsertSession(data.session);
        renderToolbarAndTabs();
        showToast(
          data.session.antiFingerprintEnabled
            ? '🧬 Proteção Anti-Fingerprint (Canvas/WebGL + WebRTC) ativada.'
            : '🧬 Proteção Anti-Fingerprint pausada nesta sessão.',
        );
      } catch (err) {
        showToast(err.message || 'Erro ao alternar Anti-Fingerprint.', true);
      }
    });

    container.querySelector('#cbr-btn-vpn')?.addEventListener('click', () => {
      st.drawerMode = st.drawerMode === 'proxy' ? null : 'proxy';
      renderDrawer();
    });

    container.querySelector('#cbr-btn-downloads')?.addEventListener('click', () => {
      st.drawerMode = st.drawerMode === 'downloads' ? null : 'downloads';
      void refreshDownloads();
      renderDrawer();
    });

    container.querySelector('#cbr-btn-new-id')?.addEventListener('click', async () => {
      if (!st.activeSessionId) {
        void openNewSession();
        return;
      }
      try {
        const data = await apiJson(
          `/api/browser/sessions/${encodeURIComponent(st.activeSessionId)}/new-identity`,
          'POST',
          {},
        );
        st.sessions = data.sessions || [];
        st.activeSessionId = data.session.id;
        renderToolbarAndTabs();
        connectFrameStream(st.activeSessionId);
        showToast('🔄 Nova Identidade criada: cookies e histórico anteriores destruídos!');
      } catch (err) {
        showToast(err.message || 'Falha ao criar Nova Identidade.', true);
      }
    });

    // Interactive click / scroll / keyboard relay on the remote browser screen
    const img = container.querySelector('#cbr-frame-img');
    const stage = container.querySelector('#cbr-stage');

    if (img) {
      img.addEventListener('click', (ev) => {
        stage?.focus();
        const pt = mapClickToViewport(ev, img);
        void sendSessionInput({ kind: 'click', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      });

      img.addEventListener('dblclick', (ev) => {
        stage?.focus();
        const pt = mapClickToViewport(ev, img);
        void sendSessionInput({ kind: 'click', x: pt.x, y: pt.y, button: 'left', clickCount: 2 });
      });

      img.addEventListener(
        'wheel',
        (ev) => {
          ev.preventDefault();
          const pt = mapClickToViewport(ev, img);
          void sendSessionInput({
            kind: 'wheel',
            x: pt.x,
            y: pt.y,
            deltaX: Math.round(ev.deltaX),
            deltaY: Math.round(ev.deltaY),
          });
        },
        { passive: false },
      );
    }

    if (stage) {
      stage.addEventListener('keydown', (ev) => {
        if (!st.activeSessionId) return;
        const tag = (ev.target && ev.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;

        if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
          ev.preventDefault();
          void sendSessionInput({ kind: 'type', text: ev.key });
          return;
        }
        const special = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete'];
        if (special.includes(ev.key)) {
          ev.preventDefault();
          void sendSessionInput({ kind: 'key', key: ev.key, code: ev.code });
        }
      });
    }

    void refreshAllState().then(() => {
      // Refresh Exit IP asynchronously without blocking UI open
      apiJson('/api/browser/exit-ip', 'POST', {})
        .then((d) => {
          if (st.status) st.status.proxy = d.proxy;
          renderToolbarAndTabs();
        })
        .catch(() => {});
    });
  }

  function openCyberBrowserApp() {
    OS.wm?.openCustomWindow({
      id: 'cyberbrowser',
      title: 'CyberBrowser // Chromium Privado + VPN',
      shortTitle: 'Browser',
      icon: '🌐',
      tag: 'PRIVADO · RAM',
      accent: '#05AFF2',
      width: 1080,
      height: 700,
      persistent: true,
      mount: mountCyberBrowserWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('cyberbrowser', openCyberBrowserApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
