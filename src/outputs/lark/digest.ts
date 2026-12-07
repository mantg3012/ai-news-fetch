import type { Env } from '../../env';
import type { LarkInteractiveCard } from './client';

export interface DigestPreviewItem {
  id: string;
  sourceId: string;
  sourceName: string;
  platform: string;
  title: string;
  url: string;
  isUpdate: boolean;
  keywordHits: string[];
}

export interface DigestPreview {
  dateLabel: string;
  totalItems: number;
  displayedItems: number;
  truncatedCount: number;
  groups: Record<string, Record<string, DigestPreviewItem[]>>;
  card: LarkInteractiveCard;
}

/**
 * Build the daily digest payload from undigested D1 items without sending it.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Digest & Endpoint `/digest/preview`):
 * - Query items where `digested_at IS NULL`, group by platform -> source.
 * - Prioritize items with `keyword_hits`, cap card display at 25 items with "+N mục khác".
 * - Title: `Store Policy Radar · <dd/MM/yyyy>` (Asia/Ho_Chi_Minh); handle empty digest message.
 */
export async function buildDailyDigest(_env: Env, _now?: Date): Promise<DigestPreview> {
  throw new Error('Not implemented');
}

/**
 * Send the daily digest card to `LARK_CHAT_ID_DIGEST`, then mark `digested_at` and record `alerts`.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Digest): Implement daily digest delivery.
 */
export async function sendDailyDigest(_env: Env, _now?: Date): Promise<void> {
  throw new Error('Not implemented');
}
