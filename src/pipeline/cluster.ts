import { logJson } from '../api/http';
import type { SourcePlatform } from '../config';
import { parseKeywordHits, type DetectWavesResponse, type DetectedWaveDto } from '../contracts';
import {
  RadarRepository,
  type CommunityWaveCandidateRow,
  type ExistingWaveEventRef,
  type UpsertEventInput,
} from '../db/repo';
import type { Env } from '../env';
import {
  buildCommunityWavePrompt,
  callStructuredLlm,
  communityWavesOutputSchema,
  getExtractFallbackModels,
  getExtractModel,
  LlmError,
  type CommunityWavesOutput,
  type StructuredLlmOptions,
} from '../llm';
import {
  EXTRACT_FAILOVER_TIMEOUT_MS,
  EXTRACT_FINAL_FALLBACK_TIMEOUT_MS,
  type ExtractedPolicy,
} from './extract';
import type { NormalizedItem } from './normalize';
import { deriveInitialEventStatus, scoreEvent } from './score';

export const DEFAULT_WAVE_WINDOW_DAYS = 7;
export const DEFAULT_WAVE_MIN_CLUSTER_SIZE = 2;
export const EXISTING_WAVE_LOOKBACK_DAYS = 14;
export const MAX_WAVE_CANDIDATES = 60;

export interface ClusterMatch {
  eventId: string | null;
  isNewEvent: boolean;
}

export interface DetectCommunityWavesOptions {
  /** Number of days back to scan unassigned community items (default 7). */
  windowDays?: number;
  /** Minimum distinct community items required to form a brand-new wave (default 2). */
  minClusterSize?: number;
  /** When true, runs LLM wave detection without persisting events or linking items in D1. */
  dryRun?: boolean;
  /** Optional reference clock for deterministic window calculations in tests. */
  now?: Date;
  /** Optional LLM transport/retry overrides (used for offline testing). */
  llmOptions?: StructuredLlmOptions;
}

export type DetectWavesResult = DetectWavesResponse['data'];

function resolveModelChain(env: Env): string[] {
  const primary = getExtractModel(env);
  const chain: string[] = [primary];
  for (const fallback of getExtractFallbackModels(env)) {
    if (!chain.includes(fallback)) {
      chain.push(fallback);
    }
  }
  return chain;
}

function normalizeWaveSlug(rawSlug: string): string {
  return rawSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function buildWaveEventId(platform: SourcePlatform, slug: string): string {
  return `evt_wave_${platform}_${slug}`;
}

function inferPlatformForBothItem(item: CommunityWaveCandidateRow): SourcePlatform {
  const text = `${item.title ?? ''} ${item.body ?? ''}`.toLowerCase();
  const hasAndroid =
    /\b(google play|play store|play console|android|targetsdk|play protect|dda)\b/i.test(text);
  const hasIos = /\b(app store|app review|apple|ios|xcode|testflight|itms-|guideline)\b/i.test(
    text,
  );
  if (hasAndroid && !hasIos) {
    return 'android';
  }
  if (hasIos && !hasAndroid) {
    return 'ios';
  }
  return 'both';
}

function groupCandidatesByPlatform(
  candidates: CommunityWaveCandidateRow[],
): Map<SourcePlatform, CommunityWaveCandidateRow[]> {
  const buckets = new Map<SourcePlatform, CommunityWaveCandidateRow[]>();
  for (const item of candidates) {
    const targetPlatform =
      item.source_platform === 'both' ? inferPlatformForBothItem(item) : item.source_platform;
    const list = buckets.get(targetPlatform);
    if (list) {
      list.push(item);
    } else {
      buckets.set(targetPlatform, [item]);
    }
  }
  return buckets;
}

function buildItemEvidenceQuote(item: CommunityWaveCandidateRow): string {
  const rawBody = (item.body ?? '').replace(/\s+/g, ' ').trim();
  if (rawBody.length > 0) {
    return rawBody.length > 280 ? `${rawBody.slice(0, 277)}...` : rawBody;
  }
  return (item.title ?? item.url).trim();
}

async function callWaveDetectorLlm(
  platform: SourcePlatform,
  candidates: CommunityWaveCandidateRow[],
  existingWaves: ExistingWaveEventRef[],
  minClusterSize: number,
  env: Env,
  llmOptions?: StructuredLlmOptions,
): Promise<CommunityWavesOutput> {
  const prompt = buildCommunityWavePrompt({
    platform,
    minClusterSize,
    candidates: candidates.map((item) => ({
      id: item.id,
      sourceId: item.source_id,
      sourceName: item.source_name,
      title: item.title,
      body: item.body,
      keywordHits: parseKeywordHits(item.keyword_hits),
      fetchedAt: item.fetched_at,
    })),
    existingWaves: existingWaves.map((wave) => ({
      slug: wave.slug,
      titleVi: wave.titleVi,
      summaryVi: wave.summaryVi,
    })),
  });

  const modelChain = resolveModelChain(env);
  const hasFallbackChain = modelChain.length > 1;

  for (let tierIndex = 0; tierIndex < modelChain.length; tierIndex += 1) {
    const model = modelChain[tierIndex];
    if (!model) {
      continue;
    }
    const nextModel = modelChain[tierIndex + 1];
    const hasNextFallback = nextModel !== undefined;

    const tierLlmOptions: StructuredLlmOptions = hasFallbackChain
      ? {
          ...llmOptions,
          maxRetries: llmOptions?.maxRetries ?? (hasNextFallback ? 0 : 1),
          timeoutMs:
            llmOptions?.timeoutMs ??
            (hasNextFallback ? EXTRACT_FAILOVER_TIMEOUT_MS : EXTRACT_FINAL_FALLBACK_TIMEOUT_MS),
        }
      : (llmOptions ?? {});

    try {
      return await callStructuredLlm(
        {
          model,
          systemPrompt: prompt.systemPrompt,
          userPrompt: prompt.userPrompt,
          schema: communityWavesOutputSchema,
          maxOutputTokens: 4_096,
          thinkingLevel: 'low',
          sourceId: null,
          step: tierIndex === 0 ? 'cluster.waves.llm' : 'cluster.waves.llm.fallback',
        },
        env,
        tierLlmOptions,
      );
    } catch (error: unknown) {
      const shouldFallback = hasNextFallback && error instanceof LlmError && error.retryable;
      if (!shouldFallback) {
        throw error;
      }

      logJson({
        level: 'warn',
        sourceId: null,
        step: 'cluster.waves.fallback',
        msg: 'Wave detector model failed with transient error; falling back to next tier',
        meta: {
          platform,
          failedModel: model,
          nextModel,
          code: error.code,
          status: error.status,
        },
      });
    }
  }

  throw new LlmError({
    code: 'NETWORK_ERROR',
    message: 'Wave detector model chain produced no output',
    retryable: true,
  });
}

/**
 * Community Wave Detector (Free Tier batch LLM clustering on D1):
 * Scans recent unassigned `community` items with compliance keyword hits, groups by platform,
 * calls Gemini once per active platform bucket to detect recurring enforcement/review waves,
 * and persists/updates idempotent `evt_wave_<platform>_<slug>` events with strict guardrails:
 * - `hasOfficial = false`, `effectiveDate = null`, `dueDate = null` (Official = Truth, Community = Signal).
 * - Brand-new waves require `>= minClusterSize` distinct real `item_ids` from the candidate pool.
 * - Existing open waves from the last 14 days can absorb `>= 1` newly reported matching items.
 */
export async function detectCommunityWaves(
  env: Env,
  options: DetectCommunityWavesOptions = {},
): Promise<DetectWavesResult> {
  const windowDays = Math.max(
    1,
    Math.min(30, Math.trunc(options.windowDays ?? DEFAULT_WAVE_WINDOW_DAYS)),
  );
  const minClusterSize = Math.max(
    2,
    Math.min(10, Math.trunc(options.minClusterSize ?? DEFAULT_WAVE_MIN_CLUSTER_SIZE)),
  );
  const dryRun = options.dryRun ?? false;
  const now = options.now ?? new Date();

  const repo = new RadarRepository(env.DB);
  const sinceIso = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1_000).toISOString();
  const existingSinceIso = new Date(
    now.getTime() - Math.max(windowDays, EXISTING_WAVE_LOOKBACK_DAYS) * 24 * 60 * 60 * 1_000,
  ).toISOString();

  const [candidates, apps] = await Promise.all([
    repo.listCommunityWaveCandidates(sinceIso, MAX_WAVE_CANDIDATES),
    repo.listApps(),
  ]);

  if (candidates.length === 0) {
    return {
      scannedItems: 0,
      platformsAnalyzed: [],
      wavesDetected: 0,
      itemsLinked: 0,
      dryRun,
      waves: [],
    };
  }

  const buckets = groupCandidatesByPlatform(candidates);
  const platformsAnalyzed: SourcePlatform[] = [];
  const detectedWaves: DetectedWaveDto[] = [];
  let totalItemsLinked = 0;

  for (const [platform, platformItems] of buckets.entries()) {
    const existingWaves = await repo.listRecentWaveEvents(platform, existingSinceIso);
    const hasOpenExisting = existingWaves.length > 0;

    // Skip LLM call if neither enough items for a new wave nor an open wave to attach to.
    if (platformItems.length < minClusterSize && !hasOpenExisting) {
      continue;
    }

    platformsAnalyzed.push(platform);
    const output = await callWaveDetectorLlm(
      platform,
      platformItems,
      existingWaves,
      minClusterSize,
      env,
      options.llmOptions,
    );

    const itemById = new Map<string, CommunityWaveCandidateRow>(
      platformItems.map((item) => [item.id, item]),
    );
    const existingBySlug = new Map<string, ExistingWaveEventRef>(
      existingWaves.map((wave) => [wave.slug, wave]),
    );
    const assignedItemIds = new Set<string>();

    for (const rawWave of output.waves.slice(0, 10)) {
      const slug = normalizeWaveSlug(rawWave.slug);
      if (slug.length < 3) {
        continue;
      }

      const validItems: CommunityWaveCandidateRow[] = [];
      for (const rawId of rawWave.item_ids) {
        if (assignedItemIds.has(rawId)) {
          continue;
        }
        const matched = itemById.get(rawId);
        if (matched) {
          validItems.push(matched);
          assignedItemIds.add(rawId);
        }
      }

      const existingRef = existingBySlug.get(slug);
      const isExistingWave = existingRef !== undefined;
      if (validItems.length === 0) {
        continue;
      }
      if (!isExistingWave && validItems.length < minClusterSize) {
        for (const item of validItems) {
          assignedItemIds.delete(item.id);
        }
        continue;
      }

      const eventId = buildWaveEventId(platform, slug);
      const existingLinkedCount = existingRef ? existingRef.linkedItemCount : 0;
      const corroboration = existingLinkedCount + validItems.length;

      const syntheticExtracted: ExtractedPolicy = {
        type: rawWave.type,
        platform,
        regions: [],
        effective_date: null, // Hard guardrail: community signals never carry official deadlines.
        affects: rawWave.affects,
        title_vi: rawWave.title_vi,
        summary_vi: rawWave.summary_vi,
        evidence_quote: buildItemEvidenceQuote(validItems[0]!),
        confidence: rawWave.confidence,
      };

      const score = await scoreEvent(syntheticExtracted, false, corroboration, env, {
        apps,
        now,
      });
      const directImpactCount = score.impacts.filter((impact) => impact.impact === 'direct').length;
      const status = deriveInitialEventStatus({
        hasOfficial: false,
        severity: score.severity,
        confidence: rawWave.confidence,
        directImpactCount,
        corroboration,
      });

      const firstSeen = validItems.reduce((earliest, item) => {
        const ts = item.published_at ?? item.fetched_at;
        return ts < earliest ? ts : earliest;
      }, validItems[0]!.published_at ?? validItems[0]!.fetched_at);

      const lastSeen = validItems.reduce(
        (latest, item) => (item.fetched_at > latest ? item.fetched_at : latest),
        validItems[0]!.fetched_at,
      );

      if (!dryRun) {
        const eventInput: UpsertEventInput = {
          id: eventId,
          type: rawWave.type,
          platform,
          titleVi: rawWave.title_vi,
          summaryVi: rawWave.summary_vi,
          effectiveDate: null,
          affects: rawWave.affects,
          hasOfficial: false,
          corroboration,
          severity: score.severity,
          status,
          firstSeen,
          lastSeen,
        };
        await repo.upsertEvent(eventInput);
        await repo.upsertEventImpacts(eventId, score.impacts);

        for (const item of validItems) {
          const itemEvidence = JSON.stringify({
            evidence_quote: buildItemEvidenceQuote(item),
            confidence: rawWave.confidence,
          });
          await repo.saveItemClassification(item.id, 'relevant', itemEvidence, eventId);
        }
      }

      totalItemsLinked += validItems.length;
      detectedWaves.push({
        eventId,
        slug,
        platform,
        type: rawWave.type,
        titleVi: rawWave.title_vi,
        summaryVi: rawWave.summary_vi,
        corroboration,
        severity: score.severity,
        status,
        itemIds: validItems.map((item) => item.id),
        isNewEvent: !isExistingWave,
      });
    }
  }

  logJson({
    level: 'info',
    sourceId: null,
    step: 'cluster.waves',
    msg: 'Community wave detection finished',
    meta: {
      scannedItems: candidates.length,
      platformsAnalyzed,
      wavesDetected: detectedWaves.length,
      itemsLinked: totalItemsLinked,
      dryRun,
    },
  });

  return {
    scannedItems: candidates.length,
    platformsAnalyzed,
    wavesDetected: detectedWaves.length,
    itemsLinked: totalItemsLinked,
    dryRun,
    waves: detectedWaves,
  };
}

/**
 * Single-item semantic clustering seam (Phase 2 Vectorize).
 * Batch community wave clustering on Free Tier is handled by `detectCommunityWaves()`.
 */
export async function clusterItem(
  _item: NormalizedItem,
  _extracted: ExtractedPolicy,
  _env: Env,
): Promise<ClusterMatch> {
  return { eventId: null, isNewEvent: true };
}
