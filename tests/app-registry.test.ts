import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { AppRegistryProvider, validateAppUrl } from '../src/providers/apps/app-registry.js';

describe('Cyberdeck OS AppRegistryProvider (Stage 1)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('validates app URLs and rejects unsafe schemes', () => {
    expect(validateAppUrl('https://hir0-0.github.io/portfolio/').ok).toBe(true);
    expect(validateAppUrl('http://localhost:8080').ok).toBe(true);
    expect(validateAppUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateAppUrl('not-a-url').ok).toBe(false);
  });

  it('loads built-in portfolio apps from public/apps.json and installs/removes custom apps via REST API', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-apps-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'custom-apps.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Built-in apps include Comms + portfolio apps (CifraChain, Portfólio, etc.)
    const listRes = await fetch(`${addr.url}/api/apps`);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      apps: Array<{ id: string; name: string; kind: string; builtin: boolean }>;
    };
    expect(listRes.status).toBe(200);
    expect(listJson.ok).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'comms' && a.kind === 'native')).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'cifrachain' && a.kind === 'iframe')).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'portfolio-home')).toBe(true);

    // 2. Install custom web app ("+ Instalar App")
    const installRes = await fetch(`${addr.url}/api/apps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'SocialMedia Planner',
        url: 'https://hir0-0.github.io/socialmedia-planner/',
        icon: '📅',
        category: 'SaaS',
        accent: '#F2A03D',
      }),
    });
    const installJson = (await installRes.json()) as {
      ok: boolean;
      app: { id: string; name: string; builtin: boolean };
      apps: Array<{ id: string }>;
    };
    expect(installRes.status).toBe(201);
    expect(installJson.ok).toBe(true);
    expect(installJson.app.name).toBe('SocialMedia Planner');
    expect(installJson.app.builtin).toBe(false);
    expect(installJson.apps.some((a) => a.id === installJson.app.id)).toBe(true);

    // 3. Reject invalid URL
    const badRes = await fetch(`${addr.url}/api/apps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bad', url: 'javascript:void(0)' }),
    });
    expect(badRes.status).toBe(400);

    // 4. Uninstall custom app cleanly
    const delRes = await fetch(
      `${addr.url}/api/apps/${encodeURIComponent(installJson.app.id)}`,
      { method: 'DELETE' },
    );
    const delJson = (await delRes.json()) as { ok: boolean; apps: Array<{ id: string }> };
    expect(delRes.status).toBe(200);
    expect(delJson.ok).toBe(true);
    expect(delJson.apps.some((a) => a.id === installJson.app.id)).toBe(false);

    // 5. Static OS assets are served cleanly
    const osCss = await fetch(`${addr.url}/os/os.css`);
    expect(osCss.status).toBe(200);
    const wmJs = await fetch(`${addr.url}/os/window-manager.js`);
    expect(wmJs.status).toBe(200);
  });

  it('persists custom apps across AppRegistryProvider instances', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-reg-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const customStorePath = path.join(tmpDir, 'custom.json');
    const catalogPath = path.resolve(process.cwd(), 'public', 'apps.json');

    const regA = new AppRegistryProvider({ catalogPath, customStorePath });
    const installed = await regA.installApp({
      name: 'Meu Lab',
      url: 'https://example.com',
      icon: '★',
    });
    expect(installed.ok).toBe(true);

    const regB = new AppRegistryProvider({ catalogPath, customStorePath });
    const all = await regB.listApps();
    expect(all.some((a) => a.name === 'Meu Lab')).toBe(true);
  });
});
