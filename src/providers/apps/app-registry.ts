/**
 * REA Provider for the Cyberdeck OS App Launcher Registry.
 * Loads built-in portfolio apps from public/apps.json and persists user-installed
 * custom web apps in a separate JSON file (Amigos mode — no permission locks).
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';

export type AppOpenMode = 'iframe' | 'popup';

export interface EmbedCompatibilityInfo {
  readonly iframeBlockedLikely: boolean;
  readonly reason?: string;
  readonly suggestedEmbedUrl?: string;
  readonly providerLabel?: string;
}

export interface CyberdeckAppEntry {
  readonly id: string;
  readonly name: string;
  readonly shortName: string;
  readonly icon: string;
  readonly kind: 'native' | 'iframe';
  readonly openMode?: AppOpenMode;
  readonly url?: string;
  readonly category: string;
  readonly accent: string;
  readonly description: string;
  readonly defaultWidth: number;
  readonly defaultHeight: number;
  readonly builtin: boolean;
  readonly hiddenFromDesktop?: boolean;
}

export interface InstallAppRequest {
  readonly name: string;
  readonly url: string;
  readonly icon?: string;
  readonly category?: string;
  readonly accent?: string;
  readonly description?: string;
  readonly openMode?: AppOpenMode;
}

const VALID_HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const IFRAME_BLOCKED_HOSTS: ReadonlyArray<{ host: string; label: string }> = [
  { host: 'music.youtube.com', label: 'YouTube Music' },
  { host: 'youtube.com', label: 'YouTube' },
  { host: 'www.youtube.com', label: 'YouTube' },
  { host: 'youtu.be', label: 'YouTube' },
  { host: 'open.spotify.com', label: 'Spotify' },
  { host: 'github.com', label: 'GitHub' },
  { host: 'discord.com', label: 'Discord' },
  { host: 'web.whatsapp.com', label: 'WhatsApp Web' },
  { host: 'x.com', label: 'X / Twitter' },
  { host: 'twitter.com', label: 'Twitter' },
  { host: 'instagram.com', label: 'Instagram' },
  { host: 'mail.google.com', label: 'Gmail' },
  { host: 'notion.so', label: 'Notion' },
  { host: 'chatgpt.com', label: 'ChatGPT' },
];

export function extractYouTubeEmbedUrl(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const isYt =
      host === 'music.youtube.com' ||
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be';
    if (!isYt) return undefined;

    // Already an embed URL
    if (parsed.pathname.startsWith('/embed/')) {
      return parsed.toString();
    }

    const listId = parsed.searchParams.get('list');
    const videoId =
      host === 'youtu.be'
        ? parsed.pathname.replace(/^\/+/, '').split('/')[0]
        : parsed.searchParams.get('v');

    if (videoId && /^[a-zA-Z0-9_-]{6,20}$/.test(videoId)) {
      const suffix = listId && /^[a-zA-Z0-9_-]{6,64}$/.test(listId) ? `?list=${encodeURIComponent(listId)}` : '';
      return `https://www.youtube.com/embed/${encodeURIComponent(videoId)}${suffix}`;
    }
    if (listId && /^[a-zA-Z0-9_-]{6,64}$/.test(listId)) {
      return `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function analyzeEmbedCompatibility(rawUrl: string): EmbedCompatibilityInfo {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // Direct YouTube or Spotify embed paths are explicitly designed for iframes
    if (
      (host === 'www.youtube.com' || host === 'youtube.com' || host === 'www.youtube-nocookie.com') &&
      parsed.pathname.startsWith('/embed/')
    ) {
      return { iframeBlockedLikely: false, providerLabel: 'YouTube Embed' };
    }
    if (host === 'open.spotify.com' && parsed.pathname.startsWith('/embed/')) {
      return { iframeBlockedLikely: false, providerLabel: 'Spotify Embed' };
    }

    const suggestedEmbedUrl = extractYouTubeEmbedUrl(rawUrl);
    const matched = IFRAME_BLOCKED_HOSTS.find(
      (entry) => host === entry.host || host.endsWith(`.${entry.host}`),
    );
    if (matched) {
      return {
        iframeBlockedLikely: true,
        providerLabel: matched.label,
        reason: `${matched.label} bloqueia incorporacao direta em iframe (X-Frame-Options / CSP).`,
        suggestedEmbedUrl,
      };
    }

    return { iframeBlockedLikely: false };
  } catch {
    return { iframeBlockedLikely: false };
  }
}

function sanitizeAppId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return `custom-${slug || 'app'}-${crypto.randomBytes(2).toString('hex')}`;
}

export function validateAppUrl(rawUrl: string): Result<string, DomainError> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return err(domainError('VALIDATION_ERROR', 'Informe a URL do aplicativo.'));
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return err(
        domainError('VALIDATION_ERROR', 'A URL deve comecar com http:// ou https://.'),
      );
    }
    return ok(parsed.toString());
  } catch {
    return err(domainError('VALIDATION_ERROR', 'URL invalida. Use o formato https://exemplo.com'));
  }
}

/** Apps recreativos ocultados automaticamente no perfil webos-business (mesmo binário). */
const BUSINESS_HIDDEN_APP_IDS = new Set([
  'arcade-hub',
  'ygo-roguelike',
  'cyberbomb',
  'the-well',
  'beats-studio',
]);

export class AppRegistryProvider {
  private readonly catalogPath: string;
  private readonly customStorePath: string;
  private readonly profile: 'personal' | 'business';

  constructor(options: {
    catalogPath: string;
    customStorePath: string;
    profile?: 'personal' | 'business';
  }) {
    this.catalogPath = path.resolve(options.catalogPath);
    this.customStorePath = path.resolve(options.customStorePath);
    this.profile = options.profile === 'business' ? 'business' : 'personal';
  }

  getProfile(): 'personal' | 'business' {
    return this.profile;
  }

  async listApps(): Promise<readonly CyberdeckAppEntry[]> {
    const builtins = await this.readJsonArray(this.catalogPath, true);
    const custom = await this.readJsonArray(this.customStorePath, false);
    const seen = new Set<string>();
    const merged: CyberdeckAppEntry[] = [];
    for (const app of [...builtins, ...custom]) {
      if (this.profile === 'business' && app.builtin && BUSINESS_HIDDEN_APP_IDS.has(app.id)) {
        continue;
      }
      if (!seen.has(app.id)) {
        seen.add(app.id);
        merged.push(app);
      }
    }
    return merged;
  }

  async installApp(req: InstallAppRequest): Promise<Result<CyberdeckAppEntry, DomainError>> {
    const cleanName = req.name.trim().replace(/[\r\n\t]+/g, ' ').slice(0, 40);
    if (!cleanName) {
      return err(domainError('VALIDATION_ERROR', 'Informe um nome para o aplicativo.'));
    }

    const urlRes = validateAppUrl(req.url);
    if (!urlRes.ok) return urlRes;

    const icon = Array.from((req.icon ?? '⌘').trim()).slice(0, 2).join('') || '⌘';
    const category = (req.category ?? 'Web').trim().slice(0, 18) || 'Web';
    const accent = req.accent && VALID_HEX_COLOR.test(req.accent) ? req.accent : '#05AFF2';
    const openMode: AppOpenMode = req.openMode === 'popup' ? 'popup' : 'iframe';
    const description = (req.description ?? `App web instalado: ${urlRes.value}`)
      .trim()
      .slice(0, 140);

    const entry: CyberdeckAppEntry = {
      id: sanitizeAppId(cleanName),
      name: cleanName,
      shortName: cleanName.slice(0, 14),
      icon,
      kind: 'iframe',
      openMode,
      url: urlRes.value,
      category,
      accent,
      description,
      defaultWidth: 960,
      defaultHeight: 620,
      builtin: false,
    };

    const existing = await this.readJsonArray(this.customStorePath, false);
    const next = [...existing, entry];
    await this.writeCustomApps(next);
    return ok(entry);
  }

  async removeApp(id: string): Promise<Result<boolean, DomainError>> {
    const existing = await this.readJsonArray(this.customStorePath, false);
    const filtered = existing.filter((a) => a.id !== id);
    if (filtered.length === existing.length) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          'Aplicativo nao encontrado entre os apps personalizados.',
        ),
      );
    }
    await this.writeCustomApps(filtered);
    return ok(true);
  }

  private async readJsonArray(
    filePath: string,
    builtinDefault: boolean,
  ): Promise<CyberdeckAppEntry[]> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .map((item): CyberdeckAppEntry => ({
          id: String(item.id ?? ''),
          name: String(item.name ?? 'App'),
          shortName: String(item.shortName ?? item.name ?? 'App').slice(0, 16),
          icon: String(item.icon ?? '◈'),
          kind: item.kind === 'native' ? 'native' : 'iframe',
          openMode: item.openMode === 'popup' ? 'popup' : 'iframe',
          url: typeof item.url === 'string' ? item.url : undefined,
          category: String(item.category ?? 'Ferramenta'),
          accent:
            typeof item.accent === 'string' && VALID_HEX_COLOR.test(item.accent)
              ? item.accent
              : '#05AFF2',
          description: String(item.description ?? ''),
          defaultWidth:
            typeof item.defaultWidth === 'number' && Number.isFinite(item.defaultWidth)
              ? item.defaultWidth
              : 960,
          defaultHeight:
            typeof item.defaultHeight === 'number' && Number.isFinite(item.defaultHeight)
              ? item.defaultHeight
              : 620,
          builtin: typeof item.builtin === 'boolean' ? item.builtin : builtinDefault,
          hiddenFromDesktop: item.hiddenFromDesktop === true ? true : undefined,
        }))
        .filter((entry) => entry.id.length > 0);
    } catch {
      return [];
    }
  }

  private async writeCustomApps(apps: readonly CyberdeckAppEntry[]): Promise<void> {
    await fs.mkdir(path.dirname(this.customStorePath), { recursive: true });
    await fs.writeFile(this.customStorePath, `${JSON.stringify(apps, null, 2)}\n`, 'utf8');
  }
}
