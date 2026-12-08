import { getSourcesConfig, type KeywordsConfig, type SourceConfig } from '../config';
import type { Env } from '../env';
import {
  buildTriagePrompt,
  callStructuredLlm,
  getTriageModel,
  triageOutputSchema,
  type GeminiThinkingLevel,
  type StructuredLlmOptions,
} from '../llm';
import type { NormalizedItem } from './normalize';

export interface TriageResult {
  relevant: boolean;
  reason: string;
}

export type TriageSourceMetadata = Pick<SourceConfig, 'id' | 'name' | 'platform' | 'trust' | 'url'>;

export interface TriageItemOptions {
  source?: TriageSourceMetadata;
  llmOptions?: StructuredLlmOptions;
}

export interface KeywordRuleEvaluation {
  passed: boolean;
  matchedInclude: string[];
  matchedExclude: string[];
  reason: string | null;
}

function escapeRegExp(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesExcludeTerm(text: string, rawTerm: string): boolean {
  const term = rawTerm.trim();
  if (term.length === 0) {
    return false;
  }
  // Use ASCII alphanumeric boundary so terms like "job" do not falsely exclude "JobScheduler".
  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegExp(term)}(?![a-z0-9])`, 'i');
  return pattern.test(text);
}

function matchesIncludeTerm(lowerText: string, rawTerm: string): boolean {
  const term = rawTerm.trim().toLowerCase();
  return term.length > 0 && lowerText.includes(term);
}

export interface KeywordRuleOptions {
  /**
   * True when `html_diff` detected an actual modification (`diff_before` non-empty) on a monitored
   * policy page, so edits (e.g. Xcode/SDK minimum version bumps) reach LLM triage even without
   * literal `keywords.yaml` include hits.
   */
  hasDiffBefore?: boolean;
}

/**
 * Deterministic rule-first filter evaluated directly on item `title + body` against
 * `config/keywords.yaml` (never blindly trusting Crawler's `items.keyword_hits`).
 */
export function evaluateKeywordRules(
  title: string | null,
  body: string | null,
  keywords: KeywordsConfig,
  options: KeywordRuleOptions = {},
): KeywordRuleEvaluation {
  const trimmedBody = (body ?? '').trim();
  if (trimmedBody.length === 0) {
    return {
      passed: false,
      matchedInclude: [],
      matchedExclude: [],
      reason: 'Item body is empty',
    };
  }

  const combinedText = `${(title ?? '').trim()}\n${trimmedBody}`;
  const lowerCombined = combinedText.toLowerCase();

  const matchedExclude = keywords.exclude.filter((term) => matchesExcludeTerm(combinedText, term));
  if (matchedExclude.length > 0) {
    return {
      passed: false,
      matchedInclude: [],
      matchedExclude,
      reason: `Excluded by keyword rule: ${matchedExclude.join(', ')}`,
    };
  }

  const matchedInclude = keywords.include.filter((term) => matchesIncludeTerm(lowerCombined, term));
  if (keywords.include.length > 0 && matchedInclude.length === 0 && !options.hasDiffBefore) {
    return {
      passed: false,
      matchedInclude: [],
      matchedExclude: [],
      reason: 'No include keywords matched',
    };
  }

  return {
    passed: true,
    matchedInclude,
    matchedExclude: [],
    reason: null,
  };
}

function resolveTriageSource(
  item: NormalizedItem,
  explicit?: TriageSourceMetadata,
): TriageSourceMetadata {
  if (explicit) {
    return explicit;
  }
  const fromConfig = getSourcesConfig().find((source) => source.id === item.sourceId);
  if (fromConfig) {
    return {
      id: fromConfig.id,
      name: fromConfig.name,
      platform: fromConfig.platform,
      trust: fromConfig.trust,
      url: fromConfig.url,
    };
  }
  return {
    id: item.sourceId,
    name: item.sourceId,
    platform: 'both',
    trust: 'community',
    url: item.canonicalUrl || item.url,
  };
}

function resolveTriageThinkingLevel(model: string): GeminiThinkingLevel | undefined {
  // Gemini 4 models and gemini-3.8-flash do not support `minimal`; use `low` if overridden.
  if (model.startsWith('gemini-4') || model === 'gemini-3.8-flash') {
    return 'low';
  }
  return 'minimal';
}

/**
 * Rule-first + fast-LLM triage (Phase 1):
 * 1. Immediately rejects empty bodies, `exclude` matches, and items with zero `include` matches (0 LLM calls).
 * 2. Sends keyword-matched items to the fast Gemini model (`gemini-3.5-flash-lite`) for structured `{ relevant, reason }`.
 */
export async function triageItem(
  item: NormalizedItem,
  keywords: KeywordsConfig,
  env: Env,
  options: TriageItemOptions = {},
): Promise<TriageResult> {
  const hasDiffBefore = Boolean(item.diffBefore && item.diffBefore.trim().length > 0);
  const ruleEval = evaluateKeywordRules(item.title, item.body, keywords, { hasDiffBefore });
  if (!ruleEval.passed) {
    return {
      relevant: false,
      reason: ruleEval.reason ?? 'Filtered out by keyword rules',
    };
  }

  const source = resolveTriageSource(item, options.source);
  const model = getTriageModel(env);
  const prompt = buildTriagePrompt({
    sourceId: source.id,
    sourceName: source.name,
    platform: source.platform,
    trust: source.trust,
    url: item.canonicalUrl || item.url,
    title: item.title,
    body: item.body,
    diffBefore: item.diffBefore ?? null,
    publishedAt: item.publishedAt ?? null,
    keywordHits: ruleEval.matchedInclude,
  });

  const output = await callStructuredLlm(
    {
      model,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      schema: triageOutputSchema,
      maxOutputTokens: 256,
      thinkingLevel: resolveTriageThinkingLevel(model),
      sourceId: source.id,
      step: 'triage.llm',
    },
    env,
    options.llmOptions,
  );

  return {
    relevant: output.relevant,
    reason: output.reason,
  };
}
