import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import {
  detectCameraProtocol,
  guessDeviceKind,
  isPrivateOrLocalHost,
  parseArpTable,
  parseDefaultGateway,
} from '../src/domain/homelab-types.js';

const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

describe('Etapa 8 — Laboratório Doméstico (HomeLab: LAN, Roteador, Câmeras IP e Sidecar Python)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function startMockServer(
    handler: http.RequestListener,
  ): Promise<{ port: number; url: string }> {
    const srv = http.createServer(handler);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const port = (srv.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((resolve) => srv.close(() => resolve())));
    return { port, url: `http://127.0.0.1:${port}` };
  }

  it('valida regras puras de domínio (escopo LAN, parsers ARP/Gateway Linux & Windows e classificação)', () => {
    // Escopo LAN/privado permitido vs internet pública bloqueada
    expect(isPrivateOrLocalHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrLocalHost('10.0.0.5')).toBe(true);
    expect(isPrivateOrLocalHost('172.16.0.9')).toBe(true);
    expect(isPrivateOrLocalHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalHost('100.64.10.2')).toBe(true);
    expect(isPrivateOrLocalHost('25.10.20.30')).toBe(true);
    expect(isPrivateOrLocalHost('nas.local')).toBe(true);
    expect(isPrivateOrLocalHost('8.8.8.8')).toBe(false);
    expect(isPrivateOrLocalHost('example.com')).toBe(false);

    // Parser ARP Linux (/proc/net/arp) + Windows (arp -a)
    const linuxArp = [
      'IP address       HW type     Flags       HW address            Mask     Device',
      '192.168.1.1      0x1         0x2         aa:bb:cc:dd:ee:01     *        wlan0',
      '192.168.1.42     0x1         0x2         11:22:33:44:55:66     *        wlan0',
      '192.168.1.99     0x1         0x0         00:00:00:00:00:00     *        wlan0',
    ].join('\n');
    const parsedLinux = parseArpTable(linuxArp);
    expect(parsedLinux).toEqual([
      { ip: '192.168.1.1', mac: 'aa:bb:cc:dd:ee:01', iface: 'wlan0' },
      { ip: '192.168.1.42', mac: '11:22:33:44:55:66', iface: 'wlan0' },
    ]);

    const winArp = [
      'Interface: 192.168.0.15 --- 0x6',
      '  192.168.0.1           aa-bb-cc-11-22-33     dynamic',
      '  192.168.0.255         ff-ff-ff-ff-ff-ff     static',
    ].join('\n');
    expect(parseArpTable(winArp)).toEqual([{ ip: '192.168.0.1', mac: 'aa:bb:cc:11:22:33', iface: undefined }]);

    // Parser Gateway (/proc/net/route hex little-endian, ip route, Windows route print)
    const procRoute = [
      'Iface\tDestination\tGateway\tFlags\tRefCnt\tUse\tMetric\tMask',
      'wlan0\t00000000\t0101A8C0\t0003\t0\t0\t600\t00000000',
    ].join('\n');
    expect(parseDefaultGateway(procRoute)).toEqual({ gatewayIp: '192.168.1.1', iface: 'wlan0' });
    expect(parseDefaultGateway('default via 10.0.0.1 dev eth0 proto dhcp')).toEqual({
      gatewayIp: '10.0.0.1',
      iface: 'eth0',
    });
    expect(parseDefaultGateway('0.0.0.0          0.0.0.0      192.168.15.1     192.168.15.10     25')).toEqual({
      gatewayIp: '192.168.15.1',
      iface: null,
    });

    // Protocolo de câmera e classificação
    expect(detectCameraProtocol('rtsp://192.168.1.50:554/stream1')).toBe('rtsp');
    expect(detectCameraProtocol('http://192.168.1.50/mjpeg')).toBe('mjpeg');
    expect(detectCameraProtocol('http://192.168.1.50/snapshot.jpg')).toBe('snapshot-http');
    expect(detectCameraProtocol('ftp://192.168.1.50/cam')).toBeNull();
    expect(guessDeviceKind({ openPorts: [554, 80] })).toBe('camera');
    expect(guessDeviceKind({ isGateway: true })).toBe('router');
    expect(guessDeviceKind({ openPorts: [22, 3000] })).toBe('server');
  });

  it('executa probe TCP real na LAN, persiste dispositivos/câmeras e bloqueia hosts públicos (anti-SSRF)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-homelab-dev-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Mock de um notebook/serviço local respondendo em porta TCP efêmera
    const mockHost = await startMockServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });

    const homelabStorePath = path.join(tmpDir, 'homelab.json');
    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      homelabStorePath,
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Bloqueia cadastro e probe em host público
    const badDev = await fetch(`${addr.url}/api/homelab/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Externo', host: '8.8.8.8', kind: 'server' }),
    });
    expect(badDev.status).toBe(400);

    const badProbe = await fetch(`${addr.url}/api/homelab/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: 'example.com', ports: [80] }),
    });
    expect(badProbe.status).toBe(400);

    // 2. Cadastra dispositivo local e valida detecção online via TCP
    const addRes = await fetch(`${addr.url}/api/homelab/devices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Notebook Dev',
        host: '127.0.0.1',
        kind: 'notebook',
        port: mockHost.port,
      }),
    });
    expect(addRes.status).toBe(200);
    const addJson = (await addRes.json()) as {
      ok: boolean;
      device: { id: string; status: string; openPorts: number[]; latencyMs: number | null };
    };
    expect(addJson.ok).toBe(true);
    expect(addJson.device.status).toBe('online');
    expect(addJson.device.openPorts).toContain(mockHost.port);
    expect(addJson.device.latencyMs).not.toBeNull();

    // 3. Probe TCP direto via API
    const probeRes = await fetch(`${addr.url}/api/homelab/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host: '127.0.0.1', ports: [mockHost.port], timeoutMs: 500 }),
    });
    expect(probeRes.status).toBe(200);
    const probeJson = (await probeRes.json()) as {
      ok: boolean;
      probe: { reachable: boolean; openPorts: number[] };
    };
    expect(probeJson.ok).toBe(true);
    expect(probeJson.probe.reachable).toBe(true);
    expect(probeJson.probe.openPorts).toEqual([mockHost.port]);

    // 4. Persistência em disco confirmada em novo runtime
    const runtime2 = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl2'),
      identityPath: path.join(tmpDir, 'id2.json'),
      historyPath: path.join(tmpDir, 'hist2.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps2.json'),
      homelabStorePath,
    });
    const ov2 = await runtime2.homelabProvider.getOverview();
    expect(ov2.devices.some((d) => d.name === 'Notebook Dev')).toBe(true);
  });

  it('captura snapshot HTTP/MJPEG de câmeras IP locais e degrada limpo/integra sidecar Python para RTSP', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-homelab-cam-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Câmera IP mockada servindo /snapshot.jpg e /mjpeg
    const mockCam = await startMockServer((req, res) => {
      if (req.url === '/snapshot.jpg') {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res.end(TINY_JPEG);
        return;
      }
      if (req.url === '/mjpeg') {
        res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=frame' });
        res.write('--frame\r\nContent-Type: image/jpeg\r\n\r\n');
        res.write(TINY_JPEG);
        res.write('\r\n--frame--\r\n');
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      homelabStorePath: path.join(tmpDir, 'homelab.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // Desliga sidecar inicialmente para testar degradação limpa
    await fetch(`${addr.url}/api/homelab/sidecar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: null }),
    });

    // 1. Câmera HTTP Snapshot
    const addSnapCam = await fetch(`${addr.url}/api/homelab/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cam Entrada',
        url: `${mockCam.url}/snapshot.jpg`,
        location: 'Portão',
      }),
    });
    const snapCamJson = (await addSnapCam.json()) as { ok: boolean; camera: { id: string } };
    expect(snapCamJson.ok).toBe(true);

    const frameRes = await fetch(`${addr.url}/api/homelab/cameras/${snapCamJson.camera.id}/snapshot`);
    expect(frameRes.status).toBe(200);
    expect(frameRes.headers.get('content-type')).toContain('image/jpeg');
    const frameBuf = Buffer.from(await frameRes.arrayBuffer());
    expect(frameBuf.equals(TINY_JPEG)).toBe(true);

    // 2. Câmera MJPEG (extração do primeiro frame JPEG)
    const addMjpegCam = await fetch(`${addr.url}/api/homelab/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cam Corredor', url: `${mockCam.url}/mjpeg` }),
    });
    const mjpegCamJson = (await addMjpegCam.json()) as { ok: boolean; camera: { id: string } };
    const mjpegFrameRes = await fetch(`${addr.url}/api/homelab/cameras/${mjpegCamJson.camera.id}/snapshot`);
    expect(mjpegFrameRes.status).toBe(200);
    const mjpegBuf = Buffer.from(await mjpegFrameRes.arrayBuffer());
    expect(mjpegBuf.equals(TINY_JPEG)).toBe(true);

    // 3. Câmera RTSP com sidecar desligado -> degradação limpa HTTP 503 com mensagem clara
    const addRtspCam = await fetch(`${addr.url}/api/homelab/cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cam Quintal RTSP', url: 'rtsp://192.168.1.90:554/stream1' }),
    });
    const rtspCamJson = (await addRtspCam.json()) as { ok: boolean; camera: { id: string; requiresSidecar: boolean } };
    expect(rtspCamJson.camera.requiresSidecar).toBe(true);

    const offlineRtspRes = await fetch(`${addr.url}/api/homelab/cameras/${rtspCamJson.camera.id}/snapshot`);
    expect(offlineRtspRes.status).toBe(503);
    const offlineJson = (await offlineRtspRes.json()) as { ok: boolean; error: string };
    expect(offlineJson.ok).toBe(false);
    expect(offlineJson.error).toContain('sidecar Python');

    // 4. Liga mock do sidecar Python -> RTSP passa a retornar frame JPEG com sucesso
    const mockSidecar = await startMockServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, version: '1.0.0', ffmpeg: true }));
        return;
      }
      if (req.url?.startsWith('/snapshot?url=')) {
        res.writeHead(200, { 'Content-Type': 'image/jpeg' });
        res.end(TINY_JPEG);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const cfgSidecarRes = await fetch(`${addr.url}/api/homelab/sidecar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: mockSidecar.url }),
    });
    const cfgSidecarJson = (await cfgSidecarRes.json()) as {
      ok: boolean;
      sidecar: { online: boolean; ffmpegAvailable: boolean };
    };
    expect(cfgSidecarJson.ok).toBe(true);
    expect(cfgSidecarJson.sidecar.online).toBe(true);
    expect(cfgSidecarJson.sidecar.ffmpegAvailable).toBe(true);

    const onlineRtspRes = await fetch(`${addr.url}/api/homelab/cameras/${rtspCamJson.camera.id}/snapshot`);
    expect(onlineRtspRes.status).toBe(200);
    const rtspBuf = Buffer.from(await onlineRtspRes.arrayBuffer());
    expect(rtspBuf.equals(TINY_JPEG)).toBe(true);
  });
});
