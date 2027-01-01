/**
 * Roteador HTTP: Assistente Pessoal "Adão" (/api/assistant/*).
 */

import {
  parseAssistantAddFactRequest,
  parseAssistantChatRequest,
  parseAssistantConfigRequest,
  parseAssistantConfirmRequest,
  parseAssistantPersonaRequest,
  parseAssistantRunSkillRequest,
  parseAssistantUiWindows,
} from '../../../contracts/assistant-contract.js';
import type { AssistantMemoryMode } from '../../../domain/assistant-types.js';
import { readJsonBody, sendJson, type FeatureRouteHandler } from './router-context.js';

export const handleAssistantRoutes: FeatureRouteHandler = async (
  req,
  res,
  urlObj,
  pathname,
  method,
  ctx,
) => {
  if (!pathname.startsWith('/api/assistant/') || !ctx.assistantService) return false;

  const assistant = ctx.assistantService;

  if (method === 'GET' && pathname === '/api/assistant/status') {
    const status = await assistant.getStatus();
    sendJson(res, 200, { ok: true, status });
    return true;
  }

  if (method === 'GET' && pathname === '/api/assistant/messages') {
    const sessionId = urlObj.searchParams.get('sessionId') || 'default';
    const rawMode = urlObj.searchParams.get('mode');
    const mode: AssistantMemoryMode | undefined =
      rawMode === 'ephemeral' || rawMode === 'persistent' ? rawMode : undefined;
    const messages = await assistant.getMessages(sessionId, mode);
    sendJson(res, 200, { ok: true, sessionId, messages });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/chat') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantChatRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const result = await assistant.chat(parsed.value);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, ...result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/skill') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantRunSkillRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const result = await assistant.runSkill(parsed.value);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, ...result.value });
    return true;
  }

  if (method === 'POST' && pathname.startsWith('/api/assistant/confirm/')) {
    const proposalId = decodeURIComponent(pathname.slice('/api/assistant/confirm/'.length));
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantConfirmRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const result = await assistant.confirmProposal(proposalId, parsed.value);
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error.message, code: result.error.code });
      return true;
    }
    if (result.value.execution?.uiCommand) {
      ctx.broadcastSse({
        type: 'assistant_ui_command',
        command: result.value.execution.uiCommand,
      });
    }
    sendJson(res, 200, { ok: true, ...result.value });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/ui-state') {
    const body = await readJsonBody<unknown>(req);
    const windows = parseAssistantUiWindows(body);
    assistant.updateClientWindows(windows);
    sendJson(res, 200, { ok: true, count: windows.length });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/config') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantConfigRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const updated = await assistant.updateConfig(parsed.value);
    if (!updated.ok) {
      sendJson(res, 400, { ok: false, error: updated.error.message });
      return true;
    }
    const status = await assistant.getStatus();
    sendJson(res, 200, { ok: true, config: updated.value, status });
    return true;
  }

  if (method === 'GET' && pathname === '/api/assistant/persona') {
    const data = await assistant.getPersona();
    sendJson(res, 200, { ok: true, ...data });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/persona') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantPersonaRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const persona = await assistant.updatePersona(parsed.value);
    const { versions } = await assistant.getPersona();
    sendJson(res, 200, { ok: true, persona, versions });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/persona/traits') {
    const body = await readJsonBody<{ statement?: string }>(req);
    const statement = typeof body?.statement === 'string' ? body.statement.trim() : '';
    if (!statement) {
      sendJson(res, 400, { ok: false, error: 'Informe statement para o traço.' });
      return true;
    }
    const persona = await assistant.addLearnedTrait(statement);
    const { versions } = await assistant.getPersona();
    sendJson(res, 200, { ok: true, persona, versions });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/assistant/persona/traits/')) {
    const traitId = decodeURIComponent(pathname.slice('/api/assistant/persona/traits/'.length));
    const persona = await assistant.removeLearnedTrait(traitId);
    const { versions } = await assistant.getPersona();
    sendJson(res, 200, { ok: true, persona, versions });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/persona/rollback') {
    const body = await readJsonBody<{ version?: number }>(req);
    const version = Number(body?.version);
    if (!Number.isInteger(version) || version < 1) {
      sendJson(res, 400, { ok: false, error: 'Versão inválida para rollback.' });
      return true;
    }
    const resRollback = await assistant.rollbackPersona(version);
    if (!resRollback.ok) {
      sendJson(res, 404, { ok: false, error: resRollback.error.message });
      return true;
    }
    const { versions } = await assistant.getPersona();
    sendJson(res, 200, { ok: true, persona: resRollback.value, versions });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/persona/reset') {
    const persona = await assistant.resetPersona();
    const { versions } = await assistant.getPersona();
    sendJson(res, 200, { ok: true, persona, versions });
    return true;
  }

  if (
    method === 'POST' &&
    pathname.startsWith('/api/assistant/skills/') &&
    pathname.endsWith('/toggle')
  ) {
    const skillId = decodeURIComponent(
      pathname.slice('/api/assistant/skills/'.length, -'/toggle'.length),
    );
    const body = await readJsonBody<{ enabled?: boolean }>(req);
    const resToggle = assistant.toggleSkill(skillId, Boolean(body?.enabled));
    if (!resToggle.ok) {
      sendJson(res, 404, { ok: false, error: resToggle.error.message });
      return true;
    }
    sendJson(res, 200, { ok: true, skill: resToggle.value });
    return true;
  }

  if (method === 'GET' && pathname === '/api/assistant/memory') {
    const facts = await assistant.listFacts();
    sendJson(res, 200, { ok: true, facts });
    return true;
  }

  if (method === 'POST' && pathname === '/api/assistant/memory/facts') {
    const body = await readJsonBody<unknown>(req);
    const parsed = parseAssistantAddFactRequest(body);
    if (!parsed.ok) {
      sendJson(res, 400, { ok: false, error: parsed.error.message });
      return true;
    }
    const fact = await assistant.addFact(parsed.value);
    const facts = await assistant.listFacts();
    sendJson(res, 200, { ok: true, fact, facts });
    return true;
  }

  if (method === 'DELETE' && pathname.startsWith('/api/assistant/memory/facts/')) {
    const factId = decodeURIComponent(pathname.slice('/api/assistant/memory/facts/'.length));
    const removed = await assistant.removeFact(factId);
    if (!removed) {
      sendJson(res, 404, { ok: false, error: 'Fato não encontrado.' });
      return true;
    }
    const facts = await assistant.listFacts();
    sendJson(res, 200, { ok: true, facts });
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/assistant/memory/session') {
    const sessionId = urlObj.searchParams.get('sessionId') || 'default';
    const rawMode = urlObj.searchParams.get('mode');
    const mode: AssistantMemoryMode | undefined =
      rawMode === 'ephemeral' || rawMode === 'persistent' ? rawMode : undefined;
    await assistant.clearSession(sessionId, mode);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (method === 'DELETE' && pathname === '/api/assistant/memory') {
    const wiped = await assistant.wipeAllMemory();
    sendJson(res, 200, { ok: true, wiped });
    return true;
  }

  if (method === 'GET' && pathname === '/api/assistant/audit') {
    const limit = Number.parseInt(urlObj.searchParams.get('limit') || '60', 10) || 60;
    const entries = await assistant.listAudit(limit);
    sendJson(res, 200, { ok: true, entries });
    return true;
  }

  return false;
};
