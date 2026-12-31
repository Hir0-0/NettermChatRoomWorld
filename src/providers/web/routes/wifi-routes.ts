/**
 * Roteador HTTP/SSE: Eventos ao vivo (/api/events), descoberta LAN/QR (/api/network/lan)
 * e Wi-Fi Bridge multi-dispositivo PC <-> Celular (/api/wifi/*).
 */

import type { AsciiCharsetMode } from '../../../domain/types.js';
import { MAX_WIFI_FILE_BYTES, type WifiEcoSimAction } from '../../../domain/wifi-bridge-types.js';
import { buildLanDiscoverySnapshot } from '../../network/lan-discovery.js';
import { generateQrCodeSvg } from '../../network/qr-generator.js';
import {
  decodeUriHeader,
  readJsonBody,
  readRawBody,
  sendJson,
  type FeatureRouteHandler,
} from './router-context.js';

export const handleWifiRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  // Stream SSE principal do Adão Web OS (Comms + Wi-Fi Bridge + EcoSim)
  if (method === 'GET' && pathname === '/api/events') {
    const clientIdParam = urlObj.searchParams.get('clientId') ?? '';
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(
      `data: ${JSON.stringify({ type: 'state_snapshot', snapshot: ctx.controller.getSnapshot() })}\n\n`,
    );
    res.write(
      `data: ${JSON.stringify({
        type: 'wifi_state',
        peers: ctx.wifiBridge.listPeers(),
        messages: ctx.wifiBridge.listMessages(),
        files: ctx.wifiBridge.listFiles(),
        ecosimSync: ctx.wifiBridge.getLatestEcoSimSync(),
      })}\n\n`,
    );
    ctx.sseClients.add(res);
    req.on('close', () => {
      ctx.sseClients.delete(res);
      if (clientIdParam) {
        ctx.wifiBridge.removePeer(clientIdParam);
        ctx.broadcastSse({
          type: 'wifi_peers',
          peers: ctx.wifiBridge.listPeers(),
        });
      }
    });
    return true;
  }

  // Auto-descoberta LAN/Wi-Fi + QR Code SVG local
  if (method === 'GET' && pathname === '/api/network/lan') {
    const selectedIp = urlObj.searchParams.get('ip') ?? undefined;
    const rawSuffix = (urlObj.searchParams.get('path') ?? '').trim();
    const safeSuffix =
      rawSuffix.startsWith('/') && !rawSuffix.includes('..') && /^\/[a-zA-Z0-9/_-]*$/.test(rawSuffix)
        ? rawSuffix
        : '';
    const lan = buildLanDiscoverySnapshot({
      bindHost: ctx.host,
      port: ctx.getPort(),
      selectedIp,
    });
    const targetUrl = `${lan.lanUrl}${safeSuffix}`;
    const qrSvg = generateQrCodeSvg(targetUrl);
    sendJson(res, 200, {
      ok: true,
      ...lan,
      targetUrl,
      qrSvg,
    });
    return true;
  }

  if (!pathname.startsWith('/api/wifi/')) return false;

  if (method === 'GET' && pathname === '/api/wifi/state') {
    sendJson(res, 200, {
      ok: true,
      peers: ctx.wifiBridge.listPeers(),
      messages: ctx.wifiBridge.listMessages(),
      files: ctx.wifiBridge.listFiles(),
      ecosimSync: ctx.wifiBridge.getLatestEcoSimSync(),
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/wifi/presence') {
    const body = await readJsonBody<{
      clientId?: string;
      nick?: string;
      avatar?: string;
      color?: string;
      badge?: string;
      deviceType?: string;
    }>(req);
    const peer = ctx.wifiBridge.registerPeer({
      clientId: body.clientId ?? '',
      nick: body.nick,
      avatar: body.avatar,
      color: body.color,
      badge: body.badge,
      deviceType: body.deviceType,
    });
    const peers = ctx.wifiBridge.listPeers();
    ctx.broadcastSse({ type: 'wifi_peers', peers });
    sendJson(res, 200, { ok: true, peer, peers });
    return true;
  }

  if (method === 'POST' && pathname === '/api/wifi/chat') {
    const body = await readJsonBody<{
      clientId?: string;
      senderNick?: string;
      senderAvatar?: string;
      senderColor?: string;
      senderBadge?: string;
      deviceType?: string;
      body?: string;
    }>(req);
    const added = ctx.wifiBridge.addChatMessage({
      clientId: body.clientId ?? '',
      senderNick: body.senderNick,
      senderAvatar: body.senderAvatar,
      senderColor: body.senderColor,
      senderBadge: body.senderBadge,
      deviceType: body.deviceType,
      body: body.body ?? '',
    });
    if (!added.ok) {
      sendJson(res, 400, { ok: false, error: added.error.message });
      return true;
    }
    ctx.broadcastSse({
      type: 'wifi_chat',
      message: added.value,
      peers: ctx.wifiBridge.listPeers(),
    });
    sendJson(res, 200, { ok: true, message: added.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/wifi/sticker') {
    const body = await readJsonBody<{
      clientId?: string;
      senderNick?: string;
      senderAvatar?: string;
      senderColor?: string;
      senderBadge?: string;
      deviceType?: string;
      fileName?: string;
      dataB64?: string;
      width?: number;
      mode?: AsciiCharsetMode;
    }>(req);
    if (!body.dataB64) {
      sendJson(res, 400, { ok: false, error: 'Imagem ausente para figurinha Wi-Fi.' });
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
    const peer = ctx.wifiBridge.registerPeer({
      clientId: body.clientId ?? '',
      nick: body.senderNick,
      avatar: body.senderAvatar,
      color: body.senderColor,
      badge: body.senderBadge,
      deviceType: body.deviceType,
    });
    const payload = {
      type: 'wifi_sticker',
      clientId: peer.clientId,
      senderNick: peer.nick,
      senderAvatar: peer.avatar,
      senderColor: peer.color,
      senderBadge: peer.badge,
      fileName: body.fileName || 'figurinha.png',
      width: preview.value.width,
      height: preview.value.height,
      rows: preview.value.rows,
      plainText: preview.value.plainText,
      encrypted: false,
      timestamp: new Date().toISOString(),
    };
    ctx.broadcastSse(payload);
    sendJson(res, 200, { ok: true, sticker: payload });
    return true;
  }

  // Sincronização em tempo real do EcoSim entre PC e Celular
  if (method === 'POST' && pathname === '/api/wifi/ecosim/action') {
    const body = await readJsonBody<Partial<WifiEcoSimAction>>(req);
    const recorded = ctx.wifiBridge.recordEcoSimAction(body);
    if (!recorded.ok) {
      sendJson(res, 400, { ok: false, error: recorded.error.message });
      return true;
    }
    ctx.broadcastSse({
      type: 'ecosim_event',
      event: recorded.value,
    });
    sendJson(res, 200, { ok: true, event: recorded.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/wifi/files') {
    sendJson(res, 200, { ok: true, files: ctx.wifiBridge.listFiles() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/wifi/files') {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let added;

    if (contentType.includes('application/json')) {
      const body = await readJsonBody<{
        fileName?: string;
        mimeType?: string;
        dataB64?: string;
        senderNick?: string;
        senderClientId?: string;
        deviceType?: string;
      }>(req);
      added = ctx.wifiBridge.addFile({
        fileName: body.fileName ?? '',
        mimeType: body.mimeType,
        dataB64: body.dataB64 ?? '',
        senderNick: body.senderNick,
        senderClientId: body.senderClientId,
        deviceType: body.deviceType,
      });
    } else {
      // Upload binário puro até 25 MiB (zero overhead base64, ideal para celular)
      const rawData = await readRawBody(req, MAX_WIFI_FILE_BYTES);
      const fileName =
        decodeUriHeader(req.headers['x-file-name']) ||
        urlObj.searchParams.get('name') ||
        `arquivo_${Date.now()}.bin`;
      const mimeType =
        decodeUriHeader(req.headers['x-file-mime']) ||
        (contentType && !contentType.startsWith('text/plain') ? contentType.split(';')[0] : undefined);
      const senderNick = decodeUriHeader(req.headers['x-sender-nick']) || undefined;
      const senderClientId = decodeUriHeader(req.headers['x-client-id']) || undefined;
      const deviceType = decodeUriHeader(req.headers['x-device-type']) || undefined;

      added = ctx.wifiBridge.addFileBuffer({
        fileName,
        mimeType,
        data: rawData,
        senderNick,
        senderClientId,
        deviceType,
      });
    }

    if (!added.ok) {
      sendJson(res, 400, { ok: false, error: added.error.message });
      return true;
    }
    ctx.broadcastSse({
      type: 'wifi_file',
      file: added.value,
      files: ctx.wifiBridge.listFiles(),
    });
    sendJson(res, 201, { ok: true, file: added.value, files: ctx.wifiBridge.listFiles() });
    return true;
  }

  // Suporta tanto GET /api/wifi/files/:id quanto /api/wifi/files/:id/download
  if (method === 'GET' && pathname.startsWith('/api/wifi/files/')) {
    const rest = pathname.slice('/api/wifi/files/'.length);
    const rawId = rest.endsWith('/download') ? rest.slice(0, -'/download'.length) : rest;
    const fileId = decodeURIComponent(rawId);
    if (!fileId || fileId.includes('/')) {
      sendJson(res, 404, { ok: false, error: 'Arquivo Wi-Fi nao encontrado.' });
      return true;
    }
    const found = ctx.wifiBridge.getFileForDownload(fileId);
    if (!found.ok) {
      sendJson(res, 404, { ok: false, error: found.error.message });
      return true;
    }
    const inlinePreview = urlObj.searchParams.get('inline') === '1' && found.value.summary.isImage;
    const safeAsciiName = found.value.summary.fileName.replace(/["\\\r\n]/g, '_');
    const disposition = inlinePreview
      ? `inline; filename="${safeAsciiName}"`
      : `attachment; filename="${safeAsciiName}"; filename*=UTF-8''${encodeURIComponent(found.value.summary.fileName)}`;
    res.writeHead(200, {
      'Content-Type': found.value.summary.mimeType || 'application/octet-stream',
      'Content-Length': String(found.value.data.length),
      'Content-Disposition': disposition,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    res.end(found.value.data);
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/wifi/files/')) {
    const fileId = decodeURIComponent(pathname.slice('/api/wifi/files/'.length));
    const removed = ctx.wifiBridge.removeFile(fileId);
    if (!removed.ok) {
      sendJson(res, 404, { ok: false, error: removed.error.message });
      return true;
    }
    const files = ctx.wifiBridge.listFiles();
    ctx.broadcastSse({ type: 'wifi_files_updated', files });
    sendJson(res, 200, { ok: true, files });
    return true;
  }

  return false;
};
