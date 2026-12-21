/**
 * REA Provider: Stateless Per-Session GitHub Explorer.
 *
 * Security rule: User Personal Access Tokens (PAT) are accepted strictly per-request
 * (from browser sessionStorage via X-GitHub-Token header) and are NEVER persisted to disk,
 * NEVER logged, and NEVER cached in server memory.
 */

import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';
import {
  isImageFileName,
  type ColoredAsciiStickerData,
} from '../../domain/types.js';
import type { AsciiConverterPort } from '../../ports/index.js';

export interface GitHubRepoSummary {
  readonly id: number;
  readonly name: string;
  readonly fullName: string;
  readonly owner: string;
  readonly description: string;
  readonly language: string;
  readonly stars: number;
  readonly isPrivate: boolean;
  readonly defaultBranch: string;
  readonly htmlUrl: string;
  readonly updatedAt: string;
}

export interface GitHubContentItem {
  readonly name: string;
  readonly path: string;
  readonly type: 'file' | 'dir' | 'symlink' | 'submodule';
  readonly size: number;
  readonly htmlUrl: string;
  readonly downloadUrl: string | null;
  readonly isImage: boolean;
}

export type GitHubFilePreview =
  | {
      readonly kind: 'text';
      readonly name: string;
      readonly path: string;
      readonly size: number;
      readonly content: string;
      readonly truncated: boolean;
      readonly htmlUrl: string;
    }
  | {
      readonly kind: 'image';
      readonly name: string;
      readonly path: string;
      readonly size: number;
      readonly htmlUrl: string;
      readonly sticker: ColoredAsciiStickerData;
      readonly dataB64: string;
    }
  | {
      readonly kind: 'binary';
      readonly name: string;
      readonly path: string;
      readonly size: number;
      readonly htmlUrl: string;
      readonly message: string;
    };

export interface GitHubFetchFn {
  (url: string, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
}

const VALID_GH_SEGMENT = /^[a-zA-Z0-9._-]+$/;
const MAX_TEXT_PREVIEW_BYTES = 180 * 1024;
const MAX_IMAGE_PREVIEW_BYTES = 2 * 1024 * 1024;

export class GitHubSessionProvider {
  private readonly asciiConverter: AsciiConverterPort;
  private readonly fetchImpl: GitHubFetchFn;
  private readonly timeoutMs: number;

  constructor(deps: {
    asciiConverter: AsciiConverterPort;
    fetchImpl?: GitHubFetchFn;
    timeoutMs?: number;
  }) {
    this.asciiConverter = deps.asciiConverter;
    this.fetchImpl = deps.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = deps.timeoutMs ?? 10000;
  }

  private buildHeaders(token?: string): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'NetTerm-Cyberdeck-WebOS/1.0',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const cleanToken = token?.trim();
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`;
    }
    return headers;
  }

  private async fetchWithTimeout(
    url: string,
    token?: string,
  ): Promise<{
    ok: boolean;
    status: number;
    json(): Promise<unknown>;
    arrayBuffer(): Promise<ArrayBuffer>;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(url, {
        headers: this.buildHeaders(token),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async listRepos(params: {
    username?: string;
    token?: string;
  }): Promise<Result<readonly GitHubRepoSummary[], DomainError>> {
    const user = (params.username ?? '').trim();
    const token = params.token?.trim();

    if (!user && !token) {
      return err(
        domainError(
          'VALIDATION_ERROR',
          'Informe um username publico do GitHub ou um Personal Access Token de sessao.',
        ),
      );
    }
    if (user && !VALID_GH_SEGMENT.test(user)) {
      return err(domainError('VALIDATION_ERROR', 'Username do GitHub invalido.'));
    }

    const url = user
      ? `https://api.github.com/users/${encodeURIComponent(user)}/repos?sort=updated&per_page=40`
      : 'https://api.github.com/user/repos?sort=updated&per_page=40&affiliation=owner,collaborator';

    try {
      const res = await this.fetchWithTimeout(url, token);
      if (!res.ok) {
        if (res.status === 404) {
          return err(domainError('VALIDATION_ERROR', `Usuario "${user}" nao encontrado no GitHub.`));
        }
        if (res.status === 401) {
          return err(domainError('VALIDATION_ERROR', 'Token GitHub invalido ou expirado (HTTP 401).'));
        }
        if (res.status === 403) {
          return err(
            domainError(
              'TRANSPORT_CONNECT_FAILED',
              'Limite de requisicoes da API do GitHub atingido (HTTP 403). Cole um PAT de sessao para aumentar o limite.',
            ),
          );
        }
        return err(domainError('TRANSPORT_CONNECT_FAILED', `GitHub API erro HTTP ${res.status}`));
      }

      const raw = (await res.json()) as unknown;
      if (!Array.isArray(raw)) {
        return err(domainError('PROTOCOL_INVALID_FRAME', 'Resposta inesperada da API do GitHub.'));
      }

      const repos: GitHubRepoSummary[] = raw.map((item: Record<string, unknown>) => {
        const ownerObj = (item.owner ?? {}) as Record<string, unknown>;
        return {
          id: Number(item.id ?? 0),
          name: String(item.name ?? ''),
          fullName: String(item.full_name ?? ''),
          owner: String(ownerObj.login ?? user),
          description: String(item.description ?? ''),
          language: String(item.language ?? '—'),
          stars: Number(item.stargazers_count ?? 0),
          isPrivate: Boolean(item.private),
          defaultBranch: String(item.default_branch ?? 'main'),
          htmlUrl: String(item.html_url ?? ''),
          updatedAt: String(item.updated_at ?? ''),
        };
      });

      return ok(repos);
    } catch (cause) {
      return err(
        domainError('TRANSPORT_CONNECT_FAILED', 'Falha de rede ao consultar a API do GitHub.', cause),
      );
    }
  }

  async listDirectory(params: {
    owner: string;
    repo: string;
    path?: string;
    token?: string;
  }): Promise<Result<readonly GitHubContentItem[], DomainError>> {
    const owner = params.owner.trim();
    const repo = params.repo.trim();
    if (!VALID_GH_SEGMENT.test(owner) || !VALID_GH_SEGMENT.test(repo)) {
      return err(domainError('VALIDATION_ERROR', 'Owner ou nome do repositorio invalido.'));
    }

    const cleanPath = (params.path ?? '').replace(/^\/+|\/+$/g, '');
    const encodedPath = cleanPath
      ? `/${cleanPath.split('/').map(encodeURIComponent).join('/')}`
      : '';
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${encodedPath}`;

    try {
      const res = await this.fetchWithTimeout(url, params.token);
      if (!res.ok) {
        return err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `Nao foi possivel listar "${owner}/${repo}/${cleanPath}" (HTTP ${res.status})`,
          ),
        );
      }

      const raw = (await res.json()) as unknown;
      const list = Array.isArray(raw) ? raw : [raw];
      const items: GitHubContentItem[] = list
        .filter((it): it is Record<string, unknown> => typeof it === 'object' && it !== null)
        .map((it) => {
          const name = String(it.name ?? '');
          const rawType = String(it.type ?? 'file');
          const type: GitHubContentItem['type'] =
            rawType === 'dir' || rawType === 'symlink' || rawType === 'submodule'
              ? rawType
              : 'file';
          return {
            name,
            path: String(it.path ?? name),
            type,
            size: Number(it.size ?? 0),
            htmlUrl: String(it.html_url ?? ''),
            downloadUrl: typeof it.download_url === 'string' ? it.download_url : null,
            isImage: type === 'file' && isImageFileName(name),
          };
        })
        .sort((a, b) => {
          if (a.type === 'dir' && b.type !== 'dir') return -1;
          if (a.type !== 'dir' && b.type === 'dir') return 1;
          return a.name.localeCompare(b.name);
        });

      return ok(items);
    } catch (cause) {
      return err(
        domainError('TRANSPORT_CONNECT_FAILED', 'Falha de rede ao navegar no repositorio.', cause),
      );
    }
  }

  async readFilePreview(params: {
    owner: string;
    repo: string;
    path: string;
    token?: string;
    asciiWidth?: number;
  }): Promise<Result<GitHubFilePreview, DomainError>> {
    const owner = params.owner.trim();
    const repo = params.repo.trim();
    const cleanPath = params.path.replace(/^\/+|\/+$/g, '');
    if (!VALID_GH_SEGMENT.test(owner) || !VALID_GH_SEGMENT.test(repo) || !cleanPath) {
      return err(domainError('VALIDATION_ERROR', 'Parametros de arquivo do GitHub invalidos.'));
    }

    const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;

    try {
      const res = await this.fetchWithTimeout(url, params.token);
      if (!res.ok) {
        return err(
          domainError('TRANSPORT_CONNECT_FAILED', `Erro ao abrir arquivo (HTTP ${res.status})`),
        );
      }
      const data = (await res.json()) as Record<string, unknown>;
      const name = String(data.name ?? cleanPath.split('/').pop() ?? 'arquivo');
      const size = Number(data.size ?? 0);
      const htmlUrl = String(data.html_url ?? '');
      const encoding = String(data.encoding ?? '');
      const rawContent = typeof data.content === 'string' ? data.content : '';
      const downloadUrl = typeof data.download_url === 'string' ? data.download_url : null;

      let fileBuf: Buffer | null = null;
      if (encoding === 'base64' && rawContent) {
        fileBuf = Buffer.from(rawContent.replace(/\s+/g, ''), 'base64');
      } else if (downloadUrl && size <= MAX_IMAGE_PREVIEW_BYTES) {
        const dlRes = await this.fetchWithTimeout(downloadUrl, params.token);
        if (dlRes.ok) {
          fileBuf = Buffer.from(await dlRes.arrayBuffer());
        }
      }

      if (!fileBuf) {
        return ok({
          kind: 'binary',
          name,
          path: cleanPath,
          size,
          htmlUrl,
          message: 'Arquivo grande demais ou indisponivel para preview inline. Abra no GitHub.',
        });
      }

      // Image preview -> colored ASCII sticker via JimpAsciiConverter
      if (isImageFileName(name)) {
        const stickerRes = await this.asciiConverter.renderStickerBuffer(fileBuf, {
          width: params.asciiWidth ?? 46,
          mode: 'blocks',
          compact: true,
          maxHeight: 26,
        });
        if (!stickerRes.ok) {
          return ok({
            kind: 'binary',
            name,
            path: cleanPath,
            size,
            htmlUrl,
            message: `Formato de imagem (${name}) nao suportado no decodificador ASCII do servidor.`,
          });
        }
        return ok({
          kind: 'image',
          name,
          path: cleanPath,
          size,
          htmlUrl,
          sticker: stickerRes.value,
          dataB64: fileBuf.toString('base64'),
        });
      }

      // Detect binary buffers (presence of NUL bytes in first 2KB)
      const sample = fileBuf.subarray(0, Math.min(fileBuf.length, 2048));
      let hasNul = false;
      for (let i = 0; i < sample.length; i++) {
        if (sample[i] === 0) {
          hasNul = true;
          break;
        }
      }
      if (hasNul) {
        return ok({
          kind: 'binary',
          name,
          path: cleanPath,
          size,
          htmlUrl,
          message: 'Arquivo binario detectado (preview textual indisponivel).',
        });
      }

      const truncated = fileBuf.length > MAX_TEXT_PREVIEW_BYTES;
      const content = (truncated ? fileBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES) : fileBuf).toString(
        'utf8',
      );
      return ok({
        kind: 'text',
        name,
        path: cleanPath,
        size,
        content,
        truncated,
        htmlUrl,
      });
    } catch (cause) {
      return err(
        domainError('TRANSPORT_CONNECT_FAILED', 'Falha ao ler arquivo do GitHub.', cause),
      );
    }
  }
}
