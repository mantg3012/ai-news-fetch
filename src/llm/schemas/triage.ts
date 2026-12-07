import { z } from 'zod';

/**
 * Structured output schema for the fast triage LLM call (`gemini-3.5-flash-lite`).
 */
export const triageOutputSchema = z.object({
  relevant: z
    .boolean()
    .describe(
      'True if the item reports a Google Play or Apple App Store policy change, compliance deadline, API/targetSdk mandate, enforcement wave, mass removal, or breaking store requirement. False for tutorials, UI tips, marketing posts, job listings, or unrelated news.',
    ),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe('Concise one-sentence explanation for the relevance decision.'),
});

export type TriageOutput = z.infer<typeof triageOutputSchema>;
