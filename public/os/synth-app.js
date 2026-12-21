/**
 * Cyberdeck OS Native App: Deck de Áudio / Synth Ambiente (100% Web Audio API)
 * Zero external MP3 files:
 *  - Gerador ambiente: Chuva (ruído filtrado) + Drone/Estática Cyberdeck
 *  - Sequenciador minimalista 8-step (Kick, Snare, Hat, Bass) com BPM ajustável
 *  - Bipes opcionais de interface (UI SFX ON/OFF) via CyberdeckOS.bus
 *  - Osciloscópio ao vivo via AnalyserNode
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const st = {
    ctx: null,
    masterGain: null,
    analyser: null,
    rainNode: null,
    droneNodes: null,
    rainOn: false,
    droneOn: false,
    beatOn: false,
    uiSfxOn: false,
    bpm: 96,
    volume: 0.35,
    stepIdx: 0,
    beatTimer: null,
    pattern: {
      kick: [1, 0, 0, 0, 1, 0, 1, 0],
      snare: [0, 0, 1, 0, 0, 0, 1, 0],
      hat: [1, 1, 1, 1, 1, 1, 1, 1],
      bass: [1, 0, 0, 1, 0, 0, 1, 0],
    },
    scopeCanvas: null,
    rafId: null,
    rootEl: null,
  };

  function ensureAudio() {
    if (!st.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      st.ctx = new AudioCtx();
      st.masterGain = st.ctx.createGain();
      st.masterGain.gain.value = st.volume;
      st.analyser = st.ctx.createAnalyser();
      st.analyser.fftSize = 256;
      st.masterGain.connect(st.analyser);
      st.analyser.connect(st.ctx.destination);
    }
    if (st.ctx.state === 'suspended') {
      void st.ctx.resume();
    }
    return st.ctx;
  }

  function createNoiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const out = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      out[i] = (b0 + b1 + b2 + white * 0.08) * 0.6;
    }
    return buf;
  }

  function toggleRain() {
    const ctx = ensureAudio();
    if (!ctx) return;
    if (st.rainOn) {
      st.rainNode?.src.stop();
      st.rainNode = null;
      st.rainOn = false;
    } else {
      const src = ctx.createBufferSource();
      src.buffer = createNoiseBuffer(ctx, 3);
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1100;
      filter.Q.value = 0.6;
      const gain = ctx.createGain();
      gain.gain.value = 0.35;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(st.masterGain);
      src.start();
      st.rainNode = { src, gain };
      st.rainOn = true;
    }
    syncButtons();
  }

  function toggleDrone() {
    const ctx = ensureAudio();
    if (!ctx) return;
    if (st.droneOn) {
      st.droneNodes?.forEach((o) => o.stop());
      st.droneNodes = null;
      st.droneOn = false;
    } else {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;
      const gain = ctx.createGain();
      gain.gain.value = 0.18;
      filter.connect(gain);
      gain.connect(st.masterGain);

      const freqs = [55, 82.41, 110.3];
      st.droneNodes = freqs.map((f) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = f;
        osc.connect(filter);
        osc.start();
        return osc;
      });
      st.droneOn = true;
    }
    syncButtons();
  }

  function playKick(ctx, t) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.14);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(g);
    g.connect(st.masterGain);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  function playSnare(ctx, t) {
    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, 0.15);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 950;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
    src.connect(filter);
    filter.connect(g);
    g.connect(st.masterGain);
    src.start(t);
  }

  function playHat(ctx, t) {
    const src = ctx.createBufferSource();
    src.buffer = createNoiseBuffer(ctx, 0.05);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    src.connect(filter);
    filter.connect(g);
    g.connect(st.masterGain);
    src.start(t);
  }

  function playBass(ctx, t, step) {
    const notes = [55, 55, 65.41, 73.42, 55, 82.41, 73.42, 65.41];
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(notes[step % notes.length], t);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(filter);
    filter.connect(g);
    g.connect(st.masterGain);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  function playUiBeep(freq) {
    if (!st.uiSfxOn) return;
    const ctx = ensureAudio();
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq || 880, t);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(g);
    g.connect(st.masterGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  function startSequencer() {
    stopSequencer();
    const ctx = ensureAudio();
    if (!ctx) return;
    st.beatOn = true;
    const stepMs = Math.round((60000 / st.bpm) / 2);
    st.beatTimer = setInterval(() => {
      const now = ctx.currentTime;
      const i = st.stepIdx;
      if (st.pattern.kick[i]) playKick(ctx, now);
      if (st.pattern.snare[i]) playSnare(ctx, now);
      if (st.pattern.hat[i]) playHat(ctx, now);
      if (st.pattern.bass[i]) playBass(ctx, now, i);

      st.rootEl?.querySelectorAll('.synth-step').forEach((el) => {
        el.classList.toggle('is-now', Number(el.dataset.step) === i);
      });
      st.stepIdx = (st.stepIdx + 1) % 8;
    }, stepMs);
    syncButtons();
  }

  function stopSequencer() {
    if (st.beatTimer) {
      clearInterval(st.beatTimer);
      st.beatTimer = null;
    }
    st.beatOn = false;
    st.rootEl?.querySelectorAll('.synth-step.is-now').forEach((el) => el.classList.remove('is-now'));
    syncButtons();
  }

  function drawScope() {
    if (st.scopeCanvas) {
      const ctx2d = st.scopeCanvas.getContext('2d');
      const w = st.scopeCanvas.width;
      const h = st.scopeCanvas.height;
      ctx2d.fillStyle = '#060906';
      ctx2d.fillRect(0, 0, w, h);
      ctx2d.strokeStyle = 'rgba(84, 217, 48, 0.16)';
      ctx2d.beginPath();
      ctx2d.moveTo(0, h / 2);
      ctx2d.lineTo(w, h / 2);
      ctx2d.stroke();

      if (st.analyser) {
        const data = new Uint8Array(st.analyser.frequencyBinCount);
        st.analyser.getByteTimeDomainData(data);
        ctx2d.strokeStyle = '#54D930';
        ctx2d.lineWidth = 2;
        ctx2d.beginPath();
        const slice = w / data.length;
        for (let i = 0; i < data.length; i++) {
          const y = (data[i] / 128) * (h / 2);
          if (i === 0) ctx2d.moveTo(0, y);
          else ctx2d.lineTo(i * slice, y);
        }
        ctx2d.stroke();
      }
    }
    st.rafId = requestAnimationFrame(drawScope);
  }

  function syncButtons() {
    if (!st.rootEl) return;
    const bRain = st.rootEl.querySelector('#synth-btn-rain');
    const bDrone = st.rootEl.querySelector('#synth-btn-drone');
    const bBeat = st.rootEl.querySelector('#synth-btn-beat');
    const bSfx = st.rootEl.querySelector('#synth-btn-sfx');
    if (bRain) {
      bRain.textContent = st.rainOn ? '🌧 Chuva: ON' : '🌧 Chuva: OFF';
      bRain.classList.toggle('btn--primary', st.rainOn);
    }
    if (bDrone) {
      bDrone.textContent = st.droneOn ? '∿ Drone: ON' : '∿ Drone: OFF';
      bDrone.classList.toggle('btn--primary', st.droneOn);
    }
    if (bBeat) {
      bBeat.textContent = st.beatOn ? '■ Parar Batida' : '▶ Tocar Batida';
      bBeat.classList.toggle('btn--danger', st.beatOn);
      bBeat.classList.toggle('btn--primary', !st.beatOn);
    }
    if (bSfx) {
      bSfx.textContent = st.uiSfxOn ? '♪ Bipes UI: ON' : '♪ Bipes UI: OFF';
      bSfx.classList.toggle('btn--pqc', st.uiSfxOn);
    }
  }

  function mountSynthWindow(container) {
    container.innerHTML = `
      <div class="synth-app">
        <canvas class="synth-scope" id="synth-scope" width="580" height="82"></canvas>

        <div class="synth-controls-row">
          <div class="ecosim-controls">
            <button type="button" class="btn btn--sm" id="synth-btn-rain">🌧 Chuva: OFF</button>
            <button type="button" class="btn btn--sm" id="synth-btn-drone">∿ Drone: OFF</button>
            <button type="button" class="btn btn--sm" id="synth-btn-sfx">♪ Bipes UI: OFF</button>
          </div>
          <label class="field" style="min-width:130px">
            <span>Volume: <strong id="synth-vol-val">35%</strong></span>
            <input type="range" id="synth-vol" min="0" max="100" value="35" />
          </label>
        </div>

        <div class="synth-controls-row">
          <button type="button" class="btn btn--sm btn--primary" id="synth-btn-beat">▶ Tocar Batida</button>
          <label class="field" style="min-width:160px">
            <span>BPM: <strong id="synth-bpm-val">96</strong></span>
            <input type="range" id="synth-bpm" min="65" max="150" value="96" />
          </label>
          <button type="button" class="btn btn--sm" id="synth-btn-beep">Testar Bipe</button>
        </div>

        <div class="synth-seq" id="synth-seq"></div>
      </div>
    `;

    st.rootEl = container;
    st.scopeCanvas = container.querySelector('#synth-scope');

    // Render 8-step sequencer tracks
    const seq = container.querySelector('#synth-seq');
    const tracks = [
      ['kick', 'Kick'],
      ['snare', 'Snare'],
      ['hat', 'Hi-Hat'],
      ['bass', 'Sub Bass'],
    ];
    for (const [key, label] of tracks) {
      const row = document.createElement('div');
      row.className = 'synth-track';
      const lbl = document.createElement('span');
      lbl.className = 'synth-track__label';
      lbl.textContent = label;
      row.appendChild(lbl);

      for (let i = 0; i < 8; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `synth-step${st.pattern[key][i] ? ' is-on' : ''}`;
        b.dataset.step = String(i);
        b.addEventListener('click', () => {
          st.pattern[key][i] = st.pattern[key][i] ? 0 : 1;
          b.classList.toggle('is-on', Boolean(st.pattern[key][i]));
          playUiBeep(660);
        });
        row.appendChild(b);
      }
      seq.appendChild(row);
    }

    container.querySelector('#synth-btn-rain')?.addEventListener('click', toggleRain);
    container.querySelector('#synth-btn-drone')?.addEventListener('click', toggleDrone);
    container.querySelector('#synth-btn-beat')?.addEventListener('click', () => {
      if (st.beatOn) stopSequencer();
      else startSequencer();
    });
    container.querySelector('#synth-btn-sfx')?.addEventListener('click', () => {
      st.uiSfxOn = !st.uiSfxOn;
      syncButtons();
      if (st.uiSfxOn) playUiBeep(980);
    });
    container.querySelector('#synth-btn-beep')?.addEventListener('click', () => {
      const prev = st.uiSfxOn;
      st.uiSfxOn = true;
      playUiBeep(880);
      st.uiSfxOn = prev;
    });

    container.querySelector('#synth-vol')?.addEventListener('input', (ev) => {
      const v = Number.parseInt(ev.target.value, 10) || 0;
      st.volume = v / 100;
      container.querySelector('#synth-vol-val').textContent = `${v}%`;
      if (st.masterGain) st.masterGain.gain.value = st.volume;
    });

    container.querySelector('#synth-bpm')?.addEventListener('input', (ev) => {
      st.bpm = Number.parseInt(ev.target.value, 10) || 96;
      container.querySelector('#synth-bpm-val').textContent = String(st.bpm);
      if (st.beatOn) startSequencer();
    });

    syncButtons();
    if (!st.rafId) st.rafId = requestAnimationFrame(drawScope);
  }

  function openSynthApp() {
    OS.wm?.openCustomWindow({
      id: 'synth',
      title: 'Synth // Deck de Áudio Web Audio',
      shortTitle: 'Synth',
      icon: '∿',
      tag: 'WEB AUDIO',
      accent: '#05AFF2',
      width: 660,
      height: 520,
      persistent: true,
      mount: mountSynthWindow,
    });
  }

  function init() {
    OS.registerNativeApp?.('synth', openSynthApp);
    OS.bus?.on('wm:changed', () => playUiBeep(720));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
