/**
 * Cyberdeck OS Native App: CyberOffice Internal Suite (PC-Focused)
 * Separate from Zine / Bloco de Notas:
 *  - Documentos (Docs): Rich editor (selection-preserving formatting), Save to OS Storage, Import/Export .docx & .pdf
 *  - Planilhas (Sheets): 10x20 DOM-preserving grid (smooth Tab/Enter/click navigation), fixed formula engine
 *    (=SUM/SOMA, =AVG/MEDIA, =MIN, =MAX, =COUNT/CONTAR ignoring empty cells + compound expressions), Save, Import/Export .csv & .pdf
 *  - Apresentações (Slides): Multi-slide deck, interactive Fullscreen presenter (Arrow keys / Space / Click), Save & PDF export
 *  - Leitor de PDF: Native PDF viewer for local/OS files + "Extrair Texto -> Docs"
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const SHEET_COLS = 10;
  const SHEET_ROWS = 20;

  const st = {
    root: null,
    activeTab: 'docs', // 'docs' | 'sheets' | 'slides' | 'pdf'
    docTitle: 'Relatorio_Cyberdeck',
    sheetTitle: 'Planilha_Orcamento',
    sheetRaw: {}, // "A1" -> raw string
    selectedCell: 'A1',
    sheetBuilt: false,
    slidesTitle: 'Apresentacao_OS',
    slides: [
      {
        title: 'Cyberdeck Web OS',
        body: '• Arquitetura modular REA\n• Pacote Office interno sem nuvem externa\n• Exportação direta para .docx e .pdf',
        accent: '#54D930',
      },
      {
        title: 'Próximos Passos',
        body: '• Edite este slide livremente\n• Use "+ Novo Slide" ou "▶ Apresentar"\n• Salve no storage local do servidor',
        accent: '#05AFF2',
      },
    ],
    activeSlideIdx: 0,
    slidesKeyBound: false,
    pdfObjectUrl: null,
    pdfCurrentFile: null,
    pdfCurrentStoragePath: null,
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

  function safeSlug(str, fallback) {
    return (
      String(str || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48) || fallback
    );
  }

  function colLetter(c) {
    return String.fromCharCode(65 + c);
  }

  // ================= SPREADSHEET FORMULA ENGINE (BUGFIXES APPLIED) =================
  function parseCellRef(ref) {
    const m = /^([A-J])(\d{1,2})$/i.exec(String(ref || '').trim());
    if (!m) return null;
    const col = m[1].toUpperCase().charCodeAt(0) - 65;
    const row = Number.parseInt(m[2], 10);
    if (col < 0 || col >= SHEET_COLS || row < 1 || row > SHEET_ROWS) return null;
    return { col, row, key: `${m[1].toUpperCase()}${row}` };
  }

  function expandRange(aRef, bRef) {
    const a = parseCellRef(aRef);
    const b = parseCellRef(bRef);
    if (!a || !b) return [];
    const keys = [];
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        keys.push(`${colLetter(c)}${r}`);
      }
    }
    return keys;
  }

  function parseNumericValue(valStr) {
    const trimmed = String(valStr ?? '').trim();
    if (!trimmed) return null; // Empty cells are NOT 0!
    const normalized = trimmed.replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }

  function evaluateAggregate(fnRaw, argsStr, visited) {
    const fn = fnRaw
      .toUpperCase()
      .replace('SOMA', 'SUM')
      .replace('MÉDIA', 'AVG')
      .replace('MEDIA', 'AVG')
      .replace('CONTAR', 'COUNT');
    const tokens = argsStr
      .split(/[;,]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const nums = [];
    for (const tok of tokens) {
      const rangeMatch = /^([A-J]\d{1,2}):([A-J]\d{1,2})$/i.exec(tok);
      if (rangeMatch) {
        const refs = expandRange(rangeMatch[1], rangeMatch[2]);
        for (const rk of refs) {
          const val = evaluateCell(rk, new Set(visited));
          const n = parseNumericValue(val);
          if (n !== null) nums.push(n);
        }
      } else if (parseCellRef(tok)) {
        const val = evaluateCell(tok.toUpperCase(), new Set(visited));
        const n = parseNumericValue(val);
        if (n !== null) nums.push(n);
      } else {
        const n = parseNumericValue(tok);
        if (n !== null) nums.push(n);
      }
    }
    if (fn === 'COUNT') return nums.length;
    if (nums.length === 0) return 0;
    if (fn === 'SUM') return Number(nums.reduce((a, b) => a + b, 0).toFixed(6));
    if (fn === 'AVG') return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(6));
    if (fn === 'MIN') return Math.min(...nums);
    if (fn === 'MAX') return Math.max(...nums);
    return 0;
  }

  function evaluateCell(key, visited) {
    const raw = String(st.sheetRaw[key] ?? '').trim();
    if (!raw) return '';
    if (!raw.startsWith('=')) return raw;
    if (visited.has(key)) return '#CYCLE';
    visited.add(key);

    let expr = raw.slice(1).trim();

    // 1. Evaluate aggregate functions inline (supports compound expressions like =SUM(A1:A3)*2+10 and PT aliases)
    expr = expr.replace(
      /\b(SUM|SOMA|AVG|MEDIA|MÉDIA|MIN|MAX|COUNT|CONTAR)\(([^()]+)\)/gi,
      (_, fnName, argsStr) => String(evaluateAggregate(fnName, argsStr, visited)),
    );

    // 2. Substitute individual cell references
    let sawCycle = false;
    const replaced = expr.replace(/\b([A-J]\d{1,2})\b/gi, (_, cellId) => {
      const ev = evaluateCell(cellId.toUpperCase(), new Set(visited));
      if (ev === '#CYCLE') {
        sawCycle = true;
        return '0';
      }
      const n = parseNumericValue(ev);
      return n !== null ? String(n) : '0';
    });
    if (sawCycle) return '#CYCLE';

    if (!/^[0-9+\-*/().\s]+$/.test(replaced)) {
      return '#ERR';
    }
    try {
      const out = Function(`"use strict"; return (${replaced});`)();
      if (!Number.isFinite(out)) return '#ERR';
      return String(Number(out.toFixed(4)));
    } catch {
      return '#ERR';
    }
  }

  // ================= DOCS & STATUSBAR HELPERS =================
  function getDocPlainParagraphs() {
    const paper = st.root?.querySelector('#off-doc-paper');
    if (!paper) return [''];
    const text = paper.innerText || paper.textContent || '';
    return text.split(/\r?\n/);
  }

  function updateStatusBar() {
    const stat = st.root?.querySelector('#off-status-left');
    if (!stat) return;
    if (st.activeTab === 'docs') {
      const paper = st.root?.querySelector('#off-doc-paper');
      const text = (paper?.innerText || '').trim();
      const words = text ? text.split(/\s+/).length : 0;
      stat.textContent = `Docs · ${words} palavras · ${text.length} caracteres`;
    } else if (st.activeTab === 'sheets') {
      const filled = Object.values(st.sheetRaw).filter((v) => String(v || '').trim() !== '').length;
      const val = evaluateCell(st.selectedCell, new Set());
      stat.textContent = `Planilhas · Célula ${st.selectedCell} = ${val || '(vazia)'} · ${filled} preenchida(s)`;
    } else if (st.activeTab === 'slides') {
      stat.textContent = `Slides · Slide ${st.activeSlideIdx + 1} de ${st.slides.length}`;
    } else if (st.activeTab === 'pdf') {
      stat.textContent = `Leitor PDF · ${st.pdfCurrentFile?.name || st.pdfCurrentStoragePath || 'Aguardando arquivo'}`;
    }
  }

  async function triggerBinaryDownload(url, payload, fallbackFileName) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(errJson.error || `HTTP ${res.status}`);
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fallbackFileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  }

  async function saveToOsStorage(relPath, content) {
    const res = await fetch('/api/storage/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: relPath, content, encoding: 'utf8' }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao gravar no storage do OS.');
    return data.entry;
  }

  // ================= RENDERING PER TAB =================
  function switchTab(tab) {
    st.activeTab = tab;
    st.root?.querySelectorAll('[data-off-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.offTab === tab);
    });
    for (const id of ['docs', 'sheets', 'slides', 'pdf']) {
      st.root?.querySelector(`#off-pane-${id}`)?.classList.toggle('is-hidden', id !== tab);
    }
    if (tab === 'sheets') ensureSheetGridAndRefresh();
    if (tab === 'slides') renderSlidesUi();
    updateStatusBar();
  }

  function focusSheetCell(key) {
    const inp = st.root?.querySelector(`#off-sheet-table input.cell-inp[data-cell="${key}"]`);
    if (inp) inp.focus();
  }

  function refreshSheetDisplay() {
    const table = st.root?.querySelector('#off-sheet-table');
    if (!table) return;
    const activeEl = document.activeElement;
    table.querySelectorAll('input.cell-inp').forEach((inp) => {
      const key = inp.dataset.cell;
      inp.classList.toggle('is-selected', key === st.selectedCell);
      if (inp !== activeEl) {
        inp.value = evaluateCell(key, new Set());
      }
    });
    const formulaRef = st.root.querySelector('#off-formula-ref');
    const formulaInp = st.root.querySelector('#off-formula-input');
    if (formulaRef) formulaRef.textContent = st.selectedCell;
    if (formulaInp && document.activeElement !== formulaInp) {
      formulaInp.value = st.sheetRaw[st.selectedCell] ?? '';
    }
    updateStatusBar();
  }

  function ensureSheetGridAndRefresh() {
    const table = st.root?.querySelector('#off-sheet-table');
    if (!table) return;
    if (!st.sheetBuilt || table.querySelectorAll('input.cell-inp').length === 0) {
      let head = '<thead><tr><th class="row-hdr">#</th>';
      for (let c = 0; c < SHEET_COLS; c++) head += `<th>${colLetter(c)}</th>`;
      head += '</tr></thead>';

      let body = '<tbody>';
      for (let r = 1; r <= SHEET_ROWS; r++) {
        body += `<tr><th class="row-hdr">${r}</th>`;
        for (let c = 0; c < SHEET_COLS; c++) {
          const key = `${colLetter(c)}${r}`;
          body += `<td><input type="text" class="cell-inp" data-cell="${key}" data-col="${c}" data-row="${r}" /></td>`;
        }
        body += '</tr>';
      }
      body += '</tbody>';
      table.innerHTML = head + body;
      st.sheetBuilt = true;

      table.querySelectorAll('input.cell-inp').forEach((inp) => {
        const key = inp.dataset.cell;
        const col = Number(inp.dataset.col);
        const row = Number(inp.dataset.row);
        let originalBeforeFocus = '';

        inp.addEventListener('focus', () => {
          st.selectedCell = key;
          originalBeforeFocus = st.sheetRaw[key] ?? '';
          inp.value = originalBeforeFocus;
          refreshSheetDisplay();
        });

        inp.addEventListener('input', () => {
          st.sheetRaw[key] = inp.value;
          const formulaInp = st.root?.querySelector('#off-formula-input');
          if (formulaInp) formulaInp.value = inp.value;
          // Live update dependent cells without disturbing current input!
          refreshSheetDisplay();
        });

        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            st.sheetRaw[key] = inp.value;
            const nextRow = Math.min(SHEET_ROWS, row + (ev.shiftKey ? -1 : 1));
            focusSheetCell(`${colLetter(col)}${Math.max(1, nextRow)}`);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            st.sheetRaw[key] = originalBeforeFocus;
            inp.value = originalBeforeFocus;
            inp.blur();
          } else if (ev.key === 'ArrowDown' && ev.altKey) {
            ev.preventDefault();
            focusSheetCell(`${colLetter(col)}${Math.min(SHEET_ROWS, row + 1)}`);
          } else if (ev.key === 'ArrowUp' && ev.altKey) {
            ev.preventDefault();
            focusSheetCell(`${colLetter(col)}${Math.max(1, row - 1)}`);
          }
        });

        inp.addEventListener('blur', () => {
          st.sheetRaw[key] = inp.value;
          // Update evaluated value cleanly in place (NEVER rebuild table DOM!)
          inp.value = evaluateCell(key, new Set());
          refreshSheetDisplay();
        });
      });
    }

    refreshSheetDisplay();
  }

  function parseCsvIntoSheet(csvText) {
    const next = {};
    const lines = String(csvText || '').split(/\r?\n/);
    for (let r = 0; r < Math.min(SHEET_ROWS, lines.length); r++) {
      const line = lines[r];
      if (!line) continue;
      const cells = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i += 1;
          } else {
            inQuotes = !inQuotes;
          }
        } else if ((ch === ',' || ch === ';') && !inQuotes) {
          cells.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur);
      for (let c = 0; c < Math.min(SHEET_COLS, cells.length); c++) {
        const val = cells[c].trim();
        if (val !== '') {
          next[`${colLetter(c)}${r + 1}`] = val;
        }
      }
    }
    st.sheetRaw = next;
    ensureSheetGridAndRefresh();
  }

  function renderSlidesUi() {
    const thumbs = st.root?.querySelector('#off-slide-thumbs');
    const preview = st.root?.querySelector('#off-slide-canvas');
    const titleInp = st.root?.querySelector('#off-sl-item-title');
    const bodyInp = st.root?.querySelector('#off-sl-item-body');
    const accentSel = st.root?.querySelector('#off-sl-item-accent');
    if (!thumbs || !preview) return;

    if (st.activeSlideIdx >= st.slides.length) st.activeSlideIdx = Math.max(0, st.slides.length - 1);
    const cur = st.slides[st.activeSlideIdx] || { title: '', body: '', accent: '#54D930' };

    thumbs.innerHTML = st.slides
      .map(
        (sl, idx) => `
        <button type="button" class="off-thumb${idx === st.activeSlideIdx ? ' is-active' : ''}" data-slide-idx="${idx}" style="--sl-accent:${sl.accent}">
          <strong>#${idx + 1} ${escapeHtml(sl.title || 'Sem título')}</strong>
        </button>
      `,
      )
      .join('');

    thumbs.querySelectorAll('[data-slide-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.activeSlideIdx = Number(btn.dataset.slideIdx);
        renderSlidesUi();
      });
    });

    preview.style.setProperty('--sl-accent', cur.accent);
    preview.innerHTML = `
      <h2>${escapeHtml(cur.title || 'Slide')}</h2>
      <pre>${escapeHtml(cur.body || '')}</pre>
      <div style="margin-top:auto;padding-top:12px;font-size:11px;color:#8ea696;display:flex;justify-content:space-between;width:100%">
        <span>Slide ${st.activeSlideIdx + 1} / ${st.slides.length}</span>
        <span>← → ou clique para navegar na apresentação</span>
      </div>
    `;

    if (titleInp && document.activeElement !== titleInp) titleInp.value = cur.title;
    if (bodyInp && document.activeElement !== bodyInp) bodyInp.value = cur.body;
    if (accentSel) accentSel.value = cur.accent;
    updateStatusBar();
  }

  function stepSlide(delta) {
    if (st.slides.length <= 1) return;
    st.activeSlideIdx = Math.max(0, Math.min(st.slides.length - 1, st.activeSlideIdx + delta));
    renderSlidesUi();
  }

  // ================= OPEN EXTERNAL FILE FROM EXPLORER =================
  async function openOfficeFileFromExplorer(entry) {
    openOfficeApp();
    await new Promise((r) => setTimeout(r, 40));

    if (entry.ext === '.pdf') {
      switchTab('pdf');
      st.pdfCurrentStoragePath = entry.relativePath;
      st.pdfCurrentFile = null;
      const frame = st.root?.querySelector('#off-pdf-frame');
      const label = st.root?.querySelector('#off-pdf-name');
      if (frame) frame.src = `/api/storage/file?path=${encodeURIComponent(entry.relativePath)}&inline=1`;
      if (label) label.textContent = `OS://storage/${entry.relativePath}`;
      updateStatusBar();
      return;
    }

    if (entry.ext === '.csv') {
      switchTab('sheets');
      try {
        const res = await fetch(`/api/storage/file?path=${encodeURIComponent(entry.relativePath)}&inline=1`);
        const text = await res.text();
        st.sheetTitle = entry.name.replace(/\.csv$/i, '');
        const t = st.root?.querySelector('#off-sheet-title');
        if (t) t.value = st.sheetTitle;
        parseCsvIntoSheet(text);
        showToast(`Importado .csv: ${entry.name}`);
      } catch {
        showToast('Falha ao abrir .csv.', true);
      }
      return;
    }

    if (entry.ext === '.docx') {
      switchTab('docs');
      try {
        const res = await fetch('/api/office/import/docx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storagePath: entry.relativePath }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao importar .docx.');
        const titleEl = st.root?.querySelector('#off-doc-title');
        const paper = st.root?.querySelector('#off-doc-paper');
        st.docTitle = entry.name.replace(/\.docx$/i, '');
        if (titleEl) titleEl.value = st.docTitle;
        if (paper) {
          paper.innerHTML = (data.paragraphs || [])
            .map((p) => `<p>${escapeHtml(p) || '&nbsp;'}</p>`)
            .join('');
        }
        updateStatusBar();
        showToast(`Importado .docx: ${entry.name}`);
      } catch (err) {
        showToast(err.message || 'Erro ao importar .docx.', true);
      }
      return;
    }

    // Native JSON office formats (.cdoc / .csheet / .cslide)
    try {
      const res = await fetch(`/api/storage/file?path=${encodeURIComponent(entry.relativePath)}&inline=1`);
      const json = await res.json();
      if (entry.ext === '.cdoc') {
        switchTab('docs');
        st.docTitle = json.title || entry.name;
        const titleEl = st.root?.querySelector('#off-doc-title');
        const paper = st.root?.querySelector('#off-doc-paper');
        if (titleEl) titleEl.value = st.docTitle;
        if (paper) paper.innerHTML = json.html || `<p>${escapeHtml(json.text || '')}</p>`;
        updateStatusBar();
      } else if (entry.ext === '.csheet') {
        switchTab('sheets');
        st.sheetTitle = json.title || entry.name;
        st.sheetRaw = json.cells || {};
        const t = st.root?.querySelector('#off-sheet-title');
        if (t) t.value = st.sheetTitle;
        ensureSheetGridAndRefresh();
      } else if (entry.ext === '.cslide') {
        switchTab('slides');
        st.slidesTitle = json.title || entry.name;
        st.slides = Array.isArray(json.slides) && json.slides.length > 0 ? json.slides : st.slides;
        st.activeSlideIdx = 0;
        const t = st.root?.querySelector('#off-slides-title');
        if (t) t.value = st.slidesTitle;
        renderSlidesUi();
      }
      showToast(`Aberto: ${entry.name}`);
    } catch {
      showToast('Falha ao abrir arquivo Office.', true);
    }
  }

  // ================= WINDOW MOUNTING =================
  function mountOfficeWindow(container) {
    st.root = container;
    st.sheetBuilt = false;

    container.innerHTML = `
      <div class="off-shell">
        <div class="off-topbar">
          <div class="off-tabs">
            <button type="button" class="off-tab is-active" data-off-tab="docs">📝 Documentos</button>
            <button type="button" class="off-tab" data-off-tab="sheets">📊 Planilhas</button>
            <button type="button" class="off-tab" data-off-tab="slides">📽 Slides</button>
            <button type="button" class="off-tab" data-off-tab="pdf">📕 Leitor PDF</button>
          </div>
          <button type="button" class="btn btn--sm" id="off-btn-explorer">📁 Abrir no Explorer</button>
        </div>

        <!-- TAB 1: DOCUMENTOS (DOCS) -->
        <section class="off-pane" id="off-pane-docs">
          <div class="off-ribbon">
            <input type="text" class="off-title-input" id="off-doc-title" value="${escapeHtml(st.docTitle)}" placeholder="Título do documento" />
            <button type="button" class="off-fmt-btn" data-exec="bold" title="Negrito"><b>B</b></button>
            <button type="button" class="off-fmt-btn" data-exec="italic" title="Itálico"><i>I</i></button>
            <button type="button" class="off-fmt-btn" data-exec="underline" title="Sublinhado"><u>U</u></button>
            <button type="button" class="off-fmt-btn" data-exec="formatBlock" data-exec-val="H2" title="Subtítulo H2">H2</button>
            <button type="button" class="off-fmt-btn" data-exec="insertUnorderedList" title="Lista">• Lista</button>
            <button type="button" class="btn btn--primary btn--sm" id="off-doc-save">💾 Salvar OS</button>
            <input type="file" id="off-docx-import-inp" accept=".docx" class="is-hidden" />
            <button type="button" class="btn btn--sm" id="off-doc-imp-docx">📥 Importar .docx</button>
            <button type="button" class="btn btn--sm" id="off-doc-exp-docx">📤 Exportar .docx</button>
            <button type="button" class="btn btn--pqc btn--sm" id="off-doc-exp-pdf">📕 Exportar .pdf</button>
          </div>
          <div class="off-doc-stage">
            <div class="off-doc-paper" id="off-doc-paper" contenteditable="true">
              <h2>Documento CyberOffice</h2>
              <p>Escreva seu documento aqui. Você pode salvar no storage do Cyberdeck OS, importar arquivos <b>.docx</b> ou exportar diretamente para <b>.docx</b> e <b>.pdf</b>.</p>
            </div>
          </div>
        </section>

        <!-- TAB 2: PLANILHAS (SHEETS) -->
        <section class="off-pane is-hidden" id="off-pane-sheets">
          <div class="off-ribbon">
            <input type="text" class="off-title-input" id="off-sheet-title" value="${escapeHtml(st.sheetTitle)}" placeholder="Nome da planilha" />
            <button type="button" class="btn btn--primary btn--sm" id="off-sheet-save">💾 Salvar OS</button>
            <input type="file" id="off-csv-import-inp" accept=".csv,.txt" class="is-hidden" />
            <button type="button" class="btn btn--sm" id="off-sheet-imp-csv">📥 Importar .csv</button>
            <button type="button" class="btn btn--sm" id="off-sheet-csv">📤 Exportar .csv</button>
            <button type="button" class="btn btn--pqc btn--sm" id="off-sheet-pdf">📕 Exportar .pdf</button>
            <span style="font-size:10px;color:#8ea696">Fórmulas: =SUM/SOMA(A1:A5), =AVG/MEDIA(...), =MIN, =MAX, =COUNT, =A1+B1</span>
          </div>
          <div class="off-formula-bar">
            <strong style="color:#54d930" id="off-formula-ref">A1</strong>
            <span>fx</span>
            <input type="text" class="off-title-input" id="off-formula-input" style="flex:1" placeholder="Valor ou fórmula (ex: =SOMA(A1:A4))" />
          </div>
          <div class="off-sheet-wrap">
            <table class="off-sheet" id="off-sheet-table"></table>
          </div>
        </section>

        <!-- TAB 3: APRESENTAÇÕES (SLIDES) -->
        <section class="off-pane is-hidden" id="off-pane-slides">
          <div class="off-ribbon">
            <input type="text" class="off-title-input" id="off-slides-title" value="${escapeHtml(st.slidesTitle)}" placeholder="Nome do deck" />
            <button type="button" class="btn btn--sm" id="off-sl-add">+ Novo Slide</button>
            <button type="button" class="btn btn--sm" id="off-sl-del">🗑 Remover</button>
            <button type="button" class="btn btn--sm" id="off-sl-prev" title="Slide anterior">◀</button>
            <button type="button" class="btn btn--sm" id="off-sl-next" title="Próximo slide">▶</button>
            <button type="button" class="btn btn--primary btn--sm" id="off-sl-present">🖥 Apresentar</button>
            <button type="button" class="btn btn--sm" id="off-sl-save">💾 Salvar OS</button>
            <button type="button" class="btn btn--pqc btn--sm" id="off-sl-pdf">📕 Exportar .pdf</button>
          </div>
          <div class="off-slides-layout">
            <div class="off-slide-thumbs" id="off-slide-thumbs"></div>
            <div class="off-slide-editor">
              <div class="off-slide-canvas" id="off-slide-canvas" tabindex="0"></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <input type="text" class="off-title-input" id="off-sl-item-title" style="flex:1" placeholder="Título do slide" />
                <select class="off-title-input" id="off-sl-item-accent" style="min-width:120px">
                  <option value="#54D930">Verde Neon</option>
                  <option value="#05AFF2">Ciano Neon</option>
                  <option value="#F2A03D">Âmbar</option>
                  <option value="#F25430">Coral</option>
                </select>
              </div>
              <textarea class="off-title-input" id="off-sl-item-body" rows="5" placeholder="Tópicos do slide..."></textarea>
            </div>
          </div>
        </section>

        <!-- TAB 4: LEITOR DE PDF -->
        <section class="off-pane is-hidden" id="off-pane-pdf">
          <div class="off-ribbon">
            <input type="file" id="off-pdf-open-inp" accept=".pdf" class="is-hidden" />
            <button type="button" class="btn btn--primary btn--sm" id="off-pdf-btn-pick">📂 Abrir PDF do PC</button>
            <button type="button" class="btn btn--sm" id="off-pdf-btn-extract">📝 Extrair Texto → Docs</button>
            <span id="off-pdf-name" style="font-size:11px;color:#05aff2">Selecione um arquivo .pdf do PC ou abra pelo Explorer</span>
          </div>
          <iframe class="off-pdf-frame" id="off-pdf-frame" title="Leitor de PDF CyberOffice"></iframe>
        </section>

        <div class="off-statusbar">
          <span id="off-status-left">CyberOffice // Storage Interno do OS</span>
          <span>Zine / Bloco de Notas preservado separadamente</span>
        </div>
      </div>
    `;

    // Tabs
    container.querySelectorAll('[data-off-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.offTab));
    });

    container.querySelector('#off-btn-explorer')?.addEventListener('click', () => {
      OS.openExplorer?.('Documentos');
    });

    // Docs events — prevent mousedown focus theft so text selection stays intact for execCommand!
    container.querySelectorAll('[data-exec]').forEach((btn) => {
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
      });
      btn.addEventListener('click', () => {
        const paper = container.querySelector('#off-doc-paper');
        paper?.focus();
        document.execCommand(btn.dataset.exec, false, btn.dataset.execVal || null);
        updateStatusBar();
      });
    });

    container.querySelector('#off-doc-title')?.addEventListener('input', (ev) => {
      st.docTitle = ev.target.value;
    });

    container.querySelector('#off-doc-paper')?.addEventListener('input', updateStatusBar);

    container.querySelector('#off-doc-save')?.addEventListener('click', async () => {
      st.docTitle = container.querySelector('#off-doc-title')?.value?.trim() || 'Documento';
      const relPath = `Documentos/${safeSlug(st.docTitle, 'documento')}.cdoc`;
      const paper = container.querySelector('#off-doc-paper');
      try {
        await saveToOsStorage(
          relPath,
          JSON.stringify({ title: st.docTitle, html: paper?.innerHTML || '', text: paper?.innerText || '' }, null, 2),
        );
        showToast(`💾 Salvo em OS://storage/${relPath}`);
      } catch (err) {
        showToast(err.message || 'Erro ao salvar documento.', true);
      }
    });

    const docxInp = container.querySelector('#off-docx-import-inp');
    container.querySelector('#off-doc-imp-docx')?.addEventListener('click', () => docxInp?.click());
    docxInp?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const res = await fetch('/api/office/import/docx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: buf,
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao ler .docx.');
        st.docTitle = file.name.replace(/\.docx$/i, '');
        container.querySelector('#off-doc-title').value = st.docTitle;
        container.querySelector('#off-doc-paper').innerHTML = (data.paragraphs || [])
          .map((p) => `<p>${escapeHtml(p) || '&nbsp;'}</p>`)
          .join('');
        updateStatusBar();
        showToast(`📥 Importado: ${file.name}`);
      } catch (err) {
        showToast(err.message || 'Falha ao importar .docx.', true);
      }
      ev.target.value = '';
    });

    container.querySelector('#off-doc-exp-docx')?.addEventListener('click', async () => {
      st.docTitle = container.querySelector('#off-doc-title')?.value?.trim() || 'Documento';
      const paragraphs = getDocPlainParagraphs();
      const slug = safeSlug(st.docTitle, 'documento');
      try {
        await fetch('/api/office/export/docx', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: st.docTitle, paragraphs, savePath: `Documentos/${slug}.docx` }),
        });
        await triggerBinaryDownload('/api/office/export/docx', { title: st.docTitle, paragraphs }, `${slug}.docx`);
        showToast(`📤 Exportado ${slug}.docx (salvo também em Documentos/)`);
      } catch (err) {
        showToast(err.message || 'Erro ao exportar .docx.', true);
      }
    });

    container.querySelector('#off-doc-exp-pdf')?.addEventListener('click', async () => {
      st.docTitle = container.querySelector('#off-doc-title')?.value?.trim() || 'Documento';
      const lines = getDocPlainParagraphs();
      const slug = safeSlug(st.docTitle, 'documento');
      try {
        await fetch('/api/office/export/pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: st.docTitle, lines, savePath: `Documentos/${slug}.pdf` }),
        });
        await triggerBinaryDownload('/api/office/export/pdf', { title: st.docTitle, lines }, `${slug}.pdf`);
        showToast(`📕 Exportado ${slug}.pdf (salvo também em Documentos/)`);
      } catch (err) {
        showToast(err.message || 'Erro ao exportar .pdf.', true);
      }
    });

    // Sheets events
    const formulaInp = container.querySelector('#off-formula-input');
    formulaInp?.addEventListener('input', () => {
      st.sheetRaw[st.selectedCell] = formulaInp.value;
      refreshSheetDisplay();
    });
    formulaInp?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        st.sheetRaw[st.selectedCell] = formulaInp.value;
        refreshSheetDisplay();
        focusSheetCell(st.selectedCell);
      }
    });

    container.querySelector('#off-sheet-save')?.addEventListener('click', async () => {
      st.sheetTitle = container.querySelector('#off-sheet-title')?.value?.trim() || 'Planilha';
      const relPath = `Planilhas/${safeSlug(st.sheetTitle, 'planilha')}.csheet`;
      try {
        await saveToOsStorage(relPath, JSON.stringify({ title: st.sheetTitle, cells: st.sheetRaw }, null, 2));
        showToast(`💾 Planilha salva em OS://storage/${relPath}`);
      } catch (err) {
        showToast(err.message || 'Erro ao salvar planilha.', true);
      }
    });

    const csvInp = container.querySelector('#off-csv-import-inp');
    container.querySelector('#off-sheet-imp-csv')?.addEventListener('click', () => csvInp?.click());
    csvInp?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        st.sheetTitle = file.name.replace(/\.[^.]+$/, '');
        container.querySelector('#off-sheet-title').value = st.sheetTitle;
        parseCsvIntoSheet(text);
        showToast(`📥 CSV importado: ${file.name}`);
      } catch {
        showToast('Falha ao ler arquivo .csv.', true);
      }
      ev.target.value = '';
    });

    container.querySelector('#off-sheet-csv')?.addEventListener('click', () => {
      st.sheetTitle = container.querySelector('#off-sheet-title')?.value?.trim() || 'Planilha';
      const rows = [];
      for (let r = 1; r <= SHEET_ROWS; r++) {
        const cols = [];
        for (let c = 0; c < SHEET_COLS; c++) {
          cols.push(`"${evaluateCell(`${colLetter(c)}${r}`, new Set()).replace(/"/g, '""')}"`);
        }
        rows.push(cols.join(','));
      }
      const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `${safeSlug(st.sheetTitle, 'planilha')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 1500);
      showToast(`📤 Exportado ${safeSlug(st.sheetTitle, 'planilha')}.csv`);
    });

    container.querySelector('#off-sheet-pdf')?.addEventListener('click', async () => {
      st.sheetTitle = container.querySelector('#off-sheet-title')?.value?.trim() || 'Planilha';
      const lines = [];
      for (let r = 1; r <= SHEET_ROWS; r++) {
        const vals = [];
        for (let c = 0; c < SHEET_COLS; c++) {
          const v = evaluateCell(`${colLetter(c)}${r}`, new Set());
          if (v) vals.push(`${colLetter(c)}${r}: ${v}`);
        }
        if (vals.length > 0) lines.push(vals.join('   |   '));
      }
      const slug = safeSlug(st.sheetTitle, 'planilha');
      try {
        await triggerBinaryDownload('/api/office/export/pdf', { title: st.sheetTitle, lines }, `${slug}.pdf`);
        showToast(`📕 Exportado ${slug}.pdf`);
      } catch (err) {
        showToast(err.message || 'Erro ao exportar PDF.', true);
      }
    });

    // Slides events
    container.querySelector('#off-sl-add')?.addEventListener('click', () => {
      st.slides.push({ title: `Slide ${st.slides.length + 1}`, body: '• Novo ponto', accent: '#05AFF2' });
      st.activeSlideIdx = st.slides.length - 1;
      renderSlidesUi();
    });

    container.querySelector('#off-sl-del')?.addEventListener('click', () => {
      if (st.slides.length <= 1) return;
      st.slides.splice(st.activeSlideIdx, 1);
      st.activeSlideIdx = Math.max(0, st.activeSlideIdx - 1);
      renderSlidesUi();
    });

    container.querySelector('#off-sl-prev')?.addEventListener('click', () => stepSlide(-1));
    container.querySelector('#off-sl-next')?.addEventListener('click', () => stepSlide(1));

    const slideCanvas = container.querySelector('#off-slide-canvas');
    slideCanvas?.addEventListener('click', () => {
      if (document.fullscreenElement === slideCanvas) {
        stepSlide(1);
      }
    });

    if (!st.slidesKeyBound) {
      st.slidesKeyBound = true;
      window.addEventListener('keydown', (ev) => {
        const canvas = st.root?.querySelector('#off-slide-canvas');
        if (!canvas || document.fullscreenElement !== canvas) return;
        if (ev.key === 'ArrowRight' || ev.key === ' ' || ev.key === 'PageDown') {
          ev.preventDefault();
          stepSlide(1);
        } else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') {
          ev.preventDefault();
          stepSlide(-1);
        }
      });
    }

    container.querySelector('#off-sl-item-title')?.addEventListener('input', (ev) => {
      if (st.slides[st.activeSlideIdx]) {
        st.slides[st.activeSlideIdx].title = ev.target.value;
        renderSlidesUi();
      }
    });
    container.querySelector('#off-sl-item-body')?.addEventListener('input', (ev) => {
      if (st.slides[st.activeSlideIdx]) {
        st.slides[st.activeSlideIdx].body = ev.target.value;
        renderSlidesUi();
      }
    });
    container.querySelector('#off-sl-item-accent')?.addEventListener('change', (ev) => {
      if (st.slides[st.activeSlideIdx]) {
        st.slides[st.activeSlideIdx].accent = ev.target.value;
        renderSlidesUi();
      }
    });

    container.querySelector('#off-sl-present')?.addEventListener('click', async () => {
      const el = container.querySelector('#off-slide-canvas');
      if (el && el.requestFullscreen) {
        try {
          await el.requestFullscreen();
          el.focus();
        } catch {}
      }
    });

    container.querySelector('#off-sl-save')?.addEventListener('click', async () => {
      st.slidesTitle = container.querySelector('#off-slides-title')?.value?.trim() || 'Slides';
      const relPath = `Apresentacoes/${safeSlug(st.slidesTitle, 'slides')}.cslide`;
      try {
        await saveToOsStorage(relPath, JSON.stringify({ title: st.slidesTitle, slides: st.slides }, null, 2));
        showToast(`💾 Slides salvos em OS://storage/${relPath}`);
      } catch (err) {
        showToast(err.message || 'Erro ao salvar slides.', true);
      }
    });

    container.querySelector('#off-sl-pdf')?.addEventListener('click', async () => {
      st.slidesTitle = container.querySelector('#off-slides-title')?.value?.trim() || 'Slides';
      const lines = [];
      st.slides.forEach((sl, i) => {
        lines.push(`=== SLIDE ${i + 1}: ${sl.title} ===`, ...String(sl.body || '').split(/\r?\n/), '');
      });
      const slug = safeSlug(st.slidesTitle, 'slides');
      try {
        await triggerBinaryDownload('/api/office/export/pdf', { title: st.slidesTitle, lines }, `${slug}.pdf`);
        showToast(`📕 Apresentação exportada em ${slug}.pdf`);
      } catch (err) {
        showToast(err.message || 'Erro ao exportar PDF.', true);
      }
    });

    // PDF Reader events
    const pdfInp = container.querySelector('#off-pdf-open-inp');
    container.querySelector('#off-pdf-btn-pick')?.addEventListener('click', () => pdfInp?.click());
    pdfInp?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (st.pdfObjectUrl) URL.revokeObjectURL(st.pdfObjectUrl);
      st.pdfObjectUrl = URL.createObjectURL(file);
      st.pdfCurrentFile = file;
      st.pdfCurrentStoragePath = null;
      container.querySelector('#off-pdf-frame').src = st.pdfObjectUrl;
      container.querySelector('#off-pdf-name').textContent = file.name;
      updateStatusBar();
      ev.target.value = '';
    });

    container.querySelector('#off-pdf-btn-extract')?.addEventListener('click', async () => {
      try {
        let res;
        if (st.pdfCurrentFile) {
          const buf = await st.pdfCurrentFile.arrayBuffer();
          res = await fetch('/api/office/import/pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: buf,
          });
        } else if (st.pdfCurrentStoragePath) {
          res = await fetch('/api/office/import/pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ storagePath: st.pdfCurrentStoragePath }),
          });
        } else {
          showToast('Abra um arquivo .pdf primeiro.', true);
          return;
        }
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao extrair texto do PDF.');
        switchTab('docs');
        container.querySelector('#off-doc-paper').innerHTML = String(data.text || '(Sem texto legível)')
          .split(/\r?\n/)
          .map((l) => `<p>${escapeHtml(l) || '&nbsp;'}</p>`)
          .join('');
        updateStatusBar();
        showToast(`Texto extraído (${data.pageCount} pág.) para Documentos!`);
      } catch (err) {
        showToast(err.message || 'Erro ao extrair texto do PDF.', true);
      }
    });

    updateStatusBar();
  }

  function openOfficeApp() {
    OS.wm?.openCustomWindow({
      id: 'cyberoffice',
      title: 'CyberOffice // Docs · Planilhas · Slides · PDF',
      shortTitle: 'Office',
      icon: '📑',
      tag: 'OFFICE · DOCX/PDF',
      accent: '#54D930',
      width: 1020,
      height: 680,
      persistent: true,
      mount: mountOfficeWindow,
    });
  }

  function init() {
    OS.openOffice = openOfficeApp;
    OS.openOfficeFile = openOfficeFileFromExplorer;
    OS.registerNativeApp?.('cyberoffice', openOfficeApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
