/**
 * Entidades puras de domínio para Sessão Portável do Adão Web OS (ZERO I/O).
 * Permite exportar/importar estado de trabalho (janelas abertas, notas Zine, favoritos
 * do CyberBrowser, apps customizados e futura memória do Assistente) com integridade SHA-256
 * e cifragem opcional ponta a ponta via CifraChain (CCHY1).
 */

import type { BrowserBookmark } from './browser-types.js';
import type { WebOsProfile } from './types.js';

export const SESSION_SNAPSHOT_FORMAT = 'ADAO_SESSION_V1' as const;
export const SESSION_SNAPSHOT_VERSION = 1 as const;

export type SessionSnapshotMode = 'plain' | 'cifrachain-cchy1';

export interface SessionWindowSnapshot {
  readonly id: string;
  readonly title?: string;
  readonly minimized?: boolean;
  readonly maximized?: boolean;
  readonly left?: number;
  readonly top?: number;
  readonly width?: number;
  readonly height?: number;
}

export interface SessionZineDraft {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly updatedAt?: string;
}

export interface SessionClientWorkspaceState {
  readonly windows: readonly SessionWindowSnapshot[];
  readonly zineDrafts?: readonly SessionZineDraft[];
  readonly theme?: 'dark' | 'light';
  readonly skin?: 'blade-runner' | 'night-city' | 'tales-loop' | 'hiro-crt' | 'obsidian-minimal';
  readonly crt?: 'on' | 'off';
}

export interface SessionCustomAppSnapshot {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly icon?: string;
  readonly category?: string;
  readonly accent?: string;
  readonly description?: string;
  readonly openMode?: 'iframe' | 'popup';
}

export interface SessionSnapshotPayload {
  readonly version: typeof SESSION_SNAPSHOT_VERSION;
  readonly exportedAt: string;
  readonly profile: WebOsProfile;
  readonly clientState: SessionClientWorkspaceState;
  readonly customApps: readonly SessionCustomAppSnapshot[];
  readonly browserBookmarks: readonly BrowserBookmark[];
  /** Espaço reservado para memória/estado do Assistente Adão (Etapa 5+) */
  readonly assistantState?: Record<string, unknown>;
}

export interface SessionSnapshotCounts {
  readonly windows: number;
  readonly zineDrafts: number;
  readonly customApps: number;
  readonly bookmarks: number;
}

export interface SessionSnapshotSummary {
  readonly fileName: string;
  readonly exportedAt: string;
  readonly mode: SessionSnapshotMode;
  readonly encrypted: boolean;
  readonly sizeBytes: number;
  readonly payloadSha256: string;
  readonly counts: SessionSnapshotCounts;
}

export interface PlainSessionSnapshotEnvelope {
  readonly format: typeof SESSION_SNAPSHOT_FORMAT;
  readonly version: typeof SESSION_SNAPSHOT_VERSION;
  readonly mode: 'plain';
  readonly encrypted: false;
  readonly exportedAt: string;
  readonly payloadSha256: string;
  readonly counts: SessionSnapshotCounts;
  readonly payload: SessionSnapshotPayload;
}

export interface EncryptedSessionSnapshotEnvelope {
  readonly format: typeof SESSION_SNAPSHOT_FORMAT;
  readonly version: typeof SESSION_SNAPSHOT_VERSION;
  readonly mode: 'cifrachain-cchy1';
  readonly encrypted: true;
  readonly exportedAt: string;
  readonly payloadSha256: string;
  readonly senderFingerprint: string;
  readonly counts: SessionSnapshotCounts;
  readonly envelopeB64: string;
  readonly signatureB64: string;
}

export type SessionSnapshotEnvelope =
  | PlainSessionSnapshotEnvelope
  | EncryptedSessionSnapshotEnvelope;
