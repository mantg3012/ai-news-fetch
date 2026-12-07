import type { Collector, Env, RawItem, SourceConfig } from './types';

/**
 * RSS 2.0 and Atom collector.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 6 - Collector `rss` & Section 7 - Phase 0):
 * - Fetch and parse RSS 2.0 / Atom feeds using `fast-xml-parser`.
 * - Deduplicate against existing `items` by `content_hash` (sha256 of url + title).
 * - On first run for a source, store items with `digested_at = fetched_at` to avoid spamming digest.
 */
export class RssCollector implements Collector {
  async collect(_source: SourceConfig, _env: Env): Promise<RawItem[]> {
    throw new Error('Not implemented');
  }
}

export const rssCollector: Collector = new RssCollector();
