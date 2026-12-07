import type { RawItem } from '../collectors/types';
import type { KeywordsConfig } from '../config';

const STRIPPED_QUERY_PARAMS = new Set(['hl', 'authuser', 'visit_id', 'rd']);
const MAX_BODY_LENGTH = 8000;
const ELLIPSIS = '\u2026';

export interface NormalizedItem extends RawItem {
  canonicalUrl: string;
  contentHash: string;
  keywordHits: string[];
  /** ISO 8601 UTC timestamp. */
  fetchedAt: string;
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Canonicalize item URL by stripping tracking params (`utm_*`, `hl`, `authuser`, `visit_id`, `rd`)
 * and trailing `/` (except root `/`), while preserving `#anchor` and other query params.
 */
export function canonicalizeUrl(rawUrl: string): string {
  const url = new URL(rawUrl);

  const keysToDelete: string[] = [];
  for (const key of url.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || STRIPPED_QUERY_PARAMS.has(lower)) {
      keysToDelete.push(key);
    }
  }
  for (const key of keysToDelete) {
    url.searchParams.delete(key);
  }

  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  }

  return url.toString();
}

/**
 * Normalize a RawItem, compute sha256(`${canonicalUrl}\n${normalizedBody}`),
 * match `keywords` include/exclude rules, and return `null` when excluded without include hits.
 */
export async function normalizeItem(
  item: RawItem,
  keywords: KeywordsConfig,
  now: Date = new Date(),
): Promise<NormalizedItem | null> {
  const normalizedTitle = item.title !== null ? collapseWhitespace(item.title) : null;
  const collapsedBody = collapseWhitespace(item.body);
  const normalizedBody =
    collapsedBody.length > MAX_BODY_LENGTH
      ? `${collapsedBody.slice(0, MAX_BODY_LENGTH - 1)}${ELLIPSIS}`
      : collapsedBody;

  const searchableText = `${normalizedTitle ?? ''}\n${normalizedBody}`.toLowerCase();

  const keywordHits: string[] = [];
  const seenHits = new Set<string>();
  for (const keyword of keywords.include) {
    const lower = keyword.toLowerCase();
    if (!seenHits.has(lower) && searchableText.includes(lower)) {
      seenHits.add(lower);
      keywordHits.push(keyword);
    }
  }

  if (keywordHits.length === 0) {
    const isExcluded = keywords.exclude.some((keyword) =>
      searchableText.includes(keyword.toLowerCase()),
    );
    if (isExcluded) {
      return null;
    }
  }

  const canonicalUrl = canonicalizeUrl(item.url);
  const contentHash = await sha256Hex(`${canonicalUrl}\n${normalizedBody}`);

  return {
    ...item,
    title: normalizedTitle,
    body: normalizedBody,
    canonicalUrl,
    contentHash,
    keywordHits,
    fetchedAt: now.toISOString(),
  };
}
