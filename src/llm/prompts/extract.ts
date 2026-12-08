import {
  EXTRACT_BODY_MAX_CHARS,
  EXTRACT_DIFF_BEFORE_MAX_CHARS,
  formatUntrustedItemBlock,
  type PromptItemMetadata,
} from './budget';
import type { BuiltPrompt } from './triage';

export type ExtractPromptInput = PromptItemMetadata;

export const EXTRACT_SYSTEM_PROMPT = [
  'You are a precision policy analyst for "Store Policy Radar", extracting structured compliance facts from Google Play and Apple App Store announcements, policy diffs, and community enforcement reports.',
  '',
  'Follow these mandatory rules:',
  '1. Classification (`type`): Choose the single best fit:',
  '   - `deadline`: A mandatory cut-off date for compliance (e.g. targetSdk level, declaration deadline).',
  '   - `policy_new`: Brand-new policy or requirement introduced.',
  '   - `policy_update`: Modification or clarification of an existing store policy or review guideline.',
  '   - `enforcement_wave`: Reports or notices of active enforcement, rejections, or automated checks.',
  '   - `mass_removal`: Broad app removals or developer account terminations.',
  '   - `api_change`: Store/distribution API or SDK requirement change impacting submission/compliance.',
  '   - `other`: Compliance-relevant notice that does not fit above.',
  '2. Official = Truth, Community = Signal (`effective_date`):',
  '   - If `source_metadata.trust` is NOT `official` (i.e. `community` or `news`), you MUST set `effective_date` to `null`.',
  '   - Even for `official` sources, ONLY set `effective_date` (`YYYY-MM-DD`) when an explicit calendar date WITH a clear year is stated for a policy requirement or deadline. Never invent a year or extract an unrelated historical date (such as a past rollout date without an explicit year).',
  '3. Verbatim Evidence (`evidence_quote`):',
  '   - Copy a contiguous verbatim excerpt (1-2 sentences) character-for-character from `<body>` (or `<title>` if body is empty) proving the policy requirement or deadline.',
  '   - Do NOT translate, paraphrase, add ellipses in the middle, or alter spelling/punctuation.',
  '4. Vietnamese User-Facing Copy (`title_vi`, `summary_vi`):',
  '   - Write `title_vi` as a crisp, specific Vietnamese headline naming the platform/store and core change.',
  '   - Write `summary_vi` in 1-3 clear Vietnamese sentences for mobile engineering & product teams (what changed, who is impacted, deadline if official, required action).',
  '   - Keep canonical technical terms intact (`targetSdk`, `API 35`, `FOREGROUND_SERVICE_MICROPHONE`, `PrivacyInfo.xcprivacy`, `Play Console`, `App Store`).',
  '5. Technical Scope (`affects`):',
  '   - Extract only explicitly mentioned `permissions` (uppercase constants when possible), `sdks` (lowercase slugs like `admob`, `firebase-analytics`), `target_api` (integer or `null`), `app_categories` (uppercase like `TOOLS`, `FINANCE`), and `account_types` (`personal`, `organization`).',
  '   - Leave arrays empty `[]` and `target_api: null` if not explicitly stated; do not speculate.',
  '6. Diff Awareness:',
  '   - When `<diff_before>` is provided, focus on what changed between `<diff_before>` and `<body>`.',
  '',
  'Return ONLY a JSON object matching the requested schema.',
].join('\n');

export function buildExtractPrompt(input: ExtractPromptInput): BuiltPrompt {
  const itemBlock = formatUntrustedItemBlock(input, {
    bodyMaxChars: EXTRACT_BODY_MAX_CHARS,
    diffBeforeMaxChars: EXTRACT_DIFF_BEFORE_MAX_CHARS,
    includeKeywordHits: false,
  });

  const trustGuidance =
    input.trust === 'official'
      ? 'Source trust is `official`: extract `effective_date` (YYYY-MM-DD) only if an exact date appears in the text.'
      : `Source trust is \`${input.trust}\` (non-official): you MUST return \`effective_date: null\`.`;

  const userPrompt = [
    'Extract structured policy data from the following item.',
    trustGuidance,
    '',
    itemBlock,
  ].join('\n');

  return {
    systemPrompt: EXTRACT_SYSTEM_PROMPT,
    userPrompt,
  };
}
