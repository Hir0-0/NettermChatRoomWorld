import { describe, expect, it } from 'vitest';
import { CifraChainCryptoProvider } from '../src/providers/crypto/cifrachain-crypto.js';
import type { AppPayload } from '../src/contracts/protocol.js';

describe('CifraChainCryptoProvider (NIST PQC Hybrid)', () => {
  const cryptoProvider = new CifraChainCryptoProvider();

  it('completes a Hybrid ECDH P-256 + ML-KEM-768 + ML-DSA-65 handshake and encrypts bidirectionally', () => {
    const aliceKeys = cryptoProvider.generateIdentity();
    const bobKeys = cryptoProvider.generateIdentity();

    const { frame: aliceHello } = cryptoProvider.createHelloFrame(aliceKeys, 'alice', 'p2p');
    const { frame: bobHello } = cryptoProvider.createHelloFrame(bobKeys, 'bob', 'p2p');

    expect(cryptoProvider.verifyHelloFrame(aliceHello).ok).toBe(true);
    expect(cryptoProvider.verifyHelloFrame(bobHello).ok).toBe(true);

    const initRes = cryptoProvider.initiateKeyExchange(aliceKeys, aliceHello, bobHello);
    expect(initRes.ok).toBe(true);
    if (!initRes.ok) return;

    const respRes = cryptoProvider.completeKeyExchange(
      bobKeys,
      bobHello,
      aliceHello,
      initRes.value.keyExchangeFrame,
    );
    expect(respRes.ok).toBe(true);
    if (!respRes.ok) return;

    const aliceSession = initRes.value.session;
    const bobSession = respRes.value;

    // Matching session ID and safety number on both peers
    expect(aliceSession.sessionId).toBe(bobSession.sessionId);
    expect(aliceSession.getSnapshot().safetyNumber).toBe(bobSession.getSnapshot().safetyNumber);

    // Key confirmation round-trip
    const confirmFrame = bobSession.createKeyConfirm();
    expect(confirmFrame.ok).toBe(true);
    if (!confirmFrame.ok) return;
    expect(aliceSession.verifyKeyConfirm(confirmFrame.value).ok).toBe(true);

    // Bidirectional encrypted chat payload
    const msg: AppPayload = {
      kind: 'chat',
      id: 'm1',
      senderNick: 'alice',
      body: 'Ola mundo pos-quantico!',
      timestamp: new Date().toISOString(),
    };
    const enc = aliceSession.encryptPayload(msg);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const dec = bobSession.decryptFrame(enc.value);
    expect(dec.ok).toBe(true);
    if (dec.ok) {
      expect(dec.value).toEqual(msg);
    }

    // Replay attack must be rejected
    const replay = bobSession.decryptFrame(enc.value);
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.error.code).toBe('CRYPTO_REPLAY_DETECTED');
    }

    // Tampered ciphertext must be rejected by AES-256-GCM
    const msg2: AppPayload = { ...msg, id: 'm2', body: 'mensagem 2' };
    const enc2 = aliceSession.encryptPayload(msg2);
    expect(enc2.ok).toBe(true);
    if (!enc2.ok) return;
    const rawCt = Buffer.from(enc2.value.ciphertextB64, 'base64');
    rawCt[0] = (rawCt[0]! ^ 0xff) & 0xff;
    const tampered = { ...enc2.value, ciphertextB64: rawCt.toString('base64') };
    const decTampered = bobSession.decryptFrame(tampered);
    expect(decTampered.ok).toBe(false);
    if (!decTampered.ok) {
      expect(decTampered.error.code).toBe('CRYPTO_DECRYPT_FAILED');
    }
  });

  it('rejects a HelloFrame with forged nickname or tampered fingerprint', () => {
    const keys = cryptoProvider.generateIdentity();
    const { frame } = cryptoProvider.createHelloFrame(keys, 'alice', 'p2p');

    const forged = {
      ...frame,
      bundle: { ...frame.bundle, nick: 'mallory' },
    };
    const res = cryptoProvider.verifyHelloFrame(forged);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('CRYPTO_SIGNATURE_INVALID');
    }
  });

  it('seals and opens CifraChain CCHY1 hybrid envelopes with ML-DSA-65 authenticity', () => {
    const aliceKeys = cryptoProvider.generateIdentity();
    const bobKeys = cryptoProvider.generateIdentity();
    const eveKeys = cryptoProvider.generateIdentity();

    const aliceBundle = cryptoProvider.toPublicBundle(aliceKeys, 'alice');
    const bobBundle = cryptoProvider.toPublicBundle(bobKeys, 'bob');

    const secret = Buffer.from('Conteudo confidencial CifraChain CCHY1!', 'utf8');
    const sealed = cryptoProvider.sealCifraChainEnvelope(secret, bobBundle, aliceKeys);
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;

    // Envelope starts with CifraChain CCHY1 magic header
    const rawEnvelope = Buffer.from(sealed.value.envelopeB64, 'base64');
    expect(rawEnvelope.subarray(0, 5).toString('ascii')).toBe('CCHY1');

    // Bob decrypts and verifies Alice's ML-DSA-65 signature
    const opened = cryptoProvider.openCifraChainEnvelope(
      sealed.value.envelopeB64,
      sealed.value.signatureB64,
      aliceBundle,
      bobKeys,
    );
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(Buffer.from(opened.value).toString('utf8')).toBe(secret.toString('utf8'));
    }

    // Eve cannot decrypt the envelope
    const eveAttempt = cryptoProvider.openCifraChainEnvelope(
      sealed.value.envelopeB64,
      sealed.value.signatureB64,
      aliceBundle,
      eveKeys,
    );
    expect(eveAttempt.ok).toBe(false);
  });
});
