/**
 * Multi-user TCP BBS Chat Room Server Service.
 *
 * Accepts both:
 *  1) CifraChain E2EE CLI peers (Hybrid ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM)
 *  2) Legacy NetTerm / Telnet raw TCP clients (character echo, IAC filtering, CRLF framing)
 *
 * For private messages between E2EE clients, the server acts strictly as an opaque
 * relay for CifraChain CCHY1 envelopes and never accesses plaintext.
 */

import crypto from 'node:crypto';
import net from 'node:net';
import {
  colorize,
  formatTime,
  renderBbsBanner,
  renderCryptoInspection,
  renderHelpBox,
  renderUsersTable,
} from './bbs-formatter.js';
import { parseCommandLine } from './command-parser.js';
import type { AppPayload } from '../contracts/protocol.js';
import { NetTermStreamParser } from '../contracts/telnet.js';
import {
  VALID_ANSI_COLORS,
  sanitizeAvatar,
  sanitizeBadge,
  sanitizeNickname,
  sanitizeStatus,
  type AnsiColorName,
  type LocalIdentityKeys,
  type PeerPublicBundle,
  type RoomUserSummary,
  type TransportMode,
} from '../domain/types.js';
import type {
  CryptoProviderPort,
  HistoryStorePort,
} from '../ports/index.js';
import {
  EncryptedTcpLink,
  acceptEncryptedPeer,
  detectIncomingProtocol,
} from '../providers/transport/tcp-link.js';

export interface RoomServerConfig {
  readonly host: string;
  readonly port: number;
  readonly roomName: string;
  readonly strictE2ee?: boolean;
  readonly protocolDetectMs?: number;
  readonly ansiColors?: boolean;
}

interface ConnectedClient {
  readonly peerId: string;
  nick: string;
  color: AnsiColorName;
  status: string;
  badge: string;
  avatar: string;
  readonly transportMode: TransportMode;
  readonly remoteAddress: string;
  readonly link?: EncryptedTcpLink;
  readonly legacySocket?: net.Socket;
  readonly legacyParser?: NetTermStreamParser;
  readonly publicBundle?: PeerPublicBundle;
  verified: boolean;
}

export class RoomServerService {
  private readonly config: RoomServerConfig;
  private readonly crypto: CryptoProviderPort;
  private readonly history: HistoryStorePort;
  private readonly localKeys: LocalIdentityKeys;
  private readonly logger: (line: string) => void;
  private readonly clients = new Map<string, ConnectedClient>();
  private server: net.Server | null = null;
  private boundPort = 0;

  constructor(deps: {
    config: RoomServerConfig;
    crypto: CryptoProviderPort;
    history: HistoryStorePort;
    localKeys: LocalIdentityKeys;
    logger?: (line: string) => void;
  }) {
    this.config = deps.config;
    this.crypto = deps.crypto;
    this.history = deps.history;
    this.localKeys = deps.localKeys;
    this.logger = deps.logger ?? ((line) => console.log(line));
  }

  get address(): { host: string; port: number } {
    return { host: this.config.host, port: this.boundPort || this.config.port };
  }

  get identity(): LocalIdentityKeys {
    return this.localKeys;
  }

  getConnectedUsers(): readonly RoomUserSummary[] {
    return Array.from(this.clients.values()).map((c) => ({
      peerId: c.peerId,
      nick: c.nick,
      transportMode: c.transportMode,
      fingerprint: c.publicBundle?.fingerprint ?? null,
      color: c.color,
      status: c.status,
      badge: c.badge,
      avatar: c.avatar,
      remoteAddress: c.remoteAddress,
      verified: c.verified,
      publicBundle: c.publicBundle,
    }));
  }

  hasLegacyClients(): boolean {
    for (const c of this.clients.values()) {
      if (c.transportMode === 'legacy-bbs') return true;
    }
    return false;
  }

  async start(): Promise<{ host: string; port: number }> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((socket) => {
        void this.handleIncomingSocket(socket);
      });
      server.on('error', reject);
      server.listen(this.config.port, this.config.host, () => {
        const addr = server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.config.port;
        this.server = server;
        this.logger(
          `[SERVER] "${this.config.roomName}" ouvindo em tcp://${this.config.host}:${this.boundPort}`,
        );
        this.logger(`[SERVER] Identidade PQC (ML-DSA-65 + ML-KEM-768): ${this.localKeys.fingerprint}`);
        this.logger(
          `[SERVER] Compatibilidade: Clientes E2EE CifraChain + NetTerm/Telnet (${this.config.strictE2ee ? 'STRICT E2EE - legado bloqueado' : 'modo hibrido com aviso de legado'})`,
        );
        resolve({ host: this.config.host, port: this.boundPort });
      });
    });
  }

  async stop(): Promise<void> {
    for (const client of this.clients.values()) {
      if (client.link) {
        client.link.close('servidor encerrado');
      } else if (client.legacySocket && !client.legacySocket.destroyed) {
        client.legacySocket.end('\r\n[SERVER] Servidor encerrado.\r\n');
      }
    }
    this.clients.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }

  private allocateUniqueNick(desired: string): string {
    const base = sanitizeNickname(desired);
    const taken = new Set(Array.from(this.clients.values()).map((c) => c.nick.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; i < 999; i++) {
      const candidate = `${base.slice(0, 16)}_${i}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `${base.slice(0, 12)}_${crypto.randomBytes(2).toString('hex')}`;
  }

  private findClientByNick(nick: string): ConnectedClient | undefined {
    const needle = nick.trim().toLowerCase();
    for (const c of this.clients.values()) {
      if (c.nick.toLowerCase() === needle) return c;
    }
    return undefined;
  }

  private async handleIncomingSocket(socket: net.Socket): Promise<void> {
    const remoteAddress = `${socket.remoteAddress ?? 'unknown'}:${socket.remotePort ?? 0}`;
    const detected = await detectIncomingProtocol(
      socket,
      this.config.protocolDetectMs ?? 150,
    );

    if (socket.destroyed) return;

    if (detected.mode === 'cifrachain-e2ee') {
      const linkRes = await acceptEncryptedPeer({
        socket,
        initialBuffer: detected.initialBuffer,
        localKeys: this.localKeys,
        localNick: this.config.roomName,
        localRole: 'server',
        crypto: this.crypto,
      });

      if (!linkRes.ok) {
        this.logger(`[SERVER] Handshake E2EE rejeitado (${remoteAddress}): ${linkRes.error.message}`);
        return;
      }

      this.registerEncryptedClient(linkRes.value);
      return;
    }

    // Legacy NetTerm / Telnet client
    if (this.config.strictE2ee) {
      socket.end(
        '==========================================================================\r\n' +
          '[BLOQUEADO] Este servidor opera em modo STRICT E2EE (CifraChain PQC).\r\n' +
          'Clientes legados NetTerm/Telnet em texto plano estao desabilitados.\r\n' +
          'Conecte usando: npm run client -- --host <IP> --port <PORTA>\r\n' +
          '==========================================================================\r\n',
      );
      this.logger(`[SERVER] Cliente legado rejeitado por strictE2ee (${remoteAddress})`);
      return;
    }

    this.registerLegacyClient(socket, remoteAddress, detected.initialBuffer);
  }

  private registerEncryptedClient(link: EncryptedTcpLink): void {
    const nick = this.allocateUniqueNick(link.remoteBundle.nick);
    const client: ConnectedClient = {
      peerId: link.remoteBundle.peerId,
      nick,
      color: 'cyan',
      status: 'Online · CifraChain E2EE',
      badge: 'PQC',
      avatar: '◈',
      transportMode: 'cifrachain-e2ee',
      remoteAddress: link.remoteAddress,
      link,
      publicBundle: { ...link.remoteBundle, nick },
      verified: false,
    };

    this.clients.set(client.peerId, client);
    this.logger(
      `[SERVER] + Peer E2EE conectado: ${client.nick} (${client.remoteAddress}) fp:${link.remoteBundle.fingerprint.slice(0, 19)}`,
    );

    link.on('payload', (payload: AppPayload) => {
      void this.handleEncryptedPayload(client, payload);
    });
    link.on('error', (errObj) => {
      this.logger(`[SERVER] Erro de sessao E2EE (${client.nick}): [${errObj.code}] ${errObj.message}`);
    });
    link.on('close', () => {
      this.removeClient(client);
    });

    this.broadcastDirectory();
    this.broadcastSystemNotice(
      'info',
      `[+] ${client.nick} entrou na sala [E2EE CifraChain PQC | fp:${link.remoteBundle.fingerprint.slice(0, 14)}]`,
    );

    if (this.hasLegacyClients()) {
      link.sendPayload({
        kind: 'system_notice',
        level: 'security',
        message:
          '[!] Atencao: ha cliente(s) legado(s) NetTerm sem E2EE na sala. Mensagens publicas sao exibidas a eles; use /msg <nick-e2ee> para E2EE estrito.',
        timestamp: new Date().toISOString(),
      });
    }
  }

  private registerLegacyClient(
    socket: net.Socket,
    remoteAddress: string,
    initialBuffer: Buffer,
  ): void {
    const peerId = `legacy-${crypto.randomBytes(4).toString('hex')}`;
    const nick = this.allocateUniqueNick(`netterm_${peerId.slice(-4)}`);
    const parser = new NetTermStreamParser({ echo: true });

    const client: ConnectedClient = {
      peerId,
      nick,
      color: 'yellow',
      status: 'Terminal Legado NetTerm',
      badge: 'BBS',
      avatar: '>',
      transportMode: 'legacy-bbs',
      remoteAddress,
      legacySocket: socket,
      legacyParser: parser,
      verified: false,
    };

    this.clients.set(client.peerId, client);
    this.logger(`[SERVER] + Cliente legado NetTerm conectado: ${client.nick} (${remoteAddress})`);

    const ansi = this.config.ansiColors ?? true;
    const banner = renderBbsBanner({
      title: `${this.config.roomName} :: BBS TCP CHAT`,
      modeLabel: 'Servidor TCP (Modo Legado NetTerm / Telnet)',
      nick: client.nick,
      fingerprint: null,
      e2eeActive: false,
      ansi,
      crlf: true,
    });
    socket.write(banner + '> ');

    const processChunk = (buf: Buffer) => {
      const { lines, echoBytes } = parser.feed(buf);
      if (echoBytes.length > 0 && !socket.destroyed) {
        socket.write(echoBytes);
      }
      for (const line of lines) {
        void this.handleLegacyLine(client, line);
      }
    };

    if (initialBuffer.length > 0) {
      processChunk(initialBuffer);
    }

    socket.on('data', processChunk);
    socket.on('error', () => {
      this.removeClient(client);
    });
    socket.on('close', () => {
      this.removeClient(client);
    });

    this.broadcastDirectory();
    this.broadcastSystemNotice(
      'security',
      `[!] ${client.nick} entrou via cliente legado (NetTerm/Telnet - texto plano sem E2EE). Use /msg <nick-e2ee> para conversas estritamente cifradas.`,
    );
  }

  private removeClient(client: ConnectedClient): void {
    if (!this.clients.has(client.peerId)) return;
    this.clients.delete(client.peerId);
    this.logger(`[SERVER] - Desconectado: ${client.nick} (${client.transportMode})`);
    this.broadcastDirectory();
    this.broadcastSystemNotice('info', `[-] ${client.nick} saiu da sala.`);
  }

  private broadcastDirectory(): void {
    const users = this.getConnectedUsers();
    const hasLegacyClients = this.hasLegacyClients();
    for (const c of this.clients.values()) {
      if (c.link) {
        c.link.sendPayload({
          kind: 'users_directory',
          users,
          hasLegacyClients,
        });
      }
    }
  }

  private broadcastSystemNotice(level: 'info' | 'warn' | 'security', message: string): void {
    const timestamp = new Date().toISOString();
    const ansi = this.config.ansiColors ?? true;
    const color: AnsiColorName =
      level === 'security' ? 'yellow' : level === 'warn' ? 'red' : 'cyan';

    for (const c of this.clients.values()) {
      if (c.link) {
        c.link.sendPayload({
          kind: 'system_notice',
          level,
          message,
          timestamp,
        });
      } else if (c.legacySocket && !c.legacySocket.destroyed) {
        const line = `\r\x1b[K${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ${colorize(message, color, ansi)}\r\n> `;
        c.legacySocket.write(line);
      }
    }

    void this.history.append({
      timestamp,
      scope: 'system',
      sender: 'SERVER',
      encrypted: !this.hasLegacyClients(),
      content: message,
    });
  }

  private async handleEncryptedPayload(
    sender: ConnectedClient,
    payload: AppPayload,
  ): Promise<void> {
    switch (payload.kind) {
      case 'chat': {
        const timestamp = payload.timestamp || new Date().toISOString();
        const sanitizedMsg = payload.body.trim();
        if (!sanitizedMsg) return;

        for (const target of this.clients.values()) {
          if (target.link) {
            target.link.sendPayload({
              kind: 'chat',
              id: payload.id,
              body: sanitizedMsg,
              senderNick: sender.nick,
              senderColor: sender.color,
              senderBadge: sender.badge,
              senderAvatar: sender.avatar,
              timestamp,
            });
          } else if (target.legacySocket && !target.legacySocket.destroyed) {
            const ansi = this.config.ansiColors ?? true;
            const formatted =
              `\r\x1b[K${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ` +
              `${colorize(`[${sender.nick}]`, sender.color, ansi)}> ${sanitizedMsg}\r\n> `;
            target.legacySocket.write(formatted);
          }
        }

        void this.history.append({
          timestamp,
          scope: 'public',
          sender: sender.nick,
          encrypted: !this.hasLegacyClients(),
          content: sanitizedMsg,
        });
        return;
      }

      case 'e2ee_relay': {
        // Server cannot read envelopeB64; it strictly forwards the opaque CCHY1 envelope
        const target = this.findClientByNick(payload.targetNick);
        if (!target) {
          sender.link?.sendPayload({
            kind: 'system_notice',
            level: 'warn',
            message: `Destinatario "${payload.targetNick}" nao encontrado na sala.`,
            timestamp: new Date().toISOString(),
          });
          return;
        }
        if (target.transportMode !== 'cifrachain-e2ee' || !target.link) {
          sender.link?.sendPayload({
            kind: 'system_notice',
            level: 'security',
            message: `Nao e possivel enviar envelope E2EE para "${target.nick}": cliente legado NetTerm sem suporte a criptografia CifraChain.`,
            timestamp: new Date().toISOString(),
          });
          return;
        }
        target.link.sendPayload({
          ...payload,
          senderPeerId: sender.peerId,
          senderNick: sender.nick,
        });
        return;
      }

      case 'direct_msg': {
        const target = this.findClientByNick(payload.targetNick);
        if (!target) {
          sender.link?.sendPayload({
            kind: 'system_notice',
            level: 'warn',
            message: `Usuario "${payload.targetNick}" nao encontrado.`,
            timestamp: new Date().toISOString(),
          });
          return;
        }
        if (target.link) {
          target.link.sendPayload({
            ...payload,
            senderNick: sender.nick,
          });
        } else if (target.legacySocket && !target.legacySocket.destroyed) {
          const ansi = this.config.ansiColors ?? true;
          target.legacySocket.write(
            `\r\x1b[K${colorize(`[${formatTime(payload.timestamp)}]`, 'gray', ansi)} ` +
              `${colorize(`[PM de ${sender.nick}]`, 'magenta', ansi)} ${payload.body}\r\n> `,
          );
        }
        return;
      }

      case 'nick_change': {
        const oldNick = sender.nick;
        const nextNick = this.allocateUniqueNick(payload.newNick);
        sender.nick = nextNick;
        if (sender.publicBundle) {
          (sender as { publicBundle: PeerPublicBundle }).publicBundle = {
            ...sender.publicBundle,
            nick: nextNick,
          };
        }
        this.broadcastDirectory();
        this.broadcastSystemNotice('info', `[*] ${oldNick} agora se chama ${nextNick}.`);
        return;
      }

      case 'profile_update': {
        const oldNick = sender.nick;
        const desiredNick = sanitizeNickname(payload.nick);
        const nickChanged = desiredNick.toLowerCase() !== oldNick.toLowerCase();
        if (nickChanged) {
          const nextNick = this.allocateUniqueNick(desiredNick);
          sender.nick = nextNick;
          if (sender.publicBundle) {
            (sender as { publicBundle: PeerPublicBundle }).publicBundle = {
              ...sender.publicBundle,
              nick: nextNick,
            };
          }
        }
        if (VALID_ANSI_COLORS.includes(payload.color)) {
          sender.color = payload.color;
        }
        sender.status = sanitizeStatus(payload.status);
        sender.badge = sanitizeBadge(payload.badge);
        sender.avatar = sanitizeAvatar(payload.avatar);
        this.broadcastDirectory();
        if (nickChanged) {
          this.broadcastSystemNotice('info', `[*] ${oldNick} agora se chama ${sender.nick}.`);
        }
        return;
      }

      case 'users_request': {
        sender.link?.sendPayload({
          kind: 'users_directory',
          users: this.getConnectedUsers(),
          hasLegacyClients: this.hasLegacyClients(),
        });
        return;
      }

      case 'ascii_art': {
        const recipients = payload.targetNick
          ? [this.findClientByNick(payload.targetNick)].filter(Boolean) as ConnectedClient[]
          : Array.from(this.clients.values());

        for (const target of recipients) {
          if (target.peerId === sender.peerId && !payload.targetNick) continue;
          if (target.link) {
            target.link.sendPayload({
              ...payload,
              senderNick: sender.nick,
            });
          } else if (target.legacySocket && !target.legacySocket.destroyed) {
            const crlfArt = payload.art.replace(/\r?\n/g, '\r\n');
            target.legacySocket.write(
              `\r\x1b[K[ASCII de ${sender.nick} :: ${payload.fileName} (${payload.width}x${payload.height})]\r\n` +
                `${crlfArt}\r\n> `,
            );
          }
        }
        return;
      }

      case 'ascii_sticker': {
        const recipients = payload.targetNick
          ? ([this.findClientByNick(payload.targetNick)].filter(Boolean) as ConnectedClient[])
          : Array.from(this.clients.values());

        for (const target of recipients) {
          if (target.peerId === sender.peerId && !payload.targetNick) continue;
          if (target.link) {
            target.link.sendPayload({
              ...payload,
              senderNick: sender.nick,
              senderColor: sender.color,
              senderBadge: sender.badge,
              senderAvatar: sender.avatar,
            });
          } else if (target.legacySocket && !target.legacySocket.destroyed) {
            // Monochrome ASCII fallback for legacy NetTerm / Telnet TCP clients
            const crlfArt = payload.plainText.replace(/\r?\n/g, '\r\n');
            target.legacySocket.write(
              `\r\x1b[K[FIGURINHA ASCII de ${sender.nick} :: ${payload.fileName} (${payload.width}x${payload.height})]\r\n` +
                `${crlfArt}\r\n> `,
            );
          }
        }

        void this.history.append({
          timestamp: payload.timestamp || new Date().toISOString(),
          scope: 'ascii',
          sender: sender.nick,
          target: payload.targetNick,
          encrypted: !this.hasLegacyClients(),
          content: `[Figurinha ASCII: ${payload.fileName} ${payload.width}x${payload.height}]`,
        });
        return;
      }

      case 'file_start':
      case 'file_chunk':
      case 'file_complete':
      case 'file_ack': {
        const targetNick = 'targetNick' in payload ? payload.targetNick : undefined;
        if (targetNick) {
          const target = this.findClientByNick(targetNick);
          if (!target) {
            sender.link?.sendPayload({
              kind: 'system_notice',
              level: 'warn',
              message: `Destinatario "${targetNick}" nao encontrado para transferencia.`,
              timestamp: new Date().toISOString(),
            });
            return;
          }
          if (!target.link) {
            if (payload.kind === 'file_start') {
              sender.link?.sendPayload({
                kind: 'system_notice',
                level: 'security',
                message: `Transferencia bloqueada: "${target.nick}" e cliente legado NetTerm sem suporte a transferencia E2EE.`,
                timestamp: new Date().toISOString(),
              });
            }
            return;
          }
          target.link.sendPayload(payload);
          return;
        }

        // Room broadcast of encrypted file transfer to all other E2EE peers
        for (const target of this.clients.values()) {
          if (target.peerId === sender.peerId) continue;
          if (target.link) {
            target.link.sendPayload(payload);
          } else if (
            payload.kind === 'file_start' &&
            target.legacySocket &&
            !target.legacySocket.destroyed
          ) {
            target.legacySocket.write(
              `\r\x1b[K[INFO] ${sender.nick} enviou o arquivo cifrado "${payload.fileName}" para peers E2EE (use cliente CLI para receber).\r\n> `,
            );
          }
        }
        return;
      }

      default:
        return;
    }
  }

  private async handleLegacyLine(client: ConnectedClient, rawLine: string): Promise<void> {
    const socket = client.legacySocket;
    if (!socket || socket.destroyed) return;
    const ansi = this.config.ansiColors ?? true;

    const trimmed = rawLine.trim();
    if (!trimmed) {
      socket.write('\r\n> ');
      return;
    }

    const parsed = parseCommandLine(trimmed);
    switch (parsed.type) {
      case 'help': {
        socket.write(
          '\r\n' + renderHelpBox({ role: 'server-legacy', ansi, crlf: true }) + '> ',
        );
        return;
      }

      case 'users': {
        socket.write(
          '\r\n' +
            renderUsersTable(this.getConnectedUsers(), this.hasLegacyClients(), {
              ansi,
              crlf: true,
            }) +
            '> ',
        );
        return;
      }

      case 'nick': {
        if (!parsed.newNick) {
          socket.write('\r\n[USO] /nick <novo_apelido>\r\n> ');
          return;
        }
        const oldNick = client.nick;
        client.nick = this.allocateUniqueNick(parsed.newNick);
        this.broadcastDirectory();
        this.broadcastSystemNotice('info', `[*] ${oldNick} agora se chama ${client.nick}.`);
        return;
      }

      case 'status': {
        client.status = sanitizeStatus(parsed.status);
        this.broadcastDirectory();
        socket.write(`\r\n[OK] Status atualizado: ${client.status || '(vazio)'}\r\n> `);
        return;
      }

      case 'badge': {
        client.badge = sanitizeBadge(parsed.badge);
        this.broadcastDirectory();
        socket.write(`\r\n[OK] Badge atualizado: ${client.badge || '(vazio)'}\r\n> `);
        return;
      }

      case 'avatar': {
        client.avatar = sanitizeAvatar(parsed.avatar);
        this.broadcastDirectory();
        socket.write(`\r\n[OK] Avatar atualizado: ${client.avatar}\r\n> `);
        return;
      }

      case 'color': {
        if (VALID_ANSI_COLORS.includes(parsed.colorName as AnsiColorName)) {
          client.color = parsed.colorName as AnsiColorName;
          this.broadcastDirectory();
          socket.write(
            `\r\n${colorize(`[OK] Cor alterada para ${client.color}.`, client.color, ansi)}\r\n> `,
          );
        } else {
          socket.write(
            `\r\n[ERRO] Cor invalida. Opcoes: ${VALID_ANSI_COLORS.join(', ')}\r\n> `,
          );
        }
        return;
      }

      case 'crypto': {
        socket.write(
          '\r\n' +
            renderCryptoInspection({
              localNick: client.nick,
              localFingerprint: null,
              sessions: [],
              legacyMode: true,
              ansi,
              crlf: true,
            }) +
            '> ',
        );
        return;
      }

      case 'history': {
        const entries = await this.history.readRecent(parsed.limit);
        socket.write(`\r\n--- HISTORICO LOCAL (ultimas ${entries.length}) ---\r\n`);
        for (const e of entries) {
          const lock = e.encrypted ? '[E2EE]' : '[PLANO]';
          socket.write(`[${formatTime(e.timestamp)}] ${lock} ${e.sender}: ${e.content}\r\n`);
        }
        socket.write('--------------------------------------\r\n> ');
        return;
      }

      case 'msg': {
        if (!parsed.targetNick || !parsed.text) {
          socket.write('\r\n[USO] /msg <nick> <mensagem>\r\n> ');
          return;
        }
        const target = this.findClientByNick(parsed.targetNick);
        if (!target) {
          socket.write(`\r\n[ERRO] Usuario "${parsed.targetNick}" nao encontrado.\r\n> `);
          return;
        }
        const timestamp = new Date().toISOString();
        if (target.link) {
          target.link.sendPayload({
            kind: 'direct_msg',
            id: crypto.randomBytes(6).toString('hex'),
            senderNick: `${client.nick} (LEGADO)`,
            targetNick: target.nick,
            body: parsed.text,
            timestamp,
          });
        } else if (target.legacySocket && !target.legacySocket.destroyed) {
          target.legacySocket.write(
            `\r\x1b[K${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ` +
              `${colorize(`[PM de ${client.nick}]`, 'magenta', ansi)} ${parsed.text}\r\n> `,
          );
        }
        socket.write(
          `\r\n${colorize(`[PM -> ${target.nick} | texto plano]`, 'magenta', ansi)} ${parsed.text}\r\n> `,
        );
        return;
      }

      case 'clear': {
        socket.write('\x1b[2J\x1b[H');
        socket.write(
          renderBbsBanner({
            title: `${this.config.roomName} :: BBS TCP CHAT`,
            modeLabel: 'Servidor TCP (Modo Legado NetTerm / Telnet)',
            nick: client.nick,
            fingerprint: null,
            e2eeActive: false,
            ansi,
            crlf: true,
          }) + '> ',
        );
        return;
      }

      case 'quit': {
        socket.end('\r\nAte logo! Sessao encerrada.\r\n');
        return;
      }

      case 'send':
      case 'ascii':
      case 'connect': {
        socket.write(
          `\r\n[INFO] O comando /${parsed.type} requer o cliente CLI CifraChain (npm run client ou npm run p2p).\r\n> `,
        );
        return;
      }

      case 'unknown': {
        socket.write(`\r\n[ERRO] Comando desconhecido: ${parsed.command}. Use /help.\r\n> `);
        return;
      }

      case 'chat': {
        const timestamp = new Date().toISOString();
        const id = crypto.randomBytes(6).toString('hex');

        for (const target of this.clients.values()) {
          if (target.link) {
            target.link.sendPayload({
              kind: 'chat',
              id,
              body: parsed.text,
              senderNick: `${client.nick} [LEGADO]`,
              timestamp,
            });
          } else if (target.legacySocket && !target.legacySocket.destroyed) {
            target.legacySocket.write(
              `\r\x1b[K${colorize(`[${formatTime(timestamp)}]`, 'gray', ansi)} ` +
                `${colorize(`[${client.nick}]`, client.color, ansi)}> ${parsed.text}\r\n> `,
            );
          }
        }

        void this.history.append({
          timestamp,
          scope: 'public',
          sender: client.nick,
          encrypted: false,
          content: parsed.text,
        });
        return;
      }
    }
  }
}
