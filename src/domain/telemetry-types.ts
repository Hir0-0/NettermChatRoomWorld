/**
 * Entidades puras de domínio para Telemetria do Adão Web OS (zero I/O).
 */

import type { NodeRole } from './types.js';

export type TelemetryConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type TelemetryConnectionMode = NodeRole | null;

export interface TelemetryClientEntry {
  readonly nick: string;
  readonly transportMode: string;
  readonly verified: boolean;
  readonly fingerprintShort: string;
}

/** Projeção mínima somente leitura do estado da sessão necessária para montar a telemetria. */
export interface TelemetrySnapshotInput {
  readonly connection: {
    readonly status: TelemetryConnectionStatus;
    readonly mode: TelemetryConnectionMode;
    readonly displayEndpoint: string;
  };
  readonly users: readonly {
    readonly nick: string;
    readonly transportMode: string;
    readonly verified: boolean;
    readonly fingerprint?: string | null;
  }[];
  readonly sessions: readonly {
    readonly snapshot: {
      readonly txSeq: number;
      readonly rxSeq: number;
    };
  }[];
}

export interface TelemetrySnapshot {
  readonly serverTimestamp: string;
  readonly uptimeSeconds: number;
  readonly memoryRssMb: number;
  readonly heapUsedMb: number;
  readonly connectionStatus: TelemetryConnectionStatus;
  readonly mode: TelemetryConnectionMode;
  readonly endpoint: string;
  readonly totalClients: number;
  readonly e2eeClients: number;
  readonly legacyClients: number;
  readonly activeEncryptedSessions: number;
  readonly totalTxFrames: number;
  readonly totalRxFrames: number;
  readonly activeDeadDrops: number;
  readonly clients: readonly TelemetryClientEntry[];
}
