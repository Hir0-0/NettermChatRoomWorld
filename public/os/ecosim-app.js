/**
 * Cyberdeck OS Native App: Hub de Terrários & Autômatos (EcoSim)
 * 3 selectable real-time simulations:
 *  1) Terrário Vivo (soil, wet soil, water, flora, flowers, creatures reacting live to `weather:updated`)
 *  2) Conway's Game of Life (B3/S23 with neon decay trails & glider/pulsar stamps)
 *  3) Falling Sand / Partículas (sand, water, fire, plant, stone, steam)
 *
 * Interactive mouse/touch drawing, pause/step/speed controls, and non-blocking
 * "Fixar como Papel de Parede Ativo" desktop wallpaper pinning!
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  const W = 104;
  const H = 64;

  const C = {
    EMPTY: 0,
    SOIL: 1,
    WET_SOIL: 2,
    STONE: 3,
    WATER: 4,
    PLANT: 5,
    FLOWER: 6,
    CREATURE: 7,
    SAND: 8,
    FIRE: 9,
    STEAM: 10,
    LIFE_ALIVE: 11,
  };

  const PALETTES = {
    terrarium: [
      { id: C.SOIL, name: 'Solo', color: '#8c6239' },
      { id: C.WATER, name: 'Água', color: '#05AFF2' },
      { id: C.PLANT, name: 'Flora', color: '#54D930' },
      { id: C.FLOWER, name: 'Flor', color: '#F2A03D' },
      { id: C.CREATURE, name: 'Criatura', color: '#F2E8D5' },
      { id: C.STONE, name: 'Pedra', color: '#5b665c' },
      { id: C.EMPTY, name: 'Apagar', color: '#11150f' },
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
    lifeTrail: new Uint8Array(W * H),
    tick: 0,
    running: true,
    speed: 1, // 0.5, 1, 2, 4
    brushMat: C.PLANT,
    brushRadius: 2,
    pinnedWallpaper: false,
    climate: {
      temperatureC: 23,
      isRaining: false,
      precipitationMm: 0,
      isDay: true,
      label: 'Ameno',
      city: 'Local',
    },
    windowCanvas: null,
    wallpaperCanvas: null,
    rootEl: null,
    rafId: null,
    lastStepAt: 0,
    windowOpen: false,
  };

  function idx(x, y) {
    return y * W + x;
  }

  function inBounds(x, y) {
    return x >= 0 && x < W && y >= 0 && y < H;
  }

  function getCell(x, y) {
    return inBounds(x, y) ? sim.grid[idx(x, y)] : C.STONE;
  }

  function setCell(x, y, val) {
    if (inBounds(x, y)) sim.grid[idx(x, y)] = val;
  }

  function paint(cx, cy, mat, radius) {
    const r = Math.max(0, Math.min(6, radius));
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          setCell(cx + dx, cy + dy, mat);
          if (sim.mode === 'life' && mat === C.LIFE_ALIVE && inBounds(cx + dx, cy + dy)) {
            sim.lifeTrail[idx(cx + dx, cy + dy)] = 255;
          }
        }
      }
    }
  }

  function seedScene(mode) {
    sim.grid.fill(C.EMPTY);
    sim.lifeTrail.fill(0);
    sim.tick = 0;

    if (mode === 'terrarium') {
      const groundBase = Math.floor(H * 0.72);
      for (let x = 0; x < W; x++) {
        const wave = Math.round(Math.sin(x * 0.12) * 3 + Math.cos(x * 0.05) * 2);
        const topY = Math.min(H - 5, Math.max(8, groundBase + wave));
        for (let y = topY; y < H; y++) {
          setCell(x, y, y > H - 4 ? C.STONE : C.SOIL);
        }
        if (wave >= 2) {
          setCell(x, topY - 1, C.WATER);
          setCell(x, topY - 2, C.WATER);
          setCell(x, topY, C.WET_SOIL);
        } else if (x % 8 === 0) {
          setCell(x, topY - 1, C.PLANT);
          setCell(x, topY, C.WET_SOIL);
        }
      }
      for (let i = 0; i < 8; i++) {
        setCell(Math.floor(((i + 1) * W) / 9), Math.max(6, groundBase - 12 - (i % 4) * 3), C.CREATURE);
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
      // Falling Sand sandbox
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
      paint(Math.floor(W * 0.2), Math.floor(H * 0.32), C.SAND, 6);
      paint(Math.floor(W * 0.5), Math.floor(H * 0.28), C.WATER, 5);
    }
  }

  function stampGlider(gx, gy) {
    const pts = [
      [1, 0],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ];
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

  // ================= SIMULATION STEPS =================
  function stepSim() {
    sim.tick += 1;
    if (sim.mode === 'life') stepLife();
    else if (sim.mode === 'sand') stepSand();
    else stepTerrarium();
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

  function stepTerrarium() {
    const { isRaining, precipitationMm, temperatureC } = sim.climate;
    const updated = new Uint8Array(W * H);

    // Raindrops from Weather Monitor
    if (isRaining || precipitationMm > 0.1) {
      const drops = Math.max(1, Math.min(9, Math.ceil((precipitationMm || 2) * 0.85)));
      for (let k = 0; k < drops; k++) {
        const rx = Math.floor(Math.random() * W);
        if (getCell(rx, 0) === C.EMPTY) setCell(rx, 0, C.WATER);
      }
    }

    const evapRate = temperatureC > 30 ? 0.032 : temperatureC > 25 ? 0.007 : 0.0015;
    const growthBoost =
      temperatureC < 8 ? 0.004 : temperatureC > 35 ? 0.006 : isRaining ? 0.065 : 0.025;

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
          if (y > 0 && getCell(x, y - 1) === C.EMPTY && Math.random() < growthBoost * 0.22) {
            sim.grid[idx(x, y - 1)] = C.PLANT;
            updated[idx(x, y - 1)] = 1;
          }
          if (!isRaining && temperatureC > 29 && Math.random() < 0.012) {
            sim.grid[i] = C.SOIL;
          }
        } else if (cell === C.PLANT) {
          if (y > 4 && getCell(x, y - 1) === C.EMPTY && Math.random() < growthBoost) {
            const stem =
              (getCell(x, y + 1) === C.PLANT ? 1 : 0) +
              (getCell(x, y + 2) === C.PLANT ? 1 : 0) +
              (getCell(x, y + 3) === C.PLANT ? 1 : 0);
            if (stem < 3) {
              sim.grid[idx(x, y - 1)] = C.PLANT;
              updated[idx(x, y - 1)] = 1;
            } else if (temperatureC >= 14 && temperatureC <= 31 && Math.random() < 0.32) {
              sim.grid[idx(x, y - 1)] = C.FLOWER;
              updated[idx(x, y - 1)] = 1;
            }
          }
        } else if (cell === C.CREATURE) {
          const moveChance = temperatureC < 8 ? 0.25 : 0.78;
          if (Math.random() < moveChance) {
            const dx = Math.floor(Math.random() * 3) - 1;
            const dy = Math.floor(Math.random() * 3) - 1;
            const nx = x + dx;
            const ny = y + dy;
            if (inBounds(nx, ny) && getCell(nx, ny) === C.EMPTY) {
              sim.grid[idx(nx, ny)] = C.CREATURE;
              sim.grid[i] = C.EMPTY;
              updated[idx(nx, ny)] = 1;
            }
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

  // ================= CANVAS RENDERER =================
  const offscreen = document.createElement('canvas');
  offscreen.width = W;
  offscreen.height = H;
  const offCtx = offscreen.getContext('2d');
  const imgData = offCtx.createImageData(W, H);

  function renderFrame() {
    const buf = imgData.data;
    const isNightTerrarium = sim.mode === 'terrarium' && !sim.climate.isDay;
    const isCold = sim.mode === 'terrarium' && sim.climate.temperatureC < 8;

    for (let i = 0; i < W * H; i++) {
      const c = sim.grid[i];
      const p = i * 4;
      let r = 9;
      let g = 13;
      let b = 10;

      if (c === C.EMPTY) {
        if (sim.mode === 'life') {
          const trail = sim.lifeTrail[i];
          if (trail > 0) {
            r = 5;
            g = Math.round((trail / 255) * 145);
            b = Math.round((trail / 255) * 210);
          }
        } else if (isNightTerrarium) {
          r = 6;
          g = 10;
          b = 18;
        } else if (isCold) {
          r = 12;
          g = 20;
          b = 26;
        }
      } else if (c === C.SOIL) {
        r = 132; g = 92; b = 56;
      } else if (c === C.WET_SOIL) {
        r = 76; g = 52; b = 34;
      } else if (c === C.STONE) {
        r = 88; g = 102; b = 90;
      } else if (c === C.WATER) {
        r = 5; g = 175; b = 242;
      } else if (c === C.PLANT) {
        r = 84; g = 217; b = 48;
      } else if (c === C.FLOWER) {
        r = 242; g = 160; b = 61;
      } else if (c === C.CREATURE) {
        if (isNightTerrarium) {
          r = 255; g = 244; b = 120;
        } else {
          r = 242; g = 232; b = 213;
        }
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

    if (sim.rootEl && sim.tick % 8 === 0) {
      const tickEl = sim.rootEl.querySelector('#eco-tick');
      if (tickEl) tickEl.textContent = `TICK #${sim.tick}`;
    }
  }

  function loop(now) {
    // Pause automatically when browser tab is hidden to keep CPU near zero
    if (document.visibilityState === 'visible' && (sim.windowOpen || sim.pinnedWallpaper)) {
      // Gentle throttled rate when only running as wallpaper
      const baseMs = sim.mode === 'life' ? 110 : 52;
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
      pinBtn.textContent = pinned ? '× Desafixar Papel de Parede' : '▣ Fixar como Papel de Parede';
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
    const icon = c.isRaining ? '🌧' : c.isDay ? '☀' : '☾';
    el.textContent = `CLIMA: ${icon} ${Math.round(c.temperatureC)}°C${c.isRaining ? ' · CHUVA' : ''}`;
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

    // Extra pattern stamps for Conway's Game of Life
    if (sim.mode === 'life') {
      const btnGlider = document.createElement('button');
      btnGlider.type = 'button';
      btnGlider.className = 'btn btn--sm';
      btnGlider.textContent = '+ Glider';
      btnGlider.addEventListener('click', () => {
        stampGlider(Math.floor(Math.random() * (W - 10)) + 4, Math.floor(Math.random() * (H - 10)) + 4);
        renderFrame();
      });

      const btnPulsar = document.createElement('button');
      btnPulsar.type = 'button';
      btnPulsar.className = 'btn btn--sm';
      btnPulsar.textContent = '+ Pulsar';
      btnPulsar.addEventListener('click', () => {
        stampPulsar(Math.floor(W / 2), Math.floor(H / 2));
        renderFrame();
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
          <span class="ecosim-climate-pill" id="eco-climate-pill" title="Sincronizado com o Monitor Climático Open-Meteo">CLIMA: ☀ 23°C</span>
        </div>

        <div class="ecosim-toolbar">
          <div class="ecosim-palette" id="eco-palette"></div>
          <div class="ecosim-controls">
            <select id="eco-brush-size" class="os-mini-btn" title="Tamanho do pincel">
              <option value="0">Pincel 1x</option>
              <option value="1">Pincel 2x</option>
              <option value="2" selected>Pincel 3x</option>
              <option value="4">Pincel 5x</option>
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
          <span class="mono" id="eco-tick">TICK #0</span>
          <div class="ecosim-footer__actions">
            <button type="button" class="btn btn--sm btn--primary" id="eco-btn-toggle">⏸ Pausar</button>
            <button type="button" class="btn btn--sm" id="eco-btn-step" title="Avançar 1 tick">⏭ Step</button>
            <button type="button" class="btn btn--sm" id="eco-btn-seed" title="Ressemear cena padrão">↻ Ressemear</button>
            <button type="button" class="btn btn--sm" id="eco-btn-clear">⌫ Limpar</button>
            <button type="button" class="btn btn--sm btn--pqc" id="eco-btn-wallpaper">▣ Fixar como Papel de Parede</button>
          </div>
        </div>
      </div>
    `;

    sim.rootEl = container;
    sim.windowCanvas = container.querySelector('#ecosim-canvas');

    // Mode tabs
    container.querySelectorAll('[data-eco-mode]').forEach((tab) => {
      tab.addEventListener('click', () => {
        sim.mode = tab.dataset.ecoMode;
        container.querySelectorAll('[data-eco-mode]').forEach((t) => {
          t.classList.toggle('is-active', t === tab);
        });
        seedScene(sim.mode);
        renderPaletteButtons();
        renderFrame();
      });
    });

    // Brush & speed controls
    container.querySelector('#eco-brush-size')?.addEventListener('change', (ev) => {
      sim.brushRadius = Number.parseInt(ev.target.value, 10) || 0;
    });
    container.querySelector('#eco-speed')?.addEventListener('change', (ev) => {
      sim.speed = Number.parseFloat(ev.target.value) || 1;
    });

    // Playback buttons
    const toggleBtn = container.querySelector('#eco-btn-toggle');
    toggleBtn?.addEventListener('click', () => {
      sim.running = !sim.running;
      toggleBtn.textContent = sim.running ? '⏸ Pausar' : '▶ Rodar';
    });
    container.querySelector('#eco-btn-step')?.addEventListener('click', () => {
      sim.running = false;
      if (toggleBtn) toggleBtn.textContent = '▶ Rodar';
      stepSim();
      renderFrame();
    });
    container.querySelector('#eco-btn-seed')?.addEventListener('click', () => {
      seedScene(sim.mode);
      renderFrame();
    });
    container.querySelector('#eco-btn-clear')?.addEventListener('click', () => {
      sim.grid.fill(C.EMPTY);
      sim.lifeTrail.fill(0);
      renderFrame();
    });
    container.querySelector('#eco-btn-wallpaper')?.addEventListener('click', () => {
      setWallpaperPinned(!sim.pinnedWallpaper);
    });

    // Pointer painting on canvas
    let painting = false;
    const paintAtPointer = (ev) => {
      const rect = sim.windowCanvas.getBoundingClientRect();
      const gx = Math.floor(((ev.clientX - rect.left) / rect.width) * W);
      const gy = Math.floor(((ev.clientY - rect.top) / rect.height) * H);
      paint(gx, gy, sim.brushMat, sim.brushRadius);
      renderFrame();
    };

    sim.windowCanvas.addEventListener('pointerdown', (ev) => {
      painting = true;
      sim.windowCanvas.setPointerCapture?.(ev.pointerId);
      paintAtPointer(ev);
    });
    sim.windowCanvas.addEventListener('pointermove', (ev) => {
      if (painting) paintAtPointer(ev);
    });
    window.addEventListener('pointerup', () => {
      painting = false;
    });

    renderPaletteButtons();
    updateClimateBadge();
    renderFrame();
    ensureLoop();
  }

  function openEcoSimApp() {
    sim.windowOpen = true;
    OS.wm?.openCustomWindow({
      id: 'ecosim',
      title: 'EcoSim // Terrários & Autômatos',
      shortTitle: 'EcoSim',
      icon: '❖',
      tag: 'SIMULAÇÃO',
      accent: '#54D930',
      width: 820,
      height: 580,
      persistent: true,
      mount: mountEcoSimWindow,
    });
    renderFrame();
    ensureLoop();
  }

  function init() {
    seedScene('terrarium');
    OS.registerNativeApp?.('ecosim', openEcoSimApp);

    // Subscribe to real-time climate events from Weather Monitor
    OS.bus?.on('weather:updated', (weather) => {
      if (!weather) return;
      sim.climate = {
        temperatureC: weather.temperatureC,
        isRaining: Boolean(weather.isRaining),
        precipitationMm: weather.precipitationMm || 0,
        isDay: weather.isDay !== false,
        label: weather.label || '',
        city: weather.city || '',
      };
      updateClimateBadge();
    });

    if (OS.currentWeather) {
      sim.climate = {
        ...sim.climate,
        temperatureC: OS.currentWeather.temperatureC,
        isRaining: Boolean(OS.currentWeather.isRaining),
        precipitationMm: OS.currentWeather.precipitationMm || 0,
        isDay: OS.currentWeather.isDay !== false,
      };
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
