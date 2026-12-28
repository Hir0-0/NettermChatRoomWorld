/**
 * Cyberdeck OS Native App: File Explorer (Windows Explorer style)
 * Connected to the OS server storage (/api/storage/*):
 *  - Browse folders (Documentos, Planilhas, Apresentacoes, Downloads, Imagens)
 *  - Create folder, upload files, create text notes, rename, download, delete
 *  - Opens Office (.docx/.cdoc/.csheet/.cslide/.pdf) in CyberOffice,
 *    Images in Sprite/Image Viewer, and text files in inline quick editor.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const QUICK_PLACES = [
    { label: 'Raiz do OS', icon: '💾', path: '' },
    { label: 'Documentos', icon: '📄', path: 'Documentos' },
    { label: 'Planilhas', icon: '📊', path: 'Planilhas' },
    { label: 'Apresentações', icon: '📽', path: 'Apresentacoes' },
    { label: 'Downloads', icon: '⬇', path: 'Downloads' },
    { label: 'Imagens', icon: '🖼', path: 'Imagens' },
  ];

  const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
  const OFFICE_EXTS = new Set(['.docx', '.pdf', '.cdoc', '.csheet', '.cslide', '.csv']);
  const TEXT_EXTS = new Set(['.txt', '.md', '.json', '.csv', '.js', '.ts', '.css', '.html', '.log']);

  const st = {
    root: null,
    currentPath: '',
    entries: [],
    editingPath: null,
  };

  function showToast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isErr ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3000);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatBytes(bytes) {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function iconForEntry(entry) {
    if (entry.kind === 'dir') return '📁';
    if (IMAGE_EXTS.has(entry.ext)) return '🖼';
    if (entry.ext === '.pdf') return '📕';
    if (entry.ext === '.docx' || entry.ext === '.cdoc') return '📝';
    if (entry.ext === '.csheet' || entry.ext === '.csv') return '📊';
    if (entry.ext === '.cslide') return '📽';
    return '📄';
  }

  async function loadDirectory(relPath) {
    try {
      const res = await fetch(`/api/storage/list?path=${encodeURIComponent(relPath || '')}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      st.currentPath = data.currentPath || '';
      st.entries = data.entries || [];
      renderExplorer();
    } catch (err) {
      showToast(err.message || 'Erro ao listar diretório.', true);
    }
  }

  async function openEntry(entry) {
    if (entry.kind === 'dir') {
      await loadDirectory(entry.relativePath);
      return;
    }

    if (OFFICE_EXTS.has(entry.ext) && typeof OS.openOfficeFile === 'function') {
      OS.openOfficeFile(entry);
      return;
    }

    if (IMAGE_EXTS.has(entry.ext) && typeof OS.openImageInViewer === 'function') {
      OS.openImageInViewer(entry);
      return;
    }

    if (TEXT_EXTS.has(entry.ext)) {
      try {
        const res = await fetch(`/api/storage/file?path=${encodeURIComponent(entry.relativePath)}&inline=1`);
        if (!res.ok) throw new Error('Falha ao ler arquivo.');
        const text = await res.text();
        st.editingPath = entry.relativePath;
        const ed = st.root?.querySelector('#exp-editor');
        const label = st.root?.querySelector('#exp-editor-path');
        const area = st.root?.querySelector('#exp-editor-area');
        if (label) label.textContent = `Editando: /${entry.relativePath}`;
        if (area) area.value = text;
        ed?.classList.remove('is-hidden');
      } catch (err) {
        showToast(err.message || 'Não foi possível abrir o arquivo.', true);
      }
      return;
    }

    // Pure binary download preserving exact filename & extension (.zip, .gba, .smc, .sfc, etc.)
    const a = document.createElement('a');
    a.href = `/api/storage/file?path=${encodeURIComponent(entry.relativePath)}`;
    a.download = entry.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  function renderExplorer() {
    if (!st.root) return;
    const pathEl = st.root.querySelector('#exp-pathbar');
    if (pathEl) pathEl.textContent = `OS://storage/${st.currentPath}`;

    const upBtn = st.root.querySelector('#exp-btn-up');
    if (upBtn) upBtn.disabled = !st.currentPath;

    // Sidebar active state
    st.root.querySelectorAll('[data-exp-place]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.expPlace === st.currentPath);
    });

    const tbody = st.root.querySelector('#exp-tbody');
    if (!tbody) return;

    if (st.entries.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="4" style="color:#8ea696;padding:18px;text-align:center">Pasta vazia. Crie uma pasta, novo arquivo ou envie um arquivo do PC.</td></tr>';
      return;
    }

    tbody.innerHTML = st.entries
      .map(
        (e, idx) => `
        <tr>
          <td>
            <button type="button" class="exp-item-name" data-open-idx="${idx}">
              <span>${iconForEntry(e)}</span>
              <span>${escapeHtml(e.name)}</span>
            </button>
          </td>
          <td>${e.kind === 'dir' ? 'Pasta' : escapeHtml((e.ext || 'arquivo').toUpperCase())}</td>
          <td>${formatBytes(e.sizeBytes)}</td>
          <td>
            <div class="exp-row-actions">
              <button type="button" class="exp-mini-btn" data-open-idx="${idx}">Abrir</button>
              <button type="button" class="exp-mini-btn" data-ren-idx="${idx}">Renomear</button>
              ${
                e.kind === 'file'
                  ? `<a class="exp-mini-btn" href="/api/storage/file?path=${encodeURIComponent(e.relativePath)}" download="${escapeHtml(e.name)}" style="text-decoration:none">Baixar</a>`
                  : ''
              }
              <button type="button" class="exp-mini-btn exp-mini-btn--danger" data-del-idx="${idx}">Excluir</button>
            </div>
          </td>
        </tr>
      `,
      )
      .join('');

    tbody.querySelectorAll('[data-open-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const entry = st.entries[Number(btn.dataset.openIdx)];
        if (entry) void openEntry(entry);
      });
    });

    tbody.querySelectorAll('[data-ren-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const entry = st.entries[Number(btn.dataset.renIdx)];
        if (!entry) return;
        const newName = window.prompt('Novo nome:', entry.name);
        if (!newName || newName.trim() === entry.name) return;
        try {
          const res = await fetch('/api/storage/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: entry.relativePath, newName: newName.trim() }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao renomear.');
          await loadDirectory(st.currentPath);
          showToast(`Renomeado para "${newName.trim()}".`);
        } catch (err) {
          showToast(err.message || 'Erro ao renomear.', true);
        }
      });
    });

    tbody.querySelectorAll('[data-del-idx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const entry = st.entries[Number(btn.dataset.delIdx)];
        if (!entry) return;
        if (!window.confirm(`Excluir "${entry.name}" permanentemente do storage do OS?`)) return;
        try {
          const res = await fetch(`/api/storage/item?path=${encodeURIComponent(entry.relativePath)}`, {
            method: 'DELETE',
          });
          const data = await res.json();
          if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao excluir.');
          await loadDirectory(st.currentPath);
          showToast(`"${entry.name}" excluído.`);
        } catch (err) {
          showToast(err.message || 'Erro ao excluir.', true);
        }
      });
    });
  }

  function mountExplorerWindow(container) {
    st.root = container;

    const sidebarHtml = QUICK_PLACES.map(
      (p) => `
      <button type="button" class="exp-nav-item" data-exp-place="${escapeHtml(p.path)}">
        <span>${p.icon}</span>
        <span>${escapeHtml(p.label)}</span>
      </button>
    `,
    ).join('');

    container.innerHTML = `
      <div class="exp-shell">
        <div class="exp-ribbon">
          <div class="exp-ribbon__group">
            <button type="button" class="btn btn--sm" id="exp-btn-up">↑ Subir</button>
            <button type="button" class="btn btn--sm" id="exp-btn-refresh">↻</button>
          </div>
          <div class="exp-pathbar" id="exp-pathbar">OS://storage/</div>
          <div class="exp-ribbon__group">
            <button type="button" class="btn btn--sm" id="exp-btn-mkdir">+ Pasta</button>
            <button type="button" class="btn btn--sm" id="exp-btn-newtxt">+ Novo TXT</button>
            <input type="file" id="exp-upload-input" class="is-hidden" />
            <button type="button" class="btn btn--primary btn--sm" id="exp-btn-upload">⬆ Enviar</button>
          </div>
        </div>

        <div class="exp-body">
          <aside class="exp-sidebar">
            <div class="exp-side-title">Acesso Rápido</div>
            ${sidebarHtml}
          </aside>

          <div class="exp-main">
            <div class="exp-table-wrap">
              <table class="exp-table">
                <thead>
                  <tr>
                    <th>Nome</th>
                    <th>Tipo</th>
                    <th>Tamanho</th>
                    <th>Ações</th>
                  </tr>
                </thead>
                <tbody id="exp-tbody"></tbody>
              </table>
            </div>

            <div class="exp-editor is-hidden" id="exp-editor">
              <div class="exp-editor__head">
                <span id="exp-editor-path">Editando arquivo</span>
                <div>
                  <button type="button" class="btn btn--primary btn--sm" id="exp-btn-save-txt">💾 Salvar</button>
                  <button type="button" class="btn btn--sm" id="exp-btn-close-txt">Fechar</button>
                </div>
              </div>
              <textarea class="exp-editor__area" id="exp-editor-area"></textarea>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-exp-place]').forEach((btn) => {
      btn.addEventListener('click', () => void loadDirectory(btn.dataset.expPlace));
    });

    container.querySelector('#exp-btn-up')?.addEventListener('click', () => {
      if (!st.currentPath) return;
      const idx = st.currentPath.lastIndexOf('/');
      const parent = idx === -1 ? '' : st.currentPath.slice(0, idx);
      void loadDirectory(parent);
    });

    container.querySelector('#exp-btn-refresh')?.addEventListener('click', () => {
      void loadDirectory(st.currentPath);
    });

    container.querySelector('#exp-btn-mkdir')?.addEventListener('click', async () => {
      const name = window.prompt('Nome da nova pasta:');
      if (!name || !name.trim()) return;
      try {
        const res = await fetch('/api/storage/mkdir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: st.currentPath, name: name.trim() }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao criar pasta.');
        await loadDirectory(st.currentPath);
        showToast(`Pasta "${name.trim()}" criada.`);
      } catch (err) {
        showToast(err.message || 'Erro ao criar pasta.', true);
      }
    });

    container.querySelector('#exp-btn-newtxt')?.addEventListener('click', async () => {
      const name = window.prompt('Nome do arquivo de texto (ex: nota.txt):', 'nota.txt');
      if (!name || !name.trim()) return;
      const target = st.currentPath ? `${st.currentPath}/${name.trim()}` : name.trim();
      try {
        const res = await fetch('/api/storage/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: target, content: '', encoding: 'utf8' }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao criar arquivo.');
        await loadDirectory(st.currentPath);
        await openEntry(data.entry);
      } catch (err) {
        showToast(err.message || 'Erro ao criar arquivo.', true);
      }
    });

    const uploadInput = container.querySelector('#exp-upload-input');
    container.querySelector('#exp-btn-upload')?.addEventListener('click', () => uploadInput?.click());
    uploadInput?.addEventListener('change', async (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const target = st.currentPath ? `${st.currentPath}/${file.name}` : file.name;
      try {
        const buf = await file.arrayBuffer();
        const res = await fetch('/api/storage/file', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Storage-Path': encodeURIComponent(target),
          },
          body: buf,
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Falha no envio.');
        await loadDirectory(st.currentPath);
        showToast(`Arquivo "${file.name}" salvo em /${target}`);
      } catch (err) {
        showToast(err.message || 'Falha no upload.', true);
      }
      ev.target.value = '';
    });

    container.querySelector('#exp-btn-save-txt')?.addEventListener('click', async () => {
      if (!st.editingPath) return;
      const content = container.querySelector('#exp-editor-area')?.value ?? '';
      try {
        const res = await fetch('/api/storage/file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: st.editingPath, content, encoding: 'utf8' }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao salvar.');
        await loadDirectory(st.currentPath);
        showToast(`Salvo: /${st.editingPath}`);
      } catch (err) {
        showToast(err.message || 'Erro ao salvar.', true);
      }
    });

    container.querySelector('#exp-btn-close-txt')?.addEventListener('click', () => {
      st.editingPath = null;
      container.querySelector('#exp-editor')?.classList.add('is-hidden');
    });

    void loadDirectory(st.currentPath);
  }

  function openExplorerApp(initialPath) {
    if (typeof initialPath === 'string') st.currentPath = initialPath;
    OS.wm?.openCustomWindow({
      id: 'explorer',
      title: 'Explorer // Arquivos do OS',
      shortTitle: 'Explorer',
      icon: '📁',
      tag: 'STORAGE LOCAL',
      accent: '#F2A03D',
      width: 900,
      height: 600,
      persistent: true,
      mount: mountExplorerWindow,
    });
    if (st.root && typeof initialPath === 'string') {
      void loadDirectory(initialPath);
    }
  }

  function init() {
    OS.openExplorer = openExplorerApp;
    OS.registerNativeApp?.('explorer', () => openExplorerApp());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
