/**
 * Porta REA do Laboratório Doméstico (HomeLab: LAN Discovery, Roteador, Câmeras IP e Sidecar Python).
 */

import type {
  AddHomelabCameraRequest,
  AddHomelabDeviceRequest,
  ConfigureSidecarRequest,
  ProbeHostRequest,
} from '../contracts/homelab-contract.js';
import type {
  HomelabCamera,
  HomelabDevice,
  HomelabHostProbeResult,
  HomelabOverviewSnapshot,
  HomelabSidecarStatus,
} from '../domain/homelab-types.js';
import type { DomainError, Result } from '../domain/result.js';

export interface HomelabCameraSnapshotOutput {
  readonly buffer: Buffer;
  readonly contentType: string;
}

export interface HomelabPort {
  getOverview(): Promise<HomelabOverviewSnapshot>;
  discoverLanDevices(options?: {
    probeCommonPorts?: boolean;
  }): Promise<Result<HomelabOverviewSnapshot, DomainError>>;
  addDevice(req: AddHomelabDeviceRequest): Promise<Result<HomelabDevice, DomainError>>;
  removeDevice(id: string): Promise<Result<boolean, DomainError>>;
  probeHost(req: ProbeHostRequest): Promise<Result<HomelabHostProbeResult, DomainError>>;
  addCamera(req: AddHomelabCameraRequest): Promise<Result<HomelabCamera, DomainError>>;
  removeCamera(id: string): Promise<Result<boolean, DomainError>>;
  getCameraSnapshot(id: string): Promise<Result<HomelabCameraSnapshotOutput, DomainError>>;
  getSidecarStatus(): Promise<HomelabSidecarStatus>;
  configureSidecar(req: ConfigureSidecarRequest): Promise<Result<HomelabSidecarStatus, DomainError>>;
}
