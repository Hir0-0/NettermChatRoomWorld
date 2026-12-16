/**
 * TCP transport provider supporting automatic detection between
 * CifraChain E2EE framed peers (CCNET1) and legacy NetTerm / Telnet clients.
 */

import net from 'node:net';
import { EventEmitter } from 'node:events';
import {
  MAX_WIRE_LINE_BYTES,
  PROTOCOL_PREFIX,
  PROTOCOL_VERSION,
  decodeWireFrame,
  encodeWireFrame,
  type AppPayload,
  type HelloFrame,
  type WireFrame,
} from '../../contracts/protocol.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  CryptoSessionSnapshot,
  LocalIdentityKeys,
  PeerPublicBundle,
  TransportMode,
} from '../../domain/types.js';
import type { CryptoProviderPort, PeerSessionCipher } from '../../ports/index.js';

export interface ProtocolDetectionResult {
  readonly mode: TransportMode;
  readonly initialBuffer: Buffer;
}

const PREFIX_BYTES = Buffer.from(PROTOCOL_PREFIX, 'ascii');

/**
 * Inspects the first bytes arriving on an accepted TCP socket to distinguish
 * E2EE CCNET1 peers from legacy NetTerm / Telnet / netcat clients.
 */
export function detectIncomingProtocol(
  socket: net.Socket,
  timeoutMs = 150,
): Promise<ProtocolDetectionResult> {
  return new Promise((resolve) => {
    let settled = false;
    let buffered = Buffer.alloc(0);

    const finish = (mode: TransportMode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeListener('data', onData);
      socket.removeListener('close', onClose);
      socket.removeListener('error', onClose);
      resolve({ mode, initialBuffer: buffered });
    };

    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);

      // Check prefix byte-by-byte; reject immediately on first mismatch (e.g. Telnet 0xFF or plain text)
      const cmpLen = Math.min(buffered.length, PREFIX_BYTES.length);
      for (let i = 0; i < cmpLen; i++) {
        if (buffered[i] !== PREFIX_BYTES[i]) {
          finish('legacy-bbs');
          return;
        }
      }
      if (buffered.length >= PREFIX_BYTES.length) {
        finish('cifrachain-e2ee');
      }
    };

    const onClose = () => {
      finish('legacy-bbs');
    };

    const timer = setTimeout(() => {
      // Legacy NetTerm clients wait passively for the BBS banner
      finish('legacy-bbs');
    }, timeoutMs);

    socket.on('data', onData);
    socket.once('close', onClose);
    socket.once('error', onClose);
  });
}

/**
 * Helper to read newline-delimited CCNET1 wire frames from a TCP socket.
 */
class WireLineReader {
  private buffer = '';
  private readonly socket: net.Socket;
  private readonly waiters: Array<{
    resolve: (res: Result<WireFrame, DomainError>) => void;
    timer: NodeJS.Timeout;
  }> = [];
  private readonly queuedFrames: WireFrame[] = [];
  private closed = false;
  private onFrameCallback: ((res: Result<WireFrame, DomainError>) => void) | null = null;

  constructor(socket: net.Socket, initialBuffer?: Buffer) {
    this.socket = socket;
    socket.on('data', this.handleData);
    socket.on('close', this.handleClose);
    socket.on('error', this.handleError);
    if (initialBuffer && initialBuffer.length > 0) {
      this.handleData(initialBuffer);
    }
  }

  private handleData = (chunk: Buffer): void => {
    this.buffer += chunk.toString('utf8');
    if (Buffer.byteLength(this.buffer, 'utf8') > MAX_WIRE_LINE_BYTES) {
      this.emitFrameResult(
        err(domainError('PROTOCOL_INVALID_FRAME', 'Wire frame exceeded maximum allowed size')),
      );
      this.socket.destroy();
      return;
    }

    let newlineIdx = this.buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = this.buffer.slice(0, newlineIdx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (line.length > 0) {
        const decoded = decodeWireFrame(line);
        this.emitFrameResult(decoded);
      }
      newlineIdx = this.buffer.indexOf('\n');
    }
  };

  private handleClose = (): void => {
    this.closed = true;
    while (this.waiters.length > 0) {
      const w = this.waiters.shift()!;
      clearTimeout(w.timer);
      w.resolve(err(domainError('TRANSPORT_CLOSED', 'Conexao TCP encerrada durante handshake')));
    }
  };

  private handleError = (error: Error): void => {
    this.closed = true;
    while (this.waiters.length > 0) {
      const w = this.waiters.shift()!;
      clearTimeout(w.timer);
      w.resolve(err(domainError('TRANSPORT_CLOSED', `Erro TCP: ${error.message}`, error)));
    }
  };

  private emitFrameResult(res: Result<WireFrame, DomainError>): void {
    if (this.waiters.length > 0) {
      const w = this.waiters.shift()!;
      clearTimeout(w.timer);
      w.resolve(res);
      return;
    }
    if (this.onFrameCallback) {
      this.onFrameCallback(res);
      return;
    }
    if (res.ok) {
      this.queuedFrames.push(res.value);
    }
  }

  nextFrame(timeoutMs = 10000): Promise<Result<WireFrame, DomainError>> {
    if (this.queuedFrames.length > 0) {
      return Promise.resolve(ok(this.queuedFrames.shift()!));
    }
    if (this.closed) {
      return Promise.resolve(err(domainError('TRANSPORT_CLOSED', 'Socket fechado')));
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        resolve(err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Timeout aguardando frame CCNET1')));
      }, timeoutMs);
      this.waiters.push({ resolve, timer });
    });
  }

  startStreaming(onFrame: (res: Result<WireFrame, DomainError>) => void): void {
    this.onFrameCallback = onFrame;
    while (this.queuedFrames.length > 0) {
      const frame = this.queuedFrames.shift()!;
      onFrame(ok(frame));
    }
  }

  detach(): void {
    this.socket.removeListener('data', this.handleData);
    this.socket.removeListener('close', this.handleClose);
    this.socket.removeListener('error', this.handleError);
  }
}

export interface EncryptedTcpLinkEvents {
  payload: (payload: AppPayload) => void;
  error: (error: DomainError) => void;
  close: (reason: string) => void;
}

/**
 * Authenticated, hybrid post-quantum encrypted TCP link between two peers or client/server.
 */
export class EncryptedTcpLink extends EventEmitter {
  readonly remoteAddress: string;
  readonly remoteRole: 'server' | 'client' | 'p2p';
  private readonly socket: net.Socket;
  private readonly session: PeerSessionCipher;
  private readonly reader: WireLineReader;
  private closed = false;

  constructor(params: {
    socket: net.Socket;
    session: PeerSessionCipher;
    reader: WireLineReader;
    remoteRole: 'server' | 'client' | 'p2p';
  }) {
    super();
    this.socket = params.socket;
    this.session = params.session;
    this.reader = params.reader;
    this.remoteRole = params.remoteRole;
    this.remoteAddress = `${params.socket.remoteAddress ?? 'unknown'}:${params.socket.remotePort ?? 0}`;

    this.reader.startStreaming((res) => {
      if (!res.ok) {
        this.emit('error', res.error);
        return;
      }
      const frame = res.value;
      if (frame.type === 'enc') {
        const decrypted = this.session.decryptFrame(frame);
        if (!decrypted.ok) {
          this.emit('error', decrypted.error);
          return;
        }
        this.emit('payload', decrypted.value);
      } else if (frame.type === 'bye') {
        this.handleClosed(frame.reason);
      }
    });

    this.socket.once('close', () => this.handleClosed('socket fechado'));
    this.socket.on('error', (errObj) => {
      if (!this.closed) {
        this.emit('error', domainError('TRANSPORT_CLOSED', errObj.message, errObj));
      }
    });
  }

  get remoteBundle(): PeerPublicBundle {
    return this.session.remoteBundle;
  }

  get sessionId(): string {
    return this.session.sessionId;
  }

  getSnapshot(): CryptoSessionSnapshot {
    return this.session.getSnapshot();
  }

  markVerified(verified: boolean): void {
    this.session.markVerified(verified);
  }

  sendPayload(payload: AppPayload): Result<true, DomainError> {
    if (this.closed || this.socket.destroyed) {
      return err(domainError('TRANSPORT_CLOSED', 'Tentativa de envio em link fechado'));
    }
    const encrypted = this.session.encryptPayload(payload);
    if (!encrypted.ok) return encrypted;
    try {
      this.socket.write(encodeWireFrame(encrypted.value));
      return ok(true);
    } catch (cause) {
      return err(domainError('TRANSPORT_CLOSED', 'Falha ao escrever frame criptografado', cause));
    }
  }

  close(reason = 'encerrado pelo usuario'): void {
    if (this.closed) return;
    try {
      if (!this.socket.destroyed) {
        this.socket.write(
          encodeWireFrame({
            type: 'bye',
            version: PROTOCOL_VERSION,
            reason,
          }),
        );
      }
    } catch {
      // Best-effort bye frame
    }
    this.socket.end();
    this.handleClosed(reason);
  }

  private handleClosed(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.reader.detach();
    this.emit('close', reason);
  }
}

/**
 * Initiator side of a CifraChain Hybrid PQC handshake over an outbound TCP connection.
 */
export async function connectEncryptedPeer(params: {
  host: string;
  port: number;
  localKeys: LocalIdentityKeys;
  localNick: string;
  localRole: 'client' | 'p2p';
  crypto: CryptoProviderPort;
  timeoutMs?: number;
}): Promise<Result<EncryptedTcpLink, DomainError>> {
  const timeoutMs = params.timeoutMs ?? 10000;

  const socketRes = await new Promise<Result<net.Socket, DomainError>>((resolve) => {
    const socket = net.createConnection({ host: params.host, port: params.port });
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(
        err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `Timeout ao conectar em ${params.host}:${params.port}`,
          ),
        ),
      );
    }, timeoutMs);

    socket.once('connect', () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.setNoDelay(true);
      resolve(ok(socket));
    });

    socket.once('error', (error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(
        err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `Falha ao conectar em ${params.host}:${params.port}: ${error.message}`,
            error,
          ),
        ),
      );
    });
  });

  if (!socketRes.ok) return socketRes;
  const socket = socketRes.value;
  const reader = new WireLineReader(socket);

  // 1. Send signed HelloFrame
  const { frame: localHello } = params.crypto.createHelloFrame(
    params.localKeys,
    params.localNick,
    params.localRole,
  );
  socket.write(encodeWireFrame(localHello));

  // 2. Receive & verify responder HelloFrame
  const remoteHelloRes = await reader.nextFrame(timeoutMs);
  if (!remoteHelloRes.ok) {
    socket.destroy();
    return remoteHelloRes;
  }
  if (remoteHelloRes.value.type !== 'hello') {
    socket.destroy();
    return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Esperado frame hello do peer remoto'));
  }
  const remoteHello: HelloFrame = remoteHelloRes.value;
  const verifyRes = params.crypto.verifyHelloFrame(remoteHello);
  if (!verifyRes.ok) {
    socket.destroy();
    return verifyRes;
  }

  // 3. Hybrid ECDH P-256 + ML-KEM-768 encapsulation -> send KeyExchangeFrame
  const kexRes = params.crypto.initiateKeyExchange(params.localKeys, localHello, remoteHello);
  if (!kexRes.ok) {
    socket.destroy();
    return kexRes;
  }
  socket.write(encodeWireFrame(kexRes.value.keyExchangeFrame));

  // 4. Receive & verify KeyConfirmFrame
  const confirmRes = await reader.nextFrame(timeoutMs);
  if (!confirmRes.ok) {
    socket.destroy();
    return confirmRes;
  }
  if (confirmRes.value.type !== 'key_confirm') {
    socket.destroy();
    return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Esperado frame key_confirm do peer remoto'));
  }
  const verifiedConfirm = kexRes.value.session.verifyKeyConfirm(confirmRes.value);
  if (!verifiedConfirm.ok) {
    socket.destroy();
    return verifiedConfirm;
  }

  return ok(
    new EncryptedTcpLink({
      socket,
      session: kexRes.value.session,
      reader,
      remoteRole: remoteHello.role,
    }),
  );
}

/**
 * Responder side of a CifraChain Hybrid PQC handshake on an accepted TCP socket.
 */
export async function acceptEncryptedPeer(params: {
  socket: net.Socket;
  initialBuffer: Buffer;
  localKeys: LocalIdentityKeys;
  localNick: string;
  localRole: 'server' | 'p2p';
  crypto: CryptoProviderPort;
  timeoutMs?: number;
}): Promise<Result<EncryptedTcpLink, DomainError>> {
  const timeoutMs = params.timeoutMs ?? 10000;
  params.socket.setNoDelay(true);
  const reader = new WireLineReader(params.socket, params.initialBuffer);

  // 1. Read & verify initiator HelloFrame
  const remoteHelloRes = await reader.nextFrame(timeoutMs);
  if (!remoteHelloRes.ok) {
    params.socket.destroy();
    return remoteHelloRes;
  }
  if (remoteHelloRes.value.type !== 'hello') {
    params.socket.destroy();
    return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Esperado frame hello na conexao inicial'));
  }
  const remoteHello: HelloFrame = remoteHelloRes.value;
  const verifyRes = params.crypto.verifyHelloFrame(remoteHello);
  if (!verifyRes.ok) {
    params.socket.destroy();
    return verifyRes;
  }

  // 2. Send responder HelloFrame
  const { frame: localHello } = params.crypto.createHelloFrame(
    params.localKeys,
    params.localNick,
    params.localRole,
  );
  params.socket.write(encodeWireFrame(localHello));

  // 3. Receive & verify initiator KeyExchangeFrame
  const kexFrameRes = await reader.nextFrame(timeoutMs);
  if (!kexFrameRes.ok) {
    params.socket.destroy();
    return kexFrameRes;
  }
  if (kexFrameRes.value.type !== 'key_exchange') {
    params.socket.destroy();
    return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Esperado frame key_exchange'));
  }

  // 4. Decapsulate ML-KEM-768 + ECDH P-256 and send KeyConfirmFrame
  const sessionRes = params.crypto.completeKeyExchange(
    params.localKeys,
    localHello,
    remoteHello,
    kexFrameRes.value,
  );
  if (!sessionRes.ok) {
    params.socket.destroy();
    return sessionRes;
  }

  const confirmFrameRes = sessionRes.value.createKeyConfirm();
  if (!confirmFrameRes.ok) {
    params.socket.destroy();
    return confirmFrameRes;
  }
  params.socket.write(encodeWireFrame(confirmFrameRes.value));

  return ok(
    new EncryptedTcpLink({
      socket: params.socket,
      session: sessionRes.value,
      reader,
      remoteRole: remoteHello.role,
    }),
  );
}
