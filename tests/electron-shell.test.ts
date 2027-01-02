import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import {
  bootEmbeddedRuntime,
  buildMainWindowOptions,
  buildTrayMenuItems,
  createShutdownGuard,
  evaluateWindowOpenPolicy,
  parseDesktopLaunchOptions,
  resolveDesktopRuntimePaths,
} from '../electron/shell-config.mjs';

describe('Etapa 4 — Shell Instalável Electron (REA Embedded Runtime, LAN/Wi-Fi e Fechamento Limpo)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('interpreta flags de perfil, porta, host e caminhos graváveis (dev vs app empacotado)', () => {
    const devOpts = parseDesktopLaunchOptions(['--profile', 'business', '--port=3123'], {});
    expect(devOpts.profile).toBe('business');
    expect(devOpts.port).toBe(3123);
    expect(devOpts.host).toBe('0.0.0.0');
    expect(devOpts.quitOnClose).toBe(true);

    const envOpts = parseDesktopLaunchOptions([], { ADAO_PROFILE: 'personal', ADAO_PORT: '4055' });
    expect(envOpts.profile).toBe('personal');
    expect(envOpts.port).toBe(4055);

    const devPaths = resolveDesktopRuntimePaths({
      isPackaged: false,
      appPath: '/repo',
      userDataPath: '/home/user/.config/adao',
      cwd: '/repo',
    });
    expect(devPaths.identityPath).toBe(path.join('/repo', '.netterm-chat', 'ui-identity.json'));
    expect(devPaths.publicDir).toBe(path.resolve('/repo', 'public'));

    const pkgPaths = resolveDesktopRuntimePaths({
      isPackaged: true,
      appPath: '/opt/adao/resources/app.asar',
      userDataPath: '/home/user/.config/adao',
      cwd: '/opt/adao',
    });
    expect(pkgPaths.identityPath).toBe(
      path.join('/home/user/.config/adao', '.netterm-chat', 'ui-identity.json'),
    );
    expect(pkgPaths.browserDownloadsDir).toBe(
      path.join('/home/user/.config/adao', '.netterm-chat', 'os-storage', 'Downloads'),
    );
    expect(pkgPaths.sessionSnapshotsDir).toBe(
      path.join('/home/user/.config/adao', '.netterm-chat', 'sessions'),
    );
    expect(pkgPaths.homelabStorePath).toBe(
      path.join('/home/user/.config/adao', '.netterm-chat', 'homelab.json'),
    );
    expect(pkgPaths.assistantDir).toBe(
      path.join('/home/user/.config/adao', '.netterm-chat', 'assistant'),
    );
    expect(pkgPaths.ygoCacheDir).toBe(
      path.join('/home/user/.config/adao', 'data', 'ygo-cache'),
    );
    expect(pkgPaths.ygoAssetsDir).toBe(
      path.join('/home/user/.config/adao', 'data', 'ygo-assets'),
    );
  });

  it('aplica políticas seguras de BrowserWindow, popups externos e menu da bandeja (Tray)', () => {
    const winOpts = buildMainWindowOptions({
      preloadPath: '/app/electron/preload.cjs',
      iconPath: '/app/electron/icon.png',
      profile: 'business',
    });
    expect(winOpts.title).toContain('Adão');
    expect(winOpts.title).toContain('BUSINESS');
    expect(winOpts.webPreferences.contextIsolation).toBe(true);
    expect(winOpts.webPreferences.nodeIntegration).toBe(false);
    expect(winOpts.webPreferences.sandbox).toBe(true);

    expect(evaluateWindowOpenPolicy('http://127.0.0.1:3000/pad', 'http://127.0.0.1:3000')).toEqual({
      action: 'allow',
      openExternal: false,
    });
    expect(
      evaluateWindowOpenPolicy('https://music.youtube.com/', 'http://127.0.0.1:3000'),
    ).toEqual({
      action: 'deny',
      openExternal: true,
      url: 'https://music.youtube.com/',
    });
    expect(evaluateWindowOpenPolicy('javascript:alert(1)', 'http://127.0.0.1:3000')).toEqual({
      action: 'deny',
      openExternal: false,
    });

    const copied: string[] = [];
    const opened: string[] = [];
    const trayItems = buildTrayMenuItems({
      profile: 'personal',
      address: { lanUrl: 'http://192.168.1.50:3000' },
      onFocus: () => {},
      onCopyLanUrl: (u: string) => copied.push(u),
      onOpenPad: (u: string) => opened.push(u),
      onQuit: () => {},
    });
    const copyItem = trayItems.find((i: { label?: string }) => i.label?.includes('Copiar URL Wi-Fi'));
    const padItem = trayItems.find((i: { label?: string }) => i.label?.includes('Abrir Controle /pad'));
    copyItem?.click?.();
    padItem?.click?.();
    expect(copied).toEqual(['http://192.168.1.50:3000']);
    expect(opened).toEqual(['http://192.168.1.50:3000/pad']);
  });

  it('inicializa o runtime REA embutido em 0.0.0.0 (com fallback de porta ocupada), mantém LAN + /pad ativos e encerra de forma idempotente', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-electron-shell-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Ocupa uma porta local para validar fallback automático para porta livre
    const blocker = net.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '0.0.0.0', () => resolve()));
    const occupiedPort = (blocker.address() as net.AddressInfo).port;
    cleanups.push(
      () => new Promise<void>((resolve) => blocker.close(() => resolve())),
    );

    const launchOptions = parseDesktopLaunchOptions(
      ['--profile', 'personal', '--host', '0.0.0.0', '--port', String(occupiedPort)],
      {},
    );
    const paths = resolveDesktopRuntimePaths({
      isPackaged: false,
      appPath: process.cwd(),
      userDataPath: tmpDir,
      cwd: tmpDir,
      customDataDir: tmpDir,
    });

    const { runtime, address } = await bootEmbeddedRuntime({
      createWebUiRuntime,
      launchOptions,
      paths,
    });

    const stopSpy = vi.spyOn(runtime.server, 'stop');
    const shutdown = createShutdownGuard(() => runtime.server.stop());
    cleanups.push(() => shutdown());

    // Porta ocupada -> fallback automático bem-sucedido mantendo bind 0.0.0.0
    expect(address.host).toBe('0.0.0.0');
    expect(address.port).not.toBe(occupiedPort);
    expect(address.port).toBeGreaterThan(0);

    // Verifica que a UI, LAN QR e /pad respondem no servidor embutido
    const [indexRes, lanRes, padRes, appsRes] = await Promise.all([
      fetch(`${address.url}/`),
      fetch(`${address.url}/api/network/lan`),
      fetch(`${address.url}/pad`),
      fetch(`${address.url}/api/apps`),
    ]);
    expect(indexRes.status).toBe(200);
    expect(lanRes.status).toBe(200);
    expect(padRes.status).toBe(200);
    const appsJson = (await appsRes.json()) as { ok: boolean; profile: string };
    expect(appsJson.ok).toBe(true);
    expect(appsJson.profile).toBe('personal');

    // Encerramento idempotente (chamadas concorrentes ao fechar janela + before-quit só param 1x)
    await Promise.all([shutdown(), shutdown()]);
    expect(stopSpy).toHaveBeenCalledTimes(1);
  });
});
