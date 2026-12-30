import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { sanitizeGameKey } from '../src/domain/emulator-types.js';
import { LocalEmulatorSaveStateStore } from '../src/providers/emulators/save-state-store.js';
import { createWebUiRuntime } from '../src/composition/runtime.js';

describe('Stage 2 (v2) — Unified Arcade Hub, WebAssembly Emulators & Server Save States', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('persists, verifies SHA-256 integrity, lists, and deletes Save States safely on disk', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-emu-store-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const store = new LocalEmulatorSaveStateStore(tmpDir);
    const systems = store.listSystems();
    expect(systems.map((s) => s.id)).toEqual(['gba', 'snes', 'psx']);

    // Path traversal sanitization check
    expect(sanitizeGameKey('../../etc/passwd')).toBe('etc_passwd');

    const payload = Buffer.from([0x53, 0x4e, 0x45, 0x53, 0x00, 0xff, 0x42, 0x99]);
    const saved = await store.saveState({
      gameKey: 'snes_super_bomberman_2',
      system: 'snes',
      gameTitle: 'Super Bomberman 2',
      slot: 1,
      data: payload,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.sizeBytes).toBe(payload.length);
    expect(saved.value.slot).toBe(1);

    const loaded = await store.loadSaveState('snes_super_bomberman_2', 1);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.data.equals(payload)).toBe(true);

    // Tamper state binary on disk -> integrity error must be detected
    const stateFile = path.join(tmpDir, 'snes_super_bomberman_2', 'slot-1.state');
    await fs.writeFile(stateFile, Buffer.from([0x00, 0x01, 0x02]));
    const tampered = await store.loadSaveState('snes_super_bomberman_2', 1);
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(tampered.error.code).toBe('FILE_INTEGRITY_MISMATCH');
    }

    const deleted = await store.deleteSaveState('snes_super_bomberman_2', 1);
    expect(deleted.ok).toBe(true);
    const afterList = await store.listSaveStates('snes_super_bomberman_2');
    expect(afterList).toHaveLength(0);
  });

  it('serves Arcade Hub catalog, /emulator-frame, and /api/emulators/* Save State HTTP routes', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-arcade-http-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      emulatorSavesDir: path.join(tmpDir, 'emu-saves'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Unified Arcade Hub is registered and groups cyberbomb
    const appsRes = await fetch(`${addr.url}/api/apps`);
    const appsJson = (await appsRes.json()) as {
      ok: boolean;
      apps: Array<{ id: string; kind: string; hiddenFromDesktop?: boolean }>;
    };
    expect(appsRes.status).toBe(200);
    expect(appsJson.apps.some((a) => a.id === 'arcade-hub' && a.kind === 'native' && !a.hiddenFromDesktop)).toBe(true);
    expect(appsJson.apps.some((a) => a.id === 'cyberbomb' && a.hiddenFromDesktop === true)).toBe(true);

    // 2. Emulator frame and Arcade Hub assets return 200
    const frameRes = await fetch(`${addr.url}/emulator-frame`);
    expect(frameRes.status).toBe(200);
    const frameHtml = await frameRes.text();
    expect(frameHtml).toContain('id="ejs-stage"');
    expect(frameHtml).toContain('/os/emulator-frame.js');

    for (const asset of ['/os/emulator-frame.js', '/os/arcade-hub-app.js', '/os/arcade-hub.css']) {
      const res = await fetch(`${addr.url}${asset}`);
      expect(res.status).toBe(200);
    }

    // 3. GET /api/emulators/systems
    const sysRes = await fetch(`${addr.url}/api/emulators/systems`);
    const sysJson = (await sysRes.json()) as {
      ok: boolean;
      systems: Array<{ id: string; ejsCore: string; extensions: string[] }>;
      loaderBase: string;
    };
    expect(sysRes.status).toBe(200);
    expect(sysJson.ok).toBe(true);
    expect(sysJson.systems.map((s) => s.id)).toEqual(['gba', 'snes', 'psx']);
    const psxSys = sysJson.systems.find((s) => s.id === 'psx');
    expect(psxSys?.ejsCore).toBe('psx');
    expect(psxSys?.extensions).toEqual(expect.arrayContaining(['.chd', '.pbp', '.iso', '.bin', '.zip']));
    expect(sysJson.loaderBase).toBeTruthy();

    // 4. POST /api/emulators/saves (raw binary upload)
    const rawState = Buffer.from('GBA-SAVE-STATE-BINARY-PAYLOAD-001', 'utf8');
    const saveBinRes = await fetch(`${addr.url}/api/emulators/saves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Game-Key': 'gba_metroid_fusion',
        'X-System': 'gba',
        'X-Game-Title': 'Metroid Fusion',
        'X-Slot': '2',
      },
      body: rawState,
    });
    const saveBinJson = (await saveBinRes.json()) as {
      ok: boolean;
      save: { gameKey: string; slot: number; sizeBytes: number };
      saves: Array<{ slot: number }>;
    };
    expect(saveBinRes.status).toBe(201);
    expect(saveBinJson.ok).toBe(true);
    expect(saveBinJson.save.slot).toBe(2);
    expect(saveBinJson.save.sizeBytes).toBe(rawState.length);

    // 5. POST /api/emulators/saves (JSON base64 upload)
    const jsonState = Buffer.from('ARCADE-STATE-SLOT-3', 'utf8');
    const saveJsonRes = await fetch(`${addr.url}/api/emulators/saves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gameKey: 'gba_metroid_fusion',
        system: 'gba',
        gameTitle: 'Metroid Fusion',
        slot: 3,
        dataB64: jsonState.toString('base64'),
      }),
    });
    expect(saveJsonRes.status).toBe(201);

    // 6. GET /api/emulators/saves?gameKey=... lists both slots
    const listRes = await fetch(`${addr.url}/api/emulators/saves?gameKey=gba_metroid_fusion`);
    const listJson = (await listRes.json()) as { ok: boolean; saves: Array<{ slot: number }> };
    expect(listRes.status).toBe(200);
    expect(listJson.saves.map((s) => s.slot)).toEqual([2, 3]);

    // 7. GET /api/emulators/saves/:gameKey/:slot?raw=1 downloads exact binary bytes
    const loadRawRes = await fetch(`${addr.url}/api/emulators/saves/gba_metroid_fusion/2?raw=1`);
    expect(loadRawRes.status).toBe(200);
    const loadedBuf = Buffer.from(await loadRawRes.arrayBuffer());
    expect(loadedBuf.equals(rawState)).toBe(true);

    // 8. Reject out-of-range slot
    const badSlotRes = await fetch(`${addr.url}/api/emulators/saves/gba_metroid_fusion/9`);
    expect(badSlotRes.status).toBe(400);

    // 9. DELETE /api/emulators/saves/:gameKey/:slot
    const delRes = await fetch(`${addr.url}/api/emulators/saves/gba_metroid_fusion/2`, {
      method: 'DELETE',
    });
    const delJson = (await delRes.json()) as { ok: boolean; saves: Array<{ slot: number }> };
    expect(delRes.status).toBe(200);
    expect(delJson.saves.map((s) => s.slot)).toEqual([3]);

    // 10. Ephemeral RAM ROM session preserves exact .gba filename & supports HTTP Range 206
    const fakeGbaRom = Buffer.from('GBA-HEADER-METROID-FUSION-DATA-0123456789', 'utf8');
    const romPostRes = await fetch(`${addr.url}/api/emulators/rom-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Rom-Filename': encodeURIComponent('Metroid Fusion.gba'),
      },
      body: fakeGbaRom,
    });
    const romPostJson = (await romPostRes.json()) as {
      ok: boolean;
      fileName: string;
      romUrl: string;
    };
    expect(romPostRes.status).toBe(200);
    expect(romPostJson.ok).toBe(true);
    expect(romPostJson.fileName).toBe('Metroid Fusion.gba');
    expect(romPostJson.romUrl).toContain('Metroid%20Fusion.gba');

    const romGetFull = await fetch(`${addr.url}${romPostJson.romUrl}`);
    expect(romGetFull.status).toBe(200);
    expect(Buffer.from(await romGetFull.arrayBuffer()).equals(fakeGbaRom)).toBe(true);

    const romGetRange = await fetch(`${addr.url}${romPostJson.romUrl}`, {
      headers: { Range: 'bytes=0-9' },
    });
    expect(romGetRange.status).toBe(206);
    expect(await romGetRange.text()).toBe('GBA-HEADER');

    // 11. PS1 (psx) Save State persistence via HTTP route
    const psxState = Buffer.from('PSX-SAVE-STATE-SYMPHONY-OF-THE-NIGHT', 'utf8');
    const savePsxRes = await fetch(`${addr.url}/api/emulators/saves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Game-Key': 'psx_castlevania_sotn',
        'X-System': 'psx',
        'X-Game-Title': 'Castlevania Symphony of the Night',
        'X-Slot': '1',
      },
      body: psxState,
    });
    expect(savePsxRes.status).toBe(201);
    const loadPsxRes = await fetch(`${addr.url}/api/emulators/saves/psx_castlevania_sotn/1?raw=1`);
    expect(loadPsxRes.status).toBe(200);
    expect(Buffer.from(await loadPsxRes.arrayBuffer()).equals(psxState)).toBe(true);

    // 12. Regression checks: fresh iframe recreation, local Blob URL, EJS_disableDatabases, ZIP/PS1 BIOS & diagnostic timeouts
    const frameJsRes = await fetch(`${addr.url}/os/emulator-frame.js`);
    const frameJs = await frameJsRes.text();
    expect(frameJs).not.toContain('window.EJS_defaultControls =');
    expect(frameJs).toContain('window.EJS_disableDatabases = true');
    expect(frameJs).toContain('window.EJS_startOnLoaded = false');
    expect(frameJs).toContain('window.EJS_threads = false');
    expect(frameJs).toContain('URL.createObjectURL(romBlob)');
    expect(frameJs).toContain('window.EJS_biosUrl = biosObjectUrl');
    expect(frameJs).toContain('DIAGNOSTIC_TIMEOUT_MS = 15000');
    expect(frameJs).toContain('PSX_DIAGNOSTIC_TIMEOUT_MS = 30000');
    expect(frameJs).toContain('extractRomFromZipIfApplicable');

    const hubJsRes = await fetch(`${addr.url}/os/arcade-hub-app.js`);
    const hubJs = await hubJsRes.text();
    expect(hubJs).toContain('function recreateEmulatorIframe()');
    expect(hubJs).toContain('oldIframe.remove()');
    expect(hubJs).toContain('ah-btn-pick-bios');
    expect(hubJs).toContain("ejsCore: 'psx'");

    const frameHtmlRes = await fetch(`${addr.url}/emulator-frame`);
    const frameHtmlLatest = await frameHtmlRes.text();
    expect(frameHtmlLatest).toContain('id="emu-diag"');
  });
});
