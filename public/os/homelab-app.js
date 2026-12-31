/**
 * Adão Web OS Native App: Laboratório Doméstico (HomeLab)
 * Painel local para monitoramento da LAN: Roteador/Gateway, Notebooks/Servidores (ARP + TCP Probe),
 * Câmeras IP (HTTP/MJPEG nativo + RTSP via sidecar Python opcional com degradação limpa).
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    rootEl: null,
    overview: null,
    activeTab: 'devices', // 'devices' | 'cameras' | 'tools'
    busyScan: false,
    camRefreshSec: 0,
    camTimer: null,
    lastProbe: null,
  };

  function showToast(msg, isError) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isError ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3400);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function kindIcon(kind) {
    switch (kind) {
      case 'router':
        return '📶';
      case 'camera':
        return '📷';
      case 'notebook':
        return '💻';
      case 'server':
        return '🖥';
      case 'iot':
        return '⚡';
      default:
        return '◈';
    }
  }

  async function loadOverview() {
    try {
      const res = await fetch('/api/homelab/overview');
      const data = await res.json();
      if (res.ok && data.ok && data.overview) {
        st.overview = data.overview;
        renderAll();
      }
    } catch (err) {
      showToast(`Erro ao carregar HomeLab: ${err.message}`, true);
    }
  }

  async function runLanDiscovery() {
    if (st.busyScan) return;
    st.busyScan = true;
    renderHeader();
    try {
      const res = await fetch('/api/homelab/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ probeCommonPorts: true }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha no scan LAN');
      st.overview = data.overview;
      showToast(`Scan LAN concluído (${st.overview.devices.length} dispositivo(s)).`);
      renderAll();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      st.busyScan = false;
      renderHeader();
    }
  }

  async function probeSingleHost(host, portsCsv) {
    const ports = (portsCsv || '')
      .split(/[,\s]+/)
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);

    try {
      const res = await fetch('/api/homelab/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host,
          ...(ports.length > 0 ? { ports } : {}),
          timeoutMs: 600,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha no probe TCP');
      st.lastProbe = data.probe;
      await loadOverview();
      const p = data.probe;
      showToast(
        p.reachable
          ? `${p.host} online (${p.latencyMs}ms · portas: ${p.openPorts.join(', ')})`
          : `${p.host} sem portas TCP respondendo.`,
        !p.reachable,
      );
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderHeader() {
    if (!st.rootEl) return;
    const ov = st.overview;
    const hostEl = st.rootEl.querySelector('#hl-local-host');
    const routerEl = st.rootEl.querySelector('#hl-router-info');
    const onlineEl = st.rootEl.querySelector('#hl-online-count');
    const sidecarEl = st.rootEl.querySelector('#hl-sidecar-badge');
    const scanBtn = st.rootEl.querySelector('#hl-btn-scan');

    if (scanBtn) {
      scanBtn.disabled = st.busyScan;
      scanBtn.textContent = st.busyScan ? 'Escaneando LAN...' : '⟳ Escanear LAN (ARP + TCP)';
    }

    if (!ov) return;
    if (hostEl) {
      hostEl.textContent = `${ov.localHostName} (${ov.router.localIp}${ov.router.subnetCidr ? ' · ' + ov.router.subnetCidr : ''})`;
    }
    if (routerEl) {
      if (ov.router.gatewayIp) {
        const lat = ov.router.latencyMs !== null ? ` · ${ov.router.latencyMs}ms` : '';
        routerEl.innerHTML =
          `<span>${escapeHtml(ov.router.gatewayIp)}${lat}</span> ` +
          `<button type="button" class="btn btn--sm" id="hl-open-router-btn" style="margin-left:6px;padding:1px 6px;">Painel ↗</button>`;
        routerEl.querySelector('#hl-open-router-btn')?.addEventListener('click', () => {
          if (ov.router.adminUrl) window.open(ov.router.adminUrl, '_blank', 'noopener,noreferrer');
        });
      } else {
        routerEl.textContent = 'Gateway não detectado';
      }
    }
    if (onlineEl) {
      onlineEl.textContent = `${ov.totalOnline} / ${ov.devices.length} online · ${ov.cameras.length} cam`;
    }
    if (sidecarEl) {
      sidecarEl.textContent = ov.sidecar.online ? 'SIDECAR RTSP: ON' : 'SIDECAR RTSP: OFF';
      sidecarEl.style.color = ov.sidecar.online ? '#54D930' : '#F2A03D';
    }
  }

  function renderDevicesTab() {
    if (!st.rootEl || !st.overview) return;
    const list = st.rootEl.querySelector('#hl-devices-list');
    if (!list) return;
    list.innerHTML = '';

    const devices = st.overview.devices || [];
    if (devices.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'user-row mono';
      empty.textContent =
        'Nenhum dispositivo na lista ainda. Clique em "Escanear LAN (ARP + TCP)" ou cadastre um host abaixo.';
      list.appendChild(empty);
      return;
    }

    for (const dev of devices) {
      const row = document.createElement('div');
      row.className = 'shortcut-row mono';
      row.style.alignItems = 'center';
      row.style.gap = '8px';
      const statusColor = dev.status === 'online' ? '#54D930' : dev.status === 'offline' ? '#F25430' : '#F2A03D';
      const portsText = dev.openPorts && dev.openPorts.length > 0 ? `portas:[${dev.openPorts.join(',')}]` : 'sem portas abertas';
      const macText = dev.mac ? ` · MAC ${dev.mac}` : '';
      const latText = dev.latencyMs !== null ? ` · ${dev.latencyMs}ms` : '';

      row.innerHTML = `
        <div style="flex:1;min-width:0;">
          <div>
            <span>${kindIcon(dev.kind)}</span>
            <strong>${escapeHtml(dev.name)}</strong>
            <span style="opacity:.8">(${escapeHtml(dev.host)})</span>
            <span style="color:${statusColor};margin-left:6px;font-weight:700;">[${escapeHtml(dev.status.toUpperCase())}]</span>
          </div>
          <div style="font-size:11px;opacity:.75;">
            tipo:${escapeHtml(dev.kind)} · origem:${escapeHtml(dev.discoveredVia)} · ${escapeHtml(portsText)}${escapeHtml(latText)}${escapeHtml(macText)}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn btn--sm" data-hl-probe="${escapeHtml(dev.host)}">Probe</button>
          <button type="button" class="btn btn--sm" data-hl-del-dev="${escapeHtml(dev.id)}">✕</button>
        </div>
      `;

      row.querySelector('[data-hl-probe]')?.addEventListener('click', () => {
        void probeSingleHost(dev.host, dev.port ? String(dev.port) : '');
      });
      row.querySelector('[data-hl-del-dev]')?.addEventListener('click', async () => {
        try {
          const res = await fetch(`/api/homelab/devices/${encodeURIComponent(dev.id)}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            st.overview = data.overview;
            renderAll();
            showToast(`Dispositivo "${dev.name}" removido.`);
          }
        } catch (err) {
          showToast(err.message, true);
        }
      });

      list.appendChild(row);
    }
  }

  function refreshCameraFrames() {
    if (!st.rootEl) return;
    const stamp = Date.now();
    st.rootEl.querySelectorAll('[data-hl-cam-img]').forEach((img) => {
      const camId = img.getAttribute('data-hl-cam-img');
      if (!camId) return;
      img.src = `/api/homelab/cameras/${encodeURIComponent(camId)}/snapshot?t=${stamp}`;
    });
  }

  function applyCamAutoRefresh() {
    if (st.camTimer) {
      clearInterval(st.camTimer);
      st.camTimer = null;
    }
    if (st.camRefreshSec > 0) {
      st.camTimer = setInterval(() => {
        if (st.activeTab === 'cameras' && document.visibilityState === 'visible') {
          refreshCameraFrames();
        }
      }, st.camRefreshSec * 1000);
    }
  }

  function renderCamerasTab() {
    if (!st.rootEl || !st.overview) return;
    const grid = st.rootEl.querySelector('#hl-cameras-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const cams = st.overview.cameras || [];
    if (cams.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'user-row mono';
      empty.textContent =
        'Nenhuma câmera IP cadastrada. Adicione uma URL http:// (snapshot/MJPEG) ou rtsp:// da sua LAN acima.';
      grid.appendChild(empty);
      return;
    }

    const sidecarOnline = Boolean(st.overview.sidecar?.online);
    const stamp = Date.now();

    for (const cam of cams) {
      const card = document.createElement('div');
      card.style.cssText =
        'border:1px solid var(--border,rgba(84,217,48,.3));border-radius:6px;padding:10px;background:rgba(0,0,0,.28);display:flex;flex-direction:column;gap:8px;';

      const needsOfflineSidecar = cam.protocol === 'rtsp' && !sidecarOnline;
      const previewHtml = needsOfflineSidecar
        ? `<div class="mono" style="height:150px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:10px;background:#050805;border:1px dashed #F2A03D;color:#F2A03D;font-size:11px;">
             <strong>RTSP — Sidecar Python Offline</strong>
             <span style="margin-top:6px;opacity:.85;">Inicie <code>python3 scripts/homelab-camera-sidecar.py</code> para visualizar streams RTSP.</span>
           </div>`
        : `<div style="position:relative;height:150px;background:#050805;display:flex;align-items:center;justify-content:center;overflow:hidden;border-radius:4px;">
             <img data-hl-cam-img="${escapeHtml(cam.id)}" src="/api/homelab/cameras/${encodeURIComponent(cam.id)}/snapshot?t=${stamp}" alt="${escapeHtml(cam.name)}" style="max-width:100%;max-height:100%;object-fit:contain;" />
             <div class="mono hl-cam-err" style="display:none;position:absolute;inset:0;padding:10px;background:rgba(0,0,0,.82);color:#F25430;font-size:11px;align-items:center;justify-content:center;text-align:center;"></div>
           </div>`;

      card.innerHTML = `
        <div class="mono" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong>📷 ${escapeHtml(cam.name)}</strong>
          <span class="badge-pill">${escapeHtml(cam.protocol.toUpperCase())}</span>
        </div>
        ${previewHtml}
        <div class="mono" style="font-size:11px;opacity:.75;word-break:break-all;">
          ${cam.location ? `[${escapeHtml(cam.location)}] ` : ''}${escapeHtml(cam.url)}
        </div>
        <div style="display:flex;gap:6px;justify-content:flex-end;">
          <button type="button" class="btn btn--sm" data-hl-refresh-cam="${escapeHtml(cam.id)}">⟳ Frame</button>
          <button type="button" class="btn btn--sm" data-hl-del-cam="${escapeHtml(cam.id)}">Remover</button>
        </div>
      `;

      const img = card.querySelector('img');
      const errBox = card.querySelector('.hl-cam-err');
      if (img && errBox) {
        img.addEventListener('load', () => {
          errBox.style.display = 'none';
        });
        img.addEventListener('error', () => {
          errBox.textContent = 'Câmera indisponível ou sem resposta na LAN.';
          errBox.style.display = 'flex';
        });
      }

      card.querySelector('[data-hl-refresh-cam]')?.addEventListener('click', () => {
        if (img) {
          if (errBox) errBox.style.display = 'none';
          img.src = `/api/homelab/cameras/${encodeURIComponent(cam.id)}/snapshot?t=${Date.now()}`;
        } else {
          void loadOverview();
        }
      });

      card.querySelector('[data-hl-del-cam]')?.addEventListener('click', async () => {
        try {
          const res = await fetch(`/api/homelab/cameras/${encodeURIComponent(cam.id)}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            st.overview = data.overview;
            renderAll();
            showToast(`Câmera "${cam.name}" removida.`);
          }
        } catch (err) {
          showToast(err.message, true);
        }
      });

      grid.appendChild(card);
    }
  }

  function renderToolsTab() {
    if (!st.rootEl || !st.overview) return;
    const sc = st.overview.sidecar;
    const urlInput = st.rootEl.querySelector('#hl-sidecar-url');
    const scStatus = st.rootEl.querySelector('#hl-sidecar-detail');
    const probeOut = st.rootEl.querySelector('#hl-probe-output');

    if (urlInput && document.activeElement !== urlInput) {
      urlInput.value = sc.configuredUrl || '';
    }
    if (scStatus) {
      scStatus.textContent = `${sc.online ? 'ONLINE' : 'OFFLINE'} — ${sc.message}`;
      scStatus.style.color = sc.online ? '#54D930' : '#F2A03D';
    }
    if (probeOut && st.lastProbe) {
      const p = st.lastProbe;
      probeOut.textContent =
        `Host: ${p.host} | Status: ${p.reachable ? 'ONLINE' : 'SEM RESPOSTA'} | ` +
        `Latência: ${p.latencyMs !== null ? p.latencyMs + 'ms' : '—'} | ` +
        `Portas abertas: ${p.openPorts.length ? p.openPorts.join(', ') : 'nenhuma'} | ` +
        `Tipo inferido: ${p.guessedKind}`;
    }
  }

  function switchTab(tab) {
    st.activeTab = tab;
    if (!st.rootEl) return;
    st.rootEl.querySelectorAll('[data-hl-tab]').forEach((btn) => {
      btn.classList.toggle('btn--primary', btn.getAttribute('data-hl-tab') === tab);
    });
    st.rootEl.querySelectorAll('[data-hl-panel]').forEach((panel) => {
      panel.style.display = panel.getAttribute('data-hl-panel') === tab ? 'flex' : 'none';
    });
  }

  function renderAll() {
    renderHeader();
    renderDevicesTab();
    renderCamerasTab();
    renderToolsTab();
  }

  function buildBody() {
    const wrap = document.createElement('div');
    wrap.style.cssText =
      'display:flex;flex-direction:column;height:100%;padding:12px;gap:10px;overflow:auto;box-sizing:border-box;';

    wrap.innerHTML = `
      <div class="mono" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--border,rgba(84,217,48,.3));border-radius:6px;background:rgba(0,0,0,.25);font-size:12px;">
        <div><strong>HOST:</strong> <span id="hl-local-host">—</span></div>
        <div><strong>ROTEADOR:</strong> <span id="hl-router-info">—</span></div>
        <div><strong>INVENTÁRIO:</strong> <span id="hl-online-count">—</span></div>
        <div id="hl-sidecar-badge" style="font-weight:700;">SIDECAR RTSP: —</div>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn--sm btn--primary" data-hl-tab="devices">📡 Dispositivos LAN &amp; Roteador</button>
          <button type="button" class="btn btn--sm" data-hl-tab="cameras">📷 Câmeras IP</button>
          <button type="button" class="btn btn--sm" data-hl-tab="tools">⚙ Probe TCP &amp; Sidecar Python</button>
        </div>
        <button type="button" class="btn btn--sm btn--primary" id="hl-btn-scan">⟳ Escanear LAN (ARP + TCP)</button>
      </div>

      <!-- TAB 1: DISPOSITIVOS -->
      <div data-hl-panel="devices" style="display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;">
        <div id="hl-devices-list" style="display:flex;flex-direction:column;gap:6px;flex:1;overflow:auto;"></div>
        <form id="hl-form-add-device" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;padding-top:8px;border-top:1px solid var(--border,rgba(84,217,48,.2));">
          <input type="text" id="hl-dev-name" placeholder="Nome (ex: Notebook Sala)" required />
          <input type="text" id="hl-dev-host" placeholder="IP LAN (ex: 192.168.1.25)" required />
          <select id="hl-dev-kind">
            <option value="notebook">Notebook</option>
            <option value="router">Roteador</option>
            <option value="server">Servidor</option>
            <option value="camera">Câmera</option>
            <option value="iot">IoT</option>
          </select>
          <input type="number" id="hl-dev-port" placeholder="Porta (opcional)" min="1" max="65535" />
          <button type="submit" class="btn btn--sm btn--primary">+ Cadastrar Host</button>
        </form>
      </div>

      <!-- TAB 2: CÂMERAS IP -->
      <div data-hl-panel="cameras" style="display:none;flex-direction:column;gap:10px;flex:1;min-height:0;">
        <form id="hl-form-add-camera" style="display:grid;grid-template-columns:1fr 1.6fr 1fr auto;gap:8px;">
          <input type="text" id="hl-cam-name" placeholder="Nome (ex: Garagem)" required />
          <input type="text" id="hl-cam-url" placeholder="http://192.168.1.40/snapshot.jpg ou rtsp://..." required />
          <input type="text" id="hl-cam-loc" placeholder="Local (opcional)" />
          <button type="submit" class="btn btn--sm btn--primary">+ Adicionar Câmera</button>
        </form>
        <div class="mono" style="display:flex;gap:8px;align-items:center;font-size:12px;">
          <span>Auto-atualização de frames:</span>
          <select id="hl-cam-refresh">
            <option value="0">Manual</option>
            <option value="3">A cada 3s</option>
            <option value="10">A cada 10s</option>
          </select>
          <button type="button" class="btn btn--sm" id="hl-btn-refresh-cams">⟳ Atualizar Todas</button>
        </div>
        <div id="hl-cameras-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px;overflow:auto;"></div>
      </div>

      <!-- TAB 3: PROBE & SIDECAR -->
      <div data-hl-panel="tools" style="display:none;flex-direction:column;gap:12px;">
        <form id="hl-form-probe" style="display:grid;grid-template-columns:1fr 1.2fr auto;gap:8px;">
          <input type="text" id="hl-probe-host" placeholder="IP privado (ex: 192.168.1.1)" required />
          <input type="text" id="hl-probe-ports" placeholder="Portas (padrão: 22,80,443,554,3000,8080)" />
          <button type="submit" class="btn btn--sm btn--primary">Executar Probe TCP</button>
        </form>
        <div id="hl-probe-output" class="mono" style="padding:8px 10px;background:rgba(0,0,0,.35);border-radius:5px;font-size:12px;">
          Nenhum probe executado ainda.
        </div>

        <div style="border-top:1px solid var(--border,rgba(84,217,48,.2));padding-top:10px;display:flex;flex-direction:column;gap:8px;">
          <strong class="mono">Sidecar Python Opcional (Câmeras RTSP)</strong>
          <div id="hl-sidecar-detail" class="mono" style="font-size:12px;">Verificando...</div>
          <form id="hl-form-sidecar" style="display:flex;gap:8px;flex-wrap:wrap;">
            <input type="text" id="hl-sidecar-url" placeholder="http://127.0.0.1:8787" style="flex:1;min-width:220px;" />
            <button type="submit" class="btn btn--sm btn--primary">Salvar &amp; Testar Sidecar</button>
          </form>
          <div class="mono" style="font-size:11px;opacity:.8;">
            Para habilitar câmeras <code>rtsp://</code> localmente, rode no terminal: <code>python3 scripts/homelab-camera-sidecar.py</code>
          </div>
        </div>
      </div>
    `;

    // Bind tabs
    wrap.querySelectorAll('[data-hl-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-hl-tab')));
    });

    wrap.querySelector('#hl-btn-scan')?.addEventListener('click', () => void runLanDiscovery());

    wrap.querySelector('#hl-form-add-device')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = wrap.querySelector('#hl-dev-name').value.trim();
      const host = wrap.querySelector('#hl-dev-host').value.trim();
      const kind = wrap.querySelector('#hl-dev-kind').value;
      const portRaw = wrap.querySelector('#hl-dev-port').value.trim();
      try {
        const res = await fetch('/api/homelab/devices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            host,
            kind,
            ...(portRaw ? { port: Number(portRaw) } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao cadastrar dispositivo');
        st.overview = data.overview;
        wrap.querySelector('#hl-form-add-device').reset();
        renderAll();
        showToast(`Dispositivo "${data.device.name}" cadastrado.`);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    wrap.querySelector('#hl-form-add-camera')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = wrap.querySelector('#hl-cam-name').value.trim();
      const url = wrap.querySelector('#hl-cam-url').value.trim();
      const location = wrap.querySelector('#hl-cam-loc').value.trim();
      try {
        const res = await fetch('/api/homelab/cameras', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, url, ...(location ? { location } : {}) }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao adicionar câmera');
        st.overview = data.overview;
        wrap.querySelector('#hl-form-add-camera').reset();
        renderAll();
        showToast(`Câmera "${data.camera.name}" adicionada.`);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    wrap.querySelector('#hl-cam-refresh')?.addEventListener('change', (ev) => {
      st.camRefreshSec = Number.parseInt(ev.target.value, 10) || 0;
      applyCamAutoRefresh();
    });

    wrap.querySelector('#hl-btn-refresh-cams')?.addEventListener('click', () => {
      refreshCameraFrames();
    });

    wrap.querySelector('#hl-form-probe')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const host = wrap.querySelector('#hl-probe-host').value.trim();
      const ports = wrap.querySelector('#hl-probe-ports').value.trim();
      void probeSingleHost(host, ports);
    });

    wrap.querySelector('#hl-form-sidecar')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const url = wrap.querySelector('#hl-sidecar-url').value.trim() || null;
      try {
        const res = await fetch('/api/homelab/sidecar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao salvar sidecar');
        await loadOverview();
        showToast(data.sidecar.online ? 'Sidecar Python conectado!' : 'URL do sidecar salva (offline).');
      } catch (err) {
        showToast(err.message, true);
      }
    });

    st.rootEl = wrap;
    return wrap;
  }

  function openHomelabApp() {
    if (!OS.wm) return;
    OS.wm.openCustomWindow({
      id: 'homelab',
      title: 'HomeLab // Laboratório Doméstico',
      shortTitle: 'HomeLab',
      icon: '📡',
      tag: 'LAN / CAM / ROUTER',
      accent: '#05AFF2',
      width: 900,
      height: 600,
      persistent: true,
      mount(container) {
        container.innerHTML = '';
        container.appendChild(buildBody());
        void loadOverview();
      },
      onClose() {
        if (st.camTimer) {
          clearInterval(st.camTimer);
          st.camTimer = null;
        }
      },
    });
    if (st.rootEl) {
      void loadOverview();
    }
  }

  function init() {
    OS.registerNativeApp?.('homelab', openHomelabApp);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
