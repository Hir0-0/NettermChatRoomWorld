/**
 * Roteador HTTP/SSE: Jogos nativos LAN (/api/bomberman/*, /api/arcade/*),
 * Controle universal mobile (/pad, /bomberman-pad, /api/pad/*) e
 * Emuladores WebAssembly + Save States (/emulator-frame, /api/emulators/*).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  parseArcadeControlRequest,
  parseArcadeInputRequest,
  parseArcadeSelectRequest,
} from '../../../contracts/arcade-games-contract.js';
import {
  parseControlRequest,
  parseInputRequest,
  parseJoinRequest,
} from '../../../contracts/bomberman-contract.js';
import {
  parseSaveStateBinaryMeta,
  parseSaveStateJsonRequest,
  parseSlotNumber,
} from '../../../contracts/emulator-contract.js';
import { parsePadInputRequest, parsePadProfileRequest } from '../../../contracts/pad-contract.js';
import { MAX_SAVE_STATE_BYTES } from '../../../domain/emulator-types.js';
import {
  MAX_EMULATOR_ROM_BYTES,
  decodeUriHeader,
  readJsonBody,
  readRawBody,
  sendJson,
  type FeatureRouteHandler,
} from './router-context.js';

export const handleArcadeRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  // CyberBomb (Bomberman multiplayer LAN — REA HTTP/SSE)
  if (method === 'GET' && pathname === '/api/bomberman/state' && ctx.bombermanService) {
    sendJson(res, 200, { ok: true, state: ctx.bombermanService.getState() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/bomberman/join' && ctx.bombermanService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseJoinRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const joined = ctx.bombermanService.joinPlayer(parsed.value);
    if (!joined.ok) {
      sendJson(res, 400, { ok: false, error: joined.error.message });
      return true;
    }
    sendJson(res, 201, { ok: true, ...joined.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/bomberman/input' && ctx.bombermanService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseInputRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const applied = ctx.bombermanService.submitInput(parsed.value);
    if (!applied.ok) {
      sendJson(res, 400, { ok: false, error: applied.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'POST' && pathname === '/api/bomberman/control' && ctx.bombermanService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseControlRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const ctrl = ctx.bombermanService.handleControl(parsed.value);
    if (!ctrl.ok) {
      sendJson(res, 400, { ok: false, error: ctrl.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, state: ctrl.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/bomberman/stream' && ctx.bombermanService) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(
      `data: ${JSON.stringify({ type: 'bomberman_state', state: ctx.bombermanService.getState() })}\n\n`,
    );
    ctx.bombermanSseClients.add(res);
    req.on('close', () => {
      ctx.bombermanSseClients.delete(res);
    });
    return true;
  }

  // Controle universal mobile horizontal (/pad + /api/pad/*)
  if (method === 'GET' && pathname === '/api/pad/state' && ctx.padHubService) {
    sendJson(res, 200, { ok: true, profile: ctx.padHubService.getProfile() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/pad/profile' && ctx.padHubService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parsePadProfileRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const profile = ctx.padHubService.setProfile(parsed.value);
    sendJson(res, 200, { ok: true, profile });
    return true;
  }

  if (method === 'POST' && pathname === '/api/pad/input' && ctx.padHubService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parsePadInputRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const input = ctx.padHubService.publishInput(parsed.value);
    sendJson(res, 200, { ok: true, input });
    return true;
  }

  if (method === 'GET' && pathname === '/api/pad/stream' && ctx.padHubService) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(
      `data: ${JSON.stringify({ type: 'pad_profile', profile: ctx.padHubService.getProfile() })}\n\n`,
    );
    ctx.padSseClients.add(res);
    req.on('close', () => {
      ctx.padSseClients.delete(res);
    });
    return true;
  }

  if (method === 'GET' && (pathname === '/pad' || pathname === '/bomberman-pad')) {
    const universalPadPath = path.resolve(ctx.publicDir, 'os', 'pad.html');
    const legacyPadPath = path.resolve(ctx.publicDir, 'os', 'bomberman-pad.html');
    for (const candidate of [universalPadPath, legacyPadPath]) {
      try {
        const html = await fs.readFile(candidate);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        });
        res.end(html);
        return true;
      } catch {
        // Tenta fallback legado
      }
    }
    sendJson(res, 404, { ok: false, error: 'Pagina do controle mobile nao encontrada.' });
    return true;
  }

  // Emuladores WebAssembly (GBA / SNES / PS1) e Save States no servidor
  if (method === 'GET' && pathname === '/api/emulators/systems' && ctx.emulatorSaveStore) {
    let hasLocalEjs = false;
    try {
      await fs.access(path.resolve(ctx.publicDir, 'vendor', 'emulatorjs', 'loader.js'));
      hasLocalEjs = true;
    } catch {
      hasLocalEjs = false;
    }
    sendJson(res, 200, {
      ok: true,
      systems: ctx.emulatorSaveStore.listSystems(),
      loaderBase: hasLocalEjs ? '/vendor/emulatorjs/' : 'https://cdn.emulatorjs.org/stable/data/',
    });
    return true;
  }

  if (method === 'GET' && pathname === '/api/emulators/saves' && ctx.emulatorSaveStore) {
    const gameKey = urlObj.searchParams.get('gameKey') ?? undefined;
    const saves = await ctx.emulatorSaveStore.listSaveStates(gameKey);
    sendJson(res, 200, { ok: true, saves });
    return true;
  }

  if (method === 'POST' && pathname === '/api/emulators/saves' && ctx.emulatorSaveStore) {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    let parsed;
    if (contentType.includes('application/json')) {
      const body = await readJsonBody<unknown>(req);
      parsed = parseSaveStateJsonRequest(body);
    } else {
      const rawData = await readRawBody(req, MAX_SAVE_STATE_BYTES);
      parsed = parseSaveStateBinaryMeta({
        gameKey: decodeUriHeader(req.headers['x-game-key']) || urlObj.searchParams.get('gameKey') || '',
        system: decodeUriHeader(req.headers['x-system']) || urlObj.searchParams.get('system') || '',
        gameTitle:
          decodeUriHeader(req.headers['x-game-title']) || urlObj.searchParams.get('gameTitle') || '',
        slot: decodeUriHeader(req.headers['x-slot']) || urlObj.searchParams.get('slot') || '',
        data: rawData,
      });
    }
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const saved = await ctx.emulatorSaveStore.saveState(parsed.value);
    if (!saved.ok) {
      sendJson(res, 500, { ok: false, error: saved.error.message });
      return true;
    }
    const saves = await ctx.emulatorSaveStore.listSaveStates(saved.value.gameKey);
    sendJson(res, 201, { ok: true, save: saved.value, saves });
    return true;
  }

  if (
    (method === 'GET' || method === 'DELETE') &&
    pathname.startsWith('/api/emulators/saves/') &&
    ctx.emulatorSaveStore
  ) {
    const segments = pathname
      .slice('/api/emulators/saves/'.length)
      .split('/')
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));
    if (segments.length !== 2) {
      sendJson(res, 400, { ok: false, error: 'Use /api/emulators/saves/:gameKey/:slot' });
      return true;
    }
    const [gameKey, rawSlot] = segments;
    const slotParsed = parseSlotNumber(rawSlot);
    if (!slotParsed.ok) {
      sendJson(res, 400, { ok: false, error: slotParsed.error.message });
      return true;
    }

    if (method === 'GET') {
      const loaded = await ctx.emulatorSaveStore.loadSaveState(gameKey!, slotParsed.value);
      if (!loaded.ok) {
        sendJson(res, 404, { ok: false, error: loaded.error.message });
        return true;
      }
      if (urlObj.searchParams.get('raw') === '1') {
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(loaded.value.data.length),
          'Cache-Control': 'no-store',
        });
        res.end(loaded.value.data);
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        summary: loaded.value.summary,
        dataB64: loaded.value.data.toString('base64'),
      });
      return true;
    }

    const deleted = await ctx.emulatorSaveStore.deleteSaveState(gameKey!, slotParsed.value);
    if (!deleted.ok) {
      sendJson(res, 404, { ok: false, error: deleted.error.message });
      return true;
    }
    const saves = await ctx.emulatorSaveStore.listSaveStates(gameKey!);
    sendJson(res, 200, { ok: true, saves });
    return true;
  }

  // Sessão efêmera de ROM em RAM (preserva extensão exata e suporta HTTP Range 206)
  if (method === 'POST' && pathname === '/api/emulators/rom-session') {
    const rawRom = await readRawBody(req, MAX_EMULATOR_ROM_BYTES);
    if (rawRom.length === 0) {
      sendJson(res, 400, { ok: false, error: 'Arquivo de ROM vazio.' });
      return true;
    }
    const decodedName =
      decodeUriHeader(req.headers['x-rom-filename']) || urlObj.searchParams.get('name') || 'game.rom';
    const safeFileName =
      path
        .basename(decodedName)
        .replace(/[^a-zA-Z0-9._ -]+/g, '_')
        .trim()
        .slice(0, 120) || 'game.rom';
    const token = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    ctx.setActiveEmulatorRom({ token, fileName: safeFileName, data: rawRom });
    sendJson(res, 200, {
      ok: true,
      token,
      fileName: safeFileName,
      sizeBytes: rawRom.length,
      romUrl: `/api/emulators/rom-session/${encodeURIComponent(token)}/${encodeURIComponent(safeFileName)}`,
    });
    return true;
  }

  if (method === 'GET' && pathname.startsWith('/api/emulators/rom-session/')) {
    const parts = pathname.slice('/api/emulators/rom-session/'.length).split('/').filter(Boolean);
    const token = parts[0] ? decodeURIComponent(parts[0]) : '';
    const activeRom = ctx.getActiveEmulatorRom();
    if (!activeRom || activeRom.token !== token) {
      sendJson(res, 404, { ok: false, error: 'Sessao de ROM expirada. Selecione a ROM novamente.' });
      return true;
    }
    const buf = activeRom.data;
    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [startStr, endStr] = rangeHeader.slice('bytes='.length).split('-');
      const start = Math.max(0, Number.parseInt(startStr || '0', 10) || 0);
      const end = Math.min(
        buf.length - 1,
        endStr ? Number.parseInt(endStr, 10) || buf.length - 1 : buf.length - 1,
      );
      if (start <= end && start < buf.length) {
        const slice = buf.subarray(start, end + 1);
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream',
          'Content-Range': `bytes ${start}-${end}/${buf.length}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(slice.length),
          'Cache-Control': 'no-store',
        });
        res.end(slice);
        return true;
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
    });
    res.end(buf);
    return true;
  }

  if (method === 'GET' && pathname === '/emulator-frame') {
    const framePath = path.resolve(ctx.publicDir, 'os', 'emulator-frame.html');
    try {
      const html = await fs.readFile(framePath);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(html);
      return true;
    } catch {
      sendJson(res, 404, { ok: false, error: 'Player do emulador nao encontrado.' });
      return true;
    }
  }

  // Jogos nativos multiplayer/co-op da Etapa 5 (/api/arcade/*)
  if (method === 'GET' && pathname === '/api/arcade/catalog' && ctx.arcadeGamesService) {
    sendJson(res, 200, { ok: true, games: ctx.arcadeGamesService.listCatalog() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/arcade/state' && ctx.arcadeGamesService) {
    sendJson(res, 200, { ok: true, state: ctx.arcadeGamesService.getState() });
    return true;
  }

  if (method === 'POST' && pathname === '/api/arcade/select' && ctx.arcadeGamesService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseArcadeSelectRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const selected = ctx.arcadeGamesService.selectGame(parsed.value);
    if (!selected.ok) {
      sendJson(res, 400, { ok: false, error: selected.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, state: selected.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/arcade/control' && ctx.arcadeGamesService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseArcadeControlRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const ctrl = ctx.arcadeGamesService.handleControl(parsed.value);
    if (!ctrl.ok) {
      sendJson(res, 400, { ok: false, error: ctrl.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, state: ctrl.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/arcade/input' && ctx.arcadeGamesService) {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseArcadeInputRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    ctx.arcadeGamesService.submitInput(parsed.value);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'GET' && pathname === '/api/arcade/stream' && ctx.arcadeGamesService) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(
      `data: ${JSON.stringify({ type: 'arcade_state', state: ctx.arcadeGamesService.getState() })}\n\n`,
    );
    ctx.arcadeSseClients.add(res);
    req.on('close', () => {
      ctx.arcadeSseClients.delete(res);
    });
    return true;
  }

  return false;
};
