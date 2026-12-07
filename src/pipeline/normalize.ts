import type { RawItem } from '../collectors/types';
import type { KeywordsConfig } from '../config';

export interface NormalizedItem extends RawItem {
  canonicalUrl: string;
  contentHash: string;
  keywordHits: string[];
  /** ISO 8601 UTC timestamp. */
  fetchedAt: string;
}

/**
 * Canonicalize item URL by stripping tracking params (`utm_*`, `hl`, `authuser`) and noisy fragments
 * while preserving meaningful section anchors.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 6 - `normalize.ts`): Implement URL canonicalization.
 */
export function canonicalizeUrl(_rawUrl: string): string {
  throw new Error('Not implemented');
}

/**
 * Normalize a RawItem, compute sha256(canonicalUrl + normalizedBody), and tag keyword hits.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 6 - `normalize.ts` & Section 7 - Phase 0):
 * - Canonicalize URL, compute `contentHash` for dedup, match `keywords.yaml` include/exclude rules.
 */
export async function normalizeItem(
  _item: RawItem,
  _keywords: KeywordsConfig,
): Promise<NormalizedItem> {
  throw new Error('Not implemented');
}
