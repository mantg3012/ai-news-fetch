import type { SourceConfig, SourcePlatform } from '../config';
import type { Env } from '../env';
import type { NormalizedItem } from './normalize';

export type EventType =
  | 'policy_new'
  | 'policy_update'
  | 'deadline'
  | 'enforcement_wave'
  | 'mass_removal'
  | 'api_change'
  | 'other';

export interface ExtractedAffects {
  permissions: string[];
  sdks: string[];
  target_api: number | null;
  app_categories: string[];
  account_types: string[];
}

export interface ExtractedPolicy {
  type: EventType;
  platform: SourcePlatform;
  regions: string[];
  /** Forced to null when source trust is not `official`. */
  effective_date: string | null;
  affects: ExtractedAffects;
  summary_vi: string;
  evidence_quote: string;
  confidence: number;
}

/**
 * Structured policy extraction using the larger Claude model + Zod validation (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1: Extract):
 * - Call Claude API with structured output schema and validate with Zod.
 * - Enforce `effective_date = null` for non-official sources (Section 1 principle #1).
 * - Verify `evidence_quote` is a substring of original body; downgrade confidence if not.
 */
export async function extractPolicy(
  _item: NormalizedItem,
  _source: SourceConfig,
  _env: Env,
): Promise<ExtractedPolicy> {
  throw new Error('Not implemented');
}
