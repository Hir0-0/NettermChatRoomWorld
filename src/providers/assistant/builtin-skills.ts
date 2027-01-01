/**
 * REA Provider: Registro de Skills built-in do Assistente Adão (manifesto declarativo + toggle individual).
 */

import type { AssistantSkillManifest } from '../../domain/assistant-types.js';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import type { SkillRegistryPort } from '../../ports/assistant-port.js';

const BUILTIN_SKILLS: readonly AssistantSkillManifest[] = [
  {
    id: 'explorer.organize-notes',
    version: '1.0.0',
    name: 'Organizador de Notas & Explorer',
    description:
      'Lista e lê notas em Documentos/ e cria novas notas Markdown organizadas (criação sempre mediante confirmação explícita).',
    author: 'local',
    riskLevel: 'write',
    requiresConfirmation: true,
    permissions: ['storage:read:Documentos', 'storage:write:Documentos'],
    enabled: true,
  },
  {
    id: 'os.system-briefing',
    version: '1.0.0',
    name: 'Briefing do Sistema (Telemetria + HomeLab + Arquivos)',
    description:
      'Gera resumo local somente-leitura da saúde do Adão OS, apps ativos, pastas do Explorer e dispositivos do HomeLab.',
    author: 'local',
    riskLevel: 'read',
    requiresConfirmation: false,
    permissions: ['telemetry:read', 'homelab:read', 'storage:list'],
    enabled: true,
  },
  {
    id: 'comms.draft-and-deaddrop',
    version: '1.0.0',
    name: 'Rascunho Comms & Cofre Dead Drop',
    description:
      'Prepara rascunho de mensagem no Comms (sem envio automático) ou propõe criação de nota efêmera no Dead Drop mediante confirmação.',
    author: 'local',
    riskLevel: 'write',
    requiresConfirmation: true,
    permissions: ['ui:comms_draft', 'deaddrop:write'],
    enabled: true,
  },
];

export class BuiltinSkillRegistry implements SkillRegistryPort {
  private readonly skills = new Map<string, AssistantSkillManifest>();

  constructor() {
    for (const s of BUILTIN_SKILLS) {
      this.skills.set(s.id, { ...s });
    }
  }

  listSkills(): readonly AssistantSkillManifest[] {
    return Array.from(this.skills.values());
  }

  getSkill(skillId: string): AssistantSkillManifest | null {
    return this.skills.get(skillId) ?? null;
  }

  setEnabled(skillId: string, enabled: boolean): Result<AssistantSkillManifest, DomainError> {
    const existing = this.skills.get(skillId);
    if (!existing) {
      return err(domainError('VALIDATION_ERROR', `Skill "${skillId}" não encontrada.`));
    }
    const updated: AssistantSkillManifest = { ...existing, enabled };
    this.skills.set(skillId, updated);
    return ok(updated);
  }
}
