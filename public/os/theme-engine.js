/**
 * Adão Web OS — Engine de Temas em Runtime (Zero alteração na lógica dos apps).
 * Gerencia 5 temas retrofuturistas com polaridade dark/light automática,
 * persistência local, compatibilidade retroativa com `lv-theme` e modal visual de seleção.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  window.AdaoOS = OS;

  const SKIN_STORAGE_KEY = 'adao_skin_v1';
  const LEGACY_THEME_KEY = 'lv-theme';
  const DEFAULT_SKIN = 'blade-runner';

  const THEMES = [
    {
      id: 'blade-runner',
      name: 'Blade Runner 2049',
      shortLabel: 'BLADE',
      polarity: 'dark',
      tag: 'Padrão',
      description: 'Neo-noir chuvoso com obsidiana translúcida, luz âmbar holográfica e ciano frio.',
      swatches: ['#07090d', '#131924', '#f5b942', '#38d9f5', '#f43f5e'],
      defaultCrt: 'on',
    },
    {
      id: 'night-city',
      name: 'Cyberpunk 2077',
      shortLabel: '2077',
      polarity: 'dark',
      tag: 'Tático',
      description: 'Interface cyberdeck de Night City: carvão elétrico, coral néon, amarelo tático e ciano neural.',
      swatches: ['#08070d', '#181327', '#fcee0a', '#00f0ff', '#ff2e55'],
      defaultCrt: 'on',
    },
    {
      id: 'tales-loop',
      name: 'Tales from the Loop',
      shortLabel: 'LOOP',
      polarity: 'light',
      tag: 'Claro',
      description: 'Retrofuturismo escandinavo analógico anos 80: marfim quente, grafite, laranja industrial e petróleo.',
      swatches: ['#ede7da', '#f9f5ec', '#1b242c', '#1d7a8a', '#d95d24'],
      defaultCrt: 'off',
    },
    {
      id: 'hiro-crt',
      name: 'ヒロ // CRT Clássico',
      shortLabel: 'HIRO',
      polarity: 'dark',
      tag: 'Original',
      description: 'Identidade original construtivista do portfólio: verde terminal #54D930, azul #05AFF2 e scanlines CRT.',
      swatches: ['#0a0d0a', '#161c14', '#54D930', '#05AFF2', '#F2A03D'],
      defaultCrt: 'on',
    },
    {
      id: 'obsidian-minimal',
      name: 'Obsidian Minimal',
      shortLabel: 'MINIMAL',
      polarity: 'dark',
      tag: 'Silencioso',
      description: 'Estética minimalista calma estilo Pro Display: vidro grafite profundo, tipografia cristalina e azul safira.',
      swatches: ['#0c0d10', '#1e2129', '#f3f5f9', '#3b82f6', '#22c55e'],
      defaultCrt: 'off',
    },
  ];

  const THEME_MAP = new Map(THEMES.map((t) => [t.id, t]));

  function resolveSkinId(raw) {
    if (!raw || typeof raw !== 'string') return DEFAULT_SKIN;
    const key = raw.trim().toLowerCase();
    if (THEME_MAP.has(key)) return key;
    if (key === 'light') return 'tales-loop';
    if (key === 'dark') return 'blade-runner';
    return DEFAULT_SKIN;
  }

  function getCurrentSkinId() {
    const attr = document.documentElement.getAttribute('data-skin');
    if (attr && THEME_MAP.has(attr)) return attr;
    try {
      const stored = localStorage.getItem(SKIN_STORAGE_KEY);
      if (stored && THEME_MAP.has(stored)) return stored;
      const legacy = localStorage.getItem(LEGACY_THEME_KEY);
      if (legacy === 'light') return 'tales-loop';
    } catch {}
    return DEFAULT_SKIN;
  }

  function getCurrentTheme() {
    return THEME_MAP.get(getCurrentSkinId()) || THEMES[0];
  }

  function syncThemeButtons(theme) {
    const tbBtn = document.getElementById('tb-btn-theme');
    if (tbBtn) {
      tbBtn.textContent = `◐ ${theme.shortLabel}`;
      tbBtn.title = `Tema ativo: ${theme.name} (clique para abrir o seletor de temas)`;
    }
    const commsBtn = document.getElementById('btn-theme-toggle');
    if (commsBtn) {
      commsBtn.textContent = `[${theme.shortLabel}]`;
      commsBtn.title = `Tema ativo: ${theme.name} (clique para abrir seletor de temas)`;
    }
    const modal = document.getElementById('modal-theme-picker');
    if (modal && modal.classList.contains('is-open')) {
      renderThemeCards();
    }
  }

  function applyTheme(rawId, options = {}) {
    const skinId = resolveSkinId(rawId);
    const theme = THEME_MAP.get(skinId) || THEMES[0];

    document.documentElement.setAttribute('data-skin', theme.id);
    document.documentElement.setAttribute('data-theme', theme.polarity);

    try {
      localStorage.setItem(SKIN_STORAGE_KEY, theme.id);
      localStorage.setItem(LEGACY_THEME_KEY, theme.polarity);
    } catch {}

    if (options.applyRecommendedCrt && typeof OS.desktop?.setCrt === 'function') {
      OS.desktop.setCrt(theme.defaultCrt === 'on');
    }

    syncThemeButtons(theme);
    OS.bus?.emit('theme:changed', theme);
    return theme;
  }

  function cycleTheme() {
    const cur = getCurrentSkinId();
    const idx = THEMES.findIndex((t) => t.id === cur);
    const next = THEMES[(idx + 1) % THEMES.length];
    return applyTheme(next.id);
  }

  function renderThemeCards() {
    const grid = document.getElementById('theme-picker-grid');
    if (!grid) return;
    const currentId = getCurrentSkinId();
    grid.innerHTML = '';

    for (const theme of THEMES) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `theme-card${theme.id === currentId ? ' is-active' : ''}`;
      card.dataset.skinId = theme.id;

      const swatchesHtml = theme.swatches
        .map((hex) => `<span class="theme-card__swatch" style="background:${hex}"></span>`)
        .join('');

      card.innerHTML = `
        <div class="theme-card__head">
          <strong>${theme.name}</strong>
          <span class="theme-card__badge">${theme.id === currentId ? 'ATIVO' : theme.tag}</span>
        </div>
        <div class="theme-card__swatches">${swatchesHtml}</div>
        <p class="theme-card__desc">${theme.description}</p>
      `;

      card.addEventListener('click', () => {
        applyTheme(theme.id);
        renderThemeCards();
      });

      grid.appendChild(card);
    }

    const crtStatus = document.getElementById('theme-modal-crt-status');
    if (crtStatus) {
      const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
      crtStatus.textContent = isOn ? 'Scanlines CRT: LIGADO' : 'Scanlines CRT: DESLIGADO';
    }
  }

  function openThemeModal() {
    const modal = document.getElementById('modal-theme-picker');
    if (!modal) return;
    renderThemeCards();
    modal.classList.add('is-open');
  }

  function closeThemeModal() {
    document.getElementById('modal-theme-picker')?.classList.remove('is-open');
  }

  function initThemeEngine() {
    const active = applyTheme(getCurrentSkinId());

    // Modal close bindings
    document.querySelectorAll('#modal-theme-picker [data-close-modal]').forEach((b) => {
      b.addEventListener('click', closeThemeModal);
    });
    document.getElementById('modal-theme-picker')?.addEventListener('click', (ev) => {
      if (ev.target === document.getElementById('modal-theme-picker')) closeThemeModal();
    });

    document.getElementById('theme-modal-toggle-crt')?.addEventListener('click', () => {
      const isOn = document.documentElement.getAttribute('data-crt') !== 'off';
      if (typeof OS.desktop?.setCrt === 'function') {
        OS.desktop.setCrt(!isOn);
      } else {
        document.documentElement.setAttribute('data-crt', !isOn ? 'on' : 'off');
      }
      renderThemeCards();
    });

    // Sincroniza botão do Comms (captura antes do listener legado para abrir seletor visual)
    const commsBtn = document.getElementById('btn-theme-toggle');
    if (commsBtn) {
      commsBtn.addEventListener(
        'click',
        (ev) => {
          ev.stopImmediatePropagation();
          openThemeModal();
        },
        true,
      );
    }

    syncThemeButtons(active);
  }

  OS.themes = {
    list: () => THEMES.map((t) => ({ ...t })),
    getCurrent: getCurrentTheme,
    getCurrentId: getCurrentSkinId,
    apply: applyTheme,
    cycle: cycleTheme,
    openModal: openThemeModal,
    closeModal: closeThemeModal,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initThemeEngine);
  } else {
    initThemeEngine();
  }
})();
