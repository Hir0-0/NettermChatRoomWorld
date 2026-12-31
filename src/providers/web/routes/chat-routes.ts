/**
 * Roteador HTTP: Comms TCP/P2P CifraChain (/api/state, /api/connect, /api/disconnect,
 * /api/profile, /api/command, /api/crypto/verify, /api/sticker/*, /api/file/send).
 */

import type { ConnectionStartRequest } from '../../../application/ui-session-controller.js';
import type { AsciiCharsetMode, UserProfile } from '../../../domain/types.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleChatRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  if (method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, { ok: true, snapshot: ctx.controller.getSnapshot() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/connect') {
    const body = await readJsonBody<ConnectionStartRequest>(req);
    const result = await ctx.controller.connect(body);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message, code: result.error.code });
      return true;
    }
    sendJson(res, 200, { ok: true, snapshot: result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/disconnect') {
    const snapshot = await ctx.controller.disconnect();
    sendJson(res, 200, { ok: true, snapshot });
    return true;
  }

  if (method === 'POST' && pathname === '/api/profile') {
    const body = await readJsonBody<Partial<UserProfile>>(req);
    const profile = ctx.controller.updateProfile(body);
    sendJson(res, 200, { ok: true, profile, snapshot: ctx.controller.getSnapshot() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/command') {
    const body = await readJsonBody<{ input?: string }>(req);
    const resExec = await ctx.controller.executeInput(body.input ?? '');
    if (!resExec.ok) {
      sendJson(res, 400, { ok: false, error: resExec.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, snapshot: ctx.controller.getSnapshot() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/crypto/verify') {
    const body = await readJsonBody<{ nick?: string }>(req);
    if (!body.nick) {
      sendJson(res, 400, { ok: false, error: 'Informe o nick do peer para verificar.' });
      return true;
    }
    const verified = ctx.controller.verifyPeer(body.nick);
    if (!verified.ok) {
      sendJson(res, 400, { ok: false, error: verified.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, fingerprint: verified.value, snapshot: ctx.controller.getSnapshot() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/sticker/preview') {
    const body = await readJsonBody<{
      dataB64?: string;
      width?: number;
      mode?: AsciiCharsetMode;
    }>(req);
    if (!body.dataB64) {
      sendJson(res, 400, { ok: false, error: 'Imagem ausente para preview.' });
      return true;
    }
    const preview = await ctx.controller.previewSticker({
      dataB64: body.dataB64,
      width: body.width,
      mode: body.mode,
    });
    if (!preview.ok) {
      sendJson(res, 400, { ok: false, error: preview.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, sticker: preview.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/sticker/send') {
    const body = await readJsonBody<{
      fileName?: string;
      dataB64?: string;
      width?: number;
      mode?: AsciiCharsetMode;
      targetNick?: string;
    }>(req);
    if (!body.dataB64) {
      sendJson(res, 400, { ok: false, error: 'Imagem ausente para envio.' });
      return true;
    }
    const sent = await ctx.controller.sendSticker({
      fileName: body.fileName || 'figurinha.png',
      dataB64: body.dataB64,
      width: body.width,
      mode: body.mode,
      targetNick: body.targetNick,
    });
    if (!sent.ok) {
      sendJson(res, 400, { ok: false, error: sent.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/file/send') {
    const body = await readJsonBody<{
      fileName?: string;
      dataB64?: string;
      targetNick?: string;
    }>(req);
    if (!body.fileName || !body.dataB64) {
      sendJson(res, 400, { ok: false, error: 'Arquivo ausente para transferencia.' });
      return true;
    }
    const sent = await ctx.controller.sendFile({
      fileName: body.fileName,
      dataB64: body.dataB64,
      targetNick: body.targetNick,
    });
    if (!sent.ok) {
      sendJson(res, 400, { ok: false, error: sent.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
};
