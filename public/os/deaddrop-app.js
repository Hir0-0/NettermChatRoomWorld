/**
 * Cyberdeck OS Native App: Dead Drop (Cofre Temporário Autodestrutivo)
 * Ephemeral notes and files stored in RAM with configurable burn-after-read
 * (1..N downloads) and TTL minutes expiration.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    kind: 'note',
    drops: [],
    selectedFile: null, // { name, dataB64 }
    rootEl: null,
    pollTimer: null,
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

  async function refreshDrops() {
    try {
      const res = await fetch('/api/deaddrop');
      const data = await res.json();
      if (res.ok && data.ok) {
        st.drops = data.drops || [];
        renderDropsList();
      }
    } catch {}
  }

  function renderDropsList() {
    const list = st.rootEl?.querySelector('#dd-list');
    if (!list) return;
    list.innerHTML = '';

    if (st.drops.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mono';
      empty.style.fontSize = '11.5px';
      empty.style.color = 'var(--fg-soft)';
      empty.textContent = 'Nenhum Dead Drop ativo no cofre.';
      list.appendChild(empty);
      return;
    }

    for (const d of st.drops) {
      const card = document.createElement('div');
      card.className = 'dd-card';

      const mins = Math.floor(d.remainingSeconds / 60);
      const secs = String(d.remainingSeconds % 60).padStart(2, '0');

      const top = document.createElement('div');
      top.className = 'session-card__head';
      top.innerHTML = `<strong>${d.kind === 'file' ? '📦' : '📝'} ${escapeHtml(d.title)}</strong><span class="badge-pill mono">${escapeHtml(d.id)}</span>`;

      const meta = document.createElement('div');
      meta.className = 'mono';
      meta.style.fontSize = '10.5px';
      meta.style.color = 'var(--fg-soft)';
      meta.textContent = `Restam ${d.remainingDownloads}/${d.maxDownloads} leituras · Expira em ${mins}m${secs}s · ${d.sizeBytes} B`;

      const acts = document.createElement('div');
      acts.className = 'ecosim-controls';

      const claimBtn = document.createElement('button');
      claimBtn.type = 'button';
      claimBtn.className = 'btn btn--sm btn--primary';
      claimBtn.textContent = d.kind === 'file' ? '↓ Baixar (Consome 1)' : '👁 Ler (Consome 1)';
      claimBtn.addEventListener('click', () => void claimDrop(d.id));

      const shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'btn btn--sm btn--pqc';
      shareBtn.textContent = '⇄ Código no Comms';
      shareBtn.addEventListener('click', () => void shareDropCode(d));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--sm btn--danger';
      delBtn.textContent = '× Destruir';
      delBtn.addEventListener('click', () => void destroyDrop(d.id));

      acts.append(claimBtn, shareBtn, delBtn);
      card.append(top, meta, acts);
      list.appendChild(card);
    }
  }

  async function claimDrop(id) {
    try {
      const res = await fetch(`/api/deaddrop/${encodeURIComponent(id)}/claim`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Drop indisponível');
      st.drops = data.drops || [];
      renderDropsList();

      const claimed = data.claimed;
      const revBox = st.rootEl?.querySelector('#dd-revealed');
      if (claimed.kind === 'note') {
        if (revBox) {
          revBox.textContent =
            `[${claimed.id} · ${claimed.title}] ${claimed.destroyed ? '(AUTODESTRUÍDO APÓS LEITURA)' : `(restam ${claimed.remainingDownloads})`}\n\n${claimed.contentText}`;
          revBox.classList.remove('is-hidden');
        }
      } else if (claimed.dataB64) {
        const bin = atob(claimed.dataB64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const blob = new Blob([arr]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = claimed.fileName || 'deaddrop.bin';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (revBox) {
          revBox.textContent = `[${claimed.id}] Arquivo "${claimed.fileName}" baixado.${claimed.destroyed ? ' Cofre autodestruído.' : ''}`;
          revBox.classList.remove('is-hidden');
        }
      }
      toast(claimed.destroyed ? `Drop ${id} lido e autodestruído!` : `Drop ${id} lido.`);
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function destroyDrop(id) {
    try {
      const res = await fetch(`/api/deaddrop/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.ok) {
        st.drops = data.drops || [];
        renderDropsList();
        toast(`Drop ${id} destruído.`);
      }
    } catch {}
  }

  async function shareDropCode(drop) {
    try {
      await fetch('/api/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: `[DEAD DROP] Código ${drop.id} ("${drop.title}") — autodestrói após ${drop.remainingDownloads} leitura(s). Abra o app DeadDrop para resgatar.`,
        }),
      });
      toast(`Código ${drop.id} enviado ao Comms.`);
    } catch {}
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function mountDeadDrop(container) {
    container.innerHTML = `
      <div class="dd-app">
        <form class="dd-pane" id="dd-create-form">
          <h3 class="modal-subhead" style="margin:0">Novo Dead Drop Efêmero</h3>
          <div class="ecosim-modes">
            <button type="button" class="ecosim-tab is-active" data-dd-kind="note">Nota Rápida</button>
            <button type="button" class="ecosim-tab" data-dd-kind="file">Arquivo Temporário</button>
          </div>

          <label class="field">
            <span>Título (opcional)</span>
            <input type="text" id="dd-title" maxlength="60" placeholder="Ex.: Senha Wi-Fi, Chave temporária..." />
          </label>

          <div id="dd-note-wrap">
            <label class="field">
              <span>Conteúdo da Nota</span>
              <textarea class="dd-textarea" id="dd-note-text" placeholder="Escreva o conteúdo que será destruído após leitura ou expiração..."></textarea>
            </label>
          </div>

          <div id="dd-file-wrap" class="is-hidden">
            <button type="button" class="btn btn--sm" id="dd-btn-pick-file">Escolher Arquivo (até 10 MB)</button>
            <div class="mono" id="dd-file-label" style="font-size:11px;color:var(--fg-soft);margin-top:6px">Nenhum arquivo selecionado</div>
            <input type="file" id="dd-file-input" class="sr-only" />
          </div>

          <div class="form-grid-2">
            <label class="field">
              <span>Autodestruir após leituras</span>
              <select id="dd-max-dl">
                <option value="1" selected>1 download (Burn-after-read)</option>
                <option value="2">2 downloads</option>
                <option value="5">5 downloads</option>
              </select>
            </label>
            <label class="field">
              <span>Expira em (TTL)</span>
              <select id="dd-ttl">
                <option value="1">1 minuto</option>
                <option value="5">5 minutos</option>
                <option value="15" selected>15 minutos</option>
                <option value="60">60 minutos</option>
              </select>
            </label>
          </div>

          <button type="submit" class="btn btn--primary">⏳ Criar Dead Drop →</button>
        </form>

        <div class="dd-pane">
          <div class="session-card__head">
            <h3 class="modal-subhead" style="margin:0">Cofre Ativo (RAM)</h3>
            <button type="button" class="btn btn--sm" id="dd-btn-refresh">↻</button>
          </div>
          <div class="dd-revealed is-hidden" id="dd-revealed"></div>
          <div id="dd-list" style="display:flex;flex-direction:column;gap:8px"></div>
        </div>
      </div>
    `;

    st.rootEl = container;

    container.querySelectorAll('[data-dd-kind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.kind = btn.dataset.ddKind;
        container.querySelectorAll('[data-dd-kind]').forEach((b) => b.classList.toggle('is-active', b === btn));
        container.querySelector('#dd-note-wrap').classList.toggle('is-hidden', st.kind !== 'note');
        container.querySelector('#dd-file-wrap').classList.toggle('is-hidden', st.kind !== 'file');
      });
    });

    const fIn = container.querySelector('#dd-file-input');
    container.querySelector('#dd-btn-pick-file')?.addEventListener('click', () => fIn.click());
    fIn?.addEventListener('change', (ev) => {
      const file = ev.target.files?.[0];
      ev.target.value = '';
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        st.selectedFile = { name: file.name, dataB64: res.slice(res.indexOf(',') + 1) };
        container.querySelector('#dd-file-label').textContent = `${file.name} (${file.size} B)`;
      };
      reader.readAsDataURL(file);
    });

    container.querySelector('#dd-create-form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const payload = {
        kind: st.kind,
        title: container.querySelector('#dd-title').value.trim(),
        contentText: container.querySelector('#dd-note-text').value,
        fileName: st.selectedFile?.name,
        dataB64: st.selectedFile?.dataB64,
        maxDownloads: Number.parseInt(container.querySelector('#dd-max-dl').value, 10) || 1,
        ttlMinutes: Number.parseInt(container.querySelector('#dd-ttl').value, 10) || 15,
      };
      try {
        const res = await fetch('/api/deaddrop', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao criar Dead Drop');
        st.drops = data.drops || [];
        st.selectedFile = null;
        container.querySelector('#dd-title').value = '';
        container.querySelector('#dd-note-text').value = '';
        container.querySelector('#dd-file-label').textContent = 'Nenhum arquivo selecionado';
        renderDropsList();
        toast(`Dead Drop ${data.drop.id} criado.`);
      } catch (err) {
        toast(err.message, true);
      }
    });

    container.querySelector('#dd-btn-refresh')?.addEventListener('click', () => void refreshDrops());

    void refreshDrops();
    if (!st.pollTimer) {
      st.pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') void refreshDrops();
      }, 5000);
    }
  }

  function openDeadDropApp() {
    OS.wm?.openCustomWindow({
      id: 'deaddrop',
      title: 'Dead Drop // Cofre Efêmero',
      shortTitle: 'DeadDrop',
      icon: '⏳',
      tag: 'AUTODESTRUIR',
      accent: '#F25430',
      width: 740,
      height: 560,
      persistent: true,
      mount: mountDeadDrop,
    });
  }

  function init() {
    OS.registerNativeApp?.('deaddrop', openDeadDropApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
