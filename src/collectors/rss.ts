import { XMLParser } from 'fast-xml-parser';
import { fetchText } from '../ingest/fetchText';
import { decodeEntities, htmlToText } from './text';
import type { CollectOptions, CollectResult, Collector, Env, RawItem, SourceConfig } from './types';

const FEED_MAX_BYTES = 128 * 1024;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tagName) => tagName === 'item' || tagName === 'entry',
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractText(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (isRecord(value) && typeof value['#text'] === 'string') {
    return value['#text'];
  }
  return undefined;
}

function cleanPlainText(text: string): string {
  return decodeEntities(text).replace(/\s+/g, ' ').trim();
}

function extractRssUrl(entry: Record<string, unknown>): string | undefined {
  const raw = extractText(entry['link']);
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

function extractAtomUrl(entry: Record<string, unknown>): string | undefined {
  const linkField = entry['link'];
  if (typeof linkField === 'string') {
    const trimmed = linkField.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  const links = Array.isArray(linkField) ? linkField : linkField !== undefined ? [linkField] : [];

  let firstHref: string | undefined;
  for (const link of links) {
    if (!isRecord(link)) {
      continue;
    }
    const href = typeof link['@_href'] === 'string' ? link['@_href'].trim() : '';
    if (href.length === 0) {
      continue;
    }
    if (firstHref === undefined) {
      firstHref = href;
    }
    if (link['@_rel'] === 'alternate') {
      return href;
    }
  }

  return firstHref;
}

function extractTitle(entry: Record<string, unknown>): string | null {
  const raw = extractText(entry['title']);
  if (raw === undefined) {
    return null;
  }
  const cleaned = htmlToText(raw);
  return cleaned.length > 0 ? cleaned : null;
}

function extractBody(primary: unknown, fallback: unknown): string {
  const primaryRaw = extractText(primary);
  if (primaryRaw !== undefined) {
    const cleaned = htmlToText(primaryRaw);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const fallbackRaw = extractText(fallback);
  return fallbackRaw !== undefined ? htmlToText(fallbackRaw) : '';
}

function extractRssAuthor(entry: Record<string, unknown>): string | undefined {
  const candidates = [extractText(entry['author']), extractText(entry['dc:creator'])];
  for (const candidate of candidates) {
    if (candidate === undefined) {
      continue;
    }
    const cleaned = cleanPlainText(candidate);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return undefined;
}

function extractAtomAuthor(entry: Record<string, unknown>): string | undefined {
  const authorField = entry['author'];
  const authors = Array.isArray(authorField)
    ? authorField
    : authorField !== undefined
      ? [authorField]
      : [];

  const names: string[] = [];
  for (const author of authors) {
    const rawName = isRecord(author) ? extractText(author['name']) : extractText(author);
    if (rawName === undefined) {
      continue;
    }
    const cleaned = cleanPlainText(rawName);
    if (cleaned.length > 0) {
      names.push(cleaned);
    }
  }

  return names.length > 0 ? names.join(', ') : undefined;
}

function parsePublishedDate(raw: string | undefined): Date | null {
  if (raw === undefined) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

function mapEntries(
  entries: unknown[],
  format: 'rss' | 'atom',
  sourceId: string,
  cutoffMs: number,
): RawItem[] {
  const items: RawItem[] = [];

  for (const entry of entries) {
    if (!isRecord(entry)) {
      continue;
    }

    const url = format === 'rss' ? extractRssUrl(entry) : extractAtomUrl(entry);
    if (url === undefined) {
      continue;
    }

    const publishedDate =
      format === 'rss'
        ? parsePublishedDate(extractText(entry['pubDate']))
        : (parsePublishedDate(extractText(entry['published'])) ??
          parsePublishedDate(extractText(entry['updated'])));

    if (publishedDate !== null && publishedDate.getTime() < cutoffMs) {
      continue;
    }

    const body =
      format === 'rss'
        ? extractBody(entry['content:encoded'], entry['description'])
        : extractBody(entry['content'], entry['summary']);

    const author = format === 'rss' ? extractRssAuthor(entry) : extractAtomAuthor(entry);

    const item: RawItem = {
      sourceId,
      url,
      title: extractTitle(entry),
      body,
    };

    if (author !== undefined) {
      item.author = author;
    }
    if (publishedDate !== null) {
      item.publishedAt = publishedDate.toISOString();
    }

    items.push(item);
  }

  return items;
}

/**
 * Closes a truncated RSS 2.0 or Atom XML buffer right after the last complete
 * `</item>` or `</entry>` so it parses cleanly without partial trailing nodes.
 */
export function trimFeed(xml: string): string {
  if (xml.includes('</rss>') || xml.includes('</feed>')) {
    return xml;
  }

  const lastItemIdx = xml.lastIndexOf('</item>');
  const lastEntryIdx = xml.lastIndexOf('</entry>');

  if (lastItemIdx !== -1 && lastItemIdx > lastEntryIdx) {
    return `${xml.slice(0, lastItemIdx + '</item>'.length)}</channel></rss>`;
  }

  if (lastEntryIdx !== -1) {
    return `${xml.slice(0, lastEntryIdx + '</entry>'.length)}</feed>`;
  }

  return xml;
}

/**
 * Pure parser for RSS 2.0 and Atom feeds into normalized collector RawItems.
 */
export function parseFeed(xml: string, sourceId: string, now: Date): RawItem[] {
  const parsed: unknown = xmlParser.parse(xml);
  if (!isRecord(parsed)) {
    return [];
  }

  // shortcut: lọc 30 ngày ở mọi lần chạy thay vì chỉ lần đầu (dedupe theo hash lo phần còn lại); đổi khi gặp feed đăng bài lùi ngày
  const cutoffMs = now.getTime() - MAX_AGE_MS;

  const rss = parsed['rss'];
  if (isRecord(rss) && isRecord(rss['channel'])) {
    const rawItems = rss['channel']['item'];
    if (!Array.isArray(rawItems)) {
      return [];
    }
    return mapEntries(rawItems, 'rss', sourceId, cutoffMs);
  }

  const feed = parsed['feed'];
  if (isRecord(feed)) {
    const rawEntries = feed['entry'];
    if (!Array.isArray(rawEntries)) {
      return [];
    }
    return mapEntries(rawEntries, 'atom', sourceId, cutoffMs);
  }

  return [];
}

/**
 * RSS 2.0 and Atom collector with 128 KB streaming cap and mid-stream XML trimming.
 */
export class RssCollector implements Collector {
  async collect(source: SourceConfig, _env: Env, options?: CollectOptions): Promise<CollectResult> {
    if (source.kind !== 'rss') {
      throw new Error(`RssCollector only supports kind "rss", got "${source.kind}"`);
    }

    const text =
      options?.prefetchedBody !== undefined
        ? options.prefetchedBody
        : await fetchText(source.url, { maxBytes: FEED_MAX_BYTES });
    const items = parseFeed(trimFeed(text), source.id, new Date());
    return { items };
  }
}

export const rssCollector: Collector = new RssCollector();
