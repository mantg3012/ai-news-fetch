import {
  buildCorsHeaders,
  errorResponse,
  jsonResponse,
  logJson,
  parseJsonBody,
  verifyAdminToken,
} from '../api/http';
import { forumCollector } from '../collectors/forum';
import { htmlDiffCollector } from '../collectors/htmlDiff';
import { redditCollector } from '../collectors/reddit';
import { rssCollector } from '../collectors/rss';
import type { Collector } from '../collectors/types';
import { loadConfig, type SourceConfig } from '../config';
import {
  crawlRequestBodySchema,
  type CrawlRunResponse,
  type CrawlRunResultDto,
} from '../contracts';
import { insertItems, isFirstSourceRun, syncSources } from '../db/ingestRepo';
import type { Env } from '../env';
import { recordSourceRunResult } from '../health';
import { normalizeItem } from '../pipeline/normalize';

export type CrawlRunResult = CrawlRunResultDto;

export const DEFAULT_SAME_HOST_DELAY_MS = 2_000;

export interface RunSourceOptions {
  /** Optional pre-fetched HTML/XML content pushed via `POST /api/admin/crawl?source=<id>`. */
  prefetchedBody?: string;
}

export interface DispatchCronOptions {
  /** Polite delay between consecutive requests to the same hostname (defaults to 2000ms). */
  sameHostDelayMs?: number;
  /** Optional sleep override for deterministic tests. */
  sleep?: (ms: number) => Promise<void>;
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
    case 'forum':
      return forumCollector;
    case 'reddit':
      return redditCollector;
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

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function parseExternalCrawlSources(raw: string | undefined): Set<string> {
  if (!raw) {
    return new Set();
  }
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
  );
}

function getSourceHostKey(source: SourceConfig): string {
  try {
    return new URL(source.url).hostname.toLowerCase();
  } catch {
    return source.id;
  }
}

/**
 * Groups sources by hostname while preserving declaration order within each host group.
 */
export function groupSourcesByHost(sources: SourceConfig[]): SourceConfig[][] {
  const byHost = new Map<string, SourceConfig[]>();
  for (const source of sources) {
    const host = getSourceHostKey(source);
    const group = byHost.get(host);
    if (group) {
      group.push(source);
    } else {
      byHost.set(host, [source]);
    }
  }
  return Array.from(byHost.values());
}

/**
 * Runs a single source end-to-end: sync sources -> collect -> normalize -> insert items -> commit snapshot -> record health.
 */
export async function runSource(
  env: Env,
  sourceId: string,
  options: RunSourceOptions = {},
): Promise<CrawlRunResult> {
  const { sources, keywords } = loadConfig();
  await syncSources(env.DB, sources);

  const source = sources.find((candidate) => candidate.id === sourceId && candidate.enabled);
  if (source === undefined) {
    throw new UnknownSourceError(sourceId);
  }

  let inserted = 0;
  let duplicates = 0;

  try {
    // Non-diff stream sources (rss, forum, reddit) mark historical items on their very first run
    // as already digested so old posts do not spam the first daily digest.
    const markDigested = source.kind !== 'html_diff' && (await isFirstSourceRun(env.DB, sourceId));
    const collector = getCollector(source);
    const collectOptions =
      options.prefetchedBody !== undefined ? { prefetchedBody: options.prefetchedBody } : undefined;
    const { items, commit } = await collector.collect(source, env, collectOptions);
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
    ({ inserted, duplicates } = await insertItems(env.DB, normalized, { markDigested }));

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
 * Accepts an optional JSON body `{ "html": "..." }` for trusted external runners (e.g. GitHub Actions).
 */
export async function handleCrawlRequest(request: Request, env: Env): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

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

  const parsedBody = await parseJsonBody(request, crawlRequestBodySchema, {
    allowEmptyObject: true,
  });
  if (!parsedBody.ok) {
    return errorResponse('BAD_REQUEST', parsedBody.message, 400, corsHeaders, parsedBody.details);
  }

  try {
    const result = await runSource(env, sourceId, { prefetchedBody: parsedBody.data.html });
    const response: CrawlRunResponse = { data: result };
    return jsonResponse(response, 200, corsHeaders);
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
 * Dispatches enabled sources matching `cron` via the `SELF` service binding:
 * - Distinct hostnames run concurrently.
 * - Sources on the SAME hostname run strictly sequentially with a polite delay to avoid
 *   parallel requests to the same domain and upstream HTTP 429 rate-limits.
 * - Sources listed in `env.EXTERNAL_CRAWL_SOURCES` are skipped (crawled externally).
 */
export async function dispatchCron(
  cron: string,
  env: Env,
  options: DispatchCronOptions = {},
): Promise<void> {
  const { sources } = loadConfig();
  const externalSources = parseExternalCrawlSources(env.EXTERNAL_CRAWL_SOURCES);

  const matchingForCron = sources.filter((source) => source.enabled && source.schedule === cron);
  if (matchingForCron.length === 0) {
    return;
  }

  const matching: SourceConfig[] = [];
  for (const source of matchingForCron) {
    if (externalSources.has(source.id)) {
      logJson({
        level: 'info',
        sourceId: source.id,
        step: 'dispatch',
        msg: 'Skipping Worker cron dispatch (configured in EXTERNAL_CRAWL_SOURCES)',
      });
      continue;
    }
    matching.push(source);
  }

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

  const sameHostDelayMs = Math.max(0, options.sameHostDelayMs ?? DEFAULT_SAME_HOST_DELAY_MS);
  const sleep = options.sleep ?? defaultSleep;
  const hostGroups = groupSourcesByHost(matching);

  await Promise.allSettled(
    hostGroups.map(async (group) => {
      for (let idx = 0; idx < group.length; idx += 1) {
        const source = group[idx];
        if (!source) {
          continue;
        }
        try {
          const response = await selfBinding.fetch(
            `https://self/api/admin/crawl?source=${encodeURIComponent(source.id)}`,
            {
              method: 'POST',
              headers: { 'X-Admin-Token': adminToken },
            },
          );
          const bodyText = await response.text();
          logJson({
            level: response.status >= 200 && response.status < 300 ? 'info' : 'error',
            sourceId: source.id,
            step: 'dispatch',
            msg: `status=${response.status} data=${extractResponseData(bodyText)}`,
          });
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          logJson({
            level: 'error',
            sourceId: source.id,
            step: 'dispatch',
            msg: `Dispatch error: ${message}`,
          });
        }

        if (idx < group.length - 1 && sameHostDelayMs > 0) {
          await sleep(sameHostDelayMs);
        }
      }
    }),
  );
}
