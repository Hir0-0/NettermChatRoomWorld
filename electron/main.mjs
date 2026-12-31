/**
 * Entrypoint do processo principal (Main Process) do Electron para o Adão Web OS.
 *
 * - Sobe o mesmo servidor REA compilado em `dist/composition/runtime.js` em 0.0.0.0
 *   (mantendo Wi-Fi Bridge, Comms e /pad acessíveis para celulares na LAN).
 * - Abre o Adão em janela desktop nativa com ícone na bandeja (Tray) enquanto ativo.
 * - Ao clicar no X da janela principal, encerra o servidor com limpeza completa e fecha o app.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import { createWebUiRuntime } from '../dist/composition/runtime.js';
import {
  bootEmbeddedRuntime,
  buildMainWindowOptions,
  buildTrayMenuItems,
  createShutdownGuard,
  evaluateWindowOpenPolicy,
  parseDesktopLaunchOptions,
  resolveDesktopRuntimePaths,
} from './shell-config.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Garante instância única do Adão Desktop
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let tray = null;
let activeRuntime = null;
let activeAddress = null;
let activeProfile = 'personal';
let shutdownServer = async () => {};

function resolveIconImage() {
  const pngPath = path.join(__dirname, 'icon.png');
  if (fs.existsSync(pngPath)) {
    return { iconPath: pngPath, image: nativeImage.createFromPath(pngPath) };
  }
  return { iconPath: undefined, image: nativeImage.createEmpty() };
}

function focusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function setupTray(iconImage) {
  try {
    const trayIcon = iconImage.isEmpty() ? iconImage : iconImage.resize({ width: 16, height: 16 });
    tray = new Tray(trayIcon);
    tray.setToolTip(`Adão Web OS (${activeProfile.toUpperCase()}) — ${activeAddress?.lanUrl ?? ''}`);

    const menuTemplate = buildTrayMenuItems({
      profile: activeProfile,
      address: activeAddress,
      onFocus: () => focusMainWindow(),
      onCopyLanUrl: (url) => {
        clipboard.writeText(url);
      },
      onOpenPad: (url) => {
        void shell.openExternal(url);
      },
      onQuit: () => {
        app.quit();
      },
    });

    tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
    tray.on('click', () => focusMainWindow());
  } catch (err) {
    // Em ambientes Linux sem indicador de bandeja, o app segue normalmente sem travar
    console.warn('[ADAO-DESKTOP] Tray indisponivel neste ambiente:', err instanceof Error ? err.message : String(err));
  }
}

function registerIpcHandlers() {
  ipcMain.handle('adao:get-runtime-info', () => ({
    isDesktop: true,
    profile: activeProfile,
    url: activeAddress?.url ?? '',
    lanUrl: activeAddress?.lanUrl ?? '',
    lanIp: activeAddress?.lanIp ?? '',
    port: activeAddress?.port ?? 0,
  }));

  ipcMain.handle('adao:copy-lan-url', () => {
    if (activeAddress?.lanUrl) {
      clipboard.writeText(activeAddress.lanUrl);
      return true;
    }
    return false;
  });

  ipcMain.handle('adao:quit-app', () => {
    app.quit();
    return true;
  });
}

async function startDesktopApp() {
  const launchOptions = parseDesktopLaunchOptions(process.argv.slice(1), process.env);
  activeProfile = launchOptions.profile;

  const paths = resolveDesktopRuntimePaths({
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    userDataPath: app.getPath('userData'),
    cwd: process.cwd(),
    customDataDir: launchOptions.dataDir,
  });

  const booted = await bootEmbeddedRuntime({
    createWebUiRuntime,
    launchOptions,
    paths,
  });

  activeRuntime = booted.runtime;
  activeAddress = booted.address;
  shutdownServer = createShutdownGuard(async () => {
    if (activeRuntime) {
      await activeRuntime.server.stop();
      activeRuntime = null;
    }
  });

  console.log('==============================================================================');
  console.log(`  ADAO // DESKTOP SHELL ELECTRON [${activeProfile.toUpperCase()}]`);
  console.log(`  Local (PC)  : ${activeAddress.url}`);
  console.log(`  Wi-Fi / LAN : ${activeAddress.lanUrl} (Celular + /pad ativos)`);
  console.log('==============================================================================');

  const { iconPath, image } = resolveIconImage();
  const winOpts = buildMainWindowOptions({
    preloadPath: path.join(__dirname, 'preload.cjs'),
    iconPath,
    profile: activeProfile,
  });

  mainWindow = new BrowserWindow(winOpts);

  // Política de links/popups (permite /pad local e delega sites externos ao navegador padrão do SO)
  const localOrigin = new URL(activeAddress.url).origin;
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const decision = evaluateWindowOpenPolicy(url, localOrigin);
    if (decision.openExternal && decision.url) {
      void shell.openExternal(decision.url);
    }
    return { action: decision.action };
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Salva snapshot cifrado da sessão atual rapidamente (máx. 600ms) antes de fechar
  let closeFlushStarted = false;
  mainWindow.on('close', (ev) => {
    if (closeFlushStarted || !mainWindow || mainWindow.isDestroyed()) return;
    closeFlushStarted = true;
    ev.preventDefault();
    const win = mainWindow;
    const flushPromise = win.webContents
      .executeJavaScript(
        'window.AdaoOS?.session?.exportNow?.({ encrypt: true, saveToDisk: true, download: false, silent: true })',
        true,
      )
      .catch(() => null);
    const timeoutPromise = new Promise((resolve) => setTimeout(resolve, 600));
    void Promise.race([flushPromise, timeoutPromise]).finally(() => {
      if (!win.isDestroyed()) {
        win.destroy();
      }
    });
  });

  // Decisão do usuário: fechar no X encerra o servidor e fecha o aplicativo imediatamente
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (launchOptions.quitOnClose) {
      app.quit();
    }
  });

  setupTray(image);
  registerIpcHandlers();
  await mainWindow.loadURL(activeAddress.url);
}

app.on('second-instance', () => {
  focusMainWindow();
});

app.on('window-all-closed', () => {
  app.quit();
});

let quittingCleanupDone = false;
app.on('before-quit', (ev) => {
  if (quittingCleanupDone) return;
  ev.preventDefault();
  quittingCleanupDone = true;
  if (tray) {
    try {
      tray.destroy();
    } catch {}
    tray = null;
  }
  void shutdownServer().finally(() => {
    app.quit();
  });
});

process.once('SIGINT', () => {
  app.quit();
});
process.once('SIGTERM', () => {
  app.quit();
});

app
  .whenReady()
  .then(() => startDesktopApp())
  .catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[ADAO-DESKTOP] Falha ao iniciar:', message);
    dialog.showErrorBox('Adão Web OS — Erro ao iniciar', message);
    void shutdownServer().finally(() => app.exit(1));
  });
