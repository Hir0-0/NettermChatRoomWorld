/**
 * Entidades puras de domínio do cofre efêmero Dead Drop (zero I/O).
 */

export interface CreateDeadDropRequest {
  readonly kind: 'note' | 'file';
  readonly title?: string;
  readonly fileName?: string;
  readonly contentText?: string;
  readonly dataB64?: string;
  /** Autodestruição após N downloads/leituras (padrão 1 = burn-after-read) */
  readonly maxDownloads?: number;
  /** Autodestruição após N minutos (1..1440, padrão 10) */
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
