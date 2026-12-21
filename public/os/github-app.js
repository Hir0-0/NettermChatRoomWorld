/**
 * Cyberdeck OS Native App: GitHub Explorer (Por Sessão)
 * - Username público ou Personal Access Token (PAT) salvo EXCLUSIVAMENTE em sessionStorage.
 * - O token NUNCA é salvo em disco ou persistido no servidor; vai apenas no header X-GitHub-Token.
 * - Navegação de repositórios, leitura de arquivos e preview de imagens em ASCII colorido.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const SS_USER_KEY = 'cyberdeck_gh_session_user';
  const SS_PAT_KEY = 'cyberdeck_gh_session_pat';

  const st = {
    username: '',
    token: '',
    repos: [],
    activeRepo: null, // { owner, name }
    currentPath: '',
    items: [],
    preview: null,
    rootEl: null,
  };

  function toast(msg, isErr) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const d = document.createElement('div');
    d.className = `toast${isErr ? ' toast--error' : ''}`;
    d.textContent = msg;
    stack.appendChild(d);
    setTimeout(() => d.remove(), 3200);
  }

  function loadSessionCreds() {
    try {
      st.username = sessionStorage.getItem(SS_USER_KEY) || '';
      st.token = sessionStorage.getItem(SS_PAT_KEY) || '';
    } catch {}
  }

  function saveSessionCreds(username, token) {
    st.username = username.trim();
    st.token = token.trim();
    try {
      if (st.username) sessionStorage.setItem(SS_USER_KEY, st.username);
      else sessionStorage.removeItem(SS_USER_KEY);
      if (st.token) sessionStorage.setItem(SS_PAT_KEY, st.token);
      else sessionStorage.removeItem(SS_PAT_KEY);
    } catch {}
  }

  function clearSessionCreds() {
    st.username = '';
    st.token = '';
    st.repos = [];
    st.activeRepo = null;
    st.currentPath = '';
    st.items = [];
    st.preview = null;
    try {
      sessionStorage.removeItem(SS_USER_KEY);
      sessionStorage.removeItem(SS_PAT_KEY);
    } catch {}
  }

  async function ghFetchJson(url) {
    const headers = {};
    if (st.token) headers['X-GitHub-Token'] = st.token;
    const res = await fetch(url, { headers });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  function renderStatusNote() {
    const el = st.rootEl?.querySelector('#gh-session-status');
    if (!el) return;
    const patLabel = st.token ? 'PAT ativo apenas nesta aba (sessionStorage)' : 'Modo público (sem PAT)';
    el.textContent = `${patLabel} · Nunca persistido no servidor`;
  }

  function renderReposList() {
    const list = st.rootEl?.querySelector('#gh-repos-list');
    if (!list) return;
    list.innerHTML = '';

    if (st.repos.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mono';
      empty.style.fontSize = '11px';
      empty.style.color = 'var(--fg-soft)';
      empty.textContent = 'Informe um username (ex.: Hir0-0) ou PAT acima e clique em Conectar.';
      list.appendChild(empty);
      return;
    }

    for (const repo of st.repos) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `gh-repo-btn${st.activeRepo?.name === repo.name && st.activeRepo?.owner === repo.owner ? ' is-active' : ''}`;

      const title = document.createElement('strong');
      title.textContent = `${repo.isPrivate ? '🔒 ' : ''}${repo.name}`;

      const meta = document.createElement('small');
      meta.className = 'mono';
      meta.textContent = `${repo.language} · ★ ${repo.stars}`;

      btn.append(title, meta);
      btn.addEventListener('click', () => {
        void openDirectory(repo.owner, repo.name, '');
      });
      list.appendChild(btn);
    }
  }

  function renderBreadcrumb() {
    const bc = st.rootEl?.querySelector('#gh-breadcrumb');
    if (!bc) return;
    bc.innerHTML = '';

    if (!st.activeRepo) {
      bc.textContent = 'Selecione um repositório à esquerda para navegar.';
      return;
    }

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'gh-crumb mono';
    rootBtn.textContent = `${st.activeRepo.owner}/${st.activeRepo.name}`;
    rootBtn.addEventListener('click', () => {
      void openDirectory(st.activeRepo.owner, st.activeRepo.name, '');
    });
    bc.appendChild(rootBtn);

    const parts = st.currentPath ? st.currentPath.split('/').filter(Boolean) : [];
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      const sep = document.createElement('span');
      sep.textContent = '/';
      bc.appendChild(sep);

      const segBtn = document.createElement('button');
      segBtn.type = 'button';
      segBtn.className = 'gh-crumb mono';
      segBtn.textContent = part;
      const target = acc;
      segBtn.addEventListener('click', () => {
        void openDirectory(st.activeRepo.owner, st.activeRepo.name, target);
      });
      bc.appendChild(segBtn);
    }
  }

  function renderContentArea() {
    const area = st.rootEl?.querySelector('#gh-content-area');
    if (!area) return;
    area.innerHTML = '';

    if (st.preview) {
      const bar = document.createElement('div');
      bar.className = 'gh-file-bar';

      const left = document.createElement('div');
      left.className = 'mono';
      left.style.fontSize = '11.5px';
      left.textContent = `${st.preview.path} (${st.preview.size} B)`;

      const actions = document.createElement('div');
      actions.className = 'os-iframe-bar__actions';

      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'os-mini-btn';
      backBtn.textContent = '← Voltar';
      backBtn.addEventListener('click', () => {
        st.preview = null;
        renderContentArea();
      });
      actions.appendChild(backBtn);

      if (st.preview.kind === 'text') {
        const shareBtn = document.createElement('button');
        shareBtn.type = 'button';
        shareBtn.className = 'os-mini-btn os-mini-btn--accent';
        shareBtn.textContent = '⇄ Enviar link no Comms';
        shareBtn.addEventListener('click', () => void shareToComms(`[GitHub] ${st.activeRepo.owner}/${st.activeRepo.name}/${st.preview.path} — ${st.preview.htmlUrl}`));
        actions.appendChild(shareBtn);
      } else if (st.preview.kind === 'image') {
        const stickerBtn = document.createElement('button');
        stickerBtn.type = 'button';
        stickerBtn.className = 'os-mini-btn os-mini-btn--accent';
        stickerBtn.textContent = '▤ Enviar como Figurinha no Comms';
        stickerBtn.addEventListener('click', async () => {
          try {
            const res = await fetch('/api/sticker/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fileName: st.preview.name,
                dataB64: st.preview.dataB64,
                width: 42,
                mode: 'blocks',
              }),
            });
            const data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao enviar figurinha');
            toast('Imagem do GitHub enviada como figurinha ASCII no Comms!');
          } catch (err) {
            toast(err.message, true);
          }
        });
        actions.appendChild(stickerBtn);
      }

      if (st.preview.htmlUrl) {
        const ext = document.createElement('a');
        ext.className = 'os-mini-btn';
        ext.href = st.preview.htmlUrl;
        ext.target = '_blank';
        ext.rel = 'noopener noreferrer';
        ext.textContent = '↗ GitHub';
        actions.appendChild(ext);
      }

      bar.append(left, actions);
      area.appendChild(bar);

      if (st.preview.kind === 'text') {
        const pre = document.createElement('pre');
        pre.className = 'gh-code-view';
        pre.textContent = st.preview.content;
        area.appendChild(pre);
      } else if (st.preview.kind === 'image') {
        const box = document.createElement('div');
        box.className = 'gh-ascii-preview';
        const pre = document.createElement('pre');
        pre.className = 'sticker-art';
        for (const row of st.preview.sticker.rows || []) {
          const line = document.createElement('span');
          line.className = 'sticker-art__row';
          for (const seg of row) {
            const sp = document.createElement('span');
            if (seg.fg) sp.style.color = seg.fg;
            sp.textContent = seg.text;
            line.appendChild(sp);
          }
          pre.appendChild(line);
        }
        box.appendChild(pre);
        area.appendChild(box);
      } else {
        const note = document.createElement('div');
        note.className = 'weather-error mono';
        note.textContent = st.preview.message;
        area.appendChild(note);
      }
      return;
    }

    const list = document.createElement('div');
    list.className = 'gh-tree-list';

    if (st.currentPath && st.activeRepo) {
      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'gh-entry-btn';
      upBtn.textContent = '📁 .. (voltar pasta)';
      upBtn.addEventListener('click', () => {
        const parent = st.currentPath.split('/').slice(0, -1).join('/');
        void openDirectory(st.activeRepo.owner, st.activeRepo.name, parent);
      });
      list.appendChild(upBtn);
    }

    for (const item of st.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gh-entry-btn';
      const icon = item.type === 'dir' ? '📁' : item.isImage ? '🖼' : '📄';
      const badge = item.type === 'dir' ? 'DIR' : item.isImage ? 'IMG→ASCII' : `${item.size} B`;
      btn.innerHTML = `<span>${icon} ${escapeHtml(item.name)}</span><small class="mono" style="color:var(--fg-soft)">${badge}</small>`;
      btn.addEventListener('click', () => {
        if (item.type === 'dir') {
          void openDirectory(st.activeRepo.owner, st.activeRepo.name, item.path);
        } else {
          void openFile(st.activeRepo.owner, st.activeRepo.name, item.path);
        }
      });
      list.appendChild(btn);
    }

    area.appendChild(list);
  }

  async function loadRepos() {
    try {
      const qs = st.username ? `?username=${encodeURIComponent(st.username)}` : '';
      const data = await ghFetchJson(`/api/github/repos${qs}`);
      st.repos = data.repos || [];
      st.activeRepo = null;
      st.items = [];
      st.preview = null;
      renderReposList();
      renderBreadcrumb();
      renderContentArea();
      toast(`${st.repos.length} repositórios carregados.`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function openDirectory(owner, repo, dirPath) {
    try {
      st.activeRepo = { owner, name: repo };
      st.currentPath = dirPath;
      st.preview = null;
      renderReposList();
      renderBreadcrumb();
      const qs = `?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(dirPath)}`;
      const data = await ghFetchJson(`/api/github/contents${qs}`);
      st.items = data.items || [];
      renderContentArea();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function openFile(owner, repo, filePath) {
    try {
      const qs = `?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(filePath)}&width=46`;
      const data = await ghFetchJson(`/api/github/file${qs}`);
      st.preview = data.preview;
      renderContentArea();
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function shareToComms(text) {
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: text }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao enviar no Comms');
      toast('Enviado para o app Comms.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function mountGitHubWindow(container) {
    loadSessionCreds();
    container.innerHTML = `
      <div class="gh-app">
        <form class="gh-auth-bar" id="gh-connect-form">
          <input type="text" id="gh-input-user" value="${escapeHtml(st.username || 'Hir0-0')}" placeholder="Username público (ex.: Hir0-0)" />
          <input type="password" class="gh-auth-bar__pat" id="gh-input-pat" value="${escapeHtml(st.token)}" placeholder="PAT opcional (salvo só em sessionStorage)" autocomplete="off" />
          <button type="submit" class="btn btn--sm btn--primary">Conectar</button>
          <button type="button" class="btn btn--sm btn--danger" id="gh-btn-clear-session" title="Apagar username e PAT desta aba">Limpar Sessão</button>
        </form>
        <div class="gh-session-note mono">
          <span id="gh-session-status"></span>
          <span>Imagens → ASCII colorido</span>
        </div>
        <div class="gh-body">
          <div class="gh-repos-pane" id="gh-repos-list"></div>
          <div class="gh-explorer-pane">
            <div class="gh-breadcrumb" id="gh-breadcrumb"></div>
            <div class="gh-content-area" id="gh-content-area"></div>
          </div>
        </div>
      </div>
    `;

    st.rootEl = container;
    renderStatusNote();
    renderReposList();
    renderBreadcrumb();

    container.querySelector('#gh-connect-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const user = container.querySelector('#gh-input-user').value;
      const pat = container.querySelector('#gh-input-pat').value;
      saveSessionCreds(user, pat);
      renderStatusNote();
      void loadRepos();
    });

    container.querySelector('#gh-btn-clear-session')?.addEventListener('click', () => {
      clearSessionCreds();
      container.querySelector('#gh-input-user').value = '';
      container.querySelector('#gh-input-pat').value = '';
      renderStatusNote();
      renderReposList();
      renderBreadcrumb();
      renderContentArea();
      toast('Sessão GitHub limpa (sessionStorage removido).');
    });
  }

  function openGitHubApp() {
    OS.wm?.openCustomWindow({
      id: 'github',
      title: 'GitHub // Explorer de Sessão',
      shortTitle: 'GitHub',
      icon: '⌥',
      tag: 'SESSION ONLY',
      accent: '#05AFF2',
      width: 900,
      height: 600,
      persistent: true,
      mount: mountGitHubWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('github', openGitHubApp);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
