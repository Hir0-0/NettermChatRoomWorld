/**
 * Unified E2EE Client & Direct P2P / Hamachi Node Service.
 *
 * - In "client" mode: connects to a TCP BBS Room Server over a CifraChain Hybrid PQC tunnel
 *   and seals direct /msg payloads end-to-end (CCHY1 + ML-DSA-65) directly for the target peer.
 * - In "p2p" mode (Hamachi / VPN / LAN, zero central server): opens a local TCP listener and
 *   connects directly to one or more peers via IP:port with full Hybrid PQC E2EE for chat,
 *   chunked files (with SHA-256 verification), and automatic image-to-ASCII console rendering.
 */

import crypto from 'node:crypto';
import net from 'node:net';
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
  sanitizeNickname,
  type AnsiColorName,
  type LocalIdentityKeys,
  type PeerPublicBundle,
  type RoomUserSummary,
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

export interface PeerNodeConfig {
  readonly mode: 'client' | 'p2p';
  readonly nick: string;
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

  private nick: string;
  private nickColor: AnsiColorName = 'cyan';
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
  }) {
    this.config = deps.config;
    this.crypto = deps.crypto;
    this.asciiConverter = deps.asciiConverter;
    this.history = deps.history;
    this.terminal = deps.terminal;
    this.localKeys = deps.localKeys;
    this.nick = sanitizeNickname(deps.config.nick);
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
    return this.nick;
  }

  get listenAddress(): { host: string; port: number } {
    return {
      host: this.config.listenHost ?? '0.0.0.0',
      port: this.boundPort || (this.config.listenPort ?? 4040),
    };
  }

  getActivePeerSnapshots(): Array<{ peerNick: string; snapshot: ReturnType<EncryptedTcpLink['getSnapshot']> }> {
    const list: Array<{ peerNick: string; snapshot: ReturnType<EncryptedTcpLink['getSnapshot']> }> = [];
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
      color: p.transportMode === 'cifrachain-e2ee' ? 'green' : 'yellow',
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
        nick: this.nick,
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
        localNick: this.nick,
        localRole: 'client',
        crypto: this.crypto,
      });
      if (!connRes.ok) {
        this.terminal.writeLine(
          colorize(`[ERRO] ${connRes.error.message}`, 'red', ansi),
        );
        return connRes;
      }

      const link = connRes.value;
      this.serverLink = link;
      const snap = link.getSnapshot();
      this.terminal.writeLine(
        colorize(
          `[OK] Tunel CifraChain Hybrid PQC estabelecido com servidor (${host}:${port}) | sessao=${snap.sessionId} | safety=${snap.safetyNumber}`,
          'green',
          ansi,
        ),
      );

      link.on('payload', (payload: AppPayload) => {
        void this.handleIncomingPayload(payload, link);
      });
      link.on('error', (errObj) => {
        this.terminal.writeLine(
          colorize(`[SEGURANCA] ${errObj.code}: ${errObj.message}`, 'red', ansi),
        );
      });
      link.on('close', (reason) => {
        if (!this.stopped) {
          this.terminal.writeLine(
            colorize(`[INFO] Conexao com servidor encerrada (${reason}).`, 'yellow', ansi),
          );
        }
        this.serverLink = null;
      });
      link.sendPayload({ kind: 'users_request' });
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

    this.terminal.writeLine(
      colorize(
        `[P2P] No ouvindo em tcp://${listenHost}:${this.boundPort} (pronto para Hamachi/VPN/LAN).`,
        'green',
        ansi,
      ),
    );
    this.terminal.writeLine(
      colorize(
        `[P2P] Use "/connect <IP_HAMACHI>:<PORTA>" para parear diretamente sem servidor central.`,
        'cyan',
        ansi,
      ),
    );

    if (this.config.initialPeers && this.config.initialPeers.length > 0) {
      for (const target of this.config.initialPeers) {
        await this.connectToPeer(target.host, target.port);
      }
    }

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
      localNick: this.nick,
      localRole: 'p2p',
      crypto: this.crypto,
    });

    if (!res.ok) {
      this.terminal.writeLine(colorize(`[ERRO P2P] ${res.error.message}`, 'red', ansi));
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
        localNick: this.nick,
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
      legacySocket: socket,
      transportMode: 'legacy-bbs',
    };
    this.peers.set(peerId, entry);

    socket.write(
      renderBbsBanner({
        title: `P2P DIRETO COM ${this.nick}`,
        modeLabel: 'Conexao Legada NetTerm -> No P2P (SEM E2EE)',
        nick,
        fingerprint: null,
        e2eeActive: false,
        ansi,
        crlf: true,
      }) + '> ',
    );

    this.terminal.writeLine(
      colorize(
        `[!] Peer legado NetTerm conectado diretamente (${nick}) — ATENCAO: canal em texto plano sem E2EE!`,
        'yellow',
        ansi,
      ),
    );

    const handleBuf = (buf: Buffer) => {
      const { lines, echoBytes } = parser.feed(buf);
      if (echoBytes.length > 0 && !socket.destroyed) socket.write(echoBytes);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        this.terminal.writeLine(
          `${colorize(`[${formatTime()}]`, 'gray', ansi)} ${colorize(`[${entry.nick} | LEGADO]`, 'yellow', ansi)}> ${trimmed}`,
        );
      }
    };

    if (detected.initialBuffer.length > 0) handleBuf(detected.initialBuffer);
    socket.on('data', handleBuf);
    socket.on('close', () => {
      this.peers.delete(peerId);
      this.terminal.writeLine(
        colorize(`[-] Peer legado ${entry.nick} desconectou.`, 'yellow', ansi),
      );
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
      link,
      transportMode: 'cifrachain-e2ee',
    };
    this.peers.set(bundle.peerId, entry);

    const snap = link.getSnapshot();
    this.terminal.writeLine(
      colorize(
        `[E2EE P2P] Pareado com ${entry.nick} (${link.remoteAddress}) | Safety: ${snap.safetyNumber} | FP: ${bundle.fingerprint.slice(0, 19)}`,
        'green',
        ansi,
      ),
    );

    link.on('payload', (payload: AppPayload) => {
      void this.handleIncomingPayload(payload, link);
    });
    link.on('error', (errObj) => {
      this.terminal.writeLine(
        colorize(`[SEGURANCA ${entry.nick}] ${errObj.code}: ${errObj.message}`, 'red', ansi),
      );
    });
    link.on('close', (reason) => {
      this.peers.delete(bundle.peerId);
      if (!this.stopped) {
        this.terminal.writeLine(
          colorize(`[-] Peer ${entry.nick} desconectou (${reason}).`, 'yellow', ansi),
        );
      }
    });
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
        this.terminal.writeLine(
          renderHelpBox({ role: this.config.mode, ansi }).trimEnd(),
        );
        return true;
      }

      case 'nick': {
        if (!parsed.newNick) {
          this.terminal.writeLine('[USO] /nick <novo_apelido>');
          return true;
        }
        const oldNick = this.nick;
        this.nick = sanitizeNickname(parsed.newNick);
        this.terminal.writeLine(
          colorize(`[*] Apelido alterado: ${oldNick} -> ${this.nick}`, 'cyan', ansi),
        );
        this.sendToAllLinks({ kind: 'nick_change', newNick: this.nick });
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
        return true;
      }

      case 'crypto': {
        if (parsed.subcommand === 'verify' && parsed.targetNick) {
          const target = this.findPeerOrUserByNick(parsed.targetNick);
          if (!target || !target.fingerprint) {
            this.terminal.writeLine(
              colorize(
                `[ERRO] Peer "${parsed.targetNick}" nao encontrado ou sem chave PQC.`,
                'red',
                ansi,
              ),
            );
            return true;
          }
          this.verifiedFingerprints.add(target.fingerprint);
          for (const p of this.peers.values()) {
            if (p.link?.remoteBundle.fingerprint === target.fingerprint) {
              p.link.markVerified(true);
            }
          }
          this.terminal.writeLine(
            colorize(
              `[VERIFICADO] Fingerprint de ${target.nick} marcado como confiavel: ${target.fingerprint}`,
              'green',
              ansi,
            ),
          );
          return true;
        }

        this.terminal.writeLine(
          renderCryptoInspection({
            localNick: this.nick,
            localFingerprint: this.localKeys.fingerprint,
            sessions: this.getActivePeerSnapshots(),
            ansi,
          }).trimEnd(),
        );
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
          this.nickColor = parsed.colorName as AnsiColorName;
          this.terminal.writeLine(
            colorize(`[OK] Cor local alterada para ${this.nickColor}.`, this.nickColor, ansi),
          );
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
        this.terminal.writeLine(
          colorize(`[ERRO] Comando desconhecido: ${parsed.command}. Use /help.`, 'red', ansi),
        );
        return true;
      }

      case 'chat': {
        const timestamp = new Date().toISOString();
        const payload: AppPayload = {
          kind: 'chat',
          id: crypto.randomBytes(6).toString('hex'),
          body: parsed.text,
          senderNick: this.nick,
          timestamp,
        };

        if (this.config.mode === 'client') {
          if (!this.serverLink) {
            this.terminal.writeLine(colorize('[ERRO] Sem conexao ativa com o servidor.', 'red', ansi));
            return true;
          }
          this.serverLink.sendPayload(payload);
        } else {
          if (this.peers.size === 0) {
            this.terminal.writeLine(
              colorize(
                '[INFO] Nenhum peer conectado. Use /connect <ip>:<porta> para parear.',
                'yellow',
                ansi,
              ),
            );
            return true;
          }
          this.sendToAllLinks(payload);
          this.terminal.writeLine(
            `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[${this.nick}]`, this.nickColor, ansi)}> ${parsed.text}`,
          );
        }

        void this.history.append({
          timestamp,
          scope: 'public',
          sender: this.nick,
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

    // Direct P2P link if available
    const target = this.findPeerOrUserByNick(targetNick);
    if (this.config.mode === 'p2p') {
      if (!target) {
        this.terminal.writeLine(colorize(`[ERRO] Peer "${targetNick}" nao conectado.`, 'red', ansi));
        return;
      }
      if (target.directLink) {
        target.directLink.sendPayload({
          kind: 'direct_msg',
          id,
          senderNick: this.nick,
          targetNick: target.nick,
          body: text,
          timestamp,
        });
        this.terminal.writeLine(
          `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE PM -> ${target.nick}]`, 'magenta', ansi)} ${text}`,
        );
      } else if (target.legacySocket && !target.legacySocket.destroyed) {
        target.legacySocket.write(`\r\x1b[K[PM de ${this.nick}] ${text}\r\n> `);
        this.terminal.writeLine(
          `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[LEGADO PM -> ${target.nick}]`, 'yellow', ansi)} ${text}`,
        );
      }
      void this.history.append({
        timestamp,
        scope: 'private',
        sender: this.nick,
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
      this.terminal.writeLine(
        colorize(`[ERRO] Usuario "${targetNick}" nao encontrado na sala (use /users).`, 'red', ansi),
      );
      return;
    }
    if (!target.bundle) {
      this.terminal.writeLine(
        colorize(
          `[SEGURANCA] "${target.nick}" e cliente legado NetTerm (sem chave PQC). Enviando PM em modo legado sem E2EE.`,
          'yellow',
          ansi,
        ),
      );
      this.serverLink.sendPayload({
        kind: 'direct_msg',
        id,
        senderNick: this.nick,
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
      senderNick: this.nick,
      targetNick: target.nick,
      envelopeB64: sealed.value.envelopeB64,
      signatureB64: sealed.value.signatureB64,
      timestamp,
    });

    this.terminal.writeLine(
      `${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE CCHY1 PM -> ${target.nick}]`, 'magenta', ansi)} ${text}`,
    );
    void this.history.append({
      timestamp,
      scope: 'private',
      sender: this.nick,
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
      senderNick: this.nick,
      targetNick,
      emitPayload,
      onProgress: (progress) => {
        this.terminal.writeProgress(formatProgressBar(progress));
      },
    });
    this.terminal.clearProgress();

    if (!res.ok) {
      this.terminal.writeLine(colorize(`[ERRO ENVIO] ${res.error.message}`, 'red', ansi));
      return;
    }

    const meta = res.value;
    this.terminal.writeLine(
      colorize(
        `[OK] Arquivo E2EE enviado: "${meta.fileName}" (${formatBytes(meta.totalBytes)}) | SHA-256: ${meta.sha256.slice(0, 16)}...`,
        'green',
        ansi,
      ),
    );
    void this.history.append({
      timestamp: new Date().toISOString(),
      scope: 'file',
      sender: this.nick,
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
    this.terminal.writeLine(colorize('------------------------------------------------------------', 'cyan', ansi));

    if (cmd.broadcast) {
      this.sendToAllLinks({
        kind: 'ascii_art',
        id: crypto.randomBytes(6).toString('hex'),
        senderNick: this.nick,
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
      } else if (
        p.legacySocket &&
        !p.legacySocket.destroyed &&
        payload.kind === 'chat'
      ) {
        p.legacySocket.write(
          `\r\x1b[K[${formatTime(payload.timestamp)}] [${payload.senderNick}]> ${payload.body}\r\n> `,
        );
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
        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(`[${payload.senderNick}]`, 'cyan', ansi)}> ${payload.body}`,
        );
        void this.history.append({
          timestamp: payload.timestamp,
          scope: 'public',
          sender: payload.senderNick,
          encrypted: !payload.senderNick.includes('[LEGADO]'),
          content: payload.body,
        });
        return;
      }

      case 'direct_msg': {
        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(`[E2EE PM de ${payload.senderNick}]`, 'magenta', ansi)} ${payload.body}`,
        );
        void this.history.append({
          timestamp: payload.timestamp,
          scope: 'private',
          sender: payload.senderNick,
          target: this.nick,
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
          void this.history.append({
            timestamp: ts,
            scope: 'private',
            sender: payload.senderNick,
            target: this.nick,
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
          this.terminal.writeLine(
            colorize(`[*] Peer ${oldNick} agora se chama ${entry.nick}.`, 'cyan', ansi),
          );
        }
        return;
      }

      case 'users_directory': {
        this.roomUsers = payload.users;
        this.roomHasLegacyClients = payload.hasLegacyClients;
        return;
      }

      case 'system_notice': {
        const color: AnsiColorName =
          payload.level === 'security' ? 'yellow' : payload.level === 'warn' ? 'red' : 'cyan';
        this.terminal.writeLine(
          `${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ${colorize(payload.message, color, ansi)}`,
        );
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
        this.terminal.writeLine(colorize('------------------------------------------------------------', 'cyan', ansi));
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
        this.terminal.writeLine(
          colorize(
            `[RECEBENDO E2EE] "${payload.fileName}" (${formatBytes(payload.totalBytes)}) de ${payload.senderNick}...`,
            'cyan',
            ansi,
          ),
        );
        return;
      }

      case 'file_chunk': {
        const progRes = this.fileTransfer.handleFileChunk(payload);
        if (progRes.ok) {
          this.terminal.writeProgress(formatProgressBar(progRes.value));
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
          sourceLink.sendPayload({
            kind: 'file_ack',
            transferId: payload.transferId,
            ok: false,
            message: doneRes.error.message,
          });
          return;
        }

        const completed = doneRes.value;
        this.terminal.writeLine(
          colorize(
            `[ARQUIVO RECEBIDO & VERIFICADO SHA-256] "${completed.metadata.fileName}" salvo em: ${completed.savedPath}`,
            'green',
            ansi,
          ),
        );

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
            colorize('--------------------------------------------------------------------', 'cyan', ansi),
          );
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
          target: this.nick,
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
        return;
      }

      default:
        return;
    }
  }
}
