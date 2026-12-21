/**
 * Cyberdeck OS Native App: Monitor de Notícias (RSS / Atom)
 * Lightweight news reader for Tech, Games, Ciência, and custom RSS/Atom feeds
 * with 1-click "Enviar para Comms" headline sharing.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    category: 'tech',
    items: [],
    loading: false,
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

  async function shareHeadlineToComms(item) {
    const msg = `[RSS · ${item.source}] ${item.title}${item.link ? ` — ${item.link}` : ''}`;
    try {
      const res = await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: msg }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao enviar manchete');
      toast('Manchete enviada ao Comms!');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderItems(errorMsg) {
    const list = st.rootEl?.querySelector('#rss-feed-list');
    if (!list) return;
    list.innerHTML = '';

    if (st.loading) {
      const loading = document.createElement('div');
      loading.className = 'mono';
      loading.style.color = 'var(--fg-soft)';
      loading.textContent = 'Carregando feeds RSS/Atom...';
      list.appendChild(loading);
      return;
    }

    if (errorMsg) {
      const errDiv = document.createElement('div');
      errDiv.className = 'weather-error mono';
      errDiv.textContent = errorMsg;
      list.appendChild(errDiv);
    }

    if (st.items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mono';
      empty.style.color = 'var(--fg-soft)';
      empty.textContent = 'Nenhuma manchete disponível no momento.';
      list.appendChild(empty);
      return;
    }

    for (const item of st.items) {
      const card = document.createElement('article');
      card.className = 'rss-card';

      const head = document.createElement('div');
      head.className = 'rss-card__head mono';
      const src = document.createElement('span');
      src.className = 'badge-pill';
      src.textContent = item.source;
      const date = document.createElement('span');
      date.textContent = item.publishedAt ? item.publishedAt.slice(0, 22) : '';
      head.append(src, date);

      const title = document.createElement('h3');
      title.className = 'rss-card__title';
      title.textContent = item.title;

      card.append(head, title);

      if (item.summary) {
        const p = document.createElement('p');
        p.className = 'rss-card__summary';
        p.textContent = item.summary;
        card.appendChild(p);
      }

      const actions = document.createElement('div');
      actions.className = 'rss-card__actions';

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.className = 'btn btn--sm btn--primary';
      sendBtn.textContent = '⇄ Enviar no Comms';
      sendBtn.addEventListener('click', () => void shareHeadlineToComms(item));
      actions.appendChild(sendBtn);

      if (item.link) {
        const linkBtn = document.createElement('a');
        linkBtn.className = 'btn btn--sm';
        linkBtn.href = item.link;
        linkBtn.target = '_blank';
        linkBtn.rel = 'noopener noreferrer';
        linkBtn.textContent = '↗ Ler Matéria';
        actions.appendChild(linkBtn);
      }

      card.appendChild(actions);
      list.appendChild(card);
    }
  }

  async function loadCategory(category) {
    st.category = category;
    st.loading = true;
    st.rootEl?.querySelectorAll('[data-rss-cat]').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.rssCat === category);
    });
    renderItems(null);

    try {
      const res = await fetch(`/api/rss?category=${encodeURIComponent(category)}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      st.items = data.items || [];
      st.loading = false;
      renderItems(null);
    } catch (err) {
      st.items = [];
      st.loading = false;
      renderItems(err.message);
    }
  }

  async function loadCustomUrl(url) {
    st.loading = true;
    renderItems(null);
    try {
      const res = await fetch(`/api/rss?url=${encodeURIComponent(url)}`);
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      st.items = data.items || [];
      st.loading = false;
      renderItems(null);
    } catch (err) {
      st.items = [];
      st.loading = false;
      renderItems(err.message);
    }
  }

  function mountRssWindow(container) {
    container.innerHTML = `
      <div class="rss-app">
        <div class="rss-bar">
          <div class="rss-tabs">
            <button type="button" class="ecosim-tab is-active" data-rss-cat="tech">Tech</button>
            <button type="button" class="ecosim-tab" data-rss-cat="games">Games</button>
            <button type="button" class="ecosim-tab" data-rss-cat="science">Ciência</button>
          </div>
          <button type="button" class="btn btn--sm" id="rss-btn-refresh">↻ Atualizar</button>
        </div>

        <form class="rss-custom-form" id="rss-custom-form">
          <input type="text" id="rss-custom-url" placeholder="Ou cole qualquer URL de feed RSS / Atom (https://...)" />
          <button type="submit" class="btn btn--sm btn--pqc">Abrir Feed</button>
        </form>

        <div class="rss-feed-list" id="rss-feed-list"></div>
      </div>
    `;

    st.rootEl = container;

    container.querySelectorAll('[data-rss-cat]').forEach((btn) => {
      btn.addEventListener('click', () => void loadCategory(btn.dataset.rssCat));
    });

    container.querySelector('#rss-btn-refresh')?.addEventListener('click', () => {
      const custom = container.querySelector('#rss-custom-url')?.value.trim();
      if (custom) void loadCustomUrl(custom);
      else void loadCategory(st.category);
    });

    container.querySelector('#rss-custom-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const url = container.querySelector('#rss-custom-url')?.value.trim();
      if (url) void loadCustomUrl(url);
    });

    void loadCategory(st.category);
  }

  function openRssApp() {
    OS.wm?.openCustomWindow({
      id: 'rss',
      title: 'Notícias // Feed RSS & Atom',
      shortTitle: 'Notícias',
      icon: '◉',
      tag: 'RSS / ATOM',
      accent: '#F2A03D',
      width: 720,
      height: 560,
      persistent: true,
      mount: mountRssWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('rss', openRssApp);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
