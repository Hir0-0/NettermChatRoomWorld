/**
 * Cyberdeck OS Native App: Hub de Terrários & Autômatos (EcoSim)
 * 3 selectable real-time simulations:
 *  1) Terrário Vivo:
 *     - Full food chain: Nutrient Soil -> Flora -> Herbivores -> Predators -> Decomposition -> Nutrient Soil
 *     - Day/Night Cycle affecting photosynthesis & diurnal/nocturnal creature activity
 *     - "Modo Deus" brushes: Plantar, Água, Herbívoro, Predador, Seca/Calor, Chuva Localizada
 *     - Real-time population mini-chart in the footer
 *     - Save / Load snapshots in localStorage
 *  2) Conway's Game of Life (B3/S23 with neon decay trails & glider/pulsar stamps)
 *  3) Falling Sand / Partículas (sand, water, fire, plant, stone, steam)
 *
 * Interactive mouse/touch drawing, pause/step/speed controls, and non-blocking
 * "Fixar como Papel de Parede Ativo" desktop wallpaper pinning!
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});
  const SNAPSHOT_STORAGE_KEY = 'cyberdeck_ecosim_snapshot_v1';

  const W = 104;
  const H = 64;
  const DAY_CYCLE_TICKS = 360;
  const POP_HISTORY_LEN = 80;

  const C = {
    EMPTY: 0,
    SOIL: 1,
    WET_SOIL: 2,
    STONE: 3,
    WATER: 4,
    PLANT: 5,
    FLOWER: 6,
    HERBIVORE: 7,
    SAND: 8,
    FIRE: 9,
    STEAM: 10,
    LIFE_ALIVE: 11,
    NUTRIENT_SOIL: 12,
    PREDATOR: 13,
    DECOMPOSER: 14,
  };

  const PALETTES = {
    terrarium: [
      { id: 'tool:plant', name: 'Plantar', color: '#54D930' },
      { id: 'tool:water', name: 'Água', color: '#05AFF2' },
      { id: 'tool:herbivore', name: 'Herbívoro', color: '#F2E8D5' },
      { id: 'tool:predator', name: 'Predador', color: '#F25430' },
      { id: 'tool:drought', name: 'Seca/Calor', color: '#F2A03D' },
      { id: 'tool:rain', name: 'Chuva Local', color: '#38bdf8' },
      { id: 'tool:nutrient', name: 'Nutrientes', color: '#10b981' },
      { id: 'tool:soil', name: 'Solo', color: '#8c6239' },
      { id: 'tool:stone', name: 'Pedra', color: '#5b665c' },
      { id: 'tool:erase', name: 'Apagar', color: '#11150f' },
    ],
    life: [
      { id: C.LIFE_ALIVE, name: 'Célula Viva', color: '#54D930' },
      { id: C.EMPTY, name: 'Apagar', color: '#11150f' },
    ],
    sand: [
      { id: C.SAND, name: 'Areia', color: '#F2A03D' },
      { id: C.WATER, name: 'Água', color: '#05AFF2' },
      { id: C.FIRE, name: 'Fogo', color: '#F25430' },
      { id: C.PLANT, name: 'Planta', color: '#54D930' },
      { id: C.STONE, name: 'Pedra', color: '#5b665c' },
      { id: C.EMPTY, name: 'Apagar', color: '#11150f' },
    ],
  };

  // Simulation runtime state (persists even when window is minimized/pinned as wallpaper)
  const sim = {
    mode: 'terrarium',
    grid: new Uint8Array(W * H),
    energy: new Uint8Array(W * H),
    lifeTrail: new Uint8Array(W * H),
    tick: 0,
    dayPhase: 0.22, // 0..0.56 day, 0.56..1 night
    dayMode: 'auto', // 'auto' | 'day' | 'night'
    running: true,
    speed: 1,
    brushMat: 'tool:plant',
    brushRadius: 2,
    pinnedWallpaper: false,
    popHistory: [], // [{ flora, herb, pred, nut }]
    climate: {
      temperatureC: 23,
      isRaining: false,
      precipitationMm: 0,
      isDay: true,
      label: 'Ameno',
      city: 'Local',
    },
    windowCanvas: null,
    chartCanvas: null,
    wallpaperCanvas: null,
    rootEl: null,
    rafId: null,
    lastStepAt: 0,
    windowOpen: false,
  };

  function showEcoToast(msg, isError) {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const div = document.createElement('div');
    div.className = `toast${isError ? ' toast--error' : ''}`;
    div.textContent = msg;
    stack.appendChild(div);
    setTimeout(() => div.remove(), 3000);
  }

  function idx(x, y) {
    return y * W + x;
  }

  function inBounds(x, y) {
    return x >= 0 && x < W && y >= 0 && y < H;
  }

  function getCell(x, y) {
    return inBounds(x, y) ? sim.grid[idx(x, y)] : C.STONE;
  }

  function setCell(x, y, val, initialEnergy) {
    if (!inBounds(x, y)) return;
    const i = idx(x, y);
    sim.grid[i] = val;
    if (typeof initialEnergy === 'number') {
      sim.energy[i] = Math.max(0, Math.min(255, Math.floor(initialEnergy)));
    } else if (val === C.HERBIVORE) {
      sim.energy[i] = 115;
    } else if (val === C.PREDATOR) {
      sim.energy[i] = 140;
    } else if (val === C.DECOMPOSER) {
      sim.energy[i] = 32;
    } else if (val === C.NUTRIENT_SOIL) {
      sim.energy[i] = 100;
    } else {
      sim.energy[i] = 0;
    }
  }

  function isDaytime() {
    if (sim.dayMode === 'day') return true;
    if (sim.dayMode === 'night') return false;
    return sim.dayPhase < 0.56;
  }

  function applyBrush(cx, cy, mat, radius) {
    const r = Math.max(0, Math.min(6, radius));
    const isGodTool = typeof mat === 'string' && mat.startsWith('tool:');

    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!inBounds(x, y)) continue;

        if (!isGodTool) {
          setCell(x, y, mat);
          if (sim.mode === 'life' && mat === C.LIFE_ALIVE) {
            sim.lifeTrail[idx(x, y)] = 255;
          }
          continue;
        }

        const cur = getCell(x, y);
        switch (mat) {
          case 'tool:plant':
            if (cur === C.EMPTY || cur === C.WATER) {
              setCell(x, y, C.PLANT);
            } else if (cur === C.SOIL || cur === C.WET_SOIL) {
              setCell(x, y, C.NUTRIENT_SOIL, 120);
            }
            break;
          case 'tool:water':
            if (cur === C.EMPTY || cur === C.FIRE) setCell(x, y, C.WATER);
            else if (cur === C.SOIL) setCell(x, y, C.WET_SOIL);
            break;
          case 'tool:herbivore':
            if (cur === C.EMPTY && (r === 0 || Math.random() < 0.4)) {
              setCell(x, y, C.HERBIVORE, 125);
            }
            break;
          case 'tool:predator':
            if (cur === C.EMPTY && (r === 0 || Math.random() < 0.28)) {
              setCell(x, y, C.PREDATOR, 150);
            }
            break;
          case 'tool:drought':
            if (cur === C.WATER) {
              setCell(x, y, C.EMPTY);
            } else if (cur === C.WET_SOIL || cur === C.NUTRIENT_SOIL) {
              setCell(x, y, C.SOIL);
            } else if (cur === C.PLANT || cur === C.FLOWER) {
              setCell(x, y, Math.random() < 0.35 ? C.DECOMPOSER : C.EMPTY, 22);
            }
            break;
          case 'tool:rain':
            if (cur === C.EMPTY && Math.random() < 0.55) {
              setCell(x, y, C.WATER);
            } else if (cur === C.SOIL) {
              setCell(x, y, C.WET_SOIL);
            }
            break;
          case 'tool:nutrient':
            if (cur === C.SOIL || cur === C.WET_SOIL || cur === C.EMPTY) {
              setCell(x, y, C.NUTRIENT_SOIL, 125);
            }
            break;
          case 'tool:soil':
            setCell(x, y, C.SOIL);
            break;
          case 'tool:stone':
            setCell(x, y, C.STONE);
            break;
          case 'tool:erase':
            setCell(x, y, C.EMPTY);
            break;
        }
      }
    }
  }

  function seedScene(mode) {
    sim.grid.fill(C.EMPTY);
    sim.energy.fill(0);
    sim.lifeTrail.fill(0);
    sim.tick = 0;
    sim.dayPhase = 0.22;
    sim.popHistory = [];

    if (mode === 'terrarium') {
      const groundBase = Math.floor(H * 0.72);
      for (let x = 0; x < W; x++) {
        const wave = Math.round(Math.sin(x * 0.12) * 3 + Math.cos(x * 0.05) * 2);
        const topY = Math.min(H - 5, Math.max(8, groundBase + wave));
        for (let y = topY; y < H; y++) {
          if (y > H - 4) setCell(x, y, C.STONE);
          else if (y === topY && x % 3 === 0) setCell(x, y, C.NUTRIENT_SOIL, 110);
          else setCell(x, y, C.SOIL);
        }
        if (wave >= 2) {
          setCell(x, topY - 1, C.WATER);
          setCell(x, topY - 2, C.WATER);
          setCell(x, topY, C.WET_SOIL);
        } else if (x % 4 === 0) {
          setCell(x, topY - 1, C.PLANT);
          setCell(x, topY - 2, C.PLANT);
          setCell(x, topY, C.NUTRIENT_SOIL, 115);
        }
      }
      // Initial herbivores
      for (let i = 0; i < 10; i++) {
        setCell(Math.floor(((i + 1) * W) / 11), Math.max(6, groundBase - 7 - (i % 3) * 2), C.HERBIVORE, 125);
      }
      // Initial predators
      for (let i = 0; i < 3; i++) {
        setCell(Math.floor(((i + 1) * W) / 4), Math.max(6, groundBase - 14), C.PREDATOR, 145);
      }
    } else if (mode === 'life') {
      stampGlider(14, 12);
      stampGlider(28, 22);
      for (let y = 8; y < H - 8; y++) {
        for (let x = Math.floor(W * 0.42); x < W - 8; x++) {
          if (Math.random() < 0.24) {
            setCell(x, y, C.LIFE_ALIVE);
            sim.lifeTrail[idx(x, y)] = 255;
          }
        }
      }
    } else {
      const floorY = Math.floor(H * 0.84);
      for (let x = 8; x < W - 8; x++) setCell(x, floorY, C.STONE);
      for (let y = floorY - 12; y < floorY; y++) {
        setCell(Math.floor(W * 0.36), y, C.STONE);
        setCell(Math.floor(W * 0.66), y, C.STONE);
      }
      for (let x = Math.floor(W * 0.42); x < Math.floor(W * 0.62); x += 3) {
        setCell(x, floorY - 1, C.PLANT);
        setCell(x, floorY - 2, C.PLANT);
        setCell(x, floorY - 3, C.PLANT);
      }
      applyBrush(Math.floor(W * 0.2), Math.floor(H * 0.32), C.SAND, 6);
      applyBrush(Math.floor(W * 0.5), Math.floor(H * 0.28), C.WATER, 5);
    }

    samplePopulation();
  }

  function stampGlider(gx, gy) {
    const pts = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]];
    for (const [dx, dy] of pts) {
      setCell(gx + dx, gy + dy, C.LIFE_ALIVE);
      if (inBounds(gx + dx, gy + dy)) sim.lifeTrail[idx(gx + dx, gy + dy)] = 255;
    }
  }

  function stampPulsar(cx, cy) {
    const offsets = [
      [2, 1], [3, 1], [4, 1],
      [1, 2], [1, 3], [1, 4],
      [6, 2], [6, 3], [6, 4],
      [2, 6], [3, 6], [4, 6],
    ];
    for (const [ox, oy] of offsets) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          setCell(cx + ox * sx, cy + oy * sy, C.LIFE_ALIVE);
        }
      }
    }
  }

  // ================= POPULATION METRICS & SNAPSHOTS =================
  function computePopulation() {
    let flora = 0;
    let herb = 0;
    let pred = 0;
    let nut = 0;
    let decomp = 0;
    let alive = 0;
    for (let i = 0; i < sim.grid.length; i++) {
      const c = sim.grid[i];
      if (c === C.PLANT || c === C.FLOWER) flora++;
      else if (c === C.HERBIVORE) herb++;
      else if (c === C.PREDATOR) pred++;
      else if (c === C.NUTRIENT_SOIL) nut++;
      else if (c === C.DECOMPOSER) decomp++;
      else if (c === C.LIFE_ALIVE) alive++;
    }
    return { flora, herb, pred, nut, decomp, alive };
  }

  function samplePopulation() {
    const counts = computePopulation();
    sim.popHistory.push(counts);
    if (sim.popHistory.length > POP_HISTORY_LEN) {
      sim.popHistory.shift();
    }
    return counts;
  }

  function uint8ToBase64(arr) {
    let binary = '';
    const chunk = 0x4000;
    for (let i = 0; i < arr.length; i += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(arr.subarray(i, i + chunk)));
    }
    return btoa(binary);
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function saveSnapshotToStorage() {
    try {
      const payload = {
        version: 1,
        savedAt: new Date().toISOString(),
        mode: sim.mode,
        width: W,
        height: H,
        tick: sim.tick,
        dayPhase: sim.dayPhase,
        dayMode: sim.dayMode,
        climate: sim.climate,
        gridB64: uint8ToBase64(sim.grid),
        energyB64: uint8ToBase64(sim.energy),
      };
      localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(payload));
      showEcoToast(`Snapshot do EcoSim salvo (Tick #${sim.tick}).`);
    } catch (err) {
      showEcoToast(`Erro ao salvar snapshot: ${err.message}`, true);
    }
  }

  function loadSnapshotFromStorage() {
    try {
      const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
      if (!raw) {
        showEcoToast('Nenhum snapshot salvo encontrado no navegador.', true);
        return;
      }
      const snap = JSON.parse(raw);
      if (!snap || snap.width !== W || snap.height !== H || !snap.gridB64) {
        showEcoToast('Snapshot incompatível ou corrompido.', true);
        return;
      }
      const g = base64ToUint8(snap.gridB64);
      const e = snap.energyB64 ? base64ToUint8(snap.energyB64) : new Uint8Array(W * H);
      if (g.length !== sim.grid.length) {
        showEcoToast('Tamanho de grade do snapshot inválido.', true);
        return;
      }
      sim.mode = snap.mode || 'terrarium';
      sim.tick = Number(snap.tick) || 0;
      sim.dayPhase = typeof snap.dayPhase === 'number' ? snap.dayPhase : 0.22;
      sim.dayMode = snap.dayMode || 'auto';
      if (snap.climate) sim.climate = { ...sim.climate, ...snap.climate };
      sim.grid.set(g);
      sim.energy.set(e);
      sim.popHistory = [];
      samplePopulation();

      if (sim.rootEl) {
        sim.rootEl.querySelectorAll('[data-eco-mode]').forEach((t) => {
          t.classList.toggle('is-active', t.dataset.ecoMode === sim.mode);
        });
        const daySel = sim.rootEl.querySelector('#eco-day-mode');
        if (daySel) daySel.value = sim.dayMode;
        renderPaletteButtons();
      }
      renderFrame();
      showEcoToast(`Snapshot carregado (Tick #${sim.tick}).`);
    } catch (err) {
      showEcoToast(`Falha ao carregar snapshot: ${err.message}`, true);
    }
  }

  // ================= SIMULATION STEPS =================
  function stepSim() {
    sim.tick += 1;
    if (sim.mode === 'terrarium' && sim.dayMode === 'auto') {
      sim.dayPhase = (sim.dayPhase + 1 / DAY_CYCLE_TICKS) % 1;
    }
    if (sim.mode === 'life') stepLife();
    else if (sim.mode === 'sand') stepSand();
    else stepTerrarium();

    if (sim.tick % 4 === 0) {
      samplePopulation();
    }
  }

  function stepLife() {
    const next = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = (x + dx + W) % W;
            const ny = (y + dy + H) % H;
            if (sim.grid[idx(nx, ny)] === C.LIFE_ALIVE) n += 1;
          }
        }
        const i = idx(x, y);
        const alive = sim.grid[i] === C.LIFE_ALIVE;
        if ((alive && (n === 2 || n === 3)) || (!alive && n === 3)) {
          next[i] = C.LIFE_ALIVE;
          sim.lifeTrail[i] = 255;
        } else if (sim.lifeTrail[i] > 0) {
          sim.lifeTrail[i] = Math.max(0, sim.lifeTrail[i] - 26);
        }
      }
    }
    sim.grid = next;
  }

  function moveOrganism(fromX, fromY, toX, toY, updated) {
    const fi = idx(fromX, fromY);
    const ti = idx(toX, toY);
    sim.grid[ti] = sim.grid[fi];
    sim.energy[ti] = sim.energy[fi];
    sim.grid[fi] = C.EMPTY;
    sim.energy[fi] = 0;
    updated[ti] = 1;
  }

  function stepTerrarium() {
    const { isRaining, precipitationMm, temperatureC } = sim.climate;
    const dayNow = isDaytime();
    const updated = new Uint8Array(W * H);

    // Raindrops from Weather Monitor
    if (isRaining || precipitationMm > 0.1) {
      const drops = Math.max(1, Math.min(9, Math.ceil((precipitationMm || 2) * 0.85)));
      for (let k = 0; k < drops; k++) {
        const rx = Math.floor(Math.random() * W);
        if (getCell(rx, 0) === C.EMPTY) setCell(rx, 0, C.WATER);
      }
    }

    const sunlight = dayNow ? 1.0 : 0.18;
    const baseEvap = temperatureC > 30 ? 0.032 : temperatureC > 25 ? 0.007 : 0.0015;
    const evapRate = baseEvap * (dayNow ? 1.0 : 0.35);
    const baseGrowth =
      temperatureC < 8 ? 0.004 : temperatureC > 35 ? 0.006 : isRaining ? 0.068 : 0.028;
    const growthBoost = baseGrowth * sunlight;

    for (let y = H - 1; y >= 0; y--) {
      const ltr = (sim.tick + y) % 2 === 0;
      for (let sx = 0; sx < W; sx++) {
        const x = ltr ? sx : W - 1 - sx;
        const i = idx(x, y);
        if (updated[i]) continue;
        const cell = sim.grid[i];

        if (cell === C.WATER) {
          if (Math.random() < evapRate && y < H - 3) {
            sim.grid[i] = C.EMPTY;
            continue;
          }
          if (y + 1 < H) {
            const below = getCell(x, y + 1);
            if (below === C.EMPTY) {
              sim.grid[idx(x, y + 1)] = C.WATER;
              sim.grid[i] = C.EMPTY;
              updated[idx(x, y + 1)] = 1;
              continue;
            }
            if (below === C.SOIL) {
              sim.grid[idx(x, y + 1)] = C.WET_SOIL;
              if (Math.random() < 0.35) sim.grid[i] = C.EMPTY;
              continue;
            }
            if (below === C.NUTRIENT_SOIL) {
              sim.energy[idx(x, y + 1)] = Math.min(200, (sim.energy[idx(x, y + 1)] || 60) + 12);
              if (Math.random() < 0.45) sim.grid[i] = C.EMPTY;
              continue;
            }
          }
          const dir = Math.random() < 0.5 ? -1 : 1;
          for (const d of [dir, -dir]) {
            if (inBounds(x + d, y) && getCell(x + d, y) === C.EMPTY) {
              sim.grid[idx(x + d, y)] = C.WATER;
              sim.grid[i] = C.EMPTY;
              updated[idx(x + d, y)] = 1;
              break;
            }
          }
        } else if (cell === C.WET_SOIL) {
          const dx = Math.random() < 0.5 ? -1 : 1;
          if (inBounds(x + dx, y) && getCell(x + dx, y) === C.SOIL && Math.random() < 0.08) {
            sim.grid[idx(x + dx, y)] = C.WET_SOIL;
          }
          if (y > 0 && getCell(x, y - 1) === C.EMPTY && Math.random() < growthBoost * 0.2) {
            sim.grid[idx(x, y - 1)] = C.PLANT;
            updated[idx(x, y - 1)] = 1;
          }
          if (!isRaining && temperatureC > 29 && dayNow && Math.random() < 0.012) {
            sim.grid[i] = C.SOIL;
          }
        } else if (cell === C.NUTRIENT_SOIL) {
          const nut = sim.energy[i] || 60;
          if (y > 0 && getCell(x, y - 1) === C.EMPTY && Math.random() < growthBoost * 0.72) {
            sim.grid[idx(x, y - 1)] = C.PLANT;
            updated[idx(x, y - 1)] = 1;
            const rem = Math.max(0, nut - 18);
            sim.energy[i] = rem;
            if (rem <= 8) sim.grid[i] = C.WET_SOIL;
          }
          const dx = Math.random() < 0.5 ? -1 : 1;
          if (nut > 50 && inBounds(x + dx, y) && getCell(x + dx, y) === C.WET_SOIL && Math.random() < 0.025) {
            setCell(x + dx, y, C.NUTRIENT_SOIL, 55);
          }
        } else if (cell === C.PLANT) {
          const below = y + 1 < H ? getCell(x, y + 1) : C.STONE;
          const fertile = below === C.NUTRIENT_SOIL ? 1.85 : 1.0;
          if (y > 4 && getCell(x, y - 1) === C.EMPTY && Math.random() < growthBoost * fertile) {
            const stem =
              (getCell(x, y + 1) === C.PLANT ? 1 : 0) +
              (getCell(x, y + 2) === C.PLANT ? 1 : 0) +
              (getCell(x, y + 3) === C.PLANT ? 1 : 0);
            if (stem < 3) {
              sim.grid[idx(x, y - 1)] = C.PLANT;
              updated[idx(x, y - 1)] = 1;
            } else if (dayNow && temperatureC >= 12 && temperatureC <= 32 && Math.random() < 0.4) {
              sim.grid[idx(x, y - 1)] = C.FLOWER;
              updated[idx(x, y - 1)] = 1;
            }
          }
        } else if (cell === C.DECOMPOSER) {
          const timer = (sim.energy[i] || 22) - 1;
          sim.energy[i] = Math.max(0, timer);
          if (y + 1 < H) {
            const below = getCell(x, y + 1);
            if (below === C.EMPTY || below === C.WATER) {
              sim.grid[idx(x, y + 1)] = C.DECOMPOSER;
              sim.energy[idx(x, y + 1)] = sim.energy[i];
              sim.grid[i] = below === C.WATER ? C.WATER : C.EMPTY;
              sim.energy[i] = 0;
              updated[idx(x, y + 1)] = 1;
              continue;
            }
            if (timer <= 0) {
              if (below === C.SOIL || below === C.WET_SOIL || below === C.NUTRIENT_SOIL) {
                setCell(x, y + 1, C.NUTRIENT_SOIL, 130);
                for (const dx of [-1, 1]) {
                  if (inBounds(x + dx, y + 1)) {
                    const nb = getCell(x + dx, y + 1);
                    if (nb === C.SOIL || nb === C.WET_SOIL) setCell(x + dx, y + 1, C.NUTRIENT_SOIL, 95);
                  }
                }
              }
              sim.grid[i] = C.EMPTY;
              sim.energy[i] = 0;
            }
          } else if (timer <= 0) {
            sim.grid[i] = C.NUTRIENT_SOIL;
            sim.energy[i] = 100;
          }
        } else if (cell === C.HERBIVORE) {
          const e = (sim.energy[i] || 80) - (dayNow ? 1 : 0.45);
          if (e <= 0) {
            setCell(x, y, C.DECOMPOSER, 24);
            updated[i] = 1;
            continue;
          }
          sim.energy[i] = Math.min(250, Math.round(e));
          const activeChance = temperatureC < 8 ? 0.22 : dayNow ? 0.82 : 0.36;
          if (Math.random() > activeChance) continue;

          let ate = false;
          for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, 1]]) {
            const nx = x + dx;
            const ny = y + dy;
            if (!inBounds(nx, ny)) continue;
            const target = getCell(nx, ny);
            if (target === C.PLANT || target === C.FLOWER) {
              sim.energy[i] = Math.min(240, sim.energy[i] + (target === C.FLOWER ? 55 : 36));
              sim.grid[idx(nx, ny)] = C.EMPTY;
              moveOrganism(x, y, nx, ny, updated);
              if (sim.energy[idx(nx, ny)] > 170) {
                sim.energy[idx(nx, ny)] = 95;
                setCell(x, y, C.HERBIVORE, 90);
                updated[i] = 1;
              }
              ate = true;
              break;
            }
          }
          if (ate) continue;

          const dx = Math.floor(Math.random() * 3) - 1;
          const dy = Math.random() < 0.45 ? 1 : Math.floor(Math.random() * 3) - 1;
          const nx = x + dx;
          const ny = y + dy;
          if (inBounds(nx, ny) && getCell(nx, ny) === C.EMPTY) {
            moveOrganism(x, y, nx, ny, updated);
          }
        } else if (cell === C.PREDATOR) {
          const e = (sim.energy[i] || 100) - (dayNow ? 0.7 : 1.1);
          if (e <= 0) {
            setCell(x, y, C.DECOMPOSER, 30);
            updated[i] = 1;
            continue;
          }
          sim.energy[i] = Math.min(250, Math.round(e));
          const huntChance = temperatureC < 6 ? 0.3 : dayNow ? 0.58 : 0.92;
          if (Math.random() > huntChance) continue;

          let hunted = false;
          for (let dy = -1; dy <= 1 && !hunted; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              const ny = y + dy;
              if (inBounds(nx, ny) && getCell(nx, ny) === C.HERBIVORE) {
                sim.energy[i] = Math.min(245, sim.energy[i] + 85);
                sim.grid[idx(nx, ny)] = C.EMPTY;
                sim.energy[idx(nx, ny)] = 0;
                moveOrganism(x, y, nx, ny, updated);
                if (sim.energy[idx(nx, ny)] > 195) {
                  sim.energy[idx(nx, ny)] = 110;
                  setCell(x, y, C.PREDATOR, 105);
                  updated[i] = 1;
                }
                hunted = true;
                break;
              }
            }
          }
          if (hunted) continue;

          let stepDx = Math.floor(Math.random() * 3) - 1;
          let stepDy = Math.floor(Math.random() * 3) - 1;
          let bestDist = 99;
          for (let sy = -5; sy <= 5; sy++) {
            for (let sx = -5; sx <= 5; sx++) {
              const tx = x + sx;
              const ty = y + sy;
              if (inBounds(tx, ty) && getCell(tx, ty) === C.HERBIVORE) {
                const d = Math.abs(sx) + Math.abs(sy);
                if (d < bestDist) {
                  bestDist = d;
                  stepDx = Math.sign(sx);
                  stepDy = Math.sign(sy);
                }
              }
            }
          }
          const nx = x + stepDx;
          const ny = y + stepDy;
          if (inBounds(nx, ny) && getCell(nx, ny) === C.EMPTY) {
            moveOrganism(x, y, nx, ny, updated);
          }
        }
      }
    }
  }

  function stepSand() {
    const updated = new Uint8Array(W * H);

    for (let y = H - 1; y >= 0; y--) {
      const ltr = (sim.tick + y) % 2 === 0;
      for (let sx = 0; sx < W; sx++) {
        const x = ltr ? sx : W - 1 - sx;
        const i = idx(x, y);
        if (updated[i]) continue;
        const cell = sim.grid[i];

        if (cell === C.SAND) {
          if (y + 1 < H) {
            const below = getCell(x, y + 1);
            if (below === C.EMPTY || below === C.WATER) {
              sim.grid[idx(x, y + 1)] = C.SAND;
              sim.grid[i] = below;
              updated[idx(x, y + 1)] = 1;
              continue;
            }
            const dir = Math.random() < 0.5 ? -1 : 1;
            for (const d of [dir, -dir]) {
              if (inBounds(x + d, y + 1)) {
                const diag = getCell(x + d, y + 1);
                if (diag === C.EMPTY || diag === C.WATER) {
                  sim.grid[idx(x + d, y + 1)] = C.SAND;
                  sim.grid[i] = diag;
                  updated[idx(x + d, y + 1)] = 1;
                  break;
                }
              }
            }
          }
        } else if (cell === C.WATER) {
          let hitFire = false;
          for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
            if (inBounds(x + dx, y + dy) && getCell(x + dx, y + dy) === C.FIRE) {
              sim.grid[idx(x + dx, y + dy)] = C.STEAM;
              sim.grid[i] = C.STEAM;
              updated[idx(x + dx, y + dy)] = 1;
              updated[i] = 1;
              hitFire = true;
              break;
            }
          }
          if (hitFire) continue;
          if (y + 1 < H && getCell(x, y + 1) === C.EMPTY) {
            sim.grid[idx(x, y + 1)] = C.WATER;
            sim.grid[i] = C.EMPTY;
            updated[idx(x, y + 1)] = 1;
            continue;
          }
          const dir = Math.random() < 0.5 ? -1 : 1;
          for (const d of [dir, -dir]) {
            if (inBounds(x + d, y) && getCell(x + d, y) === C.EMPTY) {
              sim.grid[idx(x + d, y)] = C.WATER;
              sim.grid[i] = C.EMPTY;
              updated[idx(x + d, y)] = 1;
              break;
            }
          }
        } else if (cell === C.FIRE) {
          let hitWater = false;
          for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            if (inBounds(x + dx, y + dy) && getCell(x + dx, y + dy) === C.WATER) {
              sim.grid[idx(x + dx, y + dy)] = C.STEAM;
              sim.grid[i] = C.STEAM;
              updated[idx(x + dx, y + dy)] = 1;
              updated[i] = 1;
              hitWater = true;
              break;
            }
          }
          if (hitWater) continue;
          for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
            if (inBounds(x + dx, y + dy) && getCell(x + dx, y + dy) === C.PLANT && Math.random() < 0.32) {
              sim.grid[idx(x + dx, y + dy)] = C.FIRE;
              updated[idx(x + dx, y + dy)] = 1;
            }
          }
          if (Math.random() < 0.14) {
            sim.grid[i] = Math.random() < 0.45 ? C.STEAM : C.EMPTY;
            continue;
          }
          if (y > 0) {
            const dx = Math.floor(Math.random() * 3) - 1;
            const nx = inBounds(x + dx, y - 1) ? x + dx : x;
            if (getCell(nx, y - 1) === C.EMPTY) {
              sim.grid[idx(nx, y - 1)] = C.FIRE;
              sim.grid[i] = C.EMPTY;
              updated[idx(nx, y - 1)] = 1;
            }
          }
        } else if (cell === C.STEAM) {
          if (Math.random() < 0.08 || y === 0) {
            sim.grid[i] = C.EMPTY;
            continue;
          }
          const dx = Math.floor(Math.random() * 3) - 1;
          const nx = inBounds(x + dx, y - 1) ? x + dx : x;
          if (getCell(nx, y - 1) === C.EMPTY) {
            sim.grid[idx(nx, y - 1)] = C.STEAM;
            sim.grid[i] = C.EMPTY;
            updated[idx(nx, y - 1)] = 1;
          }
        } else if (cell === C.PLANT) {
          for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
            if (inBounds(x + dx, y + dy) && getCell(x + dx, y + dy) === C.WATER && Math.random() < 0.08) {
              sim.grid[idx(x + dx, y + dy)] = C.PLANT;
              updated[idx(x + dx, y + dy)] = 1;
              break;
            }
          }
        }
      }
    }
  }

  // ================= CANVAS RENDERER & POPULATION MINI-CHART =================
  const offscreen = document.createElement('canvas');
  offscreen.width = W;
  offscreen.height = H;
  const offCtx = offscreen.getContext('2d');
  const imgData = offCtx.createImageData(W, H);

  function renderPopulationChart() {
    if (!sim.chartCanvas || !sim.windowOpen) return;
    const ctx = sim.chartCanvas.getContext('2d');
    const cw = sim.chartCanvas.width;
    const ch = sim.chartCanvas.height;
    ctx.fillStyle = '#070a07';
    ctx.fillRect(0, 0, cw, ch);

    // Grid guide line
    ctx.strokeStyle = 'rgba(84, 217, 48, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, ch / 2);
    ctx.lineTo(cw, ch / 2);
    ctx.stroke();

    const hist = sim.popHistory;
    if (hist.length < 2) return;

    const series =
      sim.mode === 'terrarium'
        ? [
            { key: 'nut', color: '#10b981', scale: 1 },
            { key: 'flora', color: '#54D930', scale: 1 },
            { key: 'herb', color: '#F2E8D5', scale: 4 },
            { key: 'pred', color: '#F25430', scale: 8 },
          ]
        : [{ key: 'alive', color: '#54D930', scale: 1 }];

    let maxVal = 12;
    for (const pt of hist) {
      for (const s of series) {
        const v = (pt[s.key] || 0) * s.scale;
        if (v > maxVal) maxVal = v;
      }
    }

    for (const s of series) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < hist.length; i++) {
        const x = (i / (POP_HISTORY_LEN - 1)) * cw;
        const val = (hist[i][s.key] || 0) * s.scale;
        const y = ch - 2 - (val / maxVal) * (ch - 5);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const last = hist[hist.length - 1];
    const statsEl = sim.rootEl?.querySelector('#eco-pop-legend');
    if (statsEl && last) {
      if (sim.mode === 'terrarium') {
        statsEl.innerHTML =
          `<span style="color:#10b981">NUT:${last.nut}</span> ` +
          `<span style="color:#54D930">FLORA:${last.flora}</span> ` +
          `<span style="color:#F2E8D5">HERB:${last.herb}</span> ` +
          `<span style="color:#F25430">PRED:${last.pred}</span>`;
      } else {
        statsEl.innerHTML = `<span style="color:#54D930">CÉLULAS:${last.alive}</span>`;
      }
    }
  }

  function renderFrame() {
    const buf = imgData.data;
    const dayNow = isDaytime();
    const isNightTerrarium = sim.mode === 'terrarium' && !dayNow;
    const isDusk = sim.mode === 'terrarium' && sim.dayMode === 'auto' && sim.dayPhase >= 0.48 && sim.dayPhase < 0.62;
    const isCold = sim.mode === 'terrarium' && sim.climate.temperatureC < 8;

    for (let i = 0; i < W * H; i++) {
      const c = sim.grid[i];
      const p = i * 4;
      let r = 10;
      let g = 16;
      let b = 12;

      if (c === C.EMPTY) {
        if (sim.mode === 'life') {
          const trail = sim.lifeTrail[i];
          if (trail > 0) {
            r = 5;
            g = Math.round((trail / 255) * 145);
            b = Math.round((trail / 255) * 210);
          } else {
            r = 8; g = 11; b = 9;
          }
        } else if (isDusk) {
          r = 26; g = 16; b = 22;
        } else if (isNightTerrarium) {
          r = 6; g = 9; b = 19;
          // Subtle twinkling stars in upper sky
          if (i < W * 22 && ((i * 2654435761) >>> 0) % 197 === 0) {
            r = 160; g = 190; b = 220;
          }
        } else if (isCold) {
          r = 13; g = 22; b = 28;
        } else if (sim.mode === 'terrarium') {
          r = 11; g = 20; b = 17;
        }
      } else if (c === C.SOIL) {
        r = 132; g = 92; b = 56;
      } else if (c === C.WET_SOIL) {
        r = 76; g = 52; b = 34;
      } else if (c === C.NUTRIENT_SOIL) {
        r = 34; g = 118; b = 84;
      } else if (c === C.STONE) {
        r = 88; g = 102; b = 90;
      } else if (c === C.WATER) {
        r = 5; g = 175; b = 242;
      } else if (c === C.PLANT) {
        r = dayNow ? 84 : 52; g = dayNow ? 217 : 158; b = 48;
      } else if (c === C.FLOWER) {
        r = 242; g = 160; b = 61;
      } else if (c === C.HERBIVORE) {
        if (isNightTerrarium) {
          r = 242; g = 232; b = 140;
        } else {
          r = 242; g = 232; b = 213;
        }
      } else if (c === C.PREDATOR) {
        r = 242; g = isNightTerrarium ? 105 : 84; b = 48;
      } else if (c === C.DECOMPOSER) {
        r = 156; g = 96; b = 180;
      } else if (c === C.SAND) {
        r = 242; g = 182; b = 78;
      } else if (c === C.FIRE) {
        r = 242; g = 84 + ((sim.tick + i) % 90); b = 40;
      } else if (c === C.STEAM) {
        r = 158; g = 188; b = 178;
      } else if (c === C.LIFE_ALIVE) {
        r = 84; g = 217; b = 48;
      }

      buf[p] = r;
      buf[p + 1] = g;
      buf[p + 2] = b;
      buf[p + 3] = 255;
    }

    offCtx.putImageData(imgData, 0, 0);

    if (sim.windowCanvas && sim.windowOpen) {
      const ctx = sim.windowCanvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(offscreen, 0, 0, sim.windowCanvas.width, sim.windowCanvas.height);
    }

    if (sim.pinnedWallpaper && sim.wallpaperCanvas) {
      const wCtx = sim.wallpaperCanvas.getContext('2d');
      wCtx.imageSmoothingEnabled = false;
      wCtx.drawImage(offscreen, 0, 0, sim.wallpaperCanvas.width, sim.wallpaperCanvas.height);
    }

    if (sim.rootEl && sim.tick % 4 === 0) {
      const tickEl = sim.rootEl.querySelector('#eco-tick');
      if (tickEl) {
        const phaseIcon = dayNow ? '☀ DIA' : '☾ NOITE';
        tickEl.textContent = sim.mode === 'terrarium' ? `TICK #${sim.tick} · ${phaseIcon}` : `TICK #${sim.tick}`;
      }
      renderPopulationChart();
    }
  }

  function loop(now) {
    if (document.visibilityState === 'visible' && (sim.windowOpen || sim.pinnedWallpaper)) {
      const baseMs = sim.mode === 'life' ? 110 : 54;
      const intervalMs = sim.windowOpen ? baseMs / sim.speed : Math.max(75, baseMs / Math.min(sim.speed, 1.5));
      if (sim.running && now - sim.lastStepAt >= intervalMs) {
        sim.lastStepAt = now;
        stepSim();
        renderFrame();
      }
    }
    sim.rafId = requestAnimationFrame(loop);
  }

  function ensureLoop() {
    if (!sim.rafId) {
      sim.rafId = requestAnimationFrame(loop);
    }
  }

  // ================= ACTIVE WALLPAPER PINNING =================
  function setWallpaperPinned(pinned) {
    sim.pinnedWallpaper = pinned;
    const wp = document.getElementById('os-wallpaper');
    if (pinned && wp) {
      if (!sim.wallpaperCanvas) {
        const c = document.createElement('canvas');
        c.className = 'os-wallpaper-canvas';
        c.width = W;
        c.height = H;
        wp.prepend(c);
        sim.wallpaperCanvas = c;
      }
      renderFrame();
      ensureLoop();
    } else if (!pinned && sim.wallpaperCanvas) {
      sim.wallpaperCanvas.remove();
      sim.wallpaperCanvas = null;
    }

    const pinBtn = sim.rootEl?.querySelector('#eco-btn-wallpaper');
    if (pinBtn) {
      pinBtn.textContent = pinned ? '× Desafixar Papel de Parede' : '▣ Papel de Parede';
      pinBtn.classList.toggle('btn--danger', pinned);
      pinBtn.classList.toggle('btn--pqc', !pinned);
    }

    syncTaskbarWallpaperPill();
  }

  function syncTaskbarWallpaperPill() {
    const existing = document.getElementById('tb-wallpaper-pill');
    if (!sim.pinnedWallpaper) {
      existing?.remove();
      return;
    }
    if (existing) return;
    const rightBar = document.querySelector('.os-taskbar__right');
    const first = rightBar?.firstChild;
    if (!rightBar) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'tb-wallpaper-pill';
    btn.className = 'tb-pill is-active tb-pill--hide-sm';
    btn.textContent = '❖ Wallpaper ×';
    btn.title = 'Desafixar papel de parede ativo do EcoSim';
    btn.addEventListener('click', () => setWallpaperPinned(false));
    rightBar.insertBefore(btn, first);
  }

  // ================= UI MOUNT =================
  function updateClimateBadge() {
    const el = sim.rootEl?.querySelector('#eco-climate-pill');
    if (!el) return;
    const c = sim.climate;
    const icon = c.isRaining ? '🌧' : isDaytime() ? '☀' : '☾';
    el.textContent = `CLIMA: ${icon} ${Math.round(c.temperatureC)}°C${c.isRaining ? ' · CHUVA' : ''}`;
  }

  // ================= REAL-TIME CROSS-DEVICE SYNC (PC <-> MOBILE SSE) =================
  const syncNet = {
    pendingPoints: [],
    flushTimer: null,
  };

  function getClientId() {
    if (OS.clientId) return OS.clientId;
    try {
      return sessionStorage.getItem('cyberdeck_wifi_client_id') || 'eco-local';
    } catch {
      return 'eco-local';
    }
  }

  function sendEcoSimAction(payload) {
    try {
      void fetch('/api/wifi/ecosim/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: getClientId(),
          ...payload,
        }),
      });
    } catch {}
  }

  function queueRemotePaint(cx, cy, mat, radius) {
    syncNet.pendingPoints.push({ cx, cy, mat, radius });
    if (syncNet.pendingPoints.length >= 16) {
      flushPendingPaints();
      return;
    }
    if (!syncNet.flushTimer) {
      syncNet.flushTimer = setTimeout(flushPendingPaints, 36);
    }
  }

  function flushPendingPaints() {
    if (syncNet.flushTimer) {
      clearTimeout(syncNet.flushTimer);
      syncNet.flushTimer = null;
    }
    if (syncNet.pendingPoints.length === 0) return;
    const batch = syncNet.pendingPoints.splice(0, syncNet.pendingPoints.length);
    sendEcoSimAction({
      kind: 'paint_batch',
      mode: sim.mode,
      points: batch,
    });
  }

  function broadcastFullSync() {
    sendEcoSimAction({
      kind: 'sync',
      mode: sim.mode,
      dayMode: sim.dayMode,
      dayPhase: sim.dayPhase,
      running: sim.running,
      tick: sim.tick,
      gridB64: uint8ToBase64(sim.grid),
      energyB64: uint8ToBase64(sim.energy),
    });
  }

  function applyRemoteEcoSimEvent(ev) {
    if (!ev || ev.clientId === getClientId()) return;

    if (ev.kind === 'paint' && typeof ev.cx === 'number' && typeof ev.cy === 'number') {
      if (ev.mode && ev.mode !== sim.mode) {
        sim.mode = ev.mode;
        syncModeTabsUi();
      }
      applyBrush(ev.cx, ev.cy, ev.mat ?? C.PLANT, ev.radius ?? 2);
      renderFrame();
      return;
    }

    if (ev.kind === 'paint_batch' && Array.isArray(ev.points)) {
      if (ev.mode && ev.mode !== sim.mode) {
        sim.mode = ev.mode;
        syncModeTabsUi();
      }
      for (const pt of ev.points) {
        if (typeof pt.cx === 'number' && typeof pt.cy === 'number') {
          applyBrush(pt.cx, pt.cy, pt.mat ?? C.PLANT, pt.radius ?? 2);
        }
      }
      renderFrame();
      return;
    }

    if (ev.kind === 'mode' && ev.mode) {
      sim.mode = ev.mode;
      seedScene(sim.mode);
      syncModeTabsUi();
      renderFrame();
      renderPopulationChart();
      return;
    }

    if (ev.kind === 'dayMode' && ev.dayMode) {
      sim.dayMode = ev.dayMode;
      const daySel = sim.rootEl?.querySelector('#eco-day-mode');
      if (daySel) daySel.value = sim.dayMode;
      updateClimateBadge();
      renderFrame();
      return;
    }

    if (ev.kind === 'stamp' && ev.stamp && typeof ev.x === 'number' && typeof ev.y === 'number') {
      if (ev.stamp === 'glider') stampGlider(ev.x, ev.y);
      else if (ev.stamp === 'pulsar') stampPulsar(ev.x, ev.y);
      renderFrame();
      return;
    }

    if (ev.kind === 'control' && ev.action) {
      const toggleBtn = sim.rootEl?.querySelector('#eco-btn-toggle');
      if (ev.action === 'toggle' && typeof ev.running === 'boolean') {
        sim.running = ev.running;
        if (toggleBtn) toggleBtn.textContent = sim.running ? '⏸ Pausar' : '▶ Rodar';
      } else if (ev.action === 'step') {
        sim.running = false;
        if (toggleBtn) toggleBtn.textContent = '▶ Rodar';
        stepSim();
        samplePopulation();
        renderFrame();
        renderPopulationChart();
      } else if (ev.action === 'seed') {
        seedScene(sim.mode);
        renderFrame();
        renderPopulationChart();
      } else if (ev.action === 'clear') {
        sim.grid.fill(C.EMPTY);
        sim.energy.fill(0);
        sim.lifeTrail.fill(0);
        sim.popHistory = [];
        samplePopulation();
        renderFrame();
        renderPopulationChart();
      }
      return;
    }

    if (ev.kind === 'sync' && ev.gridB64) {
      try {
        const g = base64ToUint8(ev.gridB64);
        if (g.length !== sim.grid.length) return;
        sim.grid.set(g);
        if (ev.energyB64) {
          const e = base64ToUint8(ev.energyB64);
          if (e.length === sim.energy.length) sim.energy.set(e);
        }
        if (ev.mode) sim.mode = ev.mode;
        if (ev.dayMode) sim.dayMode = ev.dayMode;
        if (typeof ev.dayPhase === 'number') sim.dayPhase = ev.dayPhase;
        if (typeof ev.running === 'boolean') sim.running = ev.running;
        if (typeof ev.tick === 'number') sim.tick = ev.tick;
        syncModeTabsUi();
        renderFrame();
        renderPopulationChart();
      } catch {}
    }
  }

  function syncModeTabsUi() {
    if (!sim.rootEl) return;
    sim.rootEl.querySelectorAll('[data-eco-mode]').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.ecoMode === sim.mode);
    });
    const daySel = sim.rootEl.querySelector('#eco-day-mode');
    if (daySel) daySel.value = sim.dayMode;
    renderPaletteButtons();
    updateClimateBadge();
  }

  function renderPaletteButtons() {
    const palEl = sim.rootEl?.querySelector('#eco-palette');
    if (!palEl) return;
    palEl.innerHTML = '';
    const mats = PALETTES[sim.mode] || PALETTES.terrarium;
    if (!mats.some((m) => m.id === sim.brushMat)) {
      sim.brushMat = mats[0].id;
    }

    for (const mat of mats) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `eco-mat-btn${sim.brushMat === mat.id ? ' is-active' : ''}`;
      btn.innerHTML = `<span class="eco-dot" style="background:${mat.color}"></span><span>${mat.name}</span>`;
      btn.addEventListener('click', () => {
        sim.brushMat = mat.id;
        palEl.querySelectorAll('.eco-mat-btn').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
      });
      palEl.appendChild(btn);
    }

    if (sim.mode === 'life') {
      const btnGlider = document.createElement('button');
      btnGlider.type = 'button';
      btnGlider.className = 'btn btn--sm';
      btnGlider.textContent = '+ Glider';
      btnGlider.addEventListener('click', () => {
        const gx = Math.floor(Math.random() * (W - 10)) + 4;
        const gy = Math.floor(Math.random() * (H - 10)) + 4;
        stampGlider(gx, gy);
        renderFrame();
        sendEcoSimAction({ kind: 'stamp', stamp: 'glider', x: gx, y: gy });
      });

      const btnPulsar = document.createElement('button');
      btnPulsar.type = 'button';
      btnPulsar.className = 'btn btn--sm';
      btnPulsar.textContent = '+ Pulsar';
      btnPulsar.addEventListener('click', () => {
        const px = Math.floor(W / 2);
        const py = Math.floor(H / 2);
        stampPulsar(px, py);
        renderFrame();
        sendEcoSimAction({ kind: 'stamp', stamp: 'pulsar', x: px, y: py });
      });

      palEl.append(btnGlider, btnPulsar);
    }
  }

  function mountEcoSimWindow(container) {
    container.innerHTML = `
      <div class="ecosim-app">
        <div class="ecosim-topbar">
          <div class="ecosim-modes">
            <button type="button" class="ecosim-tab is-active" data-eco-mode="terrarium">1. Terrário Vivo</button>
            <button type="button" class="ecosim-tab" data-eco-mode="life">2. Game of Life</button>
            <button type="button" class="ecosim-tab" data-eco-mode="sand">3. Falling Sand</button>
          </div>
          <div class="ecosim-topbar__right">
            <select id="eco-day-mode" class="os-mini-btn" title="Ciclo Dia/Noite do Terrário">
              <option value="auto" selected>☀/☾ Ciclo Auto</option>
              <option value="day">☀ Fixar Dia</option>
              <option value="night">☾ Fixar Noite</option>
            </select>
            <span class="ecosim-climate-pill" id="eco-climate-pill" title="Sincronizado com o Monitor Climático Open-Meteo">CLIMA: ☀ 23°C</span>
          </div>
        </div>

        <div class="ecosim-toolbar">
          <div class="ecosim-palette" id="eco-palette"></div>
          <div class="ecosim-controls">
            <select id="eco-brush-size" class="os-mini-btn" title="Tamanho do pincel (Modo Deus)">
              <option value="0">1x</option>
              <option value="1">2x</option>
              <option value="2" selected>3x</option>
              <option value="4">5x</option>
            </select>
            <select id="eco-speed" class="os-mini-btn" title="Velocidade dos ticks">
              <option value="0.5">0.5x</option>
              <option value="1" selected>1x</option>
              <option value="2">2x</option>
              <option value="4">4x</option>
            </select>
          </div>
        </div>

        <div class="ecosim-stage">
          <canvas class="ecosim-canvas" id="ecosim-canvas" width="${W * 4}" height="${H * 4}"></canvas>
        </div>

        <div class="ecosim-footer">
          <div class="ecosim-chart-block">
            <canvas class="ecosim-pop-chart" id="eco-pop-chart" width="168" height="34" title="Gráfico de população em tempo real"></canvas>
            <div class="ecosim-pop-meta mono">
              <span id="eco-tick">TICK #0 · ☀ DIA</span>
              <span id="eco-pop-legend">NUT:0 FLORA:0 HERB:0 PRED:0</span>
            </div>
          </div>
          <div class="ecosim-footer__actions">
            <button type="button" class="btn btn--sm btn--primary" id="eco-btn-toggle">⏸ Pausar</button>
            <button type="button" class="btn btn--sm" id="eco-btn-step" title="Avançar 1 tick">⏭</button>
            <button type="button" class="btn btn--sm" id="eco-btn-seed" title="Ressemear cena padrão">↻</button>
            <button type="button" class="btn btn--sm" id="eco-btn-clear" title="Limpar grade">⌫</button>
            <button type="button" class="btn btn--sm" id="eco-btn-save" title="Salvar snapshot no localStorage">💾 Salvar</button>
            <button type="button" class="btn btn--sm" id="eco-btn-load" title="Carregar último snapshot salvo">📂 Carregar</button>
            <button type="button" class="btn btn--sm btn--pqc" id="eco-btn-wallpaper">▣ Papel de Parede</button>
          </div>
        </div>
      </div>
    `;

    sim.rootEl = container;
    sim.windowCanvas = container.querySelector('#ecosim-canvas');
    sim.chartCanvas = container.querySelector('#eco-pop-chart');

    container.querySelectorAll('[data-eco-mode]').forEach((tab) => {
      tab.addEventListener('click', () => {
        sim.mode = tab.dataset.ecoMode;
        seedScene(sim.mode);
        syncModeTabsUi();
        renderFrame();
        renderPopulationChart();
        sendEcoSimAction({ kind: 'mode', mode: sim.mode });
      });
    });

    container.querySelector('#eco-day-mode')?.addEventListener('change', (ev) => {
      sim.dayMode = ev.target.value;
      updateClimateBadge();
      renderFrame();
      sendEcoSimAction({ kind: 'dayMode', dayMode: sim.dayMode });
    });
    container.querySelector('#eco-brush-size')?.addEventListener('change', (ev) => {
      sim.brushRadius = Number.parseInt(ev.target.value, 10) || 0;
    });
    container.querySelector('#eco-speed')?.addEventListener('change', (ev) => {
      sim.speed = Number.parseFloat(ev.target.value) || 1;
    });

    const toggleBtn = container.querySelector('#eco-btn-toggle');
    toggleBtn?.addEventListener('click', () => {
      sim.running = !sim.running;
      toggleBtn.textContent = sim.running ? '⏸ Pausar' : '▶ Rodar';
      sendEcoSimAction({ kind: 'control', action: 'toggle', running: sim.running });
    });
    container.querySelector('#eco-btn-step')?.addEventListener('click', () => {
      sim.running = false;
      if (toggleBtn) toggleBtn.textContent = '▶ Rodar';
      stepSim();
      samplePopulation();
      renderFrame();
      renderPopulationChart();
      sendEcoSimAction({ kind: 'control', action: 'step' });
    });
    container.querySelector('#eco-btn-seed')?.addEventListener('click', () => {
      seedScene(sim.mode);
      renderFrame();
      renderPopulationChart();
      sendEcoSimAction({ kind: 'control', action: 'seed' });
      broadcastFullSync();
    });
    container.querySelector('#eco-btn-clear')?.addEventListener('click', () => {
      sim.grid.fill(C.EMPTY);
      sim.energy.fill(0);
      sim.lifeTrail.fill(0);
      sim.popHistory = [];
      samplePopulation();
      renderFrame();
      renderPopulationChart();
      sendEcoSimAction({ kind: 'control', action: 'clear' });
    });
    container.querySelector('#eco-btn-save')?.addEventListener('click', saveSnapshotToStorage);
    container.querySelector('#eco-btn-load')?.addEventListener('click', () => {
      loadSnapshotFromStorage();
      broadcastFullSync();
    });
    container.querySelector('#eco-btn-wallpaper')?.addEventListener('click', () => {
      setWallpaperPinned(!sim.pinnedWallpaper);
    });

    // Precision PointerEvents for both Mouse & Mobile Touch (touch-action: none)
    let activePointerId = null;
    const paintAtPointer = (ev) => {
      const rect = sim.windowCanvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const gx = Math.max(0, Math.min(W - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * W)));
      const gy = Math.max(0, Math.min(H - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * H)));
      applyBrush(gx, gy, sim.brushMat, sim.brushRadius);
      queueRemotePaint(gx, gy, sim.brushMat, sim.brushRadius);
      renderFrame();
    };

    sim.windowCanvas.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      activePointerId = ev.pointerId;
      sim.windowCanvas.setPointerCapture?.(ev.pointerId);
      paintAtPointer(ev);
    });
    sim.windowCanvas.addEventListener('pointermove', (ev) => {
      if (activePointerId !== ev.pointerId) return;
      ev.preventDefault();
      paintAtPointer(ev);
    });
    const endPaint = (ev) => {
      if (activePointerId !== null && (ev.pointerId === undefined || activePointerId === ev.pointerId)) {
        activePointerId = null;
        flushPendingPaints();
      }
    };
    sim.windowCanvas.addEventListener('pointerup', endPaint);
    sim.windowCanvas.addEventListener('pointercancel', endPaint);
    window.addEventListener('pointerup', endPaint);

    renderPaletteButtons();
    updateClimateBadge();
    renderFrame();
    renderPopulationChart();
    ensureLoop();
  }

  function openEcoSimApp() {
    sim.windowOpen = true;
    OS.wm?.openCustomWindow({
      id: 'ecosim',
      title: 'EcoSim // Terrários & Autômatos',
      shortTitle: 'EcoSim',
      icon: '❖',
      tag: 'ECOSISTEMA',
      accent: '#54D930',
      width: 860,
      height: 610,
      persistent: true,
      mount: (bodyEl) => {
        if (!sim.rootEl) {
          seedScene(sim.mode);
          mountEcoSimWindow(bodyEl);
        }
      },
    });
    renderFrame();
    renderPopulationChart();
    ensureLoop();
  }

  function init() {
    OS.registerNativeApp?.('ecosim', openEcoSimApp);

    // Seed once at boot so background EcoSim stays ready to receive live remote paints even before window opens
    if (sim.tick === 0 && sim.popHistory.length === 0) {
      seedScene(sim.mode);
    }

    OS.bus?.on('ecosim:remote', applyRemoteEcoSimEvent);
    OS.bus?.on('ecosim:remote-sync', (syncEv) => {
      if (syncEv) applyRemoteEcoSimEvent(syncEv);
    });
    OS.bus?.on('wifi:peers', (peers) => {
      // When a second device joins and we are already running EcoSim on PC, share current state once
      if (Array.isArray(peers) && peers.length > 1 && sim.windowOpen && window.innerWidth >= 768) {
        broadcastFullSync();
      }
    });

    OS.bus?.on('weather:updated', (weather) => {
      if (!weather) return;
      sim.climate = {
        temperatureC: weather.temperatureC ?? 23,
        isRaining: Boolean(weather.isRaining),
        precipitationMm: weather.precipitationMm ?? 0,
        isDay: weather.isDay !== false,
        label: weather.label || '',
        city: weather.city || '',
      };
      updateClimateBadge();
    });

    OS.bus?.on('wm:changed', (list) => {
      const win = (list || []).find((w) => w.id === 'ecosim');
      sim.windowOpen = Boolean(win && !win.minimized);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
