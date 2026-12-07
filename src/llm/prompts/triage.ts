import { formatUntrustedItemBlock, TRIAGE_BODY_MAX_CHARS, type PromptItemMetadata } from './budget';

export type TriagePromptInput = PromptItemMetadata;

export interface BuiltPrompt {
  systemPrompt: string;
  userPrompt: string;
}

export const TRIAGE_SYSTEM_PROMPT = [
  'You are a strict relevance triage classifier for "Store Policy Radar", a monitoring system for mobile app teams shipping apps on Google Play and the Apple App Store.',
  '',
  'Mark `relevant: true` ONLY when the item reports at least one of:',
  '- New or updated Google Play / Apple App Store policies, App Review Guidelines, Play Console rules, or Data Safety / Privacy Manifest rules.',
  '- Compliance deadlines, targetSdk / API level mandates, SDK version / billing / account deletion / permission declaration requirements.',
  '- Enforcement waves, automated verification rollouts, mass app removals, account suspensions, or breaking store/distribution changes.',
  '',
  'Mark `relevant: false` for:',
  '- Developer tutorials, Jetpack Compose / SwiftUI UI tips, performance/animation guides, or sample code walkthroughs without compliance impact.',
  '- Consumer hardware announcements, marketing showcases, event recaps, job/hiring posts, or unrelated tech news.',
  '- Vague opinion pieces with no concrete store policy, enforcement, or compliance requirement.',
  '',
  'Return ONLY a JSON object matching the requested schema with `relevant` (boolean) and a concise 1-sentence `reason`.',
].join('\n');

export function buildTriagePrompt(input: TriagePromptInput): BuiltPrompt {
  const itemBlock = formatUntrustedItemBlock(input, {
    bodyMaxChars: TRIAGE_BODY_MAX_CHARS,
    diffBeforeMaxChars: 1_500,
    includeKeywordHits: true,
  });

  const userPrompt = [
    'Determine whether the following crawled item is relevant to Store Policy Radar.',
    '',
    itemBlock,
  ].join('\n');

  return {
    systemPrompt: TRIAGE_SYSTEM_PROMPT,
    userPrompt,
  };
}
