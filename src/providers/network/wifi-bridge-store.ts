/**
 * REA Provider: Local Wi-Fi Multi-Device Bridge (PC <-> Smartphone).
 * Supports:
 *  - Distinct multi-device presence & real-time chat (PC <-> Mobile)
 *  - Real binary & image file sharing up to 25 MiB with accurate Content-Type
 *  - Real-time EcoSim shared state/event cache for cross-device live sync
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  VALID_ANSI_COLORS,
  sanitizeAvatar,
  sanitizeBadge,
  sanitizeNickname,
  type AnsiColorName,
  type ColoredAsciiStickerData,
} from '../../domain/types.js';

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

interface StoredWifiFile extends WifiSharedFileSummary {
  readonly data: Buffer;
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

export const MAX_WIFI_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB
const MAX_STORED_FILES = 32;
const MAX_CHAT_HISTORY = 100;
const DEVICE_TTL_MS = 90_000;

const EXT_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

export function inferMimeType(fileName: string, providedMime?: string): string {
  const cleaned = (providedMime || '').trim().toLowerCase().slice(0, 96);
  if (cleaned && cleaned !== 'application/octet-stream') {
    return cleaned;
  }
  const ext = path.extname(fileName).toLowerCase();
  return EXT_MIME_MAP[ext] ?? 'application/octet-stream';
}

export class WifiBridgeStore {
  private readonly peers = new Map<string, WifiDevicePeer>();
  private readonly messages: WifiChatMessage[] = [];
  private readonly files = new Map<string, StoredWifiFile>();
  private latestEcoSimSync: WifiEcoSimAction | null = null;

  registerPeer(input: {
    clientId: string;
    nick?: string;
    avatar?: string;
    color?: string;
    badge?: string;
    deviceType?: string;
  }): WifiDevicePeer {
    this.pruneStalePeers();
    const id = input.clientId.trim().slice(0, 48) || `dev-${crypto.randomBytes(4).toString('hex')}`;
    const existing = this.peers.get(id);
    const deviceType: 'pc' | 'mobile' = input.deviceType === 'mobile' ? 'mobile' : 'pc';
    const color: AnsiColorName =
      input.color && VALID_ANSI_COLORS.includes(input.color as AnsiColorName)
        ? (input.color as AnsiColorName)
        : existing?.color ?? (deviceType === 'mobile' ? 'cyan' : 'green');

    const peer: WifiDevicePeer = {
      clientId: id,
      nick: sanitizeNickname(
        input.nick || existing?.nick || (deviceType === 'mobile' ? `mobile_${id.slice(-4)}` : `pc_${id.slice(-4)}`),
      ),
      avatar: sanitizeAvatar(input.avatar ?? existing?.avatar ?? (deviceType === 'mobile' ? '📱' : 'ヒロ')),
      color,
      badge: sanitizeBadge(input.badge ?? existing?.badge ?? (deviceType === 'mobile' ? 'WIFI' : 'PC')),
      deviceType,
      lastSeenAt: Date.now(),
    };
    this.peers.set(id, peer);
    return peer;
  }

  removePeer(clientId: string): void {
    this.peers.delete(clientId);
  }

  listPeers(): readonly WifiDevicePeer[] {
    this.pruneStalePeers();
    return Array.from(this.peers.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  addChatMessage(input: {
    clientId: string;
    senderNick?: string;
    senderAvatar?: string;
    senderColor?: string;
    senderBadge?: string;
    deviceType?: string;
    body: string;
  }): Result<WifiChatMessage, DomainError> {
    const text = input.body.trim();
    if (!text) {
      return err(domainError('VALIDATION_ERROR', 'Mensagem vazia.'));
    }
    const peer = this.registerPeer({
      clientId: input.clientId,
      nick: input.senderNick,
      avatar: input.senderAvatar,
      color: input.senderColor,
      badge: input.senderBadge,
      deviceType: input.deviceType,
    });

    const msg: WifiChatMessage = {
      id: `wmsg-${crypto.randomBytes(4).toString('hex')}`,
      clientId: peer.clientId,
      senderNick: peer.nick,
      senderAvatar: peer.avatar,
      senderColor: peer.color,
      senderBadge: peer.badge,
      deviceType: peer.deviceType,
      body: text.slice(0, 2000),
      timestamp: new Date().toISOString(),
    };

    this.messages.push(msg);
    if (this.messages.length > MAX_CHAT_HISTORY) {
      this.messages.splice(0, this.messages.length - MAX_CHAT_HISTORY);
    }
    return ok(msg);
  }

  listMessages(): readonly WifiChatMessage[] {
    return [...this.messages];
  }

  addFileBuffer(input: {
    fileName: string;
    mimeType?: string;
    data: Buffer;
    senderNick?: string;
    senderClientId?: string;
    deviceType?: string;
  }): Result<WifiSharedFileSummary, DomainError> {
    const cleanName = path.basename((input.fileName || '').trim()).replace(/[\r\n\t]+/g, '_').slice(0, 140);
    if (!cleanName) {
      return err(domainError('VALIDATION_ERROR', 'Nome de arquivo invalido.'));
    }
    if (!input.data || input.data.length === 0) {
      return err(domainError('VALIDATION_ERROR', 'Conteudo do arquivo vazio.'));
    }
    if (input.data.length > MAX_WIFI_FILE_BYTES) {
      return err(domainError('VALIDATION_ERROR', 'Arquivo excede o limite de 25 MB no Wi-Fi Bridge.'));
    }

    const id = `wf-${crypto.randomBytes(4).toString('hex')}`;
    const sha256 = crypto.createHash('sha256').update(input.data).digest('hex');
    const mimeType = inferMimeType(cleanName, input.mimeType);
    const isImage = mimeType.startsWith('image/') && mimeType !== 'image/svg+xml';
    const downloadUrl = `/api/wifi/files/${encodeURIComponent(id)}`;
    const summary: WifiSharedFileSummary = {
      id,
      fileName: cleanName,
      mimeType,
      isImage,
      sizeBytes: input.data.length,
      sha256,
      senderNick: sanitizeNickname(input.senderNick || 'dispositivo'),
      senderClientId: (input.senderClientId || 'host').slice(0, 48),
      deviceType: input.deviceType === 'mobile' ? 'mobile' : 'pc',
      uploadedAt: new Date().toISOString(),
      downloadUrl,
      previewUrl: isImage ? `${downloadUrl}?inline=1` : undefined,
    };

    this.files.set(id, { ...summary, data: input.data });

    // Evict oldest files when above limit
    if (this.files.size > MAX_STORED_FILES) {
      const oldestKey = this.files.keys().next().value;
      if (oldestKey) this.files.delete(oldestKey);
    }

    return ok(summary);
  }

  addFile(input: {
    fileName: string;
    mimeType?: string;
    dataB64: string;
    senderNick?: string;
    senderClientId?: string;
    deviceType?: string;
  }): Result<WifiSharedFileSummary, DomainError> {
    const data = Buffer.from(input.dataB64 || '', 'base64');
    return this.addFileBuffer({
      fileName: input.fileName,
      mimeType: input.mimeType,
      data,
      senderNick: input.senderNick,
      senderClientId: input.senderClientId,
      deviceType: input.deviceType,
    });
  }

  listFiles(): readonly WifiSharedFileSummary[] {
    return Array.from(this.files.values())
      .map(({ data: _data, ...summary }) => summary)
      .reverse();
  }

  getFileForDownload(id: string): Result<{ summary: WifiSharedFileSummary; data: Buffer }, DomainError> {
    const found = this.files.get(id);
    if (!found) {
      return err(domainError('VALIDATION_ERROR', 'Arquivo Wi-Fi nao encontrado ou ja removido.'));
    }
    const { data, ...summary } = found;
    return ok({ summary, data });
  }

  removeFile(id: string): Result<boolean, DomainError> {
    if (!this.files.delete(id)) {
      return err(domainError('VALIDATION_ERROR', 'Arquivo Wi-Fi nao encontrado.'));
    }
    return ok(true);
  }

  recordEcoSimAction(raw: Partial<WifiEcoSimAction>): Result<WifiEcoSimAction, DomainError> {
    const validKinds = new Set(['paint', 'paint_batch', 'mode', 'dayMode', 'control', 'stamp', 'sync']);
    if (!raw.kind || !validKinds.has(raw.kind)) {
      return err(domainError('VALIDATION_ERROR', 'Acao EcoSim invalida.'));
    }

    const event: WifiEcoSimAction = {
      clientId: String(raw.clientId || 'anon').slice(0, 48),
      kind: raw.kind,
      mode: raw.mode === 'life' || raw.mode === 'sand' ? raw.mode : raw.mode === 'terrarium' ? 'terrarium' : undefined,
      dayMode: raw.dayMode === 'day' || raw.dayMode === 'night' ? raw.dayMode : raw.dayMode === 'auto' ? 'auto' : undefined,
      dayPhase: typeof raw.dayPhase === 'number' && Number.isFinite(raw.dayPhase) ? raw.dayPhase : undefined,
      running: typeof raw.running === 'boolean' ? raw.running : undefined,
      action:
        raw.action === 'toggle' || raw.action === 'step' || raw.action === 'seed' || raw.action === 'clear'
          ? raw.action
          : undefined,
      stamp: raw.stamp === 'glider' || raw.stamp === 'pulsar' ? raw.stamp : undefined,
      x: typeof raw.x === 'number' ? raw.x : undefined,
      y: typeof raw.y === 'number' ? raw.y : undefined,
      cx: typeof raw.cx === 'number' ? raw.cx : undefined,
      cy: typeof raw.cy === 'number' ? raw.cy : undefined,
      mat: typeof raw.mat === 'string' || typeof raw.mat === 'number' ? raw.mat : undefined,
      radius: typeof raw.radius === 'number' ? raw.radius : undefined,
      points: Array.isArray(raw.points) ? raw.points.slice(0, 80) : undefined,
      tick: typeof raw.tick === 'number' ? raw.tick : undefined,
      gridB64: typeof raw.gridB64 === 'string' && raw.gridB64.length <= 64_000 ? raw.gridB64 : undefined,
      energyB64: typeof raw.energyB64 === 'string' && raw.energyB64.length <= 64_000 ? raw.energyB64 : undefined,
      timestamp: new Date().toISOString(),
    };

    if (event.kind === 'sync' && event.gridB64) {
      this.latestEcoSimSync = event;
    }

    return ok(event);
  }

  getLatestEcoSimSync(): WifiEcoSimAction | null {
    return this.latestEcoSimSync;
  }

  private pruneStalePeers(): void {
    const cutoff = Date.now() - DEVICE_TTL_MS;
    for (const [id, peer] of this.peers.entries()) {
      if (peer.lastSeenAt < cutoff) {
        this.peers.delete(id);
      }
    }
  }
}
