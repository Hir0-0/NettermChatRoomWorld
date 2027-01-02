/**
 * Roteador HTTP: DUEL DECK // ROGUELITE — Etapas 1 e 3.
 *
 * Rotas Etapa 1 (Catálogo YGOProDeck, Cache de Imagens e Assets Locais):
 *  - GET  /api/ygo/cards
 *  - GET  /api/ygo/cards/:id
 *  - GET  /api/ygo/card-image/:id
 *  - GET  /api/ygo/assets
 *  - GET  /api/ygo/assets/:category/:fileName
 *  - GET  /api/ygo/stats
 *
 * Rotas Etapa 3 (Camada Roguelike, Boosters, Loja, Santuário, Deckbuilder e Duelo):
 *  - GET  /api/ygo/catalog
 *  - GET  /api/ygo/profile
 *  - GET  /api/ygo/run
 *  - POST /api/ygo/run/start
 *  - POST /api/ygo/run/abandon
 *  - POST /api/ygo/run/node
 *  - POST /api/ygo/run/booster
 *  - POST /api/ygo/run/shop
 *  - POST /api/ygo/run/shrine
 *  - POST /api/ygo/run/reward
 *  - PUT  /api/ygo/run/deck  (também aceita POST)
 *  - GET  /api/ygo/duel/state
 *  - POST /api/ygo/duel/action
 *  - POST /api/ygo/duel/free
 */

import type { YgoDuelAction } from '../../../application/ygo/ygo-duel-engine.js';
import type { YgoAiDifficulty, YgoAiTheme } from '../../../application/ygo/ygo-ai-service.js';
import {
  parseYgoAssetRequest,
  parseYgoCardIdParam,
  parseYgoCardSearchQuery,
} from '../../../contracts/ygo-contract.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleYgoRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/ygo/')) return false;

  /* ================= ETAPA 1: CATÁLOGO, CACHE E ASSETS ================= */
  const db = ctx.ygoDatabase;
  if (db) {
    if (method === 'GET' && pathname === '/api/ygo/stats') {
      const stats = await db.getDatabaseStats();
      sendJson(res, 200, { ok: true, stats });
      return true;
    }

    if (method === 'GET' && pathname === '/api/ygo/cards') {
      const parsed = parseYgoCardSearchQuery(urlObj.searchParams);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error.message });
        return true;
      }
      const result = await db.searchCards(parsed.value);
      if (!result.ok) {
        sendJson(res, 500, { ok: false, error: result.error.message });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        cards: result.value.cards,
        total: result.value.total,
        source: result.value.source,
        cachedTotal: result.value.cachedTotal,
      });
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/ygo/cards/')) {
      const rawId = decodeURIComponent(pathname.slice('/api/ygo/cards/'.length));
      const parsedId = parseYgoCardIdParam(rawId);
      if (!parsedId.ok) {
        sendJson(res, 400, { ok: false, error: parsedId.error.message });
        return true;
      }
      const cardRes = await db.getCardById(parsedId.value);
      if (!cardRes.ok) {
        sendJson(res, 404, { ok: false, error: cardRes.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, card: cardRes.value });
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/ygo/card-image/')) {
      const rawId = decodeURIComponent(pathname.slice('/api/ygo/card-image/'.length));
      const parsedId = parseYgoCardIdParam(rawId);
      if (!parsedId.ok) {
        sendJson(res, 400, { ok: false, error: parsedId.error.message });
        return true;
      }
      const imgRes = await db.getCardImage(parsedId.value);
      if (!imgRes.ok) {
        const status = imgRes.error.code === 'VALIDATION_ERROR' ? 400 : 502;
        sendJson(res, status, { ok: false, error: imgRes.error.message });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': imgRes.value.contentType,
        'Content-Length': String(imgRes.value.buffer.length),
        'Cache-Control': 'public, max-age=86400',
        'X-YGO-Cache': imgRes.value.fromCache ? 'HIT' : 'MISS',
      });
      res.end(imgRes.value.buffer);
      return true;
    }

    if (method === 'GET' && pathname === '/api/ygo/assets') {
      const assets = await db.listLocalAssets();
      sendJson(res, 200, { ok: true, assets });
      return true;
    }

    if (method === 'GET' && pathname.startsWith('/api/ygo/assets/')) {
      const rest = pathname.slice('/api/ygo/assets/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx === -1) {
        sendJson(res, 400, { ok: false, error: 'Informe /api/ygo/assets/<categoria>/<arquivo>.' });
        return true;
      }
      const rawCat = decodeURIComponent(rest.slice(0, slashIdx));
      const rawFile = decodeURIComponent(rest.slice(slashIdx + 1));
      const parsed = parseYgoAssetRequest(rawCat, rawFile);
      if (!parsed.ok) {
        sendJson(res, 400, { ok: false, error: parsed.error.message });
        return true;
      }
      const fileRes = await db.readLocalAsset(parsed.value.category, parsed.value.fileName);
      if (!fileRes.ok) {
        const status = fileRes.error.code === 'FILE_IO_ERROR' ? 404 : 400;
        sendJson(res, status, { ok: false, error: fileRes.error.message });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': fileRes.value.contentType,
        'Content-Length': String(fileRes.value.buffer.length),
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(fileRes.value.buffer);
      return true;
    }
  }

  /* ================= ETAPA 3: ROGUELIKE, BOOSTERS, DECKBUILDER & DUELO ================= */
  const game = ctx.ygoRoguelikeService;
  if (!game) return false;

  if (method === 'GET' && pathname === '/api/ygo/catalog') {
    sendJson(res, 200, { ok: true, catalog: game.getCatalog() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/ygo/profile') {
    const profile = await game.getProfile();
    sendJson(res, 200, { ok: true, profile });
    return true;
  }

  if (method === 'GET' && pathname === '/api/ygo/run') {
    const run = await game.getActiveRun();
    const duel = await game.getActiveDuel();
    sendJson(res, 200, { ok: true, run, duel });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/start') {
    const body = await readJsonBody<{
      starterId?: string;
      deckMinSize?: 20 | 40;
      seed?: string;
    }>(req);
    const result = await game.startRun({
      starterId: typeof body.starterId === 'string' ? body.starterId : 'dragons_wrath',
      deckMinSize: body.deckMinSize === 40 ? 40 : 20,
      ...(typeof body.seed === 'string' ? { seed: body.seed } : {}),
    });
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, run: result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/abandon') {
    const result = await game.abandonRun();
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, profile: result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/node') {
    const body = await readJsonBody<{ nodeId?: string }>(req);
    if (!body.nodeId || typeof body.nodeId !== 'string') {
      sendJson(res, 400, { ok: false, error: 'Informe nodeId para avançar no mapa.' });
      return true;
    }
    const result = await game.selectMapNode(body.nodeId);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, run: result.value.run, duel: result.value.duel ?? null });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/booster') {
    const body = await readJsonBody<{
      packId?: string;
      source?: 'auto' | 'draft' | 'reward' | 'shop' | 'collection';
      autoAddToDeck?: boolean;
    }>(req);
    const result = await game.openBooster({
      packId: typeof body.packId === 'string' ? body.packId : 'legend_of_cyberdeck',
      source: body.source ?? 'auto',
      ...(typeof body.autoAddToDeck === 'boolean' ? { autoAddToDeck: body.autoAddToDeck } : {}),
    });
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, result: result.value.result, run: result.value.run });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/shop') {
    const body = await readJsonBody<Record<string, unknown>>(req);
    const action = body.action;
    let payload: Parameters<typeof game.shopAction>[0];
    if (action === 'buy_card' && typeof body.offerId === 'string') {
      payload = { action: 'buy_card', offerId: body.offerId };
    } else if (action === 'buy_pack' && typeof body.packId === 'string') {
      payload = {
        action: 'buy_pack',
        packId: body.packId,
        ...(typeof body.autoAddToDeck === 'boolean' ? { autoAddToDeck: body.autoAddToDeck } : {}),
      };
    } else if (action === 'remove_card' && typeof body.cardId === 'number') {
      payload = { action: 'remove_card', cardId: body.cardId };
    } else if (action === 'leave') {
      payload = { action: 'leave' };
    } else {
      sendJson(res, 400, { ok: false, error: 'Ação de loja inválida.' });
      return true;
    }

    const result = await game.shopAction(payload);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      run: result.value.run,
      boosterResult: result.value.boosterResult ?? null,
    });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/shrine') {
    const body = await readJsonBody<Record<string, unknown>>(req);
    let payload: Parameters<typeof game.shrineAction>[0];
    if (body.action === 'heal') {
      payload = { action: 'heal' };
    } else if (body.action === 'foil' && typeof body.cardId === 'number') {
      payload = { action: 'foil', cardId: body.cardId };
    } else if (body.action === 'duplicate' && typeof body.cardId === 'number') {
      payload = { action: 'duplicate', cardId: body.cardId };
    } else {
      sendJson(res, 400, { ok: false, error: 'Ação de Santuário inválida (use heal, foil ou duplicate).' });
      return true;
    }

    const result = await game.shrineAction(payload);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, run: result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/run/reward') {
    const body = await readJsonBody<{
      cardId?: number;
      relicId?: string;
      openBooster?: boolean;
      skip?: boolean;
    }>(req);
    const result = await game.claimReward(body);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      run: result.value.run,
      boosterResult: result.value.boosterResult ?? null,
    });
    return true;
  }

  if ((method === 'PUT' || method === 'POST') && pathname === '/api/ygo/run/deck') {
    const body = await readJsonBody<{
      deckCardIds?: number[];
      extraDeckCardIds?: number[];
      deckMinSize?: 20 | 40;
    }>(req);
    const deckCardIds = Array.isArray(body.deckCardIds)
      ? body.deckCardIds.filter((n): n is number => typeof n === 'number')
      : [];
    const extraDeckCardIds = Array.isArray(body.extraDeckCardIds)
      ? body.extraDeckCardIds.filter((n): n is number => typeof n === 'number')
      : [];
    const result = await game.updateRunDeck({
      deckCardIds,
      extraDeckCardIds,
      ...(body.deckMinSize === 20 || body.deckMinSize === 40 ? { deckMinSize: body.deckMinSize } : {}),
    });
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, run: result.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/ygo/duel/state') {
    const duel = await game.getActiveDuel();
    sendJson(res, 200, { ok: true, duel });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/duel/action') {
    const body = await readJsonBody<YgoDuelAction>(req);
    if (!body || typeof body.type !== 'string') {
      sendJson(res, 400, { ok: false, error: 'Ação de duelo inválida.' });
      return true;
    }
    const action: YgoDuelAction = {
      ...body,
      side: body.side === 'ai' ? 'ai' : 'player',
    };
    const result = await game.dispatchDuelAction(action);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, duel: result.value.duel, run: result.value.run });
    return true;
  }

  if (method === 'POST' && pathname === '/api/ygo/duel/free') {
    const body = await readJsonBody<{
      playerDeckIds?: number[];
      playerExtraDeckIds?: number[];
      opponentTheme?: YgoAiTheme;
      difficulty?: YgoAiDifficulty;
      playerName?: string;
      relicIds?: string[];
    }>(req);
    const result = await game.startFreeDuel({
      playerDeckIds: Array.isArray(body.playerDeckIds) ? body.playerDeckIds : [],
      playerExtraDeckIds: Array.isArray(body.playerExtraDeckIds) ? body.playerExtraDeckIds : [],
      opponentTheme: body.opponentTheme ?? 'Dragon',
      difficulty: body.difficulty ?? 'Duelist',
      playerName: body.playerName,
      relicIds: Array.isArray(body.relicIds) ? body.relicIds : [],
    });
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, duel: result.value });
    return true;
  }

  return false;
};
