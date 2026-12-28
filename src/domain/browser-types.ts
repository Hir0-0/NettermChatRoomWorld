/**
 * Pure REA Domain types, privacy policies, and URL normalization for CyberBrowser
 * (Remote Headless Chromium via CDP with ephemeral in-memory contexts, proxy/VPN & tracker blocker).
 */

export const MAX_BROWSER_SESSIONS = 5;
export const DEFAULT_BROWSER_VIEWPORT = { width: 1200, height: 720 } as const;
export const DEFAULT_BROWSER_HOME_URL = 'https://duckduckgo.com/';

export type BrowserProxyMode = 'direct' | 'warp' | 'tor' | 'custom';

export const PROXY_PRESETS: Readonly<Record<'warp' | 'tor', string>> = {
  warp: 'socks5://127.0.0.1:40000',
  tor: 'socks5://127.0.0.1:9050',
};

export interface BrowserProxyStatus {
  readonly mode: BrowserProxyMode;
  readonly configuredProxyUrl: string | null;
  readonly effectiveProxyUrl: string | null;
  readonly proxyActive: boolean;
  readonly fallbackActive: boolean;
  readonly statusMessage: string;
  readonly exitIp: string;
}

export interface BrowserViewport {
  readonly width: number;
  readonly height: number;
}

export interface BrowserSessionSummary {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly trackerBlockEnabled: boolean;
  readonly userAgent: string;
  readonly viewport: BrowserViewport;
  readonly createdAt: string;
  readonly identityNonce: string;
}

export interface BrowserFrameSnapshot {
  readonly sessionId: string;
  readonly format: 'jpeg';
  readonly dataB64: string;
  readonly width: number;
  readonly height: number;
  readonly url: string;
  readonly title: string;
  readonly timestamp: number;
}

export interface BrowserBookmark {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly createdAt: string;
}

export interface BrowserDownloadItem {
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly updatedAt: string;
  readonly relativePath: string;
}

export interface BrowserEngineStatus {
  readonly available: boolean;
  readonly executablePath: string | null;
  readonly activeSessions: number;
  readonly maxSessions: number;
  readonly proxy: BrowserProxyStatus;
  readonly downloadsDir: string;
}

export type BrowserInputEvent =
  | { readonly kind: 'click'; readonly x: number; readonly y: number; readonly button?: 'left' | 'right' | 'middle'; readonly clickCount?: number }
  | { readonly kind: 'move'; readonly x: number; readonly y: number }
  | { readonly kind: 'wheel'; readonly x: number; readonly y: number; readonly deltaX: number; readonly deltaY: number }
  | { readonly kind: 'type'; readonly text: string }
  | { readonly kind: 'key'; readonly key: string; readonly code?: string; readonly modifiers?: number }
  | { readonly kind: 'resize'; readonly width: number; readonly height: number };

export type BrowserStreamEvent =
  | { readonly type: 'browser_frame'; readonly frame: BrowserFrameSnapshot }
  | { readonly type: 'browser_session'; readonly session: BrowserSessionSummary }
  | { readonly type: 'browser_download'; readonly download: BrowserDownloadItem };

/** Curated tracker, ad-network, and telemetry URL patterns blocked via CDP Network.setBlockedURLs */
export const TRACKER_BLOCK_PATTERNS: readonly string[] = [
  '*://*.google-analytics.com/*',
  '*://*.googletagmanager.com/*',
  '*://*.doubleclick.net/*',
  '*://*.googlesyndication.com/*',
  '*://*.googleadservices.com/*',
  '*://*.facebook.net/*',
  '*://connect.facebook.net/*',
  '*://*.hotjar.com/*',
  '*://*.mixpanel.com/*',
  '*://*.segment.io/*',
  '*://*.segment.com/*',
  '*://*.scorecardresearch.com/*',
  '*://*.quantserve.com/*',
  '*://*.adnxs.com/*',
  '*://*.criteo.com/*',
  '*://*.taboola.com/*',
  '*://*.outbrain.com/*',
  '*://*.clarity.ms/*',
  '*://*.sentry.io/*',
  '*://*.amplitude.com/*',
];

/** Privacy-hardened standard User-Agents rotated on "Nova Identidade" */
export const PRIVACY_USER_AGENTS: readonly string[] = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];

/**
 * Normalizes user input in the CyberBrowser address bar into a safe HTTP(S) URL.
 * Rejects file://, javascript:, chrome://, and data: schemes for safety.
 */
export function normalizeBrowserUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return DEFAULT_BROWSER_HOME_URL;
  if (trimmed === 'about:blank') return 'about:blank';

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('chrome:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return null;
  }

  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      return new URL(trimmed).toString();
    } catch {
      return null;
    }
  }

  // Hostname / IP with optional port (no spaces, contains dot or localhost)
  if (!/\s/.test(trimmed) && (trimmed.includes('.') || lower.startsWith('localhost'))) {
    const candidate = lower.startsWith('localhost') || /^127\./.test(trimmed)
      ? `http://${trimmed}`
      : `https://${trimmed}`;
    try {
      return new URL(candidate).toString();
    } catch {
      // Fall through to search
    }
  }

  // Treat plain words as a privacy search on DuckDuckGo
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

export function isValidProxyUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      (u.protocol === 'socks5:' ||
        u.protocol === 'socks4:' ||
        u.protocol === 'http:' ||
        u.protocol === 'https:') &&
      Boolean(u.hostname)
    );
  } catch {
    return false;
  }
}
