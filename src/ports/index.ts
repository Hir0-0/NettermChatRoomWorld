/**
 * Hexagonal architecture ports (REA dependency inversion boundary).
 * Application services depend exclusively on these interfaces.
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  AsciiRenderOptions,
  AsciiRenderResult,
  ColoredAsciiStickerData,
  CryptoSessionSnapshot,
  HistoryEntry,
  LocalIdentityKeys,
  PeerPublicBundle,
} from '../domain/types.js';
import type { AppPayload, EncryptedFrame, HelloFrame, KeyConfirmFrame, KeyExchangeFrame } from '../contracts/protocol.js';

export interface PeerSessionCipher {
  readonly sessionId: string;
  readonly remoteBundle: PeerPublicBundle;
  getSnapshot(): CryptoSessionSnapshot;
  markVerified(verified: boolean): void;
  encryptPayload(payload: AppPayload): Result<EncryptedFrame, DomainError>;
  decryptFrame(frame: EncryptedFrame): Result<AppPayload, DomainError>;
  createKeyConfirm(): Result<KeyConfirmFrame, DomainError>;
  verifyKeyConfirm(frame: KeyConfirmFrame): Result<true, DomainError>;
  /** Rotate session keys using fresh hybrid PQC shared secret */
  applyRekey(newTxKey: Uint8Array, newRxKey: Uint8Array): void;
}

export interface HandshakeInitiatorOutput {
  readonly keyExchangeFrame: KeyExchangeFrame;
  readonly session: PeerSessionCipher;
}

export interface CryptoProviderPort {
  generateIdentity(): LocalIdentityKeys;
  toPublicBundle(keys: LocalIdentityKeys, nick: string): PeerPublicBundle;
  computeFingerprint(sigPublicKey: Uint8Array, kemPublicKey: Uint8Array, ecdhPublicKeyRaw: Uint8Array): string;

  /** Build signed HelloFrame binding identity + KEM/ECDH keys + nonce */
  createHelloFrame(
    keys: LocalIdentityKeys,
    nick: string,
    role: 'server' | 'client' | 'p2p',
  ): { readonly frame: HelloFrame; readonly nonce: Uint8Array };

  /** Verify incoming peer HelloFrame ML-DSA-65 signature and fingerprint consistency */
  verifyHelloFrame(frame: HelloFrame): Result<true, DomainError>;

  /** Initiator completes hybrid ECDH P-256 + ML-KEM-768 encapsulation and derives session keys */
  initiateKeyExchange(
    localKeys: LocalIdentityKeys,
    localHello: HelloFrame,
    remoteHello: HelloFrame,
  ): Result<HandshakeInitiatorOutput, DomainError>;

  /** Responder verifies initiator's KeyExchangeFrame, decapsulates ML-KEM-768 + ECDH P-256, and derives session keys */
  completeKeyExchange(
    localKeys: LocalIdentityKeys,
    localHello: HelloFrame,
    remoteHello: HelloFrame,
    keyExchange: KeyExchangeFrame,
  ): Result<PeerSessionCipher, DomainError>;

  /**
   * CifraChain CCHY1 standalone Hybrid PQC Envelope (ECDH P-256 + ML-KEM-768 + HKDF-SHA256 + AES-256-GCM)
   * Used for true end-to-end encrypted direct relays (/msg and /send) even when routed via a room server.
   */
  sealCifraChainEnvelope(
    plaintext: Uint8Array,
    recipientBundle: PeerPublicBundle,
    senderKeys: LocalIdentityKeys,
  ): Result<{ readonly envelopeB64: string; readonly signatureB64: string }, DomainError>;

  openCifraChainEnvelope(
    envelopeB64: string,
    signatureB64: string,
    senderBundle: PeerPublicBundle,
    recipientKeys: LocalIdentityKeys,
  ): Result<Uint8Array, DomainError>;

  sha256Hex(data: Uint8Array): string;
}

export interface AsciiConverterPort {
  renderImageFile(
    filePath: string,
    options?: AsciiRenderOptions,
  ): Promise<Result<AsciiRenderResult, DomainError>>;

  renderImageBuffer(
    buffer: Buffer,
    options?: AsciiRenderOptions,
  ): Promise<Result<AsciiRenderResult, DomainError>>;

  renderStickerBuffer(
    buffer: Buffer,
    options?: AsciiRenderOptions,
  ): Promise<Result<ColoredAsciiStickerData, DomainError>>;
}

export interface HistoryStorePort {
  append(entry: HistoryEntry): Promise<void>;
  readRecent(limit: number): Promise<readonly HistoryEntry[]>;
}

export interface FileStorePort {
  readonly downloadsDir: string;
  readFile(filePath: string): Promise<Result<{ readonly fileName: string; readonly data: Buffer }, DomainError>>;
  saveFile(fileName: string, data: Buffer): Promise<Result<string, DomainError>>;
}

export interface TerminalOutputPort {
  writeLine(line: string): void;
  writeProgress(line: string): void;
  clearProgress(): void;
  getColumns(): number;
}

export type { BombermanServicePort, BombermanStateListener } from './bomberman-port.js';
export type { PadHubServicePort, PadHubListener } from './pad-port.js';
export type { EmulatorSaveStatePort } from './emulator-port.js';
export type { RemoteBrowserPort, BrowserEventListener } from './browser-port.js';
export type { ArcadeGamesServicePort, ArcadeStateListener } from './arcade-games-port.js';
export type { DeadDropStorePort } from './deaddrop-port.js';
export type { TelemetryProviderPort } from './telemetry-port.js';
export type { WifiBridgePort } from './wifi-bridge-port.js';
export type {
  SessionExportOutput,
  SessionImportOutput,
  SessionSnapshotPort,
} from './session-snapshot-port.js';
export type { HomelabCameraSnapshotOutput, HomelabPort } from './homelab-port.js';
export type {
  AssistantAuditPort,
  AssistantChatOutput,
  AssistantMemoryPort,
  AssistantPersonaPort,
  AssistantServicePort,
  AssistantStatusOverview,
  LlmChatMessage,
  LlmInferencePort,
  OsActionExecutionOutput,
  OsActionExecutorPort,
  OsStateReaderPort,
  SkillRegistryPort,
} from './assistant-port.js';
export type {
  YgoBoosterOpenResult,
  YgoCardImageOutput,
  YgoCardSearchResult,
  YgoDatabasePort,
  YgoDatabaseStats,
  YgoDuelView,
  YgoExtendedRunState,
  YgoPendingReward,
  YgoProfileStats,
  YgoPulledBoosterCard,
  YgoRoguelikeCatalog,
  YgoRoguelikeServicePort,
  YgoRunHistoryEntry,
  YgoSaveProfile,
  YgoSaveStorePort,
  YgoShopOfferCard,
  YgoShopState,
} from './ygo-port.js';
