/**
 * Core domain models for the NetTerm / BBS P2P encrypted chat system.
 * Pure TypeScript definitions with zero runtime I/O dependencies.
 */

export type TransportMode = 'cifrachain-e2ee' | 'legacy-bbs';

export type CipherSuiteId =
  | 'cifrachain-hybrid-pqc-v1'
  | 'plaintext-legacy';

export type NodeRole = 'server' | 'client' | 'p2p';

/** Perfil de inicialização do Adão Web OS (mesmo binário, catálogo adaptado por flag). */
export type WebOsProfile = 'personal' | 'business';

export type AnsiColorName =
  | 'cyan'
  | 'green'
  | 'yellow'
  | 'magenta'
  | 'blue'
  | 'red'
  | 'white';

export const VALID_ANSI_COLORS: readonly AnsiColorName[] = [
  'cyan',
  'green',
  'yellow',
  'magenta',
  'blue',
  'red',
  'white',
] as const;

export interface PeerPublicBundle {
  readonly peerId: string;
  readonly nick: string;
  /** Base64-encoded NIST FIPS 204 ML-DSA-65 public signing key */
  readonly sigPublicKeyB64: string;
  /** Base64-encoded NIST FIPS 203 ML-KEM-768 public encapsulation key */
  readonly kemPublicKeyB64: string;
  /** Base64-encoded uncompressed ECDH P-256 public key (65 bytes) */
  readonly ecdhPublicKeyB64: string;
  /** Human-readable SHA-256 fingerprint formatted in 4-char hex blocks */
  readonly fingerprint: string;
}

export interface LocalIdentityKeys {
  readonly peerId: string;
  readonly sigPublicKey: Uint8Array;
  readonly sigSecretKey: Uint8Array;
  readonly kemPublicKey: Uint8Array;
  readonly kemSecretKey: Uint8Array;
  readonly ecdhPublicKeyRaw: Uint8Array;
  readonly ecdhPrivateKeyDer: Uint8Array;
  readonly fingerprint: string;
  readonly createdAt: string;
}

export interface CryptoSessionSnapshot {
  readonly sessionId: string;
  readonly transportMode: TransportMode;
  readonly cipherSuite: CipherSuiteId;
  readonly algorithmLabel: string;
  readonly localFingerprint: string;
  readonly remoteFingerprint: string | null;
  readonly safetyNumber: string | null;
  readonly verified: boolean;
  readonly establishedAt: string;
  readonly txSeq: number;
  readonly rxSeq: number;
  readonly e2eeActive: boolean;
}

export interface UserProfile {
  readonly nick: string;
  readonly status: string;
  readonly color: AnsiColorName;
  readonly badge: string;
  readonly avatar: string;
}

export interface RoomUserSummary {
  readonly peerId: string;
  readonly nick: string;
  readonly transportMode: TransportMode;
  readonly fingerprint: string | null;
  readonly color: AnsiColorName;
  readonly status?: string;
  readonly badge?: string;
  readonly avatar?: string;
  readonly remoteAddress: string;
  readonly verified: boolean;
  readonly publicBundle?: PeerPublicBundle;
}

export interface ChatMessage {
  readonly id: string;
  readonly timestamp: string;
  readonly senderNick: string;
  readonly senderPeerId: string;
  readonly scope: 'public' | 'private' | 'system';
  readonly targetNick?: string;
  readonly body: string;
  readonly encrypted: boolean;
  readonly cipherSuite: CipherSuiteId;
}

export interface FileTransferMetadata {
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

export interface FileTransferProgress {
  readonly transferId: string;
  readonly fileName: string;
  readonly direction: 'send' | 'receive';
  readonly completedChunks: number;
  readonly totalChunks: number;
  readonly transferredBytes: number;
  readonly totalBytes: number;
  readonly percent: number;
}

export type AsciiCharsetMode = 'standard' | 'detailed' | 'blocks' | 'compact';

export interface AsciiRenderOptions {
  readonly width?: number;
  readonly mode?: AsciiCharsetMode;
  readonly invert?: boolean;
  readonly compact?: boolean;
  readonly color?: boolean;
  readonly maxHeight?: number;
}

export interface ColoredAsciiSpan {
  /** Quantized RGB hex color, e.g. "#54d930" */
  readonly fg: string;
  /** Run of ASCII characters sharing this color */
  readonly text: string;
}

export interface ColoredAsciiStickerData {
  readonly width: number;
  readonly height: number;
  readonly mode: AsciiCharsetMode;
  /** Run-length-encoded colored spans per row for rich UI / truecolor ANSI rendering */
  readonly rows: readonly (readonly ColoredAsciiSpan[])[];
  /** Monochrome ASCII fallback for legacy NetTerm / Telnet clients */
  readonly plainText: string;
  /** ANSI 24-bit colored text for modern terminal CLI */
  readonly ansiText: string;
}

export interface AsciiRenderResult {
  readonly lines: readonly string[];
  readonly text: string;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly mode: AsciiCharsetMode;
  readonly coloredRows?: readonly (readonly ColoredAsciiSpan[])[];
  readonly ansiText?: string;
}

export interface HistoryEntry {
  readonly timestamp: string;
  readonly scope: 'public' | 'private' | 'system' | 'file' | 'ascii';
  readonly sender: string;
  readonly target?: string;
  readonly encrypted: boolean;
  readonly content: string;
}

export function sanitizeNickname(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_\-.]/g, '')
    .slice(0, 20);
  return cleaned.length > 0 ? cleaned : 'anon';
}

export function sanitizeBadge(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_+\-.]/g, '').slice(0, 10).toUpperCase();
}

export function sanitizeStatus(raw: string): string {
  return raw.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 80);
}

export function sanitizeAvatar(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '◈';
  return Array.from(trimmed).slice(0, 2).join('');
}

export function isImageFileName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp') ||
    lower.endsWith('.bmp') ||
    lower.endsWith('.gif') ||
    lower.endsWith('.tiff') ||
    lower.endsWith('.tif')
  );
}

export function detectMimeHint(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return 'text/plain';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  return 'application/octet-stream';
}
