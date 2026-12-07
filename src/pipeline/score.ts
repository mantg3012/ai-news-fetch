import type { ImpactLevel } from '../contracts/api';
import type { Env } from '../env';
import type { ExtractedPolicy } from './extract';

export type { ImpactLevel } from '../contracts/api';

export interface AppImpactAssessment {
  packageName: string;
  impact: ImpactLevel;
  reason: string;
  actionVi: string;
  dueDate: string | null;
}

export interface ScoreResult {
  severity: number;
  impacts: AppImpactAssessment[];
}

/**
 * Compare extracted policy against app profiles and compute severity score (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 1: Score):
 * - Cross-check `affects` against app profiles from `config/apps.yaml` / D1 `apps` table.
 * - Calculate severity (0..100) from `hasOfficial`, `corroboration`, days until `effective_date`, and impact.
 */
export async function scoreEvent(
  _extracted: ExtractedPolicy,
  _hasOfficial: boolean,
  _corroboration: number,
  _env: Env,
): Promise<ScoreResult> {
  throw new Error('Not implemented');
}
