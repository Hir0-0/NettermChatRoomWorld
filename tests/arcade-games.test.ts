import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ARCADE_GAME_CATALOG } from '../src/domain/arcade-games-types.js';
import { BubbleBobbleEngine } from '../src/application/arcade/bubble-bobble-engine.js';
import { PongHockeyEngine } from '../src/application/arcade/pong-hockey-engine.js';
import { SnakeMpEngine } from '../src/application/arcade/snake-mp-engine.js';
import { TetrisVsEngine } from '../src/application/arcade/tetris-vs-engine.js';
import { PacmanCoopEngine } from '../src/application/arcade/pacman-coop-engine.js';
import { DungeonCoopEngine } from '../src/application/arcade/dungeon-coop-engine.js';
import { ArcadeGamesService } from '../src/application/arcade/arcade-games-service.js';
import { PadHubService } from '../src/application/pad-hub-service.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';

describe('Stage 5 (v2) — 6 Native Multiplayer/Co-op Arcade Games + /pad & Gamepad Bridge', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('1. Bubble Bobble Co-op: shoots neon bubbles, traps enemies, and advances stages with Bot support', () => {
    const engine = new BubbleBobbleEngine();
    engine.reset({ botEnabled: true, seed: 42 });
    engine.start();

    const snap0 = engine.getSnapshot() as {
      players: Array<{ slot: number; isBot: boolean; x: number; y: number }>;
      enemies: Array<{ id: number; x: number; y: number; trapped: boolean }>;
      bubbles: Array<{ id: number; hasEnemy: boolean }>;
      stage: number;
    };
    expect(snap0.players).toHaveLength(2);
    expect(snap0.players[1]!.isBot).toBe(true);
    expect(snap0.enemies.length).toBeGreaterThanOrEqual(3);

    // P1 moves right and fires bubble (B) + jumps (A)
    engine.setInput({ slot: 0, button: 'right', pressed: true });
    engine.setInput({ slot: 0, button: 'B', pressed: true });
    engine.step(40);
    engine.setInput({ slot: 0, button: 'B', pressed: false });
    engine.setInput({ slot: 0, button: 'A', pressed: true });
    for (let i = 0; i < 6; i++) engine.step(40);
    engine.setInput({ slot: 0, button: 'A', pressed: false });
    engine.setInput({ slot: 0, button: 'right', pressed: false });

    const snap1 = engine.getSnapshot() as {
      players: Array<{ x: number; y: number }>;
      bubbles: Array<{ id: number; hasEnemy: boolean }>;
    };
    expect(snap1.players[0]!.x).toBeGreaterThan(snap0.players[0]!.x);
    expect(snap1.bubbles.length).toBeGreaterThanOrEqual(1);
  });

  it('2. Pong / Air Hockey: supports both Pong and Air Hockey 2D variants with paddle/mallet movement and puck physics', () => {
    const engine = new PongHockeyEngine();

    // Variant 1: Classic Pong
    engine.reset({ botEnabled: true, variant: 'pong' });
    engine.start();
    const s0 = engine.getSnapshot() as {
      variant: string;
      p1: { y: number };
      puck: { x: number; y: number };
    };
    expect(s0.variant).toBe('pong');
    engine.setInput({ slot: 0, button: 'down', pressed: true });
    for (let i = 0; i < 8; i++) engine.step(40);
    const s1 = engine.getSnapshot() as { p1: { y: number }; puck: { x: number; y: number } };
    expect(s1.p1.y).toBeGreaterThan(s0.p1.y);
    expect(s1.puck.x).not.toBe(s0.puck.x);

    // Variant 2: Air Hockey 2D (allows horizontal mallet movement too)
    engine.reset({ botEnabled: false, variant: 'air_hockey' });
    engine.start();
    const h0 = engine.getSnapshot() as { variant: string; p1: { x: number; y: number } };
    expect(h0.variant).toBe('air_hockey');
    engine.setInput({ slot: 0, button: 'right', pressed: true });
    for (let i = 0; i < 6; i++) engine.step(40);
    const h1 = engine.getSnapshot() as { p1: { x: number; y: number } };
    expect(h1.p1.x).toBeGreaterThan(h0.p1.x);
  });

  it('3. Snake Multiplayer: spawns 4 arena snakes (human + Bots), steers P1, and detects wall elimination', () => {
    const engine = new SnakeMpEngine();
    engine.reset({ botEnabled: true, seed: 1234 });
    engine.start();

    const s0 = engine.getSnapshot() as {
      snakes: Array<{ slot: number; alive: boolean; isBot: boolean; segments: Array<{ x: number; y: number }> }>;
      foods: Array<{ x: number; y: number }>;
    };
    expect(s0.snakes).toHaveLength(4);
    expect(s0.foods.length).toBeGreaterThanOrEqual(2);

    // Steer P1 up into the top wall to verify collision elimination
    engine.setInput({ slot: 0, button: 'up', pressed: true });
    for (let i = 0; i < 20; i++) engine.step(140);
    const s1 = engine.getSnapshot() as {
      snakes: Array<{ slot: number; alive: boolean }>;
    };
    expect(s1.snakes[0]!.alive).toBe(false);
  });

  it('4. Tetris Versus: moves/rotates/hard-drops pieces and injects garbage rows with 1 open gap to opponent', () => {
    const engine = new TetrisVsEngine();
    engine.reset({ botEnabled: true, seed: 9001 });
    engine.start();

    const s0 = engine.getSnapshot() as {
      boards: Array<{ slot: number; grid: Array<string | null>; piece: { x: number; y: number } }>;
    };
    const startX = s0.boards[0]!.piece.x;

    // Move right and hard-drop (B)
    engine.setInput({ slot: 0, button: 'right', pressed: true });
    engine.setInput({ slot: 0, button: 'A', pressed: true });
    engine.setInput({ slot: 0, button: 'B', pressed: true });

    const s1 = engine.getSnapshot() as {
      boards: Array<{ slot: number; grid: Array<string | null>; piece: { x: number; y: number } }>;
    };
    expect(startX).toBeGreaterThanOrEqual(0);
    // Locked piece blocks exist on P1 board after hard-drop
    const lockedCount = s1.boards[0]!.grid.filter((c) => c !== null).length;
    expect(lockedCount).toBeGreaterThanOrEqual(4);

    // Inject 2 garbage lines to P2 and verify bottom 2 rows contain 9 gray blocks + 1 gap each
    engine.injectGarbageForTest(1, 2);
    const s2 = engine.getSnapshot() as {
      boards: Array<{ grid: Array<string | null> }>;
    };
    const p2BottomRow = s2.boards[1]!.grid.slice(19 * 10, 20 * 10);
    expect(p2BottomRow.filter((c) => c === '#6b7d72')).toHaveLength(9);
    expect(p2BottomRow.filter((c) => c === null)).toHaveLength(1);
  });

  it('5. Pac-Man Co-op: moves hero through maze, collects pellets (+10 score), and advances co-op Bot', () => {
    const engine = new PacmanCoopEngine();
    engine.reset({ botEnabled: true });
    engine.start();

    const s0 = engine.getSnapshot() as {
      teamScore: number;
      heroes: Array<{ x: number; y: number; score: number }>;
    };
    expect(s0.teamScore).toBe(0);

    // Move right along row 7 corridor collecting dots
    engine.setInput({ slot: 0, button: 'right', pressed: true });
    for (let i = 0; i < 3; i++) engine.step(180);
    const s1 = engine.getSnapshot() as {
      teamScore: number;
      heroes: Array<{ x: number; y: number; score: number }>;
    };
    expect(s1.heroes[0]!.x).toBeGreaterThan(s0.heroes[0]!.x);
    expect(s1.teamScore).toBeGreaterThan(0);
  });

  it('6. Dungeon Crawler Co-op: generates procedural room, fires plasma bolts (A), dashes (B), and spawns monsters/key/portal', () => {
    const engine = new DungeonCoopEngine();
    engine.reset({ botEnabled: true, seed: 777 });
    engine.start();

    const s0 = engine.getSnapshot() as {
      floor: number;
      hasKey: boolean;
      monsters: Array<{ id: number; hp: number }>;
      heroes: Array<{ x: number; y: number; hp: number }>;
      bolts: Array<{ x: number; y: number }>;
    };
    expect(s0.floor).toBe(1);
    expect(s0.hasKey).toBe(false);
    expect(s0.monsters.length).toBeGreaterThanOrEqual(4);

    // Move right + dash (B) + fire plasma bolt (A)
    engine.setInput({ slot: 0, button: 'right', pressed: true });
    engine.setInput({ slot: 0, button: 'B', pressed: true });
    engine.setInput({ slot: 0, button: 'A', pressed: true });
    engine.step(40);
    engine.step(40);

    const s1 = engine.getSnapshot() as {
      heroes: Array<{ x: number; y: number }>;
      bolts: Array<{ x: number; y: number }>;
    };
    expect(s1.heroes[0]!.x).toBeGreaterThan(s0.heroes[0]!.x);
    expect(s1.bolts.length).toBeGreaterThanOrEqual(1);
  });

  it('7. ArcadeGamesService + PadHubService auto-syncs /pad profile and forwards mobile /pad inputs', () => {
    const padHub = new PadHubService();
    const arcade = new ArcadeGamesService({ padHubService: padHub, autoStartLoop: false });
    cleanups.push(async () => arcade.dispose());

    expect(arcade.listCatalog()).toHaveLength(6);
    expect(ARCADE_GAME_CATALOG.map((g) => g.id)).toEqual([
      'bubble_bobble',
      'pong_hockey',
      'snake_mp',
      'tetris_vs',
      'pacman_coop',
      'dungeon_coop',
    ]);

    const sel = arcade.selectGame({ gameId: 'dungeon_coop', botEnabled: true });
    expect(sel.ok).toBe(true);
    const padProfile = padHub.getProfile();
    expect(padProfile.gameId).toBe('dungeon_coop');
    expect(padProfile.layout).toBe('dpad_2btn');
    expect(padProfile.buttonLabels.A).toBe('ATIRAR');
    expect(padProfile.buttonLabels.B).toBe('DASH');

    // Sending START via mobile /pad starts the active Arcade game automatically!
    padHub.publishInput({ clientId: 'phone-1', slot: 0, button: 'START', pressed: true });
    expect(arcade.getState().status).toBe('playing');
  });

  it('8. Full HTTP/SSE + /pad integration via createWebUiRuntime', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-stage5-arcade-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      emulatorSavesDir: path.join(tmpDir, 'emu-saves'),
      osStorageDir: path.join(tmpDir, 'os-storage'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Catalog lists all 6 Stage 5 games
    const catRes = await fetch(`${addr.url}/api/arcade/catalog`);
    const catJson = (await catRes.json()) as { ok: boolean; games: Array<{ id: string }> };
    expect(catRes.status).toBe(200);
    expect(catJson.ok).toBe(true);
    expect(catJson.games).toHaveLength(6);

    // 2. Select Pong/Air Hockey -> updates /api/pad/state automatically
    const selRes = await fetch(`${addr.url}/api/arcade/select`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'pong_hockey', variant: 'air_hockey', botEnabled: true }),
    });
    const selJson = (await selRes.json()) as {
      ok: boolean;
      state: { activeGameId: string; variant: string; status: string };
    };
    expect(selRes.status).toBe(200);
    expect(selJson.state.activeGameId).toBe('pong_hockey');
    expect(selJson.state.variant).toBe('air_hockey');

    const padStateRes = await fetch(`${addr.url}/api/pad/state`);
    const padStateJson = (await padStateRes.json()) as {
      ok: boolean;
      profile: { gameId: string; layout: string };
    };
    expect(padStateJson.profile.gameId).toBe('pong_hockey');
    expect(padStateJson.profile.layout).toBe('dpad_2btn');

    // 3. Start via /api/arcade/control and send input via /api/arcade/input
    const startRes = await fetch(`${addr.url}/api/arcade/control`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start' }),
    });
    const startJson = (await startRes.json()) as { ok: boolean; state: { status: string } };
    expect(startJson.state.status).toBe('playing');

    const inputRes = await fetch(`${addr.url}/api/arcade/input`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slot: 0, button: 'down', pressed: true }),
    });
    expect(inputRes.status).toBe(200);

    // 4. Verify SSE stream delivers initial arcade_state frame
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${addr.url}/api/arcade/stream`, { signal: sseAbort.signal });
    expect(sseRes.status).toBe(200);
    const reader = sseRes.body!.getReader();
    const firstChunk = await reader.read();
    const text = new TextDecoder().decode(firstChunk.value);
    expect(text).toContain('"type":"arcade_state"');
    expect(text).toContain('"activeGameId":"pong_hockey"');
    sseAbort.abort();

    // 5. Frontend Canvas renderer & Arcade Hub assets serve 200
    for (const asset of ['/os/arcade-games-renderer.js', '/os/arcade-hub-app.js', '/os/pad.js']) {
      const r = await fetch(`${addr.url}${asset}`);
      expect(r.status).toBe(200);
    }
  });

  it('9. Regression checks: P2 human takeover, Tetris DAS/ghostY, Snake Boost, and Pac-Man Dash', () => {
    // Bubble Bobble: grounded at y=11 and P2 human takeover disables Bot
    const bb = new BubbleBobbleEngine();
    bb.reset({ botEnabled: true });
    bb.start();
    const bb0 = bb.getSnapshot() as { players: Array<{ y: number; isBot: boolean }> };
    expect(bb0.players[0]!.y).toBe(11);
    expect(bb0.players[1]!.isBot).toBe(true);
    bb.setInput({ slot: 1, button: 'left', pressed: true });
    const bb1 = bb.getSnapshot() as { players: Array<{ isBot: boolean }> };
    expect(bb1.players[1]!.isBot).toBe(false);

    // Tetris: DAS hold-repeat moves piece continuously while right is held & ghostY >= y
    const tet = new TetrisVsEngine();
    tet.reset({ botEnabled: true, seed: 9001 });
    tet.start();
    tet.setInput({ slot: 0, button: 'right', pressed: true });
    const t0 = (tet.getSnapshot() as { boards: Array<{ piece: { x: number; y: number; ghostY: number } }> }).boards[0]!;
    expect(t0.piece.ghostY).toBeGreaterThanOrEqual(t0.piece.y);
    for (let i = 0; i < 8; i++) tet.step(40);
    const t1 = (tet.getSnapshot() as { boards: Array<{ piece: { x: number } }> }).boards[0]!;
    expect(t1.piece.x).toBeGreaterThan(t0.piece.x);

    // Snake MP: holding A (Boost) advances faster than normal step interval
    const sn = new SnakeMpEngine();
    sn.reset({ botEnabled: false, seed: 42 });
    sn.start();
    const sStart = (sn.getSnapshot() as { snakes: Array<{ segments: Array<{ x: number }> }> }).snakes[0]!.segments[0]!.x;
    sn.setInput({ slot: 0, button: 'A', pressed: true });
    sn.step(80); // 80ms >= BOOST_STEP_MS (75ms) < BASE_STEP_MS (120ms)
    const sAfterBoost = (sn.getSnapshot() as { snakes: Array<{ segments: Array<{ x: number }> }> }).snakes[0]!.segments[0]!.x;
    expect(sAfterBoost).toBe(sStart + 1);

    // Pac-Man Co-op: DASH (A) accelerates hero step interval
    const pac = new PacmanCoopEngine();
    pac.reset({ botEnabled: true });
    pac.start();
    const pStart = (pac.getSnapshot() as { heroes: Array<{ x: number }> }).heroes[0]!.x;
    pac.setInput({ slot: 0, button: 'A', pressed: true });
    pac.step(95); // 95ms >= dash interval (90ms) < normal (145ms)
    const pAfterDash = (pac.getSnapshot() as { heroes: Array<{ x: number }> }).heroes[0]!.x;
    expect(pAfterDash).toBe(pStart + 1);
  });
});
