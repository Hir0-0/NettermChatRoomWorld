import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Jimp } from 'jimp';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('Web UI Controller, Profile Sync, and Colored ASCII Stickers (E2EE + NetTerm fallback)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('synchronizes profile between modal API and terminal commands, and delivers E2EE colored ASCII stickers + NetTerm monochrome fallback', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'netterm-ui-e2e-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Create two Web UI runtimes: Host (starts TCP Server) and Guest (connects as E2EE Client)
    const hostRuntime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      nick: 'hiro_host',
      downloadsDir: path.join(tmpDir, 'host-dl'),
      identityPath: path.join(tmpDir, 'host-id.json'),
      historyPath: path.join(tmpDir, 'host-hist.jsonl'),
    });
    const hostAddr = await hostRuntime.server.start();
    cleanups.push(() => hostRuntime.server.stop());

    const guestRuntime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      nick: 'guest_pqc',
      downloadsDir: path.join(tmpDir, 'guest-dl'),
      identityPath: path.join(tmpDir, 'guest-id.json'),
      historyPath: path.join(tmpDir, 'guest-hist.jsonl'),
    });
    const guestAddr = await guestRuntime.server.start();
    cleanups.push(() => guestRuntime.server.stop());

    // 1. Host starts TCP Server via REST API (same as Connection Modal)
    const startSrvRes = await fetch(`${hostAddr.url}/api/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'server',
        host: '127.0.0.1',
        port: 0,
        roomName: 'Atelie BBS',
      }),
    });
    const startSrvJson = (await startSrvRes.json()) as {
      ok: boolean;
      snapshot: { connection: { port: number; connected: boolean } };
    };
    expect(startSrvJson.ok).toBe(true);
    expect(startSrvJson.snapshot.connection.connected).toBe(true);
    const tcpPort = startSrvJson.snapshot.connection.port;

    // 2. Guest connects via REST API
    const receivedStickers: Array<{
      rows: Array<Array<{ fg: string; text: string }>>;
      plainText: string;
      senderNick: string;
    }> = [];
    guestRuntime.controller.on('ui-event', (ev: Record<string, unknown>) => {
      if (ev.type === 'ascii_sticker' && !ev.isSelf) {
        receivedStickers.push(
          ev as unknown as {
            rows: Array<Array<{ fg: string; text: string }>>;
            plainText: string;
            senderNick: string;
          },
        );
      }
    });

    const connectGuestRes = await fetch(`${guestAddr.url}/api/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'client',
        host: '127.0.0.1',
        port: tcpPort,
      }),
    });
    expect(((await connectGuestRes.json()) as { ok: boolean }).ok).toBe(true);

    // 3. Connect a legacy NetTerm raw TCP client to verify monochrome ASCII fallback
    const legacyChunks: string[] = [];
    const legacySock = net.createConnection({ host: '127.0.0.1', port: tcpPort });
    legacySock.on('data', (b) => legacyChunks.push(b.toString('utf8')));
    cleanups.push(async () => {
      legacySock.destroy();
    });
    await waitFor(() => legacyChunks.join('').includes('MODO LEGADO NETTERM'));

    // 4. Update Host profile via Modal API, then verify terminal command /nick stays synced
    const profRes = await fetch(`${hostAddr.url}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nick: 'hiro_dev',
        status: 'No Atelie Digital',
        badge: 'DEV',
        avatar: '⚡',
        color: 'cyan',
      }),
    });
    const profJson = (await profRes.json()) as {
      ok: boolean;
      profile: { nick: string; badge: string; avatar: string; status: string };
    };
    expect(profJson.ok).toBe(true);
    expect(profJson.profile.nick).toBe('hiro_dev');
    expect(profJson.profile.badge).toBe('DEV');

    // Sync via terminal command
    await fetch(`${hostAddr.url}/api/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '/nick hiro_cli' }),
    });
    expect(hostRuntime.controller.getSnapshot().profile.nick).toBe('hiro_cli');

    // 5. Generate colorful PNG and send as Colored ASCII Sticker via Web UI API
    const img = new Jimp({ width: 32, height: 32, color: 0x05aff2ff });
    for (let y = 8; y < 24; y++) {
      for (let x = 8; x < 24; x++) {
        img.setPixelColor(0x54d930ff, x, y);
      }
    }
    const pngB64 = (await img.getBuffer('image/png')).toString('base64');

    const previewRes = await fetch(`${hostAddr.url}/api/sticker/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataB64: pngB64, width: 32, mode: 'blocks' }),
    });
    const previewJson = (await previewRes.json()) as {
      ok: boolean;
      sticker: { width: number; rows: Array<Array<{ fg: string; text: string }>> };
    };
    expect(previewJson.ok).toBe(true);
    expect(previewJson.sticker.width).toBe(32);
    expect(previewJson.sticker.rows.some((r) => r.some((s) => s.fg.startsWith('#')))).toBe(true);

    const sendStickerRes = await fetch(`${hostAddr.url}/api/sticker/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'neon-logo.png',
        dataB64: pngB64,
        width: 32,
        mode: 'blocks',
      }),
    });
    expect(((await sendStickerRes.json()) as { ok: boolean }).ok).toBe(true);

    // Guest receives full colored RLE sticker E2EE
    await waitFor(() => receivedStickers.length === 1);
    expect(receivedStickers[0]!.senderNick).toBe('hiro_cli');
    expect(receivedStickers[0]!.rows.some((r) => r.some((s) => s.fg.startsWith('#')))).toBe(true);

    // Legacy NetTerm client receives monochrome ASCII fallback
    await waitFor(() => legacyChunks.join('').includes('FIGURINHA ASCII de hiro_cli'));
    expect(legacyChunks.join('')).toContain('neon-logo.png');
  });
});
