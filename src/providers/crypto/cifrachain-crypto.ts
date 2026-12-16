/**
 * CifraChain-aligned Hybrid Post-Quantum Cryptography Provider.
 *
 * Uses exclusively established, audited cryptographic libraries:
 * - @noble/post-quantum: NIST FIPS 203 ML-KEM-768 & NIST FIPS 204 ML-DSA-65
 * - Node.js native node:crypto (OpenSSL): ECDH P-256, HKDF-SHA256, AES-256-GCM, SHA-256
 *
 * Aligns wire envelope structure ("CCHY1") and HKDF domain separation with
 * https://github.com/Hir0-0/CifraChain-cryptFiles.
 */

import crypto from 'node:crypto';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  CIFRACHAIN_HYBRID_HKDF_INFO,
  CIFRACHAIN_HYBRID_MAGIC,
  CIFRACHAIN_SESSION_HKDF_INFO,
  PROTOCOL_VERSION,
  decodeAppPayload,
  type AppPayload,
  type EncryptedFrame,
  type HelloFrame,
  type KeyConfirmFrame,
  type KeyExchangeFrame,
} from '../../contracts/protocol.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type {
  CryptoSessionSnapshot,
  LocalIdentityKeys,
  PeerPublicBundle,
} from '../../domain/types.js';
import type {
  CryptoProviderPort,
  HandshakeInitiatorOutput,
  PeerSessionCipher,
} from '../../ports/index.js';

const MAGIC_HYB_BYTES = Buffer.from(CIFRACHAIN_HYBRID_MAGIC, 'ascii');
const GCM_IV_LEN = 12;
const GCM_TAG_LEN = 16;
const HKDF_SALT_LEN = 16;
const KEY_CONFIRM_PLAINTEXT = 'CCNET1-KEY-CONFIRM-OK';
const ALGORITHM_LABEL = 'CifraChain Hybrid (ECDH P-256 + ML-KEM-768 + ML-DSA-65 + AES-256-GCM)';

function toB64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function fromB64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function formatFingerprintHex(hex: string): string {
  const upper = hex.slice(0, 32).toUpperCase();
  const chunks: string[] = [];
  for (let i = 0; i < upper.length; i += 4) {
    chunks.push(upper.slice(i, i + 4));
  }
  return chunks.join('-');
}

function canonicalHelloPayload(frame: Omit<HelloFrame, 'signatureB64'>): Uint8Array {
  const canonical = JSON.stringify([
    'CCNET1-HELLO',
    frame.version,
    frame.role,
    frame.bundle.peerId,
    frame.bundle.nick,
    frame.bundle.sigPublicKeyB64,
    frame.bundle.kemPublicKeyB64,
    frame.bundle.ecdhPublicKeyB64,
    frame.bundle.fingerprint,
    frame.nonceB64,
  ]);
  return Buffer.from(canonical, 'utf8');
}

function canonicalKeyExchangeTranscript(
  initiatorHello: HelloFrame,
  responderHello: HelloFrame,
  kemCiphertextB64: string,
  saltB64: string,
): Buffer {
  const canonical = JSON.stringify([
    'CCNET1-KEX',
    initiatorHello.bundle.fingerprint,
    initiatorHello.nonceB64,
    initiatorHello.signatureB64,
    responderHello.bundle.fingerprint,
    responderHello.nonceB64,
    responderHello.signatureB64,
    kemCiphertextB64,
    saltB64,
  ]);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest();
}

function computeSafetyNumber(
  localFingerprint: string,
  remoteFingerprint: string,
  transcriptHash: Buffer,
): string {
  const sorted = [localFingerprint, remoteFingerprint].sort();
  const digest = crypto
    .createHash('sha256')
    .update('CCNET1-SAFETY-NUMBER')
    .update(sorted[0]!)
    .update(sorted[1]!)
    .update(transcriptHash)
    .digest('hex');
  return formatFingerprintHex(digest.slice(0, 24));
}

function deriveSessionKeys(
  ssEcdh: Uint8Array,
  ssKem: Uint8Array,
  salt: Uint8Array,
  transcriptHash: Buffer,
): {
  initiatorToResponderKey: Uint8Array;
  responderToInitiatorKey: Uint8Array;
  confirmKey: Uint8Array;
  sessionId: string;
} {
  const ikm = Buffer.concat([Buffer.from(ssEcdh), Buffer.from(ssKem)]);
  const hkdfSalt = Buffer.concat([Buffer.from(salt), transcriptHash]);
  const derived = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      ikm,
      hkdfSalt,
      Buffer.from(CIFRACHAIN_SESSION_HKDF_INFO, 'utf8'),
      96,
    ),
  );

  const initiatorToResponderKey = new Uint8Array(derived.subarray(0, 32));
  const responderToInitiatorKey = new Uint8Array(derived.subarray(32, 64));
  const confirmKey = new Uint8Array(derived.subarray(64, 96));

  const sessionId = crypto
    .createHash('sha256')
    .update(transcriptHash)
    .update(confirmKey)
    .digest('hex')
    .slice(0, 16);

  return {
    initiatorToResponderKey,
    responderToInitiatorKey,
    confirmKey,
    sessionId,
  };
}

class AesGcmPeerSession implements PeerSessionCipher {
  readonly sessionId: string;
  readonly remoteBundle: PeerPublicBundle;

  private txKey: Uint8Array;
  private rxKey: Uint8Array;
  private readonly confirmKey: Uint8Array;
  private readonly localFingerprint: string;
  private readonly safetyNumber: string;
  private readonly establishedAt: string;
  private verified = false;
  private txSeq = 0;
  private highestRxSeq = -1;

  constructor(params: {
    sessionId: string;
    remoteBundle: PeerPublicBundle;
    txKey: Uint8Array;
    rxKey: Uint8Array;
    confirmKey: Uint8Array;
    localFingerprint: string;
    safetyNumber: string;
  }) {
    this.sessionId = params.sessionId;
    this.remoteBundle = params.remoteBundle;
    this.txKey = params.txKey;
    this.rxKey = params.rxKey;
    this.confirmKey = params.confirmKey;
    this.localFingerprint = params.localFingerprint;
    this.safetyNumber = params.safetyNumber;
    this.establishedAt = new Date().toISOString();
  }

  getSnapshot(): CryptoSessionSnapshot {
    return {
      sessionId: this.sessionId,
      transportMode: 'cifrachain-e2ee',
      cipherSuite: 'cifrachain-hybrid-pqc-v1',
      algorithmLabel: ALGORITHM_LABEL,
      localFingerprint: this.localFingerprint,
      remoteFingerprint: this.remoteBundle.fingerprint,
      safetyNumber: this.safetyNumber,
      verified: this.verified,
      establishedAt: this.establishedAt,
      txSeq: this.txSeq,
      rxSeq: Math.max(0, this.highestRxSeq + 1),
      e2eeActive: true,
    };
  }

  markVerified(verified: boolean): void {
    this.verified = verified;
  }

  applyRekey(newTxKey: Uint8Array, newRxKey: Uint8Array): void {
    this.txKey = newTxKey;
    this.rxKey = newRxKey;
  }

  createKeyConfirm(): Result<KeyConfirmFrame, DomainError> {
    try {
      const iv = crypto.randomBytes(GCM_IV_LEN);
      const aad = Buffer.from(`CCNET1|v${PROTOCOL_VERSION}|${this.sessionId}|confirm`, 'utf8');
      const cipher = crypto.createCipheriv('aes-256-gcm', this.confirmKey, iv);
      cipher.setAAD(aad);
      const ct = Buffer.concat([
        cipher.update(KEY_CONFIRM_PLAINTEXT, 'utf8'),
        cipher.final(),
      ]);
      const tag = cipher.getAuthTag();
      return ok({
        type: 'key_confirm',
        version: PROTOCOL_VERSION,
        sessionId: this.sessionId,
        ivB64: iv.toString('base64'),
        ciphertextB64: ct.toString('base64'),
        tagB64: tag.toString('base64'),
      });
    } catch (cause) {
      return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Failed to generate key confirmation', cause));
    }
  }

  verifyKeyConfirm(frame: KeyConfirmFrame): Result<true, DomainError> {
    if (frame.sessionId !== this.sessionId) {
      return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Key confirmation session ID mismatch'));
    }
    try {
      const iv = Buffer.from(frame.ivB64, 'base64');
      const ct = Buffer.from(frame.ciphertextB64, 'base64');
      const tag = Buffer.from(frame.tagB64, 'base64');
      const aad = Buffer.from(`CCNET1|v${PROTOCOL_VERSION}|${this.sessionId}|confirm`, 'utf8');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.confirmKey, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);
      const plain = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      if (plain !== KEY_CONFIRM_PLAINTEXT) {
        return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Key confirmation payload invalid'));
      }
      return ok(true);
    } catch (cause) {
      return err(domainError('CRYPTO_HANDSHAKE_FAILED', 'Key confirmation GCM authentication failed', cause));
    }
  }

  encryptPayload(payload: AppPayload): Result<EncryptedFrame, DomainError> {
    try {
      const seq = this.txSeq;
      const iv = crypto.randomBytes(GCM_IV_LEN);
      const aad = Buffer.from(`CCNET1|v${PROTOCOL_VERSION}|${this.sessionId}|seq:${seq}`, 'utf8');
      const plainBytes = Buffer.from(JSON.stringify(payload), 'utf8');

      const cipher = crypto.createCipheriv('aes-256-gcm', this.txKey, iv);
      cipher.setAAD(aad);
      const ct = Buffer.concat([cipher.update(plainBytes), cipher.final()]);
      const tag = cipher.getAuthTag();

      this.txSeq += 1;

      return ok({
        type: 'enc',
        version: PROTOCOL_VERSION,
        sessionId: this.sessionId,
        seq,
        ivB64: iv.toString('base64'),
        ciphertextB64: ct.toString('base64'),
        tagB64: tag.toString('base64'),
      });
    } catch (cause) {
      return err(domainError('CRYPTO_DECRYPT_FAILED', 'Failed to encrypt session frame', cause));
    }
  }

  decryptFrame(frame: EncryptedFrame): Result<AppPayload, DomainError> {
    if (frame.sessionId !== this.sessionId) {
      return err(domainError('CRYPTO_DECRYPT_FAILED', 'Encrypted frame session ID mismatch'));
    }
    if (frame.seq <= this.highestRxSeq) {
      return err(
        domainError(
          'CRYPTO_REPLAY_DETECTED',
          `Replay detected: received seq=${frame.seq} <= last=${this.highestRxSeq}`,
        ),
      );
    }

    try {
      const iv = Buffer.from(frame.ivB64, 'base64');
      const ct = Buffer.from(frame.ciphertextB64, 'base64');
      const tag = Buffer.from(frame.tagB64, 'base64');
      if (iv.length !== GCM_IV_LEN || tag.length !== GCM_TAG_LEN) {
        return err(domainError('CRYPTO_DECRYPT_FAILED', 'Invalid AES-GCM IV or tag length'));
      }

      const aad = Buffer.from(
        `CCNET1|v${PROTOCOL_VERSION}|${this.sessionId}|seq:${frame.seq}`,
        'utf8',
      );
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.rxKey, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(tag);

      const plainJson = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      const decoded = decodeAppPayload(plainJson);
      if (!decoded.ok) return decoded;

      this.highestRxSeq = frame.seq;
      return decoded;
    } catch (cause) {
      return err(
        domainError(
          'CRYPTO_DECRYPT_FAILED',
          'AES-256-GCM decryption failed: tampered ciphertext or key mismatch',
          cause,
        ),
      );
    }
  }
}

export class CifraChainCryptoProvider implements CryptoProviderPort {
  generateIdentity(): LocalIdentityKeys {
    const sigPair = ml_dsa65.keygen(new Uint8Array(crypto.randomBytes(32)));
    const kemPair = ml_kem768.keygen();

    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const ecdhPublicKeyRaw = new Uint8Array(ecdh.getPublicKey());
    const ecdhPrivateKeyDer = new Uint8Array(ecdh.getPrivateKey());

    const fingerprint = this.computeFingerprint(
      sigPair.publicKey,
      kemPair.publicKey,
      ecdhPublicKeyRaw,
    );
    const peerId = crypto
      .createHash('sha256')
      .update(sigPair.publicKey)
      .digest('hex')
      .slice(0, 12);

    return {
      peerId,
      sigPublicKey: new Uint8Array(sigPair.publicKey),
      sigSecretKey: new Uint8Array(sigPair.secretKey),
      kemPublicKey: new Uint8Array(kemPair.publicKey),
      kemSecretKey: new Uint8Array(kemPair.secretKey),
      ecdhPublicKeyRaw,
      ecdhPrivateKeyDer,
      fingerprint,
      createdAt: new Date().toISOString(),
    };
  }

  computeFingerprint(
    sigPublicKey: Uint8Array,
    kemPublicKey: Uint8Array,
    ecdhPublicKeyRaw: Uint8Array,
  ): string {
    const digest = crypto
      .createHash('sha256')
      .update('CifraChain-Identity-v1')
      .update(sigPublicKey)
      .update(kemPublicKey)
      .update(ecdhPublicKeyRaw)
      .digest('hex');
    return formatFingerprintHex(digest);
  }

  toPublicBundle(keys: LocalIdentityKeys, nick: string): PeerPublicBundle {
    return {
      peerId: keys.peerId,
      nick,
      sigPublicKeyB64: toB64(keys.sigPublicKey),
      kemPublicKeyB64: toB64(keys.kemPublicKey),
      ecdhPublicKeyB64: toB64(keys.ecdhPublicKeyRaw),
      fingerprint: keys.fingerprint,
    };
  }

  createHelloFrame(
    keys: LocalIdentityKeys,
    nick: string,
    role: 'server' | 'client' | 'p2p',
  ): { readonly frame: HelloFrame; readonly nonce: Uint8Array } {
    const nonce = new Uint8Array(crypto.randomBytes(32));
    const bundle = this.toPublicBundle(keys, nick);
    const unsigned: Omit<HelloFrame, 'signatureB64'> = {
      type: 'hello',
      version: PROTOCOL_VERSION,
      role,
      bundle,
      nonceB64: toB64(nonce),
    };
    const msg = canonicalHelloPayload(unsigned);
    const signature = ml_dsa65.sign(keys.sigSecretKey, msg);
    return {
      frame: {
        ...unsigned,
        signatureB64: toB64(signature),
      },
      nonce,
    };
  }

  verifyHelloFrame(frame: HelloFrame): Result<true, DomainError> {
    try {
      const sigPub = fromB64(frame.bundle.sigPublicKeyB64);
      const kemPub = fromB64(frame.bundle.kemPublicKeyB64);
      const ecdhPub = fromB64(frame.bundle.ecdhPublicKeyB64);
      const signature = fromB64(frame.signatureB64);

      const expectedFingerprint = this.computeFingerprint(sigPub, kemPub, ecdhPub);
      if (expectedFingerprint !== frame.bundle.fingerprint) {
        return err(
          domainError(
            'CRYPTO_SIGNATURE_INVALID',
            'Peer fingerprint does not match advertised public keys',
          ),
        );
      }

      const { signatureB64: _sig, ...unsigned } = frame;
      const msg = canonicalHelloPayload(unsigned);
      const valid = ml_dsa65.verify(sigPub, msg, signature);
      if (!valid) {
        return err(
          domainError(
            'CRYPTO_SIGNATURE_INVALID',
            'ML-DSA-65 signature verification failed on HelloFrame',
          ),
        );
      }
      return ok(true);
    } catch (cause) {
      return err(
        domainError('CRYPTO_SIGNATURE_INVALID', 'Malformed cryptographic material in HelloFrame', cause),
      );
    }
  }

  initiateKeyExchange(
    localKeys: LocalIdentityKeys,
    localHello: HelloFrame,
    remoteHello: HelloFrame,
  ): Result<HandshakeInitiatorOutput, DomainError> {
    try {
      const remoteKemPub = fromB64(remoteHello.bundle.kemPublicKeyB64);
      const remoteEcdhPub = fromB64(remoteHello.bundle.ecdhPublicKeyB64);

      // 1. NIST FIPS 203 ML-KEM-768 encapsulation
      const { cipherText: ctKem, sharedSecret: ssKem } = ml_kem768.encapsulate(remoteKemPub);

      // 2. Classical ECDH P-256 shared secret
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.setPrivateKey(Buffer.from(localKeys.ecdhPrivateKeyDer));
      const ssEcdh = new Uint8Array(ecdh.computeSecret(Buffer.from(remoteEcdhPub)));

      // 3. Salt + canonical transcript signed with ML-DSA-65
      const salt = new Uint8Array(crypto.randomBytes(HKDF_SALT_LEN));
      const kemCiphertextB64 = toB64(ctKem);
      const saltB64 = toB64(salt);
      const transcriptHash = canonicalKeyExchangeTranscript(
        localHello,
        remoteHello,
        kemCiphertextB64,
        saltB64,
      );
      const signature = ml_dsa65.sign(localKeys.sigSecretKey, transcriptHash);

      const {
        initiatorToResponderKey,
        responderToInitiatorKey,
        confirmKey,
        sessionId,
      } = deriveSessionKeys(ssEcdh, ssKem, salt, transcriptHash);

      const safetyNumber = computeSafetyNumber(
        localKeys.fingerprint,
        remoteHello.bundle.fingerprint,
        transcriptHash,
      );

      const session = new AesGcmPeerSession({
        sessionId,
        remoteBundle: remoteHello.bundle,
        txKey: initiatorToResponderKey,
        rxKey: responderToInitiatorKey,
        confirmKey,
        localFingerprint: localKeys.fingerprint,
        safetyNumber,
      });

      const keyExchangeFrame: KeyExchangeFrame = {
        type: 'key_exchange',
        version: PROTOCOL_VERSION,
        kemCiphertextB64,
        saltB64,
        signatureB64: toB64(signature),
      };

      return ok({ keyExchangeFrame, session });
    } catch (cause) {
      return err(
        domainError('CRYPTO_HANDSHAKE_FAILED', 'Hybrid PQC key exchange initiation failed', cause),
      );
    }
  }

  completeKeyExchange(
    localKeys: LocalIdentityKeys,
    localHello: HelloFrame,
    remoteHello: HelloFrame,
    keyExchange: KeyExchangeFrame,
  ): Result<PeerSessionCipher, DomainError> {
    try {
      const remoteSigPub = fromB64(remoteHello.bundle.sigPublicKeyB64);
      const remoteEcdhPub = fromB64(remoteHello.bundle.ecdhPublicKeyB64);
      const ctKem = fromB64(keyExchange.kemCiphertextB64);
      const salt = fromB64(keyExchange.saltB64);
      const signature = fromB64(keyExchange.signatureB64);

      // 1. Verify initiator ML-DSA-65 signature over full handshake transcript
      const transcriptHash = canonicalKeyExchangeTranscript(
        remoteHello,
        localHello,
        keyExchange.kemCiphertextB64,
        keyExchange.saltB64,
      );
      const sigValid = ml_dsa65.verify(remoteSigPub, transcriptHash, signature);
      if (!sigValid) {
        return err(
          domainError(
            'CRYPTO_SIGNATURE_INVALID',
            'ML-DSA-65 signature verification failed on KeyExchangeFrame',
          ),
        );
      }

      // 2. Decapsulate ML-KEM-768 + compute ECDH P-256 shared secret
      const ssKem = ml_kem768.decapsulate(ctKem, localKeys.kemSecretKey);
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.setPrivateKey(Buffer.from(localKeys.ecdhPrivateKeyDer));
      const ssEcdh = new Uint8Array(ecdh.computeSecret(Buffer.from(remoteEcdhPub)));

      // 3. Derive matching directional AES-256-GCM keys (responder tx/rx reversed vs initiator)
      const {
        initiatorToResponderKey,
        responderToInitiatorKey,
        confirmKey,
        sessionId,
      } = deriveSessionKeys(ssEcdh, ssKem, salt, transcriptHash);

      const safetyNumber = computeSafetyNumber(
        localKeys.fingerprint,
        remoteHello.bundle.fingerprint,
        transcriptHash,
      );

      const session = new AesGcmPeerSession({
        sessionId,
        remoteBundle: remoteHello.bundle,
        txKey: responderToInitiatorKey,
        rxKey: initiatorToResponderKey,
        confirmKey,
        localFingerprint: localKeys.fingerprint,
        safetyNumber,
      });

      return ok(session);
    } catch (cause) {
      return err(
        domainError('CRYPTO_HANDSHAKE_FAILED', 'Hybrid PQC key exchange completion failed', cause),
      );
    }
  }

  /**
   * CifraChain CCHY1 envelope format (compatible with CifraChain-cryptFiles):
   * "CCHY1" (5B) || u32be(ctKem.len) || ctKem || u32be(ephPub.len) || ephPub || salt (16B) || iv (12B) || ciphertext || gcmTag (16B)
   */
  sealCifraChainEnvelope(
    plaintext: Uint8Array,
    recipientBundle: PeerPublicBundle,
    senderKeys: LocalIdentityKeys,
  ): Result<{ readonly envelopeB64: string; readonly signatureB64: string }, DomainError> {
    try {
      const recipientKemPub = fromB64(recipientBundle.kemPublicKeyB64);
      const recipientEcdhPub = fromB64(recipientBundle.ecdhPublicKeyB64);

      const { cipherText: ctKem, sharedSecret: ssKem } = ml_kem768.encapsulate(recipientKemPub);

      const eph = crypto.createECDH('prime256v1');
      eph.generateKeys();
      const ephPubRaw = eph.getPublicKey();
      const ssEcdh = eph.computeSecret(Buffer.from(recipientEcdhPub));

      const salt = crypto.randomBytes(HKDF_SALT_LEN);
      const iv = crypto.randomBytes(GCM_IV_LEN);
      const combinedIkm = Buffer.concat([ssEcdh, Buffer.from(ssKem)]);
      const aesKey = Buffer.from(
        crypto.hkdfSync(
          'sha256',
          combinedIkm,
          salt,
          Buffer.from(CIFRACHAIN_HYBRID_HKDF_INFO, 'utf8'),
          32,
        ),
      );

      const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
      const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const tag = cipher.getAuthTag();

      const ctKemLen = Buffer.alloc(4);
      ctKemLen.writeUInt32BE(ctKem.length, 0);
      const ephPubLen = Buffer.alloc(4);
      ephPubLen.writeUInt32BE(ephPubRaw.length, 0);

      const envelope = Buffer.concat([
        MAGIC_HYB_BYTES,
        ctKemLen,
        Buffer.from(ctKem),
        ephPubLen,
        ephPubRaw,
        salt,
        iv,
        ct,
        tag,
      ]);

      const signature = ml_dsa65.sign(senderKeys.sigSecretKey, envelope);
      return ok({
        envelopeB64: envelope.toString('base64'),
        signatureB64: toB64(signature),
      });
    } catch (cause) {
      return err(
        domainError('CRYPTO_DECRYPT_FAILED', 'Failed to seal CifraChain CCHY1 envelope', cause),
      );
    }
  }

  openCifraChainEnvelope(
    envelopeB64: string,
    signatureB64: string,
    senderBundle: PeerPublicBundle,
    recipientKeys: LocalIdentityKeys,
  ): Result<Uint8Array, DomainError> {
    try {
      const envelope = Buffer.from(envelopeB64, 'base64');
      const signature = fromB64(signatureB64);
      const senderSigPub = fromB64(senderBundle.sigPublicKeyB64);

      if (!ml_dsa65.verify(senderSigPub, envelope, signature)) {
        return err(
          domainError(
            'CRYPTO_SIGNATURE_INVALID',
            'ML-DSA-65 signature invalid on CifraChain CCHY1 envelope',
          ),
        );
      }

      if (envelope.length < 5 + 4 + 4 + HKDF_SALT_LEN + GCM_IV_LEN + GCM_TAG_LEN) {
        return err(domainError('CRYPTO_DECRYPT_FAILED', 'CCHY1 envelope truncated'));
      }
      if (!envelope.subarray(0, 5).equals(MAGIC_HYB_BYTES)) {
        return err(domainError('CRYPTO_DECRYPT_FAILED', 'Invalid CCHY1 envelope header magic'));
      }

      let pos = 5;
      const ctKemLen = envelope.readUInt32BE(pos);
      pos += 4;
      if (pos + ctKemLen + 4 > envelope.length) {
        return err(domainError('CRYPTO_DECRYPT_FAILED', 'CCHY1 envelope KEM length out of bounds'));
      }
      const ctKem = new Uint8Array(envelope.subarray(pos, pos + ctKemLen));
      pos += ctKemLen;

      const ephLen = envelope.readUInt32BE(pos);
      pos += 4;
      if (pos + ephLen + HKDF_SALT_LEN + GCM_IV_LEN + GCM_TAG_LEN > envelope.length) {
        return err(domainError('CRYPTO_DECRYPT_FAILED', 'CCHY1 envelope ECDH length out of bounds'));
      }
      const ephPubRaw = envelope.subarray(pos, pos + ephLen);
      pos += ephLen;

      const salt = envelope.subarray(pos, pos + HKDF_SALT_LEN);
      pos += HKDF_SALT_LEN;
      const iv = envelope.subarray(pos, pos + GCM_IV_LEN);
      pos += GCM_IV_LEN;

      const body = envelope.subarray(pos);
      const ciphertext = body.subarray(0, body.length - GCM_TAG_LEN);
      const tag = body.subarray(body.length - GCM_TAG_LEN);

      const ssKem = ml_kem768.decapsulate(ctKem, recipientKeys.kemSecretKey);
      const ecdh = crypto.createECDH('prime256v1');
      ecdh.setPrivateKey(Buffer.from(recipientKeys.ecdhPrivateKeyDer));
      const ssEcdh = ecdh.computeSecret(ephPubRaw);

      const combinedIkm = Buffer.concat([ssEcdh, Buffer.from(ssKem)]);
      const aesKey = Buffer.from(
        crypto.hkdfSync(
          'sha256',
          combinedIkm,
          salt,
          Buffer.from(CIFRACHAIN_HYBRID_HKDF_INFO, 'utf8'),
          32,
        ),
      );

      const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      return ok(new Uint8Array(plaintext));
    } catch (cause) {
      return err(
        domainError(
          'CRYPTO_DECRYPT_FAILED',
          'Failed to open CifraChain CCHY1 envelope (wrong key or tampered ciphertext)',
          cause,
        ),
      );
    }
  }

  sha256Hex(data: Uint8Array): string {
    return crypto.createHash('sha256').update(data).digest('hex');
  }
}
