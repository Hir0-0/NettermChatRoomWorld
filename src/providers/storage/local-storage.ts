/**
 * Local file storage, identity key persistence, and chat history provider.
 * Sanitizes all incoming filenames to prevent path traversal attacks.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { HistoryEntry, LocalIdentityKeys } from '../../domain/types.js';
import type { FileStorePort, HistoryStorePort } from '../../ports/index.js';

export function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '');
  return trimmed.length > 0 ? trimmed.slice(0, 128) : 'arquivo.bin';
}

export class LocalFileStore implements FileStorePort {
  readonly downloadsDir: string;

  constructor(downloadsDir: string) {
    this.downloadsDir = path.resolve(downloadsDir);
  }

  async readFile(
    filePath: string,
  ): Promise<Result<{ readonly fileName: string; readonly data: Buffer }, DomainError>> {
    try {
      const resolved = path.resolve(filePath);
      const stat = await fs.stat(resolved);
      if (!stat.isFile()) {
        return err(domainError('FILE_IO_ERROR', `"${filePath}" nao e um arquivo regular`));
      }
      const data = await fs.readFile(resolved);
      return ok({
        fileName: sanitizeFileName(path.basename(resolved)),
        data,
      });
    } catch (cause) {
      return err(
        domainError('FILE_IO_ERROR', `Erro ao ler arquivo "${filePath}"`, cause),
      );
    }
  }

  async saveFile(fileName: string, data: Buffer): Promise<Result<string, DomainError>> {
    try {
      await fs.mkdir(this.downloadsDir, { recursive: true });
      const safeName = sanitizeFileName(fileName);
      let targetPath = path.join(this.downloadsDir, safeName);

      // Avoid silently clobbering existing downloaded files
      try {
        await fs.access(targetPath);
        const ext = path.extname(safeName);
        const stem = ext ? safeName.slice(0, -ext.length) : safeName;
        const stamp = Date.now();
        targetPath = path.join(this.downloadsDir, `${stem}_${stamp}${ext}`);
      } catch {
        // File does not exist yet; use clean name
      }

      await fs.writeFile(targetPath, data);
      return ok(targetPath);
    } catch (cause) {
      return err(
        domainError('FILE_IO_ERROR', `Erro ao salvar arquivo "${fileName}"`, cause),
      );
    }
  }
}

export class JsonlHistoryStore implements HistoryStorePort {
  private readonly filePath: string;
  private readonly enabled: boolean;

  constructor(filePath: string, enabled = true) {
    this.filePath = path.resolve(filePath);
    this.enabled = enabled;
  }

  async append(entry: HistoryEntry): Promise<void> {
    if (!this.enabled) return;
    try {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      await fs.appendFile(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch {
      // History persistence is optional and must never crash live chat
    }
  }

  async readRecent(limit: number): Promise<readonly HistoryEntry[]> {
    if (!this.enabled) return [];
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const lines = raw.trim().split('\n').filter(Boolean);
      const slice = lines.slice(-Math.max(1, limit));
      const entries: HistoryEntry[] = [];
      for (const line of slice) {
        try {
          entries.push(JSON.parse(line) as HistoryEntry);
        } catch {
          // Skip corrupted lines gracefully
        }
      }
      return entries;
    } catch {
      return [];
    }
  }
}

interface SerializedIdentityFile {
  readonly version: 1;
  readonly algorithm: 'CifraChain-Hybrid-ECDH-P256-MLKEM768-MLDSA65';
  readonly peerId: string;
  readonly fingerprint: string;
  readonly createdAt: string;
  readonly sigPublicKeyB64: string;
  readonly sigSecretKeyB64: string;
  readonly kemPublicKeyB64: string;
  readonly kemSecretKeyB64: string;
  readonly ecdhPublicKeyB64: string;
  readonly ecdhPrivateKeyB64: string;
}

export async function saveIdentityKeys(
  filePath: string,
  keys: LocalIdentityKeys,
): Promise<Result<string, DomainError>> {
  try {
    const resolved = path.resolve(filePath);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const serialized: SerializedIdentityFile = {
      version: 1,
      algorithm: 'CifraChain-Hybrid-ECDH-P256-MLKEM768-MLDSA65',
      peerId: keys.peerId,
      fingerprint: keys.fingerprint,
      createdAt: keys.createdAt,
      sigPublicKeyB64: Buffer.from(keys.sigPublicKey).toString('base64'),
      sigSecretKeyB64: Buffer.from(keys.sigSecretKey).toString('base64'),
      kemPublicKeyB64: Buffer.from(keys.kemPublicKey).toString('base64'),
      kemSecretKeyB64: Buffer.from(keys.kemSecretKey).toString('base64'),
      ecdhPublicKeyB64: Buffer.from(keys.ecdhPublicKeyRaw).toString('base64'),
      ecdhPrivateKeyB64: Buffer.from(keys.ecdhPrivateKeyDer).toString('base64'),
    };
    await fs.writeFile(resolved, `${JSON.stringify(serialized, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    return ok(resolved);
  } catch (cause) {
    return err(domainError('CRYPTO_KEY_ERROR', `Falha ao salvar identidade em "${filePath}"`, cause));
  }
}

export async function loadIdentityKeys(
  filePath: string,
): Promise<Result<LocalIdentityKeys, DomainError>> {
  try {
    const resolved = path.resolve(filePath);
    const raw = await fs.readFile(resolved, 'utf8');
    const parsed = JSON.parse(raw) as SerializedIdentityFile;
    if (parsed.version !== 1 || !parsed.sigSecretKeyB64 || !parsed.kemSecretKeyB64) {
      return err(domainError('CRYPTO_KEY_ERROR', 'Arquivo de identidade invalido'));
    }
    return ok({
      peerId: parsed.peerId,
      fingerprint: parsed.fingerprint,
      createdAt: parsed.createdAt,
      sigPublicKey: new Uint8Array(Buffer.from(parsed.sigPublicKeyB64, 'base64')),
      sigSecretKey: new Uint8Array(Buffer.from(parsed.sigSecretKeyB64, 'base64')),
      kemPublicKey: new Uint8Array(Buffer.from(parsed.kemPublicKeyB64, 'base64')),
      kemSecretKey: new Uint8Array(Buffer.from(parsed.kemSecretKeyB64, 'base64')),
      ecdhPublicKeyRaw: new Uint8Array(Buffer.from(parsed.ecdhPublicKeyB64, 'base64')),
      ecdhPrivateKeyDer: new Uint8Array(Buffer.from(parsed.ecdhPrivateKeyB64, 'base64')),
    });
  } catch (cause) {
    return err(domainError('CRYPTO_KEY_ERROR', `Falha ao carregar identidade de "${filePath}"`, cause));
  }
}
