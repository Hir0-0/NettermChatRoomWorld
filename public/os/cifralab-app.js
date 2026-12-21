/**
 * Cyberdeck OS Native App: Laboratório CifraChain (Sandbox Didática Isolada)
 * Permite gerar pares PQC isolados (ML-KEM-768 + ML-DSA-65 + ECDH P-256), cifrar texto
 * no formato CCHY1, testar adulteração de 1 byte e verificar decifragem sem afetar o Comms.
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    keyInfo: null,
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

  async function generateKeys() {
    try {
      const res = await fetch('/api/sandbox/keygen', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Erro ao gerar chaves sandbox');
      st.keyInfo = data.keyInfo;
      renderKeyInfo();
      toast('Par de chaves PQC isolado gerado na Sandbox.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  function renderKeyInfo() {
    if (!st.rootEl || !st.keyInfo) return;
    const k = st.keyInfo;
    st.rootEl.querySelector('#lab-fp').textContent = k.fingerprint;
    st.rootEl.querySelector('#lab-sizes').textContent =
      `ML-KEM-768: ${k.kemPublicKeyBytes}B · ML-DSA-65: ${k.sigPublicKeyBytes}B · ECDH P-256: ${k.ecdhPublicKeyBytes}B · ID: ${k.sandboxId}`;
  }

  async function sealMessage() {
    if (!st.keyInfo) await generateKeys();
    const plaintext = st.rootEl?.querySelector('#lab-plain')?.value || '';
    try {
      const res = await fetch('/api/sandbox/seal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxId: st.keyInfo.sandboxId, plaintext }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Falha ao cifrar');
      const s = data.sealed;
      st.rootEl.querySelector('#lab-envelope').value = s.envelopeB64;
      st.rootEl.querySelector('#lab-signature').value = s.signatureB64;
      st.rootEl.querySelector('#lab-seal-meta').textContent =
        `Header: ${s.headerMagic} · Envelope: ${s.envelopeBytes}B · Assinatura ML-DSA-65: ${s.signatureBytes}B · SHA-256: ${s.plaintextSha256.slice(0, 16)}...`;
      toast('Payload cifrado em envelope CCHY1 + assinado ML-DSA-65.');
    } catch (err) {
      toast(err.message, true);
    }
  }

  async function openMessage() {
    if (!st.keyInfo) return;
    const envelopeB64 = st.rootEl?.querySelector('#lab-envelope')?.value || '';
    const signatureB64 = st.rootEl?.querySelector('#lab-signature')?.value || '';
    const outEl = st.rootEl?.querySelector('#lab-open-result');

    try {
      const res = await fetch('/api/sandbox/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sandboxId: st.keyInfo.sandboxId,
          envelopeB64,
          signatureB64,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (outEl) {
          outEl.className = 'lab-result lab-result--err';
          outEl.textContent = `[REJEITADO · ${data.code || 'CRYPTO_ERR'}] ${data.error}`;
        }
        return;
      }
      if (outEl) {
        outEl.className = 'lab-result lab-result--ok';
        outEl.textContent =
          `[ASSINATURA ML-DSA-65 & GCM AUTENTICADOS ✓]\nTexto decifrado: "${data.opened.plaintext}"\nSHA-256: ${data.opened.plaintextSha256}`;
      }
    } catch (err) {
      toast(err.message, true);
    }
  }

  function tamperOneChar() {
    const envEl = st.rootEl?.querySelector('#lab-envelope');
    if (!envEl || envEl.value.length < 20) return;
    const mid = Math.floor(envEl.value.length / 2);
    const ch = envEl.value[mid] === 'A' ? 'B' : 'A';
    envEl.value = envEl.value.slice(0, mid) + ch + envEl.value.slice(mid + 1);
    toast('1 caractere adulterado no envelope — clique em Decifrar para ver a rejeição!');
  }

  function mountCifraLab(container) {
    container.innerHTML = `
      <div class="lab-app">
        <div class="gh-session-note mono">
          <span>SANDBOX ISOLADA — chaves efêmeras próprias (não afeta o Comms)</span>
          <button type="button" class="os-mini-btn os-mini-btn--accent" id="lab-btn-keygen">↻ Gerar Novo Par PQC</button>
        </div>

        <div class="identity-box">
          <span class="meta-label">FINGERPRINT DA SANDBOX (NIST FIPS 203 + FIPS 204 + ECDH P-256)</span>
          <div class="identity-box__fp mono" id="lab-fp">gerando...</div>
          <div class="identity-box__sub mono" id="lab-sizes">—</div>
        </div>

        <div class="lab-grid">
          <div class="lab-box">
            <h3 class="modal-subhead" style="margin:0">1. Cifrar Envelope CCHY1</h3>
            <textarea class="lab-textarea" id="lab-plain">Mensagem secreta protegida contra computadores quânticos!</textarea>
            <button type="button" class="btn btn--sm btn--primary" id="lab-btn-seal">⛨ Cifrar + Assinar ML-DSA-65 →</button>
            <div class="mono" id="lab-seal-meta" style="font-size:10.5px;color:var(--fg-soft)">Aguardando cifragem...</div>
          </div>

          <div class="lab-box">
            <h3 class="modal-subhead" style="margin:0">2. Decifrar &amp; Testar Integridade</h3>
            <label class="field">
              <span>Envelope CCHY1 (Base64)</span>
              <textarea class="lab-textarea" id="lab-envelope" placeholder="Envelope base64 gerado à esquerda..."></textarea>
            </label>
            <label class="field">
              <span>Assinatura ML-DSA-65 (Base64)</span>
              <textarea class="lab-textarea" id="lab-signature" style="min-height:48px" placeholder="Assinatura base64..."></textarea>
            </label>
            <div class="ecosim-controls">
              <button type="button" class="btn btn--sm btn--primary" id="lab-btn-open">✓ Decifrar &amp; Verificar</button>
              <button type="button" class="btn btn--sm btn--danger" id="lab-btn-tamper">⚡ Adulterar 1 Byte</button>
            </div>
            <div class="lab-result" id="lab-open-result">Resultado da verificação aparecerá aqui.</div>
          </div>
        </div>
      </div>
    `;

    st.rootEl = container;
    container.querySelector('#lab-btn-keygen')?.addEventListener('click', () => void generateKeys());
    container.querySelector('#lab-btn-seal')?.addEventListener('click', () => void sealMessage());
    container.querySelector('#lab-btn-open')?.addEventListener('click', () => void openMessage());
    container.querySelector('#lab-btn-tamper')?.addEventListener('click', tamperOneChar);

    if (st.keyInfo) renderKeyInfo();
    else void generateKeys();
  }

  function openCifraLabApp() {
    OS.wm?.openCustomWindow({
      id: 'cifralab',
      title: 'CifraLab // Sandbox PQC Isolada',
      shortTitle: 'CifraLab',
      icon: '⛨',
      tag: 'CCHY1 SANDBOX',
      accent: '#54D930',
      width: 820,
      height: 600,
      persistent: true,
      mount: mountCifraLab,
    });
  }

  function init() {
    OS.registerNativeApp?.('cifralab', openCifraLabApp);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
