/**
 * REA Provider: Dead Drop (Temporary Self-Destructing Vault).
 * Stores ephemeral notes or files strictly in RAM with automatic expiration by
 * download count (burn-after-read) and/or TTL minutes. Never writes secrets to disk.
 */

import crypto from 'node:crypto';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';

export interface CreateDeadDropRequest {
  readonly kind: 'note' | 'file';
  readonly title?: string;
  readonly fileName?: string;
  readonly contentText?: string;
  readonly dataB64?: string;
  /** Auto-destroy after N downloads/reads (default 1 = burn-after-read) */
  readonly maxDownloads?: number;
  /** Auto-destroy after N minutes (1..1440, default 10) */
  readonly ttlMinutes?: number;
  readonly senderNick?: string;
}

export interface DeadDropSummary {
  readonly id: string;
  readonly kind: 'note' | 'file';
  readonly title: string;
  readonly fileName: string | null;
  readonly sizeBytes: number;
  readonly senderNick: string;
  readonly remainingDownloads: number;
  readonly maxDownloads: number;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly remainingSeconds: number;
}

export interface ClaimedDeadDrop {
  readonly id: string;
  readonly kind: 'note' | 'file';
  readonly title: string;
  readonly fileName: string | null;
  readonly contentText?: string;
  readonly dataB64?: string;
  readonly sizeBytes: number;
  readonly senderNick: string;
  readonly destroyed: boolean;
  readonly remainingDownloads: number;
}

interface StoredDeadDrop {
  readonly id: string;
  readonly kind: 'note' | 'file';
  readonly title: string;
  readonly fileName: string | null;
  readonly contentText?: string;
  readonly dataB64?: string;
  readonly sizeBytes: number;
  readonly senderNick: string;
  remainingDownloads: number;
  readonly maxDownloads: number;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

const MAX_DROP_BYTES = 10 * 1024 * 1024; // 10 MiB per in-memory drop
const MAX_ACTIVE_DROPS = 50;

export class DeadDropStore {
  private readonly items = new Map<string, StoredDeadDrop>();
  private readonly nowFn: () => number;

  constructor(options?: { nowFn?: () => number }) {
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  purgeExpired(): number {
    const now = this.nowFn();
    let removed = 0;
    for (const [id, item] of this.items.entries()) {
      if (item.expiresAtMs <= now || item.remainingDownloads <= 0) {
        this.items.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  countActive(): number {
    this.purgeExpired();
    return this.items.size;
  }

  listSummaries(): readonly DeadDropSummary[] {
    this.purgeExpired();
    const now = this.nowFn();
    return Array.from(this.items.values())
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title,
        fileName: item.fileName,
        sizeBytes: item.sizeBytes,
        senderNick: item.senderNick,
        remainingDownloads: item.remainingDownloads,
        maxDownloads: item.maxDownloads,
        createdAt: new Date(item.createdAtMs).toISOString(),
        expiresAt: new Date(item.expiresAtMs).toISOString(),
        remainingSeconds: Math.max(0, Math.ceil((item.expiresAtMs - now) / 1000)),
      }));
  }

  create(req: CreateDeadDropRequest): Result<DeadDropSummary, DomainError> {
    this.purgeExpired();
    if (this.items.size >= MAX_ACTIVE_DROPS) {
      return err(
        domainError('VALIDATION_ERROR', 'Limite de Dead Drops ativos atingido. Aguarde expirar ou exclua um.'),
      );
    }

    const kind = req.kind === 'file' ? 'file' : 'note';
    const maxDownloads = Math.max(1, Math.min(20, Math.floor(req.maxDownloads ?? 1)));
    const ttlMinutes = Math.max(1, Math.min(1440, Number(req.ttlMinutes ?? 10) || 10));
    const senderNick = (req.senderNick ?? 'anon').trim().slice(0, 24) || 'anon';

    let sizeBytes = 0;
    let contentText: string | undefined;
    let dataB64: string | undefined;
    let fileName: string | null = null;
    let title = (req.title ?? '').trim().slice(0, 60);

    if (kind === 'note') {
      const text = (req.contentText ?? '').trim();
      if (!text) {
        return err(domainError('VALIDATION_ERROR', 'Escreva o conteudo da nota temporaria.'));
      }
      sizeBytes = Buffer.byteLength(text, 'utf8');
      if (sizeBytes > MAX_DROP_BYTES) {
        return err(domainError('VALIDATION_ERROR', 'Nota excede o limite maximo.'));
      }
      contentText = text;
      title = title || 'Nota Efemera';
    } else {
      const rawB64 = (req.dataB64 ?? '').trim();
      if (!rawB64) {
        return err(domainError('VALIDATION_ERROR', 'Selecione um arquivo para o Dead Drop.'));
      }
      const buf = Buffer.from(rawB64, 'base64');
      sizeBytes = buf.length;
      if (sizeBytes === 0 || sizeBytes > MAX_DROP_BYTES) {
        return err(
          domainError('VALIDATION_ERROR', 'Arquivo invalido ou acima do limite de 10 MB.'),
        );
      }
      dataB64 = rawB64;
      fileName =
        (req.fileName ?? 'drop.bin')
          .split(/[\\/]/)
          .pop()
          ?.replace(/[^a-zA-Z0-9._-]/g, '_')
          .slice(0, 80) || 'drop.bin';
      title = title || fileName;
    }

    const id = `DD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = this.nowFn();
    const expiresAtMs = now + ttlMinutes * 60 * 1000;

    const stored: StoredDeadDrop = {
      id,
      kind,
      title,
      fileName,
      contentText,
      dataB64,
      sizeBytes,
      senderNick,
      remainingDownloads: maxDownloads,
      maxDownloads,
      createdAtMs: now,
      expiresAtMs,
    };

    this.items.set(id, stored);

    return ok({
      id,
      kind,
      title,
      fileName,
      sizeBytes,
      senderNick,
      remainingDownloads: maxDownloads,
      maxDownloads,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      remainingSeconds: Math.ceil((expiresAtMs - now) / 1000),
    });
  }

  claim(id: string): Result<ClaimedDeadDrop, DomainError> {
    this.purgeExpired();
    const item = this.items.get(id.trim().toUpperCase()) ?? this.items.get(id.trim());
    if (!item) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          `Dead Drop "${id}" nao encontrado, ja foi autodestruido ou expirou.`,
        ),
      );
    }

    item.remainingDownloads -= 1;
    const destroyed = item.remainingDownloads <= 0;
    if (destroyed) {
      this.items.delete(item.id);
    }

    return ok({
      id: item.id,
      kind: item.kind,
      title: item.title,
      fileName: item.fileName,
      contentText: item.contentText,
      dataB64: item.dataB64,
      sizeBytes: item.sizeBytes,
      senderNick: item.senderNick,
      destroyed,
      remainingDownloads: Math.max(0, item.remainingDownloads),
    });
  }

  destroy(id: string): Result<boolean, DomainError> {
    this.purgeExpired();
    const deleted = this.items.delete(id.trim().toUpperCase()) || this.items.delete(id.trim());
    if (!deleted) {
      return err(domainError('VALIDATION_ERROR', `Dead Drop "${id}" nao encontrado.`));
    }
    return ok(true);
  }
}
