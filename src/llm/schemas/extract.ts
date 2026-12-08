import { z } from 'zod';
import { sourcePlatformSchema } from '../../config';
import { eventTypeSchema, type ExtractedAffects } from '../../contracts/api';

/**
 * Described copy of `extractedAffectsSchema` for Gemini structured output guidance.
 * Type-checked against `ExtractedAffects` to guarantee contract compatibility.
 */
export const extractAffectsSchema = z.object({
  permissions: z
    .array(z.string().trim().min(1))
    .describe(
      'Specific Android/iOS permissions explicitly affected (e.g. FOREGROUND_SERVICE_MICROPHONE, RECORD_AUDIO, QUERY_ALL_PACKAGES). Empty array if none mentioned.',
    ),
  sdks: z
    .array(z.string().trim().min(1))
    .describe(
      'Affected third-party or platform SDK slugs in lowercase (e.g. admob, firebase-analytics, play-billing). Empty array if none mentioned.',
    ),
  target_api: z
    .number()
    .int()
    .nullable()
    .describe(
      'Required Android targetSdk / API level integer (e.g. 35) when explicitly mandated; otherwise null.',
    ),
  app_categories: z
    .array(z.string().trim().min(1))
    .describe(
      'Affected app categories in uppercase (e.g. TOOLS, FINANCE, HEALTH, KIDS) when explicitly scoped; empty array if general.',
    ),
  account_types: z
    .array(z.string().trim().min(1))
    .describe(
      'Affected developer account types (e.g. personal, organization) when explicitly mentioned; empty array otherwise.',
    ),
});

// Compile-time guard: ensure `extractAffectsSchema` stays identical to shared `ExtractedAffects`.
type AssertExactAffects =
  z.infer<typeof extractAffectsSchema> extends ExtractedAffects
    ? ExtractedAffects extends z.infer<typeof extractAffectsSchema>
      ? true
      : never
    : never;
const _assertExactAffects: AssertExactAffects = true;
void _assertExactAffects;

/**
 * Structured output schema for the policy extraction LLM call (`gemini-4-hydrogen`).
 * Downstream `src/pipeline/extract.ts` applies deterministic post-processing guardrails
 * (`effective_date = null` for non-official sources and `evidence_quote` verification).
 */
export const extractOutputSchema = z.object({
  type: eventTypeSchema.describe(
    'Category of policy event: policy_new, policy_update, deadline, enforcement_wave, mass_removal, api_change, or other.',
  ),
  platform: sourcePlatformSchema.describe(
    'Primary affected store platform: android, ios, or both.',
  ),
  regions: z
    .array(z.string().trim().min(1))
    .describe(
      'Affected country/region codes (e.g. EU, EEA, US, KR, JP, VN) if regionally scoped; empty array [] if global or unspecified.',
    ),
  effective_date: z.iso
    .date()
    .nullable()
    .describe(
      'Explicit enforcement or deadline date in YYYY-MM-DD format ONLY when stated by an official source. MUST be null for community/news sources or when no exact date is given.',
    ),
  affects: extractAffectsSchema.describe(
    'Structured technical scope affected by this policy item.',
  ),
  title_vi: z
    .string()
    .trim()
    .min(5)
    .max(300)
    .describe(
      'Concise Vietnamese headline (10-140 chars) naming the store/platform and the key policy change. Preserve technical terms like targetSdk, API 35, PrivacyInfo.xcprivacy.',
    ),
  summary_vi: z
    .string()
    .trim()
    .min(10)
    .max(2_000)
    .describe(
      'Clear 1-3 sentence Vietnamese summary for mobile app engineering/PM teams covering what changed, who is affected, deadline (if official), and required action.',
    ),
  evidence_quote: z
    .string()
    .trim()
    .min(5)
    .max(1_500)
    .describe(
      'Exact verbatim quote copied character-for-character from the provided item body (or title if body is absent) proving the change. Do NOT paraphrase, translate, or alter punctuation.',
    ),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe(
      'Extraction confidence score from 0.0 (uncertain/ambiguous) to 1.0 (clear official statement with explicit facts).',
    ),
});

export type ExtractOutput = z.infer<typeof extractOutputSchema>;
