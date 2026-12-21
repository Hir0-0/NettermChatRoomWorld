/**
 * REA Provider: Cyberdeck Telemetry Radar metrics snapshot builder.
 * Aggregates live process uptime, memory usage, connected clients (E2EE vs Legacy),
 * encrypted frame counters, and active Dead Drops without mutating any state.
 */

import type { UiFullSnapshot } from '../../application/ui-session-controller.js';

export interface TelemetrySnapshot {
  readonly serverTimestamp: string;
  readonly uptimeSeconds: number;
  readonly memoryRssMb: number;
  readonly heapUsedMb: number;
  readonly connectionStatus: UiFullSnapshot['connection']['status'];
  readonly mode: UiFullSnapshot['connection']['mode'];
  readonly endpoint: string;
  readonly totalClients: number;
  readonly e2eeClients: number;
  readonly legacyClients: number;
  readonly activeEncryptedSessions: number;
  readonly totalTxFrames: number;
  readonly totalRxFrames: number;
  readonly activeDeadDrops: number;
  readonly clients: readonly {
    readonly nick: string;
    readonly transportMode: string;
    readonly verified: boolean;
    readonly fingerprintShort: string;
  }[];
}

export class TelemetryProvider {
  private readonly startedAtMs = Date.now();

  buildSnapshot(params: {
    uiSnapshot: UiFullSnapshot;
    activeDeadDrops: number;
  }): TelemetrySnapshot {
    const { uiSnapshot, activeDeadDrops } = params;
    const mem = process.memoryUsage();
    let e2eeClients = 0;
    let legacyClients = 0;

    for (const u of uiSnapshot.users) {
      if (u.transportMode === 'legacy-bbs') legacyClients += 1;
      else e2eeClients += 1;
    }

    let totalTxFrames = 0;
    let totalRxFrames = 0;
    for (const s of uiSnapshot.sessions) {
      totalTxFrames += s.snapshot.txSeq;
      totalRxFrames += s.snapshot.rxSeq;
    }

    return {
      serverTimestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAtMs) / 1000),
      memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      connectionStatus: uiSnapshot.connection.status,
      mode: uiSnapshot.connection.mode,
      endpoint: uiSnapshot.connection.displayEndpoint,
      totalClients: uiSnapshot.users.length,
      e2eeClients,
      legacyClients,
      activeEncryptedSessions: uiSnapshot.sessions.length,
      totalTxFrames,
      totalRxFrames,
      activeDeadDrops,
      clients: uiSnapshot.users.map((u) => ({
        nick: u.nick,
        transportMode: u.transportMode,
        verified: u.verified,
        fingerprintShort: u.fingerprint ? u.fingerprint.slice(0, 19) : 'sem-chave',
      })),
    };
  }
}
