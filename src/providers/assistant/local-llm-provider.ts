/**
 * REA Provider: Inferência LLM Local-First (Ollama + llama.cpp server via Node fetch nativo).
 *
 * Princípios:
 * - Zero dependências npm extras.
 * - Restrito a endpoints locais/LAN privada (127.0.0.1 / localhost / RFC1918).
 * - Envia `keep_alive` no Ollama para liberar VRAM/RAM quando ocioso (coexistindo com CyberBrowser).
 * - Degradação graciosa quando o servidor local está offline.
 */

import type { AssistantConfig, AssistantLlmHealth } from '../../domain/assistant-types.js';
import { isPrivateOrLocalHost } from '../../domain/homelab-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { LlmChatMessage, LlmInferencePort } from '../../ports/assistant-port.js';

export class LocalLlmProvider implements LlmInferencePort {
  private readonly requestTimeoutMs: number;

  constructor(options?: { requestTimeoutMs?: number }) {
    this.requestTimeoutMs = options?.requestTimeoutMs ?? 45_000;
  }

  private assertLocalEndpoint(endpointUrl: string): Result<string, DomainError> {
    try {
      const parsed = new URL(endpointUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return err(domainError('VALIDATION_ERROR', 'Protocolo LLM inválido.'));
      }
      if (!isPrivateOrLocalHost(parsed.hostname)) {
        return err(
          domainError(
            'VALIDATION_ERROR',
            'Endpoint LLM bloqueado pela política local-first (apenas localhost ou LAN privada).',
          ),
        );
      }
      return ok(endpointUrl.replace(/\/+$/, ''));
    } catch {
      return err(domainError('VALIDATION_ERROR', 'Endpoint LLM inválido.'));
    }
  }

  async checkHealth(config: AssistantConfig): Promise<AssistantLlmHealth> {
    if (config.engine === 'off') {
      return {
        engine: 'off',
        endpointUrl: config.endpointUrl,
        model: config.model,
        online: false,
        availableModels: [],
        message: 'LLM local desativado (modo somente skills/comandos locais).',
      };
    }

    const valid = this.assertLocalEndpoint(config.endpointUrl);
    if (!valid.ok) {
      return {
        engine: config.engine,
        endpointUrl: config.endpointUrl,
        model: config.model,
        online: false,
        availableModels: [],
        message: valid.error.message,
      };
    }

    const base = valid.value;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);

    try {
      if (config.engine === 'ollama') {
        const res = await fetch(`${base}/api/tags`, { signal: ctrl.signal });
        if (res.ok) {
          const data = (await res.json()) as { models?: Array<{ name?: string }> };
          const models = (data.models ?? [])
            .map((m) => (typeof m?.name === 'string' ? m.name : ''))
            .filter(Boolean);
          return {
            engine: 'ollama',
            endpointUrl: base,
            model: config.model,
            online: true,
            availableModels: models,
            message:
              models.length > 0
                ? `Ollama online (${models.length} modelo(s) disponível(is)).`
                : 'Ollama online (nenhum modelo baixado — rode `ollama pull qwen2.5:7b-instruct`).',
          };
        }
      } else {
        // llama.cpp (`llama-server` / OpenAI-compatible)
        const res = await fetch(`${base}/v1/models`, { signal: ctrl.signal });
        if (res.ok) {
          const data = (await res.json()) as { data?: Array<{ id?: string }> };
          const models = (data.data ?? [])
            .map((m) => (typeof m?.id === 'string' ? m.id : ''))
            .filter(Boolean);
          return {
            engine: 'llamacpp',
            endpointUrl: base,
            model: config.model,
            online: true,
            availableModels: models,
            message: `llama.cpp server online (${models.length} modelo(s)).`,
          };
        }
      }
    } catch {
      // Offline — comportamento esperado quando usuário não subiu Ollama/llama-server
    } finally {
      clearTimeout(timer);
    }

    const hint =
      config.engine === 'ollama'
        ? 'LLM local offline — inicie `ollama serve` ou use skills locais (/briefing, /files, /note).'
        : 'llama.cpp server offline — inicie `llama-server --port 8080` ou use skills locais.';

    return {
      engine: config.engine,
      endpointUrl: base,
      model: config.model,
      online: false,
      availableModels: [],
      message: hint,
    };
  }

  async chat(
    config: AssistantConfig,
    messages: readonly LlmChatMessage[],
  ): Promise<Result<{ content: string; model: string }, DomainError>> {
    if (config.engine === 'off') {
      return err(domainError('TRANSPORT_CONNECT_FAILED', 'Engine LLM local está desligada.'));
    }

    const valid = this.assertLocalEndpoint(config.endpointUrl);
    if (!valid.ok) return valid;
    const base = valid.value;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.requestTimeoutMs);

    try {
      if (config.engine === 'ollama') {
        const res = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            model: config.model,
            messages,
            stream: false,
            keep_alive: config.keepAlive || '5m',
          }),
        });
        if (!res.ok) {
          return err(
            domainError('TRANSPORT_CONNECT_FAILED', `Ollama respondeu HTTP ${res.status}.`),
          );
        }
        const data = (await res.json()) as {
          message?: { content?: string };
          model?: string;
        };
        const content = data.message?.content?.trim() ?? '';
        if (!content) {
          return err(domainError('TRANSPORT_CONNECT_FAILED', 'Resposta vazia do Ollama.'));
        }
        return ok({ content, model: data.model || config.model });
      }

      // llama.cpp OpenAI-compatible
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: config.model,
          messages,
          stream: false,
        }),
      });
      if (!res.ok) {
        return err(
          domainError('TRANSPORT_CONNECT_FAILED', `llama.cpp respondeu HTTP ${res.status}.`),
        );
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
      };
      const content = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!content) {
        return err(domainError('TRANSPORT_CONNECT_FAILED', 'Resposta vazia do llama.cpp.'));
      }
      return ok({ content, model: data.model || config.model });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return err(
        domainError('TRANSPORT_CONNECT_FAILED', `LLM local inacessível (${base}): ${msg}`),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
