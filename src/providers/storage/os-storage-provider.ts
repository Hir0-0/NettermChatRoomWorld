/**
 * REA Storage Provider: Unified Cyberdeck OS Server File System (.netterm-chat/os-storage).
 *
 * Powers Windows-style Explorer, CyberOffice documents, CyberBrowser internal downloads,
 * and Image/Sprite Viewer — strictly jailed inside rootDir (zero path traversal).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';

export const MAX_OS_STORAGE_FILE_BYTES = 64 * 1024 * 1024; // 64 MiB (supports raw binary ROMs, ZIPs & downloads)

export interface OsStorageEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly kind: 'dir' | 'file';
  readonly sizeBytes: number;
  readonly ext: string;
  readonly mimeType: string;
  readonly updatedAt: string;
}

const DEFAULT_FOLDERS = ['Documentos', 'Planilhas', 'Apresentacoes', 'Downloads', 'Imagens'];

const EXT_MIME: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.cdoc': 'application/json; charset=utf-8',
  '.csheet': 'application/json; charset=utf-8',
  '.cslide': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.zip': 'application/octet-stream',
  '.7z': 'application/octet-stream',
  '.gba': 'application/octet-stream',
  '.gb': 'application/octet-stream',
  '.gbc': 'application/octet-stream',
  '.smc': 'application/octet-stream',
  '.sfc': 'application/octet-stream',
  '.fig': 'application/octet-stream',
  '.chd': 'application/octet-stream',
  '.pbp': 'application/octet-stream',
  '.iso': 'application/octet-stream',
  '.bin': 'application/octet-stream',
  '.img': 'application/octet-stream',
  '.cue': 'application/octet-stream',
};

export function inferStorageMime(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return EXT_MIME[ext] ?? 'application/octet-stream';
}

export function sanitizeSegmentName(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') return null;
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) return null;
  const cleaned = trimmed.replace(/[<>:"|?*\x00-\x1f]/g, '_').slice(0, 120);
  return cleaned || null;
}

export class OsStorageProvider {
  readonly rootDir: string;
  private initialized = false;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    await fs.mkdir(this.rootDir, { recursive: true });
    for (const folder of DEFAULT_FOLDERS) {
      await fs.mkdir(path.join(this.rootDir, folder), { recursive: true });
    }
    this.initialized = true;
  }

  resolveSafePath(relPath: string): Result<{ readonly absPath: string; readonly normRel: string }, DomainError> {
    const raw = String(relPath || '').replace(/\\/g, '/').trim();
    if (raw.includes('\0')) {
      return err(domainError('VALIDATION_ERROR', 'Caminho invalido (null byte).'));
    }
    const stripped = raw.replace(/^\/+/, '');
    const segments = stripped.split('/').filter(Boolean);
    for (const seg of segments) {
      if (seg === '..' || seg === '.') {
        return err(domainError('VALIDATION_ERROR', 'Caminho fora do diretorio autorizado do OS.'));
      }
    }
    const absPath = path.resolve(this.rootDir, ...segments);
    if (absPath !== this.rootDir && !absPath.startsWith(this.rootDir + path.sep)) {
      return err(domainError('VALIDATION_ERROR', 'Acesso negado fora do storage do OS.'));
    }
    return ok({ absPath, normRel: segments.join('/') });
  }

  async listDirectory(
    relPath = '',
  ): Promise<Result<{ readonly currentPath: string; readonly entries: readonly OsStorageEntry[] }, DomainError>> {
    await this.ensureInitialized();
    const resolved = this.resolveSafePath(relPath);
    if (!resolved.ok) return resolved;

    try {
      const dirents = await fs.readdir(resolved.value.absPath, { withFileTypes: true });
      const entries: OsStorageEntry[] = [];
      for (const d of dirents) {
        if (d.name.endsWith('.crdownload') || d.name.endsWith('.tmp')) continue;
        const full = path.join(resolved.value.absPath, d.name);
        try {
          const stat = await fs.stat(full);
          const itemRel = resolved.value.normRel
            ? `${resolved.value.normRel}/${d.name}`
            : d.name;
          const kind = d.isDirectory() ? 'dir' : 'file';
          entries.push({
            name: d.name,
            relativePath: itemRel,
            kind,
            sizeBytes: kind === 'file' ? stat.size : 0,
            ext: kind === 'file' ? path.extname(d.name).toLowerCase() : '',
            mimeType: kind === 'file' ? inferStorageMime(d.name) : 'inode/directory',
            updatedAt: stat.mtime.toISOString(),
          });
        } catch {
          // Ignore transient unreadable file
        }
      }

      entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
        return a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' });
      });

      return ok({ currentPath: resolved.value.normRel, entries });
    } catch {
      return err(domainError('FILE_IO_ERROR', `Pasta nao encontrada: ${resolved.value.normRel || '/'}`));
    }
  }

  async createFolder(parentPath: string, folderName: string): Promise<Result<OsStorageEntry, DomainError>> {
    await this.ensureInitialized();
    const safeName = sanitizeSegmentName(folderName);
    if (!safeName) {
      return err(domainError('VALIDATION_ERROR', 'Nome de pasta invalido.'));
    }
    const targetRel = parentPath ? `${parentPath.replace(/\/+$/, '')}/${safeName}` : safeName;
    const resolved = this.resolveSafePath(targetRel);
    if (!resolved.ok) return resolved;

    try {
      await fs.mkdir(resolved.value.absPath, { recursive: true });
      const stat = await fs.stat(resolved.value.absPath);
      return ok({
        name: safeName,
        relativePath: resolved.value.normRel,
        kind: 'dir',
        sizeBytes: 0,
        ext: '',
        mimeType: 'inode/directory',
        updatedAt: stat.mtime.toISOString(),
      });
    } catch (error) {
      return err(domainError('FILE_IO_ERROR', `Falha ao criar pasta: ${String(error)}`));
    }
  }

  async renameItem(relPath: string, newName: string): Promise<Result<OsStorageEntry, DomainError>> {
    await this.ensureInitialized();
    const safeNew = sanitizeSegmentName(newName);
    if (!safeNew) {
      return err(domainError('VALIDATION_ERROR', 'Novo nome invalido.'));
    }
    const src = this.resolveSafePath(relPath);
    if (!src.ok) return src;
    if (!src.value.normRel) {
      return err(domainError('VALIDATION_ERROR', 'Nao e possivel renomear a raiz do storage.'));
    }

    const parentRel = src.value.normRel.includes('/')
      ? src.value.normRel.slice(0, src.value.normRel.lastIndexOf('/'))
      : '';
    const dstRel = parentRel ? `${parentRel}/${safeNew}` : safeNew;
    const dst = this.resolveSafePath(dstRel);
    if (!dst.ok) return dst;

    try {
      await fs.rename(src.value.absPath, dst.value.absPath);
      const stat = await fs.stat(dst.value.absPath);
      const kind = stat.isDirectory() ? 'dir' : 'file';
      return ok({
        name: safeNew,
        relativePath: dst.value.normRel,
        kind,
        sizeBytes: kind === 'file' ? stat.size : 0,
        ext: kind === 'file' ? path.extname(safeNew).toLowerCase() : '',
        mimeType: kind === 'file' ? inferStorageMime(safeNew) : 'inode/directory',
        updatedAt: stat.mtime.toISOString(),
      });
    } catch {
      return err(domainError('FILE_IO_ERROR', 'Falha ao renomear item (verifique se existe).'));
    }
  }

  async deleteItem(relPath: string): Promise<Result<boolean, DomainError>> {
    await this.ensureInitialized();
    const resolved = this.resolveSafePath(relPath);
    if (!resolved.ok) return resolved;
    if (!resolved.value.normRel) {
      return err(domainError('VALIDATION_ERROR', 'Nao e possivel excluir a raiz do storage.'));
    }

    try {
      await fs.rm(resolved.value.absPath, { recursive: true, force: false });
      return ok(true);
    } catch {
      return err(domainError('FILE_IO_ERROR', 'Item nao encontrado para exclusao.'));
    }
  }

  async writeFile(relPath: string, data: Buffer): Promise<Result<OsStorageEntry, DomainError>> {
    await this.ensureInitialized();
    if (data.length > MAX_OS_STORAGE_FILE_BYTES) {
      return err(domainError('VALIDATION_ERROR', 'Arquivo excede o limite de 64 MB no storage do OS.'));
    }
    const resolved = this.resolveSafePath(relPath);
    if (!resolved.ok) return resolved;
    if (!resolved.value.normRel) {
      return err(domainError('VALIDATION_ERROR', 'Informe o nome do arquivo para gravar.'));
    }

    try {
      await fs.mkdir(path.dirname(resolved.value.absPath), { recursive: true });
      await fs.writeFile(resolved.value.absPath, data);
      const stat = await fs.stat(resolved.value.absPath);
      const name = path.basename(resolved.value.absPath);
      return ok({
        name,
        relativePath: resolved.value.normRel,
        kind: 'file',
        sizeBytes: stat.size,
        ext: path.extname(name).toLowerCase(),
        mimeType: inferStorageMime(name),
        updatedAt: stat.mtime.toISOString(),
      });
    } catch (error) {
      return err(domainError('FILE_IO_ERROR', `Falha ao salvar arquivo: ${String(error)}`));
    }
  }

  async readFile(
    relPath: string,
  ): Promise<Result<{ readonly entry: OsStorageEntry; readonly data: Buffer }, DomainError>> {
    await this.ensureInitialized();
    const resolved = this.resolveSafePath(relPath);
    if (!resolved.ok) return resolved;
    if (!resolved.value.normRel) {
      return err(domainError('VALIDATION_ERROR', 'Informe o caminho do arquivo.'));
    }

    try {
      const stat = await fs.stat(resolved.value.absPath);
      if (stat.isDirectory()) {
        return err(domainError('VALIDATION_ERROR', 'O caminho informado e uma pasta, nao um arquivo.'));
      }
      const data = await fs.readFile(resolved.value.absPath);
      const name = path.basename(resolved.value.absPath);
      return ok({
        entry: {
          name,
          relativePath: resolved.value.normRel,
          kind: 'file',
          sizeBytes: stat.size,
          ext: path.extname(name).toLowerCase(),
          mimeType: inferStorageMime(name),
          updatedAt: stat.mtime.toISOString(),
        },
        data,
      });
    } catch {
      return err(domainError('FILE_IO_ERROR', `Arquivo nao encontrado: ${resolved.value.normRel}`));
    }
  }
}
