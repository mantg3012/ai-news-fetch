import type { CollectResult, Collector, Env, SourceConfig } from './types';

/**
 * Developer forum collector (Phase 2).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 4 & Section 8 - Phase 2: Nguồn cộng đồng):
 * - Low-frequency scraping for Google Play Developer Community and Apple Developer Forums.
 * - Respect robots.txt and avoid concurrent requests to the same domain.
 */
export class ForumCollector implements Collector {
  async collect(_source: SourceConfig, _env: Env): Promise<CollectResult> {
    throw new Error('Not implemented');
  }
}

export const forumCollector: Collector = new ForumCollector();
