/**
 * Lógica pura e testável do Shell Desktop Electron do Adão Web OS.
 *
 * Princípio REA: nenhum arquivo dentro de `src/` importa `electron`.
 * Este módulo orquestra configuração, política de popups/links externos,
 * inicialização com fallback de porta e encerramento limpo do servidor REA.
 */

import path from 'node:path';

export const DEFAULT_DESKTOP_HOST = '0.0.0.0';
export const DEFAULT_DESKTOP_PORT = 3000;

/**
 * Faz o parsing das flags de inicialização do shell Electron (`--profile`, `--port`, `--host`, `--data-dir`).
 */
export function parseDesktopLaunchOptions(argv = [], env = {}) {
  const args = Array.isArray(argv) ? argv : [];
  const flags = new Map();

  for (let i = 0; i < args.length; i += 1) {
    const token = String(args[i] ?? '');
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      flags.set(token.slice(2, eqIdx).toLowerCase(), token.slice(eqIdx + 1));
    } else {
      const key = token.slice(2).toLowerCase();
      const next = args[i + 1];
      if (typeof next === 'string' && !next.startsWith('--')) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, 'true');
      }
    }
  }

  const rawProfile = String(flags.get('profile') ?? env.ADAO_PROFILE ?? 'personal').toLowerCase();
  const profile = rawProfile === 'business' ? 'business' : 'personal';

  const host = String(flags.get('host') ?? env.ADAO_HOST ?? DEFAULT_DESKTOP_HOST).trim() || DEFAULT_DESKTOP_HOST;

  const rawPort = flags.get('port') ?? flags.get('ui-port') ?? env.ADAO_PORT;
  const parsedPort = rawPort !== undefined ? Number.parseInt(String(rawPort), 10) : DEFAULT_DESKTOP_PORT;
  const port =
    Number.isFinite(parsedPort) && parsedPort >= 0 && parsedPort <= 65535
      ? parsedPort
      : DEFAULT_DESKTOP_PORT;

  const dataDir = flags.get('data-dir') ?? env.ADAO_DATA_DIR ?? undefined;
  const nick = flags.get('nick') ?? env.ADAO_NICK ?? undefined;

  return {
    profile,
    host,
    port,
    dataDir,
    nick,
    // Decisão aprovada pelo usuário: clicar no X encerra o servidor e fecha o app imediatamente
    quitOnClose: true,
  };
}

/**
 * Resolve diretórios graváveis para o runtime REA.
 * Em app empacotado (`isPackaged = true`), usa `userData` do SO para evitar escrita em Program Files/AppImage.
 * Em desenvolvimento (`isPackaged = false`), preserva `cwd` para compartilhar `.netterm-chat/` com `npm run webos-personal`.
 */
export function resolveDesktopRuntimePaths({
  isPackaged,
  appPath,
  userDataPath,
  cwd,
  customDataDir,
}) {
  const baseDataDir = customDataDir
    ? path.resolve(customDataDir)
    : isPackaged
      ? path.resolve(userDataPath)
      : path.resolve(cwd);

  const stateDir = path.join(baseDataDir, '.netterm-chat');
  const osStorageDir = path.join(stateDir, 'os-storage');

  return {
    publicDir: path.resolve(appPath, 'public'),
    downloadsDir: path.join(baseDataDir, 'downloads'),
    identityPath: path.join(stateDir, 'ui-identity.json'),
    historyPath: path.join(stateDir, 'ui-history.jsonl'),
    customAppsPath: path.join(stateDir, 'custom-apps.json'),
    emulatorSavesDir: path.join(stateDir, 'emulator-saves'),
    osStorageDir,
    browserDownloadsDir: path.join(osStorageDir, 'Downloads'),
    browserBookmarksPath: path.join(stateDir, 'browser-bookmarks.json'),
    sessionSnapshotsDir: path.join(stateDir, 'sessions'),
    homelabStorePath: path.join(stateDir, 'homelab.json'),
    assistantDir: path.join(stateDir, 'assistant'),
    ygoCacheDir: path.join(baseDataDir, 'data', 'ygo-cache'),
    ygoAssetsDir: path.join(baseDataDir, 'data', 'ygo-assets'),
  };
}

/**
 * Opções seguras da janela principal do Electron (contextIsolation ligado, nodeIntegration desligado).
 */
export function buildMainWindowOptions({ preloadPath, iconPath, profile }) {
  const titleSuffix = profile === 'business' ? ' [BUSINESS]' : '';
  return {
    title: `Adão — Web OS Pessoal${titleSuffix}`,
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#070b08',
    autoHideMenuBar: true,
    show: false,
    icon: iconPath,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  };
}

/**
 * Decide como tratar `window.open()` disparado pela UI do Adão:
 * - Mesma origem (`/pad`, `/emulator-frame`, etc.): abre em janela Electron auxiliar segura.
 * - URLs externas `http://` ou `https://` (ex.: YouTube Music / apps popup): abre no navegador padrão do SO.
 * - Qualquer outro esquema (`javascript:`, `file:`, etc.): bloqueado.
 */
export function evaluateWindowOpenPolicy(targetUrl, localOrigin) {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { action: 'deny', openExternal: false };
    }
    if (parsed.origin === localOrigin) {
      return { action: 'allow', openExternal: false };
    }
    return { action: 'deny', openExternal: true, url: parsed.toString() };
  } catch {
    return { action: 'deny', openExternal: false };
  }
}

/**
 * Constrói o template do menu da bandeja (Tray) enquanto o Adão estiver aberto,
 * facilitando copiar a URL Wi-Fi/LAN para o celular ou abrir o controle `/pad`.
 */
export function buildTrayMenuItems({ profile, address, onFocus, onCopyLanUrl, onOpenPad, onQuit }) {
  const lanUrl = address?.lanUrl ?? 'http://127.0.0.1:3000';
  const padUrl = `${lanUrl}/pad`;
  return [
    { label: `Adão Web OS (${String(profile).toUpperCase()})`, enabled: false },
    { label: `Wi-Fi / LAN: ${lanUrl}`, enabled: false },
    { type: 'separator' },
    { label: 'Abrir / Focar Adão', click: onFocus },
    { label: 'Copiar URL Wi-Fi (Celular)', click: () => onCopyLanUrl(lanUrl) },
    { label: `Abrir Controle /pad (${padUrl})`, click: () => onOpenPad(padUrl) },
    { type: 'separator' },
    { label: 'Sair do Adão', click: onQuit },
  ];
}

/**
 * Inicializa o runtime REA embutido dentro do processo principal do Electron.
 * Se a porta configurada (ex.: 3000) estiver ocupada (`EADDRINUSE`), tenta automaticamente porta efêmera (`0`).
 */
export async function bootEmbeddedRuntime({ createWebUiRuntime, launchOptions, paths }) {
  const startOnPort = async (portToTry) => {
    const runtime = await createWebUiRuntime({
      uiHost: launchOptions.host,
      uiPort: portToTry,
      profile: launchOptions.profile,
      nick: launchOptions.nick,
      publicDir: paths.publicDir,
      downloadsDir: paths.downloadsDir,
      identityPath: paths.identityPath,
      historyPath: paths.historyPath,
      customAppsPath: paths.customAppsPath,
      emulatorSavesDir: paths.emulatorSavesDir,
      osStorageDir: paths.osStorageDir,
      browserDownloadsDir: paths.browserDownloadsDir,
      browserBookmarksPath: paths.browserBookmarksPath,
      sessionSnapshotsDir: paths.sessionSnapshotsDir,
      homelabStorePath: paths.homelabStorePath,
      assistantDir: paths.assistantDir,
      ygoCacheDir: paths.ygoCacheDir,
      ygoAssetsDir: paths.ygoAssetsDir,
    });
    const address = await runtime.server.start();
    return { runtime, address };
  };

  try {
    return await startOnPort(launchOptions.port);
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : undefined;
    if (code === 'EADDRINUSE' && launchOptions.port !== 0) {
      return await startOnPort(0);
    }
    throw err;
  }
}

/**
 * Garante encerramento idempotente do servidor HTTP/SSE/TCP/CDP embutido ao fechar o app.
 */
export function createShutdownGuard(stopFn) {
  let promise = null;
  return () => {
    if (!promise) {
      promise = Promise.resolve()
        .then(() => stopFn())
        .catch(() => {});
    }
    return promise;
  };
}
