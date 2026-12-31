/**
 * Roteador HTTP: Explorer / Storage local do OS (/api/storage/*).
 * Entrega e grava arquivos em binário puro sem qualquer criptografia ou conversão UTF-8 indevida.
 */

import { MAX_OS_STORAGE_FILE_BYTES } from '../../storage/os-storage-provider.js';
import {
  decodeUriHeader,
  readJsonBody,
  readRawBody,
  sendJson,
  type FeatureRouteHandler,
} from './router-context.js';

export const handleStorageRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/storage/') || !ctx.osStorageProvider) return false;

  const storage = ctx.osStorageProvider;

  if (method === 'GET' && pathname === '/api/storage/list') {
    const relPath = urlObj.searchParams.get('path') ?? '';
    const listed = await storage.listDirectory(relPath);
    if (!listed.ok) {
      sendJson(res, 400, { ok: false, error: listed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, ...listed.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/storage/mkdir') {
    const body = await readJsonBody<{ path?: string; name?: string }>(req);
    const created = await storage.createFolder(body.path ?? '', body.name ?? '');
    if (!created.ok) {
      sendJson(res, 400, { ok: false, error: created.error.message });
      return true;
    }
    sendJson(res, 201, { ok: true, entry: created.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/storage/rename') {
    const body = await readJsonBody<{ path?: string; newName?: string }>(req);
    const renamed = await storage.renameItem(body.path ?? '', body.newName ?? '');
    if (!renamed.ok) {
      sendJson(res, 400, { ok: false, error: renamed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, entry: renamed.value });
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/storage/item') {
    const relPath = urlObj.searchParams.get('path') ?? '';
    const deleted = await storage.deleteItem(relPath);
    if (!deleted.ok) {
      sendJson(res, 400, { ok: false, error: deleted.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'GET' && pathname === '/api/storage/file') {
    const relPath = urlObj.searchParams.get('path') ?? '';
    const loaded = await storage.readFile(relPath);
    if (!loaded.ok) {
      sendJson(res, 404, { ok: false, error: loaded.error.message });
      return true;
    }
    const inline = urlObj.searchParams.get('inline') === '1';
    const safeName = loaded.value.entry.name.replace(/["\\\r\n]/g, '_');
    res.writeHead(200, {
      'Content-Type': inline ? loaded.value.entry.mimeType : 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': String(loaded.value.data.length),
      'Content-Disposition': inline
        ? `inline; filename="${safeName}"`
        : `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(loaded.value.entry.name)}`,
      'Cache-Control': 'no-store',
    });
    res.end(loaded.value.data);
    return true;
  }

  if (method === 'POST' && pathname === '/api/storage/file') {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let relPath = '';
    let data: Buffer;
    if (contentType.includes('application/json')) {
      const body = await readJsonBody<{ path?: string; content?: string; encoding?: 'utf8' | 'base64' }>(req);
      relPath = body.path ?? '';
      const encoding = body.encoding === 'base64' ? 'base64' : 'utf8';
      data = Buffer.from(body.content ?? '', encoding);
    } else {
      data = await readRawBody(req, MAX_OS_STORAGE_FILE_BYTES);
      relPath = decodeUriHeader(req.headers['x-storage-path']) || urlObj.searchParams.get('path') || '';
    }
    const written = await storage.writeFile(relPath, data);
    if (!written.ok) {
      sendJson(res, 400, { ok: false, error: written.error.message });
      return true;
    }
    sendJson(res, 201, { ok: true, entry: written.value });
    return true;
  }

  return false;
};
