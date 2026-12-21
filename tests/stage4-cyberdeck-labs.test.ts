import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { DeadDropStore } from '../src/providers/deaddrop/dead-drop-store.js';

describe('Stage 4 — Dead Drop, Telemetry Radar & CifraChain PQC Sandbox', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('auto-destroys Dead Drop notes after burn-after-read and after TTL expiration', () => {
    let fakeNow = 1_700_000_000_000;
    const store = new DeadDropStore({ nowFn: () => fakeNow });

    // Burn-after-read (1 download)
    const created = store.create({
      kind: 'note',
      title: 'Codigo Secreto',
      contentText: 'CHAVE-9942',
      maxDownloads: 1,
      ttlMinutes: 10,
      senderNick: 'hiro',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const firstClaim = store.claim(created.value.id);
    expect(firstClaim.ok).toBe(true);
    if (firstClaim.ok) {
      expect(firstClaim.value.contentText).toBe('CHAVE-9942');
      expect(firstClaim.value.destroyed).toBe(true);
    }

    // Second claim must fail (already destroyed)
    expect(store.claim(created.value.id).ok).toBe(false);

    // TTL expiration test
    const ttlDrop = store.create({
      kind: 'note',
      title: 'Curta Duracao',
      contentText: 'Expira em 2 minutos',
      maxDownloads: 5,
      ttlMinutes: 2,
    });
    expect(ttlDrop.ok).toBe(true);
    if (!ttlDrop.ok) return;

    fakeNow += 3 * 60 * 1000; // advance 3 minutes
    expect(store.listSummaries().length).toBe(0);
    expect(store.claim(ttlDrop.value.id).ok).toBe(false);
  });

  it('serves /api/deaddrop, /api/telemetry, and isolated /api/sandbox/* CCHY1 encryption + tamper rejection', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-stage4-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Dead Drop REST round-trip (file drop + burn-after-read)
    const createRes = await fetch(`${addr.url}/api/deaddrop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'file',
        fileName: 'segredo.txt',
        dataB64: Buffer.from('conteudo efemero', 'utf8').toString('base64'),
        maxDownloads: 1,
        ttlMinutes: 5,
      }),
    });
    const createJson = (await createRes.json()) as {
      ok: boolean;
      drop: { id: string; fileName: string };
    };
    expect(createRes.status).toBe(201);
    expect(createJson.drop.fileName).toBe('segredo.txt');

    // 2. Telemetry Radar reflects 1 active Dead Drop
    const telRes = await fetch(`${addr.url}/api/telemetry`);
    const telJson = (await telRes.json()) as {
      ok: boolean;
      telemetry: { activeDeadDrops: number; memoryRssMb: number; uptimeSeconds: number };
    };
    expect(telRes.status).toBe(200);
    expect(telJson.telemetry.activeDeadDrops).toBe(1);
    expect(telJson.telemetry.memoryRssMb).toBeGreaterThan(0);

    // Claim & burn drop
    const claimRes = await fetch(
      `${addr.url}/api/deaddrop/${encodeURIComponent(createJson.drop.id)}/claim`,
      { method: 'POST' },
    );
    const claimJson = (await claimRes.json()) as {
      ok: boolean;
      claimed: { destroyed: boolean; dataB64: string };
    };
    expect(claimRes.status).toBe(200);
    expect(claimJson.claimed.destroyed).toBe(true);
    expect(Buffer.from(claimJson.claimed.dataB64, 'base64').toString('utf8')).toBe('conteudo efemero');

    // 3. Isolated CifraChain PQC Sandbox (never touches main Comms identity)
    const commsFp = runtime.controller.getSnapshot().identity.fingerprint;
    const keyRes = await fetch(`${addr.url}/api/sandbox/keygen`, { method: 'POST' });
    const keyJson = (await keyRes.json()) as {
      ok: boolean;
      keyInfo: { sandboxId: string; fingerprint: string; kemPublicKeyBytes: number; sigPublicKeyBytes: number };
    };
    expect(keyRes.status).toBe(200);
    expect(keyJson.keyInfo.fingerprint).not.toBe(commsFp);
    expect(keyJson.keyInfo.kemPublicKeyBytes).toBe(1184);
    expect(keyJson.keyInfo.sigPublicKeyBytes).toBe(1952);

    const sealRes = await fetch(`${addr.url}/api/sandbox/seal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sandboxId: keyJson.keyInfo.sandboxId,
        plaintext: 'Teste Didatico CifraChain CCHY1!',
      }),
    });
    const sealJson = (await sealRes.json()) as {
      ok: boolean;
      sealed: { headerMagic: string; envelopeB64: string; signatureB64: string };
    };
    expect(sealRes.status).toBe(200);
    expect(sealJson.sealed.headerMagic).toBe('CCHY1');

    // Legitimate open succeeds
    const openRes = await fetch(`${addr.url}/api/sandbox/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sandboxId: keyJson.keyInfo.sandboxId,
        envelopeB64: sealJson.sealed.envelopeB64,
        signatureB64: sealJson.sealed.signatureB64,
      }),
    });
    const openJson = (await openRes.json()) as {
      ok: boolean;
      opened: { verified: boolean; plaintext: string };
    };
    expect(openRes.status).toBe(200);
    expect(openJson.opened.verified).toBe(true);
    expect(openJson.opened.plaintext).toBe('Teste Didatico CifraChain CCHY1!');

    // Tampered envelope MUST be rejected
    const rawEnv = sealJson.sealed.envelopeB64;
    const mid = Math.floor(rawEnv.length / 2);
    const tampered = rawEnv.slice(0, mid) + (rawEnv[mid] === 'A' ? 'B' : 'A') + rawEnv.slice(mid + 1);
    const badOpenRes = await fetch(`${addr.url}/api/sandbox/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sandboxId: keyJson.keyInfo.sandboxId,
        envelopeB64: tampered,
        signatureB64: sealJson.sealed.signatureB64,
      }),
    });
    const badOpenJson = (await badOpenRes.json()) as { ok: boolean; code: string };
    expect(badOpenRes.status).toBe(400);
    expect(badOpenJson.ok).toBe(false);
    expect(badOpenJson.code).toBe('CRYPTO_SIGNATURE_INVALID');
  });
});
