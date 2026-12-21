/**
 * Cyberdeck OS Native App: Bloco de Notas / Zine BBS
 * Local Markdown/TXT draft manager (localStorage) with live Markdown preview,
 * .md export, and 1-click "Publicar Boletim BBS no Comms".
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const STORAGE_KEY = 'cyberdeck_zine_drafts_v1';

  const DEFAULT_DRAFT = {
    id: 'zine-welcome',
    title: 'Boletim #01 — Cyberdeck BBS',
    body: [
      '# Boletim do Ateliê BBS',
      '',
      'Escreva notas rápidas em **Markdown** ou texto puro.',
      '',
      '- Salvo automaticamente no navegador',
      '- Clique em **Publicar Boletim no Comms** para enviar na sala',
      '- Compatível com `NetTerm` e `CifraChain E2EE`',
      '',
      '> "Código, estética, traço e ritmo no mesmo terminal."',
    ].join('\n'),
    updatedAt: new Date().toISOString(),
  };

  const st = {
    drafts: loadDrafts(),
    activeId: null,
    viewMode: 'split', // 'edit' | 'split' | 'preview'
    rootEl: null,
  };

  function loadDrafts() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [{ ...DEFAULT_DRAFT }];
  }

  function persistDrafts() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(st.drafts));
    } catch {}
  }

  function toast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const d = document.createElement('div');
    d.className = `toast${isErr ? ' toast--error' : ''}`;
    d.textContent = msg;
    stack.appendChild(d);
    setTimeout(() => d.remove(), 3200);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /** Safe, lightweight Markdown-to-HTML renderer (strictly escaped first) */
  function renderMarkdownSafe(md) {
    const lines = escapeHtml(md).split('\n');
    const out = [];
    for (const raw of lines) {
      let line = raw
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');

      if (/^###\s+/.test(line)) out.push(`<h3>${line.replace(/^###\s+/, '')}</h3>`);
      else if (/^##\s+/.test(line)) out.push(`<h2>${line.replace(/^##\s+/, '')}</h2>`);
      else if (/^#\s+/.test(line)) out.push(`<h1>${line.replace(/^#\s+/, '')}</h1>`);
      else if (/^&gt;\s?/.test(line)) out.push(`<blockquote>${line.replace(/^&gt;\s?/, '')}</blockquote>`);
      else if (/^[-*]\s+/.test(line)) out.push(`<div>• ${line.replace(/^[-*]\s+/, '')}</div>`);
      else if (/^---+$/.test(line.trim())) out.push('<hr style="border:0;border-top:1px solid var(--border-strong);margin:8px 0">');
      else if (!line.trim()) out.push('<br>');
      else out.push(`<p style="margin:0 0 6px">${line}</p>`);
    }
    return out.join('');
  }

  function getActiveDraft() {
    let found = st.drafts.find((d) => d.id === st.activeId);
    if (!found) {
      found = st.drafts[0];
      st.activeId = found?.id || null;
    }
    return found;
  }

  function renderDraftList() {
    const list = st.rootEl?.querySelector('#zine-drafts');
    if (!list) return;
    list.innerHTML = '';

    for (const draft of st.drafts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `zine-draft-btn${draft.id === st.activeId ? ' is-active' : ''}`;
      const t = document.createElement('strong');
      t.textContent = draft.title || 'Sem título';
      const sub = document.createElement('small');
      sub.className = 'mono';
      sub.textContent = `${draft.body.length} chars`;
      btn.append(t, sub);
      btn.addEventListener('click', () => {
        st.activeId = draft.id;
        syncEditorFields();
        renderDraftList();
      });
      list.appendChild(btn);
    }
  }

  function syncEditorFields() {
    const draft = getActiveDraft();
    if (!draft || !st.rootEl) return;
    st.rootEl.querySelector('#zine-title-input').value = draft.title;
    st.rootEl.querySelector('#zine-textarea').value = draft.body;
    st.rootEl.querySelector('#zine-preview').innerHTML = renderMarkdownSafe(draft.body);
    st.rootEl.querySelector('#zine-counter').textContent = `${draft.body.length} chars · salvo localmente`;
  }

  async function publishToComms() {
    const draft = getActiveDraft();
    if (!draft || !draft.body.trim()) {
      toast('Escreva algum conteúdo antes de publicar.', true);
      return;
    }

    const compactBody = draft.body
      .trim()
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' | ')
      .slice(0, 700);
    const bulletin = `=== [ZINE BBS: ${draft.title || 'Boletim'}] === ${compactBody}`;

    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: bulletin }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao publicar boletim');
      toast('Boletim BBS publicado na sala Comms!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function downloadMarkdown() {
    const draft = getActiveDraft();
    if (!draft) return;
    const slug = (draft.title || 'zine').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'zine';
    const blob = new Blob([`# ${draft.title}\n\n${draft.body}\n`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function mountZineWindow(container) {
    if (!st.activeId && st.drafts[0]) st.activeId = st.drafts[0].id;

    container.innerHTML = `
      <div class="zine-app">
        <aside class="zine-sidebar">
          <button type="button" class="btn btn--sm btn--primary" id="zine-btn-new">+ Novo Rascunho</button>
          <div class="zine-drafts" id="zine-drafts"></div>
        </aside>
        <div class="zine-main">
          <div class="zine-toolbar">
            <input type="text" id="zine-title-input" placeholder="Título do boletim / nota" maxlength="60" />
            <button type="button" class="os-mini-btn" data-zine-view="edit">Editar</button>
            <button type="button" class="os-mini-btn os-mini-btn--accent" data-zine-view="split">Dividido</button>
            <button type="button" class="os-mini-btn" data-zine-view="preview">Prévia</button>
          </div>
          <div class="zine-editor-split" id="zine-split">
            <textarea class="zine-textarea" id="zine-textarea" placeholder="Escreva em Markdown ou TXT..."></textarea>
            <div class="zine-preview" id="zine-preview"></div>
          </div>
          <div class="zine-footer">
            <span class="mono" style="font-size:10.5px;color:var(--fg-soft)" id="zine-counter">0 chars</span>
            <div class="ecosim-footer__actions">
              <button type="button" class="btn btn--sm btn--danger" id="zine-btn-delete">Excluir</button>
              <button type="button" class="btn btn--sm" id="zine-btn-export">↓ Baixar .MD</button>
              <button type="button" class="btn btn--sm btn--primary" id="zine-btn-publish">⇄ Publicar Boletim no Comms</button>
            </div>
          </div>
        </div>
      </div>
    `;

    st.rootEl = container;

    container.querySelector('#zine-btn-new')?.addEventListener('click', () => {
      const fresh = {
        id: `zine-${Date.now()}`,
        title: `Nota #${st.drafts.length + 1}`,
        body: '',
        updatedAt: new Date().toISOString(),
      };
      st.drafts.unshift(fresh);
      st.activeId = fresh.id;
      persistDrafts();
      renderDraftList();
      syncEditorFields();
    });

    container.querySelector('#zine-title-input')?.addEventListener('input', (ev) => {
      const draft = getActiveDraft();
      if (!draft) return;
      draft.title = ev.target.value;
      draft.updatedAt = new Date().toISOString();
      persistDrafts();
      renderDraftList();
    });

    container.querySelector('#zine-textarea')?.addEventListener('input', (ev) => {
      const draft = getActiveDraft();
      if (!draft) return;
      draft.body = ev.target.value;
      draft.updatedAt = new Date().toISOString();
      persistDrafts();
      container.querySelector('#zine-preview').innerHTML = renderMarkdownSafe(draft.body);
      container.querySelector('#zine-counter').textContent = `${draft.body.length} chars · salvo localmente`;
      renderDraftList();
    });

    container.querySelectorAll('[data-zine-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.zineView;
        st.viewMode = mode;
        const split = container.querySelector('#zine-split');
        split.classList.toggle('is-edit-only', mode === 'edit');
        split.classList.toggle('is-preview-only', mode === 'preview');
        container.querySelectorAll('[data-zine-view]').forEach((b) => {
          b.classList.toggle('os-mini-btn--accent', b === btn);
        });
      });
    });

    container.querySelector('#zine-btn-delete')?.addEventListener('click', () => {
      if (st.drafts.length <= 1) {
        st.drafts[0].body = '';
        st.drafts[0].title = 'Nota #1';
      } else {
        st.drafts = st.drafts.filter((d) => d.id !== st.activeId);
        st.activeId = st.drafts[0].id;
      }
      persistDrafts();
      renderDraftList();
      syncEditorFields();
    });

    container.querySelector('#zine-btn-export')?.addEventListener('click', downloadMarkdown);
    container.querySelector('#zine-btn-publish')?.addEventListener('click', () => void publishToComms());

    renderDraftList();
    syncEditorFields();
  }

  function openZineApp() {
    OS.wm?.openCustomWindow({
      id: 'zine',
      title: 'Zine // Bloco de Notas BBS',
      shortTitle: 'Zine',
      icon: '✎',
      tag: 'MARKDOWN / BBS',
      accent: '#54D930',
      width: 820,
      height: 560,
      persistent: true,
      mount: mountZineWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('zine', openZineApp);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
