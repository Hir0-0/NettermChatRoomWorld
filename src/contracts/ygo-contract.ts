/**
 * Contratos e validação de borda HTTP da Etapa 1 (Banco Oficial YGOProDeck + Assets Locais).
 */

import { domainError, err, ok, type DomainError, type Result } from '../domain/result.js';
import {
  YGO_ASSET_CATEGORIES,
  type YgoAssetCategory,
  type YgoAttribute,
  type YgoFrameType,
} from '../domain/ygo-types.js';

export interface YgoCardSearchQuery {
  readonly q?: string;
  readonly name?: string;
  readonly archetype?: string;
  readonly type?: string;
  readonly frameType?: YgoFrameType;
  readonly attribute?: YgoAttribute;
  readonly race?: string;
  readonly level?: number;
  readonly minAtk?: number;
  readonly maxAtk?: number;
  readonly extraDeckOnly?: boolean;
  readonly mainDeckOnly?: boolean;
  readonly limit: number;
  readonly offset: number;
  /** Quando true, consulta a API oficial YGOProDeck sob demanda se necessário e atualiza o cache local */
  readonly syncRemote: boolean;
}

const VALID_ATTRIBUTES = new Set<string>([
  'DARK',
  'LIGHT',
  'EARTH',
  'WATER',
  'FIRE',
  'WIND',
  'DIVINE',
]);

const VALID_FRAMES = new Set<string>([
  'normal',
  'effect',
  'ritual',
  'fusion',
  'synchro',
  'xyz',
  'link',
  'spell',
  'trap',
  'token',
  'skill',
  'normal_pendulum',
  'effect_pendulum',
  'ritual_pendulum',
  'fusion_pendulum',
  'synchro_pendulum',
  'xyz_pendulum',
]);

function parseOptionalInt(raw: string | null): number | undefined {
  if (!raw || !raw.trim()) return undefined;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) ? n : undefined;
}

export function parseYgoCardSearchQuery(
  params: URLSearchParams,
): Result<YgoCardSearchQuery, DomainError> {
  const q = params.get('q')?.trim().slice(0, 100) || undefined;
  const name = params.get('name')?.trim().slice(0, 100) || undefined;
  const archetype = params.get('archetype')?.trim().slice(0, 80) || undefined;
  const type = params.get('type')?.trim().slice(0, 60) || undefined;
  const race = params.get('race')?.trim().slice(0, 48) || undefined;

  const rawAttr = params.get('attribute')?.trim().toUpperCase();
  let attribute: YgoAttribute | undefined;
  if (rawAttr) {
    if (!VALID_ATTRIBUTES.has(rawAttr)) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          `Atributo inválido: "${rawAttr}". Use DARK, LIGHT, EARTH, WATER, FIRE, WIND ou DIVINE.`,
        ),
      );
    }
    attribute = rawAttr as YgoAttribute;
  }

  const rawFrame = params.get('frameType')?.trim().toLowerCase();
  let frameType: YgoFrameType | undefined;
  if (rawFrame) {
    if (!VALID_FRAMES.has(rawFrame)) {
      return err(domainError('VALIDATION_ERROR', `frameType inválido: "${rawFrame}".`));
    }
    frameType = rawFrame as YgoFrameType;
  }

  const level = parseOptionalInt(params.get('level'));
  if (level !== undefined && (level < 0 || level > 13)) {
    return err(domainError('VALIDATION_ERROR', 'Nível/Rank deve estar entre 0 e 13.'));
  }

  const minAtk = parseOptionalInt(params.get('minAtk'));
  const maxAtk = parseOptionalInt(params.get('maxAtk'));
  const extraDeckOnly = params.get('extraDeck') === '1' || params.get('extraDeck') === 'true';
  const mainDeckOnly = params.get('mainDeck') === '1' || params.get('mainDeck') === 'true';

  const rawLimit = parseOptionalInt(params.get('limit')) ?? 40;
  const limit = Math.max(1, Math.min(200, rawLimit));

  const rawOffset = parseOptionalInt(params.get('offset')) ?? 0;
  const offset = Math.max(0, rawOffset);

  const syncParam = params.get('sync') ?? params.get('syncRemote');
  const syncRemote = syncParam === '1' || syncParam === 'true';

  return ok({
    q,
    name,
    archetype,
    type,
    frameType,
    attribute,
    race,
    level,
    minAtk,
    maxAtk,
    extraDeckOnly,
    mainDeckOnly,
    limit,
    offset,
    syncRemote,
  });
}

export function parseYgoCardIdParam(rawId: string): Result<number, DomainError> {
  const clean = rawId.trim();
  if (!/^\d{1,12}$/.test(clean)) {
    return err(domainError('VALIDATION_ERROR', `ID de carta inválido: "${rawId}".`));
  }
  const id = Number.parseInt(clean, 10);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return err(domainError('VALIDATION_ERROR', `ID de carta inválido: "${rawId}".`));
  }
  return ok(id);
}

export function parseYgoAssetRequest(
  rawCategory: string,
  rawFileName: string,
): Result<{ readonly category: YgoAssetCategory; readonly fileName: string }, DomainError> {
  const category = rawCategory.trim().toLowerCase() as YgoAssetCategory;
  if (!YGO_ASSET_CATEGORIES.includes(category)) {
    return err(
      domainError(
        'VALIDATION_ERROR',
        `Categoria de asset inválida: "${rawCategory}". Use mats, sleeves, sfx ou avatars.`,
      ),
    );
  }
  const fileName = rawFileName.trim();
  if (
    !fileName ||
    fileName === '.' ||
    fileName === '..' ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('\0')
  ) {
    return err(domainError('VALIDATION_ERROR', 'Nome de arquivo de asset inválido.'));
  }
  return ok({ category, fileName });
}
