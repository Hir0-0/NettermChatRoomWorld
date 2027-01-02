/**
 * Etapa 4 — Modal Visual do Card Studio (`card-studio-modal.js`).
 * Interface completa sem código para criar cartas customizadas, subir imagem Base64 ou URL,
 * montar efeitos modulares (Gatilho + Ação + Valor), pré-visualizar o holograma 2.5D,
 * adicionar direto ao deck/pool da Run e fazer backup Exportar/Importar JSON.
 */

import {
  STUDIO_ACTIONS,
  STUDIO_TRIGGERS,
  describeModularEffect,
} from '../services/card-studio-store.js';
import { getAttributeVisual } from './hologram-fx.js';

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function openCardStudioModal({
  overlayEl,
  boxEl,
  studioStore,
  runManager,
  fallbackSvg,
  toast,
  onChanged,
  onInspect,
}) {
  if (!overlayEl || !boxEl) return;

  const draft = {
    id: null,
    name: '',
    kind: 'monster',
    attribute: 'LIGHT',
    level: 4,
    atk: 1900,
    def: 1400,
    rarity: 'Ultra Rare',
    race: 'Cyberse',
    image: '',
    effectTrigger: 'ON_SUMMON',
    effectAction: 'DAMAGE_LP',
    effectValue: 500,
    desc: '',
  };

  function resetDraft() {
    draft.id = null;
    draft.name = '';
    draft.kind = 'monster';
    draft.attribute = 'LIGHT';
    draft.level = 4;
    draft.atk = 1900;
    draft.def = 1400;
    draft.rarity = 'Ultra Rare';
    draft.race = 'Cyberse';
    draft.image = '';
    draft.effectTrigger = 'ON_SUMMON';
    draft.effectAction = 'DAMAGE_LP';
    draft.effectValue = 500;
    draft.desc = '';
  }

  function loadCardIntoDraft(card) {
    draft.id = card.id;
    draft.name = card.name || '';
    draft.kind = card.frameType === 'spell' ? 'spell' : card.frameType === 'trap' ? 'trap' : 'monster';
    draft.attribute = card.attribute || 'LIGHT';
    draft.level = card.level ?? 4;
    draft.atk = card.atk ?? 1600;
    draft.def = card.def ?? 1200;
    draft.rarity = card.rarity || 'Rare';
    draft.race = card.race || 'Cyberse';
    draft.image = card.imageCropped || card.imageSmall || '';
    draft.effectTrigger = card.effect?.trigger || 'NONE';
    draft.effectAction = card.effect?.action || 'DRAW';
    draft.effectValue = card.effect?.value ?? 1;
    draft.desc = card.desc || '';
  }

  function renderPreviewMarkup() {
    const isMonster = draft.kind === 'monster';
    const attr = getAttributeVisual(draft.attribute);
    const imgSrc = draft.image || fallbackSvg;
    const effPreview =
      draft.effectTrigger !== 'NONE'
        ? describeModularEffect({
            trigger: draft.effectTrigger,
            action: draft.effectAction,
            value: draft.effectValue,
          })
        : 'Carta Normal (sem efeito ativável).';

    return `
      <div class="cd-studio-preview" style="--holo-color:${attr.color};--holo-glow:${attr.glow};">
        <div class="cd-label">PRÉVIA DO HOLOGRAMA 2.5D</div>
        <div class="cd-studio-holo-box">
          <div class="cd-monster-holo__sprite-wrap" style="width:128px;height:128px;">
            <img class="cd-monster-holo__img" src="${escapeHtml(imgSrc)}" onerror="this.src='${fallbackSvg}'" alt="Prévia" />
            <div class="cd-monster-holo__scanlines"></div>
          </div>
          <div class="cd-studio-preview__name">${escapeHtml(draft.name || 'Nova Carta Custom')}</div>
          <div class="cd-inspector__tags" style="justify-content:center;">
            <span class="cd-tag">${isMonster ? `Monstro · Nv ${draft.level}` : draft.kind === 'spell' ? 'Magia' : 'Armadilha'}</span>
            ${isMonster ? `<span class="cd-tag">${escapeHtml(attr.label)}</span>` : ''}
            <span class="cd-tag ${draft.rarity === 'Ultra Rare' ? 'cd-tag--ultra' : 'cd-tag--rare'}">${escapeHtml(draft.rarity)}</span>
          </div>
          ${
            isMonster
              ? `<div class="cd-inspector__stats" style="justify-content:center;"><span>ATK ${draft.atk}</span><span>DEF ${draft.def}</span></div>`
              : ''
          }
          <div class="cd-inspector__desc" style="width:100%;font-size:11.5px;">${escapeHtml(draft.desc || effPreview)}</div>
        </div>
      </div>
    `;
  }

  function renderStudio() {
    overlayEl.hidden = false;
    const isMonster = draft.kind === 'monster';
    const hasActiveRun = Boolean(runManager.run && runManager.run.status === 'active');
    const savedCards = studioStore.listCards();

    boxEl.innerHTML = `
      <div class="cd-modal__head">
        <div>
          <span class="cd-label">CARD STUDIO · SEM CÓDIGO · PERSISTÊNCIA LOCALSTORAGE</span>
          <h3>🎨 Criador de Cartas &amp; Efeitos Modulares</h3>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="cs-export-json">⬇ Exportar JSON</button>
          <label class="cd-btn cd-btn--ghost cd-btn--sm" style="cursor:pointer;">
            ⬆ Importar JSON
            <input type="file" id="cs-import-file" accept=".json,application/json" hidden />
          </label>
          <button type="button" class="cd-btn cd-btn--ghost cd-btn--sm" id="cs-close">Fechar</button>
        </div>
      </div>

      <div class="cd-studio-grid">
        <form class="cd-studio-form" id="cs-form">
          <div class="cd-studio-row">
            <label class="cd-field" style="flex:2;">
              <span class="cd-label">NOME DA CARTA</span>
              <input type="text" class="cd-input" id="cs-name" maxlength="60" placeholder="Ex: Cyber Phoenix" value="${escapeHtml(draft.name)}" required />
            </label>
            <label class="cd-field" style="flex:1;">
              <span class="cd-label">TIPO</span>
              <select class="cd-input" id="cs-kind">
                <option value="monster" ${draft.kind === 'monster' ? 'selected' : ''}>Monstro</option>
                <option value="spell" ${draft.kind === 'spell' ? 'selected' : ''}>Magia (Spell)</option>
                <option value="trap" ${draft.kind === 'trap' ? 'selected' : ''}>Armadilha (Trap)</option>
              </select>
            </label>
          </div>

          ${
            isMonster
              ? `
            <div class="cd-studio-row">
              <label class="cd-field">
                <span class="cd-label">ATRIBUTO</span>
                <select class="cd-input" id="cs-attr">
                  ${['LIGHT', 'DARK', 'FIRE', 'WATER', 'EARTH', 'WIND', 'DIVINE']
                    .map((a) => `<option value="${a}" ${draft.attribute === a ? 'selected' : ''}>${a}</option>`)
                    .join('')}
                </select>
              </label>
              <label class="cd-field">
                <span class="cd-label">NÍVEL (1–12)</span>
                <input type="number" class="cd-input" id="cs-level" min="1" max="12" value="${draft.level}" />
              </label>
              <label class="cd-field">
                <span class="cd-label">ATK</span>
                <input type="number" class="cd-input" id="cs-atk" min="0" max="5000" step="50" value="${draft.atk}" />
              </label>
              <label class="cd-field">
                <span class="cd-label">DEF</span>
                <input type="number" class="cd-input" id="cs-def" min="0" max="5000" step="50" value="${draft.def}" />
              </label>
            </div>
          `
              : ''
          }

          <div class="cd-studio-row">
            <label class="cd-field">
              <span class="cd-label">RARIDADE</span>
              <select class="cd-input" id="cs-rarity">
                ${['Common', 'Rare', 'Ultra Rare']
                  .map((r) => `<option value="${r}" ${draft.rarity === r ? 'selected' : ''}>${r}</option>`)
                  .join('')}
              </select>
            </label>
            <label class="cd-field" style="flex:2;">
              <span class="cd-label">URL DA IMAGEM (OU UPLOAD BASE64 ABAIXO)</span>
              <input type="text" class="cd-input" id="cs-img-url" placeholder="https://... ou faça upload" value="${draft.image.startsWith('data:') ? '' : escapeHtml(draft.image)}" />
            </label>
          </div>

          <div class="cd-studio-row" style="align-items:center;">
            <label class="cd-btn cd-btn--sm" style="cursor:pointer;">
              📁 Upload Imagem (Base64)
              <input type="file" id="cs-img-file" accept="image/*" hidden />
            </label>
            <span class="cd-combatant-sub">${draft.image.startsWith('data:') ? '✓ Imagem Base64 carregada!' : 'PNG, JPG ou WEBP para carta e holograma'}</span>
          </div>

          <!-- Construtor de Efeitos Modular -->
          <div class="cd-studio-effect-box">
            <div class="cd-label" style="color:var(--accent);margin-bottom:6px;">CONSTRUTOR DE EFEITOS MODULAR</div>
            <div class="cd-studio-row">
              <label class="cd-field">
                <span class="cd-label">GATILHO</span>
                <select class="cd-input" id="cs-trigger">
                  ${STUDIO_TRIGGERS.map((t) => `<option value="${t.id}" ${draft.effectTrigger === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
                </select>
              </label>
              <label class="cd-field">
                <span class="cd-label">AÇÃO</span>
                <select class="cd-input" id="cs-action" ${draft.effectTrigger === 'NONE' ? 'disabled' : ''}>
                  ${STUDIO_ACTIONS.map((a) => `<option value="${a.id}" ${draft.effectAction === a.id ? 'selected' : ''}>${escapeHtml(a.label)}</option>`).join('')}
                </select>
              </label>
              <label class="cd-field" style="max-width:110px;">
                <span class="cd-label">VALOR</span>
                <input type="number" class="cd-input" id="cs-value" min="1" max="2000" value="${draft.effectValue}" ${draft.effectTrigger === 'NONE' ? 'disabled' : ''} />
              </label>
            </div>
          </div>

          <label class="cd-field">
            <span class="cd-label">DESCRIÇÃO (OPCIONAL — GERADA AUTOMATICAMENTE SE VAZIA)</span>
            <textarea class="cd-input" id="cs-desc" rows="2" maxlength="320" placeholder="Texto de lore ou efeito...">${escapeHtml(draft.desc)}</textarea>
          </label>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="submit" class="cd-btn cd-btn--primary">💾 ${draft.id ? 'Atualizar Carta' : 'Salvar no Pool'}</button>
            ${
              hasActiveRun
                ? '<button type="button" class="cd-btn cd-btn--success" id="cs-save-add-deck">＋ Salvar &amp; Adicionar ao Deck da Run</button>'
                : ''
            }
            <button type="button" class="cd-btn cd-btn--ghost" id="cs-reset">Limpar</button>
          </div>
        </form>

        <div id="cs-preview-host">${renderPreviewMarkup()}</div>
      </div>

      <div style="border-top:1px solid var(--border-subtle);padding-top:12px;">
        <div class="cd-label" style="margin-bottom:8px;">CARTAS CUSTOMIZADAS SALVAS (${savedCards.length})</div>
        ${
          savedCards.length === 0
            ? '<div class="cd-combatant-sub">Nenhuma carta customizada criada ainda. Crie sua primeira carta acima ou importe um arquivo JSON!</div>'
            : `
          <div class="cd-studio-saved-list">
            ${savedCards
              .map(
                (c) => `
              <div class="cd-studio-saved-item" data-cs-inspect="${c.id}">
                <img src="${escapeHtml(c.imageSmall || fallbackSvg)}" onerror="this.src='${fallbackSvg}'" alt="${escapeHtml(c.name)}" />
                <div style="flex:1;min-width:0;">
                  <strong>${escapeHtml(c.name)}</strong>
                  <div class="cd-combatant-sub">${escapeHtml(c.type)}${c.atk !== undefined ? ` · ATK ${c.atk}/DEF ${c.def}` : ''} · ${escapeHtml(c.rarity)}</div>
                </div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                  ${hasActiveRun ? `<button type="button" class="cd-btn cd-btn--success cd-btn--sm" data-cs-add-run="${c.id}">+ Deck</button>` : ''}
                  <button type="button" class="cd-btn cd-btn--sm" data-cs-edit="${c.id}">Editar</button>
                  <button type="button" class="cd-btn cd-btn--danger cd-btn--sm" data-cs-del="${c.id}">✕</button>
                </div>
              </div>
            `,
              )
              .join('')}
          </div>
        `
        }
      </div>
    `;

    bindStudioEvents();
  }

  function updateLivePreviewOnly() {
    const host = boxEl.querySelector('#cs-preview-host');
    if (host) host.innerHTML = renderPreviewMarkup();
  }

  function saveCurrentDraft(alsoAddToRun = false) {
    const res = studioStore.saveCard({ ...draft });
    if (!res.ok) {
      toast(res.error, true);
      return;
    }
    runManager.unlockCustomStarterCard(res.card.id);
    if (alsoAddToRun) {
      const added = runManager.addCustomCardToRunDeck(res.card.id);
      if (added.ok) {
        toast(`🎨 "${res.card.name}" criada e adicionada ao Deck da Run!`);
      } else {
        toast(`Carta salva no pool! (${added.error})`);
      }
    } else {
      toast(`🎨 "${res.card.name}" salva no Card Studio e adicionada ao pool!`);
    }
    onInspect?.(res.card.id);
    resetDraft();
    onChanged?.();
    renderStudio();
  }

  function bindStudioEvents() {
    boxEl.querySelector('#cs-close')?.addEventListener('click', () => {
      overlayEl.hidden = true;
      onChanged?.();
    });

    boxEl.querySelector('#cs-name')?.addEventListener('input', (ev) => {
      draft.name = ev.target.value;
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-kind')?.addEventListener('change', (ev) => {
      draft.kind = ev.target.value;
      if (draft.kind === 'spell') draft.effectTrigger = 'ON_ACTIVATE';
      else if (draft.kind === 'trap') draft.effectTrigger = 'ON_ENEMY_ATTACK';
      else draft.effectTrigger = 'ON_SUMMON';
      renderStudio();
    });
    boxEl.querySelector('#cs-attr')?.addEventListener('change', (ev) => {
      draft.attribute = ev.target.value;
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-level')?.addEventListener('input', (ev) => {
      draft.level = Number(ev.target.value || 4);
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-atk')?.addEventListener('input', (ev) => {
      draft.atk = Number(ev.target.value || 0);
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-def')?.addEventListener('input', (ev) => {
      draft.def = Number(ev.target.value || 0);
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-rarity')?.addEventListener('change', (ev) => {
      draft.rarity = ev.target.value;
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-img-url')?.addEventListener('input', (ev) => {
      draft.image = ev.target.value.trim();
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-img-file')?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        toast('Use uma imagem menor que 2 MB para salvar no localStorage.', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        draft.image = String(reader.result || '');
        renderStudio();
      };
      reader.readAsDataURL(file);
    });
    boxEl.querySelector('#cs-trigger')?.addEventListener('change', (ev) => {
      draft.effectTrigger = ev.target.value;
      renderStudio();
    });
    boxEl.querySelector('#cs-action')?.addEventListener('change', (ev) => {
      draft.effectAction = ev.target.value;
      const meta = STUDIO_ACTIONS.find((a) => a.id === draft.effectAction);
      if (meta) draft.effectValue = meta.defaultVal;
      renderStudio();
    });
    boxEl.querySelector('#cs-value')?.addEventListener('input', (ev) => {
      draft.effectValue = Number(ev.target.value || 1);
      updateLivePreviewOnly();
    });
    boxEl.querySelector('#cs-desc')?.addEventListener('input', (ev) => {
      draft.desc = ev.target.value;
      updateLivePreviewOnly();
    });

    boxEl.querySelector('#cs-form')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveCurrentDraft(false);
    });

    boxEl.querySelector('#cs-save-add-deck')?.addEventListener('click', () => {
      saveCurrentDraft(true);
    });

    boxEl.querySelector('#cs-reset')?.addEventListener('click', () => {
      resetDraft();
      renderStudio();
    });

    // Exportar JSON
    boxEl.querySelector('#cs-export-json')?.addEventListener('click', () => {
      const json = studioStore.exportJson();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'card-duel-studio.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Backup JSON das cartas customizadas exportado!');
    });

    // Importar JSON
    boxEl.querySelector('#cs-import-file')?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const res = studioStore.importJson(String(reader.result || ''));
        if (!res.ok) {
          toast(res.error, true);
          return;
        }
        for (const c of res.cards) {
          runManager.unlockCustomStarterCard(c.id);
        }
        toast(`✓ ${res.importedCount} carta(s) importada(s) com sucesso!`);
        onChanged?.();
        renderStudio();
      };
      reader.readAsText(file);
    });

    // Ações na lista de cartas salvas
    boxEl.querySelectorAll('[data-cs-inspect]').forEach((el) => {
      el.addEventListener('mouseenter', () => onInspect?.(Number(el.dataset.csInspect)));
    });

    boxEl.querySelectorAll('[data-cs-add-run]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = runManager.addCustomCardToRunDeck(Number(btn.dataset.csAddRun));
        if (!res.ok) {
          toast(res.error, true);
          return;
        }
        toast('Carta adicionada ao Deck da Run ativa!');
        onChanged?.();
      });
    });

    boxEl.querySelectorAll('[data-cs-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = studioStore.listCards().find((c) => c.id === Number(btn.dataset.csEdit));
        if (card) {
          loadCardIntoDraft(card);
          renderStudio();
        }
      });
    });

    boxEl.querySelectorAll('[data-cs-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = studioStore.deleteCard(Number(btn.dataset.csDel));
        if (res.ok) {
          toast('Carta removida do Card Studio.');
          onChanged?.();
          renderStudio();
        }
      });
    });
  }

  renderStudio();
}
