import { logJson } from '../api/http';
import {
  getKeywordsConfig,
  getSourcesConfig,
  sourcePlatformSchema,
  sourceTrustSchema,
  type KeywordsConfig,
  type SourceConfig,
} from '../config';
import {
  DEFAULT_CLASSIFY_BATCH_SIZE,
  MAX_CLASSIFY_BATCH_SIZE,
  parseKeywordHits,
  type AppDto,
  type ClassifyBatchResponse,
  type ClassifyItemOutcome,
  type CrawlItemRow,
} from '../contracts';
import { RadarRepository, type UpsertEventInput } from '../db/repo';
import type { Env } from '../env';
import { LlmError, type StructuredLlmOptions } from '../llm';
import { extractPolicy, type ExtractSourceMetadata } from './extract';
import type { NormalizedItem } from './normalize';
import { deriveInitialEventStatus, scoreEvent } from './score';
import { triageItem } from './triage';

export type ClassifyBatchResult = ClassifyBatchResponse['data'];

export interface ClassifyBatchOptions {
  /** Optional explicit item IDs to classify (or re-classify), capped at `MAX_CLASSIFY_BATCH_SIZE`. */
  itemIds?: string[];
  /** Max number of items to classify per invocation (1..10, defaults to 5). */
  limit?: number;
  /** When true, runs triage/extract/score without writing any rows to D1. */
  dryRun?: boolean;
  /** Optional reference clock for deterministic deadline urgency scoring in tests. */
  now?: Date;
  /** Optional LLM transport/retry overrides (used for offline testing). */
  llmOptions?: StructuredLlmOptions;
}

export interface ClassifySingleItemContext {
  repo: RadarRepository;
  source: ExtractSourceMetadata;
  keywords: KeywordsConfig;
  apps: AppDto[];
  env: Env;
  dryRun: boolean;
  now: Date;
  llmOptions?: StructuredLlmOptions;
}

function clampBatchLimit(limit: number | undefined): number {
  const value = limit ?? DEFAULT_CLASSIFY_BATCH_SIZE;
  return Math.max(1, Math.min(MAX_CLASSIFY_BATCH_SIZE, Math.trunc(value)));
}

function toNormalizedItem(row: CrawlItemRow): NormalizedItem {
  return {
    sourceId: row.source_id,
    url: row.url,
    canonicalUrl: row.url,
    title: row.title,
    body: row.body ?? '',
    diffBefore: row.diff_before ?? undefined,
    author: row.author ?? undefined,
    publishedAt: row.published_at ?? undefined,
    contentHash: row.content_hash,
    keywordHits: parseKeywordHits(row.keyword_hits),
    fetchedAt: row.fetched_at,
  };
}

/**
 * Resolves a deterministic event ID for a classified item so re-runs and concurrent triggers
 * stay idempotent (`ON CONFLICT(id) DO UPDATE`).
 *
 * Designed as an isolated seam for Phase 2 `src/pipeline/cluster.ts` (Vectorize) to replace
 * with semantic similarity clustering without altering callers or Frontend APIs.
 */
export function resolveOrCreateEventId(item: CrawlItemRow): string {
  if (item.event_id && item.event_id.trim().length > 0) {
    return item.event_id;
  }
  const safeHash = item.content_hash.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  if (safeHash.length >= 6) {
    return `evt_${safeHash}`;
  }
  const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  return `evt_${safeId || crypto.randomUUID()}`;
}

async function resolveSourceMetadata(
  item: CrawlItemRow,
  repo: RadarRepository,
  configSourceMap: Map<string, SourceConfig>,
  cache: Map<string, ExtractSourceMetadata>,
): Promise<ExtractSourceMetadata> {
  const cached = cache.get(item.source_id);
  if (cached) {
    return cached;
  }

  const dbSource = await repo.getSourceById(item.source_id);
  if (dbSource) {
    const parsedPlatform = sourcePlatformSchema.safeParse(dbSource.platform);
    const parsedTrust = sourceTrustSchema.safeParse(dbSource.trust);
    const resolved: ExtractSourceMetadata = {
      id: dbSource.id,
      name: dbSource.name,
      platform: parsedPlatform.success ? parsedPlatform.data : 'both',
      trust: parsedTrust.success ? parsedTrust.data : 'community',
      url: dbSource.url,
    };
    cache.set(item.source_id, resolved);
    return resolved;
  }

  const fromConfig = configSourceMap.get(item.source_id);
  if (fromConfig) {
    const resolved: ExtractSourceMetadata = {
      id: fromConfig.id,
      name: fromConfig.name,
      platform: fromConfig.platform,
      trust: fromConfig.trust,
      url: fromConfig.url,
    };
    cache.set(item.source_id, resolved);
    return resolved;
  }

  // Safe fallback: unknown sources are always treated as non-official (`community`).
  const fallback: ExtractSourceMetadata = {
    id: item.source_id,
    name: item.source_id,
    platform: 'both',
    trust: 'community',
    url: item.url,
  };
  cache.set(item.source_id, fallback);
  return fallback;
}

/**
 * Classifies a single crawled item (`triage` -> `extract` -> `score` -> persist).
 * Decoupled from trigger source so Phase 2 Cloudflare Queues (`queue()`) can reuse it directly.
 */
export async function classifySingleItem(
  item: CrawlItemRow,
  ctx: ClassifySingleItemContext,
): Promise<ClassifyItemOutcome> {
  const normalized = toNormalizedItem(item);

  try {
    const triage = await triageItem(normalized, ctx.keywords, ctx.env, {
      source: ctx.source,
      llmOptions: ctx.llmOptions,
    });

    if (!triage.relevant) {
      if (!ctx.dryRun) {
        await ctx.repo.saveItemClassification(item.id, 'irrelevant', null, null);
      }
      return {
        itemId: item.id,
        sourceId: item.source_id,
        triageResult: 'irrelevant',
        reason: triage.reason,
        eventId: null,
        error: null,
      };
    }

    const extracted = await extractPolicy(normalized, ctx.source, ctx.env, {
      llmOptions: ctx.llmOptions,
    });

    const hasOfficial = ctx.source.trust === 'official';
    const corroboration = 1;
    const score = await scoreEvent(extracted, hasOfficial, corroboration, ctx.env, {
      apps: ctx.apps,
      now: ctx.now,
    });

    const directImpactCount = score.impacts.filter((impact) => impact.impact === 'direct').length;
    const status = deriveInitialEventStatus({
      hasOfficial,
      severity: score.severity,
      confidence: extracted.confidence,
      directImpactCount,
      corroboration,
    });

    const eventId = resolveOrCreateEventId(item);
    const eventInput: UpsertEventInput = {
      id: eventId,
      type: extracted.type,
      platform: extracted.platform,
      titleVi: extracted.title_vi,
      summaryVi: extracted.summary_vi,
      effectiveDate: hasOfficial ? extracted.effective_date : null,
      affects: extracted.affects,
      hasOfficial,
      corroboration,
      severity: score.severity,
      status,
      firstSeen: item.published_at ?? item.fetched_at,
      lastSeen: item.fetched_at,
    };

    if (!ctx.dryRun) {
      await ctx.repo.upsertEvent(eventInput);
      await ctx.repo.upsertEventImpacts(eventId, score.impacts);
      await ctx.repo.saveItemClassification(
        item.id,
        'relevant',
        JSON.stringify(extracted),
        eventId,
      );
    }

    return {
      itemId: item.id,
      sourceId: item.source_id,
      triageResult: 'relevant',
      reason: triage.reason,
      eventId,
      error: null,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const isTransientOrConfigError =
      error instanceof LlmError && (error.code === 'MISSING_API_KEY' || error.retryable);

    // Only mark `triage_result = 'error'` for permanent per-item failures (bad JSON/Zod/400).
    // Keep transient provider spikes (503/429/timeout/network) and missing API key as NULL
    // so healthy items automatically recover on the next scheduled or manual run.
    if (!ctx.dryRun && !isTransientOrConfigError) {
      await ctx.repo.saveItemClassification(item.id, 'error', null, null);
    }

    logJson({
      level: 'error',
      sourceId: item.source_id,
      step: 'classify.item',
      msg: `Failed to classify item ${item.id}: ${message}`,
      meta: {
        itemId: item.id,
        code: error instanceof LlmError ? error.code : 'UNKNOWN',
        markedErrorInDb: !ctx.dryRun && !isTransientOrConfigError,
      },
    });

    return {
      itemId: item.id,
      sourceId: item.source_id,
      triageResult: 'error',
      reason: null,
      eventId: null,
      error: message,
    };
  }
}

/**
 * Batch orchestrator classifying pending D1 items (`triage_result IS NULL`, or explicit `itemIds`)
 * within Cloudflare Workers subrequest limits (`limit <= MAX_CLASSIFY_BATCH_SIZE`).
 */
export async function classifyPendingItems(
  env: Env,
  options: ClassifyBatchOptions = {},
): Promise<ClassifyBatchResult> {
  const repo = new RadarRepository(env.DB);
  const dryRun = options.dryRun ?? false;
  const effectiveLimit = clampBatchLimit(options.limit);
  const now = options.now ?? new Date();
  const explicitIds =
    options.itemIds && options.itemIds.length > 0
      ? options.itemIds.slice(0, MAX_CLASSIFY_BATCH_SIZE)
      : undefined;

  const [pendingItems, apps] = await Promise.all([
    repo.listPendingItemsForClassify(effectiveLimit, explicitIds),
    repo.listApps(),
  ]);

  const keywords = getKeywordsConfig();
  const configSourceMap = new Map<string, SourceConfig>(
    getSourcesConfig().map((source) => [source.id, source]),
  );
  const sourceCache = new Map<string, ExtractSourceMetadata>();

  const results: ClassifyItemOutcome[] = [];
  let relevant = 0;
  let irrelevant = 0;
  let failed = 0;

  for (const item of pendingItems) {
    const source = await resolveSourceMetadata(item, repo, configSourceMap, sourceCache);
    const outcome = await classifySingleItem(item, {
      repo,
      source,
      keywords,
      apps,
      env,
      dryRun,
      now,
      llmOptions: options.llmOptions,
    });

    results.push(outcome);
    if (outcome.triageResult === 'relevant') {
      relevant += 1;
    } else if (outcome.triageResult === 'irrelevant') {
      irrelevant += 1;
    } else {
      failed += 1;
    }
  }

  const remaining = await repo.countPendingItems();

  logJson({
    level: 'info',
    sourceId: null,
    step: 'classify.batch',
    msg: 'Classification batch finished',
    meta: {
      processed: results.length,
      relevant,
      irrelevant,
      failed,
      remaining,
      dryRun,
    },
  });

  return {
    processed: results.length,
    relevant,
    irrelevant,
    failed,
    remaining,
    dryRun,
    results,
  };
}
