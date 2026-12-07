import { z } from 'zod';
import { sourceKindSchema, sourcePlatformSchema, sourceTrustSchema } from '../config';

/**
 * Input contract between Backend Crawler and Middle (AI Classify) layer.
 * Maps 1:1 to `sources` and `items` tables in `src/db/migrations/0001_init.sql`.
 */

export const triageStatusSchema = z.enum(['relevant', 'irrelevant', 'error']);
export type TriageStatus = z.infer<typeof triageStatusSchema>;

/**
 * Row shape written by Crawler / config sync into D1 `sources` table.
 */
export const crawlSourceRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  platform: sourcePlatformSchema,
  kind: sourceKindSchema,
  trust: sourceTrustSchema,
  url: z.url(),
  enabled: z.union([z.literal(0), z.literal(1)]),
  last_success_at: z.string().nullable(),
  last_error_at: z.string().nullable(),
  last_error: z.string().nullable(),
  consecutive_failures: z.number().int().min(0),
});
export type CrawlSourceRow = z.infer<typeof crawlSourceRowSchema>;

/**
 * Row shape written by Crawler into D1 `items` table.
 * Convention: newly crawled items awaiting classification MUST have `triage_result = null`.
 */
export const crawlItemRowSchema = z.object({
  id: z.string().min(1),
  source_id: z.string().min(1),
  url: z.url(),
  title: z.string().nullable(),
  body: z.string().nullable(),
  diff_before: z.string().nullable(),
  author: z.string().nullable(),
  published_at: z.string().nullable(),
  fetched_at: z.string().min(1),
  content_hash: z.string().min(1),
  keyword_hits: z.string().nullable(),
  triage_result: triageStatusSchema.nullable(),
  extracted_json: z.string().nullable(),
  event_id: z.string().nullable(),
  digested_at: z.string().nullable(),
});
export type CrawlItemRow = z.infer<typeof crawlItemRowSchema>;

/**
 * Input bundle passed from D1 repository into the classification pipeline for a single item.
 */
export const classifyInputItemSchema = z.object({
  item: crawlItemRowSchema,
  source: crawlSourceRowSchema.pick({
    id: true,
    name: true,
    platform: true,
    kind: true,
    trust: true,
    url: true,
  }),
});
export type ClassifyInputItem = z.infer<typeof classifyInputItemSchema>;

const keywordHitsArraySchema = z.array(z.string().min(1));

/**
 * Defensively parses `items.keyword_hits` JSON TEXT column written by Crawler.
 * Returns an empty array if null, invalid JSON, or not a string array.
 */
export function parseKeywordHits(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = keywordHitsArraySchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}
