import {
  buildCorsHeaders,
  errorResponse,
  jsonResponse,
  logJson,
  verifyAdminToken,
} from '../api/http';
import { htmlDiffCollector } from '../collectors/htmlDiff';
import { rssCollector } from '../collectors/rss';
import type { Collector } from '../collectors/types';
import { loadConfig, type SourceConfig } from '../config';
import { insertItems, syncSources } from '../db/ingestRepo';
import type { Env } from '../env';
import { recordSourceRunResult } from '../health';
import { normalizeItem } from '../pipeline/normalize';

export interface CrawlRunResult {
  sourceId: string;
  inserted: number;
  duplicates: number;
  error: string | null;
}

export class UnknownSourceError extends Error {
  constructor(sourceId: string) {
    super(`Unknown or disabled source: ${sourceId}`);
    this.name = 'UnknownSourceError';
  }
}

function getCollector(source: SourceConfig): Collector {
  switch (source.kind) {
    case 'rss':
      return rssCollector;
    case 'html_diff':
      return htmlDiffCollector;
    default:
      throw new Error(`collector ${source.kind} not implemented`);
  }
}

function extractResponseData(bodyText: string): string {
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed === 'object' && parsed !== null && 'data' in parsed) {
      return JSON.stringify(parsed.data);
    }
  } catch {
    // Fall back to raw response text when not valid JSON.
  }
  return bodyText;
}

/**
 * Runs a single source end-to-end: sync sources -> collect -> normalize -> insert items -> commit snapshot -> record health.
 */
export async function runSource(env: Env, sourceId: string): Promise<CrawlRunResult> {
  const { sources, keywords } = loadConfig();
  await syncSources(env.DB, sources);

  const source = sources.find((candidate) => candidate.id === sourceId && candidate.enabled);
  if (source === undefined) {
    throw new UnknownSourceError(sourceId);
  }

  let inserted = 0;
  let duplicates = 0;

  try {
    const collector = getCollector(source);
    const { items, commit } = await collector.collect(source, env);
    logJson({
      level: 'info',
      sourceId,
      step: 'collect',
      msg: `Collected ${items.length} raw item(s)`,
    });

    const normalized = (
      await Promise.all(items.map((item) => normalizeItem(item, keywords)))
    ).filter((item) => item !== null);
    const skipped = items.length - normalized.length;
    ({ inserted, duplicates } = await insertItems(env.DB, normalized));

    await commit?.();
    logJson({
      level: 'info',
      sourceId,
      step: 'ingest',
      msg: `Ingested items: inserted=${inserted}, duplicates=${duplicates}, skipped=${skipped}`,
    });

    await recordSourceRunResult(sourceId, { ok: true }, env);
    logJson({
      level: 'info',
      sourceId,
      step: 'health',
      msg: `Crawl summary: inserted=${inserted}, duplicates=${duplicates}, error=null`,
    });

    return { sourceId, inserted, duplicates, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordSourceRunResult(sourceId, { ok: false, error: message }, env);
    logJson({
      level: 'error',
      sourceId,
      step: 'health',
      msg: `Crawl summary: inserted=${inserted}, duplicates=${duplicates}, error=${message}`,
    });
    return { sourceId, inserted, duplicates, error: message };
  }
}

/**
 * HTTP handler for `POST /api/admin/crawl?source=<id>` protected by `X-Admin-Token`.
 */
export async function handleCrawlRequest(request: Request, env: Env): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);
  const method = request.method.toUpperCase();

  if (method !== 'POST') {
    return errorResponse('METHOD_NOT_ALLOWED', `Method ${method} not allowed`, 405, corsHeaders);
  }

  if (!verifyAdminToken(request, env)) {
    return errorResponse('UNAUTHORIZED', 'Missing or invalid X-Admin-Token', 401, corsHeaders);
  }

  const url = new URL(request.url);
  const sourceId = url.searchParams.get('source')?.trim();
  if (!sourceId) {
    return errorResponse(
      'BAD_REQUEST',
      'Missing required query parameter: source',
      400,
      corsHeaders,
    );
  }

  try {
    const result = await runSource(env, sourceId);
    return jsonResponse({ data: result }, 200, corsHeaders);
  } catch (err) {
    if (err instanceof UnknownSourceError) {
      return errorResponse('NOT_FOUND', err.message, 404, corsHeaders);
    }
    const message = err instanceof Error ? err.message : String(err);
    logJson({
      level: 'error',
      sourceId,
      step: 'fetch',
      msg: `Unhandled error on POST /api/admin/crawl: ${message}`,
    });
    return errorResponse('INTERNAL_ERROR', 'Internal server error', 500, corsHeaders);
  }
}

/**
 * Dispatches all enabled sources matching `cron` in parallel via the `SELF` service binding.
 */
export async function dispatchCron(cron: string, env: Env): Promise<void> {
  const { sources } = loadConfig();
  const matching = sources.filter((source) => source.enabled && source.schedule === cron);
  if (matching.length === 0) {
    return;
  }

  const selfBinding = env.SELF;
  const adminToken = env.ADMIN_TOKEN;
  if (!selfBinding || !adminToken) {
    logJson({
      level: 'error',
      sourceId: null,
      step: 'dispatch',
      msg: `Cannot dispatch cron "${cron}": missing SELF service binding or ADMIN_TOKEN`,
    });
    return;
  }

  const results = await Promise.allSettled(
    matching.map(async (source) => {
      const response = await selfBinding.fetch(
        `https://self/api/admin/crawl?source=${encodeURIComponent(source.id)}`,
        {
          method: 'POST',
          headers: { 'X-Admin-Token': adminToken },
        },
      );
      const bodyText = await response.text();
      return { sourceId: source.id, status: response.status, bodyText };
    }),
  );

  for (const [index, outcome] of results.entries()) {
    const sourceId = matching[index]?.id ?? null;
    if (outcome.status === 'fulfilled') {
      const { status, bodyText } = outcome.value;
      logJson({
        level: status >= 200 && status < 300 ? 'info' : 'error',
        sourceId,
        step: 'dispatch',
        msg: `status=${status} data=${extractResponseData(bodyText)}`,
      });
    } else {
      const message =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      logJson({
        level: 'error',
        sourceId,
        step: 'dispatch',
        msg: `Dispatch error: ${message}`,
      });
    }
  }
}
