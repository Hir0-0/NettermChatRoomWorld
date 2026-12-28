/**
 * Cyberdeck OS // Native Canvas Renderer for all 6 Stage 5 Arcade Games
 *
 * Pure rendering module: window.CyberdeckOS.arcadeRenderer.render(ctx, w, h, state)
 * Supports:
 *   1. bubble_bobble
 *   2. pong_hockey
 *   3. snake_mp
 *   4. tetris_vs
 *   5. pacman_coop
 *   6. dungeon_coop
 */
(function () {
  'use strict';

  const OS = (window.CyberdeckOS = window.CyberdeckOS || {});

  function drawBgGrid(ctx, w, h, color) {
    ctx.fillStyle = '#060b08';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = color || 'rgba(84, 217, 48, 0.08)';
    ctx.lineWidth = 1;
    const step = 32;
    ctx.beginPath();
    for (let x = 0; x <= w; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
    }
    for (let y = 0; y <= h; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
    }
    ctx.stroke();
  }

  function drawTopHud(ctx, w, leftText, centerText, rightText, accent) {
    ctx.fillStyle = 'rgba(5, 10, 7, 0.92)';
    ctx.fillRect(0, 0, w, 34);
    ctx.strokeStyle = accent || 'rgba(84, 217, 48, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 34.5);
    ctx.lineTo(w, 34.5);
    ctx.stroke();

    ctx.font = 'bold 12px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#54D930';
    ctx.textAlign = 'left';
    ctx.fillText(leftText || '', 12, 17);

    ctx.fillStyle = '#E8F3EA';
    ctx.textAlign = 'center';
    ctx.fillText(centerText || '', w / 2, 17);

    ctx.fillStyle = '#05AFF2';
    ctx.textAlign = 'right';
    ctx.fillText(rightText || '', w - 12, 17);
  }

  function drawOverlayBanner(ctx, w, h, title, subtitle, accent) {
    ctx.fillStyle = 'rgba(4, 8, 6, 0.72)';
    ctx.fillRect(0, 34, w, h - 34);

    const bw = Math.min(w - 60, 520);
    const bh = 112;
    const bx = (w - bw) / 2;
    const by = (h - bh) / 2 + 10;

    ctx.fillStyle = 'rgba(9, 16, 12, 0.95)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = accent || '#54D930';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent || '#54D930';
    ctx.font = 'bold 20px "JetBrains Mono", monospace';
    ctx.fillText(title, w / 2, by + 40);

    ctx.fillStyle = '#DCECE0';
    ctx.font = '12px "JetBrains Mono", monospace';
    ctx.fillText(subtitle, w / 2, by + 76);
  }

  // =========================================================================
  // 1. BUBBLE BOBBLE CO-OP
  // =========================================================================
  function renderBubbleBobble(ctx, w, h, snap, tick) {
    drawBgGrid(ctx, w, h, 'rgba(5, 175, 242, 0.08)');
    const worldW = snap.width || 16;
    const worldH = snap.height || 12;
    const padTop = 42;
    const areaH = h - padTop - 10;
    const areaW = w - 20;
    const sx = areaW / worldW;
    const sy = areaH / worldH;
    const ox = 10;
    const oy = padTop;

    // Frame border
    ctx.strokeStyle = 'rgba(5, 175, 242, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox, oy, areaW, areaH);

    // Platforms
    const platforms = snap.platforms || [];
    for (const plat of platforms) {
      const px = ox + plat.x * sx;
      const py = oy + plat.y * sy;
      const pw = plat.w * sx;
      ctx.fillStyle = '#153240';
      ctx.fillRect(px, py, pw, 12);
      ctx.fillStyle = '#05AFF2';
      ctx.fillRect(px, py, pw, 3);
      ctx.strokeStyle = 'rgba(84, 217, 48, 0.35)';
      ctx.lineWidth = 1;
      ctx.strokeRect(px, py, pw, 12);
    }

    // Free enemies
    for (const e of snap.enemies || []) {
      if (e.trapped) continue;
      const ex = ox + e.x * sx;
      const ey = oy + e.y * sy - 14;
      ctx.fillStyle = '#F25430';
      ctx.beginPath();
      ctx.arc(ex, ey, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFF';
      ctx.fillRect(ex - 6, ey - 5, 4, 4);
      ctx.fillRect(ex + 2, ey - 5, 4, 4);
      ctx.fillStyle = '#070B08';
      ctx.fillRect(ex - 5, ey - 4, 2, 2);
      ctx.fillRect(ex + 3, ey - 4, 2, 2);
    }

    // Bubbles (and trapped enemies inside!)
    for (const b of snap.bubbles || []) {
      const bx = ox + b.x * sx;
      const by = oy + b.y * sy - 14;
      const pulse = 1 + Math.sin(tick * 0.25 + b.id) * 0.08;
      const r = (b.hasEnemy ? 18 : 13) * pulse;
      ctx.fillStyle = b.hasEnemy ? 'rgba(242, 160, 61, 0.32)' : 'rgba(5, 175, 242, 0.28)';
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = b.hasEnemy ? '#F2A03D' : '#05AFF2';
      ctx.lineWidth = 2;
      ctx.stroke();
      // Shine
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.beginPath();
      ctx.arc(bx - r * 0.35, by - r * 0.35, 3, 0, Math.PI * 2);
      ctx.fill();
      if (b.hasEnemy) {
        ctx.fillStyle = '#F25430';
        ctx.beginPath();
        ctx.arc(bx, by, 8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Players
    for (const p of snap.players || []) {
      if (p.lives <= 0) continue;
      if (p.invuln && Math.floor(tick / 3) % 2 === 0) continue;
      const px = ox + p.x * sx;
      const py = oy + p.y * sy - 14;
      ctx.fillStyle = p.color || '#54D930';
      ctx.beginPath();
      ctx.roundRect(px - 13, py - 14, 26, 28, 7);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Visor / direction eyes
      const eyeOff = p.facing >= 0 ? 4 : -8;
      ctx.fillStyle = '#070B08';
      ctx.fillRect(px + eyeOff, py - 8, 6, 5);
      ctx.fillStyle = '#FFF';
      ctx.fillRect(px + eyeOff + (p.facing >= 0 ? 3 : 1), py - 7, 2, 2);

      // Label
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#E8F3EA';
      ctx.fillText(p.isBot ? 'BOT' : `P${p.slot + 1}`, px, py - 20);
    }

    const pInfo = (snap.players || [])
      .map((p) => `${p.isBot ? 'BOT' : `P${p.slot + 1}`} ♥${p.lives}`)
      .join('  ');
    drawTopHud(
      ctx,
      w,
      `FASE ${snap.stage || 1} · INIMIGOS: ${(snap.enemies || []).length}`,
      `SCORE CO-OP: ${snap.teamScore || 0}`,
      pInfo,
      '#05AFF2',
    );
  }

  // =========================================================================
  // 2. PONG / AIR HOCKEY
  // =========================================================================
  function renderPongHockey(ctx, w, h, snap) {
    const isHockey = snap.variant === 'air_hockey';
    drawBgGrid(ctx, w, h, isHockey ? 'rgba(5, 175, 242, 0.09)' : 'rgba(84, 217, 48, 0.08)');
    const cw = snap.width || 800;
    const ch = snap.height || 480;
    const padTop = 40;
    const scale = Math.min((w - 24) / cw, (h - padTop - 14) / ch);
    const ox = (w - cw * scale) / 2;
    const oy = padTop + (h - padTop - 14 - ch * scale) / 2;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // Table surface
    ctx.fillStyle = isHockey ? '#07141c' : '#060c08';
    ctx.fillRect(0, 0, cw, ch);

    // Borders
    ctx.strokeStyle = isHockey ? '#05AFF2' : '#54D930';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, cw - 4, ch - 4);

    // Goal mouths for Air Hockey
    if (isHockey) {
      ctx.fillStyle = '#040806';
      ctx.fillRect(0, 140, 10, ch - 280);
      ctx.fillRect(cw - 10, 140, 10, ch - 280);
      ctx.strokeStyle = '#F25430';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(2, 140);
      ctx.lineTo(2, ch - 140);
      ctx.moveTo(cw - 2, 140);
      ctx.lineTo(cw - 2, ch - 140);
      ctx.stroke();

      // Center face-off circle
      ctx.strokeStyle = 'rgba(5, 175, 242, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cw / 2, ch / 2, 62, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Center dashed line
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 12]);
    ctx.beginPath();
    ctx.moveTo(cw / 2, 8);
    ctx.lineTo(cw / 2, ch - 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // Big background score
    const p1 = snap.p1 || { x: 40, y: ch / 2, score: 0, color: '#54D930', isBot: false };
    const p2 = snap.p2 || { x: cw - 40, y: ch / 2, score: 0, color: '#05AFF2', isBot: true };
    ctx.font = 'bold 72px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(84, 217, 48, 0.16)';
    ctx.fillText(String(p1.score || 0), cw * 0.25, ch * 0.5);
    ctx.fillStyle = 'rgba(5, 175, 242, 0.16)';
    ctx.fillText(String(p2.score || 0), cw * 0.75, ch * 0.5);

    // Paddles / Mallets
    for (const pl of [p1, p2]) {
      ctx.fillStyle = pl.color || '#54D930';
      if (isHockey) {
        ctx.beginPath();
        ctx.arc(pl.x, pl.y, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = '#070B08';
        ctx.beginPath();
        ctx.arc(pl.x, pl.y, 10, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(pl.x - 8, pl.y - 46, 16, 92);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(pl.x - 8, pl.y - 46, 16, 92);
      }
    }

    // Puck / Ball
    const puck = snap.puck || { x: cw / 2, y: ch / 2, r: 10 };
    ctx.shadowColor = '#F2A03D';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#F2A03D';
    ctx.beginPath();
    ctx.arc(puck.x, puck.y, puck.r || 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.restore();

    drawTopHud(
      ctx,
      w,
      isHockey ? 'MODO: AIR HOCKEY 2D' : 'MODO: PONG CLÁSSICO',
      `P1 ${p1.score || 0}  ×  ${p2.score || 0} ${p2.isBot ? 'BOT' : 'P2'}`,
      `PRIMEIRO A ${snap.winScore || 7}`,
      isHockey ? '#05AFF2' : '#54D930',
    );
  }

  // =========================================================================
  // 3. SNAKE MULTIPLAYER
  // =========================================================================
  function renderSnakeMp(ctx, w, h, snap, tick) {
    drawBgGrid(ctx, w, h, 'rgba(84, 217, 48, 0.06)');
    const gw = snap.width || 28;
    const gh = snap.height || 20;
    const padTop = 44;
    const cell = Math.floor(Math.min((w - 28) / gw, (h - padTop - 16) / gh));
    const boardW = cell * gw;
    const boardH = cell * gh;
    const ox = Math.floor((w - boardW) / 2);
    const oy = Math.floor(padTop + (h - padTop - 16 - boardH) / 2);

    ctx.fillStyle = '#070e0a';
    ctx.fillRect(ox, oy, boardW, boardH);

    // Grid lines
    ctx.strokeStyle = 'rgba(84, 217, 48, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= gw; x++) {
      ctx.moveTo(ox + x * cell + 0.5, oy);
      ctx.lineTo(ox + x * cell + 0.5, oy + boardH);
    }
    for (let y = 0; y <= gh; y++) {
      ctx.moveTo(ox, oy + y * cell + 0.5);
      ctx.lineTo(ox + boardW, oy + y * cell + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = '#54D930';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox, oy, boardW, boardH);

    // Foods
    const pulse = 0.32 + Math.sin(tick * 0.25) * 0.06;
    for (const f of snap.foods || []) {
      const cx = ox + (f.x + 0.5) * cell;
      const cy = oy + (f.y + 0.5) * cell;
      ctx.fillStyle = '#F25430';
      ctx.beginPath();
      ctx.arc(cx, cy, cell * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#54D930';
      ctx.fillRect(cx - 1, cy - cell * 0.42, 3, 4);
    }

    // Snakes
    const snakes = snap.snakes || [];
    for (const s of snakes) {
      const segs = s.segments || [];
      for (let i = segs.length - 1; i >= 0; i--) {
        const seg = segs[i];
        const x = ox + seg.x * cell + 2;
        const y = oy + seg.y * cell + 2;
        const sz = cell - 4;
        ctx.fillStyle = s.alive ? s.color || '#54D930' : 'rgba(130, 140, 134, 0.35)';
        ctx.fillRect(x, y, sz, sz);
        if (i === 0 && s.alive) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(x, y, sz, sz);
          ctx.fillStyle = '#070B08';
          ctx.fillRect(x + 3, y + 3, 3, 3);
          ctx.fillRect(x + sz - 6, y + 3, 3, 3);
        }
      }
    }

    const scoreStrip = snakes
      .map((s) => `${s.name}:${s.score}${s.alive ? '' : '(KO)'}`)
      .join(' · ');
    drawTopHud(
      ctx,
      w,
      `ARENA ${gw}×${gh}`,
      scoreStrip,
      `VIVAS: ${snakes.filter((s) => s.alive).length}/${snakes.length}`,
      '#54D930',
    );
  }

  // =========================================================================
  // 4. TETRIS VERSUS
  // =========================================================================
  function renderTetrisVs(ctx, w, h, snap) {
    drawBgGrid(ctx, w, h, 'rgba(242, 160, 61, 0.07)');
    const cols = snap.cols || 10;
    const rows = snap.rows || 20;
    const boards = snap.boards || [];
    const padTop = 48;
    const cell = Math.floor(Math.min((w - 140) / (cols * 2), (h - padTop - 44) / rows));
    const bw = cell * cols;
    const bh = cell * rows;
    const gap = 80;
    const startX = Math.floor((w - (bw * 2 + gap)) / 2);
    const startY = Math.floor(padTop + 18);

    boards.forEach((b, idx) => {
      const ox = startX + idx * (bw + gap);
      const oy = startY;
      const accent = idx === 0 ? '#54D930' : '#05AFF2';

      // Board Header
      ctx.font = 'bold 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.fillStyle = b.alive ? accent : '#F25430';
      ctx.fillText(`${b.name}${b.alive ? '' : ' [KO]'}`, ox, oy - 8);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#E8F3EA';
      ctx.fillText(`${b.score} pts · ${b.lines}L`, ox + bw, oy - 8);

      // Well background
      ctx.fillStyle = '#070d09';
      ctx.fillRect(ox, oy, bw, bh);

      // Faint cells
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.strokeRect(ox + c * cell, oy + r * cell, cell, cell);
          const color = b.grid?.[r * cols + c];
          if (color) {
            ctx.fillStyle = color;
            ctx.fillRect(ox + c * cell + 1, oy + r * cell + 1, cell - 2, cell - 2);
          }
        }
      }

      // Ghost piece preview + Active piece
      if (b.alive && b.piece && Array.isArray(b.piece.cells)) {
        if (typeof b.piece.ghostY === 'number' && b.piece.ghostY > b.piece.y) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
          ctx.lineWidth = 1;
          for (const [cx, cy] of b.piece.cells) {
            const gx = b.piece.x + cx;
            const gy = b.piece.ghostY + cy;
            if (gy >= 0 && gy < rows && gx >= 0 && gx < cols) {
              ctx.strokeRect(ox + gx * cell + 2, oy + gy * cell + 2, cell - 4, cell - 4);
            }
          }
        }
        ctx.fillStyle = b.piece.color || '#F2A03D';
        for (const [cx, cy] of b.piece.cells) {
          const px = b.piece.x + cx;
          const py = b.piece.y + cy;
          if (py >= 0 && py < rows && px >= 0 && px < cols) {
            ctx.fillRect(ox + px * cell + 1, oy + py * cell + 1, cell - 2, cell - 2);
            ctx.strokeStyle = 'rgba(255,255,255,0.5)';
            ctx.strokeRect(ox + px * cell + 1.5, oy + py * cell + 1.5, cell - 3, cell - 3);
          }
        }
      }

      // Pending garbage bar on outer edge
      if (b.pendingGarbage > 0) {
        const barH = Math.min(bh, b.pendingGarbage * cell);
        const barX = idx === 0 ? ox - 10 : ox + bw + 4;
        ctx.fillStyle = '#F25430';
        ctx.fillRect(barX, oy + bh - barH, 6, barH);
      }

      // Frame border
      ctx.strokeStyle = b.alive ? accent : '#F25430';
      ctx.lineWidth = 2;
      ctx.strokeRect(ox, oy, bw, bh);

      // Footer garbage counter
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F2A03D';
      ctx.fillText(`LIXO ENVIADO: ${b.garbageSent || 0}`, ox + bw / 2, oy + bh + 15);
    });

    // Center VS badge
    ctx.font = 'bold 22px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#F2A03D';
    ctx.fillText('VS', w / 2, startY + bh / 2);

    drawTopHud(
      ctx,
      w,
      'TETRIS VERSUS',
      '2+ LINHAS = ENVIA LIXO AO RIVAL',
      `DUELO ${boards.map((b) => b.name).join(' vs ')}`,
      '#F2A03D',
    );
  }

  // =========================================================================
  // 5. PAC-MAN CO-OP
  // =========================================================================
  function renderPacmanCoop(ctx, w, h, snap, tick) {
    drawBgGrid(ctx, w, h, 'rgba(5, 175, 242, 0.06)');
    const mw = snap.width || 19;
    const mh = snap.height || 15;
    const padTop = 44;
    const cell = Math.floor(Math.min((w - 28) / mw, (h - padTop - 16) / mh));
    const bw = cell * mw;
    const bh = cell * mh;
    const ox = Math.floor((w - bw) / 2);
    const oy = Math.floor(padTop + (h - padTop - 16 - bh) / 2);

    ctx.fillStyle = '#04080d';
    ctx.fillRect(ox, oy, bw, bh);

    const cells = snap.cells || [];
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const ch = cells[y * mw + x];
        const px = ox + x * cell;
        const py = oy + y * cell;
        if (ch === '#') {
          ctx.fillStyle = '#0e2845';
          ctx.fillRect(px + 1, py + 1, cell - 2, cell - 2);
          ctx.strokeStyle = '#05AFF2';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(px + 2, py + 2, cell - 4, cell - 4);
        } else if (ch === '.') {
          ctx.fillStyle = '#F2E8D5';
          ctx.beginPath();
          ctx.arc(px + cell / 2, py + cell / 2, Math.max(2, cell * 0.11), 0, Math.PI * 2);
          ctx.fill();
        } else if (ch === 'o') {
          const r = cell * (0.25 + Math.sin(tick * 0.3) * 0.05);
          ctx.fillStyle = '#F2A03D';
          ctx.beginPath();
          ctx.arc(px + cell / 2, py + cell / 2, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Heroes (Pac-Men)
    const dirAngle = { right: 0, down: Math.PI / 2, left: Math.PI, up: -Math.PI / 2 };
    const mouth = 0.22 + Math.abs(Math.sin(tick * 0.45)) * 0.45;
    for (const hero of snap.heroes || []) {
      const cx = ox + (hero.x + 0.5) * cell;
      const cy = oy + (hero.y + 0.5) * cell;
      const ang = dirAngle[hero.dir] || 0;
      ctx.fillStyle = hero.color || '#F2A03D';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, cell * 0.42, ang + mouth, ang + Math.PI * 2 - mouth);
      ctx.closePath();
      ctx.fill();
    }

    // Ghosts
    for (const g of snap.ghosts || []) {
      const cx = ox + (g.x + 0.5) * cell;
      const cy = oy + (g.y + 0.5) * cell;
      const r = cell * 0.4;
      ctx.fillStyle = snap.frightened ? '#2979FF' : g.color || '#F25430';
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.12, r, Math.PI, 0);
      ctx.lineTo(cx + r, cy + r * 0.85);
      ctx.lineTo(cx - r, cy + r * 0.85);
      ctx.closePath();
      ctx.fill();
      // Eyes
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(cx - r * 0.35, cy - r * 0.15, r * 0.22, 0, Math.PI * 2);
      ctx.arc(cx + r * 0.35, cy - r * 0.15, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }

    drawTopHud(
      ctx,
      w,
      `FASE ${snap.stage || 1}${snap.frightened ? ' · ⚡ MODO CAÇA!' : ''}`,
      `SCORE CO-OP: ${snap.teamScore || 0}`,
      `VIDAS CO-OP: ${'♥'.repeat(Math.max(0, snap.lives || 0))}`,
      '#F2A03D',
    );
  }

  // =========================================================================
  // 6. DUNGEON CRAWLER CO-OP
  // =========================================================================
  function renderDungeonCoop(ctx, w, h, snap, tick) {
    drawBgGrid(ctx, w, h, 'rgba(242, 84, 48, 0.06)');
    const rw = snap.width || 17;
    const rh = snap.height || 13;
    const padTop = 44;
    const cell = Math.floor(Math.min((w - 28) / rw, (h - padTop - 16) / rh));
    const bw = cell * rw;
    const bh = cell * rh;
    const ox = Math.floor((w - bw) / 2);
    const oy = Math.floor(padTop + (h - padTop - 16 - bh) / 2);

    ctx.fillStyle = '#0d0c11';
    ctx.fillRect(ox, oy, bw, bh);

    // Floor grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        ctx.strokeRect(ox + x * cell, oy + y * cell, cell, cell);
      }
    }

    // Walls
    const walls = snap.walls || [];
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (walls[y * rw + x]) {
          ctx.fillStyle = '#252230';
          ctx.fillRect(ox + x * cell + 1, oy + y * cell + 1, cell - 2, cell - 2);
          ctx.strokeStyle = '#584e73';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(ox + x * cell + 2, oy + y * cell + 2, cell - 4, cell - 4);
        }
      }
    }

    // Portal
    if (snap.portalPos) {
      const px = ox + snap.portalPos.x * cell;
      const py = oy + snap.portalPos.y * cell;
      const unlocked = Boolean(snap.hasKey);
      ctx.fillStyle = unlocked ? 'rgba(84, 217, 48, 0.28)' : 'rgba(242, 84, 48, 0.22)';
      ctx.beginPath();
      ctx.arc(px, py, cell * (0.42 + Math.sin(tick * 0.2) * 0.05), 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = unlocked ? '#54D930' : '#F25430';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.font = 'bold 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = unlocked ? '#54D930' : '#F25430';
      ctx.fillText(unlocked ? 'SAÍDA' : 'TRANCADO', px, py - cell * 0.55);
    }

    // Key (if not yet collected)
    if (!snap.hasKey && snap.keyPos) {
      const kx = ox + snap.keyPos.x * cell;
      const ky = oy + snap.keyPos.y * cell;
      ctx.fillStyle = '#F2A03D';
      ctx.beginPath();
      ctx.arc(kx, ky, cell * 0.24, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFF';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.font = 'bold 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F2A03D';
      ctx.fillText('🔑', kx, ky + 4);
    }

    // Heart pickup
    if (snap.heartPos) {
      const hx = ox + snap.heartPos.x * cell;
      const hy = oy + snap.heartPos.y * cell;
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('❤️', hx, hy);
    }

    // Monsters
    for (const m of snap.monsters || []) {
      const mx = ox + m.x * cell;
      const my = oy + m.y * cell;
      ctx.fillStyle = '#F25430';
      ctx.beginPath();
      ctx.arc(mx, my, cell * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFF';
      ctx.fillRect(mx - 5, my - 4, 3, 3);
      ctx.fillRect(mx + 2, my - 4, 3, 3);
      // HP pips
      for (let i = 0; i < m.hp; i++) {
        ctx.fillStyle = '#F2A03D';
        ctx.fillRect(mx - 8 + i * 5, my - cell * 0.5, 4, 3);
      }
    }

    // Plasma bolts
    for (const b of snap.bolts || []) {
      const bx = ox + b.x * cell;
      const by = oy + b.y * cell;
      ctx.fillStyle = b.ownerSlot === 0 ? '#54D930' : '#05AFF2';
      ctx.beginPath();
      ctx.arc(bx, by, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Heroes
    for (const hero of snap.heroes || []) {
      if (hero.hp <= 0) continue;
      if (hero.invuln && Math.floor(tick / 3) % 2 === 0) continue;
      const hx = ox + hero.x * cell;
      const hy = oy + hero.y * cell;
      ctx.fillStyle = hero.color || '#54D930';
      ctx.beginPath();
      ctx.arc(hx, hy, cell * 0.36, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();

      // HP Bar
      const barW = cell * 0.8;
      const ratio = Math.max(0, hero.hp / (hero.maxHp || 6));
      ctx.fillStyle = '#1d1d24';
      ctx.fillRect(hx - barW / 2, hy - cell * 0.62, barW, 5);
      ctx.fillStyle = ratio > 0.35 ? '#54D930' : '#F25430';
      ctx.fillRect(hx - barW / 2, hy - cell * 0.62, barW * ratio, 5);
    }

    const heroHud = (snap.heroes || [])
      .map((h) => `${h.isBot ? 'BOT' : `P${h.slot + 1}`} HP:${h.hp}/${h.maxHp}`)
      .join('  ');
    drawTopHud(
      ctx,
      w,
      `ANDAR ${snap.floor || 1} · ${snap.hasKey ? '🔑 CHAVE OK' : 'BUSQUE A 🔑'}`,
      `SCORE CO-OP: ${snap.teamScore || 0}`,
      heroHud,
      '#F25430',
    );
  }

  function render(ctx, w, h, state) {
    if (!ctx || !state) return;
    const snap = state.snapshot || {};
    const tick = state.tick || 0;

    switch (state.activeGameId) {
      case 'bubble_bobble':
        renderBubbleBobble(ctx, w, h, snap, tick);
        break;
      case 'pong_hockey':
        renderPongHockey(ctx, w, h, snap);
        break;
      case 'snake_mp':
        renderSnakeMp(ctx, w, h, snap, tick);
        break;
      case 'tetris_vs':
        renderTetrisVs(ctx, w, h, snap);
        break;
      case 'pacman_coop':
        renderPacmanCoop(ctx, w, h, snap, tick);
        break;
      case 'dungeon_coop':
        renderDungeonCoop(ctx, w, h, snap, tick);
        break;
      default:
        drawBgGrid(ctx, w, h);
        break;
    }

    const accent = state.meta?.accent || '#54D930';
    if (state.status === 'ready') {
      drawOverlayBanner(
        ctx,
        w,
        h,
        `${state.meta?.icon || '🕹️'} ${(state.meta?.title || 'ARCADE').toUpperCase()}`,
        'Clique em ▶ INICIAR ou aperte START no /pad ou Gamepad USB/BT',
        accent,
      );
    } else if (state.status === 'game_over') {
      drawOverlayBanner(
        ctx,
        w,
        h,
        'GAME OVER',
        state.headline || 'Clique em ↻ REINICIAR ou aperte START',
        '#F25430',
      );
    } else if (state.status === 'victory') {
      drawOverlayBanner(
        ctx,
        w,
        h,
        '🏆 VITÓRIA!',
        state.headline || 'Clique em ↻ REINICIAR para revanche',
        '#54D930',
      );
    }
  }

  OS.arcadeRenderer = { render };
})();
