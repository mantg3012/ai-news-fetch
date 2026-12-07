import type { CollectResult, Collector, Env, SourceConfig } from './types';

/**
 * Reddit community collector (Phase 2).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 4 & Section 8 - Phase 2: Nguồn cộng đồng):
 * - Authenticate with Reddit Data API via OAuth (`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`).
 * - Collect summaries and links from configured subreddits (r/androiddev, r/iOSProgramming, r/AppDevelopers).
 */
export class RedditCollector implements Collector {
  async collect(_source: SourceConfig, _env: Env): Promise<CollectResult> {
    throw new Error('Not implemented');
  }
}

export const redditCollector: Collector = new RedditCollector();
