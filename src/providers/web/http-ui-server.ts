/**
 * Zero-dependency HTTP + SSE Web UI Provider (node:http).
 * Serves static assets from public/ and exposes JSON APIs + SSE event stream
 * backed directly by UiSessionController (REA hexagonal adapter).
 */

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import type {
  ConnectionStartRequest,
  UiSessionController,
} from '../../application/ui-session-controller.js';
import type { AsciiCharsetMode, UserProfile } from '../../domain/types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const MAX_API_BODY_BYTES = 16 * 1024 * 1024; // 16 MiB for encrypted file/image transfers

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_API_BODY_BYTES) {
        reject(new Error('Payload excedeu o limite maximo de 16 MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve((text ? JSON.parse(text) : {}) as T);
      } catch {
        reject(new Error('JSON invalido no corpo da requisicao'));
      }
    });
    req.on('error', reject);
  });
}

export class HttpUiServer {
  private readonly controller: UiSessionController;
  private readonly publicDir: string;
  private readonly host: string;
  private readonly port: number;
  private server: http.Server | null = null;
  private boundPort = 0;
  private readonly sseClients = new Set<http.ServerResponse>();
  private readonly onUiEvent: (event: unknown) => void;

  constructor(deps: {
    controller: UiSessionController;
    publicDir: string;
    host?: string;
    port?: number;
  }) {
    this.controller = deps.controller;
    this.publicDir = path.resolve(deps.publicDir);
    this.host = deps.host ?? '127.0.0.1';
    this.port = deps.port ?? 3000;

    this.onUiEvent = (event: unknown) => {
      const data = `data: ${JSON.stringify(event)}\n\n`;
      for (const client of this.sseClients) {
        if (!client.writableEnded) {
          client.write(data);
        }
      }
    };
  }

  get address(): { host: string; port: number; url: string } {
    const p = this.boundPort || this.port;
    return { host: this.host, port: p, url: `http://${this.host}:${p}` };
  }

  async start(): Promise<{ host: string; port: number; url: string }> {
    this.controller.on('ui-event', this.onUiEvent);

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      server.on('error', reject);
      server.listen(this.port, this.host, () => {
        const addr = server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.port;
        this.server = server;
        resolve(this.address);
      });
    });
  }

  async stop(): Promise<void> {
    this.controller.off('ui-event', this.onUiEvent);
    for (const res of this.sseClients) {
      if (!res.writableEnded) res.end();
    }
    this.sseClients.clear();
    await this.controller.disconnect(true);
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const urlObj = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = urlObj.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      // SSE live event stream
      if (method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(
          `data: ${JSON.stringify({ type: 'state_snapshot', snapshot: this.controller.getSnapshot() })}\n\n`,
        );
        this.sseClients.add(res);
        req.on('close', () => {
          this.sseClients.delete(res);
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, { ok: true, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/connect') {
        const body = await readJsonBody<ConnectionStartRequest>(req);
        const result = await this.controller.connect(body);
        if (!result.ok) {
          sendJson(res, 400, { ok: false, error: result.error.message, code: result.error.code });
          return;
        }
        sendJson(res, 200, { ok: true, snapshot: result.value });
        return;
      }

      if (method === 'POST' && pathname === '/api/disconnect') {
        const snapshot = await this.controller.disconnect();
        sendJson(res, 200, { ok: true, snapshot });
        return;
      }

      if (method === 'POST' && pathname === '/api/profile') {
        const body = await readJsonBody<Partial<UserProfile>>(req);
        const profile = this.controller.updateProfile(body);
        sendJson(res, 200, { ok: true, profile, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/command') {
        const body = await readJsonBody<{ input?: string }>(req);
        const resExec = await this.controller.executeInput(body.input ?? '');
        if (!resExec.ok) {
          sendJson(res, 400, { ok: false, error: resExec.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/crypto/verify') {
        const body = await readJsonBody<{ nick?: string }>(req);
        if (!body.nick) {
          sendJson(res, 400, { ok: false, error: 'Informe o nick do peer para verificar.' });
          return;
        }
        const verified = this.controller.verifyPeer(body.nick);
        if (!verified.ok) {
          sendJson(res, 400, { ok: false, error: verified.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, fingerprint: verified.value, snapshot: this.controller.getSnapshot() });
        return;
      }

      if (method === 'POST' && pathname === '/api/sticker/preview') {
        const body = await readJsonBody<{
          dataB64?: string;
          width?: number;
          mode?: AsciiCharsetMode;
        }>(req);
        if (!body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Imagem ausente para preview.' });
          return;
        }
        const preview = await this.controller.previewSticker({
          dataB64: body.dataB64,
          width: body.width,
          mode: body.mode,
        });
        if (!preview.ok) {
          sendJson(res, 400, { ok: false, error: preview.error.message });
          return;
        }
        sendJson(res, 200, { ok: true, sticker: preview.value });
        return;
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
          return;
        }
        const sent = await this.controller.sendSticker({
          fileName: body.fileName || 'figurinha.png',
          dataB64: body.dataB64,
          width: body.width,
          mode: body.mode,
          targetNick: body.targetNick,
        });
        if (!sent.ok) {
          sendJson(res, 400, { ok: false, error: sent.error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'POST' && pathname === '/api/file/send') {
        const body = await readJsonBody<{
          fileName?: string;
          dataB64?: string;
          targetNick?: string;
        }>(req);
        if (!body.fileName || !body.dataB64) {
          sendJson(res, 400, { ok: false, error: 'Arquivo ausente para transferencia.' });
          return;
        }
        const sent = await this.controller.sendFile({
          fileName: body.fileName,
          dataB64: body.dataB64,
          targetNick: body.targetNick,
        });
        if (!sent.ok) {
          sendJson(res, 400, { ok: false, error: sent.error.message });
          return;
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Static frontend assets (public/)
      if (method === 'GET') {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const resolved = path.resolve(this.publicDir, relPath);
        if (!resolved.startsWith(this.publicDir)) {
          sendJson(res, 403, { ok: false, error: 'Acesso negado' });
          return;
        }
        try {
          const data = await fs.readFile(resolved);
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
            'Cache-Control': 'no-cache',
          });
          res.end(data);
          return;
        } catch {
          sendJson(res, 404, { ok: false, error: 'Recurso nao encontrado' });
          return;
        }
      }

      sendJson(res, 405, { ok: false, error: 'Metodo nao permitido' });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro interno no servidor Web UI';
      sendJson(res, 500, { ok: false, error: msg });
    }
  }
}
