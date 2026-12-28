/**
 * REA Storage Provider: Local disk Save State store for WebAssembly Emulators (GBA / SNES / Arcade).
 *
 * Layout inside savesDir:
 *   <savesDir>/<safeGameKey>/slot-<N>.state
 *   <savesDir>/<safeGameKey>/slot-<N>.meta.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  EMULATOR_SYSTEM_CATALOG,
  sanitizeGameKey,
  type EmulatorSystemInfo,
  type SaveStateRecord,
  type SaveStateSummary,
} from '../../domain/emulator-types.js';
import type { SaveStateUploadRequest } from '../../contracts/emulator-contract.js';
import type { EmulatorSaveStatePort } from '../../ports/emulator-port.js';

export class LocalEmulatorSaveStateStore implements EmulatorSaveStatePort {
  readonly savesDir: string;

  constructor(savesDir: string) {
    this.savesDir = path.resolve(savesDir);
  }

  listSystems(): readonly EmulatorSystemInfo[] {
    return EMULATOR_SYSTEM_CATALOG;
  }

  private resolveSlotPaths(gameKey: string, slot: number): {
    safeKey: string;
    dirPath: string;
    statePath: string;
    metaPath: string;
  } {
    const safeKey = sanitizeGameKey(gameKey);
    const dirPath = path.resolve(this.savesDir, safeKey);
    if (!dirPath.startsWith(this.savesDir)) {
      throw new Error('Caminho de save state fora do diretorio autorizado.');
    }
    return {
      safeKey,
      dirPath,
      statePath: path.join(dirPath, `slot-${slot}.state`),
      metaPath: path.join(dirPath, `slot-${slot}.meta.json`),
    };
  }

  async saveState(req: SaveStateUploadRequest): Promise<Result<SaveStateSummary, DomainError>> {
    try {
      const paths = this.resolveSlotPaths(req.gameKey, req.slot);
      await fs.mkdir(paths.dirPath, { recursive: true });

      const sha256 = crypto.createHash('sha256').update(req.data).digest('hex');
      const summary: SaveStateSummary = {
        id: `${paths.safeKey}:slot-${req.slot}`,
        gameKey: paths.safeKey,
        system: req.system,
        gameTitle: req.gameTitle,
        slot: req.slot,
        sizeBytes: req.data.length,
        sha256,
        updatedAt: new Date().toISOString(),
      };

      await fs.writeFile(paths.statePath, req.data);
      await fs.writeFile(paths.metaPath, JSON.stringify(summary, null, 2), 'utf8');
      return ok(summary);
    } catch (error) {
      return err(
        domainError(
          'FILE_IO_ERROR',
          `Falha ao gravar Save State: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  }

  async loadSaveState(
    gameKey: string,
    slot: number,
  ): Promise<Result<SaveStateRecord, DomainError>> {
    try {
      const paths = this.resolveSlotPaths(gameKey, slot);
      const [metaRaw, data] = await Promise.all([
        fs.readFile(paths.metaPath, 'utf8'),
        fs.readFile(paths.statePath),
      ]);
      const summary = JSON.parse(metaRaw) as SaveStateSummary;
      const actualHash = crypto.createHash('sha256').update(data).digest('hex');
      if (summary.sha256 && actualHash !== summary.sha256) {
        return err(
          domainError('FILE_INTEGRITY_MISMATCH', 'Integridade do Save State comprometida (SHA-256).'),
        );
      }
      return ok({ summary, data });
    } catch {
      return err(domainError('FILE_IO_ERROR', `Save State nao encontrado para o slot ${slot}.`));
    }
  }

  async deleteSaveState(gameKey: string, slot: number): Promise<Result<boolean, DomainError>> {
    try {
      const paths = this.resolveSlotPaths(gameKey, slot);
      await fs.unlink(paths.statePath);
      await fs.unlink(paths.metaPath).catch(() => {});
      return ok(true);
    } catch {
      return err(domainError('FILE_IO_ERROR', `Save State nao encontrado para remover (slot ${slot}).`));
    }
  }

  async listSaveStates(gameKey?: string): Promise<readonly SaveStateSummary[]> {
    const results: SaveStateSummary[] = [];
    try {
      if (gameKey) {
        const safeKey = sanitizeGameKey(gameKey);
        const dir = path.resolve(this.savesDir, safeKey);
        if (!dir.startsWith(this.savesDir)) return [];
        await this.collectDirMeta(dir, results);
      } else {
        const entries = await fs.readdir(this.savesDir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            await this.collectDirMeta(path.join(this.savesDir, entry.name), results);
          }
        }
      }
    } catch {
      // savesDir not yet created
    }

    return results.sort((a, b) => {
      if (a.gameKey === b.gameKey) return a.slot - b.slot;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  private async collectDirMeta(dir: string, out: SaveStateSummary[]): Promise<void> {
    try {
      const files = await fs.readdir(dir);
      for (const file of files) {
        if (!file.endsWith('.meta.json')) continue;
        try {
          const raw = await fs.readFile(path.join(dir, file), 'utf8');
          const parsed = JSON.parse(raw) as SaveStateSummary;
          if (parsed && typeof parsed.gameKey === 'string' && typeof parsed.slot === 'number') {
            out.push(parsed);
          }
        } catch {
          // Ignore corrupted metadata entry
        }
      }
    } catch {
      // Directory missing
    }
  }
}
