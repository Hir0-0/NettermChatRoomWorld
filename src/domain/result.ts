/**
 * REA-aligned Result algebra and tagged domain error hierarchy.
 * Boundary failures are modeled explicitly as data rather than unstructured throws.
 */

export type ErrorCode =
  | 'CRYPTO_HANDSHAKE_FAILED'
  | 'CRYPTO_DECRYPT_FAILED'
  | 'CRYPTO_SIGNATURE_INVALID'
  | 'CRYPTO_REPLAY_DETECTED'
  | 'CRYPTO_KEY_ERROR'
  | 'PROTOCOL_INVALID_FRAME'
  | 'PROTOCOL_UNSUPPORTED_VERSION'
  | 'TRANSPORT_CONNECT_FAILED'
  | 'TRANSPORT_CLOSED'
  | 'FILE_TRANSFER_INVALID'
  | 'FILE_INTEGRITY_MISMATCH'
  | 'FILE_IO_ERROR'
  | 'ASCII_DECODE_FAILED'
  | 'VALIDATION_ERROR';

export interface DomainError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}

export type Result<T, E extends DomainError = DomainError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E extends DomainError>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function domainError(
  code: ErrorCode,
  message: string,
  cause?: unknown,
): DomainError {
  return { code, message, cause };
}
