/* global AbortSignal, URL, fetch */
import console from 'node:console';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parse as parseYaml } from 'yaml';

const USER_AGENT = 'StorePolicyRadarBot/0.1';
const DEFAULT_SOURCE_IDS = [
  'play_policy_deadlines',
  'play_console_announcements',
  'forum_play_dev_community',
  'news_gnews_google_play',
  'news_gnews_app_store',
  'forum_so_play_console',
  'forum_so_app_store_connect',
];
const FETCH_TIMEOUT_MS = 25_000;
const SAME_HOST_DELAY_MS = 5_000;
const CROSS_HOST_DELAY_MS = 1_000;
const MAX_TRANSIENT_RETRIES = 1;
const RETRY_BACKOFF_MS = 2_000;

async function withTransientRetry(label, fn) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isNonRetryable = /HTTP 4\d\d/.test(msg);
      if (isNonRetryable || attempt >= MAX_TRANSIENT_RETRIES) {
        throw err;
      }
      console.warn(
        JSON.stringify({
          level: 'warn',
          sourceId: null,
          step: 'external_crawl.retry',
          msg: `Retrying ${label} after transient error: ${msg}`,
        }),
      );
      await sleep(RETRY_BACKOFF_MS * (attempt + 1));
    }
  }
  throw lastError;
}

/**
 * Slices a simple tag region (e.g. `<article ...>...</article>`) so only the relevant
 * 16-65 KB content region is sent to the Worker instead of the full 1.5 MB Google Support HTML.
 */
export function sliceSelectorRegion(html, selector) {
  if (!/^[a-z][a-z0-9]*$/.test(selector)) {
    return html;
  }
  const startMarker = `<${selector}`;
  const endMarker = `</${selector}>`;
  const startIdx = html.indexOf(startMarker);
  if (startIdx === -1) {
    return html;
  }
  const endIdx = html.indexOf(endMarker, startIdx + startMarker.length);
  if (endIdx === -1) {
    return html;
  }
  return html.slice(startIdx, endIdx + endMarker.length);
}

async function loadTargetSources(targetIds) {
  const sourcesPath = path.resolve(process.cwd(), 'config/sources.yaml');
  const rawYaml = await fs.readFile(sourcesPath, 'utf8');
  const parsed = parseYaml(rawYaml);
  const allSources = Array.isArray(parsed?.sources) ? parsed.sources : [];

  const targetSet = new Set(targetIds);
  return allSources.filter((src) => src && targetSet.has(src.id) && src.enabled !== false);
}

async function fetchUpstreamHtml(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    const retryAfter = res.headers.get('Retry-After');
    const detail = retryAfter ? ` (Retry-After: ${retryAfter})` : '';
    throw new Error(`Upstream HTTP ${res.status} fetching ${url}${detail}`);
  }

  return res.text();
}

async function pushToWorker(workerBaseUrl, adminToken, sourceId, html) {
  const endpoint = `${workerBaseUrl.replace(/\/+$/, '')}/api/admin/crawl?source=${encodeURIComponent(sourceId)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify({ html }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Worker HTTP ${res.status} for ${sourceId}: ${text}`);
  }

  const parsed = JSON.parse(text);
  return parsed.data;
}

async function triggerClassify(workerBaseUrl, adminToken, limit) {
  const endpoint = `${workerBaseUrl.replace(/\/+$/, '')}/api/admin/classify`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Token': adminToken,
    },
    body: JSON.stringify({ limit, dryRun: false }),
    signal: AbortSignal.timeout(60_000),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Worker classify HTTP ${res.status}: ${text}`);
  }

  return JSON.parse(text).data;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const workerUrl = process.env.WORKER_URL?.trim();
  const adminToken = process.env.ADMIN_TOKEN?.trim();
  const requestedIds = process.env.SOURCE_IDS
    ? process.env.SOURCE_IDS.split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    : DEFAULT_SOURCE_IDS;

  if (!dryRun && (!workerUrl || !adminToken)) {
    throw new Error('WORKER_URL and ADMIN_TOKEN environment variables are required');
  }

  const sources = await loadTargetSources(requestedIds);
  if (sources.length === 0) {
    throw new Error(`No enabled sources matched: ${requestedIds.join(', ')}`);
  }

  let totalInserted = 0;
  let hasError = false;

  for (let i = 0; i < sources.length; i += 1) {
    const source = sources[i];
    try {
      const fullHtml = await withTransientRetry(`fetch:${source.id}`, () =>
        fetchUpstreamHtml(source.url),
      );
      const regionHtml =
        typeof source.selector === 'string'
          ? sliceSelectorRegion(fullHtml, source.selector)
          : fullHtml;

      if (dryRun) {
        console.log(
          JSON.stringify({
            level: 'info',
            sourceId: source.id,
            step: 'external_crawl.dry_run',
            msg: `Fetched ${fullHtml.length} chars, sliced ${regionHtml.length} chars`,
          }),
        );
      } else {
        const result = await withTransientRetry(`push:${source.id}`, () =>
          pushToWorker(workerUrl, adminToken, source.id, regionHtml),
        );
        console.log(
          JSON.stringify({
            level: result.error ? 'error' : 'info',
            sourceId: source.id,
            step: 'external_crawl.push',
            msg: JSON.stringify(result),
          }),
        );
        if (result.error) {
          hasError = true;
        } else {
          totalInserted += Number(result.inserted ?? 0);
        }
      }
    } catch (err) {
      hasError = true;
      const baseMsg = err instanceof Error ? err.message : String(err);
      const causeMsg =
        err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
      console.error(
        JSON.stringify({
          level: 'error',
          sourceId: source.id,
          step: 'external_crawl',
          msg: `${baseMsg}${causeMsg}`,
        }),
      );
    }

    if (i < sources.length - 1) {
      const currentHost = new URL(source.url).hostname.toLowerCase();
      const nextHost = new URL(sources[i + 1].url).hostname.toLowerCase();
      await sleep(currentHost === nextHost ? SAME_HOST_DELAY_MS : CROSS_HOST_DELAY_MS);
    }
  }

  if (!dryRun && totalInserted > 0) {
    try {
      const classifyResult = await triggerClassify(
        workerUrl,
        adminToken,
        Math.min(10, Math.max(5, totalInserted)),
      );
      console.log(
        JSON.stringify({
          level: 'info',
          sourceId: null,
          step: 'external_crawl.classify',
          msg: JSON.stringify(classifyResult),
        }),
      );
    } catch (err) {
      hasError = true;
      console.error(
        JSON.stringify({
          level: 'error',
          sourceId: null,
          step: 'external_crawl.classify',
          msg: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  if (hasError) {
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectExecution) {
  await main();
}
