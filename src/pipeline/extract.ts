import { logJson } from '../api/http';
import type { SourceConfig, SourcePlatform } from '../config';
import type { EventType, ExtractedAffects } from '../contracts/api';
import type { Env } from '../env';
import {
  buildExtractPrompt,
  callStructuredLlm,
  extractOutputSchema,
  getExtractFallbackModels,
  getExtractModel,
  LlmError,
  type ExtractOutput,
  type GeminiThinkingLevel,
  type StructuredLlmOptions,
} from '../llm';
import type { NormalizedItem } from './normalize';

export type { EventType, ExtractedAffects } from '../contracts/api';

/**
 * Maximum confidence allowed when the LLM's `evidence_quote` cannot be verified
 * against the normalized original item text (see `technical-debt-be-classify.md` Section 4).
 */
export const EVIDENCE_MISMATCH_CONFIDENCE_CAP = 0.4;

/**
 * Tight per-tier timeouts when a fallback chain is configured, preventing Free Tier
 * 503/stall spikes on higher tiers from exhausting Cloudflare Worker request budgets.
 */
export const EXTRACT_FAILOVER_TIMEOUT_MS = 12_000;
export const EXTRACT_FINAL_FALLBACK_TIMEOUT_MS = 15_000;

export interface ExtractedPolicy {
  type: EventType;
  platform: SourcePlatform;
  regions: string[];
  /** Forced to null when source trust is not `official`. */
  effective_date: string | null;
  affects: ExtractedAffects;
  title_vi: string;
  summary_vi: string;
  evidence_quote: string;
  confidence: number;
}

export type ExtractSourceMetadata = Pick<
  SourceConfig,
  'id' | 'name' | 'platform' | 'trust' | 'url'
>;

export interface ExtractPolicyOptions {
  llmOptions?: StructuredLlmOptions;
}

/**
 * Normalizes text for deterministic verbatim `evidence_quote` verification:
 * - Unicode NFC normalization
 * - Smart quotes/apostrophes -> ASCII straight quotes
 * - Typographic dashes -> ASCII hyphen
 * - Collapsed whitespace and case-insensitive lowercasing
 */
export function normalizeForQuoteMatch(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B`]/g, "'")
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Verifies that `evidenceQuote` appears verbatim (modulo Unicode/quote/whitespace normalization)
 * inside the source item's body (or title + body).
 */
export function verifyEvidenceQuote(
  evidenceQuote: string,
  body: string | null,
  title: string | null,
): boolean {
  const normalizedQuote = normalizeForQuoteMatch(evidenceQuote);
  if (normalizedQuote.length === 0) {
    return false;
  }

  const normalizedBody = normalizeForQuoteMatch(body ?? '');
  if (normalizedBody.includes(normalizedQuote)) {
    return true;
  }

  const normalizedCombined = normalizeForQuoteMatch(`${title ?? ''} ${body ?? ''}`);
  return normalizedCombined.includes(normalizedQuote);
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = raw.trim();
    if (cleaned.length === 0) {
      continue;
    }
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function resolveExtractThinkingLevel(_model: string): GeminiThinkingLevel {
  // `low` is supported across Gemini 4 (`gemini-4-hydrogen`), `gemini-3.8-flash`, and
  // `gemini-3.5-flash-lite`, balancing verbatim quote accuracy with low Worker latency.
  return 'low';
}

function resolveExtractModelChain(env: Env): string[] {
  const primaryModel = getExtractModel(env);
  const chain: string[] = [primaryModel];
  for (const fallbackModel of getExtractFallbackModels(env)) {
    if (!chain.includes(fallbackModel)) {
      chain.push(fallbackModel);
    }
  }
  return chain;
}

/**
 * Structured policy extraction using Gemini (`gemini-4-hydrogen` with automatic transient-error
 * fallback chain, e.g. `gemini-3.8-flash` -> `gemini-3.5-flash-lite`) + Zod validation
 * and mandatory deterministic guardrails:
 * 1. Official = Truth: hard-forces `effective_date = null` whenever `source.trust !== 'official'`.
 * 2. Verbatim evidence check: verifies `evidence_quote` against normalized original text and
 *    caps `confidence <= 0.4` if not found.
 */
export async function extractPolicy(
  item: NormalizedItem,
  source: ExtractSourceMetadata,
  env: Env,
  options: ExtractPolicyOptions = {},
): Promise<ExtractedPolicy> {
  const modelChain = resolveExtractModelChain(env);
  const hasFallbackChain = modelChain.length > 1;
  const prompt = buildExtractPrompt({
    sourceId: source.id,
    sourceName: source.name,
    platform: source.platform,
    trust: source.trust,
    url: item.canonicalUrl || item.url,
    title: item.title,
    body: item.body,
    diffBefore: item.diffBefore ?? null,
    publishedAt: item.publishedAt ?? null,
  });

  let raw: ExtractOutput | undefined;
  for (let tierIndex = 0; tierIndex < modelChain.length; tierIndex += 1) {
    const model = modelChain[tierIndex];
    if (!model) {
      continue;
    }
    const nextModel = modelChain[tierIndex + 1];
    const hasNextFallback = nextModel !== undefined;

    // When another fallback tier is ready, fail over immediately on transient errors/timeouts
    // (`maxRetries: 0`, `12s` timeout) so a single batch stays fast within Workers Free limits.
    const tierLlmOptions: StructuredLlmOptions = hasFallbackChain
      ? {
          ...options.llmOptions,
          maxRetries: options.llmOptions?.maxRetries ?? (hasNextFallback ? 0 : 1),
          timeoutMs:
            options.llmOptions?.timeoutMs ??
            (hasNextFallback ? EXTRACT_FAILOVER_TIMEOUT_MS : EXTRACT_FINAL_FALLBACK_TIMEOUT_MS),
        }
      : (options.llmOptions ?? {});

    try {
      raw = await callStructuredLlm(
        {
          model,
          systemPrompt: prompt.systemPrompt,
          userPrompt: prompt.userPrompt,
          schema: extractOutputSchema,
          maxOutputTokens: 2_048,
          thinkingLevel: resolveExtractThinkingLevel(model),
          sourceId: source.id,
          step: tierIndex === 0 ? 'extract.llm' : 'extract.llm.fallback',
        },
        env,
        tierLlmOptions,
      );
      break;
    } catch (error: unknown) {
      const shouldFallback = hasNextFallback && error instanceof LlmError && error.retryable;
      if (!shouldFallback) {
        throw error;
      }

      logJson({
        level: 'warn',
        sourceId: source.id,
        step: 'extract.fallback',
        msg: 'Extract model failed with transient error; falling back to next model tier',
        meta: {
          failedModel: model,
          nextModel,
          tierIndex,
          code: error.code,
          status: error.status,
        },
      });
    }
  }

  if (raw === undefined) {
    throw new LlmError({
      code: 'NETWORK_ERROR',
      message: 'Extract model chain produced no output',
      retryable: true,
    });
  }

  // Guardrail #1: Official = Truth, Community = Signal.
  const effectiveDate = source.trust === 'official' ? raw.effective_date : null;
  if (source.trust !== 'official' && raw.effective_date !== null) {
    logJson({
      level: 'warn',
      sourceId: source.id,
      step: 'extract.guardrail',
      msg: 'Cleared non-official effective_date from LLM output',
      meta: {
        trust: source.trust,
        droppedDate: raw.effective_date,
      },
    });
  }

  // Guardrail #2: Verify `evidence_quote` exists in original item text.
  const quoteVerified = verifyEvidenceQuote(raw.evidence_quote, item.body, item.title);
  let confidence = raw.confidence;
  if (!quoteVerified) {
    confidence = Math.min(raw.confidence, EVIDENCE_MISMATCH_CONFIDENCE_CAP);
    logJson({
      level: 'warn',
      sourceId: source.id,
      step: 'extract.guardrail',
      msg: 'evidence_quote did not match original item text; capped confidence',
      meta: {
        originalConfidence: raw.confidence,
        cappedConfidence: confidence,
      },
    });
  }

  return {
    type: raw.type,
    platform: raw.platform,
    regions: dedupeStrings(raw.regions),
    effective_date: effectiveDate,
    affects: {
      permissions: dedupeStrings(raw.affects.permissions),
      sdks: dedupeStrings(raw.affects.sdks),
      target_api: raw.affects.target_api,
      app_categories: dedupeStrings(raw.affects.app_categories),
      account_types: dedupeStrings(raw.affects.account_types),
    },
    title_vi: raw.title_vi,
    summary_vi: raw.summary_vi,
    evidence_quote: raw.evidence_quote,
    confidence,
  };
}
