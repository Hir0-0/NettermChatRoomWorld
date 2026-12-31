/**
 * Entidades puras de domínio do Wi-Fi Bridge (espelhamento PC <-> Celular na LAN, zero I/O).
 */

import type { AnsiColorName, ColoredAsciiStickerData } from './types.js';

export const MAX_WIFI_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB

export interface WifiDevicePeer {
  readonly clientId: string;
  readonly nick: string;
  readonly avatar: string;
  readonly color: AnsiColorName;
  readonly badge: string;
  readonly deviceType: 'pc' | 'mobile';
  readonly lastSeenAt: number;
}

export interface WifiChatMessage {
  readonly id: string;
  readonly clientId: string;
  readonly senderNick: string;
  readonly senderAvatar: string;
  readonly senderColor: AnsiColorName;
  readonly senderBadge: string;
  readonly deviceType: 'pc' | 'mobile';
  readonly body: string;
  readonly timestamp: string;
}

export interface WifiSharedFileSummary {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly isImage: boolean;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly senderNick: string;
  readonly senderClientId: string;
  readonly deviceType: 'pc' | 'mobile';
  readonly uploadedAt: string;
  readonly downloadUrl: string;
  readonly previewUrl?: string;
}

export interface WifiStickerBroadcast {
  readonly id: string;
  readonly clientId: string;
  readonly senderNick: string;
  readonly senderAvatar: string;
  readonly senderColor: AnsiColorName;
  readonly senderBadge: string;
  readonly fileName: string;
  readonly sticker: ColoredAsciiStickerData;
  readonly timestamp: string;
}

export interface WifiEcoSimAction {
  readonly clientId: string;
  readonly kind: 'paint' | 'paint_batch' | 'mode' | 'dayMode' | 'control' | 'stamp' | 'sync';
  readonly mode?: 'terrarium' | 'life' | 'sand';
  readonly dayMode?: 'auto' | 'day' | 'night';
  readonly dayPhase?: number;
  readonly running?: boolean;
  readonly action?: 'toggle' | 'step' | 'seed' | 'clear';
  readonly stamp?: 'glider' | 'pulsar';
  readonly x?: number;
  readonly y?: number;
  readonly cx?: number;
  readonly cy?: number;
  readonly mat?: string | number;
  readonly radius?: number;
  readonly points?: ReadonlyArray<{ cx: number; cy: number; mat: string | number; radius: number }>;
  readonly tick?: number;
  readonly gridB64?: string;
  readonly energyB64?: string;
  readonly timestamp: string;
}
