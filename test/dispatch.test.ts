import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiErrorResponseSchema } from '../src/contracts/api';
import { crawlItemRowSchema, crawlSourceRowSchema } from '../src/contracts/crawler';
import { getSnapshots } from '../src/db/ingestRepo';
import migrationSql from '../src/db/migrations/0001_init.sql?raw';
import type { Env } from '../src/env';
import worker from '../src/index';
import {
  dispatchCron,
  handleCrawlRequest,
  runSource,
  UnknownSourceError,
  type CrawlRunResult,
} from '../src/ingest/dispatch';
import androidPlayPoliciesHtml from './fixtures/html/android_play_policies.html?raw';
import androidPlayPoliciesModifiedHtml from './fixtures/html/android_play_policies.modified.html?raw';
import androidBlogXml from './fixtures/rss/android_dev_blog.xml?raw';

const TEST_ADMIN_TOKEN = 'test-token';
const ANDROID_BLOG_URL = 'https://developer.android.com/static/blog/atom.xml';
const ANDROID_POLICIES_URL = 'https://developer.android.com/distribute/play-policies';

async function applyMigration(db: D1Database, sql: string): Promise<void> {
  const statements = sql
    .replace(/--[^\r\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

  for (const statement of statements) {
    await db.prepare(statement).run();
  }
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function mockFetchByUrl(handlers: Record<string, () => Response>): void {
  vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = getRequestUrl(input);
    const factory = handlers[url];
    if (factory === undefined) {
      return Promise.reject(new Error(`Unexpected fetch URL in test: ${url}`));
    }
    return Promise.resolve(factory());
  });
}

describe('crawler dispatch, admin endpoint, and cron', () => {
  beforeAll(async () => {
    await applyMigration(env.DB, migrationSql);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM items'),
      env.DB.prepare('DELETE FROM snapshots'),
      env.DB.prepare('DELETE FROM sources'),
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('AC-1: runs an rss source end-to-end, deduplicates on rerun, and updates health', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T00:00:00.000Z'));

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockFetchByUrl({
      [ANDROID_BLOG_URL]: () =>
        new Response(androidBlogXml, {
          status: 200,
          headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        }),
    });

    const firstRun = await runSource(env, 'android_dev_blog');
    expect(firstRun.sourceId).toBe('android_dev_blog');
    expect(firstRun.error).toBeNull();
    expect(firstRun.inserted).toBeGreaterThan(0);
    expect(firstRun.duplicates).toBe(0);

    const itemRows = await env.DB.prepare('SELECT * FROM items WHERE source_id = ?')
      .bind('android_dev_blog')
      .all();
    expect(itemRows.results).toHaveLength(firstRun.inserted);
    for (const rawRow of itemRows.results) {
      const parsed = crawlItemRowSchema.parse(rawRow);
      expect(parsed.triage_result).toBeNull();
      expect(parsed.extracted_json).toBeNull();
      expect(parsed.event_id).toBeNull();
    }

    const sourceRow = crawlSourceRowSchema.parse(
      await env.DB.prepare('SELECT * FROM sources WHERE id = ?').bind('android_dev_blog').first(),
    );
    expect(sourceRow.consecutive_failures).toBe(0);
    expect(sourceRow.last_success_at).toBe('2026-12-07T00:00:00.000Z');

    const steps = logSpy.mock.calls
      .map((call) => JSON.parse(String(call[0])) as { sourceId: string | null; step: string })
      .filter((entry) => entry.sourceId === 'android_dev_blog')
      .map((entry) => entry.step);
    expect(steps).toEqual(['collect', 'ingest', 'health']);

    const secondRun = await runSource(env, 'android_dev_blog');
    expect(secondRun).toEqual({
      sourceId: 'android_dev_blog',
      inserted: 0,
      duplicates: firstRun.inserted,
      error: null,
    });

    const sourceRowAfterSecond = crawlSourceRowSchema.parse(
      await env.DB.prepare('SELECT * FROM sources WHERE id = ?').bind('android_dev_blog').first(),
    );
    expect(sourceRowAfterSecond.consecutive_failures).toBe(0);
    expect(sourceRowAfterSecond.last_success_at).toBeTruthy();
  });

  it('AC-2: runs html_diff baseline, detects 2 modified/added items, and preserves snapshots on 500', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // Run 1: original fixture -> 0 items, snapshot saved
    mockFetchByUrl({
      [ANDROID_POLICIES_URL]: () =>
        new Response(androidPlayPoliciesHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    });

    const run1 = await runSource(env, 'android_play_policies');
    expect(run1).toEqual({
      sourceId: 'android_play_policies',
      inserted: 0,
      duplicates: 0,
      error: null,
    });
    const snapshotsAfterRun1 = await getSnapshots(env.DB, 'android_play_policies');
    expect(snapshotsAfterRun1.size).toBe(5);

    // Run 2: modified fixture -> 2 items (1 added + 1 modified with diff_before)
    vi.restoreAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockFetchByUrl({
      [ANDROID_POLICIES_URL]: () =>
        new Response(androidPlayPoliciesModifiedHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    });

    const run2 = await runSource(env, 'android_play_policies');
    expect(run2).toEqual({
      sourceId: 'android_play_policies',
      inserted: 2,
      duplicates: 0,
      error: null,
    });

    const itemRows = await env.DB.prepare('SELECT * FROM items WHERE source_id = ?')
      .bind('android_play_policies')
      .all();
    expect(itemRows.results).toHaveLength(2);
    const parsedItems = itemRows.results.map((row) => crawlItemRowSchema.parse(row));
    expect(parsedItems.every((item) => item.triage_result === null)).toBe(true);
    expect(parsedItems.filter((item) => item.diff_before === null)).toHaveLength(1);
    expect(parsedItems.filter((item) => item.diff_before !== null)).toHaveLength(1);

    const snapshotsAfterRun2 = await getSnapshots(env.DB, 'android_play_policies');
    expect(snapshotsAfterRun2.size).toBe(5);

    // Run 3: upstream HTTP 500 -> error returned, consecutive_failures incremented, snapshots unchanged
    vi.restoreAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockFetchByUrl({
      [ANDROID_POLICIES_URL]: () => new Response('Upstream error', { status: 500 }),
    });

    const run3 = await runSource(env, 'android_play_policies');
    expect(run3.sourceId).toBe('android_play_policies');
    expect(run3.inserted).toBe(0);
    expect(run3.duplicates).toBe(0);
    expect(run3.error).toContain('500');

    const failedSourceRow = crawlSourceRowSchema.parse(
      await env.DB.prepare('SELECT * FROM sources WHERE id = ?')
        .bind('android_play_policies')
        .first(),
    );
    expect(failedSourceRow.consecutive_failures).toBe(1);
    expect(failedSourceRow.last_error_at).toBeTruthy();
    expect(failedSourceRow.last_error).toContain('500');

    const snapshotsAfterFailure = await getSnapshots(env.DB, 'android_play_policies');
    expect(snapshotsAfterFailure).toEqual(snapshotsAfterRun2);
  }, 15_000);

  it('AC-3: handleCrawlRequest enforces method, auth, query validation, 404, and 200 shape', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const testEnv: Env = {
      ...env,
      ADMIN_TOKEN: TEST_ADMIN_TOKEN,
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    // 405 METHOD_NOT_ALLOWED
    const getRes = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'GET',
        headers: { Origin: 'http://localhost:5173' },
      }),
      testEnv,
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(apiErrorResponseSchema.parse(await getRes.json()).error.code).toBe('METHOD_NOT_ALLOWED');

    // 401 UNAUTHORIZED (missing token)
    const noTokenRes = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
      }),
      testEnv,
    );
    expect(noTokenRes.status).toBe(401);
    expect(apiErrorResponseSchema.parse(await noTokenRes.json()).error.code).toBe('UNAUTHORIZED');

    // 401 UNAUTHORIZED (wrong token)
    const wrongTokenRes = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
        headers: { 'X-Admin-Token': 'wrong-token' },
      }),
      testEnv,
    );
    expect(wrongTokenRes.status).toBe(401);
    expect(apiErrorResponseSchema.parse(await wrongTokenRes.json()).error.code).toBe(
      'UNAUTHORIZED',
    );

    // 400 BAD_REQUEST (missing source param)
    const missingSourceRes = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl', {
        method: 'POST',
        headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN },
      }),
      testEnv,
    );
    expect(missingSourceRes.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await missingSourceRes.json()).error.code).toBe(
      'BAD_REQUEST',
    );

    // 404 NOT_FOUND (unknown source)
    const unknownSourceRes = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=nonexistent_source', {
        method: 'POST',
        headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN },
      }),
      testEnv,
    );
    expect(unknownSourceRes.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await unknownSourceRes.json()).error.code).toBe(
      'NOT_FOUND',
    );

    await expect(runSource(testEnv, 'nonexistent_source')).rejects.toBeInstanceOf(
      UnknownSourceError,
    );

    // 200 OK via worker.fetch routing with valid response shape and CORS headers
    mockFetchByUrl({
      [ANDROID_POLICIES_URL]: () =>
        new Response(androidPlayPoliciesHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
    });

    const okRes = await worker.fetch?.(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
        headers: {
          'X-Admin-Token': TEST_ADMIN_TOKEN,
          Origin: 'http://localhost:5173',
        },
      }),
      testEnv,
      {} as ExecutionContext,
    );
    expect(okRes).toBeDefined();
    expect(okRes?.status).toBe(200);
    expect(okRes?.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    const body = (await okRes?.json()) as { data: CrawlRunResult };
    expect(body).toEqual({
      data: {
        sourceId: 'android_play_policies',
        inserted: 0,
        duplicates: 0,
        error: null,
      },
    });
  });

  it('AC-4: dispatchCron targets only matching cron sources via SELF and handles missing SELF safely', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    const recordedCalls: Array<{ url: string; method: string; token: string | null }> = [];
    const fakeSelf = {
      fetch: vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = getRequestUrl(input);
        const headers = new Headers(init?.headers);
        const sourceId = new URL(url).searchParams.get('source') ?? '';
        recordedCalls.push({
          url,
          method: init?.method ?? 'GET',
          token: headers.get('X-Admin-Token'),
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: { sourceId, inserted: 0, duplicates: 0, error: null },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }),
    } as unknown as Fetcher;

    const envWithSelf: Env = {
      ...env,
      ADMIN_TOKEN: TEST_ADMIN_TOKEN,
      SELF: fakeSelf,
    };

    // 12-hour cron dispatches exact 13 sources (5 html_diff + Play Community + 7 low-frequency RSS/Atom feeds)
    await dispatchCron('0 */12 * * *', envWithSelf, { sameHostDelayMs: 0 });
    expect(recordedCalls).toHaveLength(13);

    const dispatchedIds = recordedCalls
      .map((call) => new URL(call.url).searchParams.get('source'))
      .sort();
    expect(dispatchedIds).toEqual([
      'android_play_policies',
      'apple_newsroom',
      'apple_review_guidelines',
      'apple_upcoming_requirements',
      'community_lobsters_android',
      'community_lobsters_ios',
      'firebase_blog',
      'forum_play_dev_community',
      'google_security_blog',
      'news_github_fastlane',
      'news_revenuecat',
      'play_console_announcements',
      'play_policy_deadlines',
    ]);
    for (const call of recordedCalls) {
      expect(call.method).toBe('POST');
      expect(call.token).toBe(TEST_ADMIN_TOKEN);
    }

    // Digest cron ('0 2 * * 1-5') dispatches 0 sources
    recordedCalls.length = 0;
    await dispatchCron('0 2 * * 1-5', envWithSelf, { sameHostDelayMs: 0 });
    expect(recordedCalls).toHaveLength(0);

    // Missing SELF logs an error and does not throw
    logSpy.mockClear();
    const envWithoutSelf: Env = {
      ...env,
      ADMIN_TOKEN: TEST_ADMIN_TOKEN,
      SELF: undefined,
    };
    await expect(
      dispatchCron('0 */12 * * *', envWithoutSelf, { sameHostDelayMs: 0 }),
    ).resolves.toBeUndefined();
    const errorLogs = logSpy.mock.calls
      .map((call) => JSON.parse(String(call[0])) as { level: string; step: string; msg: string })
      .filter((entry) => entry.level === 'error');
    expect(errorLogs).toHaveLength(1);
    expect(errorLogs[0]?.msg).toContain('SELF');
  });

  it('AC-5: serializes same-host sources with polite delay and skips EXTERNAL_CRAWL_SOURCES', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const hostMap: Record<string, string> = {
      play_policy_deadlines: 'support.google.com',
      play_console_announcements: 'support.google.com',
      forum_play_dev_community: 'support.google.com',
      android_play_policies: 'developer.android.com',
      apple_review_guidelines: 'developer.apple.com',
      apple_upcoming_requirements: 'developer.apple.com',
      google_security_blog: 'blog.google',
      firebase_blog: 'firebase.blog',
      apple_newsroom: 'www.apple.com',
      news_revenuecat: 'www.revenuecat.com',
      news_github_fastlane: 'github.com',
      community_lobsters_ios: 'lobste.rs',
      community_lobsters_android: 'lobste.rs',
    };
    const inFlightByHost = new Map<string, number>();
    let maxSameHostConcurrency = 0;
    const sleepCalls: number[] = [];

    const fakeSelf = {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const sourceId = new URL(getRequestUrl(input)).searchParams.get('source') ?? '';
        const host = hostMap[sourceId] ?? sourceId;
        const active = (inFlightByHost.get(host) ?? 0) + 1;
        inFlightByHost.set(host, active);
        maxSameHostConcurrency = Math.max(maxSameHostConcurrency, active);

        await new Promise<void>((resolve) => setTimeout(resolve, 15));

        inFlightByHost.set(host, (inFlightByHost.get(host) ?? 1) - 1);
        return new Response(
          JSON.stringify({ data: { sourceId, inserted: 0, duplicates: 0, error: null } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    } as unknown as Fetcher;

    await dispatchCron(
      '0 */12 * * *',
      { ...env, ADMIN_TOKEN: TEST_ADMIN_TOKEN, SELF: fakeSelf },
      {
        sameHostDelayMs: 2_000,
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
    );

    expect(maxSameHostConcurrency).toBe(1);
    // `support.google.com` has 3 sources (2 delays) + `developer.apple.com` has 2 (1 delay) + `lobste.rs` has 2 (1 delay) -> 4 polite delays
    expect(sleepCalls).toEqual([2_000, 2_000, 2_000, 2_000]);

    // EXTERNAL_CRAWL_SOURCES skips Google Support sources cleanly
    const dispatchedAfterExternal: string[] = [];
    const trackingSelf = {
      fetch: vi.fn(async (input: RequestInfo | URL) => {
        const sourceId = new URL(getRequestUrl(input)).searchParams.get('source') ?? '';
        dispatchedAfterExternal.push(sourceId);
        return new Response(
          JSON.stringify({ data: { sourceId, inserted: 0, duplicates: 0, error: null } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    } as unknown as Fetcher;

    await dispatchCron(
      '0 */12 * * *',
      {
        ...env,
        ADMIN_TOKEN: TEST_ADMIN_TOKEN,
        SELF: trackingSelf,
        EXTERNAL_CRAWL_SOURCES:
          'play_policy_deadlines, play_console_announcements, forum_play_dev_community',
      },
      { sameHostDelayMs: 0 },
    );
    expect(dispatchedAfterExternal.sort()).toEqual([
      'android_play_policies',
      'apple_newsroom',
      'apple_review_guidelines',
      'apple_upcoming_requirements',
      'community_lobsters_android',
      'community_lobsters_ios',
      'firebase_blog',
      'google_security_blog',
      'news_github_fastlane',
      'news_revenuecat',
    ]);
  });

  it('AC-6: supports OPTIONS CORS preflight and pre-fetched HTML push body without upstream fetch', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const testEnv: Env = {
      ...env,
      ADMIN_TOKEN: TEST_ADMIN_TOKEN,
      ALLOWED_ORIGINS: 'http://localhost:5173',
    };

    const preflight = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:5173' },
      }),
      testEnv,
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');

    // Invalid JSON body -> 400
    const badJson = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
        headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN, 'Content-Type': 'application/json' },
        body: '{invalid',
      }),
      testEnv,
    );
    expect(badJson.status).toBe(400);

    // Push baseline HTML -> 0 items, snapshots saved, 0 upstream fetch calls
    const pushBaseline = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
        headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: androidPlayPoliciesHtml }),
      }),
      testEnv,
    );
    expect(pushBaseline.status).toBe(200);
    expect((await pushBaseline.json()) as { data: CrawlRunResult }).toEqual({
      data: { sourceId: 'android_play_policies', inserted: 0, duplicates: 0, error: null },
    });

    // Push modified HTML -> 2 items ingested, 0 upstream fetch calls
    const pushModified = await handleCrawlRequest(
      new Request('https://example.com/api/admin/crawl?source=android_play_policies', {
        method: 'POST',
        headers: { 'X-Admin-Token': TEST_ADMIN_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: androidPlayPoliciesModifiedHtml }),
      }),
      testEnv,
    );
    expect(pushModified.status).toBe(200);
    expect((await pushModified.json()) as { data: CrawlRunResult }).toEqual({
      data: { sourceId: 'android_play_policies', inserted: 2, duplicates: 0, error: null },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
