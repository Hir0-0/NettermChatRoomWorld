/**
 * REA Application Controller bridging the graphical Web UI with
 * RoomServerService and PeerNodeService (TCP Server, E2EE Client, and P2P Hamachi).
 *
 * Keeps terminal commands and modal/button interactions 100% synchronized.
 */

import { EventEmitter } from 'node:events';
import { PeerNodeService, type NodeUiEvent } from './peer-node-service.js';
import { RoomServerService } from './room-server-service.js';
import { parseCommandLine } from './command-parser.js';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  VALID_ANSI_COLORS,
  sanitizeAvatar,
  sanitizeBadge,
  sanitizeNickname,
  sanitizeStatus,
  type AnsiColorName,
  type AsciiCharsetMode,
  type ColoredAsciiStickerData,
  type CryptoSessionSnapshot,
  type LocalIdentityKeys,
  type NodeRole,
  type RoomUserSummary,
  type UserProfile,
} from '../domain/types.js';
import type {
  AsciiConverterPort,
  CryptoProviderPort,
  FileStorePort,
  HistoryStorePort,
  TerminalOutputPort,
} from '../ports/index.js';

export interface ConnectionStartRequest {
  readonly mode: NodeRole;
  readonly host: string;
  readonly port: number;
  readonly roomName?: string;
  readonly peerAddress?: string;
  readonly strictE2ee?: boolean;
}

export interface UiConnectionState {
  readonly connected: boolean;
  readonly status: 'disconnected' | 'connecting' | 'connected' | 'error';
  readonly mode: NodeRole | null;
  readonly host: string;
  readonly port: number;
  readonly roomName: string;
  readonly peerAddress: string;
  readonly strictE2ee: boolean;
  readonly displayEndpoint: string;
  readonly lastError: string | null;
}

export interface UiFullSnapshot {
  readonly connection: UiConnectionState;
  readonly profile: UserProfile;
  readonly identity: {
    readonly peerId: string;
    readonly fingerprint: string;
    readonly algorithm: string;
  };
  readonly users: readonly RoomUserSummary[];
  readonly hasLegacyClients: boolean;
  readonly sessions: readonly { peerNick: string; snapshot: CryptoSessionSnapshot }[];
  readonly downloadsDir: string;
}

class SilentUiTerminal implements TerminalOutputPort {
  writeLine(_line: string): void {}
  writeProgress(_line: string): void {}
  clearProgress(): void {}
  getColumns(): number {
    return 80;
  }
}

export class UiSessionController extends EventEmitter {
  private readonly crypto: CryptoProviderPort;
  private readonly asciiConverter: AsciiConverterPort;
  private readonly fileStore: FileStorePort;
  private readonly history: HistoryStorePort;
  private readonly localKeys: LocalIdentityKeys;
  private readonly serverKeys: LocalIdentityKeys;

  private profile: UserProfile;
  private roomServer: RoomServerService | null = null;
  private peerNode: PeerNodeService | null = null;

  private connection: UiConnectionState = {
    connected: false,
    status: 'disconnected',
    mode: null,
    host: '127.0.0.1',
    port: 4040,
    roomName: 'NetTerm CifraChain BBS',
    peerAddress: '',
    strictE2ee: false,
    displayEndpoint: 'desconectado',
    lastError: null,
  };

  private users: readonly RoomUserSummary[] = [];
  private hasLegacyClients = false;
  private sessions: readonly { peerNick: string; snapshot: CryptoSessionSnapshot }[] = [];

  constructor(deps: {
    crypto: CryptoProviderPort;
    asciiConverter: AsciiConverterPort;
    fileStore: FileStorePort;
    history: HistoryStorePort;
    localKeys: LocalIdentityKeys;
    initialNick?: string;
  }) {
    super();
    this.crypto = deps.crypto;
    this.asciiConverter = deps.asciiConverter;
    this.fileStore = deps.fileStore;
    this.history = deps.history;
    this.localKeys = deps.localKeys;
    this.serverKeys = deps.crypto.generateIdentity();

    this.profile = {
      nick: sanitizeNickname(deps.initialNick ?? `hiro_${deps.localKeys.peerId.slice(0, 4)}`),
      status: 'Online · CifraChain PQC',
      color: 'green',
      badge: 'PQC',
      avatar: 'ヒロ',
    };
  }

  getSnapshot(): UiFullSnapshot {
    return {
      connection: { ...this.connection },
      profile: { ...this.profile },
      identity: {
        peerId: this.localKeys.peerId,
        fingerprint: this.localKeys.fingerprint,
        algorithm: 'CifraChain Hybrid (ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM)',
      },
      users: this.users,
      hasLegacyClients: this.hasLegacyClients,
      sessions: this.sessions,
      downloadsDir: this.fileStore.downloadsDir,
    };
  }

  private broadcastState(): void {
    this.emit('ui-event', {
      type: 'state_snapshot',
      snapshot: this.getSnapshot(),
    });
  }

  private emitSystem(level: 'info' | 'warn' | 'security' | 'error', message: string): void {
    this.emit('ui-event', {
      type: 'system',
      level,
      message,
      timestamp: new Date().toISOString(),
    });
  }

  async connect(req: ConnectionStartRequest): Promise<Result<UiFullSnapshot, DomainError>> {
    await this.disconnect(true);

    const host = (req.host || (req.mode === 'client' ? '127.0.0.1' : '0.0.0.0')).trim();
    const port = Number.isInteger(req.port) && req.port >= 0 && req.port <= 65535 ? req.port : 4040;
    const roomName = (req.roomName || 'NetTerm CifraChain BBS').trim();
    const peerAddress = (req.peerAddress || '').trim();
    const strictE2ee = Boolean(req.strictE2ee);

    this.connection = {
      connected: false,
      status: 'connecting',
      mode: req.mode,
      host,
      port,
      roomName,
      peerAddress,
      strictE2ee,
      displayEndpoint: `${host}:${port}`,
      lastError: null,
    };
    this.broadcastState();

    const handleNodeEvent = (event: NodeUiEvent) => {
      if (event.type === 'users_updated') {
        this.users = event.users;
        this.hasLegacyClients = event.hasLegacyClients;
      } else if (event.type === 'crypto_updated') {
        this.sessions = event.sessions;
      } else if (event.type === 'profile_updated') {
        this.profile = event.profile;
      } else if (event.type === 'disconnected') {
        this.connection = {
          ...this.connection,
          connected: false,
          status: 'disconnected',
          displayEndpoint: 'desconectado',
          lastError: event.reason,
        };
      }
      this.emit('ui-event', event);
      if (
        event.type === 'users_updated' ||
        event.type === 'crypto_updated' ||
        event.type === 'profile_updated' ||
        event.type === 'disconnected'
      ) {
        this.broadcastState();
      }
    };

    try {
      if (req.mode === 'server') {
        const srv = new RoomServerService({
          config: {
            host,
            port,
            roomName,
            strictE2ee,
            ansiColors: true,
          },
          crypto: this.crypto,
          history: this.history,
          localKeys: this.serverKeys,
          logger: (line) => this.emitSystem('info', line),
        });

        const bound = await srv.start();
        this.roomServer = srv;

        // Also attach local host as an E2EE participant so host can chat directly from the UI
        const hostClient = new PeerNodeService({
          config: {
            mode: 'client',
            nick: this.profile.nick,
            status: this.profile.status,
            color: this.profile.color,
            badge: this.profile.badge,
            avatar: this.profile.avatar,
            serverHost: '127.0.0.1',
            serverPort: bound.port,
            ansiColors: false,
          },
          crypto: this.crypto,
          asciiConverter: this.asciiConverter,
          fileStore: this.fileStore,
          history: this.history,
          terminal: new SilentUiTerminal(),
          localKeys: this.localKeys,
          onEvent: handleNodeEvent,
        });

        const startRes = await hostClient.start();
        if (!startRes.ok) {
          await srv.stop();
          this.roomServer = null;
          this.connection = {
            ...this.connection,
            connected: false,
            status: 'error',
            lastError: startRes.error.message,
          };
          this.broadcastState();
          return startRes;
        }

        this.peerNode = hostClient;
        this.connection = {
          connected: true,
          status: 'connected',
          mode: 'server',
          host: bound.host,
          port: bound.port,
          roomName,
          peerAddress: '',
          strictE2ee,
          displayEndpoint: `${bound.host}:${bound.port}`,
          lastError: null,
        };
        this.users = hostClient.getKnownUsers();
        this.sessions = hostClient.getActivePeerSnapshots();
        this.broadcastState();
        return ok(this.getSnapshot());
      }

      if (req.mode === 'client') {
        const clientNode = new PeerNodeService({
          config: {
            mode: 'client',
            nick: this.profile.nick,
            status: this.profile.status,
            color: this.profile.color,
            badge: this.profile.badge,
            avatar: this.profile.avatar,
            serverHost: host,
            serverPort: port,
            ansiColors: false,
          },
          crypto: this.crypto,
          asciiConverter: this.asciiConverter,
          fileStore: this.fileStore,
          history: this.history,
          terminal: new SilentUiTerminal(),
          localKeys: this.localKeys,
          onEvent: handleNodeEvent,
        });

        const startRes = await clientNode.start();
        if (!startRes.ok) {
          this.connection = {
            ...this.connection,
            connected: false,
            status: 'error',
            lastError: startRes.error.message,
          };
          this.broadcastState();
          return startRes;
        }

        this.peerNode = clientNode;
        this.connection = {
          connected: true,
          status: 'connected',
          mode: 'client',
          host,
          port,
          roomName,
          peerAddress: '',
          strictE2ee: false,
          displayEndpoint: `${host}:${port}`,
          lastError: null,
        };
        this.users = clientNode.getKnownUsers();
        this.sessions = clientNode.getActivePeerSnapshots();
        this.broadcastState();
        return ok(this.getSnapshot());
      }

      // Direct P2P / Hamachi Mode (no central server)
      const initialPeers: Array<{ host: string; port: number }> = [];
      if (peerAddress) {
        const parts = peerAddress.split(':');
        const pHost = parts[0]?.trim() ?? '';
        const pPort = parts[1] ? Number.parseInt(parts[1], 10) : 4040;
        if (pHost) {
          initialPeers.push({ host: pHost, port: Number.isFinite(pPort) ? pPort : 4040 });
        }
      }

      const p2pNode = new PeerNodeService({
        config: {
          mode: 'p2p',
          nick: this.profile.nick,
          status: this.profile.status,
          color: this.profile.color,
          badge: this.profile.badge,
          avatar: this.profile.avatar,
          listenHost: host,
          listenPort: port,
          initialPeers,
          strictE2ee,
          ansiColors: false,
        },
        crypto: this.crypto,
        asciiConverter: this.asciiConverter,
        fileStore: this.fileStore,
        history: this.history,
        terminal: new SilentUiTerminal(),
        localKeys: this.localKeys,
        onEvent: handleNodeEvent,
      });

      const startRes = await p2pNode.start();
      if (!startRes.ok) {
        this.connection = {
          ...this.connection,
          connected: false,
          status: 'error',
          lastError: startRes.error.message,
        };
        this.broadcastState();
        return startRes;
      }

      this.peerNode = p2pNode;
      const bound = p2pNode.listenAddress;
      this.connection = {
        connected: true,
        status: 'connected',
        mode: 'p2p',
        host: bound.host,
        port: bound.port,
        roomName,
        peerAddress,
        strictE2ee,
        displayEndpoint: `${bound.host}:${bound.port}`,
        lastError: null,
      };
      this.users = p2pNode.getKnownUsers();
      this.sessions = p2pNode.getActivePeerSnapshots();
      this.broadcastState();
      return ok(this.getSnapshot());
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Erro desconhecido ao iniciar conexao';
      this.connection = {
        ...this.connection,
        connected: false,
        status: 'error',
        lastError: msg,
      };
      this.broadcastState();
      return err(domainError('TRANSPORT_CONNECT_FAILED', msg, cause));
    }
  }

  async disconnect(silent = false): Promise<UiFullSnapshot> {
    if (this.peerNode) {
      await this.peerNode.stop();
      this.peerNode = null;
    }
    if (this.roomServer) {
      await this.roomServer.stop();
      this.roomServer = null;
    }
    this.users = [];
    this.hasLegacyClients = false;
    this.sessions = [];
    this.connection = {
      ...this.connection,
      connected: false,
      status: 'disconnected',
      displayEndpoint: 'desconectado',
      lastError: null,
    };
    if (!silent) {
      this.emitSystem('info', '[REDE] Sessao encerrada.');
      this.broadcastState();
    }
    return this.getSnapshot();
  }

  updateProfile(partial: Partial<UserProfile>): UserProfile {
    const nextColor =
      partial.color && VALID_ANSI_COLORS.includes(partial.color)
        ? partial.color
        : this.profile.color;

    this.profile = {
      nick: partial.nick !== undefined ? sanitizeNickname(partial.nick) : this.profile.nick,
      status: partial.status !== undefined ? sanitizeStatus(partial.status) : this.profile.status,
      color: nextColor,
      badge: partial.badge !== undefined ? sanitizeBadge(partial.badge) : this.profile.badge,
      avatar: partial.avatar !== undefined ? sanitizeAvatar(partial.avatar) : this.profile.avatar,
    };

    if (this.peerNode) {
      this.profile = this.peerNode.updateProfile(this.profile);
    } else {
      this.emit('ui-event', { type: 'profile_updated', profile: this.profile });
    }
    this.broadcastState();
    return { ...this.profile };
  }

  async executeInput(input: string): Promise<Result<true, DomainError>> {
    const trimmed = input.trim();
    if (!trimmed) return ok(true);

    if (this.peerNode) {
      const keep = await this.peerNode.handleUserInput(trimmed);
      if (!keep) {
        await this.disconnect();
      }
      return ok(true);
    }

    // Allow local profile & inspection commands even before connecting
    const parsed = parseCommandLine(trimmed);
    switch (parsed.type) {
      case 'nick':
        if (parsed.newNick) {
          this.updateProfile({ nick: parsed.newNick });
          this.emitSystem('info', `[*] Apelido local atualizado para ${this.profile.nick}.`);
        }
        return ok(true);
      case 'status':
        this.updateProfile({ status: parsed.status });
        this.emitSystem('info', `[*] Status atualizado: ${this.profile.status || '(vazio)'}`);
        return ok(true);
      case 'badge':
        this.updateProfile({ badge: parsed.badge });
        this.emitSystem('info', `[*] Badge atualizado: ${this.profile.badge || '(vazio)'}`);
        return ok(true);
      case 'avatar':
        this.updateProfile({ avatar: parsed.avatar });
        this.emitSystem('info', `[*] Avatar atualizado: ${this.profile.avatar}`);
        return ok(true);
      case 'color':
        if (VALID_ANSI_COLORS.includes(parsed.colorName as AnsiColorName)) {
          this.updateProfile({ color: parsed.colorName as AnsiColorName });
          this.emitSystem('info', `[*] Cor atualizada para ${this.profile.color}.`);
        } else {
          this.emitSystem('error', `[ERRO] Cor invalida. Use: ${VALID_ANSI_COLORS.join(', ')}`);
        }
        return ok(true);
      case 'crypto':
        this.emitSystem(
          'info',
          `Identidade PQC local: ${this.localKeys.fingerprint} (ML-KEM-768 + ML-DSA-65 + ECDH P-256 + AES-256-GCM)`,
        );
        return ok(true);
      case 'help':
        this.emitSystem(
          'info',
          'Comandos: /nick, /status, /badge, /color, /users, /msg, /send, /sticker, /crypto, /connect — ou use os botoes na barra lateral direita!',
        );
        return ok(true);
      default:
        this.emitSystem(
          'warn',
          '[REDE] Voce esta desconectado. Clique em "Configurar Conexao" na barra lateral direita para iniciar servidor, conectar ou parear via Hamachi/P2P.',
        );
        return ok(true);
    }
  }

  verifyPeer(nick: string): Result<string, DomainError> {
    if (!this.peerNode) {
      return err(domainError('TRANSPORT_CLOSED', 'Nenhuma sessao ativa para verificar peer.'));
    }
    const res = this.peerNode.verifyPeerByNick(nick);
    if (res.ok) {
      this.emitSystem('info', `[VERIFICADO] Fingerprint de ${nick} confirmado: ${res.value}`);
    }
    return res;
  }

  async previewSticker(params: {
    dataB64: string;
    width?: number;
    mode?: AsciiCharsetMode;
  }): Promise<Result<ColoredAsciiStickerData, DomainError>> {
    const buffer = Buffer.from(params.dataB64, 'base64');
    return this.asciiConverter.renderStickerBuffer(buffer, {
      width: params.width ?? 42,
      mode: params.mode ?? 'blocks',
      compact: true,
      maxHeight: 24,
    });
  }

  async sendSticker(params: {
    fileName: string;
    dataB64: string;
    width?: number;
    mode?: AsciiCharsetMode;
    targetNick?: string;
  }): Promise<Result<true, DomainError>> {
    if (!this.peerNode) {
      return err(
        domainError(
          'TRANSPORT_CLOSED',
          'Conecte-se a uma sala ou peer P2P antes de enviar figurinhas ASCII.',
        ),
      );
    }
    const buffer = Buffer.from(params.dataB64, 'base64');
    return this.peerNode.sendAsciiStickerFromBuffer({
      fileName: params.fileName,
      buffer,
      width: params.width ?? 42,
      mode: params.mode ?? 'blocks',
      targetNick: params.targetNick,
    });
  }

  async sendFile(params: {
    fileName: string;
    dataB64: string;
    targetNick?: string;
  }): Promise<Result<true, DomainError>> {
    if (!this.peerNode) {
      return err(
        domainError(
          'TRANSPORT_CLOSED',
          'Conecte-se a uma sala ou peer P2P antes de enviar arquivos E2EE.',
        ),
      );
    }
    const buffer = Buffer.from(params.dataB64, 'base64');
    return this.peerNode.sendFileFromBuffer({
      fileName: params.fileName,
      buffer,
      targetNick: params.targetNick,
    });
  }
}
