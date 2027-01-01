/**
 * Contratos e validação de borda HTTP para o Assistente Pessoal "Adão".
 */

import {
  ASSISTANT_ACTION_RISK,
  DEFAULT_ASSISTANT_SCOPE,
  type AssistantAllowedActionId,
  type AssistantEngineKind,
  type AssistantMemoryMode,
  type AssistantOsContextScope,
  type AssistantVerbosity,
  type AssistantWindowInfo,
} from '../domain/assistant-types.js';
import { isPrivateOrLocalHost } from '../domain/homelab-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';

export interface AssistantChatRequest {
  readonly sessionId: string;
  readonly message: string;
  readonly memoryMode?: AssistantMemoryMode;
  readonly scope: AssistantOsContextScope;
  readonly windows?: readonly AssistantWindowInfo[];
}

export interface AssistantUpdateConfigRequest {
  readonly engine?: AssistantEngineKind;
  readonly endpointUrl?: string;
  readonly model?: string;
  readonly memoryMode?: AssistantMemoryMode;
  readonly encryptMemoryAtRest?: boolean;
  readonly externalFallbackEnabled?: boolean;
  readonly keepAlive?: string;
}

export interface AssistantUpdatePersonaRequest {
  readonly language?: string;
  readonly verbosity?: AssistantVerbosity;
  readonly tone?: string;
  readonly customInstructions?: string;
}

export interface AssistantAddFactRequest {
  readonly text: string;
  readonly sessionId: string;
  readonly pinned?: boolean;
}

export interface AssistantConfirmRequest {
  readonly decision: 'approve' | 'reject';
}

export interface AssistantRunSkillRequest {
  readonly skillId: string;
  readonly sessionId: string;
  readonly input: Record<string, unknown>;
}

const VALID_ACTIONS = new Set<string>(Object.keys(ASSISTANT_ACTION_RISK));

export function isAllowedAssistantActionId(id: string): id is AssistantAllowedActionId {
  return VALID_ACTIONS.has(id);
}

function parseWindowsList(raw: unknown): AssistantWindowInfo[] {
  if (!Array.isArray(raw)) return [];
  const out: AssistantWindowInfo[] = [];
  for (const item of raw.slice(0, 32)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
    out.push({
      id: obj.id.trim().slice(0, 64),
      title: typeof obj.title === 'string' ? obj.title.trim().slice(0, 100) : obj.id.trim(),
      minimized: Boolean(obj.minimized),
      maximized: Boolean(obj.maximized),
      focused: Boolean(obj.focused),
    });
  }
  return out;
}

function parseScope(raw: unknown): AssistantOsContextScope {
  if (!raw || typeof raw !== 'object') return DEFAULT_ASSISTANT_SCOPE;
  const obj = raw as Record<string, unknown>;
  const limit =
    typeof obj.chatHistoryLimit === 'number'
      ? Math.max(0, Math.min(20, Math.floor(obj.chatHistoryLimit)))
      : 10;
  return {
    includeWindows: obj.includeWindows !== false,
    includeApps: obj.includeApps !== false,
    includeStorageTree: obj.includeStorageTree !== false,
    includeTelemetry: obj.includeTelemetry !== false,
    includeWeather: obj.includeWeather !== false,
    includeHomelab: obj.includeHomelab !== false,
    includeBrowserTabs: obj.includeBrowserTabs === true,
    includeChatHistory: obj.includeChatHistory === true,
    chatHistoryLimit: obj.includeChatHistory === true ? limit : 0,
  };
}

export function parseAssistantChatRequest(raw: unknown): Result<AssistantChatRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para chat do Assistente.'));
  }
  const obj = raw as Record<string, unknown>;
  const message = typeof obj.message === 'string' ? obj.message.trim() : '';
  if (!message) {
    return err(domainError('VALIDATION_ERROR', 'Digite uma mensagem para o Adão.'));
  }
  if (message.length > 8000) {
    return err(domainError('VALIDATION_ERROR', 'Mensagem excede o limite de 8.000 caracteres.'));
  }

  const sessionId =
    typeof obj.sessionId === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(obj.sessionId.trim())
      ? obj.sessionId.trim()
      : 'default';

  const memoryMode =
    obj.memoryMode === 'persistent' || obj.memoryMode === 'ephemeral'
      ? obj.memoryMode
      : undefined;

  return ok({
    sessionId,
    message,
    memoryMode,
    scope: parseScope(obj.scope),
    windows: Array.isArray(obj.windows) ? parseWindowsList(obj.windows) : undefined,
  });
}

export function parseAssistantConfigRequest(
  raw: unknown,
): Result<AssistantUpdateConfigRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Configuração inválida.'));
  }
  const obj = raw as Record<string, unknown>;
  let engine: AssistantEngineKind | undefined;
  if (obj.engine !== undefined) {
    if (obj.engine !== 'ollama' && obj.engine !== 'llamacpp' && obj.engine !== 'off') {
      return err(domainError('VALIDATION_ERROR', 'Engine deve ser ollama, llamacpp ou off.'));
    }
    engine = obj.engine;
  }

  let endpointUrl: string | undefined;
  if (typeof obj.endpointUrl === 'string' && obj.endpointUrl.trim()) {
    const clean = obj.endpointUrl.trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(clean);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return err(domainError('VALIDATION_ERROR', 'Endpoint do LLM local deve usar http:// ou https://.'));
      }
      if (!isPrivateOrLocalHost(parsed.hostname)) {
        return err(
          domainError(
            'VALIDATION_ERROR',
            'Por privacidade local-first, o endpoint LLM deve rodar em 127.0.0.1 / localhost ou na LAN privada.',
          ),
        );
      }
      endpointUrl = clean;
    } catch {
      return err(domainError('VALIDATION_ERROR', 'URL de endpoint LLM malformada.'));
    }
  }

  const model =
    typeof obj.model === 'string' && obj.model.trim()
      ? obj.model.trim().slice(0, 80)
      : undefined;

  const memoryMode =
    obj.memoryMode === 'persistent' || obj.memoryMode === 'ephemeral'
      ? obj.memoryMode
      : undefined;

  const encryptMemoryAtRest =
    typeof obj.encryptMemoryAtRest === 'boolean' ? obj.encryptMemoryAtRest : undefined;

  // Fallback externo permanece bloqueado por padrão nesta v1 local-first
  if (obj.externalFallbackEnabled === true) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        'Fallback para API externa está desligado por política de privacidade local-first nesta versão.',
      ),
    );
  }

  const keepAlive =
    typeof obj.keepAlive === 'string' && obj.keepAlive.trim()
      ? obj.keepAlive.trim().slice(0, 16)
      : undefined;

  return ok({
    engine,
    endpointUrl,
    model,
    memoryMode,
    encryptMemoryAtRest,
    externalFallbackEnabled: false,
    keepAlive,
  });
}

export function parseAssistantPersonaRequest(
  raw: unknown,
): Result<AssistantUpdatePersonaRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Dados de personalidade inválidos.'));
  }
  const obj = raw as Record<string, unknown>;
  let verbosity: AssistantVerbosity | undefined;
  if (obj.verbosity !== undefined) {
    if (obj.verbosity !== 'concise' && obj.verbosity !== 'technical' && obj.verbosity !== 'conversational') {
      return err(domainError('VALIDATION_ERROR', 'Verbosity deve ser concise, technical ou conversational.'));
    }
    verbosity = obj.verbosity;
  }

  return ok({
    language: typeof obj.language === 'string' && obj.language.trim() ? obj.language.trim().slice(0, 16) : undefined,
    verbosity,
    tone: typeof obj.tone === 'string' && obj.tone.trim() ? obj.tone.trim().slice(0, 48) : undefined,
    customInstructions:
      typeof obj.customInstructions === 'string' ? obj.customInstructions.trim().slice(0, 600) : undefined,
  });
}

export function parseAssistantAddFactRequest(
  raw: unknown,
): Result<AssistantAddFactRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Payload inválido para salvar fato.'));
  }
  const obj = raw as Record<string, unknown>;
  const text = typeof obj.text === 'string' ? obj.text.trim() : '';
  if (!text || text.length > 300) {
    return err(domainError('VALIDATION_ERROR', 'O fato deve ter entre 1 e 300 caracteres.'));
  }
  const sessionId = typeof obj.sessionId === 'string' && obj.sessionId.trim() ? obj.sessionId.trim() : 'default';
  return ok({ text, sessionId, pinned: Boolean(obj.pinned) });
}

export function parseAssistantConfirmRequest(
  raw: unknown,
): Result<AssistantConfirmRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Corpo JSON inválido para confirmação.'));
  }
  const obj = raw as Record<string, unknown>;
  if (obj.decision !== 'approve' && obj.decision !== 'reject') {
    return err(domainError('VALIDATION_ERROR', 'Decisão deve ser "approve" ou "reject".'));
  }
  return ok({ decision: obj.decision });
}

export function parseAssistantRunSkillRequest(
  raw: unknown,
): Result<AssistantRunSkillRequest, DomainError> {
  if (!raw || typeof raw !== 'object') {
    return err(domainError('VALIDATION_ERROR', 'Payload inválido para invocar skill.'));
  }
  const obj = raw as Record<string, unknown>;
  const skillId = typeof obj.skillId === 'string' ? obj.skillId.trim() : '';
  if (!skillId) {
    return err(domainError('VALIDATION_ERROR', 'Informe skillId.'));
  }
  const sessionId =
    typeof obj.sessionId === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(obj.sessionId.trim())
      ? obj.sessionId.trim()
      : 'default';
  const input =
    obj.input && typeof obj.input === 'object' && !Array.isArray(obj.input)
      ? (obj.input as Record<string, unknown>)
      : {};
  return ok({ skillId, sessionId, input });
}

export function parseAssistantUiWindows(raw: unknown): readonly AssistantWindowInfo[] {
  if (!raw || typeof raw !== 'object') return [];
  return parseWindowsList((raw as Record<string, unknown>).windows);
}
