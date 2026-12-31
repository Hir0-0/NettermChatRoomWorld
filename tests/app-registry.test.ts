import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import {
  AppRegistryProvider,
  analyzeEmbedCompatibility,
  extractYouTubeEmbedUrl,
  validateAppUrl,
} from '../src/providers/apps/app-registry.js';

describe('Cyberdeck OS AppRegistryProvider (Stage 1 + Popup/Embed Guard)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('validates app URLs, rejects unsafe schemes, and detects X-Frame-Options sites like YouTube Music', () => {
    expect(validateAppUrl('https://hir0-0.github.io/CifraChain-cryptFiles/').ok).toBe(true);
    expect(validateAppUrl('http://localhost:8080').ok).toBe(true);
    expect(validateAppUrl('javascript:alert(1)').ok).toBe(false);
    expect(validateAppUrl('not-a-url').ok).toBe(false);

    const ytMusic = analyzeEmbedCompatibility('https://music.youtube.com/playlist?list=PL1234567890');
    expect(ytMusic.iframeBlockedLikely).toBe(true);
    expect(ytMusic.providerLabel).toBe('YouTube Music');
    expect(ytMusic.suggestedEmbedUrl).toBe('https://www.youtube.com/embed/videoseries?list=PL1234567890');

    expect(extractYouTubeEmbedUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
    expect(analyzeEmbedCompatibility('https://hir0-0.github.io/CifraChain-cryptFiles/').iframeBlockedLikely).toBe(
      false,
    );
  });

  it('loads individual personal apps (excluding portfolio-home) and installs iframe/popup apps via REST API', async () => {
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

    // 1. Built-in apps include individual tools (Comms, CifraChain, Munsell 3D...) but NOT portfolio-home
    const listRes = await fetch(`${addr.url}/api/apps`);
    const listJson = (await listRes.json()) as {
      ok: boolean;
      apps: Array<{ id: string; name: string; kind: string; openMode?: string; builtin: boolean }>;
    };
    expect(listRes.status).toBe(200);
    expect(listJson.ok).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'comms' && a.kind === 'native')).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'cifrachain' && a.kind === 'iframe')).toBe(true);
    expect(listJson.apps.some((a) => a.id === 'portfolio-home')).toBe(false);

    // 2. Install custom web app with popup openMode (e.g., YouTube Music)
    const installRes = await fetch(`${addr.url}/api/apps`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'YouTube Music',
        url: 'https://music.youtube.com/',
        icon: '♫',
        category: 'Música',
        accent: '#F25430',
        openMode: 'popup',
      }),
    });
    const installJson = (await installRes.json()) as {
      ok: boolean;
      app: { id: string; name: string; openMode: string; builtin: boolean };
      apps: Array<{ id: string }>;
    };
    expect(installRes.status).toBe(201);
    expect(installJson.ok).toBe(true);
    expect(installJson.app.name).toBe('YouTube Music');
    expect(installJson.app.openMode).toBe('popup');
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

  it('persists custom apps (including openMode) across AppRegistryProvider instances', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-reg-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const customStorePath = path.join(tmpDir, 'custom.json');
    const catalogPath = path.resolve(process.cwd(), 'public', 'apps.json');

    const regA = new AppRegistryProvider({ catalogPath, customStorePath });
    const installed = await regA.installApp({
      name: 'Meu Lab',
      url: 'https://example.com',
      icon: '★',
      openMode: 'popup',
    });
    expect(installed.ok).toBe(true);

    const regB = new AppRegistryProvider({ catalogPath, customStorePath });
    const all = await regB.listApps();
    const found = all.find((a) => a.name === 'Meu Lab');
    expect(found).toBeDefined();
    expect(found?.openMode).toBe('popup');
  });

  it('supports webos-personal vs webos-business profiles from the same binary without duplicating code', async () => {
    const { parseCliArgs } = await import('../src/cli/args.js');
    const parsedPersonal = parseCliArgs(['ui', '--profile', 'personal']);
    const parsedBusiness = parseCliArgs(['ui', '--profile', 'business']);
    expect(parsedPersonal.command === 'ui' && parsedPersonal.profile).toBe('personal');
    expect(parsedBusiness.command === 'ui' && parsedBusiness.profile).toBe('business');

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-profiles-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const catalogPath = path.resolve(process.cwd(), 'public', 'apps.json');
    const customStorePath = path.join(tmpDir, 'custom.json');

    const personalReg = new AppRegistryProvider({ catalogPath, customStorePath, profile: 'personal' });
    const businessReg = new AppRegistryProvider({ catalogPath, customStorePath, profile: 'business' });

    const personalApps = await personalReg.listApps();
    const businessApps = await businessReg.listApps();

    expect(personalReg.getProfile()).toBe('personal');
    expect(businessReg.getProfile()).toBe('business');
    expect(personalApps.some((a) => a.id === 'arcade-hub')).toBe(true);
    expect(businessApps.some((a) => a.id === 'arcade-hub')).toBe(false);
    expect(businessApps.some((a) => a.id === 'comms')).toBe(true);
    expect(businessApps.some((a) => a.id === 'cyberoffice')).toBe(true);
    expect(businessApps.some((a) => a.id === 'cyberbrowser')).toBe(true);
  });
});
