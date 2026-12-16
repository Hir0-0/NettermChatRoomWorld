/**
 * Unified E2EE Client & Direct P2P / Hamachi Node Service.
 *
 * - In "client" mode: connects to a TCP BBS Room Server over a CifraChain Hybrid PQC tunnel
 *   and seals direct /msg payloads end-to-end (CCHY1 + ML-DSA-65) directly for the target peer.
 * - In "p2p" mode (Hamachi / VPN / LAN, zero central server): opens a local TCP listener and
 *   connects directly to one or more peers via IP:port with full Hybrid PQC E2EE for chat,
 *   chunked files (with SHA-256 verification), colored ASCII stickers, and automatic
 *   image-to-ASCII console rendering.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {
  colorize,
  formatBytes,
  formatProgressBar,
  formatTime,
  renderBbsBanner,
  renderCryptoInspection,
  renderHelpBox,
  renderUsersTable,
} from './bbs-formatter.js';
import { parseCommandLine } from './command-parser.js';
import { FileTransferService } from './file-transfer-service.js';
import type { AppPayload } from '../contracts/protocol.js';
import { NetTermStreamParser } from '../contracts/telnet.js';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  VALID_ANSI_COLORS,
  sanitizeAvatar,
  sanitizeBadge,
  sanitizeNickname,
  sanitizeStatus,
  type AnsiColorName,
  type AsciiCharsetMode,
  type ColoredAsciiSpan,
  type CryptoSessionSnapshot,
  type FileTransferProgress,
  type LocalIdentityKeys,
  type PeerPublicBundle,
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
import {
  EncryptedTcpLink,
  acceptEncryptedPeer,
  connectEncryptedPeer,
  detectIncomingProtocol,
} from '../providers/transport/tcp-link.js';

export type NodeUiEvent =
  | {
      readonly type: 'chat';
      readonly id: string;
      readonly scope: 'public' | 'private';
      readonly senderNick: string;
      readonly senderColor: AnsiColorName;
      readonly senderBadge: string;
      readonly senderAvatar: string;
      readonly targetNick?: string;
      readonly body: string;
      readonly timestamp: string;
      readonly encrypted: boolean;
      readonly isSelf: boolean;
      readonly e2eeTag?: string;
    }
  | {
      readonly type: 'ascii_sticker';
      readonly id: string;
      readonly senderNick: string;
      readonly senderColor: AnsiColorName;
      readonly senderBadge: string;
      readonly senderAvatar: string;
      readonly targetNick?: string;
      readonly fileName: string;
      readonly width: number;
      readonly height: number;
      readonly mode: AsciiCharsetMode;
      readonly rows: readonly (readonly ColoredAsciiSpan[])[];
      readonly plainText: string;
      readonly timestamp: string;
      readonly encrypted: boolean;
      readonly isSelf: boolean;
    }
  | {
      readonly type: 'system';
      readonly level: 'info' | 'warn' | 'security' | 'error';
      readonly message: string;
      readonly timestamp: string;
    }
  | {
      readonly type: 'users_updated';
      readonly users: readonly RoomUserSummary[];
      readonly hasLegacyClients: boolean;
    }
  | {
      readonly type: 'profile_updated';
      readonly profile: UserProfile;
    }
  | {
      readonly type: 'crypto_updated';
      readonly sessions: readonly { peerNick: string; snapshot: CryptoSessionSnapshot }[];
    }
  | {
      readonly type: 'file_progress';
      readonly progress: FileTransferProgress;
    }
  | {
      readonly type: 'file_received';
      readonly fileName: string;
      readonly savedPath: string;
      readonly totalBytes: number;
      readonly sha256: string;
      readonly senderNick: string;
      readonly isImage: boolean;
    }
  | {
      readonly type: 'disconnected';
      readonly reason: string;
    };

export interface PeerNodeConfig {
  readonly mode: 'client' | 'p2p';
  readonly nick: string;
  readonly status?: string;
  readonly color?: AnsiColorName;
  readonly badge?: string;
  readonly avatar?: string;
  /** Listen bind host in p2p mode (e.g. 0.0.0.0 or Hamachi 25.x.x.x IP) */
  readonly listenHost?: string;
  /** Listen port in p2p mode (default 4040) */
  readonly listenPort?: number;
  /** Remote server host in client mode */
  readonly serverHost?: string;
  /** Remote server port in client mode */
  readonly serverPort?: number;
  /** Optional initial peers to dial in p2p mode ("ip:port") */
  readonly initialPeers?: readonly { host: string; port: number }[];
  /** Reject legacy non-E2EE NetTerm dials in p2p mode */
  readonly strictE2ee?: boolean;
  readonly ansiColors?: boolean;
}

interface ActivePeerEntry {
  readonly peerId: string;
  nick: string;
  color: AnsiColorName;
  status: string;
  badge: string;
  avatar: string;
  readonly link?: EncryptedTcpLink;
  readonly legacySocket?: net.Socket;
  readonly transportMode: 'cifrachain-e2ee' | 'legacy-bbs';
}

export class PeerNodeService {
  private readonly config: PeerNodeConfig;
  private readonly crypto: CryptoProviderPort;
  private readonly asciiConverter: AsciiConverterPort;
  private readonly history: HistoryStorePort;
  private readonly fileTransfer: FileTransferService;
  private readonly terminal: TerminalOutputPort;
  private readonly localKeys: LocalIdentityKeys;
  private readonly onEvent?: (event: NodeUiEvent) => void;

  private profile: UserProfile;
  private serverLink: EncryptedTcpLink | null = null;
  private p2pServer: net.Server | null = null;
  private boundPort = 0;

  /** Direct P2P peers (keyed by peerId) */
  private readonly peers = new Map<string, ActivePeerEntry>();
  /** Room directory received from server in client mode */
  private roomUsers: readonly RoomUserSummary[] = [];
  private roomHasLegacyClients = false;
  /** Track locally verified fingerprints (TOFU / manual /crypto verify) */
  private readonly verifiedFingerprints = new Set<string>();
  private stopped = false;

  constructor(deps: {
    config: PeerNodeConfig;
    crypto: CryptoProviderPort;
    asciiConverter: AsciiConverterPort;
    fileStore: FileStorePort;
    history: HistoryStorePort;
    terminal: TerminalOutputPort;
    localKeys: LocalIdentityKeys;
    onEvent?: (event: NodeUiEvent) => void;
  }) {
    this.config = deps.config;
    this.crypto = deps.crypto;
    this.asciiConverter = deps.asciiConverter;
    this.history = deps.history;
    this.terminal = deps.terminal;
    this.localKeys = deps.localKeys;
    this.onEvent = deps.onEvent;
    this.profile = {
      nick: sanitizeNickname(deps.config.nick),
      status: sanitizeStatus(deps.config.status ?? 'Online · CifraChain PQC'),
      color: deps.config.color ?? 'cyan',
      badge: sanitizeBadge(deps.config.badge ?? 'PQC'),
      avatar: sanitizeAvatar(deps.config.avatar ?? '◈'),
    };
    this.fileTransfer = new FileTransferService({
      crypto: deps.crypto,
      fileStore: deps.fileStore,
      asciiConverter: deps.asciiConverter,
    });
  }

  get identity(): LocalIdentityKeys {
    return this.localKeys;
  }

  get currentNick(): string {
    return this.profile.nick;
  }

  get currentProfile(): UserProfile {
    return { ...this.profile };
  }

  get listenAddress(): { host: string; port: number } {
    return {
      host: this.config.listenHost ?? '0.0.0.0',
      port: this.boundPort || (this.config.listenPort ?? 4040),
    };
  }

  get isConnected(): boolean {
    if (this.config.mode === 'client') return this.serverLink !== null;
    return this.p2pServer !== null;
  }

  private emitUi(event: NodeUiEvent): void {
    this.onEvent?.(event);
  }

  private emitUsersAndCrypto(): void {
    const users = this.getKnownUsers();
    const hasLegacy =
      this.config.mode === 'client'
        ? this.roomHasLegacyClients
        : Array.from(this.peers.values()).some((p) => p.transportMode === 'legacy-bbs');
    this.emitUi({ type: 'users_updated', users, hasLegacyClients: hasLegacy });
    this.emitUi({ type: 'crypto_updated', sessions: this.getActivePeerSnapshots() });
  }

  /**
   * Updates user profile from either the User Modal or terminal commands,
   * automatically broadcasting `profile_update` to the server / P2P peers.
   */
  updateProfile(partial: Partial<UserProfile>): UserProfile {
    const prev = this.profile;
    const nextColor =
      partial.color && VALID_ANSI_COLORS.includes(partial.color) ? partial.color : prev.color;

    this.profile = {
      nick: partial.nick !== undefined ? sanitizeNickname(partial.nick) : prev.nick,
      status: partial.status !== undefined ? sanitizeStatus(partial.status) : prev.status,
      color: nextColor,
      badge: partial.badge !== undefined ? sanitizeBadge(partial.badge) : prev.badge,
      avatar: partial.avatar !== undefined ? sanitizeAvatar(partial.avatar) : prev.avatar,
    };

    this.sendToAllLinks({
      kind: 'profile_update',
      nick: this.profile.nick,
      status: this.profile.status,
      color: this.profile.color,
      badge: this.profile.badge,
      avatar: this.profile.avatar,
    });

    this.emitUi({ type: 'profile_updated', profile: this.currentProfile });
    return this.currentProfile;
  }

  verifyPeerByNick(targetNick: string): Result<string, DomainError> {
    const target = this.findPeerOrUserByNick(targetNick);
    if (!target || !target.fingerprint) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          `Peer "${targetNick}" nao encontrado ou sem chave PQC.`,
        ),
      );
    }
    this.verifiedFingerprints.add(target.fingerprint);
    for (const p of this.peers.values()) {
      if (p.link?.remoteBundle.fingerprint === target.fingerprint) {
        p.link.markVerified(true);
      }
    }
    this.emitUsersAndCrypto();
    return ok(target.fingerprint);
  }

  getActivePeerSnapshots(): Array<{
    peerNick: string;
    snapshot: ReturnType<EncryptedTcpLink['getSnapshot']>;
  }> {
    const list: Array<{
      peerNick: string;
      snapshot: ReturnType<EncryptedTcpLink['getSnapshot']>;
    }> = [];
    if (this.serverLink) {
      list.push({
        peerNick: `SERVER(${this.serverLink.remoteBundle.nick})`,
        snapshot: this.serverLink.getSnapshot(),
      });
    }
    for (const p of this.peers.values()) {
      if (p.link) {
        list.push({ peerNick: p.nick, snapshot: p.link.getSnapshot() });
      }
    }
    return list;
  }

  getKnownUsers(): readonly RoomUserSummary[] {
    if (this.config.mode === 'client') {
      return this.roomUsers.map((u) => ({
        ...u,
        verified: u.fingerprint ? this.verifiedFingerprints.has(u.fingerprint) : false,
      }));
    }
    return Array.from(this.peers.values()).map((p) => ({
      peerId: p.peerId,
      nick: p.nick,
      transportMode: p.transportMode,
      fingerprint: p.link?.remoteBundle.fingerprint ?? null,
      color: p.color,
      status: p.status,
      badge: p.badge,
      avatar: p.avatar,
      remoteAddress: p.link?.remoteAddress ?? `${p.legacySocket?.remoteAddress ?? 'legacy'}`,
      verified: p.link ? this.verifiedFingerprints.has(p.link.remoteBundle.fingerprint) : false,
      publicBundle: p.link?.remoteBundle,
    }));
  }

  async start(): Promise<Result<true, DomainError>> {
    const ansi = this.config.ansiColors ?? true;
    const modeLabel =
      this.config.mode === 'p2p'
        ? 'Modo P2P Direto / Hamachi (Sem Servidor Central)'
        : `Cliente TCP E2EE -> ${this.config.serverHost ?? '127.0.0.1'}:${this.config.serverPort ?? 4040}`;

    this.terminal.writeLine(
      renderBbsBanner({
        title: 'CIFRACHAIN NETTERM :: BBS CHAT P2P CRIPTOGRAFADO',
        modeLabel,
        nick: this.profile.nick,
        fingerprint: this.localKeys.fingerprint,
        e2eeActive: true,
        ansi,
      }).trimEnd(),
    );

    if (this.config.mode === 'client') {
      const host = this.config.serverHost ?? '127.0.0.1';
      const port = this.config.serverPort ?? 4040;
      const connRes = await connectEncryptedPeer({
        host,
        port,
        localKeys: this.localKeys,
        localNick: this.profile.nick,
        localRole: 'client',
        crypto: this.crypto,
      });
      if (!connRes.ok) {
        this.terminal.writeLine(colorize(`[ERRO] ${connRes.error.message}`, 'red', ansi));
        return connRes;
      }

      const link = connRes.value;
      this.serverLink = link;
      const snap = link.getSnapshot();
      const notice = `[OK] Tunel CifraChain Hybrid PQC estabelecido com servidor (${host}:${port}) | sessao=${snap.sessionId} | safety=${snap.safetyNumber}`;
      this.terminal.writeLine(colorize(notice, 'green', ansi));
      this.emitUi({
        type: 'system',
        level: 'info',
        message: notice,
        timestamp: new Date().toISOString(),
      });

      link.on('payload', (payload: AppPayload) => {
        void this.handleIncomingPayload(payload, link);
      });
      link.on('error', (errObj) => {
        const msg = `[SEGURANCA] ${errObj.code}: ${errObj.message}`;
        this.terminal.writeLine(colorize(msg, 'red', ansi));
        this.emitUi({
          type: 'system',
          level: 'error',
          message: msg,
          timestamp: new Date().toISOString(),
        });
      });
      link.on('close', (reason) => {
        if (!this.stopped) {
          const msg = `[INFO] Conexao com servidor encerrada (${reason}).`;
          this.terminal.writeLine(colorize(msg, 'yellow', ansi));
          this.emitUi({ type: 'disconnected', reason });
        }
        this.serverLink = null;
        this.emitUsersAndCrypto();
      });

      // Push full profile + request room directory
      link.sendPayload({
        kind: 'profile_update',
        nick: this.profile.nick,
        status: this.profile.status,
        color: this.profile.color,
        badge: this.profile.badge,
        avatar: this.profile.avatar,
      });
      link.sendPayload({ kind: 'users_request' });
      this.emitUsersAndCrypto();
      return ok(true);
    }

    // Direct P2P / Hamachi Mode (no central server)
    const listenHost = this.config.listenHost ?? '0.0.0.0';
    const listenPort = this.config.listenPort ?? 4040;

    const listenRes = await new Promise<Result<number, DomainError>>((resolve) => {
      const srv = net.createServer((socket) => {
        void this.handleIncomingP2pSocket(socket);
      });
      srv.once('error', (error) => {
        resolve(
          err(
            domainError(
              'TRANSPORT_CONNECT_FAILED',
              `Nao foi possivel abrir porta P2P ${listenHost}:${listenPort}: ${error.message}`,
              error,
            ),
          ),
        );
      });
      srv.listen(listenPort, listenHost, () => {
        const addr = srv.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : listenPort;
        this.p2pServer = srv;
        this.boundPort = actualPort;
        resolve(ok(actualPort));
      });
    });

    if (!listenRes.ok) {
      this.terminal.writeLine(colorize(`[ERRO] ${listenRes.error.message}`, 'red', ansi));
      return listenRes;
    }

    const listenMsg = `[P2P] No ouvindo em tcp://${listenHost}:${this.boundPort} (pronto para Hamachi/VPN/LAN).`;
    this.terminal.writeLine(colorize(listenMsg, 'green', ansi));
    this.terminal.writeLine(
      colorize(
        `[P2P] Use "/connect <IP_HAMACHI>:<PORTA>" para parear diretamente sem servidor central.`,
        'cyan',
        ansi,
      ),
    );
    this.emitUi({
      type: 'system',
      level: 'info',
      message: listenMsg,
      timestamp: new Date().toISOString(),
    });

    if (this.config.initialPeers && this.config.initialPeers.length > 0) {
      for (const target of this.config.initialPeers) {
        await this.connectToPeer(target.host, target.port);
      }
    }

    this.emitUsersAndCrypto();
    return ok(true);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.serverLink) {
      this.serverLink.close('cliente encerrado');
      this.serverLink = null;
    }
    for (const p of this.peers.values()) {
      if (p.link) p.link.close('peer encerrado');
      if (p.legacySocket && !p.legacySocket.destroyed) {
        p.legacySocket.end('\r\n[P2P] No encerrado.\r\n');
      }
    }
    this.peers.clear();

    if (this.p2pServer) {
      const srv = this.p2pServer;
      this.p2pServer = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
    this.emitUsersAndCrypto();
  }

  async connectToPeer(host: string, port: number): Promise<Result<EncryptedTcpLink, DomainError>> {
    const ansi = this.config.ansiColors ?? true;
    this.terminal.writeLine(
      colorize(`[P2P] Iniciando handshake CifraChain Hybrid PQC com ${host}:${port}...`, 'cyan', ansi),
    );

    const res = await connectEncryptedPeer({
      host,
      port,
      localKeys: this.localKeys,
      localNick: this.profile.nick,
      localRole: 'p2p',
      crypto: this.crypto,
    });

    if (!res.ok) {
      this.terminal.writeLine(colorize(`[ERRO P2P] ${res.error.message}`, 'red', ansi));
      this.emitUi({
        type: 'system',
        level: 'error',
        message: `[ERRO P2P] ${res.error.message}`,
        timestamp: new Date().toISOString(),
      });
      return res;
    }

    this.attachP2pLink(res.value);
    return res;
  }

  private async handleIncomingP2pSocket(socket: net.Socket): Promise<void> {
    const ansi = this.config.ansiColors ?? true;
    const detected = await detectIncomingProtocol(socket, 150);
    if (socket.destroyed) return;

    if (detected.mode === 'cifrachain-e2ee') {
      const linkRes = await acceptEncryptedPeer({
        socket,
        initialBuffer: detected.initialBuffer,
        localKeys: this.localKeys,
        localNick: this.profile.nick,
        localRole: 'p2p',
        crypto: this.crypto,
      });
      if (!linkRes.ok) {
        this.terminal.writeLine(
          colorize(`[SEGURANCA] Handshake P2P rejeitado: ${linkRes.error.message}`, 'red', ansi),
        );
        return;
      }
      this.attachP2pLink(linkRes.value);
      return;
    }

    if (this.config.strictE2ee) {
      socket.end(
        '[BLOQUEADO] Este no P2P aceita somente conexoes CifraChain E2EE (--strict-e2ee).\r\n',
      );
      return;
    }

    // Legacy NetTerm dial directly into a P2P node
    const peerId = `legacy-${crypto.randomBytes(4).toString('hex')}`;
    const nick = `netterm_${peerId.slice(-4)}`;
    const parser = new NetTermStreamParser({ echo: true });
    const entry: ActivePeerEntry = {
      peerId,
      nick,
      color: 'yellow',
      status: 'NetTerm Legado',
      badge: 'BBS',
      avatar: '>',
      legacySocket: socket,
      transportMode: 'legacy-bbs',
    };
    this.peers.set(peerId, entry);

    socket.write(
      renderBbsBanner({
        title: `P2P DIRETO COM ${this.profile.nick}`,
        modeLabel: 'Conexao Legada NetTerm -> No P2P (SEM E2EE)',
        nick,
        fingerprint: null,
        e2eeActive: false,
        ansi,
        crlf: true,
      }) + '> ',
    );

    const warnMsg = `[!] Peer legado NetTerm conectado diretamente (${nick}) — ATENCAO: canal em texto plano sem E2EE!`;
    this.terminal.writeLine(colorize(warnMsg, 'yellow', ansi));
    this.emitUi({
      type: 'system',
      level: 'security',
      message: warnMsg,
      timestamp: new Date().toISOString(),
    });
    this.emitUsersAndCrypto();

    const handleBuf = (buf: Buffer) => {
      const { lines, echoBytes } = parser.feed(buf);
      if (echoBytes.length > 0 && !socket.destroyed) socket.write(echoBytes);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const ts = new Date().toISOString();
        this.terminal.writeLine(
          `${colorize(`[${formatTime(ts)}]`, 'gray', ansi)} ${colorize(`[${entry.nick} | LEGADO]`, 'yellow', ansi)}> ${trimmed}`,
        );
        this.emitUi({
          type: 'chat',
          id: crypto.randomBytes(6).toString('hex'),
          scope: 'public',
          senderNick: entry.nick,
          senderColor: 'yellow',
          senderBadge: 'BBS',
          senderAvatar: '>',
          body: trimmed,
          timestamp: ts,
          encrypted: false,
          isSelf: false,
          e2eeTag: 'LEGADO',
        });
      }
    };

    if (detected.initialBuffer.length > 0) handleBuf(detected.initialBuffer);
    socket.on('data', handleBuf);
    socket.on('close', () => {
      this.peers.delete(peerId);
      const msg = `[-] Peer legado ${entry.nick} desconectou.`;
      this.terminal.writeLine(colorize(msg, 'yellow', ansi));
      this.emitUi({
        type: 'system',
        level: 'info',
        message: msg,
        timestamp: new Date().toISOString(),
      });
      this.emitUsersAndCrypto();
    });
  }

  private attachP2pLink(link: EncryptedTcpLink): void {
    const ansi = this.config.ansiColors ?? true;
    const bundle = link.remoteBundle;
    if (this.verifiedFingerprints.has(bundle.fingerprint)) {
      link.markVerified(true);
    }

    const entry: ActivePeerEntry = {
      peerId: bundle.peerId,
      nick: bundle.nick,
      color: 'green',
      status: 'Online · P2P Direto',
      badge: 'PQC',
      avatar: '◈',
      link,
      transportMode: 'cifrachain-e2ee',
    };
    this.peers.set(bundle.peerId, entry);

    // Synchronize full profile immediately on P2P link establishment
    link.sendPayload({
      kind: 'profile_update',
      nick: this.profile.nick,
      status: this.profile.status,
      color: this.profile.color,
      badge: this.profile.badge,
      avatar: this.profile.avatar,
    });

    const snap = link.getSnapshot();
    const pairMsg = `[E2EE P2P] Pareado com ${entry.nick} (${link.remoteAddress}) | Safety: ${snap.safetyNumber} | FP: ${bundle.fingerprint.slice(0, 19)}`;
    this.terminal.writeLine(colorize(pairMsg, 'green', ansi));
    this.emitUi({
      type: 'system',
      level: 'info',
      message: pairMsg,
      timestamp: new Date().toISOString(),
    });
    this.emitUsersAndCrypto();

    link.on('payload', (payload: AppPayload) => {
      void this.handleIncomingPayload(payload, link);
    });
    link.on('error', (errObj) => {
      const msg = `[SEGURANCA ${entry.nick}] ${errObj.code}: ${errObj.message}`;
      this.terminal.writeLine(colorize(msg, 'red', ansi));
      this.emitUi({
        type: 'system',
        level: 'error',
        message: msg,
        timestamp: new Date().toISOString(),
      });
    });
    link.on('close', (reason) => {
      this.peers.delete(bundle.peerId);
      if (!this.stopped) {
        const msg = `[-] Peer ${entry.nick} desconectou (${reason}).`;
        this.terminal.writeLine(colorize(msg, 'yellow', ansi));
        this.emitUi({
          type: 'system',
          level: 'info',
          message: msg,
          timestamp: new Date().toISOString(),
        });
      }
      this.emitUsersAndCrypto();
    });
  }

  /**
   * Converts an image buffer (PNG/JPG/BMP/GIF) into a compact colored ASCII sticker
   * and transmits it end-to-end encrypted over TCP (with monochrome fallback for NetTerm).
   */
  async sendAsciiStickerFromBuffer(params: {
    fileName: string;
    buffer: Buffer;
    width?: number;
    mode?: AsciiCharsetMode;
    targetNick?: string;
  }): Promise<Result<true, DomainError>> {
    const ansi = this.config.ansiColors ?? true;
    const stickerRes = await this.asciiConverter.renderStickerBuffer(params.buffer, {
      width: params.width ?? 42,
      mode: params.mode ?? 'blocks',
      compact: true,
      maxHeight: 24,
    });
    if (!stickerRes.ok) {
      this.terminal.writeLine(colorize(`[ERRO FIGURINHA] ${stickerRes.error.message}`, 'red', ansi));
      return stickerRes;
    }

    const s = stickerRes.value;
    const timestamp = new Date().toISOString();
    const id = crypto.randomBytes(6).toString('hex');
    const payload: Extract<AppPayload, { kind: 'ascii_sticker' }> = {
      kind: 'ascii_sticker',
      id,
      senderNick: this.profile.nick,
      senderColor: this.profile.color,
      senderBadge: this.profile.badge,
      senderAvatar: this.profile.avatar,
      targetNick: params.targetNick,
      fileName: params.fileName,
      width: s.width,
      height: s.height,
      mode: s.mode,
      rows: s.rows,
      plainText: s.plainText,
      timestamp,
    };

    if (this.config.mode === 'client') {
      if (!this.serverLink) {
        return err(domainError('TRANSPORT_CLOSED', 'Sem conexao ativa com o servidor'));
      }
      this.serverLink.sendPayload(payload);
    } else if (params.targetNick) {
      const target = this.findPeerOrUserByNick(params.targetNick);
      if (!target) {
        return err(domainError('TRANSPORT_CLOSED', `Peer "${params.targetNick}" nao encontrado`));
      }
      if (target.directLink) {
        target.directLink.sendPayload(payload);
      } else if (target.legacySocket && !target.legacySocket.destroyed) {
        const crlfArt = s.plainText.replace(/\r?\n/g, '\r\n');
        target.legacySocket.write(
          `\r\x1b[K[FIGURINHA ASCII de ${this.profile.nick} :: ${params.fileName}]\r\n${crlfArt}\r\n> `,
        );
      }
    } else {
      this.sendToAllLinks(payload);
    }

    this.terminal.writeLine(
      colorize(`[FIGURINHA E2EE -> ${params.targetNick ?? 'sala'}] ${params.fileName} (${s.width}x${s.height})`, 'cyan', ansi),
    );
    this.terminal.writeLine(s.ansiText);

    this.emitUi({
      type: 'ascii_sticker',
      id,
      senderNick: this.profile.nick,
      senderColor: this.profile.color,
      senderBadge: this.profile.badge,
      senderAvatar: this.profile.avatar,
      targetNick: params.targetNick,
      fileName: params.fileName,
      width: s.width,
      height: s.height,
      mode: s.mode,
      rows: s.rows,
      plainText: s.plainText,
      timestamp,
      encrypted: true,
      isSelf: true,
    });

    void this.history.append({
      timestamp,
      scope: 'ascii',
      sender: this.profile.nick,
      target: params.targetNick,
      encrypted: true,
      content: `[Figurinha ASCII: ${params.fileName} ${s.width}x${s.height}]`,
    });

    return ok(true);
  }

  /**
   * Sends a file buffer directly (used by Web UI file upload) over E2EE TCP chunks.
   */
  async sendFileFromBuffer(params: {
    fileName: string;
    buffer: Buffer;
    targetNick?: string;
  }): Promise<Result<true, DomainError>> {
    const tmpDir = path.join(process.cwd(), '.netterm-chat', 'outbound-tmp');
    await fs.mkdir(tmpDir, { recursive: true });
    const safeBase = path.basename(params.fileName).replace(/[^a-zA-Z0-9._-]/g, '_') || 'arquivo.bin';
    const tmpFile = path.join(tmpDir, `${Date.now()}_${safeBase}`);
    await fs.writeFile(tmpFile, params.buffer);
    try {
      await this.sendFileCommand(tmpFile, params.targetNick);
      return ok(true);
    } finally {
      await fs.rm(tmpFile, { force: true }).catch(() => {});
    }
  }

  /**
   * Executes a line typed by the user in the interactive terminal (command or chat message).
   * Returns `false` if the user requested `/quit`.
   */
  async handleUserInput(rawInput: string): Promise<boolean> {
    const trimmed = rawInput.trim();
    if (!trimmed) return true;
    const ansi = this.config.ansiColors ?? true;
    const parsed = parseCommandLine(trimmed);

    switch (parsed.type) {
      case 'help': {
        const text = renderHelpBox({ role: this.config.mode, ansi }).trimEnd();
        this.terminal.writeLine(text);
        this.emitUi({
          type: 'system',
          level: 'info',
          message:
            'Comandos: /nick, /status, /badge, /color, /users, /msg <nick> <texto>, /send <arquivo>, /sticker <imagem>, /ascii <imagem>, /crypto, /connect <ip:porta>, /clear',
          timestamp: new Date().toISOString(),
        });
        return true;
      }

      case 'nick': {
        if (!parsed.newNick) {
          this.terminal.writeLine('[USO] /nick <novo_apelido>');
          return true;
        }
        const oldNick = this.profile.nick;
        this.updateProfile({ nick: parsed.newNick });
        const msg = `[*] Apelido alterado: ${oldNick} -> ${this.profile.nick}`;
        this.terminal.writeLine(colorize(msg, 'cyan', ansi));
        this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
        return true;
      }

      case 'status': {
        this.updateProfile({ status: parsed.status });
        const msg = `[*] Status atualizado: ${this.profile.status || '(vazio)'}`;
        this.terminal.writeLine(colorize(msg, 'cyan', ansi));
        this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
        return true;
      }

      case 'badge': {
        this.updateProfile({ badge: parsed.badge });
        const msg = `[*] Badge atualizado: ${this.profile.badge || '(vazio)'}`;
        this.terminal.writeLine(colorize(msg, 'cyan', ansi));
        this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
        return true;
      }

      case 'avatar': {
        this.updateProfile({ avatar: parsed.avatar });
        const msg = `[*] Avatar atualizado: ${this.profile.avatar}`;
        this.terminal.writeLine(colorize(msg, 'cyan', ansi));
        this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
        return true;
      }

      case 'users': {
        if (this.config.mode === 'client' && this.serverLink) {
          this.serverLink.sendPayload({ kind: 'users_request' });
        }
        const users = this.getKnownUsers();
        const hasLegacy =
          this.config.mode === 'client'
            ? this.roomHasLegacyClients
            : Array.from(this.peers.values()).some((p) => p.transportMode === 'legacy-bbs');
        this.terminal.writeLine(renderUsersTable(users, hasLegacy, { ansi }).trimEnd());
        this.emitUsersAndCrypto();
        return true;
      }

      case 'crypto': {
        if (parsed.subcommand === 'verify' && parsed.targetNick) {
          const res = this.verifyPeerByNick(parsed.targetNick);
          if (!res.ok) {
            this.terminal.writeLine(colorize(`[ERRO] ${res.error.message}`, 'red', ansi));
            this.emitUi({
              type: 'system',
              level: 'error',
              message: res.error.message,
              timestamp: new Date().toISOString(),
            });
            return true;
          }
          const okMsg = `[VERIFICADO] Fingerprint de ${parsed.targetNick} marcado como confiavel: ${res.value}`;
          this.terminal.writeLine(colorize(okMsg, 'green', ansi));
          this.emitUi({
            type: 'system',
            level: 'info',
            message: okMsg,
            timestamp: new Date().toISOString(),
          });
          return true;
        }

        const inspection = renderCryptoInspection({
          localNick: this.profile.nick,
          localFingerprint: this.localKeys.fingerprint,
          sessions: this.getActivePeerSnapshots(),
          ansi,
        }).trimEnd();
        this.terminal.writeLine(inspection);
        this.emitUi({
          type: 'system',
          level: 'info',
          message: `Cifra ativa: CifraChain Hybrid PQC (ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM) | FP: ${this.localKeys.fingerprint}`,
          timestamp: new Date().toISOString(),
        });
        return true;
      }

      case 'connect': {
        if (this.config.mode !== 'p2p') {
          this.terminal.writeLine(
            '[INFO] /connect esta disponivel no modo P2P/Hamachi (npm run p2p).',
          );
          return true;
        }
        if (!parsed.host) {
          this.terminal.writeLine('[USO] /connect <ip>:<porta> (ex.: /connect 25.10.20.30:4040)');
          return true;
        }
        await this.connectToPeer(parsed.host, parsed.port);
        return true;
      }

      case 'msg': {
        if (!parsed.targetNick || !parsed.text) {
          this.terminal.writeLine('[USO] /msg <nick> <mensagem>');
          return true;
        }
        await this.sendPrivateMessage(parsed.targetNick, parsed.text);
        return true;
      }

      case 'send': {
        if (!parsed.filePath) {
          this.terminal.writeLine('[USO] /send <caminho_arquivo> [nick_destino]');
          return true;
        }
        await this.sendFileCommand(parsed.filePath, parsed.targetNick);
        return true;
      }

      case 'ascii': {
        if (!parsed.filePath) {
          this.terminal.writeLine(
            '[USO] /ascii <caminho_imagem> [largura] [standard|detailed|blocks|compact]',
          );
          return true;
        }
        if (parsed.sticker) {
          try {
            const buf = await fs.readFile(path.resolve(parsed.filePath));
            await this.sendAsciiStickerFromBuffer({
              fileName: path.basename(parsed.filePath),
              buffer: buf,
              width: parsed.width ?? 42,
              mode: parsed.mode ?? 'blocks',
            });
          } catch {
            this.terminal.writeLine(
              colorize(`[ERRO] Nao foi possivel abrir "${parsed.filePath}"`, 'red', ansi),
            );
          }
          return true;
        }
        await this.handleAsciiCommand(parsed);
        return true;
      }

      case 'history': {
        const entries = await this.history.readRecent(parsed.limit);
        this.terminal.writeLine(
          colorize(`--- HISTORICO LOCAL (${entries.length}) ---`, 'yellow', ansi),
        );
        for (const e of entries) {
          const badge = e.encrypted ? '[E2EE]' : '[PLANO]';
          this.terminal.writeLine(
            `[${formatTime(e.timestamp)}] ${badge} ${e.sender}: ${e.content}`,
          );
        }
        this.terminal.writeLine(colorize('-------------------------------', 'yellow', ansi));
        return true;
      }

      case 'color': {
        if (VALID_ANSI_COLORS.includes(parsed.colorName as AnsiColorName)) {
          this.updateProfile({ color: parsed.colorName as AnsiColorName });
          const msg = `[OK] Cor alterada para ${this.profile.color}.`;
          this.terminal.writeLine(colorize(msg, this.profile.color, ansi));
          this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
        } else {
          this.terminal.writeLine(`[ERRO] Opcoes: ${VALID_ANSI_COLORS.join(', ')}`);
        }
        return true;
      }

      case 'clear': {
        this.terminal.writeLine('\x1b[2J\x1b[H');
        return true;
      }

      case 'quit': {
        await this.stop();
        return false;
      }

      case 'unknown': {
        const msg = `[ERRO] Comando desconhecido: ${parsed.command}. Use /help.`;
        this.terminal.writeLine(colorize(msg, 'red', ansi));
        this.emitUi({ type: 'system', level: 'error', message: msg, timestamp: new Date().toISOString() });
        return true;
      }

      case 'chat': {
        const timestamp = new Date().toISOString();
        const id = crypto.randomBytes(6).toString('hex');
        const payload: AppPayload = {
          kind: 'chat',
          id,
          body: parsed.text,
          senderNick: this.profile.nick,
          senderColor: this.profile.color,
          senderBadge: this.profile.badge,
          senderAvatar: this.profile.avatar,
          timestamp,
        };

        if (this.config.mode === 'client') {
          if (!this.serverLink) {
            const msg = '[ERRO] Sem conexao ativa com o servidor.';
            this.terminal.writeLine(colorize(msg, 'red', ansi));
            this.emitUi({ type: 'system', level: 'error', message: msg, timestamp });
            return true;
          }
          this.serverLink.sendPayload(payload);
        } else {
          if (this.peers.size === 0) {
            const msg = '[INFO] Nenhum peer conectado. Use /connect <ip>:<porta> ou o botao Conectar.';
            this.terminal.writeLine(colorize(msg, 'yellow', ansi));
            this.emitUi({ type: 'system', level: 'warn', message: msg, timestamp });
            return true;
          }
          this.sendToAllLinks(payload);
          this.terminal.writeLine(
            `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[${this.profile.nick}]`, this.profile.color, ansi)}> ${parsed.text}`,
          );
          this.emitUi({
            type: 'chat',
            id,
            scope: 'public',
            senderNick: this.profile.nick,
            senderColor: this.profile.color,
            senderBadge: this.profile.badge,
            senderAvatar: this.profile.avatar,
            body: parsed.text,
            timestamp,
            encrypted: true,
            isSelf: true,
            e2eeTag: 'E2EE P2P',
          });
        }

        void this.history.append({
          timestamp,
          scope: 'public',
          sender: this.profile.nick,
          encrypted: true,
          content: parsed.text,
        });
        return true;
      }
    }
  }

  private findPeerOrUserByNick(nick: string): {
    nick: string;
    fingerprint: string | null;
    bundle?: PeerPublicBundle;
    directLink?: EncryptedTcpLink;
    legacySocket?: net.Socket;
  } | null {
    const needle = nick.trim().toLowerCase();
    for (const p of this.peers.values()) {
      if (p.nick.toLowerCase() === needle) {
        return {
          nick: p.nick,
          fingerprint: p.link?.remoteBundle.fingerprint ?? null,
          bundle: p.link?.remoteBundle,
          directLink: p.link,
          legacySocket: p.legacySocket,
        };
      }
    }
    for (const u of this.roomUsers) {
      if (u.nick.toLowerCase() === needle) {
        return {
          nick: u.nick,
          fingerprint: u.fingerprint,
          bundle: u.publicBundle,
        };
      }
    }
    return null;
  }

  private async sendPrivateMessage(targetNick: string, text: string): Promise<void> {
    const ansi = this.config.ansiColors ?? true;
    const timestamp = new Date().toISOString();
    const id = crypto.randomBytes(6).toString('hex');

    const target = this.findPeerOrUserByNick(targetNick);
    if (this.config.mode === 'p2p') {
      if (!target) {
        const msg = `[ERRO] Peer "${targetNick}" nao conectado.`;
        this.terminal.writeLine(colorize(msg, 'red', ansi));
        this.emitUi({ type: 'system', level: 'error', message: msg, timestamp });
        return;
      }
      if (target.directLink) {
        target.directLink.sendPayload({
          kind: 'direct_msg',
          id,
          senderNick: this.profile.nick,
          targetNick: target.nick,
          body: text,
          timestamp,
        });
        this.terminal.writeLine(
          `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE PM -> ${target.nick}]`, 'magenta', ansi)} ${text}`,
        );
      } else if (target.legacySocket && !target.legacySocket.destroyed) {
        target.legacySocket.write(`\r\x1b[K[PM de ${this.profile.nick}] ${text}\r\n> `);
        this.terminal.writeLine(
          `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[LEGADO PM -> ${target.nick}]`, 'yellow', ansi)} ${text}`,
        );
      }
      this.emitUi({
        type: 'chat',
        id,
        scope: 'private',
        senderNick: this.profile.nick,
        senderColor: this.profile.color,
        senderBadge: this.profile.badge,
        senderAvatar: this.profile.avatar,
        targetNick: target.nick,
        body: text,
        timestamp,
        encrypted: Boolean(target.directLink),
        isSelf: true,
        e2eeTag: target.directLink ? 'E2EE PM' : 'LEGADO PM',
      });
      void this.history.append({
        timestamp,
        scope: 'private',
        sender: this.profile.nick,
        target: target.nick,
        encrypted: Boolean(target.directLink),
        content: text,
      });
      return;
    }

    // Client mode via room server: seal with CifraChain CCHY1 envelope so server CANNOT read plaintext!
    if (!this.serverLink) {
      this.terminal.writeLine(colorize('[ERRO] Desconectado do servidor.', 'red', ansi));
      return;
    }
    if (!target) {
      const msg = `[ERRO] Usuario "${targetNick}" nao encontrado na sala (use /users).`;
      this.terminal.writeLine(colorize(msg, 'red', ansi));
      this.emitUi({ type: 'system', level: 'error', message: msg, timestamp });
      return;
    }
    if (!target.bundle) {
      const warn = `[SEGURANCA] "${target.nick}" e cliente legado NetTerm (sem chave PQC). Enviando PM em modo legado sem E2EE.`;
      this.terminal.writeLine(colorize(warn, 'yellow', ansi));
      this.emitUi({ type: 'system', level: 'security', message: warn, timestamp });
      this.serverLink.sendPayload({
        kind: 'direct_msg',
        id,
        senderNick: this.profile.nick,
        targetNick: target.nick,
        body: text,
        timestamp,
      });
      return;
    }

    const innerBytes = Buffer.from(
      JSON.stringify({ kind: 'pm', body: text, timestamp }),
      'utf8',
    );
    const sealed = this.crypto.sealCifraChainEnvelope(
      innerBytes,
      target.bundle,
      this.localKeys,
    );
    if (!sealed.ok) {
      this.terminal.writeLine(colorize(`[ERRO CRYPTO] ${sealed.error.message}`, 'red', ansi));
      return;
    }

    this.serverLink.sendPayload({
      kind: 'e2ee_relay',
      id,
      senderPeerId: this.localKeys.peerId,
      senderNick: this.profile.nick,
      targetNick: target.nick,
      envelopeB64: sealed.value.envelopeB64,
      signatureB64: sealed.value.signatureB64,
      timestamp,
    });

    this.terminal.writeLine(
      `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE CCHY1 PM -> ${target.nick}]`, 'magenta', ansi)} ${text}`,
    );
    this.emitUi({
      type: 'chat',
      id,
      scope: 'private',
      senderNick: this.profile.nick,
      senderColor: this.profile.color,
      senderBadge: this.profile.badge,
      senderAvatar: this.profile.avatar,
      targetNick: target.nick,
      body: text,
      timestamp,
      encrypted: true,
      isSelf: true,
      e2eeTag: 'CCHY1 E2EE',
    });
    void this.history.append({
      timestamp,
      scope: 'private',
      sender: this.profile.nick,
      target: target.nick,
      encrypted: true,
      content: text,
    });
  }

  private async sendFileCommand(filePath: string, targetNick?: string): Promise<void> {
    const ansi = this.config.ansiColors ?? true;

    const emitPayload = (payload: AppPayload): Result<true, DomainError> => {
      if (this.config.mode === 'client') {
        if (!this.serverLink) {
          return err(domainError('TRANSPORT_CLOSED', 'Desconectado do servidor'));
        }
        return this.serverLink.sendPayload(payload);
      }

      if (targetNick) {
        const target = this.findPeerOrUserByNick(targetNick);
        if (!target || !target.directLink) {
          return err(
            domainError(
              'TRANSPORT_CLOSED',
              `Peer E2EE "${targetNick}" nao encontrado ou legado sem suporte a arquivos`,
            ),
          );
        }
        return target.directLink.sendPayload(payload);
      }

      const encryptedPeers = Array.from(this.peers.values()).filter((p) => p.link);
      if (encryptedPeers.length === 0) {
        return err(domainError('TRANSPORT_CLOSED', 'Nenhum peer E2EE conectado para envio'));
      }
      for (const p of encryptedPeers) {
        p.link!.sendPayload(payload);
      }
      return ok(true);
    };

    const res = await this.fileTransfer.sendFile({
      filePath,
      senderNick: this.profile.nick,
      targetNick,
      emitPayload,
      onProgress: (progress) => {
        this.terminal.writeProgress(formatProgressBar(progress));
        this.emitUi({ type: 'file_progress', progress });
      },
    });
    this.terminal.clearProgress();

    if (!res.ok) {
      const msg = `[ERRO ENVIO] ${res.error.message}`;
      this.terminal.writeLine(colorize(msg, 'red', ansi));
      this.emitUi({
        type: 'system',
        level: 'error',
        message: msg,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const meta = res.value;
    const okMsg = `[OK] Arquivo E2EE enviado: "${meta.fileName}" (${formatBytes(meta.totalBytes)}) | SHA-256: ${meta.sha256.slice(0, 16)}...`;
    this.terminal.writeLine(colorize(okMsg, 'green', ansi));
    this.emitUi({
      type: 'system',
      level: 'info',
      message: okMsg,
      timestamp: new Date().toISOString(),
    });
    void this.history.append({
      timestamp: new Date().toISOString(),
      scope: 'file',
      sender: this.profile.nick,
      target: targetNick,
      encrypted: true,
      content: `Enviou ${meta.fileName} (${formatBytes(meta.totalBytes)}, sha256=${meta.sha256.slice(0, 16)})`,
    });
  }

  private async handleAsciiCommand(
    cmd: Extract<ReturnType<typeof parseCommandLine>, { type: 'ascii' }>,
  ): Promise<void> {
    const ansi = this.config.ansiColors ?? true;
    const cols = Math.max(24, Math.min(this.terminal.getColumns() - 4, 100));
    const width = cmd.width ?? (cmd.compact ? Math.min(48, cols) : Math.min(72, cols));

    const res = await this.asciiConverter.renderImageFile(cmd.filePath, {
      width,
      mode: cmd.mode,
      compact: cmd.compact,
    });

    if (!res.ok) {
      this.terminal.writeLine(colorize(`[ERRO ASCII] ${res.error.message}`, 'red', ansi));
      return;
    }

    const rendered = res.value;
    this.terminal.writeLine(
      colorize(
        `--- ASCII ART :: ${cmd.filePath} (${rendered.sourceWidth}x${rendered.sourceHeight} -> ${rendered.width}x${rendered.height} | modo=${rendered.mode}) ---`,
        'cyan',
        ansi,
      ),
    );
    this.terminal.writeLine(rendered.text);
    this.terminal.writeLine(
      colorize('------------------------------------------------------------', 'cyan', ansi),
    );

    if (cmd.broadcast) {
      this.sendToAllLinks({
        kind: 'ascii_art',
        id: crypto.randomBytes(6).toString('hex'),
        senderNick: this.profile.nick,
        fileName: cmd.filePath.split(/[\\/]/).pop() ?? 'imagem',
        width: rendered.width,
        height: rendered.height,
        mode: rendered.mode,
        art: rendered.text,
        timestamp: new Date().toISOString(),
      });
      this.terminal.writeLine(
        colorize('[OK] Arte ASCII transmitida para a sala/peers conectados.', 'green', ansi),
      );
    }
  }

  private sendToAllLinks(payload: AppPayload): void {
    if (this.serverLink) {
      this.serverLink.sendPayload(payload);
    }
    for (const p of this.peers.values()) {
      if (p.link) {
        p.link.sendPayload(payload);
      } else if (p.legacySocket && !p.legacySocket.destroyed) {
        if (payload.kind === 'chat') {
          p.legacySocket.write(
            `\r\x1b[K[${formatTime(payload.timestamp)}] [${payload.senderNick}]> ${payload.body}\r\n> `,
          );
        } else if (payload.kind === 'ascii_sticker') {
          const crlfArt = payload.plainText.replace(/\r?\n/g, '\r\n');
          p.legacySocket.write(
            `\r\x1b[K[FIGURINHA ASCII de ${payload.senderNick} :: ${payload.fileName}]\r\n${crlfArt}\r\n> `,
          );
        }
      }
    }
  }

  private async handleIncomingPayload(
    payload: AppPayload,
    sourceLink: EncryptedTcpLink,
  ): Promise<void> {
    const ansi = this.config.ansiColors ?? true;

    switch (payload.kind) {
      case 'chat': {
        const isSelf =
          this.config.mode === 'client' &&
          payload.senderNick.toLowerCase() === this.profile.nick.toLowerCase();
        const isLegacy = payload.senderNick.includes('[LEGADO]');

        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(`[${payload.senderNick}]`, payload.senderColor ?? 'cyan', ansi)}> ${payload.body}`,
        );
        this.emitUi({
          type: 'chat',
          id: payload.id,
          scope: 'public',
          senderNick: payload.senderNick,
          senderColor: payload.senderColor ?? (isLegacy ? 'yellow' : 'cyan'),
          senderBadge: payload.senderBadge ?? (isLegacy ? 'BBS' : 'PQC'),
          senderAvatar: payload.senderAvatar ?? (isLegacy ? '>' : '◈'),
          body: payload.body,
          timestamp: payload.timestamp,
          encrypted: !isLegacy,
          isSelf,
          e2eeTag: isLegacy ? 'LEGADO' : 'E2EE',
        });
        void this.history.append({
          timestamp: payload.timestamp,
          scope: 'public',
          sender: payload.senderNick,
          encrypted: !isLegacy,
          content: payload.body,
        });
        return;
      }

      case 'direct_msg': {
        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE PM de ${payload.senderNick}]`, 'magenta', ansi)} ${payload.body}`,
        );
        this.emitUi({
          type: 'chat',
          id: payload.id,
          scope: 'private',
          senderNick: payload.senderNick,
          senderColor: 'magenta',
          senderBadge: 'PM',
          senderAvatar: '◈',
          targetNick: this.profile.nick,
          body: payload.body,
          timestamp: payload.timestamp,
          encrypted: !payload.senderNick.includes('LEGADO'),
          isSelf: false,
          e2eeTag: payload.senderNick.includes('LEGADO') ? 'LEGADO PM' : 'E2EE PM',
        });
        void this.history.append({
          timestamp: payload.timestamp,
          scope: 'private',
          sender: payload.senderNick,
          target: this.profile.nick,
          encrypted: true,
          content: payload.body,
        });
        return;
      }

      case 'e2ee_relay': {
        const senderUser = this.roomUsers.find((u) => u.peerId === payload.senderPeerId);
        const senderBundle = senderUser?.publicBundle;
        if (!senderBundle) {
          this.terminal.writeLine(
            colorize(
              `[SEGURANCA] Envelope E2EE recebido de ${payload.senderNick}, mas chave publica nao encontrada no diretorio.`,
              'red',
              ansi,
            ),
          );
          return;
        }
        const opened = this.crypto.openCifraChainEnvelope(
          payload.envelopeB64,
          payload.signatureB64,
          senderBundle,
          this.localKeys,
        );
        if (!opened.ok) {
          this.terminal.writeLine(
            colorize(
              `[SEGURANCA] Falha ao abrir envelope E2EE CCHY1 de ${payload.senderNick}: ${opened.error.message}`,
              'red',
              ansi,
            ),
          );
          return;
        }
        try {
          const parsed = JSON.parse(Buffer.from(opened.value).toString('utf8')) as {
            body?: string;
            timestamp?: string;
          };
          const ts = parsed.timestamp ?? payload.timestamp;
          const body = parsed.body ?? '';
          this.terminal.writeLine(
            `${colorize(`[${formatTime(ts)}]`, 'gray', ansi)} ${colorize(`[E2EE CCHY1 PM de ${payload.senderNick}]`, 'magenta', ansi)} ${body}`,
          );
          this.emitUi({
            type: 'chat',
            id: payload.id,
            scope: 'private',
            senderNick: payload.senderNick,
            senderColor: senderUser?.color ?? 'magenta',
            senderBadge: senderUser?.badge ?? 'CCHY1',
            senderAvatar: senderUser?.avatar ?? '◈',
            targetNick: this.profile.nick,
            body,
            timestamp: ts,
            encrypted: true,
            isSelf: false,
            e2eeTag: 'CCHY1 E2EE',
          });
          void this.history.append({
            timestamp: ts,
            scope: 'private',
            sender: payload.senderNick,
            target: this.profile.nick,
            encrypted: true,
            content: body,
          });
        } catch {
          this.terminal.writeLine(
            colorize('[SEGURANCA] Conteudo interno invalido no envelope E2EE.', 'red', ansi),
          );
        }
        return;
      }

      case 'nick_change': {
        const entry = this.peers.get(sourceLink.remoteBundle.peerId);
        if (entry) {
          const oldNick = entry.nick;
          entry.nick = sanitizeNickname(payload.newNick);
          const msg = `[*] Peer ${oldNick} agora se chama ${entry.nick}.`;
          this.terminal.writeLine(colorize(msg, 'cyan', ansi));
          this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
          this.emitUsersAndCrypto();
        }
        return;
      }

      case 'profile_update': {
        const entry = this.peers.get(sourceLink.remoteBundle.peerId);
        if (entry) {
          const oldNick = entry.nick;
          entry.nick = sanitizeNickname(payload.nick);
          entry.status = sanitizeStatus(payload.status);
          entry.color = VALID_ANSI_COLORS.includes(payload.color) ? payload.color : entry.color;
          entry.badge = sanitizeBadge(payload.badge);
          entry.avatar = sanitizeAvatar(payload.avatar);
          if (oldNick !== entry.nick) {
            const msg = `[*] Peer ${oldNick} agora se chama ${entry.nick}.`;
            this.terminal.writeLine(colorize(msg, 'cyan', ansi));
            this.emitUi({ type: 'system', level: 'info', message: msg, timestamp: new Date().toISOString() });
          }
          this.emitUsersAndCrypto();
        }
        return;
      }

      case 'users_directory': {
        this.roomUsers = payload.users;
        this.roomHasLegacyClients = payload.hasLegacyClients;
        this.emitUsersAndCrypto();
        return;
      }

      case 'system_notice': {
        const color: AnsiColorName =
          payload.level === 'security' ? 'yellow' : payload.level === 'warn' ? 'red' : 'cyan';
        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(payload.message, color, ansi)}`,
        );
        this.emitUi({
          type: 'system',
          level: payload.level,
          message: payload.message,
          timestamp: payload.timestamp,
        });
        return;
      }

      case 'ascii_art': {
        this.terminal.writeLine(
          colorize(
            `\n--- ASCII ART de ${payload.senderNick} :: ${payload.fileName} (${payload.width}x${payload.height} | ${payload.mode}) ---`,
            'cyan',
            ansi,
          ),
        );
        this.terminal.writeLine(payload.art);
        this.terminal.writeLine(
          colorize('------------------------------------------------------------', 'cyan', ansi),
        );
        this.emitUi({
          type: 'ascii_sticker',
          id: payload.id,
          senderNick: payload.senderNick,
          senderColor: 'cyan',
          senderBadge: 'ASCII',
          senderAvatar: '◈',
          fileName: payload.fileName,
          width: payload.width,
          height: payload.height,
          mode: payload.mode,
          rows: payload.art.split('\n').map((line) => [{ fg: '#54d930', text: line }]),
          plainText: payload.art,
          timestamp: payload.timestamp,
          encrypted: true,
          isSelf: false,
        });
        return;
      }

      case 'ascii_sticker': {
        this.terminal.writeLine(
          colorize(
            `\n--- FIGURINHA ASCII de ${payload.senderNick} :: ${payload.fileName} (${payload.width}x${payload.height}) ---`,
            'cyan',
            ansi,
          ),
        );
        this.terminal.writeLine(payload.plainText);
        this.terminal.writeLine(
          colorize('------------------------------------------------------------', 'cyan', ansi),
        );
        this.emitUi({
          type: 'ascii_sticker',
          id: payload.id,
          senderNick: payload.senderNick,
          senderColor: payload.senderColor ?? 'cyan',
          senderBadge: payload.senderBadge ?? 'PQC',
          senderAvatar: payload.senderAvatar ?? '◈',
          targetNick: payload.targetNick,
          fileName: payload.fileName,
          width: payload.width,
          height: payload.height,
          mode: payload.mode,
          rows: payload.rows,
          plainText: payload.plainText,
          timestamp: payload.timestamp,
          encrypted: true,
          isSelf: false,
        });
        return;
      }

      case 'file_start': {
        const startRes = this.fileTransfer.handleFileStart(payload);
        if (!startRes.ok) {
          this.terminal.writeLine(
            colorize(`[ERRO ARQUIVO] ${startRes.error.message}`, 'red', ansi),
          );
          return;
        }
        const msg = `[RECEBENDO E2EE] "${payload.fileName}" (${formatBytes(payload.totalBytes)}) de ${payload.senderNick}...`;
        this.terminal.writeLine(colorize(msg, 'cyan', ansi));
        this.emitUi({
          type: 'system',
          level: 'info',
          message: msg,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      case 'file_chunk': {
        const progRes = this.fileTransfer.handleFileChunk(payload);
        if (progRes.ok) {
          this.terminal.writeProgress(formatProgressBar(progRes.value));
          this.emitUi({ type: 'file_progress', progress: progRes.value });
        }
        return;
      }

      case 'file_complete': {
        this.terminal.clearProgress();
        const cols = Math.max(24, Math.min(this.terminal.getColumns() - 4, 80));
        const doneRes = await this.fileTransfer.handleFileComplete(payload, {
          asciiWidth: Math.min(68, cols),
        });
        if (!doneRes.ok) {
          this.terminal.writeLine(
            colorize(`[ERRO INTEGRIDADE] ${doneRes.error.message}`, 'red', ansi),
          );
          this.emitUi({
            type: 'system',
            level: 'error',
            message: `[ERRO INTEGRIDADE] ${doneRes.error.message}`,
            timestamp: new Date().toISOString(),
          });
          sourceLink.sendPayload({
            kind: 'file_ack',
            transferId: payload.transferId,
            ok: false,
            message: doneRes.error.message,
          });
          return;
        }

        const completed = doneRes.value;
        const okMsg = `[ARQUIVO RECEBIDO & VERIFICADO SHA-256] "${completed.metadata.fileName}" salvo em: ${completed.savedPath}`;
        this.terminal.writeLine(colorize(okMsg, 'green', ansi));
        this.emitUi({
          type: 'file_received',
          fileName: completed.metadata.fileName,
          savedPath: completed.savedPath,
          totalBytes: completed.metadata.totalBytes,
          sha256: completed.metadata.sha256,
          senderNick: completed.metadata.senderNick,
          isImage: completed.metadata.isImage,
        });

        if (completed.asciiPreview) {
          this.terminal.writeLine(
            colorize(
              `--- PREVIEW ASCII AUTOMATICO (${completed.metadata.fileName} :: ${completed.asciiPreview.width}x${completed.asciiPreview.height}) ---`,
              'cyan',
              ansi,
            ),
          );
          this.terminal.writeLine(completed.asciiPreview.text);
          this.terminal.writeLine(
            colorize(
              '--------------------------------------------------------------------',
              'cyan',
              ansi,
            ),
          );

          // Also surface received images as a colored ASCII sticker in the Web UI!
          if (completed.asciiPreview.coloredRows) {
            this.emitUi({
              type: 'ascii_sticker',
              id: crypto.randomBytes(6).toString('hex'),
              senderNick: completed.metadata.senderNick,
              senderColor: 'cyan',
              senderBadge: 'IMG',
              senderAvatar: '◈',
              fileName: completed.metadata.fileName,
              width: completed.asciiPreview.width,
              height: completed.asciiPreview.height,
              mode: completed.asciiPreview.mode,
              rows: completed.asciiPreview.coloredRows,
              plainText: completed.asciiPreview.text,
              timestamp: new Date().toISOString(),
              encrypted: true,
              isSelf: false,
            });
          }
        }

        sourceLink.sendPayload({
          kind: 'file_ack',
          transferId: payload.transferId,
          ok: true,
          message: `Arquivo "${completed.metadata.fileName}" recebido e verificado (SHA-256 OK).`,
        });

        void this.history.append({
          timestamp: new Date().toISOString(),
          scope: 'file',
          sender: completed.metadata.senderNick,
          target: this.profile.nick,
          encrypted: true,
          content: `Recebeu ${completed.metadata.fileName} -> ${completed.savedPath}`,
        });
        return;
      }

      case 'file_ack': {
        this.terminal.writeLine(
          colorize(
            `[CONFIRMACAO DE ARQUIVO] ${payload.message}`,
            payload.ok ? 'green' : 'red',
            ansi,
          ),
        );
        this.emitUi({
          type: 'system',
          level: payload.ok ? 'info' : 'error',
          message: `[CONFIRMACAO DE ARQUIVO] ${payload.message}`,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      default:
        return;
    }
  }
}
