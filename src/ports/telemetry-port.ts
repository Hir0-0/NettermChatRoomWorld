/**
 * Porta REA de Telemetria do Adão Web OS.
 */

import type { TelemetrySnapshot, TelemetrySnapshotInput } from '../domain/telemetry-types.js';

export interface TelemetryProviderPort {
  buildSnapshot(params: {
    uiSnapshot: TelemetrySnapshotInput;
    activeDeadDrops: number;
  }): TelemetrySnapshot;
}
