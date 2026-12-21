/**
 * Cyberdeck OS Native App: Radar de Telemetria
 * Live ping/RTT measurement, radar sweep visualizing E2EE vs legacy NetTerm clients,
 * latency sparkline, encrypted frame counters, and server health metrics.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    telemetry: null,
    pingHistory: [],
    angle: 0,
    rootEl: null,
    radarCanvas: null,
    sparkCanvas: null,
    pollTimer: null,
    rafId: null,
  };

  async function pollTelemetry() {
    const t0 = performance.now();
    try {
      const res = await fetch('/api/telemetry');
      const data = await res.json();
      const rtt = Math.max(1, Math.round(performance.now() - t0));
      if (res.ok && data.ok && data.telemetry) {
        st.telemetry = data.telemetry;
        st.pingHistory.push(rtt);
        if (st.pingHistory.length > 36) st.pingHistory.shift();
        renderMetrics(rtt);
        drawSparkline();
      }
    } catch {}
  }

  function renderMetrics(rtt) {
    if (!st.rootEl || !st.telemetry) return;
    const t = st.telemetry;
    st.rootEl.querySelector('#tel-ping').textContent = `${rtt} ms`;
    st.rootEl.querySelector('#tel-status').textContent =
      t.connectionStatus === 'connected' ? `${(t.mode || '').toUpperCase()} ON` : 'STANDBY';
    st.rootEl.querySelector('#tel-clients').textContent = `${t.totalClients} (${t.e2eeClients} E2EE / ${t.legacyClients} LEG)`;
    st.rootEl.querySelector('#tel-frames').textContent = `${t.totalTxFrames} TX / ${t.totalRxFrames} RX`;
    st.rootEl.querySelector('#tel-mem').textContent = `${t.heapUsedMb} / ${t.memoryRssMb} MB`;
    st.rootEl.querySelector('#tel-uptime').textContent = `${t.uptimeSeconds}s · Drops: ${t.activeDeadDrops}`;

    const roster = st.rootEl.querySelector('#tel-roster');
    if (roster) {
      roster.innerHTML = '';
      if (!t.clients || t.clients.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'user-row mono';
        empty.textContent = 'Nenhum cliente ativo na sala/rede no momento.';
        roster.appendChild(empty);
      } else {
        for (const c of t.clients) {
          const row = document.createElement('div');
          row.className = 'shortcut-row mono';
          row.innerHTML =
            `<span><strong>${c.nick}</strong> · fp:${c.fingerprintShort}</span>` +
            `<span class="msg-lock${c.transportMode === 'legacy-bbs' ? ' msg-lock--legacy' : ''}">${c.transportMode === 'legacy-bbs' ? 'LEGADO' : c.verified ? 'E2EE ✓' : 'E2EE'}</span>`;
          roster.appendChild(row);
        }
      }
    }
  }

  function drawSparkline() {
    if (!st.sparkCanvas) return;
    const ctx = st.sparkCanvas.getContext('2d');
    const w = st.sparkCanvas.width;
    const h = st.sparkCanvas.height;
    ctx.fillStyle = '#060906';
    ctx.fillRect(0, 0, w, h);

    if (st.pingHistory.length < 2) return;
    const maxVal = Math.max(25, ...st.pingHistory);
    ctx.strokeStyle = '#05AFF2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    st.pingHistory.forEach((v, idx) => {
      const x = (idx / (st.pingHistory.length - 1)) * w;
      const y = h - 6 - (v / maxVal) * (h - 14);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  function drawRadar() {
    if (st.radarCanvas && document.visibilityState === 'visible') {
      const ctx = st.radarCanvas.getContext('2d');
      const w = st.radarCanvas.width;
      const h = st.radarCanvas.height;
      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(cx, cy) - 6;

      ctx.fillStyle = '#060906';
      ctx.fillRect(0, 0, w, h);

      // Concentric rings
      ctx.strokeStyle = 'rgba(84, 217, 48, 0.25)';
      ctx.lineWidth = 1;
      for (const frac of [0.33, 0.66, 1]) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx + r, cy);
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx, cy + r);
      ctx.stroke();

      // Sweep beam
      st.angle = (st.angle + 0.04) % (Math.PI * 2);
      ctx.strokeStyle = '#54D930';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(st.angle) * r, cy + Math.sin(st.angle) * r);
      ctx.stroke();

      // Plot connected peers as blips
      const clients = st.telemetry?.clients || [];
      clients.forEach((c, idx) => {
        const a = (idx / Math.max(1, clients.length)) * Math.PI * 2 + 0.4;
        const dist = r * (0.35 + ((idx * 17) % 50) / 100);
        const bx = cx + Math.cos(a) * dist;
        const by = cy + Math.sin(a) * dist;
        ctx.fillStyle = c.transportMode === 'legacy-bbs' ? '#F2A03D' : '#54D930';
        ctx.beginPath();
        ctx.arc(bx, by, 4, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    st.rafId = requestAnimationFrame(drawRadar);
  }

  function mountTelemetry(container) {
    container.innerHTML = `
      <div class="tel-app">
        <div class="tel-top">
          <div class="tel-radar-box">
            <canvas class="tel-radar-canvas" id="tel-radar-canvas" width="176" height="176"></canvas>
          </div>
          <div class="tel-metrics-grid">
            <div class="weather-metric"><span>Ping / RTT</span><strong id="tel-ping">-- ms</strong></div>
            <div class="weather-metric"><span>Estado</span><strong id="tel-status">--</strong></div>
            <div class="weather-metric"><span>Clientes</span><strong id="tel-clients">0</strong></div>
            <div class="weather-metric"><span>Frames E2EE</span><strong id="tel-frames">0 / 0</strong></div>
            <div class="weather-metric"><span>Memória</span><strong id="tel-mem">--</strong></div>
            <div class="weather-metric"><span>Uptime</span><strong id="tel-uptime">--</strong></div>
          </div>
        </div>
        <div>
          <span class="meta-label">HISTÓRICO DE LATÊNCIA LOCAL (PING MS)</span>
          <canvas class="tel-spark-canvas" id="tel-spark-canvas" width="680" height="64"></canvas>
        </div>
        <h3 class="modal-subhead" style="margin:0">Nós Detectados no Radar</h3>
        <div id="tel-roster" style="display:flex;flex-direction:column;gap:6px"></div>
      </div>
    `;

    st.rootEl = container;
    st.radarCanvas = container.querySelector('#tel-radar-canvas');
    st.sparkCanvas = container.querySelector('#tel-spark-canvas');

    void pollTelemetry();
    if (!st.pollTimer) {
      st.pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') void pollTelemetry();
      }, 2500);
    }
    if (!st.rafId) st.rafId = requestAnimationFrame(drawRadar);
  }

  function openTelemetryApp() {
    OS.wm?.openCustomWindow({
      id: 'telemetry',
      title: 'Radar // Telemetria Cyberdeck',
      shortTitle: 'Radar',
      icon: '◎',
      tag: 'LIVE TELEMETRY',
      accent: '#04B2D9',
      width: 760,
      height: 560,
      persistent: true,
      mount: mountTelemetry,
    });
  }

  function init() {
    OS.registerNativeApp?.('telemetry', openTelemetryApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
