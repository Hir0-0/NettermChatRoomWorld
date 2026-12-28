import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BOMBERMAN_BASE_SPEED,
  BOMBERMAN_BOARD_HEIGHT,
  BOMBERMAN_BOARD_WIDTH,
  BOMBERMAN_BOMB_FUSE_MS,
  BOMBERMAN_SPEED_STEP,
  PLAYER_SLOT_PRESETS,
  isFixedWallTile,
  isSpawnSafeZone,
  tileIndex,
} from '../src/domain/bomberman-types.js';
import {
  BombermanService,
  createSeededRng,
  generateClassicBoard,
} from '../src/application/bomberman-service.js';
import {
  computeDangerMap,
  decideBotAction,
  hasSafeEscapeAfterBomb,
} from '../src/application/bomberman-bot-ai.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';

function createDeterministicService(seed = 1337, brickDensity = 0.62): BombermanService {
  return new BombermanService({
    autoStartLoop: false,
    initialSeed: seed,
    brickDensity,
    powerUpDropChance: 0,
  });
}

describe('CyberBomb (Bomberman) — Stage 1 REA Engine, Bot AI & HTTP/SSE Routes', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('generates classic 13x11 board with fixed pillars and all 4 corner spawn safe zones free', () => {
    const tiles = generateClassicBoard(createSeededRng(42), 0.75);
    expect(tiles).toHaveLength(BOMBERMAN_BOARD_WIDTH * BOMBERMAN_BOARD_HEIGHT);

    let brickCount = 0;
    for (let y = 0; y < BOMBERMAN_BOARD_HEIGHT; y++) {
      for (let x = 0; x < BOMBERMAN_BOARD_WIDTH; x++) {
        const tile = tiles[tileIndex(x, y)];
        if (isFixedWallTile(x, y)) {
          expect(tile).toBe('wall');
        } else if (isSpawnSafeZone(x, y)) {
          expect(tile).toBe('empty');
        } else if (tile === 'brick') {
          brickCount += 1;
        }
      }
    }

    // Verify every corner preset spawn tile and its L-neighbors are empty
    for (const preset of PLAYER_SLOT_PRESETS) {
      expect(tiles[tileIndex(preset.spawnX, preset.spawnY)]).toBe('empty');
    }
    expect(brickCount).toBeGreaterThan(20);
  });

  it('enforces wall/brick collision and performs smooth corner sliding around pillars', () => {
    const svc = createDeterministicService(101, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'Hiro', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'Neo', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    const started = svc.startMatch(101);
    expect(started.ok).toBe(true);

    // Block moving left into outer border wall (x=0)
    svc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'left' });
    for (let i = 0; i < 10; i++) svc.stepTick(40);
    let player = svc.getState().players.find((p) => p.id === p1.value.playerId)!;
    expect(player.x).toBeGreaterThanOrEqual(1.3);
    expect(player.x).toBeLessThanOrEqual(1.6);

    // Place a brick at (2, 1) and ensure player cannot walk through it
    svc.setTileForTest(2, 1, 'brick');
    svc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'right' });
    for (let i = 0; i < 12; i++) svc.stepTick(40);
    player = svc.getState().players.find((p) => p.id === p1.value.playerId)!;
    expect(player.x).toBeLessThan(2.0);

    // Corner sliding test: clear (2,1) and (3,1), position player slightly misaligned vertically
    // near pillar (2,2) at (1.5, 1.72) and move right -> should slide toward y=1.5 and enter x > 1.7
    svc.setTileForTest(2, 1, 'empty');
    svc.setTileForTest(3, 1, 'empty');
    svc.setPlayerPositionForTest(p1.value.playerId, 1.5, 1.72);
    svc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'right' });
    for (let i = 0; i < 12; i++) svc.stepTick(40);
    player = svc.getState().players.find((p) => p.id === p1.value.playerId)!;
    expect(player.y).toBeLessThan(1.66);
    expect(player.x).toBeGreaterThan(2.0);
  });

  it('detonates cross blast after 2.2s, blocked by fixed walls and destroying bricks', () => {
    const svc = createDeterministicService(202, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'Alice', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'Bob', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(202);
    // Position Alice at (3.5, 1.5), put a brick at (4, 1) and another brick behind it at (5, 1)
    // Fixed wall is at (3, 0) above and (2, 2)/(4, 2) diagonally; place brick at (3, 2)
    svc.setTileForTest(4, 1, 'brick');
    svc.setTileForTest(5, 1, 'brick');
    svc.setTileForTest(3, 2, 'brick');
    svc.setPlayerPositionForTest(p1.value.playerId, 3.5, 1.5);

    svc.submitInput({ playerId: p1.value.playerId, action: 'PLACE_BOMB' });
    expect(svc.getState().bombs).toHaveLength(1);

    // Move Alice out of the way to (1.5, 1.5)
    svc.setPlayerPositionForTest(p1.value.playerId, 1.5, 1.5);
    svc.setPlayerPositionForTest(p2.value.playerId, 11.5, 9.5);

    // Advance just short of 2200 ms -> bomb still ticking
    for (let elapsed = 0; elapsed < BOMBERMAN_BOMB_FUSE_MS - 40; elapsed += 40) {
      svc.stepTick(40);
    }
    expect(svc.getState().bombs).toHaveLength(1);

    // Final tick triggers explosion
    const afterBlast = svc.stepTick(80);
    expect(afterBlast.bombs).toHaveLength(0);
    expect(afterBlast.flames.length).toBeGreaterThanOrEqual(4);

    // Fixed wall at (3,0) remains wall and has no flame
    expect(afterBlast.tiles[tileIndex(3, 0)]).toBe('wall');
    expect(afterBlast.flames.some((f) => f.x === 3 && f.y === 0)).toBe(false);

    // First brick at (4,1) is destroyed; brick behind it at (5,1) is shielded and intact
    expect(afterBlast.tiles[tileIndex(4, 1)]).toBe('empty');
    expect(afterBlast.tiles[tileIndex(5, 1)]).toBe('brick');

    // Brick below at (3,2) is destroyed
    expect(afterBlast.tiles[tileIndex(3, 2)]).toBe('empty');
  });

  it('triggers instant chain reaction when one bomb blast hits another bomb', () => {
    const svc = createDeterministicService(303, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'P1', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'P2', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(303);
    // Plant Bomb A at (3, 1)
    svc.setPlayerPositionForTest(p1.value.playerId, 3.5, 1.5);
    svc.submitInput({ playerId: p1.value.playerId, action: 'PLACE_BOMB' });

    // Wait 1000ms before planting Bomb B at (5, 1) — within Bomb A's blastRange=2
    for (let i = 0; i < 25; i++) svc.stepTick(40);
    svc.setPlayerPositionForTest(p2.value.playerId, 5.5, 1.5);
    svc.submitInput({ playerId: p2.value.playerId, action: 'PLACE_BOMB' });

    // Move both players to safety
    svc.setPlayerPositionForTest(p1.value.playerId, 1.5, 9.5);
    svc.setPlayerPositionForTest(p2.value.playerId, 11.5, 9.5);

    expect(svc.getState().bombs).toHaveLength(2);

    // Advance remaining 1200ms until Bomb A explodes; Bomb B still has ~1000ms fuse left
    for (let i = 0; i < 31; i++) svc.stepTick(40);

    const state = svc.getState();
    // Both bombs must have detonated simultaneously via chain reaction!
    expect(state.bombs).toHaveLength(0);
    // Flames should reach tile (7, 1) from Bomb B's own cross blast (5 + 2)
    expect(state.flames.some((f) => f.x === 7 && f.y === 1)).toBe(true);
  });

  it('applies extra_bomb, blast_range, and speed power-ups upon pickup', () => {
    const svc = createDeterministicService(404, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'Collector', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'Rival', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(404);
    svc.placePowerUpForTest(2, 1, 'extra_bomb');
    svc.placePowerUpForTest(3, 1, 'blast_range');
    svc.placePowerUpForTest(4, 1, 'speed');

    svc.setPlayerPositionForTest(p1.value.playerId, 2.5, 1.5);
    svc.stepTick(40);
    svc.setPlayerPositionForTest(p1.value.playerId, 3.5, 1.5);
    svc.stepTick(40);
    svc.setPlayerPositionForTest(p1.value.playerId, 4.5, 1.5);
    const state = svc.stepTick(40);

    const player = state.players.find((p) => p.id === p1.value.playerId)!;
    expect(player.maxBombs).toBe(2);
    expect(player.blastRange).toBe(3);
    expect(player.speed).toBeCloseTo(BOMBERMAN_BASE_SPEED + BOMBERMAN_SPEED_STEP, 2);
    expect(state.powerUps).toHaveLength(0);
  });

  it('detects winner when last survivor remains and draw on simultaneous elimination', () => {
    const svc = createDeterministicService(505, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'Winner', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'Target', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(505);
    // P1 plants bomb at (5, 1) and escapes; P2 stands at (6, 1) in blast range
    svc.setPlayerPositionForTest(p1.value.playerId, 5.5, 1.5);
    svc.submitInput({ playerId: p1.value.playerId, action: 'PLACE_BOMB' });
    svc.setPlayerPositionForTest(p1.value.playerId, 1.5, 9.5);
    svc.setPlayerPositionForTest(p2.value.playerId, 6.5, 1.5);

    for (let i = 0; i < 60; i++) {
      if (svc.getState().status !== 'playing') break;
      svc.stepTick(40);
    }

    const winState = svc.getState();
    expect(winState.status).toBe('round_over');
    expect(winState.isDraw).toBe(false);
    expect(winState.winnerId).toBe(p1.value.playerId);
    expect(winState.winnerNick).toBe('Winner');
    expect(winState.players.find((p) => p.id === p1.value.playerId)?.wins).toBe(1);

    // Second round: both stand next to the same bomb -> simultaneous elimination => draw
    svc.startMatch(506);
    svc.setPlayerPositionForTest(p1.value.playerId, 5.5, 1.5);
    svc.setPlayerPositionForTest(p2.value.playerId, 6.5, 1.5);
    svc.submitInput({ playerId: p1.value.playerId, action: 'PLACE_BOMB' });

    for (let i = 0; i < 60; i++) {
      if (svc.getState().status !== 'playing') break;
      svc.stepTick(40);
    }

    const drawState = svc.getState();
    expect(drawState.status).toBe('round_over');
    expect(drawState.isDraw).toBe(true);
    expect(drawState.winnerId).toBeNull();
  });

  it('auto-fills slots with bots up to 4 players for solo play and replaces a bot when a human joins a full lobby', () => {
    const svc = createDeterministicService(606, 0.5);
    expect(svc.getState().autoFillBots).toBe(true);

    // 1 human joins
    const h1 = svc.joinPlayer({ nick: 'SoloHost', deviceType: 'pc' });
    expect(h1.ok).toBe(true);

    // Starting with 1 human + autoFillBots=true fills up to 4 players (1 human + 3 bots)
    const started = svc.startMatch(606);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.players).toHaveLength(4);
    expect(started.value.players.filter((p) => !p.isBot)).toHaveLength(1);
    expect(started.value.players.filter((p) => p.isBot)).toHaveLength(3);

    // Return to lobby (now 4/4 with 1 human + 3 bots)
    svc.resetMatch();
    expect(svc.getState().players).toHaveLength(4);

    // A new human (mobile) joins the full lobby -> must automatically replace a bot
    const h2 = svc.joinPlayer({ nick: 'PhonePlayer', deviceType: 'mobile' });
    expect(h2.ok).toBe(true);
    if (!h2.ok) return;
    expect(h2.value.replacedBotId).toBeDefined();
    expect(h2.value.state.players).toHaveLength(4);
    expect(h2.value.state.players.filter((p) => !p.isBot)).toHaveLength(2);
    expect(h2.value.state.players.filter((p) => p.isBot)).toHaveLength(2);

    // Manual removeBot & addBot + toggleAutoFill(false)
    expect(svc.removeBot().ok).toBe(true);
    expect(svc.getState().players).toHaveLength(3);
    expect(svc.addBot('easy').ok).toBe(true);
    expect(svc.getState().players).toHaveLength(4);

    // Replace remaining 2 bots with humans, then 5th human must be rejected
    expect(svc.joinPlayer({ nick: 'H3', deviceType: 'mobile' }).ok).toBe(true);
    expect(svc.joinPlayer({ nick: 'H4', deviceType: 'mobile' }).ok).toBe(true);
    const h5 = svc.joinPlayer({ nick: 'H5', deviceType: 'mobile' });
    expect(h5.ok).toBe(false);
  });

  it('Bot AI immediately evades active bombs and refuses suicide bomb placement when trapped', () => {
    const svc = createDeterministicService(707, 0);
    svc.toggleAutoFill(false);
    const h1 = svc.joinPlayer({ nick: 'Human', deviceType: 'pc' });
    const botRes = svc.addBot('normal');
    expect(h1.ok && botRes.ok).toBe(true);
    if (!h1.ok || !botRes.ok) return;

    svc.startMatch(707);
    const botId = botRes.value.id;

    // Scenario A: Active bomb planted right on bot's tile (1, 1); open corridor to (2, 1) and (1, 2)
    svc.setPlayerPositionForTest(botId, 1.5, 1.5);
    svc.setPlayerPositionForTest(h1.value.playerId, 1.5, 1.5);
    svc.submitInput({ playerId: h1.value.playerId, action: 'PLACE_BOMB' });
    svc.setPlayerPositionForTest(h1.value.playerId, 11.5, 9.5);

    const stateDanger = svc.getState();
    const botEntity = stateDanger.players.find((p) => p.id === botId)!;
    const danger = computeDangerMap(stateDanger);
    expect(danger.dangerMs.has(tileIndex(1, 1))).toBe(true);

    const evadeDecision = decideBotAction(stateDanger, botEntity, () => 0.1);
    expect(evadeDecision.action).toBe('MOVE');
    expect(['right', 'down']).toContain(evadeDecision.direction);

    // Simulate ticks and verify bot physically moves out of the bomb blast zone and survives!
    for (let i = 0; i < 65; i++) {
      if (svc.getState().status !== 'playing') break;
      svc.stepTick(40);
    }
    const survivedBot = svc.getState().players.find((p) => p.id === botId)!;
    expect(survivedBot.alive).toBe(true);

    // Scenario B: Anti-suicide — box the bot into tile (1, 1) with bricks at (2, 1) and (1, 2)
    svc.resetMatch();
    svc.startMatch(708);
    svc.setTileForTest(2, 1, 'brick');
    svc.setTileForTest(1, 2, 'brick');
    svc.setPlayerPositionForTest(botId, 1.5, 1.5);

    const trappedState = svc.getState();
    const trappedBot = trappedState.players.find((p) => p.id === botId)!;
    expect(hasSafeEscapeAfterBomb(trappedState, trappedBot, 1, 1)).toBe(false);

    const trappedDecision = decideBotAction(trappedState, trappedBot, () => 0.01);
    expect(trappedDecision.action).not.toBe('PLACE_BOMB');
  });

  it('serves CyberBomb HTTP endpoints, SSE stream, and /bomberman-pad cleanly', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberbomb-http-'));
    cleanups.push(async () => {
      await fs.rm(tmpDir, { recursive: true, force: true });
    });

    const bombermanService = createDeterministicService(808, 0.5);
    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'downloads'),
      identityPath: path.join(tmpDir, 'identity.json'),
      historyPath: path.join(tmpDir, 'history.jsonl'),
      customAppsPath: path.join(tmpDir, 'custom-apps.json'),
      bombermanService,
    });

    const startedServer = await runtime.server.start();
    cleanups.push(async () => {
      await runtime.server.stop();
    });

    const baseUrl = startedServer.url;

    // 1. GET /pad and GET /bomberman-pad return 200 with Universal Horizontal Pad HTML + static assets
    for (const padRoute of ['/pad', '/bomberman-pad']) {
      const padRes = await fetch(`${baseUrl}${padRoute}`);
      expect(padRes.status).toBe(200);
      expect(padRes.headers.get('content-type')).toContain('text/html');
      const padHtml = await padRes.text();
      expect(padHtml).toContain('id="pad-dpad"');
      expect(padHtml).toContain('id="pad-bomb-btn"');
      expect(padHtml).toContain('upad-cross');
      expect(padHtml).toContain('/os/pad.js');
    }

    for (const asset of [
      '/os/pad.js',
      '/os/pad.css',
      '/os/gamepad-manager.js',
      '/os/bomberman-app.js',
      '/os/bomberman.css',
    ]) {
      const assetRes = await fetch(`${baseUrl}${asset}`);
      expect(assetRes.status).toBe(200);
    }

    // 1b. Universal Pad API (/api/pad/state, /api/pad/profile, /api/pad/input, /api/pad/stream)
    const padStateRes = await fetch(`${baseUrl}/api/pad/state`);
    const padStateJson = (await padStateRes.json()) as {
      ok: boolean;
      profile: { gameId: string; layout: string };
    };
    expect(padStateRes.status).toBe(200);
    expect(padStateJson.ok).toBe(true);
    expect(padStateJson.profile.layout).toBe('bomberman');

    const padSseChunks: string[] = [];
    let closePadSse: (() => void) | null = null;
    const padSseReady = new Promise<void>((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/pad/stream`, (res) => {
        expect(res.statusCode).toBe(200);
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          padSseChunks.push(chunk);
          if (padSseChunks.join('').includes('"type":"pad_profile"')) {
            resolve();
          }
        });
        closePadSse = () => {
          res.destroy();
          req.destroy();
        };
      });
      req.on('error', reject);
    });
    await padSseReady;

    const profRes = await fetch(`${baseUrl}/api/pad/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'snes-emu', title: 'SNES', layout: 'arcade_full' }),
    });
    expect(profRes.status).toBe(200);

    const padInpRes = await fetch(`${baseUrl}/api/pad/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: 'phone_1', button: 'X', pressed: true }),
    });
    expect(padInpRes.status).toBe(200);

    await new Promise((r) => setTimeout(r, 30));
    const combinedPadSse = padSseChunks.join('');
    expect(combinedPadSse).toContain('"layout":"arcade_full"');
    expect(combinedPadSse).toContain('"button":"X"');
    if (closePadSse) (closePadSse as () => void)();

    const appsRes = await fetch(`${baseUrl}/api/apps`);
    const appsJson = (await appsRes.json()) as { ok: boolean; apps: Array<{ id: string; kind: string }> };
    expect(appsJson.ok).toBe(true);
    expect(appsJson.apps.some((a) => a.id === 'cyberbomb' && a.kind === 'native')).toBe(true);

    // 2. GET /api/network/lan?path=/pad returns pad targetUrl + QR SVG
    const lanRes = await fetch(`${baseUrl}/api/network/lan?path=/pad`);
    const lanJson = (await lanRes.json()) as { ok: boolean; targetUrl: string; qrSvg: string };
    expect(lanRes.status).toBe(200);
    expect(lanJson.ok).toBe(true);
    expect(lanJson.targetUrl.endsWith('/pad')).toBe(true);
    expect(lanJson.qrSvg).toContain('<svg');

    // 3. Open SSE stream and capture initial + live events
    const sseChunks: string[] = [];
    let closeSse: (() => void) | null = null;
    const sseFirstEvent = new Promise<void>((resolve, reject) => {
      const req = http.get(`${baseUrl}/api/bomberman/stream`, (res) => {
        expect(res.statusCode).toBe(200);
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          sseChunks.push(chunk);
          if (sseChunks.join('').includes('"type":"bomberman_state"')) {
            resolve();
          }
        });
        closeSse = () => {
          res.destroy();
          req.destroy();
        };
      });
      req.on('error', reject);
    });

    await sseFirstEvent;

    // 4. POST /api/bomberman/join + set_arena_mode
    const modeRes = await fetch(`${baseUrl}/api/bomberman/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set_arena_mode', arenaMode: 'ice_conveyors' }),
    });
    const modeJson = (await modeRes.json()) as { ok: boolean; state: { arenaMode: string } };
    expect(modeRes.status).toBe(200);
    expect(modeJson.state.arenaMode).toBe('ice_conveyors');

    const joinRes = await fetch(`${baseUrl}/api/bomberman/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nick: 'CyberPilot', deviceType: 'mobile' }),
    });
    const joinJson = (await joinRes.json()) as {
      ok: boolean;
      playerId: string;
      slot: number;
      color: string;
    };
    expect(joinRes.status).toBe(201);
    expect(joinJson.ok).toBe(true);
    expect(joinJson.slot).toBe(0);
    expect(joinJson.color).toBe('#54D930');

    // 5. POST /api/bomberman/control -> start (auto-fills 3 bots)
    const startRes = await fetch(`${baseUrl}/api/bomberman/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', seed: 999 }),
    });
    const startJson = (await startRes.json()) as {
      ok: boolean;
      state: { status: string; players: Array<{ isBot: boolean }> };
    };
    expect(startRes.status).toBe(200);
    expect(startJson.ok).toBe(true);
    expect(startJson.state.status).toBe('playing');
    expect(startJson.state.players).toHaveLength(4);

    // 6. POST /api/bomberman/input -> MOVE, PLACE_BOMB, STOP
    const moveRes = await fetch(`${baseUrl}/api/bomberman/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: joinJson.playerId, action: 'MOVE', direction: 'right' }),
    });
    expect(moveRes.status).toBe(200);

    const bombRes = await fetch(`${baseUrl}/api/bomberman/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: joinJson.playerId, action: 'PLACE_BOMB' }),
    });
    expect(bombRes.status).toBe(200);

    // Invalid input rejected with 400
    const badRes = await fetch(`${baseUrl}/api/bomberman/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerId: joinJson.playerId, action: 'MOVE' }),
    });
    expect(badRes.status).toBe(400);

    // Step one tick so SSE receives playing state update
    bombermanService.stepTick(40);
    await new Promise((r) => setTimeout(r, 40));

    const combinedSse = sseChunks.join('');
    expect(combinedSse).toContain('"status":"playing"');
    expect(combinedSse).toContain('CyberPilot');

    if (closeSse) {
      (closeSse as () => void)();
    }
  });

  it('performs authentic Super Bomberman (SNES) corner snapping around pillars without snagging', () => {
    const svc = createDeterministicService(901, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'SNESRunner', deviceType: 'gamepad' });
    const p2 = svc.joinPlayer({ nick: 'P2', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(901);
    // Position player at (1.5, 2.25) — slightly below corridor row 1, overlapping pillar row 2
    // Pressing RIGHT should smoothly corner-snap UP to y=1.5 and enter corridor (2, 1) without snagging!
    svc.setPlayerPositionForTest(p1.value.playerId, 1.5, 2.25);
    svc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'right' });

    for (let i = 0; i < 20; i++) svc.stepTick(40);
    const runner = svc.getState().players.find((p) => p.id === p1.value.playerId)!;
    expect(runner.y).toBeCloseTo(1.5, 1);
    expect(runner.x).toBeGreaterThan(2.5);
  });

  it('supports Kick power-up sliding bombs along corridors until hitting an obstacle', () => {
    const svc = createDeterministicService(902, 0);
    svc.toggleAutoFill(false);
    const p1 = svc.joinPlayer({ nick: 'Kicker', deviceType: 'pc' });
    const p2 = svc.joinPlayer({ nick: 'Rival', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    svc.startMatch(902);
    // Give Kicker the 'kick' power-up at (2, 1)
    svc.placePowerUpForTest(2, 1, 'kick');
    svc.setPlayerPositionForTest(p1.value.playerId, 2.5, 1.5);
    svc.stepTick(40);
    expect(svc.getState().players.find((p) => p.id === p1.value.playerId)?.canKick).toBe(true);

    // Rival plants a bomb at (4, 1) and steps aside; brick placed at (8, 1)
    svc.setTileForTest(8, 1, 'brick');
    svc.setPlayerPositionForTest(p2.value.playerId, 4.5, 1.5);
    svc.submitInput({ playerId: p2.value.playerId, action: 'PLACE_BOMB' });
    svc.setPlayerPositionForTest(p2.value.playerId, 11.5, 9.5);
    svc.stepTick(40);

    // Kicker walks right into bomb at (4, 1) -> bomb kicks and slides to (7, 1) right before brick at (8, 1)
    svc.setPlayerPositionForTest(p1.value.playerId, 3.5, 1.5);
    svc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'right' });
    for (let i = 0; i < 25; i++) svc.stepTick(40);

    const bomb = svc.getState().bombs[0];
    expect(bomb).toBeDefined();
    expect(bomb?.x).toBe(7);
    expect(bomb?.y).toBe(1);
    expect(bomb?.slideDir).toBeNull();
  });

  it('runs Ice & Conveyors arena mode (ice inertia + conveyor bomb transport) and Sudden Death closing walls', () => {
    // 1. Ice & Conveyors mode
    const iceSvc = createDeterministicService(903, 0);
    iceSvc.toggleAutoFill(false);
    expect(iceSvc.setArenaMode('ice_conveyors').ok).toBe(true);
    const p1 = iceSvc.joinPlayer({ nick: 'Skater', deviceType: 'pc' });
    const p2 = iceSvc.joinPlayer({ nick: 'Belt', deviceType: 'pc' });
    expect(p1.ok && p2.ok).toBe(true);
    if (!p1.ok || !p2.ok) return;

    iceSvc.startMatch(903);
    const stIce = iceSvc.getState();
    expect(stIce.arenaMode).toBe('ice_conveyors');
    expect(stIce.tileModifiers.includes('ice')).toBe(true);
    expect(stIce.tileModifiers.includes('conveyor_right')).toBe(true);

    // Skater moves right on ice tile (5, 1) then STOPs -> should continue sliding with inertia
    iceSvc.setPlayerPositionForTest(p1.value.playerId, 4.5, 1.5);
    iceSvc.submitInput({ playerId: p1.value.playerId, action: 'MOVE', direction: 'right' });
    iceSvc.stepTick(40);
    const xBeforeStop = iceSvc.getState().players.find((p) => p.id === p1.value.playerId)!.x;
    iceSvc.submitInput({ playerId: p1.value.playerId, action: 'STOP' });
    for (let i = 0; i < 6; i++) iceSvc.stepTick(40);
    const xAfterStop = iceSvc.getState().players.find((p) => p.id === p1.value.playerId)!.x;
    expect(xAfterStop).toBeGreaterThan(xBeforeStop + 0.3);

    // Bomb planted on conveyor_right tile (4, 3) is automatically transported rightward
    iceSvc.setPlayerPositionForTest(p2.value.playerId, 4.5, 3.5);
    iceSvc.submitInput({ playerId: p2.value.playerId, action: 'PLACE_BOMB' });
    iceSvc.setPlayerPositionForTest(p2.value.playerId, 11.5, 9.5);
    for (let i = 0; i < 15; i++) iceSvc.stepTick(40);
    expect(iceSvc.getState().bombs[0]!.x).toBeGreaterThan(4);

    // 2. Sudden Death mode with fast timer drops indestructible walls along outer border & crushes player
    const sdSvc = new BombermanService({
      autoStartLoop: false,
      initialSeed: 904,
      brickDensity: 0,
      powerUpDropChance: 0,
      initialArenaMode: 'sudden_death',
      suddenDeathStartsAtMs: 120,
      suddenDeathStepMs: 80,
    });
    sdSvc.toggleAutoFill(false);
    const s1 = sdSvc.joinPlayer({ nick: 'CornerVictim', deviceType: 'pc' });
    const s2 = sdSvc.joinPlayer({ nick: 'CenterSafe', deviceType: 'pc' });
    expect(s1.ok && s2.ok).toBe(true);
    if (!s1.ok || !s2.ok) return;

    sdSvc.startMatch(904);
    // Keep s1 on (1, 1) (first spiral block!) and s2 safely in the center (6, 5)
    sdSvc.setPlayerPositionForTest(s1.value.playerId, 1.5, 1.5);
    sdSvc.setPlayerPositionForTest(s2.value.playerId, 6.5, 5.5);

    for (let i = 0; i < 10; i++) {
      if (sdSvc.getState().status !== 'playing') break;
      sdSvc.stepTick(40);
    }

    const sdEnd = sdSvc.getState();
    expect(sdEnd.suddenDeathActive).toBe(true);
    expect(sdEnd.tiles[tileIndex(1, 1)]).toBe('wall');
    expect(sdEnd.status).toBe('round_over');
    expect(sdEnd.winnerId).toBe(s2.value.playerId);
  });
});

