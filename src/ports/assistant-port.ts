/**
 * Portas REA do Assistente Pessoal "Adão" (inversão de dependência).
 */

import type {
  AssistantAddFactRequest,
  AssistantChatRequest,
  AssistantConfirmRequest,
  AssistantRunSkillRequest,
  AssistantUpdateConfigRequest,
  AssistantUpdatePersonaRequest,
} from '../contracts/assistant-contract.js';
import type {
  AssistantActionProposal,
  AssistantAllowedActionId,
  AssistantAuditEntry,
  AssistantConfig,
  AssistantFact,
  AssistantLlmHealth,
  AssistantMemoryMode,
  AssistantMessage,
  AssistantOsContextScope,
  AssistantOsStateSnapshot,
  AssistantPersona,
  AssistantPortableState,
  AssistantSkillManifest,
  AssistantWindowInfo,
} from '../domain/assistant-types.js';
import type { DomainError, Result } from '../domain/result.js';

export interface LlmChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export interface LlmInferencePort {
  checkHealth(config: AssistantConfig): Promise<AssistantLlmHealth>;
  chat(
    config: AssistantConfig,
    messages: readonly LlmChatMessage[],
  ): Promise<Result<{ content: string; model: string }, DomainError>>;
}

export interface AssistantMemoryPort {
  getSessionMessages(sessionId: string, mode: AssistantMemoryMode): Promise<readonly AssistantMessage[]>;
  appendMessage(sessionId: string, mode: AssistantMemoryMode, msg: AssistantMessage): Promise<void>;
  clearSession(sessionId: string, mode: AssistantMemoryMode): Promise<void>;
  listFacts(): Promise<readonly AssistantFact[]>;
  addFact(text: string, sourceSessionId: string, pinned?: boolean): Promise<AssistantFact>;
  removeFact(factId: string): Promise<boolean>;
  wipeAll(): Promise<{ wipedDiskFiles: number; clearedSessions: number; clearedFacts: number }>;
  setEncryptAtRest(enabled: boolean): void;
  exportFacts(): Promise<readonly AssistantFact[]>;
  importFacts(facts: readonly AssistantFact[]): Promise<number>;
}

export interface AssistantPersonaPort {
  getPersona(): Promise<AssistantPersona>;
  updateStyle(patch: AssistantUpdatePersonaRequest): Promise<AssistantPersona>;
  addLearnedTrait(statement: string, confidence?: 'approved' | 'suggested'): Promise<AssistantPersona>;
  removeLearnedTrait(traitId: string): Promise<AssistantPersona>;
  listHistoryVersions(): Promise<readonly { version: number; updatedAt: string }[]>;
  rollback(version: number): Promise<Result<AssistantPersona, DomainError>>;
  resetDefault(): Promise<AssistantPersona>;
}

export interface OsStateReaderPort {
  updateClientWindows(windows: readonly AssistantWindowInfo[]): void;
  readSnapshot(scope: AssistantOsContextScope): Promise<AssistantOsStateSnapshot>;
}

export interface OsActionExecutionOutput {
  readonly summary: string;
  readonly data?: unknown;
  readonly uiCommand?: {
    readonly type: 'open_app' | 'comms_draft';
    readonly payload: Record<string, unknown>;
  };
}

export interface OsActionExecutorPort {
  execute(
    actionId: AssistantAllowedActionId,
    args: Readonly<Record<string, unknown>>,
  ): Promise<Result<OsActionExecutionOutput, DomainError>>;
}

export interface SkillRegistryPort {
  listSkills(): readonly AssistantSkillManifest[];
  getSkill(skillId: string): AssistantSkillManifest | null;
  setEnabled(skillId: string, enabled: boolean): Result<AssistantSkillManifest, DomainError>;
}

export interface AssistantAuditPort {
  append(entry: AssistantAuditEntry): Promise<void>;
  listRecent(limit?: number): Promise<readonly AssistantAuditEntry[]>;
}

export interface AssistantStatusOverview {
  readonly config: AssistantConfig;
  readonly llmHealth: AssistantLlmHealth;
  readonly persona: AssistantPersona;
  readonly personaVersions: readonly { version: number; updatedAt: string }[];
  readonly skills: readonly AssistantSkillManifest[];
  readonly facts: readonly AssistantFact[];
  readonly pendingProposals: readonly AssistantActionProposal[];
}

export interface AssistantChatOutput {
  readonly sessionId: string;
  readonly memoryMode: AssistantMemoryMode;
  readonly reply: AssistantMessage;
  readonly proposals: readonly AssistantActionProposal[];
  readonly llmOnline: boolean;
}

export interface AssistantServicePort {
  getStatus(): Promise<AssistantStatusOverview>;
  getMessages(sessionId: string, mode?: AssistantMemoryMode): Promise<readonly AssistantMessage[]>;
  chat(req: AssistantChatRequest): Promise<Result<AssistantChatOutput, DomainError>>;
  runSkill(req: AssistantRunSkillRequest): Promise<Result<AssistantChatOutput, DomainError>>;
  confirmProposal(
    proposalId: string,
    req: AssistantConfirmRequest,
  ): Promise<Result<{ proposal: AssistantActionProposal; execution?: OsActionExecutionOutput }, DomainError>>;
  updateConfig(req: AssistantUpdateConfigRequest): Promise<Result<AssistantConfig, DomainError>>;
  updateClientWindows(windows: readonly AssistantWindowInfo[]): void;
  getPersona(): Promise<{
    persona: AssistantPersona;
    versions: readonly { version: number; updatedAt: string }[];
  }>;
  updatePersona(req: AssistantUpdatePersonaRequest): Promise<AssistantPersona>;
  addLearnedTrait(statement: string): Promise<AssistantPersona>;
  removeLearnedTrait(traitId: string): Promise<AssistantPersona>;
  rollbackPersona(version: number): Promise<Result<AssistantPersona, DomainError>>;
  resetPersona(): Promise<AssistantPersona>;
  toggleSkill(skillId: string, enabled: boolean): Result<AssistantSkillManifest, DomainError>;
  listFacts(): Promise<readonly AssistantFact[]>;
  addFact(req: AssistantAddFactRequest): Promise<AssistantFact>;
  removeFact(factId: string): Promise<boolean>;
  clearSession(sessionId: string, mode?: AssistantMemoryMode): Promise<void>;
  wipeAllMemory(): Promise<{ wipedDiskFiles: number; clearedSessions: number; clearedFacts: number }>;
  listAudit(limit?: number): Promise<readonly AssistantAuditEntry[]>;
  exportPortableState(): Promise<AssistantPortableState>;
  importPortableState(state: Record<string, unknown>): Promise<void>;
}
