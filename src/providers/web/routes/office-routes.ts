/**
 * Roteador HTTP: Pacote Office interno (/api/office/export/* e /api/office/import/*).
 * Preserva 100% do contrato existente de importação/exportação .docx e .pdf sem alterar o codec.
 */

import {
  buildDocxBuffer,
  buildPdfBuffer,
  extractTextFromPdfBuffer,
  parseDocxBuffer,
} from '../../office/office-codec.js';
import { MAX_OS_STORAGE_FILE_BYTES } from '../../storage/os-storage-provider.js';
import { readJsonBody, readRawBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleOfficeRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/office/')) return false;

  if (method === 'POST' && pathname === '/api/office/export/docx') {
    const body = await readJsonBody<{
      title?: string;
      content?: string;
      paragraphs?: string[];
      savePath?: string;
    }>(req);
    const title = (body.title ?? 'Documento CyberOffice').trim().slice(0, 120);
    const paragraphs = Array.isArray(body.paragraphs)
      ? body.paragraphs.map(String)
      : String(body.content ?? '').split(/\r?\n/);
    const docxBuf = buildDocxBuffer({ title, paragraphs });

    if (body.savePath && ctx.osStorageProvider) {
      const saved = await ctx.osStorageProvider.writeFile(body.savePath, docxBuf);
      if (!saved.ok) {
        sendJson(res, 400, { ok: false, error: saved.error.message });
        return true;
      }
      sendJson(res, 201, { ok: true, entry: saved.value, sizeBytes: docxBuf.length });
      return true;
    }

    const safeFile = `${title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'documento'}.docx`;
    res.writeHead(200, {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Length': String(docxBuf.length),
      'Content-Disposition': `attachment; filename="${safeFile}"`,
      'Cache-Control': 'no-store',
    });
    res.end(docxBuf);
    return true;
  }

  if (method === 'POST' && pathname === '/api/office/import/docx') {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let buf: Buffer;
    if (contentType.includes('application/json')) {
      const body = await readJsonBody<{ dataB64?: string; storagePath?: string }>(req);
      if (body.storagePath && ctx.osStorageProvider) {
        const loaded = await ctx.osStorageProvider.readFile(body.storagePath);
        if (!loaded.ok) {
          sendJson(res, 404, { ok: false, error: loaded.error.message });
          return true;
        }
        buf = loaded.value.data;
      } else {
        buf = Buffer.from(body.dataB64 ?? '', 'base64');
      }
    } else {
      buf = await readRawBody(req, MAX_OS_STORAGE_FILE_BYTES);
    }
    const parsed = parseDocxBuffer(buf);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, ...parsed.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/office/export/pdf') {
    const body = await readJsonBody<{
      title?: string;
      content?: string;
      lines?: string[];
      savePath?: string;
    }>(req);
    const title = (body.title ?? 'Documento CyberOffice').trim().slice(0, 120);
    const lines = Array.isArray(body.lines)
      ? body.lines.map(String)
      : String(body.content ?? '').split(/\r?\n/);
    const pdfBuf = buildPdfBuffer({ title, lines });

    if (body.savePath && ctx.osStorageProvider) {
      const saved = await ctx.osStorageProvider.writeFile(body.savePath, pdfBuf);
      if (!saved.ok) {
        sendJson(res, 400, { ok: false, error: saved.error.message });
        return true;
      }
      sendJson(res, 201, { ok: true, entry: saved.value, sizeBytes: pdfBuf.length });
      return true;
    }

    const safeFile = `${title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'documento'}.pdf`;
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': String(pdfBuf.length),
      'Content-Disposition': `attachment; filename="${safeFile}"`,
      'Cache-Control': 'no-store',
    });
    res.end(pdfBuf);
    return true;
  }

  if (method === 'POST' && pathname === '/api/office/import/pdf') {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let buf: Buffer;
    if (contentType.includes('application/json')) {
      const body = await readJsonBody<{ dataB64?: string; storagePath?: string }>(req);
      if (body.storagePath && ctx.osStorageProvider) {
        const loaded = await ctx.osStorageProvider.readFile(body.storagePath);
        if (!loaded.ok) {
          sendJson(res, 404, { ok: false, error: loaded.error.message });
          return true;
        }
        buf = loaded.value.data;
      } else {
        buf = Buffer.from(body.dataB64 ?? '', 'base64');
      }
    } else {
      buf = await readRawBody(req, MAX_OS_STORAGE_FILE_BYTES);
    }
    const extracted = extractTextFromPdfBuffer(buf);
    if (!extracted.ok) {
      sendJson(res, 400, { ok: false, error: extracted.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, ...extracted.value });
    return true;
  }

  return false;
};
