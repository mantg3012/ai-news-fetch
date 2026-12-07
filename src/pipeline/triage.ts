import type { KeywordsConfig } from '../config';
import type { Env } from '../env';
import type { NormalizedItem } from './normalize';

export interface TriageResult {
  relevant: boolean;
  reason: string;
}

/**
 * Rule-first + small-LLM triage (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1: Triage):
 * - Immediately mark items without keyword matches as `irrelevant`.
 * - For keyword-matched items, call the fast Gemini model (`gemini-3.5-flash-lite`) for structured `{ relevant, reason }`.
 */
export async function triageItem(
  _item: NormalizedItem,
  _keywords: KeywordsConfig,
  _env: Env,
): Promise<TriageResult> {
  throw new Error('Not implemented');
}
