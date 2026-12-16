/**
 * REA Composition Root: wires domain services with concrete provider implementations.
 */

import path from 'node:path';
import { PeerNodeService, type PeerNodeConfig } from '../application/peer-node-service.js';
import { RoomServerService, type RoomServerConfig } from '../application/room-server-service.js';
import { UiSessionController } from '../application/ui-session-controller.js';
import type { LocalIdentityKeys } from '../domain/types.js';
import type { TerminalOutputPort } from '../ports/index.js';
import { JimpAsciiConverter } from '../providers/ascii/jimp-ascii-converter.js';
import { CifraChainCryptoProvider } from '../providers/crypto/cifrachain-crypto.js';
import {
  JsonlHistoryStore,
  LocalFileStore,
  loadIdentityKeys,
  saveIdentityKeys,
} from '../providers/storage/local-storage.js';
import { HttpUiServer } from '../providers/web/http-ui-server.js';

export async function resolveOrCreateIdentity(
  cryptoProvider: CifraChainCryptoProvider,
  identityPath?: string,
): Promise<LocalIdentityKeys> {
  if (identityPath) {
    const loaded = await loadIdentityKeys(identityPath);
    if (loaded.ok) return loaded.value;
    const generated = cryptoProvider.generateIdentity();
    await saveIdentityKeys(identityPath, generated);
    return generated;
  }
  return cryptoProvider.generateIdentity();
}

export async function createRoomServerRuntime(options: {
  config: RoomServerConfig;
  identityPath?: string;
  historyPath?: string;
  enableHistory?: boolean;
  logger?: (line: string) => void;
}): Promise<RoomServerService> {
  const crypto = new CifraChainCryptoProvider();
  const localKeys = await resolveOrCreateIdentity(crypto, options.identityPath);
  const history = new JsonlHistoryStore(
    options.historyPath ?? path.join(process.cwd(), '.netterm-chat', 'server-history.jsonl'),
    options.enableHistory ?? true,
  );

  return new RoomServerService({
    config: options.config,
    crypto,
    history,
    localKeys,
    logger: options.logger,
  });
}

export async function createPeerNodeRuntime(options: {
  config: PeerNodeConfig;
  terminal: TerminalOutputPort;
  downloadsDir?: string;
  identityPath?: string;
  historyPath?: string;
  enableHistory?: boolean;
}): Promise<PeerNodeService> {
  const crypto = new CifraChainCryptoProvider();
  const asciiConverter = new JimpAsciiConverter();
  const fileStore = new LocalFileStore(
    options.downloadsDir ?? path.join(process.cwd(), 'downloads'),
  );
  const history = new JsonlHistoryStore(
    options.historyPath ??
      path.join(process.cwd(), '.netterm-chat', `${options.config.mode}-history.jsonl`),
    options.enableHistory ?? true,
  );
  const localKeys = await resolveOrCreateIdentity(crypto, options.identityPath);

  return new PeerNodeService({
    config: options.config,
    crypto,
    asciiConverter,
    fileStore,
    history,
    terminal: options.terminal,
    localKeys,
  });
}

export async function createWebUiRuntime(options: {
  uiHost?: string;
  uiPort?: number;
  nick?: string;
  downloadsDir?: string;
  identityPath?: string;
  historyPath?: string;
  publicDir?: string;
}): Promise<{ readonly server: HttpUiServer; readonly controller: UiSessionController }> {
  const crypto = new CifraChainCryptoProvider();
  const asciiConverter = new JimpAsciiConverter();
  const fileStore = new LocalFileStore(
    options.downloadsDir ?? path.join(process.cwd(), 'downloads'),
  );
  const history = new JsonlHistoryStore(
    options.historyPath ?? path.join(process.cwd(), '.netterm-chat', 'ui-history.jsonl'),
    true,
  );
  const localKeys = await resolveOrCreateIdentity(
    crypto,
    options.identityPath ?? path.join(process.cwd(), '.netterm-chat', 'ui-identity.json'),
  );

  const controller = new UiSessionController({
    crypto,
    asciiConverter,
    fileStore,
    history,
    localKeys,
    initialNick: options.nick,
  });

  const server = new HttpUiServer({
    controller,
    publicDir: options.publicDir ?? path.join(process.cwd(), 'public'),
    host: options.uiHost ?? '127.0.0.1',
    port: options.uiPort ?? 3000,
  });

  return { server, controller };
}
