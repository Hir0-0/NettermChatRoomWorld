import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { CELL, EcoSimEngine } from '../src/providers/ecosim/ecosim-engine.js';
import { buildLanDiscoverySnapshot } from '../src/providers/network/lan-discovery.js';
import { generateQrCodeSvg, generateQrMatrix } from '../src/providers/network/qr-generator.js';

describe('Wi-Fi Mirroring, QR Code, Multi-Device Chat & File Exchange', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('prioritizes Wi-Fi/Ethernet private IPv4 over virtual/VPN adapters and generates valid local QR SVG', () => {
    const snap = buildLanDiscoverySnapshot({
      bindHost: '0.0.0.0',
      port: 3000,
      rawInterfaces: {
        docker0: [{ address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '172.17.0.1/16' }],
        wlan0: [{ address: '192.168.1.42', netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:01', internal: false, cidr: '192.168.1.42/24' }],
        lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:02', internal: true, cidr: '127.0.0.1/8' }],
      },
    });

    expect(snap.primaryIp).toBe('192.168.1.42');
    expect(snap.lanUrl).toBe('http://192.168.1.42:3000');

    const qr = generateQrMatrix(snap.lanUrl);
    expect(qr.size).toBeGreaterThanOrEqual(25);
    // Top-left 7x7 finder corner module must be dark
    expect(qr.modules[0]).toBe(1);
    const svg = generateQrCodeSvg(snap.lanUrl);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<path');
  });

  it('binds 0.0.0.0 by default, serves /api/network/lan QR, and supports PC <-> Mobile chat & binary file download', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-wifi-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiPort: 0, // omit uiHost to verify default 0.0.0.0 bind
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    expect(addr.host).toBe('0.0.0.0');
    expect(addr.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    // 1. LAN discovery + QR SVG endpoint
    const lanRes = await fetch(`${addr.url}/api/network/lan`);
    const lanJson = (await lanRes.json()) as { ok: boolean; lanUrl: string; qrSvg: string };
    expect(lanRes.status).toBe(200);
    expect(lanJson.ok).toBe(true);
    expect(lanJson.lanUrl).toMatch(/^http:\/\/.+:\d+$/);
    expect(lanJson.qrSvg).toContain('<svg');

    // 2. Multi-device chat (PC and Smartphone with distinct nicks)
    const msgPc = await fetch(`${addr.url}/api/wifi/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'pc-1',
        senderNick: 'HiroPC',
        deviceType: 'pc',
        body: 'Ola do computador!',
      }),
    });
    expect(msgPc.status).toBe(200);

    const msgPhone = await fetch(`${addr.url}/api/wifi/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'mob-1',
        senderNick: 'CelularHiro',
        deviceType: 'mobile',
        body: 'Recebido no celular!',
      }),
    });
    expect(msgPhone.status).toBe(200);

    const stateRes = await fetch(`${addr.url}/api/wifi/state`);
    const stateJson = (await stateRes.json()) as {
      ok: boolean;
      peers: Array<{ nick: string; deviceType: string }>;
      messages: Array<{ senderNick: string; body: string }>;
    };
    expect(stateJson.peers.some((p) => p.nick === 'HiroPC' && p.deviceType === 'pc')).toBe(true);
    expect(stateJson.peers.some((p) => p.nick === 'CelularHiro' && p.deviceType === 'mobile')).toBe(true);
    expect(stateJson.messages.map((m) => m.senderNick)).toEqual(['HiroPC', 'CelularHiro']);

    // 3. Upload file from phone -> immediate binary download on PC
    const originalPayload = Buffer.from('Foto tirada no celular -> PC via Wi-Fi Bridge!', 'utf8');
    const upRes = await fetch(`${addr.url}/api/wifi/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'nota-celular.txt',
        mimeType: 'text/plain',
        dataB64: originalPayload.toString('base64'),
        senderNick: 'CelularHiro',
        senderClientId: 'mob-1',
        deviceType: 'mobile',
      }),
    });
    const upJson = (await upRes.json()) as {
      ok: boolean;
      file: { id: string; downloadUrl: string; sizeBytes: number };
    };
    expect(upRes.status).toBe(201);
    expect(upJson.file.sizeBytes).toBe(originalPayload.length);

    const dlRes = await fetch(`${addr.url}${upJson.file.downloadUrl}`);
    expect(dlRes.status).toBe(200);
    const downloadedBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(downloadedBuf.equals(originalPayload)).toBe(true);
  });
});

describe('Expanded EcoSim Terrário Vivo (Food Chain, Day/Night, God Tools & Snapshots)', () => {
  it('simulates full ecological loop (decomposer -> nutrient soil -> flora, herbivore -> predator) and Day/Night cycle', () => {
    const engine = new EcoSimEngine({ width: 32, height: 20, mode: 'terrarium', seed: 777 });
    engine.clear();

    // Floor of dry soil with organic decomposer on top
    for (let x = 0; x < 32; x++) {
      engine.setCell(x, 18, CELL.SOIL);
      engine.setCell(x, 19, CELL.STONE);
    }
    engine.setCell(10, 17, CELL.DECOMPOSER, 2);

    // Predator adjacent to herbivore
    engine.setCell(15, 10, CELL.PREDATOR, 120);
    engine.setCell(16, 10, CELL.HERBIVORE, 80);

    // Verify Day/Night cycle advances over ticks
    const startPhase = engine.currentDayPhase;
    for (let t = 0; t < 10; t++) {
      engine.step();
    }
    expect(engine.currentDayPhase).not.toBe(startPhase);

    // Decomposer enriched underlying soil into NUTRIENT_SOIL
    expect(engine.getCell(10, 18)).toBe(CELL.NUTRIENT_SOIL);

    // Predator hunted herbivore
    const stats = engine.getStats();
    expect(stats.predatorCells).toBeGreaterThanOrEqual(1);
    expect(stats.herbivoreCells).toBe(0);
  });

  it('applies God Mode tools (rain, drought, herbivore, predator) and preserves state across snapshot save/load', () => {
    const engine = new EcoSimEngine({ width: 32, height: 20, mode: 'terrarium', seed: 42 });
    engine.clear();
    for (let x = 0; x < 32; x++) {
      engine.setCell(x, 18, CELL.WET_SOIL);
      engine.setCell(x, 17, CELL.PLANT);
    }

    // Drought tool dries wet soil and clears flora locally
    engine.applyGodTool(10, 18, 'drought', 2);
    expect(engine.getCell(10, 18)).toBe(CELL.SOIL);

    // Spawn herbivore & predator via God Mode
    engine.applyGodTool(5, 5, 'herbivore', 0);
    engine.applyGodTool(20, 5, 'predator', 0);
    expect(engine.getCell(5, 5)).toBe(CELL.HERBIVORE);
    expect(engine.getCell(20, 5)).toBe(CELL.PREDATOR);

    // Snapshot round-trip
    const snap = engine.serializeSnapshot();
    const restored = new EcoSimEngine({ width: 32, height: 20, mode: 'life', seed: 1 });
    expect(restored.loadSnapshot(snap)).toBe(true);
    expect(restored.currentMode).toBe('terrarium');
    expect(restored.getCell(5, 5)).toBe(CELL.HERBIVORE);
    expect(restored.getCell(20, 5)).toBe(CELL.PREDATOR);
    expect(restored.getCell(10, 18)).toBe(CELL.SOIL);
  });
});
