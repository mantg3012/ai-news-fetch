import type { SourceConfig } from '../config';
import type { Env } from '../env';

/**
 * Normalized raw output emitted by any collector before deduplication and persistence.
 * See IMPLEMENTATION_BRIEF.md Section 6.
 */
export interface RawItem {
  sourceId: string;
  /** Original URL, including anchor when representing a specific page section. */
  url: string;
  title: string | null;
  /** Plain text stripped of nav, footer, and scripts. */
  body: string;
  /** html_diff only: previous content of a modified section. */
  diffBefore?: string;
  author?: string;
  /** ISO 8601 UTC timestamp. */
  publishedAt?: string;
}

/**
 * Contract implemented by all source collectors (rss, html_diff, reddit, forum).
 * See IMPLEMENTATION_BRIEF.md Section 6.
 */
export interface CollectResult {
  items: RawItem[];
  /** Runs after `items` are stored (html_diff: write the new snapshot), so a failed insert keeps the old one. */
  commit?: () => Promise<void>;
}

export interface Collector {
  collect(source: SourceConfig, env: Env): Promise<CollectResult>;
}

export type { SourceConfig } from '../config';
export type { Env } from '../env';
