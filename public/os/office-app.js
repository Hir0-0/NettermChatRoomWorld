/**
 * Cyberdeck OS Native App: CyberOffice Internal Suite (PC-Focused)
 * Separate from Zine / Bloco de Notas:
 *  - Documentos (Docs): Rich editor, Save to OS Storage, Import/Export .docx & .pdf
 *  - Planilhas (Sheets): 10x20 grid with live formulas (=SUM, =AVG, =MIN, =MAX, =COUNT, arithmetic), Save, CSV & PDF
 *  - Apresentações (Slides): Multi-slide deck, Fullscreen presenter, Save & PDF export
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

  // ================= SPREADSHEET FORMULA ENGINE =================
  function parseCellRef(ref) {
    const m = /^([A-J])(\d{1,2})$/i.exec(ref.trim());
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

  function evaluateCell(key, visited) {
    const raw = String(st.sheetRaw[key] ?? '').trim();
    if (!raw) return '';
    if (!raw.startsWith('=')) return raw;
    if (visited.has(key)) return '#CYCLE';
    visited.add(key);

    const expr = raw.slice(1).trim();
    const aggMatch = /^(SUM|AVG|MIN|MAX|COUNT)\(([A-J]\d{1,2}):([A-J]\d{1,2})\)$/i.exec(expr);
    if (aggMatch) {
      const fn = aggMatch[1].toUpperCase();
      const refs = expandRange(aggMatch[2], aggMatch[3]);
      const nums = refs
        .map((rk) => Number(evaluateCell(rk, new Set(visited))))
        .filter((n) => Number.isFinite(n));
      if (fn === 'COUNT') return String(nums.length);
      if (nums.length === 0) return '0';
      if (fn === 'SUM') return String(Number(nums.reduce((a, b) => a + b, 0).toFixed(4)));
      if (fn === 'AVG') return String(Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4)));
      if (fn === 'MIN') return String(Math.min(...nums));
      if (fn === 'MAX') return String(Math.max(...nums));
    }

    // Arithmetic expression with cell references (safe subset: digits, operators, parens)
    const replaced = expr.replace(/\b([A-J]\d{1,2})\b/gi, (_, cellId) => {
      const val = Number(evaluateCell(cellId.toUpperCase(), new Set(visited)));
      return Number.isFinite(val) ? String(val) : '0';
    });
    if (!/^[0-9+\-*/().\s]+$/.test(replaced)) {
      return '#ERR';
    }
    try {
      const out = Function(`"use strict"; return (${replaced});`)();
      return Number.isFinite(out) ? String(Number(out.toFixed(4))) : '#ERR';
    } catch {
      return '#ERR';
    }
  }

  // ================= DOCS HELPERS =================
  function getDocPlainParagraphs() {
    const paper = st.root?.querySelector('#off-doc-paper');
    if (!paper) return [''];
    const text = paper.innerText || paper.textContent || '';
    return text.split(/\r?\n/);
  }

  function updateDocStats() {
    const paper = st.root?.querySelector('#off-doc-paper');
    const stat = st.root?.querySelector('#off-status-left');
    if (!paper || !stat || st.activeTab !== 'docs') return;
    const text = (paper.innerText || '').trim();
    const words = text ? text.split(/\s+/).length : 0;
    stat.textContent = `Docs · ${words} palavras · ${text.length} caracteres`;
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
    if (tab === 'docs') updateDocStats();
    if (tab === 'sheets') renderSheetGrid();
    if (tab === 'slides') renderSlidesUi();
  }

  function renderSheetGrid() {
    const table = st.root?.querySelector('#off-sheet-table');
    if (!table) return;

    let head = '<thead><tr><th class="row-hdr">#</th>';
    for (let c = 0; c < SHEET_COLS; c++) head += `<th>${colLetter(c)}</th>`;
    head += '</tr></thead>';

    let body = '<tbody>';
    for (let r = 1; r <= SHEET_ROWS; r++) {
      body += `<tr><th class="row-hdr">${r}</th>`;
      for (let c = 0; c < SHEET_COLS; c++) {
        const key = `${colLetter(c)}${r}`;
        const display = evaluateCell(key, new Set());
        body += `<td><input type="text" class="cell-inp" data-cell="${key}" value="${escapeHtml(display)}" /></td>`;
      }
      body += '</tr>';
    }
    body += '</tbody>';
    table.innerHTML = head + body;

    const formulaRef = st.root.querySelector('#off-formula-ref');
    const formulaInp = st.root.querySelector('#off-formula-input');
    if (formulaRef) formulaRef.textContent = st.selectedCell;
    if (formulaInp) formulaInp.value = st.sheetRaw[st.selectedCell] ?? '';

    table.querySelectorAll('input.cell-inp').forEach((inp) => {
      const key = inp.dataset.cell;
      inp.addEventListener('focus', () => {
        st.selectedCell = key;
        inp.value = st.sheetRaw[key] ?? '';
        if (formulaRef) formulaRef.textContent = key;
        if (formulaInp) formulaInp.value = st.sheetRaw[key] ?? '';
      });
      inp.addEventListener('input', () => {
        st.sheetRaw[key] = inp.value;
        if (formulaInp) formulaInp.value = inp.value;
      });
      inp.addEventListener('blur', () => {
        st.sheetRaw[key] = inp.value;
        renderSheetGrid();
      });
    });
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
    preview.innerHTML = `<h2>${escapeHtml(cur.title || 'Slide')}</h2><pre>${escapeHtml(cur.body || '')}</pre>`;

    if (titleInp && document.activeElement !== titleInp) titleInp.value = cur.title;
    if (bodyInp && document.activeElement !== bodyInp) bodyInp.value = cur.body;
    if (accentSel) accentSel.value = cur.accent;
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
        updateDocStats();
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
        updateDocStats();
      } else if (entry.ext === '.csheet') {
        switchTab('sheets');
        st.sheetTitle = json.title || entry.name;
        st.sheetRaw = json.cells || {};
        const t = st.root?.querySelector('#off-sheet-title');
        if (t) t.value = st.sheetTitle;
        renderSheetGrid();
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
            <button type="button" class="btn btn--sm" id="off-sheet-csv">📤 Exportar .csv</button>
            <button type="button" class="btn btn--pqc btn--sm" id="off-sheet-pdf">📕 Exportar .pdf</button>
            <span style="font-size:10px;color:#8ea696">Fórmulas: =SUM(A1:A5), =AVG(...), =MIN(...), =MAX(...), =A1+B1</span>
          </div>
          <div class="off-formula-bar">
            <strong style="color:#54d930" id="off-formula-ref">A1</strong>
            <span>fx</span>
            <input type="text" class="off-title-input" id="off-formula-input" style="flex:1" placeholder="Valor ou fórmula (ex: =SUM(A1:A4))" />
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
            <button type="button" class="btn btn--primary btn--sm" id="off-sl-present">▶ Apresentar</button>
            <button type="button" class="btn btn--sm" id="off-sl-save">💾 Salvar OS</button>
            <button type="button" class="btn btn--pqc btn--sm" id="off-sl-pdf">📕 Exportar .pdf</button>
          </div>
          <div class="off-slides-layout">
            <div class="off-slide-thumbs" id="off-slide-thumbs"></div>
            <div class="off-slide-editor">
              <div class="off-slide-canvas" id="off-slide-canvas"></div>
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

    // Docs events
    container.querySelectorAll('[data-exec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.execCommand(btn.dataset.exec, false);
        container.querySelector('#off-doc-paper')?.focus();
      });
    });

    container.querySelector('#off-doc-paper')?.addEventListener('input', updateDocStats);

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
        updateDocStats();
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
        // Also archive a copy in OS storage Documentos/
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
    formulaInp?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        st.sheetRaw[st.selectedCell] = formulaInp.value;
        renderSheetGrid();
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

    container.querySelector('#off-sheet-csv')?.addEventListener('click', () => {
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
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1500);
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
        updateDocStats();
        showToast(`Texto extraído (${data.pageCount} pág.) para Documentos!`);
      } catch (err) {
        showToast(err.message || 'Erro ao extrair texto do PDF.', true);
      }
    });

    updateDocStats();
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
