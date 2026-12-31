/**
 * Roteador HTTP: Sessão Portável do Adão Web OS (/api/session/latest, /api/session/export, /api/session/import).
 */

import {
  parseExportSessionRequest,
  parseImportSessionRequest,
} from '../../../contracts/session-snapshot-contract.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleSessionRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/session/') || !ctx.sessionSnapshotProvider) return false;

  const provider = ctx.sessionSnapshotProvider;

  if (method === 'GET' && pathname === '/api/session/latest') {
    const [latest, snapshots] = await Promise.all([
      provider.getLatestDiskSummary(),
      provider.listSavedSnapshots(),
    ]);
    sendJson(res, 200, { ok: true, latest, snapshots });
    return true;
  }

  if (method === 'POST' && pathname === '/api/session/export') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseExportSessionRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const exported = await provider.exportSnapshot(parsed.value);
    if (!exported.ok) {
      sendJson(res, 500, { ok: false, error: exported.error.message });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      envelope: exported.value.envelope,
      summary: exported.value.summary,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/session/import') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseImportSessionRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const imported = await provider.importSnapshot(parsed.value);
    if (!imported.ok) {
      const status = imported.error.code === 'FILE_IO_ERROR' ? 404 : 400;
      sendJson(res, status, {
        ok: false,
        error: imported.error.message,
        code: imported.error.code,
      });
      return true;
    }
    const apps = ctx.appRegistry ? await ctx.appRegistry.listApps() : [];
    sendJson(res, 200, {
      ok: true,
      payload: imported.value.payload,
      summary: imported.value.summary,
      restored: imported.value.restored,
      apps,
    });
    return true;
  }

  return false;
};
