/**
 * Adão Web OS Native App: Assistente Pessoal "Adão" (Local-First)
 * - Chat com LLM local (Ollama / llama.cpp) + skills determinísticas offline
 * - Memória Efêmera (RAM) vs Persistente (cifrada CifraChain CCHY1) + Wipe Total
 * - Cards de Confirmação Criptográfica (argsSha256, TTL 120s) para ações ui/write/network/destructive
 * - Editor de Personalidade versionado com Rollback em 1 clique + Trilha de Auditoria
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    rootEl: null,
    activeTab: 'chat', // 'chat' | 'persona' | 'memory' | 'audit'
    sessionId: 'default',
    memoryMode: 'ephemeral',
    includeChatHistory: false,
    includeBrowserTabs: false,
    status: null,
    messages: [],
    audit: [],
    sending: false,
  };

  function showToast(msg, isError) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isError ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3500);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function riskColor(risk) {
    if (risk === 'destructive') return '#F25430';
    if (risk === 'write' || risk === 'network') return '#F2A03D';
    if (risk === 'ui') return '#05AFF2';
    return '#54D930';
  }

  async function refreshStatus() {
    try {
      const res = await fetch('/api/assistant/status');
      const data = await res.json();
      if (res.ok && data.ok && data.status) {
        st.status = data.status;
        renderHeader();
        renderPersonaTab();
        renderMemoryTab();
      }
    } catch {}
  }

  async function refreshMessages() {
    try {
      const qs = `sessionId=${encodeURIComponent(st.sessionId)}&mode=${encodeURIComponent(st.memoryMode)}`;
      const res = await fetch(`/api/assistant/messages?${qs}`);
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.messages)) {
        st.messages = data.messages;
        renderChatTab();
      }
    } catch {}
  }

  async function refreshAudit() {
    try {
      const res = await fetch('/api/assistant/audit?limit=80');
      const data = await res.json();
      if (res.ok && data.ok && Array.isArray(data.entries)) {
        st.audit = data.entries;
        renderAuditTab();
      }
    } catch {}
  }

  async function sendChatMessage(text) {
    const clean = (text || '').trim();
    if (!clean || st.sending) return;
    st.sending = true;
    renderChatControls();

    try {
      const windows = (OS.wm?.listWindows?.() || []).map((w) => ({
        id: w.id,
        title: w.title,
        minimized: Boolean(w.minimized),
        maximized: Boolean(w.maximized),
        focused: Boolean(w.focused),
      }));

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: st.sessionId,
          message: clean,
          memoryMode: st.memoryMode,
          windows,
          scope: {
            includeWindows: true,
            includeApps: true,
            includeStorageTree: true,
            includeTelemetry: true,
            includeWeather: true,
            includeHomelab: true,
            includeBrowserTabs: st.includeBrowserTabs,
            includeChatHistory: st.includeChatHistory,
            chatHistoryLimit: st.includeChatHistory ? 10 : 0,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao falar com o Adão');
      await Promise.all([refreshMessages(), refreshStatus(), refreshAudit()]);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      st.sending = false;
      renderChatControls();
    }
  }

  async function invokeQuickSkill(skillId, input) {
    if (st.sending) return;
    st.sending = true;
    renderChatControls();
    try {
      const res = await fetch('/api/assistant/skill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          skillId,
          sessionId: st.sessionId,
          input: input || {},
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao executar skill');
      await Promise.all([refreshMessages(), refreshStatus(), refreshAudit()]);
    } catch (err) {
      showToast(err.message, true);
    } finally {
      st.sending = false;
      renderChatControls();
    }
  }

  async function handleProposalDecision(proposalId, decision) {
    try {
      const res = await fetch(`/api/assistant/confirm/${encodeURIComponent(proposalId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro na confirmação');
      if (decision === 'approve') {
        showToast(data.execution?.summary || 'Ação executada com sucesso.');
      } else {
        showToast('Proposta recusada e registrada na auditoria.');
      }
      await Promise.all([refreshStatus(), refreshAudit()]);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderHeader() {
    if (!st.rootEl || !st.status) return;
    const h = st.status.llmHealth;
    const llmEl = st.rootEl.querySelector('#ad-llm-badge');
    const memBtn = st.rootEl.querySelector('#ad-btn-mem-mode');

    if (llmEl) {
      llmEl.textContent = h.online
        ? `LLM LOCAL: ${h.engine.toUpperCase()} (${h.model}) ON`
        : `LLM LOCAL: ${h.engine.toUpperCase()} OFF (Skills ativas)`;
      llmEl.style.color = h.online ? '#54D930' : '#F2A03D';
      llmEl.title = h.message;
    }

    if (memBtn) {
      memBtn.textContent =
        st.memoryMode === 'ephemeral' ? '🧠 MEMÓRIA: EFÊMERA (RAM)' : '🔒 MEMÓRIA: PERSISTENTE (PQC)';
      memBtn.style.borderColor = st.memoryMode === 'ephemeral' ? '#05AFF2' : '#54D930';
    }
  }

  function renderChatControls() {
    if (!st.rootEl) return;
    const sendBtn = st.rootEl.querySelector('#ad-btn-send');
    if (sendBtn) {
      sendBtn.disabled = st.sending;
      sendBtn.textContent = st.sending ? 'Pensando...' : 'Enviar →';
    }
  }

  function renderChatTab() {
    if (!st.rootEl) return;
    const feed = st.rootEl.querySelector('#ad-chat-feed');
    const proposalsBox = st.rootEl.querySelector('#ad-pending-proposals');
    if (!feed) return;

    feed.innerHTML = '';
    if (st.messages.length === 0) {
      const welcome = document.createElement('div');
      welcome.className = 'mono';
      welcome.style.cssText = 'opacity:.8;font-size:12px;padding:10px;line-height:1.5;';
      welcome.innerHTML =
        '<strong>✦ Adão — Assistente Local-First</strong><br>' +
        'Privacidade por padrão: 100% local (fallback externo desligado), histórico do Comms e abas do Browser são opt-in.<br>' +
        'Experimente os botões de Skills acima ou digite <code>/briefing</code>, <code>/files</code>, <code>/note Ideia | Texto</code> ou <code>/help</code>.';
      feed.appendChild(welcome);
    } else {
      for (const m of st.messages) {
        const bubble = document.createElement('div');
        const isUser = m.role === 'user';
        bubble.style.cssText =
          `padding:8px 10px;border-radius:6px;font-size:13px;line-height:1.45;white-space:pre-wrap;word-break:break-word;` +
          (isUser
            ? 'align-self:flex-end;max-width:84%;background:rgba(5,175,242,.18);border:1px solid rgba(5,175,242,.45);'
            : 'align-self:flex-start;max-width:92%;background:rgba(84,217,48,.09);border:1px solid rgba(84,217,48,.35);');
        const meta = document.createElement('div');
        meta.className = 'mono';
        meta.style.cssText = 'font-size:10px;opacity:.7;margin-bottom:4px;';
        meta.textContent = isUser
          ? 'VOCÊ'
          : `ADÃO${m.engineUsed ? ' · ' + m.engineUsed : ''}`;

        const body = document.createElement('div');
        body.textContent = m.content;
        bubble.append(meta, body);
        feed.appendChild(bubble);
      }
      feed.scrollTop = feed.scrollHeight;
    }

    if (proposalsBox) {
      proposalsBox.innerHTML = '';
      const pending = st.status?.pendingProposals || [];
      if (pending.length === 0) {
        proposalsBox.style.display = 'none';
        return;
      }
      proposalsBox.style.display = 'flex';
      for (const p of pending) {
        const card = document.createElement('div');
        card.className = 'mono';
        card.style.cssText =
          `border:1px solid ${riskColor(p.riskLevel)};border-radius:6px;padding:8px 10px;background:rgba(0,0,0,.45);font-size:12px;display:flex;flex-direction:column;gap:6px;`;
        card.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong>⚠ CONFIRMAÇÃO NECESSÁRIA: ${escapeHtml(p.title)}</strong>
            <span style="color:${riskColor(p.riskLevel)};font-weight:700;">[${escapeHtml(p.riskLevel.toUpperCase())}]</span>
          </div>
          <div style="opacity:.85;">${escapeHtml(p.description)}</div>
          <div style="font-size:11px;opacity:.75;word-break:break-all;">
            ação: <code>${escapeHtml(p.actionId)}</code> · args: <code>${escapeHtml(JSON.stringify(p.args))}</code> · sha256:${escapeHtml(p.argsSha256.slice(0, 12))}
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end;">
            <button type="button" class="btn btn--sm" data-ad-reject="${escapeHtml(p.proposalId)}">✕ Recusar</button>
            <button type="button" class="btn btn--sm btn--primary" data-ad-approve="${escapeHtml(p.proposalId)}">✓ Confirmar Execução</button>
          </div>
        `;
        card.querySelector('[data-ad-approve]')?.addEventListener('click', () => {
          void handleProposalDecision(p.proposalId, 'approve');
        });
        card.querySelector('[data-ad-reject]')?.addEventListener('click', () => {
          void handleProposalDecision(p.proposalId, 'reject');
        });
        proposalsBox.appendChild(card);
      }
    }
  }

  function renderPersonaTab() {
    if (!st.rootEl || !st.status?.persona) return;
    const p = st.status.persona;
    const verEl = st.rootEl.querySelector('#ad-persona-version');
    const verbSel = st.rootEl.querySelector('#ad-persona-verbosity');
    const toneIn = st.rootEl.querySelector('#ad-persona-tone');
    const instrIn = st.rootEl.querySelector('#ad-persona-instr');
    const traitsList = st.rootEl.querySelector('#ad-traits-list');
    const verSel = st.rootEl.querySelector('#ad-rollback-select');

    if (verEl) verEl.textContent = `v${p.version} · atualizado em ${p.updatedAt}`;
    if (verbSel && document.activeElement !== verbSel) verbSel.value = p.editableStyle.verbosity;
    if (toneIn && document.activeElement !== toneIn) toneIn.value = p.editableStyle.tone;
    if (instrIn && document.activeElement !== instrIn) instrIn.value = p.editableStyle.customInstructions;

    if (traitsList) {
      traitsList.innerHTML = '';
      if (!p.learnedTraits || p.learnedTraits.length === 0) {
        traitsList.innerHTML = '<div class="mono" style="opacity:.7;font-size:12px;">Nenhum traço personalizado salvo.</div>';
      } else {
        for (const t of p.learnedTraits) {
          const row = document.createElement('div');
          row.className = 'shortcut-row mono';
          row.innerHTML =
            `<span>${escapeHtml(t.statement)}</span>` +
            `<button type="button" class="btn btn--sm" data-del-trait="${escapeHtml(t.id)}">✕</button>`;
          row.querySelector('[data-del-trait]')?.addEventListener('click', async () => {
            const res = await fetch(`/api/assistant/persona/traits/${encodeURIComponent(t.id)}`, {
              method: 'DELETE',
            });
            if (res.ok) {
              await refreshStatus();
              showToast('Traço removido.');
            }
          });
          traitsList.appendChild(row);
        }
      }
    }

    if (verSel) {
      verSel.innerHTML = '';
      for (const v of st.status.personaVersions || []) {
        const opt = document.createElement('option');
        opt.value = String(v.version);
        opt.textContent = `Versão v${v.version} (${v.updatedAt.slice(0, 19)})`;
        verSel.appendChild(opt);
      }
    }
  }

  function renderMemoryTab() {
    if (!st.rootEl || !st.status) return;
    const cfg = st.status.config;
    const engSel = st.rootEl.querySelector('#ad-cfg-engine');
    const urlIn = st.rootEl.querySelector('#ad-cfg-url');
    const modIn = st.rootEl.querySelector('#ad-cfg-model');
    const skillsBox = st.rootEl.querySelector('#ad-skills-list');
    const factsBox = st.rootEl.querySelector('#ad-facts-list');

    if (engSel && document.activeElement !== engSel) engSel.value = cfg.engine;
    if (urlIn && document.activeElement !== urlIn) urlIn.value = cfg.endpointUrl;
    if (modIn && document.activeElement !== modIn) modIn.value = cfg.model;

    if (skillsBox) {
      skillsBox.innerHTML = '';
      for (const s of st.status.skills || []) {
        const row = document.createElement('div');
        row.className = 'shortcut-row mono';
        row.innerHTML = `
          <div>
            <strong>${escapeHtml(s.name)}</strong> <span style="opacity:.7;">(${escapeHtml(s.id)} · ${escapeHtml(s.riskLevel)})</span>
            <div style="font-size:11px;opacity:.75;">${escapeHtml(s.description)}</div>
          </div>
          <button type="button" class="btn btn--sm ${s.enabled ? 'btn--primary' : ''}" data-toggle-skill="${escapeHtml(s.id)}">
            ${s.enabled ? 'ATIVA' : 'OFF'}
          </button>
        `;
        row.querySelector('[data-toggle-skill]')?.addEventListener('click', async () => {
          const res = await fetch(`/api/assistant/skills/${encodeURIComponent(s.id)}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: !s.enabled }),
          });
          if (res.ok) {
            await refreshStatus();
            showToast(`Skill "${s.name}" ${!s.enabled ? 'ativada' : 'desativada'}.`);
          }
        });
        skillsBox.appendChild(row);
      }
    }

    if (factsBox) {
      factsBox.innerHTML = '';
      const facts = st.status.facts || [];
      if (facts.length === 0) {
        factsBox.innerHTML = '<div class="mono" style="opacity:.7;font-size:12px;">Nenhum fato salvo na memória persistente cifrada.</div>';
      } else {
        for (const f of facts) {
          const row = document.createElement('div');
          row.className = 'shortcut-row mono';
          row.innerHTML =
            `<span>${escapeHtml(f.text)}</span>` +
            `<button type="button" class="btn btn--sm" data-del-fact="${escapeHtml(f.id)}">✕</button>`;
          row.querySelector('[data-del-fact]')?.addEventListener('click', async () => {
            const res = await fetch(`/api/assistant/memory/facts/${encodeURIComponent(f.id)}`, {
              method: 'DELETE',
            });
            if (res.ok) {
              await refreshStatus();
              showToast('Fato removido da memória.');
            }
          });
          factsBox.appendChild(row);
        }
      }
    }
  }

  function renderAuditTab() {
    if (!st.rootEl) return;
    const box = st.rootEl.querySelector('#ad-audit-list');
    if (!box) return;
    box.innerHTML = '';
    if (st.audit.length === 0) {
      box.innerHTML = '<div class="mono" style="opacity:.7;font-size:12px;">Nenhum evento de auditoria registrado ainda.</div>';
      return;
    }
    for (const e of st.audit) {
      const row = document.createElement('div');
      row.className = 'shortcut-row mono';
      row.style.fontSize = '11px';
      row.innerHTML =
        `<span>[${escapeHtml(e.timestamp.slice(11, 19))}] <strong>${escapeHtml(e.event)}</strong>${e.actionId ? ' · ' + escapeHtml(e.actionId) : ''} — ${escapeHtml(e.summary)}</span>` +
        `<span style="opacity:.8;">${escapeHtml(e.decision || '')}</span>`;
      box.appendChild(row);
    }
  }

  function switchTab(tab) {
    st.activeTab = tab;
    if (!st.rootEl) return;
    st.rootEl.querySelectorAll('[data-ad-tab]').forEach((btn) => {
      btn.classList.toggle('btn--primary', btn.getAttribute('data-ad-tab') === tab);
    });
    st.rootEl.querySelectorAll('[data-ad-panel]').forEach((panel) => {
      panel.style.display = panel.getAttribute('data-ad-panel') === tab ? 'flex' : 'none';
    });
    if (tab === 'audit') void refreshAudit();
  }

  function buildBody() {
    const wrap = document.createElement('div');
    wrap.style.cssText =
      'display:flex;flex-direction:column;height:100%;padding:12px;gap:10px;overflow:hidden;box-sizing:border-box;';

    wrap.innerHTML = `
      <div class="mono" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--border,rgba(84,217,48,.3));border-radius:6px;background:rgba(0,0,0,.28);font-size:11px;">
        <div id="ad-llm-badge" style="font-weight:700;">LLM LOCAL: verificando...</div>
        <div style="color:#54D930;">🔒 100% LOCAL · FALLBACK EXTERNO OFF</div>
        <button type="button" class="btn btn--sm" id="ad-btn-mem-mode">🧠 MEMÓRIA: EFÊMERA (RAM)</button>
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:space-between;align-items:center;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn btn--sm btn--primary" data-ad-tab="chat">✦ Conversa &amp; Skills</button>
          <button type="button" class="btn btn--sm" data-ad-tab="persona">◈ Personalidade</button>
          <button type="button" class="btn btn--sm" data-ad-tab="memory">⛨ Memória, LLM &amp; Skills</button>
          <button type="button" class="btn btn--sm" data-ad-tab="audit">◎ Auditoria</button>
        </div>
        <button type="button" class="btn btn--sm" id="ad-btn-clear-chat">Limpar Sessão</button>
      </div>

      <!-- TAB 1: CONVERSA & SKILLS -->
      <div data-ad-panel="chat" style="display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;">
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
          <button type="button" class="btn btn--sm" id="ad-quick-briefing">📊 Briefing do OS</button>
          <button type="button" class="btn btn--sm" id="ad-quick-docs">📁 Listar Documentos</button>
          <button type="button" class="btn btn--sm" id="ad-quick-note">✎ Criar Nota (Skill)</button>
          <button type="button" class="btn btn--sm" id="ad-quick-homelab">📡 HomeLab</button>
          <label class="mono" style="font-size:11px;display:inline-flex;align-items:center;gap:4px;margin-left:auto;">
            <input type="checkbox" id="ad-opt-comms" /> Comms (opt-in)
          </label>
          <label class="mono" style="font-size:11px;display:inline-flex;align-items:center;gap:4px;">
            <input type="checkbox" id="ad-opt-browser" /> Browser (opt-in)
          </label>
        </div>

        <div id="ad-chat-feed" style="flex:1;overflow:auto;display:flex;flex-direction:column;gap:8px;padding:8px;border:1px solid var(--border,rgba(84,217,48,.22));border-radius:6px;background:rgba(0,0,0,.22);"></div>
        <div id="ad-pending-proposals" style="display:none;flex-direction:column;gap:6px;max-height:170px;overflow:auto;"></div>

        <form id="ad-form-chat" style="display:flex;gap:8px;">
          <input type="text" id="ad-chat-input" placeholder="Fale com o Adão ou use /briefing, /files, /note Título | Conteúdo, /open homelab..." style="flex:1;" autocomplete="off" />
          <button type="submit" class="btn btn--sm btn--primary" id="ad-btn-send">Enviar →</button>
        </form>
      </div>

      <!-- TAB 2: PERSONALIDADE -->
      <div data-ad-panel="persona" style="display:none;flex-direction:column;gap:10px;flex:1;overflow:auto;">
        <div class="mono" style="font-size:12px;">Versão atual: <strong id="ad-persona-version">—</strong></div>
        <form id="ad-form-persona" style="display:flex;flex-direction:column;gap:8px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
              Estilo / Verbosidade
              <select id="ad-persona-verbosity">
                <option value="concise">Conciso (Padrão)</option>
                <option value="technical">Técnico Detalhado</option>
                <option value="conversational">Conversacional</option>
              </select>
            </label>
            <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
              Tom
              <input type="text" id="ad-persona-tone" placeholder="pragmatic-calm" />
            </label>
          </div>
          <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
            Instruções Personalizadas (editável)
            <textarea id="ad-persona-instr" rows="3"></textarea>
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="submit" class="btn btn--sm btn--primary">Salvar Personalidade</button>
            <button type="button" class="btn btn--sm" id="ad-btn-persona-reset">Restaurar Padrão de Fábrica</button>
          </div>
        </form>

        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-top:1px solid var(--border,rgba(84,217,48,.2));padding-top:8px;">
          <select id="ad-rollback-select" style="flex:1;min-width:180px;"></select>
          <button type="button" class="btn btn--sm" id="ad-btn-rollback">↺ Rollback em 1 Clique</button>
        </div>

        <div style="border-top:1px solid var(--border,rgba(84,217,48,.2));padding-top:8px;display:flex;flex-direction:column;gap:6px;">
          <strong class="mono" style="font-size:12px;">Traços Aprovados</strong>
          <form id="ad-form-trait" style="display:flex;gap:8px;">
            <input type="text" id="ad-trait-input" placeholder="Ex.: Prefiro respostas em tópicos curtos" style="flex:1;" />
            <button type="submit" class="btn btn--sm btn--primary">+ Aprovar Traço</button>
          </form>
          <div id="ad-traits-list" style="display:flex;flex-direction:column;gap:6px;"></div>
        </div>
      </div>

      <!-- TAB 3: MEMÓRIA, LLM & SKILLS -->
      <div data-ad-panel="memory" style="display:none;flex-direction:column;gap:10px;flex:1;overflow:auto;">
        <form id="ad-form-llm" style="display:grid;grid-template-columns:130px 1fr 1fr auto;gap:8px;align-items:end;">
          <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
            Engine Local
            <select id="ad-cfg-engine">
              <option value="ollama">Ollama</option>
              <option value="llamacpp">llama.cpp</option>
              <option value="off">Off (Skills)</option>
            </select>
          </label>
          <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
            Endpoint Local
            <input type="text" id="ad-cfg-url" placeholder="http://127.0.0.1:11434" />
          </label>
          <label class="mono" style="font-size:11px;display:flex;flex-direction:column;gap:4px;">
            Modelo
            <input type="text" id="ad-cfg-model" placeholder="qwen2.5:7b-instruct" />
          </label>
          <button type="submit" class="btn btn--sm btn--primary">Aplicar</button>
        </form>

        <div style="border-top:1px solid var(--border,rgba(84,217,48,.2));padding-top:8px;display:flex;flex-direction:column;gap:6px;">
          <strong class="mono" style="font-size:12px;">Skills Registradas (Manifesto REA)</strong>
          <div id="ad-skills-list" style="display:flex;flex-direction:column;gap:6px;"></div>
        </div>

        <div style="border-top:1px solid var(--border,rgba(84,217,48,.2));padding-top:8px;display:flex;flex-direction:column;gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong class="mono" style="font-size:12px;">Fatos na Memória Cifrada (CifraChain CCHY1)</strong>
            <button type="button" class="btn btn--sm" id="ad-btn-wipe" style="border-color:#F25430;color:#F25430;">⚠ Wipe Total da Memória</button>
          </div>
          <form id="ad-form-fact" style="display:flex;gap:8px;">
            <input type="text" id="ad-fact-input" placeholder="Adicionar fato persistente (ex.: Uso Linux + Electron)" style="flex:1;" />
            <button type="submit" class="btn btn--sm btn--primary">+ Salvar Fato</button>
          </form>
          <div id="ad-facts-list" style="display:flex;flex-direction:column;gap:6px;"></div>
        </div>
      </div>

      <!-- TAB 4: AUDITORIA -->
      <div data-ad-panel="audit" style="display:none;flex-direction:column;gap:8px;flex:1;overflow:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong class="mono" style="font-size:12px;">Trilha de Auditoria Local Append-Only (audit.jsonl)</strong>
          <button type="button" class="btn btn--sm" id="ad-btn-refresh-audit">⟳ Atualizar</button>
        </div>
        <div id="ad-audit-list" style="display:flex;flex-direction:column;gap:5px;overflow:auto;flex:1;"></div>
      </div>
    `;

    wrap.querySelectorAll('[data-ad-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-ad-tab')));
    });

    wrap.querySelector('#ad-btn-mem-mode')?.addEventListener('click', async () => {
      st.memoryMode = st.memoryMode === 'ephemeral' ? 'persistent' : 'ephemeral';
      await fetch('/api/assistant/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memoryMode: st.memoryMode }),
      }).catch(() => {});
      renderHeader();
      await refreshMessages();
      showToast(
        st.memoryMode === 'ephemeral'
          ? 'Modo Efêmero (RAM): zero gravação em disco.'
          : 'Modo Persistente: cifrado em repouso com CifraChain CCHY1.',
      );
    });

    wrap.querySelector('#ad-btn-clear-chat')?.addEventListener('click', async () => {
      await fetch(
        `/api/assistant/memory/session?sessionId=${encodeURIComponent(st.sessionId)}&mode=${encodeURIComponent(st.memoryMode)}`,
        { method: 'DELETE' },
      );
      await refreshMessages();
      showToast('Histórico da sessão limpo.');
    });

    wrap.querySelector('#ad-opt-comms')?.addEventListener('change', (ev) => {
      st.includeChatHistory = Boolean(ev.target.checked);
    });
    wrap.querySelector('#ad-opt-browser')?.addEventListener('change', (ev) => {
      st.includeBrowserTabs = Boolean(ev.target.checked);
    });

    wrap.querySelector('#ad-quick-briefing')?.addEventListener('click', () => {
      void invokeQuickSkill('os.system-briefing', {});
    });
    wrap.querySelector('#ad-quick-docs')?.addEventListener('click', () => {
      void invokeQuickSkill('explorer.organize-notes', { action: 'list' });
    });
    wrap.querySelector('#ad-quick-note')?.addEventListener('click', () => {
      const title = `Nota ${new Date().toISOString().slice(0, 10)}`;
      void invokeQuickSkill('explorer.organize-notes', {
        action: 'create_note',
        title,
        content: `# ${title}\n\nResumo gerado pelo Assistente Adão.\n`,
      });
    });
    wrap.querySelector('#ad-quick-homelab')?.addEventListener('click', () => {
      void sendChatMessage('/homelab');
    });

    wrap.querySelector('#ad-form-chat')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = wrap.querySelector('#ad-chat-input');
      const val = input.value;
      input.value = '';
      void sendChatMessage(val);
    });

    wrap.querySelector('#ad-form-persona')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const res = await fetch('/api/assistant/persona', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verbosity: wrap.querySelector('#ad-persona-verbosity').value,
          tone: wrap.querySelector('#ad-persona-tone').value.trim(),
          customInstructions: wrap.querySelector('#ad-persona-instr').value.trim(),
        }),
      });
      if (res.ok) {
        await refreshStatus();
        showToast('Personalidade atualizada com snapshot de rollback.');
      }
    });

    wrap.querySelector('#ad-btn-persona-reset')?.addEventListener('click', async () => {
      const res = await fetch('/api/assistant/persona/reset', { method: 'POST' });
      if (res.ok) {
        await refreshStatus();
        showToast('Personalidade restaurada ao padrão de fábrica.');
      }
    });

    wrap.querySelector('#ad-btn-rollback')?.addEventListener('click', async () => {
      const ver = Number(wrap.querySelector('#ad-rollback-select').value);
      if (!ver) return;
      const res = await fetch('/api/assistant/persona/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: ver }),
      });
      if (res.ok) {
        await refreshStatus();
        showToast(`Rollback para personalidade v${ver} concluído.`);
      }
    });

    wrap.querySelector('#ad-form-trait')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = wrap.querySelector('#ad-trait-input');
      const statement = input.value.trim();
      if (!statement) return;
      const res = await fetch('/api/assistant/persona/traits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ statement }),
      });
      if (res.ok) {
        input.value = '';
        await refreshStatus();
        showToast('Traço salvo na personalidade.');
      }
    });

    wrap.querySelector('#ad-form-llm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const res = await fetch('/api/assistant/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: wrap.querySelector('#ad-cfg-engine').value,
          endpointUrl: wrap.querySelector('#ad-cfg-url').value.trim(),
          model: wrap.querySelector('#ad-cfg-model').value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Erro ao configurar LLM local', true);
        return;
      }
      st.status = data.status;
      renderHeader();
      showToast('Configuração de LLM local atualizada.');
    });

    wrap.querySelector('#ad-form-fact')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = wrap.querySelector('#ad-fact-input');
      const text = input.value.trim();
      if (!text) return;
      const res = await fetch('/api/assistant/memory/facts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, sessionId: st.sessionId, pinned: true }),
      });
      if (res.ok) {
        input.value = '';
        await refreshStatus();
        showToast('Fato salvo na memória cifrada PQC.');
      }
    });

    wrap.querySelector('#ad-btn-wipe')?.addEventListener('click', async () => {
      if (!window.confirm('Executar Wipe Total da Memória do Adão (RAM + sobrescrita com zeros em disco)?')) {
        return;
      }
      const res = await fetch('/api/assistant/memory', { method: 'DELETE' });
      if (res.ok) {
        await Promise.all([refreshStatus(), refreshMessages(), refreshAudit()]);
        showToast('Wipe total da memória concluído.');
      }
    });

    wrap.querySelector('#ad-btn-refresh-audit')?.addEventListener('click', () => void refreshAudit());

    st.rootEl = wrap;
    return wrap;
  }

  function openAssistantApp() {
    if (!OS.wm) return;
    OS.wm.openCustomWindow({
      id: 'adao-assistant',
      title: 'Adão // Assistente Pessoal Local-First',
      shortTitle: 'Adão IA',
      icon: '✦',
      tag: 'LOCAL AI · PQC',
      accent: '#54D930',
      width: 880,
      height: 620,
      persistent: true,
      mount(container) {
        container.innerHTML = '';
        container.appendChild(buildBody());
        void Promise.all([refreshStatus(), refreshMessages()]);
      },
    });
    if (st.rootEl) {
      void Promise.all([refreshStatus(), refreshMessages()]);
    }
  }

  function handleUiCommand(cmd) {
    if (!cmd || !cmd.type) return;
    if (cmd.type === 'open_app' && cmd.payload?.appId) {
      OS.desktop?.launchAppById?.(String(cmd.payload.appId));
      return;
    }
    if (cmd.type === 'comms_draft' && typeof cmd.payload?.text === 'string') {
      OS.wm?.openOrFocus?.('comms');
      const input = document.getElementById('chat-input');
      if (input) {
        input.value = cmd.payload.text;
        input.focus();
      }
      showToast('Rascunho preenchido no Comms (pressione Enter quando desejar enviar).');
    }
  }

  function init() {
    OS.registerNativeApp?.('adao-assistant', openAssistantApp);
    OS.bus?.on('assistant:ui-command', handleUiCommand);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
