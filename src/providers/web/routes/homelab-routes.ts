/**
 * Roteador HTTP: Laboratório Doméstico / HomeLab (/api/homelab/*).
 */

import {
  parseAddHomelabCameraRequest,
  parseAddHomelabDeviceRequest,
  parseConfigureSidecarRequest,
  parseProbeHostRequest,
} from '../../../contracts/homelab-contract.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleHomelabRoutes: FeatureRouteHandler = async (
  req,
  res,
  _urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/homelab/') || !ctx.homelabProvider) return false;

  const homelab = ctx.homelabProvider;

  if (method === 'GET' && pathname === '/api/homelab/overview') {
    const overview = await homelab.getOverview();
    sendJson(res, 200, { ok: true, overview });
    return true;
  }

  if (method === 'POST' && pathname === '/api/homelab/discover') {
    const body = await readJsonBody<{ probeCommonPorts?: boolean }>(req).catch(() => ({
      probeCommonPorts: true,
    }));
    const result = await homelab.discoverLanDevices({
      probeCommonPorts: body?.probeCommonPorts !== false,
    });
    if (!result.ok) {
      sendJson(res, 500, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, overview: result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/homelab/devices') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAddHomelabDeviceRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const created = await homelab.addDevice(parsed.value);
    if (!created.ok) {
      sendJson(res, 400, { ok: false, error: created.error.message });
      return true;
    }
    const overview = await homelab.getOverview();
    sendJson(res, 200, { ok: true, device: created.value, overview });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/homelab/devices/')) {
    const id = decodeURIComponent(pathname.slice('/api/homelab/devices/'.length));
    const removed = await homelab.removeDevice(id);
    if (!removed.ok) {
      sendJson(res, 404, { ok: false, error: removed.error.message });
      return true;
    }
    const overview = await homelab.getOverview();
    sendJson(res, 200, { ok: true, overview });
    return true;
  }

  if (method === 'POST' && pathname === '/api/homelab/probe') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseProbeHostRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const probed = await homelab.probeHost(parsed.value);
    if (!probed.ok) {
      sendJson(res, 400, { ok: false, error: probed.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, probe: probed.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/homelab/cameras') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAddHomelabCameraRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const created = await homelab.addCamera(parsed.value);
    if (!created.ok) {
      sendJson(res, 400, { ok: false, error: created.error.message });
      return true;
    }
    const overview = await homelab.getOverview();
    sendJson(res, 200, { ok: true, camera: created.value, overview });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/homelab/cameras/')) {
    const id = decodeURIComponent(pathname.slice('/api/homelab/cameras/'.length));
    const removed = await homelab.removeCamera(id);
    if (!removed.ok) {
      sendJson(res, 404, { ok: false, error: removed.error.message });
      return true;
    }
    const overview = await homelab.getOverview();
    sendJson(res, 200, { ok: true, overview });
    return true;
  }

  if (method === 'GET' && pathname.startsWith('/api/homelab/cameras/') && pathname.endsWith('/snapshot')) {
    const id = decodeURIComponent(
      pathname.slice('/api/homelab/cameras/'.length, -'/snapshot'.length),
    );
    const snap = await homelab.getCameraSnapshot(id);
    if (!snap.ok) {
      const status = snap.error.code === 'VALIDATION_ERROR' ? 404 : 503;
      sendJson(res, status, { ok: false, error: snap.error.message, code: snap.error.code });
      return true;
    }
    res.writeHead(200, {
      'Content-Type': snap.value.contentType,
      'Content-Length': String(snap.value.buffer.length),
      'Cache-Control': 'no-store',
    });
    res.end(snap.value.buffer);
    return true;
  }

  if (method === 'GET' && pathname === '/api/homelab/sidecar') {
    const sidecar = await homelab.getSidecarStatus();
    sendJson(res, 200, { ok: true, sidecar });
    return true;
  }

  if (method === 'POST' && pathname === '/api/homelab/sidecar') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseConfigureSidecarRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const configured = await homelab.configureSidecar(parsed.value);
    if (!configured.ok) {
      sendJson(res, 400, { ok: false, error: configured.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, sidecar: configured.value });
    return true;
  }

  return false;
};
