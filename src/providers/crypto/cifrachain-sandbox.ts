/**
 * REA Provider: Isolated CifraChain Educational Sandbox.
 * Generates completely separate ephemeral PQC keypairs (ML-KEM-768 + ML-DSA-65 + ECDH P-256)
 * so users can test CCHY1 encryption, decryption, tamper rejection, and fingerprint inspection
 * without ever touching the active Comms session identity or keys.
 */

import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { LocalIdentityKeys } from '../../domain/types.js';
import type { CryptoProviderPort } from '../../ports/index.js';

export interface SandboxKeyInfo {
  readonly sandboxId: string;
  readonly peerId: string;
  readonly fingerprint: string;
  readonly algorithm: string;
  readonly kemPublicKeyBytes: number;
  readonly sigPublicKeyBytes: number;
  readonly ecdhPublicKeyBytes: number;
  readonly createdAt: string;
}

export interface SandboxSealResult {
  readonly sandboxId: string;
  readonly headerMagic: string;
  readonly algorithm: string;
  readonly envelopeB64: string;
  readonly signatureB64: string;
  readonly envelopeBytes: number;
  readonly signatureBytes: number;
  readonly plaintextSha256: string;
}

export interface SandboxOpenResult {
  readonly verified: boolean;
  readonly plaintext: string;
  readonly plaintextSha256: string;
  readonly senderFingerprint: string;
}

export class CifraChainSandboxProvider {
  private readonly crypto: CryptoProviderPort;
  private readonly keypairs = new Map<string, LocalIdentityKeys>();

  constructor(crypto: CryptoProviderPort) {
    this.crypto = crypto;
  }

  createSandboxKeypair(): SandboxKeyInfo {
    // Keep at most 12 ephemeral sandbox keypairs in memory
    if (this.keypairs.size >= 12) {
      const oldest = this.keypairs.keys().next().value;
      if (oldest) this.keypairs.delete(oldest);
    }

    const keys = this.crypto.generateIdentity();
    const sandboxId = `sbx-${keys.peerId}`;
    this.keypairs.set(sandboxId, keys);

    return {
      sandboxId,
      peerId: keys.peerId,
      fingerprint: keys.fingerprint,
      algorithm: 'CifraChain CCHY1 (ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM)',
      kemPublicKeyBytes: keys.kemPublicKey.length,
      sigPublicKeyBytes: keys.sigPublicKey.length,
      ecdhPublicKeyBytes: keys.ecdhPublicKeyRaw.length,
      createdAt: keys.createdAt,
    };
  }

  sealText(params: {
    sandboxId: string;
    plaintext: string;
  }): Result<SandboxSealResult, DomainError> {
    const keys = this.keypairs.get(params.sandboxId);
    if (!keys) {
      return err(
        domainError(
          'CRYPTO_KEY_ERROR',
          'Sessao sandbox nao encontrada. Clique em "Gerar Novo Par PQC" primeiro.',
        ),
      );
    }
    const bytes = Buffer.from(params.plaintext, 'utf8');
    const bundle = this.crypto.toPublicBundle(keys, 'sandbox');
    const sealed = this.crypto.sealCifraChainEnvelope(bytes, bundle, keys);
    if (!sealed.ok) return sealed;

    const envBuf = Buffer.from(sealed.value.envelopeB64, 'base64');
    const sigBuf = Buffer.from(sealed.value.signatureB64, 'base64');

    return ok({
      sandboxId: params.sandboxId,
      headerMagic: envBuf.subarray(0, 5).toString('ascii'),
      algorithm: 'CCHY1 · ECDH P-256 + ML-KEM-768 + HKDF-SHA256 + AES-256-GCM + ML-DSA-65',
      envelopeB64: sealed.value.envelopeB64,
      signatureB64: sealed.value.signatureB64,
      envelopeBytes: envBuf.length,
      signatureBytes: sigBuf.length,
      plaintextSha256: this.crypto.sha256Hex(bytes),
    });
  }

  openText(params: {
    sandboxId: string;
    envelopeB64: string;
    signatureB64: string;
  }): Result<SandboxOpenResult, DomainError> {
    const keys = this.keypairs.get(params.sandboxId);
    if (!keys) {
      return err(
        domainError(
          'CRYPTO_KEY_ERROR',
          'Sessao sandbox nao encontrada. Gere um par de chaves PQC primeiro.',
        ),
      );
    }
    const bundle = this.crypto.toPublicBundle(keys, 'sandbox');
    const opened = this.crypto.openCifraChainEnvelope(
      params.envelopeB64.trim(),
      params.signatureB64.trim(),
      bundle,
      keys,
    );
    if (!opened.ok) return opened;

    const plaintext = Buffer.from(opened.value).toString('utf8');
    return ok({
      verified: true,
      plaintext,
      plaintextSha256: this.crypto.sha256Hex(opened.value),
      senderFingerprint: keys.fingerprint,
    });
  }
}
