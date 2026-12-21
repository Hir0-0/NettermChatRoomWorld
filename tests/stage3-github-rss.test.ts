import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Jimp } from 'jimp';
import { afterEach, describe, expect, it } from 'vitest';
import { createWebUiRuntime } from '../src/composition/runtime.js';
import { JimpAsciiConverter } from '../src/providers/ascii/jimp-ascii-converter.js';
import {
  GitHubSessionProvider,
  type GitHubFetchFn,
} from '../src/providers/github/github-session-provider.js';
import {
  RssFeedProvider,
  parseFeedXml,
  type RssFetchFn,
} from '../src/providers/rss/rss-feed-provider.js';

describe('Stage 3 — GitHubSessionProvider (Stateless PAT) & RssFeedProvider', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()!;
      await fn();
    }
  });

  it('lists repos, navigates directory, reads text files, and renders GitHub PNG images in colored ASCII using per-request PAT', async () => {
    const img = new Jimp({ width: 24, height: 24, color: 0x05aff2ff });
    for (let y = 6; y < 18; y++) {
      for (let x = 6; x < 18; x++) {
        img.setPixelColor(0x54d930ff, x, y);
      }
    }
    const pngBuf = await img.getBuffer('image/png');
    const seenAuthHeaders: Array<string | undefined> = [];

    const mockGhFetch: GitHubFetchFn = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push(headers.Authorization);

      if (url.includes('/users/Hir0-0/repos')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 1,
              name: 'NettermChatRoomWorld',
              full_name: 'Hir0-0/NettermChatRoomWorld',
              owner: { login: 'Hir0-0' },
              description: 'Cyberdeck BBS',
              language: 'TypeScript',
              stargazers_count: 42,
              private: false,
              default_branch: 'main',
              html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld',
              updated_at: '2026-12-21T00:00:00Z',
            },
          ],
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }

      if (url.endsWith('/contents')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { name: 'README.md', path: 'README.md', type: 'file', size: 120, html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld/blob/main/README.md' },
            { name: 'assets', path: 'assets', type: 'dir', size: 0, html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld/tree/main/assets' },
            { name: 'logo.png', path: 'logo.png', type: 'file', size: pngBuf.length, html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld/blob/main/logo.png' },
          ],
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }

      if (url.endsWith('/contents/README.md')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: 'README.md',
            path: 'README.md',
            size: 24,
            encoding: 'base64',
            content: Buffer.from('# Ola Cyberdeck OS!\n', 'utf8').toString('base64'),
            html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld/blob/main/README.md',
          }),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }

      if (url.endsWith('/contents/logo.png')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: 'logo.png',
            path: 'logo.png',
            size: pngBuf.length,
            encoding: 'base64',
            content: pngBuf.toString('base64'),
            html_url: 'https://github.com/Hir0-0/NettermChatRoomWorld/blob/main/logo.png',
          }),
          arrayBuffer: async () => new ArrayBuffer(0),
        };
      }

      return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    };

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-gh-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const githubProvider = new GitHubSessionProvider({
      asciiConverter: new JimpAsciiConverter(),
      fetchImpl: mockGhFetch,
    });

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      githubProvider,
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    // 1. Call with session PAT in header
    const reposRes = await fetch(`${addr.url}/api/github/repos?username=Hir0-0`, {
      headers: { 'X-GitHub-Token': 'ghp_ephemeral_session_only' },
    });
    const reposJson = (await reposRes.json()) as {
      ok: boolean;
      repos: Array<{ name: string }>;
    };
    expect(reposRes.status).toBe(200);
    expect(reposJson.repos[0]?.name).toBe('NettermChatRoomWorld');
    expect(seenAuthHeaders[0]).toBe('Bearer ghp_ephemeral_session_only');

    // 2. Next call WITHOUT header must NOT leak previous session token
    const dirRes = await fetch(
      `${addr.url}/api/github/contents?owner=Hir0-0&repo=NettermChatRoomWorld`,
    );
    const dirJson = (await dirRes.json()) as {
      ok: boolean;
      items: Array<{ name: string; type: string; isImage: boolean }>;
    };
    expect(dirRes.status).toBe(200);
    expect(seenAuthHeaders[1]).toBeUndefined();
    expect(dirJson.items[0]?.name).toBe('assets'); // dirs sorted first
    expect(dirJson.items.find((i) => i.name === 'logo.png')?.isImage).toBe(true);

    // 3. Text file preview
    const txtRes = await fetch(
      `${addr.url}/api/github/file?owner=Hir0-0&repo=NettermChatRoomWorld&path=README.md`,
    );
    const txtJson = (await txtRes.json()) as {
      ok: boolean;
      preview: { kind: string; content: string };
    };
    expect(txtJson.preview.kind).toBe('text');
    expect(txtJson.preview.content).toContain('# Ola Cyberdeck OS!');

    // 4. Image file -> Colored ASCII preview
    const imgRes = await fetch(
      `${addr.url}/api/github/file?owner=Hir0-0&repo=NettermChatRoomWorld&path=logo.png&width=28`,
    );
    const imgJson = (await imgRes.json()) as {
      ok: boolean;
      preview: { kind: string; sticker: { width: number; rows: Array<Array<{ fg: string }>> } };
    };
    expect(imgJson.preview.kind).toBe('image');
    expect(imgJson.preview.sticker.width).toBe(28);
    expect(imgJson.preview.sticker.rows.some((r) => r.some((s) => s.fg.startsWith('#')))).toBe(true);
  });

  it('parses RSS 2.0 and Atom XML feeds accurately and serves GET /api/rss', async () => {
    const sampleRss = `<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[NIST padroniza ML-KEM & ML-DSA]]></title>
          <link>https://example.com/pqc</link>
          <description>&lt;p&gt;Criptografia pos-quantica em producao.&lt;/p&gt;</description>
          <pubDate>Mon, 21 Dec 2026 12:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const sampleAtom = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Novo Jogo Retro 3D</title>
          <link rel="alternate" href="https://example.com/retro-game" />
          <summary>Aventura roguelike em terminal.</summary>
          <updated>2026-12-21T15:00:00Z</updated>
        </entry>
      </feed>`;

    const rssItems = parseFeedXml(sampleRss, 'TechFeed', 'tech');
    expect(rssItems.length).toBe(1);
    expect(rssItems[0]?.title).toBe('NIST padroniza ML-KEM & ML-DSA');
    expect(rssItems[0]?.summary).toBe('Criptografia pos-quantica em producao.');

    const atomItems = parseFeedXml(sampleAtom, 'GameFeed', 'games');
    expect(atomItems.length).toBe(1);
    expect(atomItems[0]?.link).toBe('https://example.com/retro-game');

    const mockRssFetch: RssFetchFn = async () => ({
      ok: true,
      status: 200,
      text: async () => sampleRss,
    });

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cyberdeck-rss-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const runtime = await createWebUiRuntime({
      uiHost: '127.0.0.1',
      uiPort: 0,
      downloadsDir: path.join(tmpDir, 'dl'),
      identityPath: path.join(tmpDir, 'id.json'),
      historyPath: path.join(tmpDir, 'hist.jsonl'),
      customAppsPath: path.join(tmpDir, 'apps.json'),
      rssProvider: new RssFeedProvider({ fetchImpl: mockRssFetch }),
    });
    const addr = await runtime.server.start();
    cleanups.push(() => runtime.server.stop());

    const res = await fetch(`${addr.url}/api/rss?category=tech`);
    const json = (await res.json()) as { ok: boolean; items: Array<{ title: string }> };
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.items[0]?.title).toBe('NIST padroniza ML-KEM & ML-DSA');
  });
});
