import type { z } from 'zod';
import type { Env } from '../env';

export interface StructuredLlmRequest<TSchema extends z.ZodType> {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  schema: TSchema;
}

/**
 * Google Gemini API client with Zod-validated structured outputs (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 2 & Section 8 - Phase 1: AI — PM locked in Gemini):
 * - Call Google Gemini Interactions API (`v1`) using `env.GEMINI_API_KEY`.
 * - Support fast/low-cost model (`gemini-3.5-flash-lite`) for triage and balanced model
 *   (`gemini-4-hydrogen`) for structured policy extraction validated with Zod.
 */
export async function callStructuredLlm<TSchema extends z.ZodType>(
  _request: StructuredLlmRequest<TSchema>,
  _env: Env,
): Promise<z.infer<TSchema>> {
  throw new Error('Not implemented');
}
