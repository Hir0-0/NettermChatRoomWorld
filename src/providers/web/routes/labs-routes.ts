/**
 * Roteador HTTP: Laboratórios de segurança e diagnóstico — Dead Drop (/api/deaddrop*),
 * Radar de Telemetria (/api/telemetry) e CifraChain PQC Sandbox (/api/sandbox/*).
 */

import type { CreateDeadDropRequest } from '../../../domain/deaddrop-types.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleLabsRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  // Dead Drop (cofre efêmero em RAM com autodestruição)
  if (method === 'GET' && pathname === '/api/deaddrop' && ctx.deadDropStore) {
    sendJson(res, 200, { ok: true, drops: ctx.deadDropStore.listSummaries() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/deaddrop' && ctx.deadDropStore) {
    const body = await readJsonBody<CreateDeadDropRequest>(req);
    const created = ctx.deadDropStore.create({
      ...body,
      senderNick: body.senderNick || ctx.controller.getSnapshot().profile.nick,
    });
    if (!created.ok) {
      sendJson(res, 400, { ok: false, error: created.error.message });
      return true;
    }
    sendJson(res, 201, {
      ok: true,
      drop: created.value,
      drops: ctx.deadDropStore.listSummaries(),
    });
    return true;
  }

  if (
    method === 'POST' &&
    pathname.startsWith('/api/deaddrop/') &&
    pathname.endsWith('/claim') &&
    ctx.deadDropStore
  ) {
    const dropId = decodeURIComponent(pathname.slice('/api/deaddrop/'.length, -'/claim'.length));
    const claimed = ctx.deadDropStore.claim(dropId);
    if (!claimed.ok) {
      sendJson(res, 404, { ok: false, error: claimed.error.message });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      claimed: claimed.value,
      drops: ctx.deadDropStore.listSummaries(),
    });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/deaddrop/') && ctx.deadDropStore) {
    const dropId = decodeURIComponent(pathname.slice('/api/deaddrop/'.length));
    const destroyed = ctx.deadDropStore.destroy(dropId);
    if (!destroyed.ok) {
      sendJson(res, 404, { ok: false, error: destroyed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, drops: ctx.deadDropStore.listSummaries() });
    return true;
  }

  // Radar de Telemetria do OS
  if (method === 'GET' && pathname === '/api/telemetry' && ctx.telemetryProvider) {
    const telemetry = ctx.telemetryProvider.buildSnapshot({
      uiSnapshot: ctx.controller.getSnapshot(),
      activeDeadDrops: ctx.deadDropStore ? ctx.deadDropStore.countActive() : 0,
    });
    sendJson(res, 200, { ok: true, telemetry });
    return true;
  }

  // Laboratório CifraChain PQC Sandbox (isolado da sessão principal)
  if (method === 'POST' && pathname === '/api/sandbox/keygen' && ctx.sandboxProvider) {
    const keyInfo = ctx.sandboxProvider.createSandboxKeypair();
    sendJson(res, 200, { ok: true, keyInfo });
    return true;
  }

  if (method === 'POST' && pathname === '/api/sandbox/seal' && ctx.sandboxProvider) {
    const body = await readJsonBody<{ sandboxId?: string; plaintext?: string }>(req);
    const sealed = ctx.sandboxProvider.sealText({
      sandboxId: body.sandboxId ?? '',
      plaintext: body.plaintext ?? '',
    });
    if (!sealed.ok) {
      sendJson(res, 400, { ok: false, error: sealed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, sealed: sealed.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/sandbox/open' && ctx.sandboxProvider) {
    const body = await readJsonBody<{
      sandboxId?: string;
      envelopeB64?: string;
      signatureB64?: string;
    }>(req);
    const opened = ctx.sandboxProvider.openText({
      sandboxId: body.sandboxId ?? '',
      envelopeB64: body.envelopeB64 ?? '',
      signatureB64: body.signatureB64 ?? '',
    });
    if (!opened.ok) {
      sendJson(res, 400, { ok: false, error: opened.error.message, code: opened.error.code });
      return true;
    }
    sendJson(res, 200, { ok: true, opened: opened.value });
    return true;
  }

  return false;
};
