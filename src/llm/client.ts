import type { z } from 'zod';
import type { Env } from '../env';

export interface StructuredLlmRequest<TSchema extends z.ZodType> {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  schema: TSchema;
}

/**
 * Claude API client with Zod-validated structured outputs (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 2 & Section 8 - Phase 1: AI):
 * - Call Anthropic Messages API using `env.ANTHROPIC_API_KEY`.
 * - Support small model for triage and larger model for policy extraction with structured output.
 */
export async function callStructuredLlm<TSchema extends z.ZodType>(
  _request: StructuredLlmRequest<TSchema>,
  _env: Env,
): Promise<z.infer<TSchema>> {
  throw new Error('Not implemented');
}
