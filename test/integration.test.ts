import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  classifyBatchResponseSchema,
  crawlRunResponseSchema,
  getEventDetailResponseSchema,
  healthResponseSchema,
  listEventsResponseSchema,
  listItemsResponseSchema,
} from '../src/contracts';
import type { Env } from '../src/env';
import worker from '../src/index';
import { GEMINI_INTERACTIONS_URL } from '../src/llm';
import { resetAndSeedDb } from './helpers/db';
import androidPlayPoliciesHtml from './fixtures/html/android_play_policies.html?raw';
import androidPlayPoliciesModifiedHtml from './fixtures/html/android_play_policies.modified.html?raw';
import appleReviewGuidelinesHtml from './fixtures/html/apple_review_guidelines.html?raw';
import appleUpcomingRequirementsHtml from './fixtures/html/apple_upcoming_requirements.html?raw';
import appleUpcomingRequirementsModifiedHtml from './fixtures/html/apple_upcoming_requirements.modified.html?raw';
import playPolicyDeadlinesHtml from './fixtures/html/play_policy_deadlines.html?raw';
import playPolicyDeadlinesModifiedHtml from './fixtures/html/play_policy_deadlines.modified.html?raw';

const PLAY_DEADLINES_URL = 'https://support.google.com/googleplay/android-developer/table/12921780';
const PLAY_ANNOUNCEMENTS_URL =
  'https://support.google.com/googleplay/android-developer/announcements/13412212';
const PLAY_COMMUNITY_URL = 'https://support.google.com/googleplay/android-developer/threads?hl=en';
const ANDROID_POLICIES_URL = 'https://developer.android.com/distribute/play-policies';
const APPLE_GUIDELINES_URL = 'https://developer.apple.com/app-store/review/guidelines/';
const APPLE_UPCOMING_URL = 'https://developer.apple.com/support/upcoming-requirements/';
const TWELVE_HOUR_AUX_RSS_URLS = new Set([
  'https://blog.google/technology/safety-security/rss/',
  'https://firebase.blog/rss.xml',
  'https://www.apple.com/newsroom/rss-feed.rss',
  'https://www.revenuecat.com/blog/rss.xml',
  'https://github.com/fastlane/fastlane/releases.atom',
  'https://lobste.rs/t/ios.rss',
  'https://lobste.rs/t/android.rss',
]);

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

function makeGeminiResponse(payload: unknown, id = 'v1_e2e_interaction'): Response {
  return new Response(
    JSON.stringify({
      id,
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        },
      ],
      usage: {
        total_input_tokens: 180,
        total_output_tokens: 64,
        total_thought_tokens: 12,
        total_cached_tokens: 0,
        total_tokens: 256,
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

async function callWorker(path: string, targetEnv: Env, init?: RequestInit): Promise<Response> {
  const req = new Request(`http://localhost${path}`, init) as unknown as Request<
    unknown,
    IncomingRequestCfProperties
  >;
  const response = await worker.fetch?.(req, targetEnv, {} as ExecutionContext);
  if (!response) {
    throw new Error('Worker fetch handler is not defined');
  }
  return response;
}

describe('End-to-end backend connection (Crawler -> D1 -> AI Classify -> REST API)', () => {
  beforeEach(async () => {
    await resetAndSeedDb();
    // Clear seeded items/events so each E2E test inspects only items crawled in that scenario,
    // while keeping seeded `apps` profiles intact for `scoreEvent()` impact assessment.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM event_impacts'),
      env.DB.prepare('DELETE FROM alerts'),
      env.DB.prepare('DELETE FROM items'),
      env.DB.prepare('DELETE FROM events'),
      env.DB.prepare('DELETE FROM snapshots'),
      env.DB.prepare('DELETE FROM sources'),
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('connects pre-fetched HTML push (Google Support 429 fallback) -> D1 -> POST /api/admin/classify -> GET /api/events/:id', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url !== GEMINI_INTERACTIONS_URL) {
        throw new Error(`Push mode must not call upstream URL: ${url}`);
      }
      const reqBody = JSON.parse(String(init?.body)) as { input: string };
      if (reqBody.input.includes('Determine whether')) {
        return makeGeminiResponse({
          relevant: true,
          reason: 'Official Google Play deadline and compliance declaration update.',
        });
      }
      if (reqBody.input.includes('AppFunctions declarations')) {
        return makeGeminiResponse({
          type: 'deadline',
          platform: 'android',
          regions: [],
          effective_date: '2027-04-14',
          affects: {
            permissions: ['RECORD_AUDIO'],
            sdks: [],
            target_api: null,
            app_categories: [],
            account_types: [],
          },
          title_vi: 'Google Play yêu cầu nộp khai báo AppFunctions trước hạn 14 ngày',
          summary_vi:
            'Nhà phát triển sử dụng AppFunctions API phải hoàn tất khai báo trên Play Console ít nhất 14 ngày trước mốc 14/04/2027.',
          evidence_quote:
            'All AppFunctions declarations must be submitted in Play Console at least 14 days prior to the enforcement deadline.',
          confidence: 0.95,
        });
      }
      return makeGeminiResponse({
        type: 'policy_new',
        platform: 'android',
        regions: [],
        effective_date: '2027-06-15',
        affects: {
          permissions: [],
          sdks: [],
          target_api: 35,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'Google Play bổ sung chính sách Background Location và Health Connect',
        summary_vi:
          'Ứng dụng dùng quyền Background Location hoặc Health Connect phải hoàn tất khai báo Data safety trước 15/06/2027.',
        evidence_quote:
          'Apps requesting background location or Health Connect permissions must complete the updated data safety declaration and pass automated compliance checks before June 15, 2027.',
        confidence: 0.94,
      });
    });

    // Step 1: Push baseline HTML (simulating GitHub Actions runner pushing support.google.com HTML)
    const baselineRes = await callWorker('/api/admin/crawl?source=play_policy_deadlines', env, {
      method: 'POST',
      headers: {
        'X-Admin-Token': 'test-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ html: playPolicyDeadlinesHtml }),
    });
    expect(baselineRes.status).toBe(200);
    const baseline = crawlRunResponseSchema.parse(await baselineRes.json());
    expect(baseline.data).toEqual({
      sourceId: 'play_policy_deadlines',
      inserted: 0,
      duplicates: 0,
      error: null,
    });

    // Step 2: Push modified HTML -> 2 pending items written into D1 (`triage_result = NULL`)
    const diffRes = await callWorker('/api/admin/crawl?source=play_policy_deadlines', env, {
      method: 'POST',
      headers: {
        'X-Admin-Token': 'test-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ html: playPolicyDeadlinesModifiedHtml }),
    });
    expect(diffRes.status).toBe(200);
    const diff = crawlRunResponseSchema.parse(await diffRes.json());
    expect(diff.data).toEqual({
      sourceId: 'play_policy_deadlines',
      inserted: 2,
      duplicates: 0,
      error: null,
    });

    // Verify pending items visible on GET /api/items
    const pendingRes = await callWorker('/api/items?triageResult=pending', env);
    const pendingPayload = listItemsResponseSchema.parse(await pendingRes.json());
    expect(pendingPayload.pagination.total).toBe(2);
    expect(pendingPayload.data.filter((item) => item.diffBefore !== null)).toHaveLength(1);

    // Step 3: Trigger AI Classify via POST /api/admin/classify
    const classifyRes = await callWorker('/api/admin/classify', env, {
      method: 'POST',
      headers: {
        'X-Admin-Token': 'test-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ limit: 5, dryRun: false }),
    });
    expect(classifyRes.status).toBe(200);
    const classified = classifyBatchResponseSchema.parse(await classifyRes.json());
    expect(classified.data.processed).toBe(2);
    expect(classified.data.relevant).toBe(2);
    expect(classified.data.failed).toBe(0);
    expect(classified.data.remaining).toBe(0);
    // 2 items * (1 triage + 1 extract) = 4 Gemini calls; 0 upstream Google fetches
    expect(fetchSpy).toHaveBeenCalledTimes(4);

    // Step 4: Verify events, evidence quotes, diffBefore, app impacts, and source health
    const eventsRes = await callWorker('/api/events?sort=effective_date', env);
    const eventsPayload = listEventsResponseSchema.parse(await eventsRes.json());
    expect(eventsPayload.pagination.total).toBe(2);
    expect(eventsPayload.data.map((evt) => evt.effectiveDate)).toEqual([
      '2027-04-14',
      '2027-06-15',
    ]);

    const firstEventId = eventsPayload.data[0]!.id;
    const detailRes = await callWorker(`/api/events/${firstEventId}`, env);
    expect(detailRes.status).toBe(200);
    const detail = getEventDetailResponseSchema.parse(await detailRes.json());
    expect(detail.data.hasOfficial).toBe(true);
    expect(detail.data.items).toHaveLength(1);
    expect(detail.data.items[0]?.diffBefore).toBeTruthy();
    expect(detail.data.items[0]?.confidence).toBe(0.95);
    expect(detail.data.impacts.some((imp) => imp.impact === 'direct')).toBe(true);

    const healthRes = await callWorker('/health', env);
    const health = healthResponseSchema.parse(await healthRes.json());
    const playSource = health.sources.find((s) => s.id === 'play_policy_deadlines');
    expect(playSource?.consecutiveFailures).toBe(0);
    expect(playSource?.lastSuccessAt).toBeTruthy();
  }, 15_000);

  it('scheduled() runs crawl before classify in the same tick and isolates Google 429 without retry storms', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // Pre-seed baseline snapshot for `android_play_policies` so the scheduled tick detects a real diff
    const seedBaseline = await callWorker('/api/admin/crawl?source=android_play_policies', env, {
      method: 'POST',
      headers: {
        'X-Admin-Token': 'test-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ html: androidPlayPoliciesHtml }),
    });
    expect(seedBaseline.status).toBe(200);

    const callOrder: string[] = [];
    let googleDeadlinesHits = 0;
    let googleAnnouncementsHits = 0;
    let googleInFlight = 0;
    let maxGoogleConcurrency = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);

      if (
        url === PLAY_DEADLINES_URL ||
        url === PLAY_ANNOUNCEMENTS_URL ||
        url === PLAY_COMMUNITY_URL
      ) {
        googleInFlight += 1;
        maxGoogleConcurrency = Math.max(maxGoogleConcurrency, googleInFlight);
        if (url === PLAY_DEADLINES_URL) {
          googleDeadlinesHits += 1;
        } else if (url === PLAY_ANNOUNCEMENTS_URL) {
          googleAnnouncementsHits += 1;
        }
        callOrder.push(`crawl:${url}`);
        googleInFlight -= 1;
        return new Response('Too Many Requests', { status: 429 });
      }

      if (url === ANDROID_POLICIES_URL) {
        callOrder.push('crawl:android_play_policies');
        return new Response(androidPlayPoliciesModifiedHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      if (url === APPLE_GUIDELINES_URL) {
        callOrder.push('crawl:apple_review_guidelines');
        return new Response(appleReviewGuidelinesHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      if (url === APPLE_UPCOMING_URL) {
        callOrder.push('crawl:apple_upcoming_requirements');
        return new Response(appleUpcomingRequirementsHtml, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }

      if (TWELVE_HOUR_AUX_RSS_URLS.has(url)) {
        callOrder.push(`crawl:${url}`);
        return new Response(
          '<rss version="2.0"><channel><title>Empty Mock</title></channel></rss>',
          {
            status: 200,
            headers: { 'Content-Type': 'application/xml; charset=utf-8' },
          },
        );
      }

      if (url === GEMINI_INTERACTIONS_URL) {
        callOrder.push('classify:gemini');
        const reqBody = JSON.parse(String(init?.body)) as { input: string };
        if (reqBody.input.includes('Determine whether')) {
          return makeGeminiResponse({
            relevant: true,
            reason: 'Official Google Play December 2026 policy update.',
          });
        }
        return makeGeminiResponse({
          type: 'policy_update',
          platform: 'android',
          regions: [],
          effective_date: null,
          affects: {
            permissions: [],
            sdks: [],
            target_api: null,
            app_categories: [],
            account_types: [],
          },
          title_vi: 'Google Play công bố cập nhật chính sách tháng 12/2026',
          summary_vi:
            'Google Play cập nhật quy định quyền nền, minh bạch thanh toán và xác minh ứng dụng tự động.',
          evidence_quote:
            'Review the December 2026 Google Play policy updates covering background permissions, billing transparency, and automated app verification deadlines.',
          confidence: 0.92,
        });
      }

      throw new Error(`Unexpected fetch URL in E2E test: ${url}`);
    });

    // Loopback SELF binding invoking worker.fetch directly inside the test isolate
    const loopbackEnv: Env = {
      ...env,
      SELF: {
        fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
          const rawReq = input instanceof Request ? input : new Request(getRequestUrl(input), init);
          const req = rawReq as unknown as Request<unknown, IncomingRequestCfProperties>;
          return Promise.resolve(worker.fetch!(req, env, {} as ExecutionContext));
        },
      } as unknown as Fetcher,
    };

    const controller = {
      cron: '0 */12 * * *',
      scheduledTime: Date.now(),
      noRetry: () => undefined,
    } as ScheduledController;
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
      props: {},
    } as unknown as ExecutionContext;

    await worker.scheduled?.(controller, loopbackEnv, ctx);

    // 1. Both Google Support URLs failed fast after 1 attempt each (zero 429 retry hammering)
    expect(googleDeadlinesHits).toBe(1);
    expect(googleAnnouncementsHits).toBe(1);
    expect(maxGoogleConcurrency).toBe(1);

    // 2. Crawl finished strictly BEFORE Gemini AI classification began
    const firstClassifyIdx = callOrder.findIndex((step) => step.startsWith('classify:'));
    const lastCrawlIdx = callOrder.reduce(
      (last, step, idx) => (step.startsWith('crawl:') ? idx : last),
      -1,
    );
    expect(firstClassifyIdx).toBeGreaterThan(lastCrawlIdx);

    // 3. Newly crawled items were classified into D1 events in the EXACT SAME scheduled() tick
    const eventsRes = await callWorker('/api/events', env);
    const events = listEventsResponseSchema.parse(await eventsRes.json());
    expect(events.pagination.total).toBe(2);

    const pendingRes = await callWorker('/api/items?triageResult=pending', env);
    const pending = listItemsResponseSchema.parse(await pendingRes.json());
    expect(pending.pagination.total).toBe(0);

    // 4. Health records 429 failures on the 2 Google sources while others stay healthy
    const healthRes = await callWorker('/health', env);
    const health = healthResponseSchema.parse(await healthRes.json());
    expect(health.sources.find((s) => s.id === 'play_policy_deadlines')?.consecutiveFailures).toBe(
      1,
    );
    expect(
      health.sources.find((s) => s.id === 'play_console_announcements')?.consecutiveFailures,
    ).toBe(1);
    expect(health.sources.find((s) => s.id === 'android_play_policies')?.consecutiveFailures).toBe(
      0,
    );
  }, 20_000);

  it('classifies apple_upcoming_requirements diff end-to-end into an official iOS deadline event', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    // Baseline + modified push for Apple Upcoming Requirements
    const r1 = await callWorker('/api/admin/crawl?source=apple_upcoming_requirements', env, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: appleUpcomingRequirementsHtml }),
    });
    expect(r1.status).toBe(200);

    const r2 = await callWorker('/api/admin/crawl?source=apple_upcoming_requirements', env, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ html: appleUpcomingRequirementsModifiedHtml }),
    });
    expect(r2.status).toBe(200);
    const r2Data = crawlRunResponseSchema.parse(await r2.json());
    expect(r2Data.data.inserted).toBe(2);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = getRequestUrl(input);
      if (url !== GEMINI_INTERACTIONS_URL) {
        throw new Error(`Unexpected upstream call: ${url}`);
      }
      const reqBody = JSON.parse(String(init?.body)) as { input: string };
      if (reqBody.input.includes('Determine whether')) {
        return makeGeminiResponse({
          relevant: true,
          reason: 'Official Apple App Store Connect SDK compliance update.',
        });
      }
      return makeGeminiResponse({
        type: 'deadline',
        platform: 'ios',
        regions: [],
        effective_date: '2026-04-28',
        affects: {
          permissions: [],
          sdks: [],
          target_api: null,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'App Store bắt buộc build bằng Xcode 26 SDK từ 28/04/2026',
        summary_vi:
          'Ứng dụng gửi lên App Store Connect chưa chuyển sang Xcode 26 SDK sẽ bị từ chối tự động.',
        evidence_quote:
          'Apps that have not migrated to Xcode 26 SDKs by the deadline will receive automated App Store Connect upload rejections.',
        confidence: 0.96,
      });
    });

    const classifyRes = await callWorker('/api/admin/classify', env, {
      method: 'POST',
      headers: { 'X-Admin-Token': 'test-admin-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit: 5 }),
    });
    expect(classifyRes.status).toBe(200);
    const classified = classifyBatchResponseSchema.parse(await classifyRes.json());
    expect(classified.data.processed).toBe(2);
    expect(classified.data.relevant).toBe(2);

    const eventsRes = await callWorker('/api/events?platform=ios', env);
    const events = listEventsResponseSchema.parse(await eventsRes.json());
    expect(events.pagination.total).toBe(2);
    expect(events.data.every((evt) => evt.hasOfficial && evt.effectiveDate === '2026-04-28')).toBe(
      true,
    );
  }, 15_000);
});
