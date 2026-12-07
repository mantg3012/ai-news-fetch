import type { ExtractedPolicy } from '../../pipeline/extract';
import type { ScoreResult } from '../../pipeline/score';
import type { LarkInteractiveCard } from './client';

/**
 * Build an immediate-alert Lark interactive card with action buttons
 * ("Đã xem" / "Tạo task" / "Không liên quan") (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1: Cảnh báo tức thì):
 * - Format affected apps, severity, evidence URLs, effective_date (official only),
 *   and interactive action buttons wired to `callback.ts`.
 */
export function buildAlertCard(
  _eventId: string,
  _extracted: ExtractedPolicy,
  _score: ScoreResult,
  _evidenceUrls: string[],
): LarkInteractiveCard {
  throw new Error('Not implemented');
}
