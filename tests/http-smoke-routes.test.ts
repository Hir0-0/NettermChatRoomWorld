import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';

describe('Etapa 3 — Teste de Fumaça HTTP nos Roteadores Modulares do HttpUiServer', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('responde corretamente em todas as rotas principais após a modularização por feature', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-http-smoke-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      profile: 'personal',
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      emulatorSavesDir: path.join(tmpDir, 'emu-saves'),
      osStorageDir: path.join(tmpDir, 'os-storage'),
      browserDownloadsDir: path.join(tmpDir, 'os-storage', 'Downloads'),
      browserBookmarksPath: path.join(tmpDir, 'bookmarks.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // Rotas GET principais cobrindo cada roteador em src/providers/web/routes/* + estáticos
    const getChecks: ReadonlyArray<{ route: string; expectedStatus: number; expectJsonOk?: boolean }> = [
      { route: '/', expectedStatus: 200 },
      { route: '/os/themes.css', expectedStatus: 200 },
      { route: '/os/theme-engine.js', expectedStatus: 200 },
      { route: '/pad', expectedStatus: 200 },
      { route: '/emulator-frame', expectedStatus: 200 },
      { route: '/api/state', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/network/lan', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/wifi/state', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/wifi/files', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/apps', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/weather?preset=sunny', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/rss/catalog', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/deaddrop', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/telemetry', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/bomberman/state', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/pad/state', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/arcade/catalog', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/arcade/state', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/emulators/systems', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/browser/status', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/storage/list', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/session/latest', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/homelab/overview', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/homelab/sidecar', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/assistant/status', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/assistant/persona', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/assistant/memory', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/assistant/audit', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/ygo/cards?limit=10', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/ygo/assets', expectedStatus: 200, expectJsonOk: true },
      { route: '/api/ygo/stats', expectedStatus: 200, expectJsonOk: true },
      { route: '/rota-inexistente-smoke', expectedStatus: 404 },
    ];

    for (const check of getChecks) {
      const res = await fetch(`${addr.url}${check.route}`);
      expect(res.status, `GET ${check.route}`).toBe(check.expectedStatus);
      if (check.expectJsonOk) {
        const body = (await res.json()) as { ok: boolean };
        expect(body.ok, `GET ${check.route} ok=true`).toBe(true);
      }
    }

    // Smoke POST no roteador Office (/api/office/export/pdf) + Sandbox (/api/sandbox/keygen) + 405
    const pdfRes = await fetch(`${addr.url}/api/office/export/pdf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Smoke Adao', lines: ['Linha de teste'] }),
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');

    const keygenRes = await fetch(`${addr.url}/api/sandbox/keygen`, { method: 'POST' });
    expect(keygenRes.status).toBe(200);
    const keygenJson = (await keygenRes.json()) as { ok: boolean };
    expect(keygenJson.ok).toBe(true);

    const methodNotAllowed = await fetch(`${addr.url}/api/state`, { method: 'PUT' });
    expect(methodNotAllowed.status).toBe(405);
  });
});
