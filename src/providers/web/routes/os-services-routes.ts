/**
 * Roteador HTTP: Serviços nativos do OS — App Registry (/api/apps*), Clima Open-Meteo (/api/weather),
 * GitHub Explorer por sessão (/api/github/*) e Agregador RSS (/api/rss*).
 */

import type { InstallAppRequest } from '../../apps/app-registry.js';
import type { RssCategoryId } from '../../rss/rss-feed-provider.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleOsServicesRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  // App Registry (Etapa 1 + perfis personal/business)
  if (method === 'GET' && pathname === '/api/apps' && ctx.appRegistry) {
    const apps = await ctx.appRegistry.listApps();
    sendJson(res, 200, { ok: true, profile: ctx.appRegistry.getProfile(), apps });
    return true;
  }

  if (method === 'POST' && pathname === '/api/apps' && ctx.appRegistry) {
    const body = await readJsonBody<InstallAppRequest>(req);
    const installed = await ctx.appRegistry.installApp(body);
    if (!installed.ok) {
      sendJson(res, 400, { ok: false, error: installed.error.message });
      return true;
    }
    const apps = await ctx.appRegistry.listApps();
    sendJson(res, 201, { ok: true, app: installed.value, apps });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/apps/') && ctx.appRegistry) {
    const appId = decodeURIComponent(pathname.slice('/api/apps/'.length));
    const removed = await ctx.appRegistry.removeApp(appId);
    if (!removed.ok) {
      sendJson(res, 404, { ok: false, error: removed.error.message });
      return true;
    }
    const apps = await ctx.appRegistry.listApps();
    sendJson(res, 200, { ok: true, apps });
    return true;
  }

  // Monitor Climático Open-Meteo + presets de simulação
  if (method === 'GET' && pathname === '/api/weather' && ctx.weatherProvider) {
    const preset = urlObj.searchParams.get('preset');
    if (
      preset === 'sunny' ||
      preset === 'rain' ||
      preset === 'storm' ||
      preset === 'cold' ||
      preset === 'night'
    ) {
      const weather = ctx.weatherProvider.getSimulationPreset(preset);
      sendJson(res, 200, { ok: true, weather });
      return true;
    }

    const latRaw = urlObj.searchParams.get('lat');
    const lonRaw = urlObj.searchParams.get('lon');
    if (latRaw && lonRaw) {
      const lat = Number.parseFloat(latRaw);
      const lon = Number.parseFloat(lonRaw);
      const label = urlObj.searchParams.get('label') ?? `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
      const resWeather = await ctx.weatherProvider.fetchByCoords(lat, lon, label);
      if (!resWeather.ok) {
        sendJson(res, 502, { ok: false, error: resWeather.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, weather: resWeather.value });
      return true;
    }

    const city = urlObj.searchParams.get('city') ?? 'Sao Paulo';
    const resWeather = await ctx.weatherProvider.fetchByCity(city);
    if (!resWeather.ok) {
      sendJson(res, 502, { ok: false, error: resWeather.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, weather: resWeather.value });
    return true;
  }

  // GitHub Explorer sem estado (PAT lido apenas do cabeçalho X-GitHub-Token, nunca persistido)
  if (method === 'GET' && pathname === '/api/github/repos' && ctx.githubProvider) {
    const tokenHeader = req.headers['x-github-token'];
    const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
    const username = urlObj.searchParams.get('username') ?? undefined;
    const resRepos = await ctx.githubProvider.listRepos({ username, token });
    if (!resRepos.ok) {
      sendJson(res, 400, { ok: false, error: resRepos.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, repos: resRepos.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/github/contents' && ctx.githubProvider) {
    const tokenHeader = req.headers['x-github-token'];
    const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
    const owner = urlObj.searchParams.get('owner') ?? '';
    const repo = urlObj.searchParams.get('repo') ?? '';
    const dirPath = urlObj.searchParams.get('path') ?? '';
    const resDir = await ctx.githubProvider.listDirectory({
      owner,
      repo,
      path: dirPath,
      token,
    });
    if (!resDir.ok) {
      sendJson(res, 400, { ok: false, error: resDir.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, items: resDir.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/github/file' && ctx.githubProvider) {
    const tokenHeader = req.headers['x-github-token'];
    const token = typeof tokenHeader === 'string' ? tokenHeader : undefined;
    const owner = urlObj.searchParams.get('owner') ?? '';
    const repo = urlObj.searchParams.get('repo') ?? '';
    const filePath = urlObj.searchParams.get('path') ?? '';
    const widthRaw = urlObj.searchParams.get('width');
    const asciiWidth = widthRaw ? Number.parseInt(widthRaw, 10) : undefined;
    const resFile = await ctx.githubProvider.readFilePreview({
      owner,
      repo,
      path: filePath,
      token,
      asciiWidth: asciiWidth && Number.isFinite(asciiWidth) ? asciiWidth : undefined,
    });
    if (!resFile.ok) {
      sendJson(res, 400, { ok: false, error: resFile.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, preview: resFile.value });
    return true;
  }

  // Agregador RSS / Atom
  if (method === 'GET' && pathname === '/api/rss/catalog' && ctx.rssProvider) {
    sendJson(res, 200, { ok: true, feeds: ctx.rssProvider.getCatalog() });
    return true;
  }

  if (method === 'GET' && pathname === '/api/rss' && ctx.rssProvider) {
    const customUrl = urlObj.searchParams.get('url');
    if (customUrl) {
      const resFeed = await ctx.rssProvider.fetchFeedUrl(customUrl, undefined, 'custom', 18);
      if (!resFeed.ok) {
        sendJson(res, 502, { ok: false, error: resFeed.error.message });
        return true;
      }
      sendJson(res, 200, { ok: true, items: resFeed.value });
      return true;
    }

    const catRaw = (urlObj.searchParams.get('category') ?? 'tech').toLowerCase();
    const category: RssCategoryId = catRaw === 'games' || catRaw === 'science' ? catRaw : 'tech';
    const resCat = await ctx.rssProvider.fetchCategory(category);
    if (!resCat.ok) {
      sendJson(res, 502, { ok: false, error: resCat.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, category, items: resCat.value });
    return true;
  }

  return false;
};
