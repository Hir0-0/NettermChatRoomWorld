/**
 * REA Provider: Local Wi-Fi Multi-Device Bridge (PC <-> Smartphone).
 * Allows multiple browsers connected to the same Cyberdeck Web UI over LAN/Wi-Fi
 * to chat with distinct nicknames/profiles and transfer files immediately
 * (upload on phone -> instant download on PC and vice versa), without breaking
 * TCP / NetTerm / Hamachi P2P / CifraChain sessions.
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
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly senderNick: string;
  readonly senderClientId: string;
  readonly deviceType: 'pc' | 'mobile';
  readonly uploadedAt: string;
  readonly downloadUrl: string;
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

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MiB
const MAX_STORED_FILES = 24;
const MAX_CHAT_HISTORY = 100;
const DEVICE_TTL_MS = 60_000;

export class WifiBridgeStore {
  private readonly peers = new Map<string, WifiDevicePeer>();
  private readonly messages: WifiChatMessage[] = [];
  private readonly files = new Map<string, StoredWifiFile>();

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

  addFile(input: {
    fileName: string;
    mimeType?: string;
    dataB64: string;
    senderNick?: string;
    senderClientId?: string;
    deviceType?: string;
  }): Result<WifiSharedFileSummary, DomainError> {
    const cleanName = path.basename((input.fileName || '').trim()).slice(0, 120);
    if (!cleanName) {
      return err(domainError('VALIDATION_ERROR', 'Nome de arquivo invalido.'));
    }
    const data = Buffer.from(input.dataB64 || '', 'base64');
    if (data.length === 0) {
      return err(domainError('VALIDATION_ERROR', 'Conteudo do arquivo vazio.'));
    }
    if (data.length > MAX_FILE_BYTES) {
      return err(domainError('VALIDATION_ERROR', 'Arquivo excede o limite de 15 MB no Wi-Fi Bridge.'));
    }

    const id = `wf-${crypto.randomBytes(4).toString('hex')}`;
    const sha256 = crypto.createHash('sha256').update(data).digest('hex');
    const summary: WifiSharedFileSummary = {
      id,
      fileName: cleanName,
      mimeType: (input.mimeType || 'application/octet-stream').slice(0, 96),
      sizeBytes: data.length,
      sha256,
      senderNick: sanitizeNickname(input.senderNick || 'dispositivo'),
      senderClientId: (input.senderClientId || 'host').slice(0, 48),
      deviceType: input.deviceType === 'mobile' ? 'mobile' : 'pc',
      uploadedAt: new Date().toISOString(),
      downloadUrl: `/api/wifi/files/${encodeURIComponent(id)}/download`,
    };

    this.files.set(id, { ...summary, data });

    // Evict oldest files when above limit
    if (this.files.size > MAX_STORED_FILES) {
      const oldestKey = this.files.keys().next().value;
      if (oldestKey) this.files.delete(oldestKey);
    }

    return ok(summary);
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

  private pruneStalePeers(): void {
    const cutoff = Date.now() - DEVICE_TTL_MS;
    for (const [id, peer] of this.peers.entries()) {
      if (peer.lastSeenAt < cutoff) {
        this.peers.delete(id);
      }
    }
  }
}
