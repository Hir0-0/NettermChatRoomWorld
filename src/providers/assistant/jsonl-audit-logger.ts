/**
 * REA Provider: Log de Auditoria Local Append-Only do Assistente Adão (`audit.jsonl`).
 * Registra metadados de prompts, propostas, aprovações, recusas, execuções e expurgos sem gravar segredos.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import type { AssistantAuditEntry } from '../../domain/assistant-types.js';
import type { AssistantAuditPort } from '../../ports/assistant-port.js';

export class JsonlAssistantAuditLogger implements AssistantAuditPort {
  private readonly filePath: string;

  constructor(assistantDir: string) {
    this.filePath = path.join(path.resolve(assistantDir), 'audit.jsonl');
  }

  async append(entry: AssistantAuditEntry): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  async listRecent(limit = 50): Promise<readonly AssistantAuditEntry[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const out: AssistantAuditEntry[] = [];
      for (const line of lines.slice(-safeLimit)) {
        try {
          out.push(JSON.parse(line) as AssistantAuditEntry);
        } catch {
          // Ignora linha malformada
        }
      }
      return out.reverse();
    } catch {
      return [];
    }
  }
}
