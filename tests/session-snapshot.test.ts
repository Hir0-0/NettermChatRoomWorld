import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import {
  SESSION_SNAPSHOT_FORMAT,
  type EncryptedSessionSnapshotEnvelope,
  type PlainSessionSnapshotEnvelope,
} from '../src/domain/session-snapshot-types.js';
import { LATEST_SESSION_FILENAME } from '../src/providers/session/session-snapshot-provider.js';

describe('Etapa 7 — Sessão Portável (Export/Import SHA-256 + CifraChain CCHY1)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  async function makeIsolatedRuntime(tmpDir: string, suffix: string, sharedIdentityPath?: string) {
    const base = path.join(tmpDir, suffix);
    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      profile: 'personal',
      downloadsDir: path.join(base, 'dl'),
      identityPath: sharedIdentityPath ?? path.join(base, 'ui-identity.json'),
      historyPath: path.join(base, 'ui-history.jsonl'),
      customAppsPath: path.join(base, 'custom-apps.json'),
      emulatorSavesDir: path.join(base, 'emu-saves'),
      osStorageDir: path.join(base, 'os-storage'),
      browserDownloadsDir: path.join(base, 'os-storage', 'Downloads'),
      browserBookmarksPath: path.join(base, 'browser-bookmarks.json'),
      sessionSnapshotsDir: path.join(base, 'sessions'),
    });
    return runtime;
  }

  it('exporta snapshot plano com SHA-256 e rejeita adulteração de payload (FILE_INTEGRITY_MISMATCH)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-session-plain-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await makeIsolatedRuntime(tmpDir, 'node-a');

    await runtime.appRegistry.installApp({
      name: 'Docs Interno',
      url: 'https://docs.example.org/adao',
      icon: '✎',
      category: 'Dev',
      openMode: 'iframe',
    });
    const baseBookmarks = await runtime.browserProvider.listBookmarks();
    await runtime.browserProvider.addBookmark({
      title: 'Referência REA',
      url: 'https://example.org/rea',
    });

    const exported = await runtime.sessionSnapshotProvider.exportSnapshot({
      encrypt: false,
      saveToDisk: true,
      clientState: {
        windows: [
          { id: 'comms', title: 'Comms', minimized: false, maximized: false },
          { id: 'zine', title: 'Zine', minimized: false, maximized: true },
        ],
        zineDrafts: [
          { id: 'draft-1', title: 'Nota 1', body: '# Olá Adão', updatedAt: '2026-12-31T00:00:00Z' },
        ],
        theme: 'dark',
        crt: 'on',
      },
      assistantState: { memoryMode: 'ephemeral', lastTopic: 'roadmap' },
    });

    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    const env = exported.value.envelope as PlainSessionSnapshotEnvelope;
    expect(env.format).toBe(SESSION_SNAPSHOT_FORMAT);
    expect(env.mode).toBe('plain');
    expect(env.encrypted).toBe(false);
    expect(env.payloadSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(env.counts).toEqual({
      windows: 2,
      zineDrafts: 1,
      customApps: 1,
      bookmarks: baseBookmarks.length + 1,
    });

    // Verifica que latest-session.adao.json foi salvo em disco
    const latestOnDisk = await runtime.sessionSnapshotProvider.getLatestDiskSummary();
    expect(latestOnDisk).not.toBeNull();
    expect(latestOnDisk?.fileName).toBe(LATEST_SESSION_FILENAME);
    expect(latestOnDisk?.payloadSha256).toBe(env.payloadSha256);

    // Adulteração no payload sem atualizar payloadSha256 deve ser rejeitada estritamente
    const tampered: PlainSessionSnapshotEnvelope = {
      ...env,
      payload: {
        ...env.payload,
        clientState: {
          ...env.payload.clientState,
          theme: 'light',
        },
      },
    };
    const tamperedRes = await runtime.sessionSnapshotProvider.importSnapshot({
      envelope: tampered,
    });
    expect(tamperedRes.ok).toBe(false);
    if (!tamperedRes.ok) {
      expect(tamperedRes.error.code).toBe('FILE_INTEGRITY_MISMATCH');
    }
  });

  it('cifra snapshot com CifraChain CCHY1, rejeita adulteração/chave diferente e restaura em instância limpa', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-session-pqc-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const sharedIdentity = path.join(tmpDir, 'shared-identity.json');
    const sourceRuntime = await makeIsolatedRuntime(tmpDir, 'source', sharedIdentity);

    await sourceRuntime.appRegistry.installApp({
      name: 'Painel Homelab',
      url: 'https://homelab.local/dash',
      icon: '⌘',
      category: 'Infra',
      openMode: 'popup',
    });
    await sourceRuntime.browserProvider.addBookmark({
      title: 'Privacy Guides',
      url: 'https://privacyguides.org',
    });

    const exported = await sourceRuntime.sessionSnapshotProvider.exportSnapshot({
      encrypt: true,
      saveToDisk: true,
      clientState: {
        windows: [{ id: 'comms', title: 'Comms' }, { id: 'browser', title: 'CyberBrowser' }],
        zineDrafts: [{ id: 'z1', title: 'Diário', body: 'Sessão portátil PQC' }],
        theme: 'light',
        crt: 'off',
      },
      assistantState: { personalityVersion: 1 },
    });

    expect(exported.ok).toBe(true);
    if (!exported.ok) return;

    const encEnv = exported.value.envelope as EncryptedSessionSnapshotEnvelope;
    expect(encEnv.mode).toBe('cifrachain-cchy1');
    expect(encEnv.encrypted).toBe(true);
    expect(encEnv.envelopeB64.length).toBeGreaterThan(100);
    expect(encEnv.signatureB64.length).toBeGreaterThan(100);
    // O envelope cifrado não pode vazar texto plano do conteúdo
    expect(JSON.stringify(encEnv)).not.toContain('Sessão portátil PQC');
    expect(JSON.stringify(encEnv)).not.toContain('homelab.local');

    // Adulteração no ciphertext deve falhar na decifragem/autenticação
    const corruptedBytes = Buffer.from(encEnv.envelopeB64, 'base64');
    corruptedBytes[corruptedBytes.length - 1] ^= 0xff;
    const tamperedEnc: EncryptedSessionSnapshotEnvelope = {
      ...encEnv,
      envelopeB64: corruptedBytes.toString('base64'),
    };
    const badDec = await sourceRuntime.sessionSnapshotProvider.importSnapshot({
      envelope: tamperedEnc,
    });
    expect(badDec.ok).toBe(false);

    // Outra identidade (sem a chave privada) não pode abrir o snapshot cifrado
    const foreignRuntime = await makeIsolatedRuntime(tmpDir, 'foreign');
    const foreignAttempt = await foreignRuntime.sessionSnapshotProvider.importSnapshot({
      envelope: encEnv,
    });
    expect(foreignAttempt.ok).toBe(false);

    // Instância limpa com a MESMA identidade restaura apps, favoritos, janelas, Zine e assistantState
    const freshRuntime = await makeIsolatedRuntime(tmpDir, 'fresh', sharedIdentity);
    const restored = await freshRuntime.sessionSnapshotProvider.importSnapshot({
      envelope: encEnv,
    });
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;

    expect(restored.value.restored.customAppsAdded).toBe(1);
    expect(restored.value.restored.bookmarksAdded).toBe(1);
    expect(restored.value.restored.windowsCount).toBe(2);
    expect(restored.value.payload.clientState.theme).toBe('light');
    expect(restored.value.payload.clientState.crt).toBe('off');
    expect(restored.value.payload.clientState.zineDrafts?.[0]?.body).toBe('Sessão portátil PQC');
    expect(restored.value.payload.assistantState).toEqual({ personalityVersion: 1 });

    const freshApps = await freshRuntime.appRegistry.listApps();
    expect(freshApps.some((a) => a.url === 'https://homelab.local/dash')).toBe(true);
    const freshBookmarks = await freshRuntime.browserProvider.listBookmarks();
    expect(freshBookmarks.some((b) => b.url === 'https://privacyguides.org')).toBe(true);

    // Re-importar o mesmo snapshot é idempotente (não duplica apps nem favoritos)
    const restoredAgain = await freshRuntime.sessionSnapshotProvider.importSnapshot({
      envelope: encEnv,
    });
    expect(restoredAgain.ok).toBe(true);
    if (restoredAgain.ok) {
      expect(restoredAgain.value.restored.customAppsAdded).toBe(0);
      expect(restoredAgain.value.restored.bookmarksAdded).toBe(0);
    }
  });

  it('expõe rotas HTTP (/api/session/latest, /export e /import) com persistência em disco e validação', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'adao-session-http-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await makeIsolatedRuntime(tmpDir, 'http-node');
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // Antes de exportar, latest deve ser null
    const initialRes = await fetch(`${addr.url}/api/session/latest`);
    expect(initialRes.status).toBe(200);
    const initialJson = (await initialRes.json()) as {
      ok: boolean;
      latest: unknown;
      snapshots: unknown[];
    };
    expect(initialJson.ok).toBe(true);
    expect(initialJson.latest).toBeNull();

    // Exportar via HTTP (cifrado + salvo em disco)
    const exportRes = await fetch(`${addr.url}/api/session/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        encrypt: true,
        saveToDisk: true,
        clientState: {
          windows: [{ id: 'comms', title: 'Comms' }],
          zineDrafts: [{ id: 'd1', title: 'HTTP Draft', body: 'Conteúdo HTTP' }],
          theme: 'dark',
          crt: 'on',
        },
      }),
    });
    expect(exportRes.status).toBe(200);
    const exportJson = (await exportRes.json()) as {
      ok: boolean;
      envelope: EncryptedSessionSnapshotEnvelope;
      summary: { encrypted: boolean; payloadSha256: string };
    };
    expect(exportJson.ok).toBe(true);
    expect(exportJson.summary.encrypted).toBe(true);

    // GET /api/session/latest agora retorna o snapshot salvo
    const latestRes = await fetch(`${addr.url}/api/session/latest`);
    const latestJson = (await latestRes.json()) as {
      ok: boolean;
      latest: { payloadSha256: string } | null;
      snapshots: unknown[];
    };
    expect(latestJson.ok).toBe(true);
    expect(latestJson.latest?.payloadSha256).toBe(exportJson.summary.payloadSha256);
    expect(latestJson.snapshots.length).toBeGreaterThanOrEqual(1);

    // Importar de volta direto do disco (`fromDisk: true`)
    const importDiskRes = await fetch(`${addr.url}/api/session/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromDisk: true }),
    });
    expect(importDiskRes.status).toBe(200);
    const importDiskJson = (await importDiskRes.json()) as {
      ok: boolean;
      payload: { clientState: { zineDrafts?: Array<{ body: string }> } };
      apps: unknown[];
    };
    expect(importDiskJson.ok).toBe(true);
    expect(importDiskJson.payload.clientState.zineDrafts?.[0]?.body).toBe('Conteúdo HTTP');
    expect(Array.isArray(importDiskJson.apps)).toBe(true);

    // Rejeita envelope malformado com HTTP 400
    const badRes = await fetch(`${addr.url}/api/session/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envelope: { format: 'INVALIDO' } }),
    });
    expect(badRes.status).toBe(400);
  });
});
