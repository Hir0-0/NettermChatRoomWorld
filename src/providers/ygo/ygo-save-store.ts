/**
 * Provider de Persistência do DUEL DECK // ROGUELITE (`data/ygo-saves/`).
 * Salva de forma atômica (write + rename) a run ativa, coleção desbloqueada,
 * estatísticas globais, histórico de vitórias/derrotas e snapshots por runId.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  YgoExtendedRunState,
  YgoSaveProfile,
  YgoSaveStorePort,
} from '../../ports/ygo-port.js';

export function createEmptyYgoProfile(): YgoSaveProfile {
  return {
    version: 1,
    activeRun: null,
    collectionCardIds: [],
    stats: {
      runsStarted: 0,
      runsWon: 0,
      duelsWon: 0,
      duelsLost: 0,
      boostersOpened: 0,
      totalDpEarned: 0,
    },
    history: [],
    updatedAt: new Date().toISOString(),
  };
}

export class LocalYgoSaveStore implements YgoSaveStorePort {
  private readonly savesDir: string;
  private readonly profilePath: string;
  private readonly runsDir: string;

  constructor(options?: { readonly savesDir?: string }) {
    this.savesDir = options?.savesDir ?? path.join(process.cwd(), 'data', 'ygo-saves');
    this.profilePath = path.join(this.savesDir, 'profile.json');
    this.runsDir = path.join(this.savesDir, 'runs');
  }

  public getSavesDir(): string {
    return this.savesDir;
  }

  public async loadProfile(): Promise<YgoSaveProfile> {
    try {
      const raw = await fs.readFile(this.profilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<YgoSaveProfile> | null;
      if (!parsed || typeof parsed !== 'object') {
        return createEmptyYgoProfile();
      }
      const fallback = createEmptyYgoProfile();
      return {
        version: 1,
        activeRun: parsed.activeRun ?? null,
        collectionCardIds: Array.isArray(parsed.collectionCardIds)
          ? parsed.collectionCardIds.filter((n): n is number => typeof n === 'number' && Number.isInteger(n))
          : [],
        stats: {
          runsStarted: typeof parsed.stats?.runsStarted === 'number' ? parsed.stats.runsStarted : fallback.stats.runsStarted,
          runsWon: typeof parsed.stats?.runsWon === 'number' ? parsed.stats.runsWon : fallback.stats.runsWon,
          duelsWon: typeof parsed.stats?.duelsWon === 'number' ? parsed.stats.duelsWon : fallback.stats.duelsWon,
          duelsLost: typeof parsed.stats?.duelsLost === 'number' ? parsed.stats.duelsLost : fallback.stats.duelsLost,
          boostersOpened:
            typeof parsed.stats?.boostersOpened === 'number'
              ? parsed.stats.boostersOpened
              : fallback.stats.boostersOpened,
          totalDpEarned:
            typeof parsed.stats?.totalDpEarned === 'number'
              ? parsed.stats.totalDpEarned
              : fallback.stats.totalDpEarned,
        },
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : fallback.updatedAt,
      };
    } catch {
      return createEmptyYgoProfile();
    }
  }

  public async saveProfile(profile: YgoSaveProfile): Promise<void> {
    await fs.mkdir(this.savesDir, { recursive: true });
    const payload: YgoSaveProfile = {
      ...profile,
      version: 1,
      updatedAt: new Date().toISOString(),
    };
    const tmpPath = `${this.profilePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    await fs.rename(tmpPath, this.profilePath);
  }

  public async saveRunSnapshot(run: YgoExtendedRunState): Promise<void> {
    await fs.mkdir(this.runsDir, { recursive: true });
    const safeId = run.runId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetPath = path.join(this.runsDir, `${safeId}.json`);
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(run, null, 2), 'utf8');
    await fs.rename(tmpPath, targetPath);
  }
}
