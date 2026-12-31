/**
 * Porta REA do Wi-Fi Bridge (presença multi-dispositivo, chat LAN, arquivos até 25 MiB e EcoSim sync).
 */

import type { DomainError, Result } from '../domain/result.js';
import type {
  WifiChatMessage,
  WifiDevicePeer,
  WifiEcoSimAction,
  WifiSharedFileSummary,
} from '../domain/wifi-bridge-types.js';

export interface WifiBridgePort {
  registerPeer(input: {
    clientId: string;
    nick?: string;
    avatar?: string;
    color?: string;
    badge?: string;
    deviceType?: string;
  }): WifiDevicePeer;
  removePeer(clientId: string): void;
  listPeers(): readonly WifiDevicePeer[];
  addChatMessage(input: {
    clientId: string;
    senderNick?: string;
    senderAvatar?: string;
    senderColor?: string;
    senderBadge?: string;
    deviceType?: string;
    body: string;
  }): Result<WifiChatMessage, DomainError>;
  listMessages(): readonly WifiChatMessage[];
  addFileBuffer(input: {
    fileName: string;
    mimeType?: string;
    data: Buffer;
    senderNick?: string;
    senderClientId?: string;
    deviceType?: string;
  }): Result<WifiSharedFileSummary, DomainError>;
  addFile(input: {
    fileName: string;
    mimeType?: string;
    dataB64: string;
    senderNick?: string;
    senderClientId?: string;
    deviceType?: string;
  }): Result<WifiSharedFileSummary, DomainError>;
  listFiles(): readonly WifiSharedFileSummary[];
  getFileForDownload(id: string): Result<{ summary: WifiSharedFileSummary; data: Buffer }, DomainError>;
  removeFile(id: string): Result<boolean, DomainError>;
  recordEcoSimAction(raw: Partial<WifiEcoSimAction>): Result<WifiEcoSimAction, DomainError>;
  getLatestEcoSimSync(): WifiEcoSimAction | null;
}
