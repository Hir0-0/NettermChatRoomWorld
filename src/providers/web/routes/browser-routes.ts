/**
 * Roteador HTTP/SSE: CyberBrowser — Chromium headless remoto via CDP (/api/browser/*),
 * incluindo proxy/VPN, favoritos internos, downloads binários puros e streaming de frames.
 */

import {
  parseBookmarkCreateRequest,
  parseBrowserInputRequest,
  parseCreateSessionRequest,
  parseDomainAllowlistRequest,
  parseNavigateRequest,
  parseProxyConfigRequest,
} from '../../../contracts/browser-contract.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleBrowserRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/browser/') || !ctx.browserProvider) return false;

  const provider = ctx.browserProvider;

  if (method === 'GET' && pathname === '/api/browser/status') {
    const [bookmarks, downloads] = await Promise.all([
      provider.listBookmarks(),
      provider.listDownloads(),
    ]);
    sendJson(res, 200, {
      ok: true,
      status: provider.getStatus(),
      sessions: provider.listSessions(),
      bookmarks,
      downloads,
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/browser/sessions') {
    sendJson(res, 200, {
      ok: true,
      sessions: provider.listSessions(),
      status: provider.getStatus(),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/browser/sessions') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseCreateSessionRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const created = await provider.createSession(parsed.value);
    if (!created.ok) {
      const code = created.error.code === 'VALIDATION_ERROR' ? 400 : 503;
      sendJson(res, code, { ok: false, error: created.error.message });
      return true;
    }
    sendJson(res, 201, {
      ok: true,
      session: created.value,
      sessions: provider.listSessions(),
      status: provider.getStatus(),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/browser/proxy') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseProxyConfigRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const configured = await provider.configureProxy(parsed.value);
    if (!configured.ok) {
      sendJson(res, 400, { ok: false, error: configured.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, proxy: configured.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/browser/exit-ip') {
    const proxy = await provider.refreshExitIp();
    sendJson(res, 200, { ok: true, proxy });
    return true;
  }

  if (method === 'GET' && pathname === '/api/browser/bookmarks') {
    const bookmarks = await provider.listBookmarks();
    sendJson(res, 200, { ok: true, bookmarks });
    return true;
  }

  if (method === 'POST' && pathname === '/api/browser/bookmarks') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseBookmarkCreateRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const added = await provider.addBookmark(parsed.value);
    if (!added.ok) {
      sendJson(res, 400, { ok: false, error: added.error.message });
      return true;
    }
    const bookmarks = await provider.listBookmarks();
    sendJson(res, 201, { ok: true, bookmark: added.value, bookmarks });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/browser/bookmarks/')) {
    const bmId = decodeURIComponent(pathname.slice('/api/browser/bookmarks/'.length));
    const removed = await provider.removeBookmark(bmId);
    if (!removed.ok) {
      sendJson(res, 404, { ok: false, error: removed.error.message });
      return true;
    }
    const bookmarks = await provider.listBookmarks();
    sendJson(res, 200, { ok: true, bookmarks });
    return true;
  }

  if (method === 'GET' && pathname === '/api/browser/downloads') {
    const downloads = await provider.listDownloads();
    sendJson(res, 200, { ok: true, downloads });
    return true;
  }

  if (method === 'GET' && pathname.startsWith('/api/browser/downloads/')) {
    const fileName = decodeURIComponent(pathname.slice('/api/browser/downloads/'.length));
    const found = await provider.getDownloadFile(fileName);
    if (!found.ok) {
      sendJson(res, 404, { ok: false, error: found.error.message });
      return true;
    }
    const safeName = found.value.fileName.replace(/["\\\r\n]/g, '_');
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': String(found.value.data.length),
      'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(found.value.fileName)}`,
      'Cache-Control': 'no-store',
    });
    res.end(found.value.data);
    return true;
  }

  if (pathname.startsWith('/api/browser/sessions/')) {
    const rest = pathname.slice('/api/browser/sessions/'.length).split('/').filter(Boolean);
    const sessionId = decodeURIComponent(rest[0] ?? '');
    const sub = rest[1] ?? '';

    if (method === 'DELETE' && !sub) {
      const closed = await provider.closeSession(sessionId);
      if (!closed.ok) {
        sendJson(res, 404, { ok: false, error: closed.error.message });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        sessions: provider.listSessions(),
        status: provider.getStatus(),
      });
      return true;
    }

    if (method === 'POST' && sub === 'navigate') {
      const body = await readJsonBody<unknown>(req);
      const parsed = parseNavigateRequest(body);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error.message });
        return true;
      }
      const nav = await provider.navigate(sessionId, parsed.value);
      if (!nav.ok) {
        sendJson(res, 400, { ok: false, error: nav.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, session: nav.value });
      return true;
    }

    if (method === 'POST' && (sub === 'back' || sub === 'forward' || sub === 'reload')) {
      const op =
        sub === 'back'
          ? await provider.goBack(sessionId)
          : sub === 'forward'
            ? await provider.goForward(sessionId)
            : await provider.reload(sessionId);
      if (!op.ok) {
        sendJson(res, 400, { ok: false, error: op.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, session: op.value });
      return true;
    }

    if (method === 'POST' && sub === 'blocker') {
      const body = await readJsonBody<{ enabled?: boolean }>(req);
      const toggled = await provider.toggleTrackerBlocker(sessionId, body.enabled);
      if (!toggled.ok) {
        sendJson(res, 400, { ok: false, error: toggled.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, session: toggled.value });
      return true;
    }

    if (method === 'POST' && sub === 'fingerprint') {
      const body = await readJsonBody<{ enabled?: boolean }>(req);
      const toggled = await provider.toggleAntiFingerprint(sessionId, body.enabled);
      if (!toggled.ok) {
        sendJson(res, 400, { ok: false, error: toggled.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, session: toggled.value });
      return true;
    }

    if (method === 'POST' && sub === 'allowlist') {
      const body = await readJsonBody<unknown>(req);
      const parsed = parseDomainAllowlistRequest(body);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error.message });
        return true;
      }
      const updated = await provider.toggleDomainException(sessionId, parsed.value);
      if (!updated.ok) {
        sendJson(res, 400, { ok: false, error: updated.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, session: updated.value });
      return true;
    }

    if (method === 'POST' && sub === 'new-identity') {
      const fresh = await provider.newIdentity(sessionId);
      if (!fresh.ok) {
        sendJson(res, 400, { ok: false, error: fresh.error.message });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        session: fresh.value,
        sessions: provider.listSessions(),
      });
      return true;
    }

    if (method === 'POST' && sub === 'input') {
      const body = await readJsonBody<unknown>(req);
      const parsed = parseBrowserInputRequest(body);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error.message });
        return true;
      }
      const applied = await provider.dispatchInput(sessionId, parsed.value);
      if (!applied.ok) {
        sendJson(res, 400, { ok: false, error: applied.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, frame: applied.value });
      return true;
    }

    if (method === 'GET' && sub === 'frame') {
      const frame = await provider.captureFrame(sessionId);
      if (!frame.ok) {
        sendJson(res, 404, { ok: false, error: frame.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, frame: frame.value });
      return true;
    }

    if (method === 'GET' && sub === 'stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      let closed = false;
      let busy = false;

      const pushFrame = async () => {
        if (closed || busy || res.writableEnded) return;
        busy = true;
        try {
          const snap = await provider.captureFrame(sessionId);
          if (snap.ok && !closed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ type: 'browser_frame', frame: snap.value })}\n\n`);
          }
        } finally {
          busy = false;
        }
      };

      const unsub = provider.subscribe((ev) => {
        if (closed || res.writableEnded) return;
        if (ev.type === 'browser_frame' && ev.frame.sessionId === sessionId) {
          res.write(`data: ${JSON.stringify(ev)}\n\n`);
        } else if (ev.type === 'browser_session' && ev.session.id === sessionId) {
          res.write(`data: ${JSON.stringify(ev)}\n\n`);
        } else if (ev.type === 'browser_download') {
          res.write(`data: ${JSON.stringify(ev)}\n\n`);
        }
      });

      void pushFrame();
      const frameTimer = setInterval(() => {
        void pushFrame();
      }, 420);
      frameTimer.unref();

      req.on('close', () => {
        closed = true;
        clearInterval(frameTimer);
        unsub();
      });
      return true;
    }
  }

  return false;
};
