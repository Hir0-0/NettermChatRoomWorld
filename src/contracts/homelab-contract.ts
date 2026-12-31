/**
 * Contratos e validação de entrada HTTP do Laboratório Doméstico (HomeLab).
 */

import {
  DEFAULT_HOMELAB_PROBE_PORTS,
  detectCameraProtocol,
  isPrivateOrLocalHost,
  type HomelabCameraProtocol,
  type HomelabDeviceKind,
} from '../domain/homelab-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';

const VALID_KINDS = new Set<HomelabDeviceKind>([
  'router',
  'camera',
  'notebook',
  'server',
  'iot',
  'unknown',
]);

export interface AddHomelabDeviceRequest {
  readonly name: string;
  readonly host: string;
  readonly kind: HomelabDeviceKind;
  readonly port?: number;
  readonly mac?: string;
  readonly notes?: string;
}

export interface AddHomelabCameraRequest {
  readonly name: string;
  readonly url: string;
  readonly protocol: HomelabCameraProtocol;
  readonly location?: string;
}

export interface ProbeHostRequest {
  readonly host: string;
  readonly ports: readonly number[];
  readonly timeoutMs: number;
}

export interface ConfigureSidecarRequest {
  readonly url: string | null;
}

export function parseAddHomelabDeviceRequest(
  raw: unknown,
): Result<AddHomelabDeviceRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para cadastro de dispositivo.'));
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 60) : '';
  const host = typeof obj.host === 'string' ? obj.host.trim() : '';
  if (!name) {
    return err(domainError('VALIDATION_ERROR', 'Informe o nome do dispositivo.'));
  }
  if (!host || !isPrivateOrLocalHost(host)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Host inválido: o HomeLab aceita apenas IPs privados da LAN (192.168.x.x, 10.x.x.x, 172.16-31.x.x, 100.64.x.x, 25.x.x.x), localhost ou .local.',
      ),
    );
  }

  const rawKind = typeof obj.kind === 'string' ? (obj.kind.trim().toLowerCase() as HomelabDeviceKind) : 'unknown';
  const kind: HomelabDeviceKind = VALID_KINDS.has(rawKind) ? rawKind : 'unknown';

  let port: number | undefined;
  if (obj.port !== undefined && obj.port !== '' && obj.port !== null) {
    const parsedPort = Number(obj.port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return err(domainError('VALIDATION_ERROR', 'Porta TCP inválida (use 1–65535).'));
    }
    port = parsedPort;
  }

  const mac =
    typeof obj.mac === 'string' && obj.mac.trim()
      ? obj.mac.trim().replace(/-/g, ':').toLowerCase().slice(0, 24)
      : undefined;
  const notes =
    typeof obj.notes === 'string' && obj.notes.trim()
      ? obj.notes.trim().slice(0, 140)
      : undefined;

  return ok({ name, host, kind, port, mac, notes });
}

export function parseAddHomelabCameraRequest(
  raw: unknown,
): Result<AddHomelabCameraRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para cadastro de câmera.'));
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 60) : '';
  const url = typeof obj.url === 'string' ? obj.url.trim() : '';

  if (!name) {
    return err(domainError('VALIDATION_ERROR', 'Informe o nome da câmera.'));
  }

  const detectedProtocol = detectCameraProtocol(url);
  if (!detectedProtocol) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'URL de câmera inválida. Use http://, https:// (MJPEG/Snapshot) ou rtsp://.',
      ),
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return err(domainError('VALIDATION_ERROR', 'URL de câmera malformada.'));
  }

  if (!isPrivateOrLocalHost(parsedUrl.hostname)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Por segurança, o HomeLab só conecta a câmeras IP na sua rede local/LAN ou localhost.',
      ),
    );
  }

  const requestedProto = typeof obj.protocol === 'string' ? obj.protocol.trim().toLowerCase() : '';
  const protocol: HomelabCameraProtocol =
    requestedProto === 'mjpeg' || requestedProto === 'snapshot-http' || requestedProto === 'rtsp'
      ? requestedProto
      : detectedProtocol;

  const location =
    typeof obj.location === 'string' && obj.location.trim()
      ? obj.location.trim().slice(0, 60)
      : undefined;

  return ok({ name, url, protocol, location });
}

export function parseProbeHostRequest(raw: unknown): Result<ProbeHostRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para probe de host.'));
  }
  const obj = raw as Record<string, unknown>;
  const host = typeof obj.host === 'string' ? obj.host.trim() : '';
  if (!host || !isPrivateOrLocalHost(host)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Probe restrito a hosts privados da rede local (RFC1918, loopback, Tailscale/Hamachi ou .local).',
      ),
    );
  }

  let ports: number[] = [...DEFAULT_HOMELAB_PROBE_PORTS];
  if (Array.isArray(obj.ports) && obj.ports.length > 0) {
    const valid = obj.ports
      .map((p) => Number(p))
      .filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535);
    if (valid.length === 0) {
      return err(domainError('VALIDATION_ERROR', 'Informe ao menos uma porta TCP válida (1–65535).'));
    }
    ports = Array.from(new Set(valid)).slice(0, 16);
  }

  const rawTimeout = typeof obj.timeoutMs === 'number' ? obj.timeoutMs : 500;
  const timeoutMs = Math.max(100, Math.min(3000, Math.floor(rawTimeout)));

  return ok({ host, ports, timeoutMs });
}

export function parseConfigureSidecarRequest(
  raw: unknown,
): Result<ConfigureSidecarRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para configurar sidecar.'));
  }
  const obj = raw as Record<string, unknown>;
  if (obj.url === null || obj.url === '' || obj.url === undefined) {
    return ok({ url: null });
  }
  if (typeof obj.url !== 'string') {
    return err(domainError('VALIDATION_ERROR', 'URL do sidecar deve ser texto ou null.'));
  }
  const trimmed = obj.url.trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return err(domainError('VALIDATION_ERROR', 'Sidecar deve usar protocolo http:// ou https://.'));
    }
    if (!isPrivateOrLocalHost(parsed.hostname)) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          'Por segurança, o sidecar Python deve rodar em localhost (127.0.0.1) ou na sua LAN privada.',
        ),
      );
    }
    return ok({ url: trimmed });
  } catch {
    return err(domainError('VALIDATION_ERROR', 'URL do sidecar malformada.'));
  }
}
