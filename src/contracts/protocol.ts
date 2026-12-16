/**
 * Wire protocol contracts for CifraChain-over-TCP (CCNET1) and inner E2EE payloads.
 * Boundary parsing happens once here with explicit Result validation.
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import type {
  AnsiColorName,
  AsciiCharsetMode,
  ColoredAsciiSpan,
  PeerPublicBundle,
  RoomUserSummary,
} from '../domain/types.js';

export const PROTOCOL_PREFIX = 'CCNET1 ';
export const PROTOCOL_VERSION = 1;

/** Domain separation constants aligned with CifraChain-cryptFiles */
export const CIFRACHAIN_HYBRID_MAGIC = 'CCHY1';
export const CIFRACHAIN_SIG_MAGIC = 'CCSG1';
export const CIFRACHAIN_HYBRID_HKDF_INFO =
  'CifraChain-Hybrid-ECDH-P256-MLKEM768-AES256GCM';
export const CIFRACHAIN_SESSION_HKDF_INFO =
  'CifraChain-P2P-Session-ECDH-P256-MLKEM768-v1';

/** Default chunk size (24 KiB raw -> ~32 KiB base64) keeps lines compact over TCP */
export const DEFAULT_FILE_CHUNK_BYTES = 24 * 1024;
/** Maximum accepted wire line size (512 KiB) to guard memory */
export const MAX_WIRE_LINE_BYTES = 512 * 1024;

export interface HelloFrame {
  readonly type: 'hello';
  readonly version: number;
  readonly role: 'server' | 'client' | 'p2p';
  readonly bundle: PeerPublicBundle;
  /** Base64 32-byte random handshake nonce */
  readonly nonceB64: string;
  /** Base64 ML-DSA-65 signature over canonical hello transcript */
  readonly signatureB64: string;
}

export interface KeyExchangeFrame {
  readonly type: 'key_exchange';
  readonly version: number;
  /** Base64 ML-KEM-768 ciphertext (1088 bytes) */
  readonly kemCiphertextB64: string;
  /** Base64 16-byte HKDF salt */
  readonly saltB64: string;
  /** Base64 ML-DSA-65 signature binding both hellos + kemCiphertext + salt */
  readonly signatureB64: string;
}

export interface KeyConfirmFrame {
  readonly type: 'key_confirm';
  readonly version: number;
  readonly sessionId: string;
  /** Base64 AES-256-GCM 12-byte IV */
  readonly ivB64: string;
  /** Base64 AES-256-GCM ciphertext */
  readonly ciphertextB64: string;
  /** Base64 AES-256-GCM 16-byte auth tag */
  readonly tagB64: string;
}

export interface EncryptedFrame {
  readonly type: 'enc';
  readonly version: number;
  readonly sessionId: string;
  readonly seq: number;
  readonly ivB64: string;
  readonly ciphertextB64: string;
  readonly tagB64: string;
}

export interface ByeFrame {
  readonly type: 'bye';
  readonly version: number;
  readonly reason: string;
}

export type WireFrame =
  | HelloFrame
  | KeyExchangeFrame
  | KeyConfirmFrame
  | EncryptedFrame
  | ByeFrame;

/** Inner application payloads decrypted from EncryptedFrame */
export type AppPayload =
  | {
      readonly kind: 'chat';
      readonly id: string;
      readonly body: string;
      readonly senderNick: string;
      readonly senderColor?: AnsiColorName;
      readonly senderBadge?: string;
      readonly senderAvatar?: string;
      readonly timestamp: string;
    }
  | {
      readonly kind: 'direct_msg';
      readonly id: string;
      readonly body: string;
      readonly senderNick: string;
      readonly targetNick: string;
      readonly timestamp: string;
    }
  | {
      /** True end-to-end encrypted relay through a room server using CifraChain CCHY1 envelope */
      readonly kind: 'e2ee_relay';
      readonly id: string;
      readonly senderPeerId: string;
      readonly senderNick: string;
      readonly targetNick: string;
      /** Base64 CifraChain CCHY1 hybrid envelope (ECDH P-256 + ML-KEM-768 + AES-256-GCM) */
      readonly envelopeB64: string;
      /** Base64 ML-DSA-65 signature over envelope bytes */
      readonly signatureB64: string;
      readonly timestamp: string;
    }
  | {
      readonly kind: 'nick_change';
      readonly newNick: string;
    }
  | {
      readonly kind: 'profile_update';
      readonly nick: string;
      readonly status: string;
      readonly color: AnsiColorName;
      readonly badge: string;
      readonly avatar: string;
    }
  | {
      readonly kind: 'users_request';
    }
  | {
      readonly kind: 'users_directory';
      readonly users: readonly RoomUserSummary[];
      readonly hasLegacyClients: boolean;
    }
  | {
      readonly kind: 'file_start';
      readonly transferId: string;
      readonly fileName: string;
      readonly totalBytes: number;
      readonly totalChunks: number;
      readonly sha256: string;
      readonly mimeHint: string;
      readonly isImage: boolean;
      readonly senderNick: string;
      readonly targetNick?: string;
    }
  | {
      readonly kind: 'file_chunk';
      readonly transferId: string;
      readonly index: number;
      readonly dataB64: string;
    }
  | {
      readonly kind: 'file_complete';
      readonly transferId: string;
      readonly sha256: string;
    }
  | {
      readonly kind: 'file_ack';
      readonly transferId: string;
      readonly ok: boolean;
      readonly message: string;
    }
  | {
      readonly kind: 'ascii_art';
      readonly id: string;
      readonly senderNick: string;
      readonly targetNick?: string;
      readonly fileName: string;
      readonly width: number;
      readonly height: number;
      readonly mode: AsciiCharsetMode;
      readonly art: string;
      readonly timestamp: string;
    }
  | {
      /** Colored ASCII sticker payload (E2EE on wire, monochrome fallback for NetTerm) */
      readonly kind: 'ascii_sticker';
      readonly id: string;
      readonly senderNick: string;
      readonly senderColor?: AnsiColorName;
      readonly senderBadge?: string;
      readonly senderAvatar?: string;
      readonly targetNick?: string;
      readonly fileName: string;
      readonly width: number;
      readonly height: number;
      readonly mode: AsciiCharsetMode;
      /** Compact RLE colored spans per row */
      readonly rows: readonly (readonly ColoredAsciiSpan[])[];
      /** Plain monochrome ASCII fallback for legacy NetTerm/Telnet terminals */
      readonly plainText: string;
      readonly timestamp: string;
    }
  | {
      readonly kind: 'system_notice';
      readonly level: 'info' | 'warn' | 'security';
      readonly message: string;
      readonly timestamp: string;
    }
  | {
      readonly kind: 'rekey_request';
      readonly kemPublicKeyB64: string;
      readonly ecdhPublicKeyB64: string;
      readonly nonceB64: string;
      readonly signatureB64: string;
    }
  | {
      readonly kind: 'rekey_response';
      readonly kemCiphertextB64: string;
      readonly saltB64: string;
      readonly signatureB64: string;
    };

export function encodeWireFrame(frame: WireFrame): string {
  return `${PROTOCOL_PREFIX}${JSON.stringify(frame)}\n`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

function parsePeerPublicBundle(raw: unknown): Result<PeerPublicBundle, DomainError> {
  if (!isObject(raw)) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Peer bundle must be an object'));
  }
  if (
    !isNonEmptyString(raw.peerId) ||
    !isNonEmptyString(raw.nick) ||
    !isNonEmptyString(raw.sigPublicKeyB64) ||
    !isNonEmptyString(raw.kemPublicKeyB64) ||
    !isNonEmptyString(raw.ecdhPublicKeyB64) ||
    !isNonEmptyString(raw.fingerprint)
  ) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Peer bundle is missing required cryptographic fields'));
  }
  return ok({
    peerId: raw.peerId,
    nick: raw.nick,
    sigPublicKeyB64: raw.sigPublicKeyB64,
    kemPublicKeyB64: raw.kemPublicKeyB64,
    ecdhPublicKeyB64: raw.ecdhPublicKeyB64,
    fingerprint: raw.fingerprint,
  });
}

export function decodeWireFrame(line: string): Result<WireFrame, DomainError> {
  if (!line.startsWith(PROTOCOL_PREFIX)) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Missing CCNET1 protocol prefix'));
  }
  const jsonPart = line.slice(PROTOCOL_PREFIX.length).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonPart);
  } catch (cause) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Malformed JSON in CCNET1 frame', cause));
  }

  if (!isObject(parsed) || !isNonEmptyString(parsed.type)) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Wire frame missing type field'));
  }
  if (parsed.version !== PROTOCOL_VERSION) {
    return err(
      domainError(
        'PROTOCOL_UNSUPPORTED_VERSION',
        `Unsupported protocol version: ${String(parsed.version)} (expected ${PROTOCOL_VERSION})`,
      ),
    );
  }

  switch (parsed.type) {
    case 'hello': {
      const role = parsed.role;
      if (role !== 'server' && role !== 'client' && role !== 'p2p') {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Invalid hello role'));
      }
      const bundleRes = parsePeerPublicBundle(parsed.bundle);
      if (!bundleRes.ok) return bundleRes;
      if (!isNonEmptyString(parsed.nonceB64) || !isNonEmptyString(parsed.signatureB64)) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Hello frame missing nonce or signature'));
      }
      return ok({
        type: 'hello',
        version: PROTOCOL_VERSION,
        role,
        bundle: bundleRes.value,
        nonceB64: parsed.nonceB64,
        signatureB64: parsed.signatureB64,
      });
    }
    case 'key_exchange': {
      if (
        !isNonEmptyString(parsed.kemCiphertextB64) ||
        !isNonEmptyString(parsed.saltB64) ||
        !isNonEmptyString(parsed.signatureB64)
      ) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Invalid key_exchange frame fields'));
      }
      return ok({
        type: 'key_exchange',
        version: PROTOCOL_VERSION,
        kemCiphertextB64: parsed.kemCiphertextB64,
        saltB64: parsed.saltB64,
        signatureB64: parsed.signatureB64,
      });
    }
    case 'key_confirm': {
      if (
        !isNonEmptyString(parsed.sessionId) ||
        !isNonEmptyString(parsed.ivB64) ||
        !isNonEmptyString(parsed.ciphertextB64) ||
        !isNonEmptyString(parsed.tagB64)
      ) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Invalid key_confirm frame fields'));
      }
      return ok({
        type: 'key_confirm',
        version: PROTOCOL_VERSION,
        sessionId: parsed.sessionId,
        ivB64: parsed.ivB64,
        ciphertextB64: parsed.ciphertextB64,
        tagB64: parsed.tagB64,
      });
    }
    case 'enc': {
      if (
        !isNonEmptyString(parsed.sessionId) ||
        typeof parsed.seq !== 'number' ||
        !Number.isInteger(parsed.seq) ||
        parsed.seq < 0 ||
        !isNonEmptyString(parsed.ivB64) ||
        !isNonEmptyString(parsed.ciphertextB64) ||
        !isNonEmptyString(parsed.tagB64)
      ) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Invalid enc frame fields'));
      }
      return ok({
        type: 'enc',
        version: PROTOCOL_VERSION,
        sessionId: parsed.sessionId,
        seq: parsed.seq,
        ivB64: parsed.ivB64,
        ciphertextB64: parsed.ciphertextB64,
        tagB64: parsed.tagB64,
      });
    }
    case 'bye': {
      return ok({
        type: 'bye',
        version: PROTOCOL_VERSION,
        reason: typeof parsed.reason === 'string' ? parsed.reason : 'disconnected',
      });
    }
    default:
      return err(
        domainError('PROTOCOL_INVALID_FRAME', `Unknown wire frame type: ${parsed.type}`),
      );
  }
}

export function decodeAppPayload(rawJson: string): Result<AppPayload, DomainError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (cause) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Malformed JSON inside decrypted payload', cause));
  }
  if (!isObject(parsed) || !isNonEmptyString(parsed.kind)) {
    return err(domainError('PROTOCOL_INVALID_FRAME', 'Decrypted payload missing kind field'));
  }
  return ok(parsed as unknown as AppPayload);
}
