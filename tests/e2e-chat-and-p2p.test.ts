import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Jimp } from 'jimp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createPeerNodeRuntime,
  createRoomServerRuntime,
} from '../src/composition/runtime.js';
import type { TerminalOutputPort } from '../src/ports/index.js';

class MemoryTerminal implements TerminalOutputPort {
  readonly lines: string[] = [];
  readonly progressUpdates: string[] = [];

  writeLine(line: string): void {
    this.lines.push(line);
  }
  writeProgress(line: string): void {
    this.progressUpdates.push(line);
  }
  clearProgress(): void {
    // no-op for tests
  }
  getColumns(): number {
    return 80;
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('End-to-End TCP BBS Server & Direct P2P / Hamachi Mode', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('supports E2EE clients + Legacy NetTerm client simultaneously and keeps /msg CCHY1 strictly private', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'netterm-server-e2e-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const server = await createRoomServerRuntime({
      config: {
        host: '127.0.0.1',
        port: 0,
        roomName: 'BBS-TEST',
        protocolDetectMs: 80,
        ansiColors: false,
      },
      enableHistory: false,
      logger: () => {},
    });
    const { port } = await server.start();
    cleanups.push(() => server.stop());

    const aliceTerm = new MemoryTerminal();
    const bobTerm = new MemoryTerminal();

    const alice = await createPeerNodeRuntime({
      config: { mode: 'client', nick: 'alice', serverHost: '127.0.0.1', serverPort: port, ansiColors: false },
      terminal: aliceTerm,
      downloadsDir: path.join(tmpDir, 'alice-dl'),
      enableHistory: false,
    });
    const bob = await createPeerNodeRuntime({
      config: { mode: 'client', nick: 'bob', serverHost: '127.0.0.1', serverPort: port, ansiColors: false },
      terminal: bobTerm,
      downloadsDir: path.join(tmpDir, 'bob-dl'),
      enableHistory: false,
    });

    expect((await alice.start()).ok).toBe(true);
    cleanups.push(() => alice.stop());
    expect((await bob.start()).ok).toBe(true);
    cleanups.push(() => bob.stop());

    // Simulate a legacy NetTerm client connecting raw over TCP
    const legacyChunks: string[] = [];
    const legacySocket = net.createConnection({ host: '127.0.0.1', port });
    legacySocket.on('data', (buf) => legacyChunks.push(buf.toString('utf8')));
    cleanups.push(async () => {
      legacySocket.destroy();
    });

    await waitFor(() => legacyChunks.join('').includes('MODO LEGADO NETTERM'));
    expect(legacyChunks.join('')).toContain('BBS-TEST');

    // Legacy client inspects /crypto and sends a chat line
    legacySocket.write('/crypto\r\n');
    await waitFor(() => legacyChunks.join('').includes('SEM E2EE'));

    legacySocket.write('Ola vindo do NetTerm!\r\n');
    await waitFor(() => aliceTerm.lines.some((l) => l.includes('Ola vindo do NetTerm!')));

    // Wait for directory sync so Alice has Bob's ML-KEM-768 + ECDH + ML-DSA-65 public bundle
    await waitFor(() => alice.getKnownUsers().some((u) => u.nick === 'bob' && u.publicBundle));

    // Alice sends a strictly E2EE CCHY1 private message to Bob
    await alice.handleUserInput('/msg bob SegredoPosQuantico42');
    await waitFor(() => bobTerm.lines.some((l) => l.includes('SegredoPosQuantico42')));

    // Legacy NetTerm client must NEVER see the E2EE private message
    expect(legacyChunks.join('')).not.toContain('SegredoPosQuantico42');
  });

  it('connects two P2P / Hamachi peers directly without central server, transfers an encrypted PNG, verifies SHA-256, and renders ASCII', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'netterm-p2p-e2e-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // Generate a real PNG test image on disk
    const imgPath = path.join(tmpDir, 'retro-badge.png');
    const img = new Jimp({ width: 48, height: 48, color: 0x101010ff });
    for (let y = 10; y < 38; y++) {
      for (let x = 10; x < 38; x++) {
        img.setPixelColor(0xffffffff, x, y);
      }
    }
    await img.write(imgPath as `${string}.png`);
    const originalBytes = await fs.readFile(imgPath);

    const peerATerm = new MemoryTerminal();
    const peerBTerm = new MemoryTerminal();
    const peerADownloads = path.join(tmpDir, 'peerA-downloads');

    const peerA = await createPeerNodeRuntime({
      config: {
        mode: 'p2p',
        nick: 'peerA',
        listenHost: '127.0.0.1',
        listenPort: 0,
        ansiColors: false,
      },
      terminal: peerATerm,
      downloadsDir: peerADownloads,
      enableHistory: false,
    });
    expect((await peerA.start()).ok).toBe(true);
    cleanups.push(() => peerA.stop());

    const peerB = await createPeerNodeRuntime({
      config: {
        mode: 'p2p',
        nick: 'peerB',
        listenHost: '127.0.0.1',
        listenPort: 0,
        ansiColors: false,
      },
      terminal: peerBTerm,
      downloadsDir: path.join(tmpDir, 'peerB-downloads'),
      enableHistory: false,
    });
    expect((await peerB.start()).ok).toBe(true);
    cleanups.push(() => peerB.stop());

    // Direct P2P / Hamachi pairing via /connect <ip>:<port>
    await peerB.handleUserInput(`/connect 127.0.0.1:${peerA.listenAddress.port}`);
    await waitFor(
      () =>
        peerA.getActivePeerSnapshots().length === 1 &&
        peerB.getActivePeerSnapshots().length === 1,
    );

    // Matching safety numbers confirm MITM-free Hybrid PQC session
    expect(peerA.getActivePeerSnapshots()[0]!.snapshot.safetyNumber).toBe(
      peerB.getActivePeerSnapshots()[0]!.snapshot.safetyNumber,
    );

    // E2EE chat message
    await peerB.handleUserInput('Mensagem direta P2P sem servidor!');
    await waitFor(() =>
      peerATerm.lines.some((l) => l.includes('Mensagem direta P2P sem servidor!')),
    );

    // Encrypted PNG transfer with progress bar, SHA-256 verification, save + auto ASCII render
    await peerB.handleUserInput(`/send "${imgPath}"`);
    await waitFor(() =>
      peerATerm.lines.some((l) => l.includes('ARQUIVO RECEBIDO & VERIFICADO SHA-256')),
    );

    // Original PNG saved byte-for-byte identically
    const savedPath = path.join(peerADownloads, 'retro-badge.png');
    const receivedBytes = await fs.readFile(savedPath);
    expect(receivedBytes.equals(originalBytes)).toBe(true);

    // Auto ASCII preview rendered in Peer A's terminal
    expect(peerATerm.lines.some((l) => l.includes('PREVIEW ASCII AUTOMATICO'))).toBe(true);
    expect(peerBTerm.progressUpdates.some((p) => p.includes('100%'))).toBe(true);
  });
});
