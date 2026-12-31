/**
 * REA Boundary Contracts & Validators for CyberBrowser HTTP/SSE API.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  DEFAULT_BROWSER_HOME_URL,
  DEFAULT_BROWSER_VIEWPORT,
  PROXY_PRESETS,
  isValidProxyUrl,
  normalizeBrowserUrl,
  type BrowserInputEvent,
  type BrowserProxyMode,
  type BrowserViewport,
} from '../domain/browser-types.js';

export interface CreateBrowserSessionRequest {
  readonly url: string;
  readonly trackerBlockEnabled: boolean;
  readonly antiFingerprintEnabled: boolean;
  readonly viewport: BrowserViewport;
}

export interface ConfigureProxyRequest {
  readonly mode: BrowserProxyMode;
  readonly proxyUrl?: string;
  readonly killSwitchEnabled?: boolean;
}

export interface CreateBookmarkRequest {
  readonly title: string;
  readonly url: string;
}

export function parseCreateSessionRequest(
  raw: unknown,
): Result<CreateBrowserSessionRequest, DomainError> {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawUrl = typeof obj.url === 'string' && obj.url.trim() ? obj.url : DEFAULT_BROWSER_HOME_URL;
  const normalized = normalizeBrowserUrl(rawUrl);
  if (!normalized) {
    return err(domainError('VALIDATION_ERROR', 'URL bloqueada ou invalida para o CyberBrowser.'));
  }

  const trackerBlockEnabled =
    typeof obj.trackerBlockEnabled === 'boolean' ? obj.trackerBlockEnabled : true;
  const antiFingerprintEnabled =
    typeof obj.antiFingerprintEnabled === 'boolean' ? obj.antiFingerprintEnabled : true;
  const width =
    typeof obj.width === 'number' && Number.isFinite(obj.width)
      ? Math.max(480, Math.min(1920, Math.round(obj.width)))
      : DEFAULT_BROWSER_VIEWPORT.width;
  const height =
    typeof obj.height === 'number' && Number.isFinite(obj.height)
      ? Math.max(320, Math.min(1200, Math.round(obj.height)))
      : DEFAULT_BROWSER_VIEWPORT.height;

  return ok({
    url: normalized,
    trackerBlockEnabled,
    antiFingerprintEnabled,
    viewport: { width, height },
  });
}

export function parseNavigateRequest(raw: unknown): Result<string, DomainError> {
  const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rawUrl = typeof obj.url === 'string' ? obj.url : '';
  const normalized = normalizeBrowserUrl(rawUrl);
  if (!normalized) {
    return err(domainError('VALIDATION_ERROR', 'URL invalida ou protocolo nao permitido.'));
  }
  return ok(normalized);
}

export function parseBrowserInputRequest(raw: unknown): Result<BrowserInputEvent, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Evento de entrada invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const kind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : '';

  if (kind === 'click' || kind === 'move') {
    const x = Number(obj.x);
    const y = Number(obj.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return err(domainError('VALIDATION_ERROR', 'Coordenadas x/y invalidas.'));
    }
    if (kind === 'move') {
      return ok({ kind: 'move', x: Math.round(x), y: Math.round(y) });
    }
    const button =
      obj.button === 'right' || obj.button === 'middle' ? obj.button : 'left';
    const clickCount = obj.clickCount === 2 ? 2 : 1;
    return ok({ kind: 'click', x: Math.round(x), y: Math.round(y), button, clickCount });
  }

  if (kind === 'wheel') {
    const x = Number(obj.x) || 0;
    const y = Number(obj.y) || 0;
    const deltaX = Number(obj.deltaX) || 0;
    const deltaY = Number(obj.deltaY) || 0;
    return ok({
      kind: 'wheel',
      x: Math.round(x),
      y: Math.round(y),
      deltaX: Math.round(deltaX),
      deltaY: Math.round(deltaY),
    });
  }

  if (kind === 'type') {
    const text = typeof obj.text === 'string' ? obj.text.slice(0, 512) : '';
    if (!text) return err(domainError('VALIDATION_ERROR', 'Texto ausente para digitacao.'));
    return ok({ kind: 'type', text });
  }

  if (kind === 'key') {
    const key = typeof obj.key === 'string' ? obj.key.slice(0, 32) : '';
    if (!key) return err(domainError('VALIDATION_ERROR', 'Tecla ausente.'));
    const code = typeof obj.code === 'string' ? obj.code.slice(0, 32) : undefined;
    const modifiers = typeof obj.modifiers === 'number' ? obj.modifiers : 0;
    return ok({ kind: 'key', key, code, modifiers });
  }

  if (kind === 'resize') {
    const width = Math.max(480, Math.min(1920, Math.round(Number(obj.width) || DEFAULT_BROWSER_VIEWPORT.width)));
    const height = Math.max(320, Math.min(1200, Math.round(Number(obj.height) || DEFAULT_BROWSER_VIEWPORT.height)));
    return ok({ kind: 'resize', width, height });
  }

  return err(domainError('VALIDATION_ERROR', `Tipo de input nao suportado: ${kind}`));
}

export function parseProxyConfigRequest(raw: unknown): Result<ConfigureProxyRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Configuracao de proxy invalida.'));
  }
  const obj = raw as Record<string, unknown>;
  const rawMode = typeof obj.mode === 'string' ? obj.mode.trim().toLowerCase() : 'direct';
  if (
    rawMode !== 'direct' &&
    rawMode !== 'wireguard' &&
    rawMode !== 'warp' &&
    rawMode !== 'tor' &&
    rawMode !== 'custom'
  ) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Modo de proxy invalido. Use direct, wireguard, warp, tor ou custom.',
      ),
    );
  }
  const mode = rawMode as BrowserProxyMode;
  const killSwitchEnabled =
    typeof obj.killSwitchEnabled === 'boolean' ? obj.killSwitchEnabled : undefined;

  if (mode === 'direct') {
    return ok({ mode: 'direct', killSwitchEnabled: false });
  }
  if (mode === 'wireguard' || mode === 'warp' || mode === 'tor') {
    const url =
      typeof obj.proxyUrl === 'string' && obj.proxyUrl.trim()
        ? obj.proxyUrl.trim()
        : PROXY_PRESETS[mode];
    if (!isValidProxyUrl(url)) {
      return err(domainError('VALIDATION_ERROR', 'URL de proxy invalida.'));
    }
    return ok({ mode, proxyUrl: url, killSwitchEnabled });
  }

  const customUrl = typeof obj.proxyUrl === 'string' ? obj.proxyUrl.trim() : '';
  if (!customUrl || !isValidProxyUrl(customUrl)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Informe uma URL de proxy valida (ex.: socks5://127.0.0.1:40000 ou http://host:porta).',
      ),
    );
  }
  return ok({ mode: 'custom', proxyUrl: customUrl, killSwitchEnabled });
}

export function parseDomainAllowlistRequest(raw: unknown): Result<string, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Dominio invalido para excecao temporaria.'));
  }
  const obj = raw as Record<string, unknown>;
  const rawDom = typeof obj.domain === 'string' ? obj.domain.trim().toLowerCase() : '';
  const cleaned = rawDom
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.split(':')[0]
    ?.replace(/^www\./, '')
    .trim();
  if (!cleaned || !/^[a-z0-9.-]{2,120}$/.test(cleaned) || !cleaned.includes('.')) {
    return err(domainError('VALIDATION_ERROR', 'Informe um dominio valido (ex.: exemplo.com).'));
  }
  return ok(cleaned);
}

export function parseBookmarkCreateRequest(
  raw: unknown,
): Result<CreateBookmarkRequest, DomainError> {
  if (typeof raw !== 'object' || raw === null) {
    return err(domainError('VALIDATION_ERROR', 'Favorito invalido.'));
  }
  const obj = raw as Record<string, unknown>;
  const normalized = normalizeBrowserUrl(typeof obj.url === 'string' ? obj.url : '');
  if (!normalized || normalized === 'about:blank') {
    return err(domainError('VALIDATION_ERROR', 'Informe uma URL HTTP/HTTPS valida para favoritar.'));
  }
  const title =
    typeof obj.title === 'string' && obj.title.trim()
      ? obj.title.trim().slice(0, 64)
      : normalized.replace(/^https?:\/\//, '').slice(0, 48);
  return ok({ title, url: normalized });
}
