/**
 * REA Provider: Memória do Assistente Adão (Efêmera em RAM vs Persistente Cifrada com CifraChain CCHY1).
 *
 * - Modo `ephemeral`: vive exclusivamente em Map na RAM — ZERO escrita em disco.
 * - Modo `persistent`: grava localmente em `<assistantDir>/memory/` cifrado com `CCHY1`
 *   (ML-KEM-768 + ECDH P-256 + ML-DSA-65 + AES-256-GCM) usando a identidade local do OS.
 * - `wipeAll()`: limpa RAM e sobrescreve arquivos em disco com zeros antes do unlink.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AssistantFact,
  AssistantMemoryMode,
  AssistantMessage,
} from '../../domain/assistant-types.js';
import type { LocalIdentityKeys } from '../../domain/types.js';
import type { AssistantMemoryPort } from '../../ports/assistant-port.js';
import type { CryptoProviderPort } from '../../ports/index.js';

interface PersistedMemoryPayload {
  version: 1;
  updatedAt: string;
  facts: AssistantFact[];
  sessions: Record<string, AssistantMessage[]>;
}

interface StoredMemoryFile {
  encrypted: boolean;
  envelopeB64?: string;
  signatureB64?: string;
  payload?: PersistedMemoryPayload;
}

const MEMORY_FILENAME = 'memory.store.json';
const MAX_MESSAGES_PER_SESSION = 80;
const MAX_FACTS = 100;

export class LocalAssistantMemoryStore implements AssistantMemoryPort {
  private readonly memoryDir: string;
  private readonly crypto: CryptoProviderPort;
  private readonly localKeys: LocalIdentityKeys;
  private encryptAtRest: boolean;
  private loaded = false;

  // Sessões efêmeras: estritamente RAM, nunca gravadas em disco
  private readonly ephemeralSessions = new Map<string, AssistantMessage[]>();
  // Sessões persistentes + fatos
  private readonly persistentSessions = new Map<string, AssistantMessage[]>();
  private facts: AssistantFact[] = [];

  constructor(deps: {
    assistantDir: string;
    crypto: CryptoProviderPort;
    localKeys: LocalIdentityKeys;
    encryptAtRest?: boolean;
  }) {
    this.memoryDir = path.join(path.resolve(deps.assistantDir), 'memory');
    this.crypto = deps.crypto;
    this.localKeys = deps.localKeys;
    this.encryptAtRest = deps.encryptAtRest !== false;
  }

  setEncryptAtRest(enabled: boolean): void {
    this.encryptAtRest = enabled;
  }

  private get storeFilePath(): string {
    return path.join(this.memoryDir, MEMORY_FILENAME);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await fs.readFile(this.storeFilePath, 'utf8');
      const stored = JSON.parse(raw) as StoredMemoryFile;
      let payload: PersistedMemoryPayload | null = null;

      if (stored.encrypted && stored.envelopeB64 && stored.signatureB64) {
        const selfBundle = this.crypto.toPublicBundle(this.localKeys, 'adao-assistant');
        const opened = this.crypto.openCifraChainEnvelope(
          stored.envelopeB64,
          stored.signatureB64,
          selfBundle,
          this.localKeys,
        );
        if (opened.ok) {
          payload = JSON.parse(Buffer.from(opened.value).toString('utf8')) as PersistedMemoryPayload;
        }
      } else if (!stored.encrypted && stored.payload) {
        payload = stored.payload;
      }

      if (payload) {
        if (Array.isArray(payload.facts)) {
          this.facts = payload.facts.slice(0, MAX_FACTS);
        }
        if (payload.sessions && typeof payload.sessions === 'object') {
          for (const [sid, msgs] of Object.entries(payload.sessions)) {
            if (Array.isArray(msgs)) {
              this.persistentSessions.set(sid, msgs.slice(-MAX_MESSAGES_PER_SESSION));
            }
          }
        }
      }
    } catch {
      // Primeiro boot ou arquivo inexistente
    }
  }

  private async persistToDisk(): Promise<void> {
    const sessionsObj: Record<string, AssistantMessage[]> = {};
    for (const [sid, msgs] of this.persistentSessions.entries()) {
      sessionsObj[sid] = msgs.slice(-MAX_MESSAGES_PER_SESSION);
    }

    const payload: PersistedMemoryPayload = {
      version: 1,
      updatedAt: new Date().toISOString(),
      facts: this.facts.slice(0, MAX_FACTS),
      sessions: sessionsObj,
    };

    let stored: StoredMemoryFile;
    if (this.encryptAtRest) {
      const selfBundle = this.crypto.toPublicBundle(this.localKeys, 'adao-assistant');
      const sealed = this.crypto.sealCifraChainEnvelope(
        Buffer.from(JSON.stringify(payload), 'utf8'),
        selfBundle,
        this.localKeys,
      );
      if (!sealed.ok) {
        throw new Error(`Falha ao cifrar memória do Assistente: ${sealed.error.message}`);
      }
      stored = {
        encrypted: true,
        envelopeB64: sealed.value.envelopeB64,
        signatureB64: sealed.value.signatureB64,
      };
    } else {
      stored = {
        encrypted: false,
        payload,
      };
    }

    await fs.mkdir(this.memoryDir, { recursive: true });
    await fs.writeFile(this.storeFilePath, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
  }

  async getSessionMessages(
    sessionId: string,
    mode: AssistantMemoryMode,
  ): Promise<readonly AssistantMessage[]> {
    if (mode === 'ephemeral') {
      return [...(this.ephemeralSessions.get(sessionId) ?? [])];
    }
    await this.ensureLoaded();
    return [...(this.persistentSessions.get(sessionId) ?? [])];
  }

  async appendMessage(
    sessionId: string,
    mode: AssistantMemoryMode,
    msg: AssistantMessage,
  ): Promise<void> {
    if (mode === 'ephemeral') {
      const list = this.ephemeralSessions.get(sessionId) ?? [];
      list.push(msg);
      this.ephemeralSessions.set(sessionId, list.slice(-MAX_MESSAGES_PER_SESSION));
      return;
    }

    await this.ensureLoaded();
    const list = this.persistentSessions.get(sessionId) ?? [];
    list.push(msg);
    this.persistentSessions.set(sessionId, list.slice(-MAX_MESSAGES_PER_SESSION));
    await this.persistToDisk();
  }

  async clearSession(sessionId: string, mode: AssistantMemoryMode): Promise<void> {
    if (mode === 'ephemeral') {
      this.ephemeralSessions.delete(sessionId);
      return;
    }
    await this.ensureLoaded();
    this.persistentSessions.delete(sessionId);
    await this.persistToDisk();
  }

  async listFacts(): Promise<readonly AssistantFact[]> {
    await this.ensureLoaded();
    return [...this.facts];
  }

  async addFact(text: string, sourceSessionId: string, pinned = false): Promise<AssistantFact> {
    await this.ensureLoaded();
    const fact: AssistantFact = {
      id: `fact_${crypto.randomBytes(4).toString('hex')}`,
      text: text.trim().slice(0, 300),
      sourceSessionId,
      createdAt: new Date().toISOString(),
      pinned,
    };
    this.facts.unshift(fact);
    this.facts = this.facts.slice(0, MAX_FACTS);
    await this.persistToDisk();
    return fact;
  }

  async removeFact(factId: string): Promise<boolean> {
    await this.ensureLoaded();
    const before = this.facts.length;
    this.facts = this.facts.filter((f) => f.id !== factId);
    if (this.facts.length === before) return false;
    await this.persistToDisk();
    return true;
  }

  async wipeAll(): Promise<{ wipedDiskFiles: number; clearedSessions: number; clearedFacts: number }> {
    await this.ensureLoaded();
    const clearedSessions = this.ephemeralSessions.size + this.persistentSessions.size;
    const clearedFacts = this.facts.length;
    this.ephemeralSessions.clear();
    this.persistentSessions.clear();
    this.facts = [];

    let wipedDiskFiles = 0;
    try {
      const entries = await fs.readdir(this.memoryDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const full = path.join(this.memoryDir, entry.name);
        try {
          const st = await fs.stat(full);
          if (st.size > 0) {
            await fs.writeFile(full, Buffer.alloc(st.size, 0));
          }
          await fs.unlink(full);
          wipedDiskFiles += 1;
        } catch {
          // Ignora erro isolado
        }
      }
    } catch {
      // Diretório ainda não existe
    }

    return { wipedDiskFiles, clearedSessions, clearedFacts };
  }

  async exportFacts(): Promise<readonly AssistantFact[]> {
    return this.listFacts();
  }

  async importFacts(incoming: readonly AssistantFact[]): Promise<number> {
    await this.ensureLoaded();
    const existingTexts = new Set(this.facts.map((f) => f.text.toLowerCase()));
    let added = 0;
    for (const item of incoming) {
      if (!item?.text || existingTexts.has(item.text.toLowerCase())) continue;
      this.facts.push({
        id: item.id || `fact_${crypto.randomBytes(4).toString('hex')}`,
        text: item.text.slice(0, 300),
        sourceSessionId: item.sourceSessionId || 'imported',
        createdAt: item.createdAt || new Date().toISOString(),
        pinned: Boolean(item.pinned),
      });
      existingTexts.add(item.text.toLowerCase());
      added += 1;
    }
    if (added > 0) {
      this.facts = this.facts.slice(0, MAX_FACTS);
      await this.persistToDisk();
    }
    return added;
  }
}
