#!/usr/bin/env node
/**
 * Main CLI entrypoint for NetTerm CifraChain TCP/P2P Chat.
 */

import { parseCliArgs, renderCliUsage } from './cli/args.js';
import { ReadlineTerminalAdapter } from './cli/terminal-adapter.js';
import {
  createPeerNodeRuntime,
  createRoomServerRuntime,
  createWebUiRuntime,
} from './composition/runtime.js';
import { JimpAsciiConverter } from './providers/ascii/jimp-ascii-converter.js';
import { CifraChainCryptoProvider } from './providers/crypto/cifrachain-crypto.js';
import { saveIdentityKeys } from './providers/storage/local-storage.js';

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));

  switch (parsed.command) {
    case 'help': {
      console.log(renderCliUsage());
      return;
    }

    case 'ui': {
      const { server, controller } = await createWebUiRuntime({
        uiHost: parsed.uiHost,
        uiPort: parsed.uiPort,
        profile: parsed.profile,
        nick: parsed.nick,
        downloadsDir: parsed.downloadsDir,
        identityPath: parsed.identityPath,
        historyPath: parsed.historyPath,
      });
      const addr = await server.start();
      const snap = controller.getSnapshot();
      console.log('==============================================================================');
      console.log(`  ADAO // WEB OS PESSOAL [${parsed.profile.toUpperCase()}] (COMMS P2P PQC + WI-FI BRIDGE)`);
      console.log('==============================================================================');
      console.log(`  Local (PC)    : ${addr.url}`);
      console.log(`  Wi-Fi / LAN   : ${addr.lanUrl} (Bind ${addr.host}:${addr.port})`);
      console.log(`  Perfil ativo  : ${parsed.profile}`);
      console.log(`  Identidade    : ${snap.identity.fingerprint}`);
      console.log('  Modos         : Servidor TCP, Cliente TCP, P2P Hamachi e Wi-Fi PC <-> Celular');
      console.log('  Ctrl+C para encerrar.');
      console.log('==============================================================================');

      const shutdown = async () => {
        console.log('\n[ADAO] Encerrando Web OS e conexoes TCP/P2P...');
        await server.stop();
        process.exit(0);
      };
      process.once('SIGINT', () => void shutdown());
      process.once('SIGTERM', () => void shutdown());
      return;
    }

    case 'keygen': {
      const crypto = new CifraChainCryptoProvider();
      const keys = crypto.generateIdentity();
      const saved = await saveIdentityKeys(parsed.outPath, keys);
      if (!saved.ok) {
        console.error(`[ERRO] ${saved.error.message}`);
        process.exitCode = 1;
        return;
      }
      console.log('Identidade PQC CifraChain gerada com sucesso:');
      console.log(`  Arquivo     : ${saved.value}`);
      console.log(`  Peer ID     : ${keys.peerId}`);
      console.log(`  Fingerprint : ${keys.fingerprint}`);
      console.log('  Algoritmos  : NIST FIPS 203 ML-KEM-768 + FIPS 204 ML-DSA-65 + ECDH P-256');
      return;
    }

    case 'ascii': {
      if (!parsed.filePath) {
        console.error('[USO] npm run ascii -- <caminho_imagem> [--width 72] [--mode standard|detailed|blocks|compact] [--compact] [--color]');
        process.exitCode = 1;
        return;
      }
      const converter = new JimpAsciiConverter();
      const width = parsed.width ?? Math.min((process.stdout.columns ?? 80) - 4, parsed.compact ? 48 : 72);
      const res = await converter.renderImageFile(parsed.filePath, {
        width,
        mode: parsed.mode,
        compact: parsed.compact,
        invert: parsed.invert,
        color: parsed.color,
      });
      if (!res.ok) {
        console.error(`[ERRO] ${res.error.message}`);
        process.exitCode = 1;
        return;
      }
      console.log(
        `[ASCII] ${parsed.filePath} (${res.value.sourceWidth}x${res.value.sourceHeight} -> ${res.value.width}x${res.value.height} | modo=${res.value.mode})`,
      );
      console.log(res.value.text);
      return;
    }

    case 'server': {
      const server = await createRoomServerRuntime({
        config: {
          host: parsed.host,
          port: parsed.port,
          roomName: parsed.roomName,
          strictE2ee: parsed.strictE2ee,
          ansiColors: parsed.ansiColors,
        },
        identityPath: parsed.identityPath,
        historyPath: parsed.historyPath,
        enableHistory: parsed.enableHistory,
      });

      await server.start();
      const shutdown = async () => {
        console.log('\n[SERVER] Encerrando servidor TCP...');
        await server.stop();
        process.exit(0);
      };
      process.once('SIGINT', () => void shutdown());
      process.once('SIGTERM', () => void shutdown());
      return;
    }

    case 'client':
    case 'p2p': {
      const terminal = new ReadlineTerminalAdapter('> ');
      const node = await createPeerNodeRuntime({
        config:
          parsed.command === 'client'
            ? {
                mode: 'client',
                nick: parsed.nick,
                serverHost: parsed.host,
                serverPort: parsed.port,
                ansiColors: parsed.ansiColors,
              }
            : {
                mode: 'p2p',
                nick: parsed.nick,
                listenHost: parsed.host,
                listenPort: parsed.port,
                initialPeers: parsed.peers,
                strictE2ee: parsed.strictE2ee,
                ansiColors: parsed.ansiColors,
              },
        terminal,
        downloadsDir: parsed.downloadsDir,
        identityPath: parsed.identityPath,
        historyPath: parsed.historyPath,
        enableHistory: parsed.enableHistory,
      });

      const startRes = await node.start();
      if (!startRes.ok) {
        terminal.close();
        process.exitCode = 1;
        return;
      }

      terminal.startLoop(
        (line) => node.handleUserInput(line),
        async () => {
          await node.stop();
        },
      );

      process.once('SIGINT', () => {
        void node.stop().finally(() => {
          terminal.close();
          process.exit(0);
        });
      });
      return;
    }
  }
}

void main();
