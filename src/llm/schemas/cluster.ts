import { z } from 'zod';
import { extractAffectsSchema } from './extract';

export const communityWaveTypeSchema = z.enum([
  'enforcement_wave',
  'mass_removal',
  'policy_update',
  'api_change',
  'other',
]);
export type CommunityWaveType = z.infer<typeof communityWaveTypeSchema>;

export const communityWaveClusterSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .describe(
      'Short lowercase ASCII kebab-case identifier (e.g. app-review-waiting-backlog, play-dda-11-4-terminations).',
    ),
  type: communityWaveTypeSchema.describe(
    'Wave category: enforcement_wave, mass_removal, policy_update, api_change, or other.',
  ),
  title_vi: z
    .string()
    .trim()
    .min(5)
    .max(300)
    .describe(
      'Concise Vietnamese headline framed as a community signal (e.g. "Cộng đồng App Store phản ánh...").',
    ),
  summary_vi: z
    .string()
    .trim()
    .min(10)
    .max(2_000)
    .describe('Clear 1-3 sentence Vietnamese summary of the recurring community issue.'),
  item_ids: z
    .array(z.string().trim().min(1))
    .describe('Exact item IDs from <candidate_items> belonging to this wave.'),
  affects: extractAffectsSchema.describe(
    'Explicitly mentioned permissions, SDKs, target_api, app_categories, or account_types.',
  ),
  confidence: z.number().min(0).max(1).describe('Cluster coherence confidence from 0.0 to 1.0.'),
});
export type CommunityWaveCluster = z.infer<typeof communityWaveClusterSchema>;

export const communityWavesOutputSchema = z.object({
  waves: z
    .array(communityWaveClusterSchema)
    .describe('Detected recurring community waves; empty array [] if none.'),
});
export type CommunityWavesOutput = z.infer<typeof communityWavesOutputSchema>;
