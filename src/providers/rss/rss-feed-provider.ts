/**
 * REA Provider: Lightweight RSS 2.0 & Atom News Aggregator.
 * Zero external XML dependencies — parses RSS <item> and Atom <entry> feeds cleanly
 * across curated categories (Tech, Games, Ciência) plus custom feed URLs.
 */

import { domainError, err, ok, type DomainError, type Result } from '../../domain/result.js';

export type RssCategoryId = 'tech' | 'games' | 'science';

export interface RssFeedSource {
  readonly id: string;
  readonly name: string;
  readonly category: RssCategoryId;
  readonly url: string;
}

export interface RssHeadlineItem {
  readonly title: string;
  readonly link: string;
  readonly summary: string;
  readonly publishedAt: string;
  readonly source: string;
  readonly category: string;
}

export interface RssFetchFn {
  (url: string, init?: RequestInit): Promise<{
    ok: boolean;
    status: number;
    text(): Promise<string>;
  }>;
}

export const CURATED_RSS_FEEDS: readonly RssFeedSource[] = [
  {
    id: 'hn-front',
    name: 'Hacker News',
    category: 'tech',
    url: 'https://hnrss.org/frontpage',
  },
  {
    id: 'tabnews',
    name: 'TabNews (PT-BR)',
    category: 'tech',
    url: 'https://www.tabnews.com.br/recentes/rss',
  },
  {
    id: 'pcgamer',
    name: 'PC Gamer',
    category: 'games',
    url: 'https://www.pcgamer.com/rss/',
  },
  {
    id: 'rockpapershotgun',
    name: 'Rock Paper Shotgun',
    category: 'games',
    url: 'https://www.rockpapershotgun.com/feed',
  },
  {
    id: 'nasa-news',
    name: 'NASA Breaking News',
    category: 'science',
    url: 'https://www.nasa.gov/rss/dyn/breaking_news.rss',
  },
  {
    id: 'phys-org',
    name: 'Phys.org Science',
    category: 'science',
    url: 'https://phys.org/rss-feed/',
  },
] as const;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number.parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function stripHtmlTags(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTagValue(block: string, tagNames: readonly string[]): string {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    if (m && m[1]) {
      return stripHtmlTags(m[1]);
    }
  }
  return '';
}

function extractAtomLink(block: string): string {
  const altMatch = block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (altMatch?.[1]) return decodeXmlEntities(altMatch[1]);
  const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (hrefMatch?.[1]) return decodeXmlEntities(hrefMatch[1]);
  return extractTagValue(block, ['link']);
}

export function parseFeedXml(
  xml: string,
  sourceName: string,
  category = 'custom',
  limit = 15,
): readonly RssHeadlineItem[] {
  const items: RssHeadlineItem[] = [];

  // RSS 2.0 <item>
  const rssMatches = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi);
  if (rssMatches && rssMatches.length > 0) {
    for (const block of rssMatches.slice(0, limit)) {
      const title = extractTagValue(block, ['title']);
      const link = extractTagValue(block, ['link', 'guid']);
      const summary = extractTagValue(block, ['description', 'content:encoded']).slice(0, 220);
      const publishedAt = extractTagValue(block, ['pubDate', 'dc:date', 'published']);
      if (title) {
        items.push({
          title,
          link,
          summary,
          publishedAt,
          source: sourceName,
          category,
        });
      }
    }
    return items;
  }

  // Atom <entry>
  const atomMatches = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi);
  if (atomMatches && atomMatches.length > 0) {
    for (const block of atomMatches.slice(0, limit)) {
      const title = extractTagValue(block, ['title']);
      const link = extractAtomLink(block);
      const summary = extractTagValue(block, ['summary', 'content']).slice(0, 220);
      const publishedAt = extractTagValue(block, ['updated', 'published']);
      if (title) {
        items.push({
          title,
          link,
          summary,
          publishedAt,
          source: sourceName,
          category,
        });
      }
    }
  }

  return items;
}

export class RssFeedProvider {
  private readonly fetchImpl: RssFetchFn;
  private readonly timeoutMs: number;

  constructor(options?: { fetchImpl?: RssFetchFn; timeoutMs?: number }) {
    this.fetchImpl = options?.fetchImpl ?? ((url, init) => fetch(url, init));
    this.timeoutMs = options?.timeoutMs ?? 9000;
  }

  getCatalog(): readonly RssFeedSource[] {
    return CURATED_RSS_FEEDS;
  }

  async fetchFeedUrl(
    rawUrl: string,
    sourceName?: string,
    category = 'custom',
    limit = 15,
  ): Promise<Result<readonly RssHeadlineItem[], DomainError>> {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl.trim());
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        return err(domainError('VALIDATION_ERROR', 'Feed RSS deve usar http:// ou https://.'));
      }
    } catch {
      return err(domainError('VALIDATION_ERROR', 'URL de feed RSS/Atom invalida.'));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(parsedUrl.toString(), {
        headers: {
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.1',
          'User-Agent': 'NetTerm-Cyberdeck-WebOS/1.0',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        return err(
          domainError(
            'TRANSPORT_CONNECT_FAILED',
            `Falha ao baixar feed "${parsedUrl.hostname}" (HTTP ${res.status})`,
          ),
        );
      }
      const xml = await res.text();
      const label = sourceName || parsedUrl.hostname;
      const items = parseFeedXml(xml, label, category, limit);
      return ok(items);
    } catch (cause) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Nao foi possivel carregar o feed "${parsedUrl.hostname}".`,
          cause,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchCategory(
    category: RssCategoryId,
    limitPerFeed = 8,
  ): Promise<Result<readonly RssHeadlineItem[], DomainError>> {
    const sources = CURATED_RSS_FEEDS.filter((s) => s.category === category);
    if (sources.length === 0) {
      return err(domainError('VALIDATION_ERROR', `Categoria RSS desconhecida: ${category}`));
    }

    const results = await Promise.all(
      sources.map((src) => this.fetchFeedUrl(src.url, src.name, src.category, limitPerFeed)),
    );

    const merged: RssHeadlineItem[] = [];
    for (const r of results) {
      if (r.ok) merged.push(...r.value);
    }

    if (merged.length === 0) {
      return err(
        domainError(
          'TRANSPORT_CONNECT_FAILED',
          `Nenhum feed da categoria "${category}" respondeu no momento (verifique internet ou tente uma URL customizada).`,
        ),
      );
    }

    return ok(merged.slice(0, 24));
  }
}
