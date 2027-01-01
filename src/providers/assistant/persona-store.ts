/**
 * REA Provider: Personalidade declarativa e versionada do Assistente "Adão".
 * Persiste `.netterm-chat/assistant/persona.json` e histórico em `persona-history/v<N>.json`
 * (últimas 20 versões) com Rollback em 1 clique e Restauração de Fábrica.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AssistantUpdatePersonaRequest } from '../../contracts/assistant-contract.js';
import {
  createDefaultPersona,
  type AssistantPersona,
} from '../../domain/assistant-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { AssistantPersonaPort } from '../../ports/assistant-port.js';

const MAX_HISTORY_VERSIONS = 20;

export class LocalPersonaStore implements AssistantPersonaPort {
  private readonly assistantDir: string;
  private readonly historyDir: string;
  private persona: AssistantPersona | null = null;

  constructor(assistantDir: string) {
    this.assistantDir = path.resolve(assistantDir);
    this.historyDir = path.join(this.assistantDir, 'persona-history');
  }

  private get personaFilePath(): string {
    return path.join(this.assistantDir, 'persona.json');
  }

  private async ensureLoaded(): Promise<AssistantPersona> {
    if (this.persona) return this.persona;
    try {
      const raw = await fs.readFile(this.personaFilePath, 'utf8');
      const parsed = JSON.parse(raw) as AssistantPersona;
      if (parsed && typeof parsed.version === 'number' && parsed.editableStyle && parsed.immutableCore) {
        this.persona = parsed;
        return parsed;
      }
    } catch {
      // Primeiro boot — inicializa persona padrão
    }
    const def = createDefaultPersona();
    this.persona = def;
    await this.saveWithSnapshot(def);
    return def;
  }

  private async saveWithSnapshot(next: AssistantPersona): Promise<void> {
    await fs.mkdir(this.historyDir, { recursive: true });
    const serialized = `${JSON.stringify(next, null, 2)}\n`;
    await fs.writeFile(this.personaFilePath, serialized, 'utf8');
    await fs.writeFile(path.join(this.historyDir, `v${next.version}.json`), serialized, 'utf8');
    await this.pruneHistory();
  }

  private async pruneHistory(): Promise<void> {
    try {
      const entries = await fs.readdir(this.historyDir);
      const versions = entries
        .map((name) => {
          const m = /^v(\d+)\.json$/.exec(name);
          return m?.[1] ? { name, ver: Number.parseInt(m[1], 10) } : null;
        })
        .filter((x): x is { name: string; ver: number } => x !== null)
        .sort((a, b) => b.ver - a.ver);

      for (const stale of versions.slice(MAX_HISTORY_VERSIONS)) {
        await fs.rm(path.join(this.historyDir, stale.name), { force: true });
      }
    } catch {
      // Best effort
    }
  }

  async getPersona(): Promise<AssistantPersona> {
    return this.ensureLoaded();
  }

  async updateStyle(patch: AssistantUpdatePersonaRequest): Promise<AssistantPersona> {
    const cur = await this.ensureLoaded();
    const next: AssistantPersona = {
      ...cur,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
      editableStyle: {
        language: patch.language ?? cur.editableStyle.language,
        verbosity: patch.verbosity ?? cur.editableStyle.verbosity,
        tone: patch.tone ?? cur.editableStyle.tone,
        customInstructions: patch.customInstructions ?? cur.editableStyle.customInstructions,
      },
    };
    this.persona = next;
    await this.saveWithSnapshot(next);
    return next;
  }

  async addLearnedTrait(
    statement: string,
    confidence: 'approved' | 'suggested' = 'approved',
  ): Promise<AssistantPersona> {
    const cur = await this.ensureLoaded();
    const clean = statement.trim().slice(0, 220);
    if (!clean) return cur;

    const next: AssistantPersona = {
      ...cur,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
      learnedTraits: [
        ...cur.learnedTraits.slice(-24),
        {
          id: `trait_${crypto.randomBytes(4).toString('hex')}`,
          statement: clean,
          confidence,
          createdAt: new Date().toISOString(),
        },
      ],
    };
    this.persona = next;
    await this.saveWithSnapshot(next);
    return next;
  }

  async removeLearnedTrait(traitId: string): Promise<AssistantPersona> {
    const cur = await this.ensureLoaded();
    const filtered = cur.learnedTraits.filter((t) => t.id !== traitId);
    if (filtered.length === cur.learnedTraits.length) return cur;

    const next: AssistantPersona = {
      ...cur,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
      learnedTraits: filtered,
    };
    this.persona = next;
    await this.saveWithSnapshot(next);
    return next;
  }

  async listHistoryVersions(): Promise<readonly { version: number; updatedAt: string }[]> {
    await this.ensureLoaded();
    try {
      const entries = await fs.readdir(this.historyDir);
      const out: Array<{ version: number; updatedAt: string }> = [];
      for (const name of entries) {
        if (!/^v\d+\.json$/.test(name)) continue;
        try {
          const raw = await fs.readFile(path.join(this.historyDir, name), 'utf8');
          const parsed = JSON.parse(raw) as AssistantPersona;
          if (typeof parsed.version === 'number') {
            out.push({ version: parsed.version, updatedAt: parsed.updatedAt });
          }
        } catch {
          // Ignora snapshot corrompido
        }
      }
      return out.sort((a, b) => b.version - a.version);
    } catch {
      return [];
    }
  }

  async rollback(version: number): Promise<Result<AssistantPersona, DomainError>> {
    const cur = await this.ensureLoaded();
    const targetPath = path.join(this.historyDir, `v${Math.floor(version)}.json`);
    try {
      const raw = await fs.readFile(targetPath, 'utf8');
      const snap = JSON.parse(raw) as AssistantPersona;
      const restored: AssistantPersona = {
        ...snap,
        immutableCore: cur.immutableCore,
        version: cur.version + 1,
        updatedAt: new Date().toISOString(),
      };
      this.persona = restored;
      await this.saveWithSnapshot(restored);
      return ok(restored);
    } catch {
      return err(domainError('FILE_IO_ERROR', `Versão de personalidade v${version} não encontrada.`));
    }
  }

  async resetDefault(): Promise<AssistantPersona> {
    const cur = await this.ensureLoaded();
    const base = createDefaultPersona();
    const reset: AssistantPersona = {
      ...base,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.persona = reset;
    await this.saveWithSnapshot(reset);
    return reset;
  }
}
