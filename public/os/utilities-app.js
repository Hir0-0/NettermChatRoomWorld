/**
 * Cyberdeck OS Native App: Utilitários // CyberTools (Lightweight & Mobile-Adaptable)
 *
 * 7 built-in tools with zero heavy dependencies:
 *  1. Calculadora Científica + Modo Programador (Hex/Bin/Oct/Bitwise) + Plotador f(x)
 *  2. Calendário / Agenda (localStorage)
 *  3. Timer / Pomodoro (Web Audio beep)
 *  4. Conversor de Unidades & Cores (HEX <-> RGB <-> HSL)
 *  5. Kanban (Tarefas em 3 colunas)
 *  6. Visualizador de Imagens / Sprites (Zoom, Pixel-Art, Grade 8/16/32px, Rotação)
 *  7. Relógio Mundial (múltiplos fusos horários)
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const CAL_KEY = 'cyberdeck_agenda_v1';
  const KANBAN_KEY = 'cyberdeck_kanban_v1';

  const WORLD_ZONES = [
    { city: 'Brasília / São Paulo', tz: 'America/Sao_Paulo' },
    { city: 'UTC (Universal)', tz: 'UTC' },
    { city: 'Nova York', tz: 'America/New_York' },
    { city: 'Los Angeles', tz: 'America/Los_Angeles' },
    { city: 'Londres', tz: 'Europe/London' },
    { city: 'Berlim', tz: 'Europe/Berlin' },
    { city: 'Tóquio', tz: 'Asia/Tokyo' },
    { city: 'Sydney', tz: 'Australia/Sydney' },
  ];

  const st = {
    root: null,
    activeTool: 'calc',
    calcMode: 'sci', // 'sci' | 'prog' | 'plot'
    calcExpr: '',
    calcRes: '0',
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    calSelected: new Date().toISOString().slice(0, 10),
    agenda: {},
    pomoTotalSec: 25 * 60,
    pomoRemSec: 25 * 60,
    pomoRunning: false,
    pomoTimer: null,
    kanban: [
      { id: 'k1', title: 'Testar CyberBomb com amigos', col: 'todo', prio: 'alta' },
      { id: 'k2', title: 'Organizar arquivos no Explorer', col: 'doing', prio: 'media' },
      { id: 'k3', title: 'Configurar CifraChain P2P', col: 'done', prio: 'baixa' },
    ],
    imgSrc: '',
    imgName: '',
    imgZoom: 100,
    imgRotate: 0,
    imgPixelated: true,
    imgGridPx: 0,
    clockTimer: null,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadPersisted() {
    try {
      const a = localStorage.getItem(CAL_KEY);
      if (a) st.agenda = JSON.parse(a);
    } catch {}
    try {
      const k = localStorage.getItem(KANBAN_KEY);
      if (k) {
        const parsed = JSON.parse(k);
        if (Array.isArray(parsed)) st.kanban = parsed;
      }
    } catch {}
  }

  function saveAgenda() {
    try {
      localStorage.setItem(CAL_KEY, JSON.stringify(st.agenda));
    } catch {}
  }

  function saveKanban() {
    try {
      localStorage.setItem(KANBAN_KEY, JSON.stringify(st.kanban));
    } catch {}
  }

  function beepDone() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = 880;
      gain.gain.value = 0.12;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {}
  }

  // ================= 1. SAFE MATH EVALUATOR (SCIENTIFIC & PLOTTER) =================
  function evaluateMathExpression(expr, xVal) {
    let s = String(expr || '').trim();
    if (!s) return 0;
    s = s
      .replace(/\^/g, '**')
      .replace(/\bpi\b/gi, 'Math.PI')
      .replace(/\be\b/g, 'Math.E')
      .replace(/\bsin\(/gi, 'Math.sin(')
      .replace(/\bcos\(/gi, 'Math.cos(')
      .replace(/\btan\(/gi, 'Math.tan(')
      .replace(/\bsqrt\(/gi, 'Math.sqrt(')
      .replace(/\babs\(/gi, 'Math.abs(')
      .replace(/\blog\(/gi, 'Math.log10(')
      .replace(/\bln\(/gi, 'Math.log(');

    // Allow only safe mathematical tokens
    const stripped = s.replace(/Math\.(PI|E|sin|cos|tan|sqrt|abs|log10|log)/g, '');
    if (!/^[0-9xX+\-*/().,%\s*]+$/.test(stripped)) {
      throw new Error('Expressão inválida');
    }
    const fn = Function('x', `"use strict"; return (${s});`);
    const out = fn(xVal ?? 0);
    if (typeof out !== 'number' || !Number.isFinite(out)) throw new Error('NaN');
    return out;
  }

  function renderPlot() {
    const canvas = st.root?.querySelector('#ut-plot-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const expr = st.root.querySelector('#ut-plot-expr')?.value || 'sin(x) * 3';
    const range = Math.max(2, Math.min(50, Number(st.root.querySelector('#ut-plot-range')?.value) || 10));
    const W = canvas.width;
    const H = canvas.height;

    ctx.fillStyle = '#040806';
    ctx.fillRect(0, 0, W, H);

    // Cartesian grid
    ctx.strokeStyle = 'rgba(84, 217, 48, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 10; i++) {
      const gx = (W / 10) * i;
      const gy = (H / 10) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
      ctx.stroke();
    }

    // X and Y axes
    ctx.strokeStyle = 'rgba(5, 175, 242, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.moveTo(W / 2, 0);
    ctx.lineTo(W / 2, H);
    ctx.stroke();

    // Curve
    ctx.strokeStyle = '#54D930';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let started = false;
    for (let px = 0; px < W; px++) {
      const x = ((px / W) * 2 - 1) * range;
      try {
        const y = evaluateMathExpression(expr, x);
        const py = H / 2 - (y / range) * (H / 2);
        if (py >= -H && py <= H * 2) {
          if (!started) {
            ctx.moveTo(px, py);
            started = true;
          } else {
            ctx.lineTo(px, py);
          }
        } else {
          started = false;
        }
      } catch {
        started = false;
      }
    }
    ctx.stroke();
  }

  function updateProgrammerCalc() {
    const aRaw = st.root?.querySelector('#ut-prog-a')?.value?.trim() || '0';
    const bRaw = st.root?.querySelector('#ut-prog-b')?.value?.trim() || '0';
    const base = Number(st.root?.querySelector('#ut-prog-base')?.value) || 10;
    const op = st.root?.querySelector('#ut-prog-op')?.value || 'NONE';

    const a = Number.parseInt(aRaw, base) || 0;
    const b = Number.parseInt(bRaw, base) || 0;
    let res = a;
    if (op === 'AND') res = a & b;
    else if (op === 'OR') res = a | b;
    else if (op === 'XOR') res = a ^ b;
    else if (op === 'NOT') res = ~a;
    else if (op === 'SHL') res = a << (b & 31);
    else if (op === 'SHR') res = a >> (b & 31);

    const unsigned = res >>> 0;
    const out = st.root?.querySelector('#ut-prog-out');
    if (out) {
      out.innerHTML = `
        <div><strong>DEC:</strong> ${res} (unsigned: ${unsigned})</div>
        <div><strong>HEX:</strong> 0x${unsigned.toString(16).toUpperCase()}</div>
        <div><strong>OCT:</strong> 0o${unsigned.toString(8)}</div>
        <div><strong>BIN:</strong> 0b${unsigned.toString(2).padStart(8, '0')}</div>
      `;
    }
  }

  // ================= 2. CALENDAR =================
  function renderCalendar() {
    const grid = st.root?.querySelector('#ut-cal-grid');
    const title = st.root?.querySelector('#ut-cal-month');
    const evList = st.root?.querySelector('#ut-cal-events');
    if (!grid || !title || !evList) return;

    const firstDay = new Date(st.calYear, st.calMonth, 1);
    const daysInMonth = new Date(st.calYear, st.calMonth + 1, 0).getDate();
    title.textContent = firstDay.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).toUpperCase();

    const headers = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
      .map((d) => `<div style="text-align:center;font-size:10px;color:#8ea696">${d}</div>`)
      .join('');
    let cells = headers;
    for (let i = 0; i < firstDay.getDay(); i++) cells += '<div></div>';

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${st.calYear}-${String(st.calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const hasEv = Array.isArray(st.agenda[iso]) && st.agenda[iso].length > 0;
      cells += `<button type="button" class="ut-cal-cell${iso === st.calSelected ? ' is-selected' : ''}${hasEv ? ' has-events' : ''}" data-cal-day="${iso}"><span>${day}</span></button>`;
    }
    grid.innerHTML = cells;
    grid.querySelectorAll('[data-cal-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.calSelected = btn.dataset.calDay;
        renderCalendar();
      });
    });

    const items = st.agenda[st.calSelected] || [];
    evList.innerHTML =
      items.length === 0
        ? `<div style="font-size:11px;color:#8ea696">Sem compromissos em ${st.calSelected}.</div>`
        : items
            .map(
              (ev, i) => `
            <div class="ut-row" style="justify-content:space-between;padding:5px 8px;background:#070d09;border:1px solid rgba(255,255,255,0.1)">
              <span style="font-size:12px">📌 ${escapeHtml(ev)}</span>
              <button type="button" class="btn btn--sm" data-del-ev="${i}">×</button>
            </div>
          `,
            )
            .join('');

    evList.querySelectorAll('[data-del-ev]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.delEv);
        if (st.agenda[st.calSelected]) {
          st.agenda[st.calSelected].splice(idx, 1);
          saveAgenda();
          renderCalendar();
        }
      });
    });
  }

  // ================= 3. POMODORO =================
  function renderPomodoro() {
    const el = st.root?.querySelector('#ut-pomo-time');
    const fill = st.root?.querySelector('#ut-pomo-fill');
    const toggleBtn = st.root?.querySelector('#ut-pomo-toggle');
    if (el) {
      const m = String(Math.floor(st.pomoRemSec / 60)).padStart(2, '0');
      const s = String(st.pomoRemSec % 60).padStart(2, '0');
      el.textContent = `${m}:${s}`;
    }
    if (fill) {
      const pct = st.pomoTotalSec > 0 ? (st.pomoRemSec / st.pomoTotalSec) * 100 : 0;
      fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    }
    if (toggleBtn) {
      toggleBtn.textContent = st.pomoRunning ? '⏸ Pausar' : '▶ Iniciar';
    }
  }

  function setPomodoroMinutes(min) {
    if (st.pomoTimer) clearInterval(st.pomoTimer);
    st.pomoTimer = null;
    st.pomoRunning = false;
    st.pomoTotalSec = Math.max(1, Math.round(min * 60));
    st.pomoRemSec = st.pomoTotalSec;
    renderPomodoro();
  }

  // ================= 4. UNITS & COLOR CONVERTER =================
  function updateUnitConverter() {
    const cat = st.root?.querySelector('#ut-conv-cat')?.value || 'len';
    const val = Number(st.root?.querySelector('#ut-conv-val')?.value) || 0;
    const out = st.root?.querySelector('#ut-conv-out');
    if (!out) return;

    if (cat === 'len') {
      out.innerHTML = `${val} m = <b>${(val / 1000).toFixed(4)} km</b> · <b>${(val * 100).toFixed(2)} cm</b> · <b>${(val * 39.3701).toFixed(2)} in</b> · <b>${(val * 3.28084).toFixed(2)} ft</b>`;
    } else if (cat === 'mass') {
      out.innerHTML = `${val} kg = <b>${(val * 1000).toFixed(1)} g</b> · <b>${(val * 2.20462).toFixed(3)} lb</b> · <b>${(val * 35.274).toFixed(2)} oz</b>`;
    } else if (cat === 'temp') {
      out.innerHTML = `${val} °C = <b>${((val * 9) / 5 + 32).toFixed(2)} °F</b> · <b>${(val + 273.15).toFixed(2)} K</b>`;
    } else {
      out.innerHTML = `${val} MB = <b>${(val * 1024).toFixed(0)} KB</b> · <b>${(val / 1024).toFixed(4)} GB</b> · <b>${(val * 1024 * 1024).toFixed(0)} B</b>`;
    }
  }

  function updateColorConverter() {
    const hex = st.root?.querySelector('#ut-color-hex')?.value || '#54D930';
    const clean = hex.replace('#', '');
    const r = Number.parseInt(clean.slice(0, 2), 16) || 0;
    const g = Number.parseInt(clean.slice(2, 4), 16) || 0;
    const b = Number.parseInt(clean.slice(4, 6), 16) || 0;
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
      else if (max === gn) h = (bn - rn) / d + 2;
      else h = (rn - gn) / d + 4;
      h *= 60;
    }
    const out = st.root?.querySelector('#ut-color-out');
    const swatch = st.root?.querySelector('#ut-color-swatch');
    if (swatch) swatch.style.background = hex;
    if (out) {
      out.innerHTML = `HEX: <b>${hex.toUpperCase()}</b> · RGB: <b>rgb(${r}, ${g}, ${b})</b> · HSL: <b>hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)</b>`;
    }
  }

  // ================= 5. KANBAN =================
  function renderKanban() {
    const cols = [
      { id: 'todo', label: 'A Fazer' },
      { id: 'doing', label: 'Em Progresso' },
      { id: 'done', label: 'Concluído' },
    ];
    const board = st.root?.querySelector('#ut-kanban-board');
    if (!board) return;

    board.innerHTML = cols
      .map((col) => {
        const cards = st.kanban
          .filter((c) => c.col === col.id)
          .map(
            (c) => `
            <div class="ut-kb-card">
              <span>${escapeHtml(c.title)}</span>
              <div class="ut-row" style="justify-content:space-between">
                <small style="color:#8ea696">${c.prio}</small>
                <div class="ut-row" style="gap:4px">
                  ${col.id !== 'todo' ? `<button type="button" class="exp-mini-btn" data-kb-move="${c.id}:left">←</button>` : ''}
                  ${col.id !== 'done' ? `<button type="button" class="exp-mini-btn" data-kb-move="${c.id}:right">→</button>` : ''}
                  <button type="button" class="exp-mini-btn" data-kb-del="${c.id}">×</button>
                </div>
              </div>
            </div>
          `,
          )
          .join('');
        return `<div class="ut-kb-col"><h4>${col.label} (${st.kanban.filter((c) => c.col === col.id).length})</h4>${cards}</div>`;
      })
      .join('');

    const order = ['todo', 'doing', 'done'];
    board.querySelectorAll('[data-kb-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [id, dir] = btn.dataset.kbMove.split(':');
        const item = st.kanban.find((c) => c.id === id);
        if (!item) return;
        const idx = order.indexOf(item.col);
        const next = dir === 'right' ? Math.min(2, idx + 1) : Math.max(0, idx - 1);
        item.col = order[next];
        saveKanban();
        renderKanban();
      });
    });

    board.querySelectorAll('[data-kb-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.kanban = st.kanban.filter((c) => c.id !== btn.dataset.kbDel);
        saveKanban();
        renderKanban();
      });
    });
  }

  // ================= 6. IMAGE / SPRITE VIEWER =================
  function renderImageViewer() {
    const img = st.root?.querySelector('#ut-img-el');
    const wrap = st.root?.querySelector('#ut-img-wrap');
    const grid = st.root?.querySelector('#ut-sprite-grid');
    const info = st.root?.querySelector('#ut-img-info');
    if (!img || !wrap) return;

    if (!st.imgSrc) {
      img.classList.add('is-hidden');
      if (info) info.textContent = 'Carregue uma imagem do PC ou clique em uma imagem no Explorer.';
      return;
    }

    img.classList.remove('is-hidden');
    img.src = st.imgSrc;
    img.style.transform = `scale(${st.imgZoom / 100}) rotate(${st.imgRotate}deg)`;
    wrap.classList.toggle('is-pixelated', st.imgPixelated);

    if (grid) {
      if (st.imgGridPx > 0) {
        const scaled = st.imgGridPx * (st.imgZoom / 100);
        grid.classList.remove('is-hidden');
        grid.style.backgroundSize = `${scaled}px ${scaled}px`;
      } else {
        grid.classList.add('is-hidden');
      }
    }
    if (info) {
      info.textContent = `${st.imgName || 'Imagem'} · Zoom ${st.imgZoom}% · ${st.imgPixelated ? 'Pixel-Art ON' : 'Suave'}`;
    }
  }

  // ================= 7. WORLD CLOCK =================
  function renderWorldClock() {
    const grid = st.root?.querySelector('#ut-clock-grid');
    if (!grid) return;
    const now = new Date();
    grid.innerHTML = WORLD_ZONES.map((z) => {
      const time = now.toLocaleTimeString('pt-BR', { timeZone: z.tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const date = now.toLocaleDateString('pt-BR', { timeZone: z.tz, weekday: 'short', day: '2-digit', month: '2-digit' });
      return `
        <div class="ut-clock-card">
          <span>${escapeHtml(z.city)}</span>
          <strong>${time}</strong>
          <small>${date} · ${z.tz}</small>
        </div>
      `;
    }).join('');
  }

  function switchTool(toolId) {
    st.activeTool = toolId;
    st.root?.querySelectorAll('[data-ut-tab]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.utTab === toolId);
    });
    for (const id of ['calc', 'calendar', 'pomodoro', 'converter', 'kanban', 'images', 'clock']) {
      st.root?.querySelector(`#ut-pane-${id}`)?.classList.toggle('is-hidden', id !== toolId);
    }
    if (toolId === 'calc' && st.calcMode === 'plot') renderPlot();
    if (toolId === 'calendar') renderCalendar();
    if (toolId === 'kanban') renderKanban();
    if (toolId === 'images') renderImageViewer();
    if (toolId === 'clock') renderWorldClock();
  }

  function mountUtilitiesWindow(container) {
    st.root = container;
    loadPersisted();

    container.innerHTML = `
      <div class="ut-shell">
        <nav class="ut-nav">
          <button type="button" class="ut-tab is-active" data-ut-tab="calc">🧮 Calculadora</button>
          <button type="button" class="ut-tab" data-ut-tab="calendar">📅 Agenda</button>
          <button type="button" class="ut-tab" data-ut-tab="pomodoro">⏱ Pomodoro</button>
          <button type="button" class="ut-tab" data-ut-tab="converter">🔄 Conversor</button>
          <button type="button" class="ut-tab" data-ut-tab="kanban">📋 Kanban</button>
          <button type="button" class="ut-tab" data-ut-tab="images">🖼 Sprites/Img</button>
          <button type="button" class="ut-tab" data-ut-tab="clock">🌍 Relógio</button>
        </nav>

        <!-- 1. CALCULADORA CIENTÍFICA / PROGRAMADOR / PLOTADOR -->
        <section class="ut-pane" id="ut-pane-calc">
          <div class="ut-subtabs">
            <button type="button" class="btn btn--primary btn--sm" data-calc-mode="sci">Científica</button>
            <button type="button" class="btn btn--sm" data-calc-mode="prog">Programador (Hex/Bin/Bitwise)</button>
            <button type="button" class="btn btn--sm" data-calc-mode="plot">Plotador f(x)</button>
          </div>

          <div class="ut-card" id="ut-calc-sci">
            <div class="ut-calc-screen">
              <div class="ut-calc-expr" id="ut-calc-expr"></div>
              <div class="ut-calc-res" id="ut-calc-res">0</div>
            </div>
            <div class="ut-calc-grid" id="ut-calc-grid"></div>
          </div>

          <div class="ut-card is-hidden" id="ut-calc-prog">
            <div class="ut-row">
              <select class="ut-select" id="ut-prog-base">
                <option value="10">Base 10 (DEC)</option>
                <option value="16">Base 16 (HEX)</option>
                <option value="2">Base 2 (BIN)</option>
                <option value="8">Base 8 (OCT)</option>
              </select>
              <input type="text" class="ut-input" id="ut-prog-a" value="255" placeholder="Valor A" />
              <select class="ut-select" id="ut-prog-op">
                <option value="NONE">Converter A</option>
                <option value="AND">A AND B</option>
                <option value="OR">A OR B</option>
                <option value="XOR">A XOR B</option>
                <option value="NOT">NOT A</option>
                <option value="SHL">A &lt;&lt; B</option>
                <option value="SHR">A &gt;&gt; B</option>
              </select>
              <input type="text" class="ut-input" id="ut-prog-b" value="15" placeholder="Valor B" />
            </div>
            <div id="ut-prog-out" style="font-size:13px;line-height:1.7;color:#54d930"></div>
          </div>

          <div class="ut-card is-hidden" id="ut-calc-plot">
            <div class="ut-row">
              <span>f(x) =</span>
              <input type="text" class="ut-input" id="ut-plot-expr" value="sin(x) * 4" style="flex:1" />
              <span>Escala ±</span>
              <input type="number" class="ut-input" id="ut-plot-range" value="10" min="2" max="50" style="width:70px" />
              <button type="button" class="btn btn--primary btn--sm" id="ut-plot-go">Plotar</button>
            </div>
            <canvas class="ut-plot-canvas" id="ut-plot-canvas" width="640" height="260"></canvas>
          </div>
        </section>

        <!-- 2. CALENDÁRIO / AGENDA -->
        <section class="ut-pane is-hidden" id="ut-pane-calendar">
          <div class="ut-card">
            <div class="ut-row" style="justify-content:space-between">
              <button type="button" class="btn btn--sm" id="ut-cal-prev">←</button>
              <strong id="ut-cal-month" style="color:#54d930"></strong>
              <button type="button" class="btn btn--sm" id="ut-cal-next">→</button>
            </div>
            <div class="ut-cal-grid" id="ut-cal-grid"></div>
          </div>
          <div class="ut-card">
            <div class="ut-row">
              <input type="text" class="ut-input" id="ut-cal-inp" style="flex:1" placeholder="Novo compromisso para a data selecionada..." />
              <button type="button" class="btn btn--primary btn--sm" id="ut-cal-add">+ Adicionar</button>
            </div>
            <div id="ut-cal-events" style="display:flex;flex-direction:column;gap:6px"></div>
          </div>
        </section>

        <!-- 3. TIMER / POMODORO -->
        <section class="ut-pane is-hidden" id="ut-pane-pomodoro">
          <div class="ut-card">
            <div class="ut-row" style="justify-content:center">
              <button type="button" class="btn btn--sm" data-pomo-min="25">Foco 25m</button>
              <button type="button" class="btn btn--sm" data-pomo-min="5">Pausa 5m</button>
              <button type="button" class="btn btn--sm" data-pomo-min="15">Longa 15m</button>
              <input type="number" class="ut-input" id="ut-pomo-custom" value="10" min="1" max="180" style="width:68px" />
              <button type="button" class="btn btn--sm" id="ut-pomo-set">Definir min</button>
            </div>
            <div class="ut-pomo-time" id="ut-pomo-time">25:00</div>
            <div class="ut-pomo-bar"><div id="ut-pomo-fill"></div></div>
            <div class="ut-row" style="justify-content:center">
              <button type="button" class="btn btn--primary" id="ut-pomo-toggle">▶ Iniciar</button>
              <button type="button" class="btn" id="ut-pomo-reset">↻ Resetar</button>
            </div>
          </div>
        </section>

        <!-- 4. CONVERSOR DE UNIDADES E CORES -->
        <section class="ut-pane is-hidden" id="ut-pane-converter">
          <div class="ut-card">
            <strong style="color:#54d930">Unidades</strong>
            <div class="ut-row">
              <select class="ut-select" id="ut-conv-cat">
                <option value="len">Comprimento (metros)</option>
                <option value="mass">Massa (kg)</option>
                <option value="temp">Temperatura (°C)</option>
                <option value="data">Dados (MB)</option>
              </select>
              <input type="number" class="ut-input" id="ut-conv-val" value="10" />
            </div>
            <div id="ut-conv-out" style="font-size:13px;color:#05aff2"></div>
          </div>

          <div class="ut-card">
            <strong style="color:#54d930">Cores (HEX ↔ RGB ↔ HSL)</strong>
            <div class="ut-row">
              <input type="color" id="ut-color-hex" value="#54D930" style="width:48px;height:34px;border:none;background:none;cursor:pointer" />
              <div id="ut-color-swatch" style="width:36px;height:34px;border:1px solid #fff;background:#54D930"></div>
              <div id="ut-color-out" style="font-size:12px"></div>
            </div>
          </div>
        </section>

        <!-- 5. KANBAN -->
        <section class="ut-pane is-hidden" id="ut-pane-kanban">
          <div class="ut-row">
            <input type="text" class="ut-input" id="ut-kb-inp" style="flex:1" placeholder="Nova tarefa no Kanban..." />
            <select class="ut-select" id="ut-kb-prio">
              <option value="alta">Alta</option>
              <option value="media" selected>Média</option>
              <option value="baixa">Baixa</option>
            </select>
            <button type="button" class="btn btn--primary btn--sm" id="ut-kb-add">+ Tarefa</button>
          </div>
          <div class="ut-kanban" id="ut-kanban-board"></div>
        </section>

        <!-- 6. VISUALIZADOR DE IMAGENS / SPRITES -->
        <section class="ut-pane is-hidden" id="ut-pane-images">
          <div class="ut-row">
            <input type="file" id="ut-img-inp" accept="image/*" class="is-hidden" />
            <button type="button" class="btn btn--primary btn--sm" id="ut-img-pick">📂 Abrir Imagem</button>
            <button type="button" class="btn btn--sm" id="ut-img-zin">🔍+</button>
            <button type="button" class="btn btn--sm" id="ut-img-zout">🔍-</button>
            <button type="button" class="btn btn--sm" id="ut-img-rot">↻ 90°</button>
            <button type="button" class="btn btn--sm" id="ut-img-pix">Pixel-Art: ON</button>
            <select class="ut-select" id="ut-img-grid">
              <option value="0">Grade: OFF</option>
              <option value="8">Sprite 8px</option>
              <option value="16">Sprite 16px</option>
              <option value="32">Sprite 32px</option>
            </select>
          </div>
          <div id="ut-img-info" style="font-size:11px;color:#05aff2"></div>
          <div class="ut-img-stage">
            <div class="ut-img-wrap is-pixelated" id="ut-img-wrap">
              <img id="ut-img-el" class="is-hidden" alt="Preview de imagem ou sprite" />
              <div class="ut-sprite-grid is-hidden" id="ut-sprite-grid"></div>
            </div>
          </div>
        </section>

        <!-- 7. RELÓGIO MUNDIAL -->
        <section class="ut-pane is-hidden" id="ut-pane-clock">
          <div class="ut-clock-grid" id="ut-clock-grid"></div>
        </section>
      </div>
    `;

    // Main tool tabs
    container.querySelectorAll('[data-ut-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTool(btn.dataset.utTab));
    });

    // Calculator subtabs & keypad
    container.querySelectorAll('[data-calc-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.calcMode = btn.dataset.calcMode;
        container.querySelectorAll('[data-calc-mode]').forEach((b) => {
          b.classList.toggle('btn--primary', b.dataset.calcMode === st.calcMode);
        });
        container.querySelector('#ut-calc-sci')?.classList.toggle('is-hidden', st.calcMode !== 'sci');
        container.querySelector('#ut-calc-prog')?.classList.toggle('is-hidden', st.calcMode !== 'prog');
        container.querySelector('#ut-calc-plot')?.classList.toggle('is-hidden', st.calcMode !== 'plot');
        if (st.calcMode === 'prog') updateProgrammerCalc();
        if (st.calcMode === 'plot') renderPlot();
      });
    });

    const keys = [
      'sin(', 'cos(', 'tan(', 'sqrt(', 'C',
      'log(', 'ln(', '(', ')', '⌫',
      '7', '8', '9', '/', '^',
      '4', '5', '6', '*', 'pi',
      '1', '2', '3', '-', 'e',
      '0', '.', '%', '+', '=',
    ];
    const grid = container.querySelector('#ut-calc-grid');
    if (grid) {
      grid.innerHTML = keys
        .map(
          (k) => `<button type="button" class="ut-calc-key${k === '=' ? ' ut-calc-key--eq' : ''}" data-ckey="${k}">${k}</button>`,
        )
        .join('');
      grid.querySelectorAll('[data-ckey]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.ckey;
          if (k === 'C') {
            st.calcExpr = '';
            st.calcRes = '0';
          } else if (k === '⌫') {
            st.calcExpr = st.calcExpr.slice(0, -1);
          } else if (k === '=') {
            try {
              const out = evaluateMathExpression(st.calcExpr || '0', 0);
              st.calcRes = String(Number(out.toFixed(8)));
            } catch {
              st.calcRes = 'ERRO';
            }
          } else {
            st.calcExpr += k;
          }
          container.querySelector('#ut-calc-expr').textContent = st.calcExpr;
          container.querySelector('#ut-calc-res').textContent = st.calcRes;
        });
      });
    }

    for (const id of ['#ut-prog-base', '#ut-prog-a', '#ut-prog-op', '#ut-prog-b']) {
      container.querySelector(id)?.addEventListener('input', updateProgrammerCalc);
      container.querySelector(id)?.addEventListener('change', updateProgrammerCalc);
    }
    container.querySelector('#ut-plot-go')?.addEventListener('click', renderPlot);

    // Calendar events
    container.querySelector('#ut-cal-prev')?.addEventListener('click', () => {
      st.calMonth -= 1;
      if (st.calMonth < 0) {
        st.calMonth = 11;
        st.calYear -= 1;
      }
      renderCalendar();
    });
    container.querySelector('#ut-cal-next')?.addEventListener('click', () => {
      st.calMonth += 1;
      if (st.calMonth > 11) {
        st.calMonth = 0;
        st.calYear += 1;
      }
      renderCalendar();
    });
    container.querySelector('#ut-cal-add')?.addEventListener('click', () => {
      const inp = container.querySelector('#ut-cal-inp');
      const txt = inp?.value?.trim();
      if (!txt) return;
      if (!Array.isArray(st.agenda[st.calSelected])) st.agenda[st.calSelected] = [];
      st.agenda[st.calSelected].push(txt);
      inp.value = '';
      saveAgenda();
      renderCalendar();
    });

    // Pomodoro events
    container.querySelectorAll('[data-pomo-min]').forEach((btn) => {
      btn.addEventListener('click', () => setPomodoroMinutes(Number(btn.dataset.pomoMin)));
    });
    container.querySelector('#ut-pomo-set')?.addEventListener('click', () => {
      const mins = Number(container.querySelector('#ut-pomo-custom')?.value) || 10;
      setPomodoroMinutes(mins);
    });
    container.querySelector('#ut-pomo-toggle')?.addEventListener('click', () => {
      if (st.pomoRunning) {
        clearInterval(st.pomoTimer);
        st.pomoTimer = null;
        st.pomoRunning = false;
      } else {
        st.pomoRunning = true;
        st.pomoTimer = setInterval(() => {
          if (st.pomoRemSec > 0) {
            st.pomoRemSec -= 1;
            renderPomodoro();
          } else {
            clearInterval(st.pomoTimer);
            st.pomoTimer = null;
            st.pomoRunning = false;
            beepDone();
            renderPomodoro();
          }
        }, 1000);
      }
      renderPomodoro();
    });
    container.querySelector('#ut-pomo-reset')?.addEventListener('click', () => {
      setPomodoroMinutes(st.pomoTotalSec / 60);
    });

    // Converters
    container.querySelector('#ut-conv-cat')?.addEventListener('change', updateUnitConverter);
    container.querySelector('#ut-conv-val')?.addEventListener('input', updateUnitConverter);
    container.querySelector('#ut-color-hex')?.addEventListener('input', updateColorConverter);
    updateUnitConverter();
    updateColorConverter();

    // Kanban
    container.querySelector('#ut-kb-add')?.addEventListener('click', () => {
      const inp = container.querySelector('#ut-kb-inp');
      const prio = container.querySelector('#ut-kb-prio')?.value || 'media';
      const title = inp?.value?.trim();
      if (!title) return;
      st.kanban.push({ id: `k_${Date.now()}`, title, col: 'todo', prio });
      inp.value = '';
      saveKanban();
      renderKanban();
    });

    // Image / Sprite viewer
    const imgInp = container.querySelector('#ut-img-inp');
    container.querySelector('#ut-img-pick')?.addEventListener('click', () => imgInp?.click());
    imgInp?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      st.imgSrc = URL.createObjectURL(file);
      st.imgName = file.name;
      st.imgZoom = 100;
      st.imgRotate = 0;
      renderImageViewer();
      ev.target.value = '';
    });
    container.querySelector('#ut-img-zin')?.addEventListener('click', () => {
      st.imgZoom = Math.min(400, st.imgZoom + 25);
      renderImageViewer();
    });
    container.querySelector('#ut-img-zout')?.addEventListener('click', () => {
      st.imgZoom = Math.max(25, st.imgZoom - 25);
      renderImageViewer();
    });
    container.querySelector('#ut-img-rot')?.addEventListener('click', () => {
      st.imgRotate = (st.imgRotate + 90) % 360;
      renderImageViewer();
    });
    container.querySelector('#ut-img-pix')?.addEventListener('click', (ev) => {
      st.imgPixelated = !st.imgPixelated;
      ev.currentTarget.textContent = st.imgPixelated ? 'Pixel-Art: ON' : 'Pixel-Art: OFF';
      renderImageViewer();
    });
    container.querySelector('#ut-img-grid')?.addEventListener('change', (ev) => {
      st.imgGridPx = Number(ev.target.value) || 0;
      renderImageViewer();
    });

    // Live World Clock
    if (st.clockTimer) clearInterval(st.clockTimer);
    renderWorldClock();
    st.clockTimer = setInterval(renderWorldClock, 1000);
    renderPomodoro();
  }

  function openUtilitiesApp(initialTool) {
    OS.wm?.openCustomWindow({
      id: 'utilities',
      title: 'Utilitários // Calc · Agenda · Pomodoro · Kanban · Sprites · Relógio',
      shortTitle: 'Utilitários',
      icon: '🧰',
      tag: '7 FERRAMENTAS',
      accent: '#05AFF2',
      width: 900,
      height: 620,
      persistent: true,
      mount: mountUtilitiesWindow,
    });
    if (typeof initialTool === 'string') {
      setTimeout(() => switchTool(initialTool), 20);
    }
  }

  function openImageInViewer(entry) {
    st.imgSrc = `/api/storage/file?path=${encodeURIComponent(entry.relativePath)}&inline=1`;
    st.imgName = entry.name;
    st.imgZoom = 100;
    st.imgRotate = 0;
    openUtilitiesApp('images');
    setTimeout(renderImageViewer, 30);
  }

  function init() {
    OS.openUtilities = openUtilitiesApp;
    OS.openImageInViewer = openImageInViewer;
    OS.registerNativeApp?.('utilities', () => openUtilitiesApp());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
