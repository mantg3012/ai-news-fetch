import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApiRequest } from '../src/api/router';
import {
  apiErrorResponseSchema,
  classifyBatchResponseSchema,
  getAppImpactsResponseSchema,
  getEventDetailResponseSchema,
  healthResponseSchema,
  listAppsResponseSchema,
  listEventsResponseSchema,
  listItemsResponseSchema,
  patchEventResponseSchema,
} from '../src/contracts';
import worker from '../src/index';
import { resetAndSeedDb } from './helpers/db';

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(`http://localhost${path}`, init));
}

describe('HTTP REST API (Cloudflare Workers + D1 integration)', () => {
  beforeEach(async () => {
    await resetAndSeedDb();
  });

  it('GET /health and GET /api/health return live D1 source health and degraded status', async () => {
    const res = await fetchApi('/health');
    expect(res.status).toBe(200);
    const healthy = healthResponseSchema.parse(await res.json());
    expect(healthy.status).toBe('ok');
    expect(healthy.sources).toHaveLength(7);

    await env.DB.prepare(
      `UPDATE sources
       SET consecutive_failures = 3, last_error = 'Timeout'
       WHERE id = 'android_dev_blog'`,
    ).run();

    const degradedRes = await fetchApi('/api/health');
    expect(degradedRes.status).toBe(200);
    const degraded = healthResponseSchema.parse(await degradedRes.json());
    expect(degraded.status).toBe('degraded');
    expect(degraded.sources.find((s) => s.id === 'android_dev_blog')?.consecutiveFailures).toBe(3);
  });

  it('GET /api/events supports filtering, sorting, pagination, and query validation', async () => {
    const allRes = await fetchApi('/api/events?sort=severity&limit=2&offset=0');
    expect(allRes.status).toBe(200);
    const page1 = listEventsResponseSchema.parse(await allRes.json());
    expect(page1.data.map((e) => e.id)).toEqual(['evt_target_api_35', 'evt_play_fgs_enforcement']);
    expect(page1.data[0]?.directImpactCount).toBe(2);
    expect(page1.pagination).toEqual({ total: 3, limit: 2, offset: 0, hasMore: true });

    const page2Res = await fetchApi('/api/events?sort=severity&limit=2&offset=2');
    const page2 = listEventsResponseSchema.parse(await page2Res.json());
    expect(page2.data.map((e) => e.id)).toEqual(['evt_ios_privacy_manifest']);
    expect(page2.pagination).toEqual({ total: 3, limit: 2, offset: 2, hasMore: false });

    const byDeadlineRes = await fetchApi('/api/events?sort=effective_date');
    const byDeadline = listEventsResponseSchema.parse(await byDeadlineRes.json());
    expect(byDeadline.data.map((e) => e.id)).toEqual([
      'evt_play_fgs_enforcement',
      'evt_ios_privacy_manifest',
      'evt_target_api_35',
    ]);

    const filteredRes = await fetchApi(
      '/api/events?platform=android&minSeverity=80&packageName=com.example.translator&q=targetSdk',
    );
    const filtered = listEventsResponseSchema.parse(await filteredRes.json());
    expect(filtered.data).toHaveLength(1);
    expect(filtered.data[0]?.id).toBe('evt_target_api_35');

    const badRes = await fetchApi('/api/events?limit=999');
    expect(badRes.status).toBe(400);
    const badError = apiErrorResponseSchema.parse(await badRes.json());
    expect(badError.error.code).toBe('BAD_REQUEST');
  });

  it('GET /api/events/:id returns evidence items and app impacts, and 404 when missing', async () => {
    const res = await fetchApi('/api/events/evt_target_api_35');
    expect(res.status).toBe(200);
    const payload = getEventDetailResponseSchema.parse(await res.json());

    expect(payload.data.id).toBe('evt_target_api_35');
    expect(payload.data.items).toHaveLength(1);
    expect(payload.data.items[0]?.diffBefore).toContain('API level 34');
    expect(payload.data.items[0]?.keywordHits).toEqual(['target api', 'deadline', 'policy']);
    expect(payload.data.items[0]?.confidence).toBe(0.96);
    expect(payload.data.impacts).toHaveLength(2);
    expect(payload.data.impacts.map((i) => i.appName)).toEqual(['Voice Recorder', 'Translator']);

    const missingRes = await fetchApi('/api/events/evt_does_not_exist');
    expect(missingRes.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingRes.json()).error.code).toBe('NOT_FOUND');
  });

  it('PATCH /api/events/:id updates event status, writes feedback audit row, and validates input', async () => {
    const res = await fetchApi('/api/events/evt_target_api_35', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done', feedback: 'seen', ackBy: 'ou_pm_01' }),
    });
    expect(res.status).toBe(200);
    const updated = patchEventResponseSchema.parse(await res.json());
    expect(updated.data.status).toBe('done');

    const alertRow = await env.DB.prepare(
      `SELECT event_id, channel, ack_by, feedback FROM alerts WHERE event_id = 'evt_target_api_35'`,
    ).first<{ event_id: string; channel: string; ack_by: string; feedback: string }>();
    expect(alertRow).toEqual({
      event_id: 'evt_target_api_35',
      channel: 'web_ui',
      ack_by: 'ou_pm_01',
      feedback: 'seen',
    });

    const emptyBodyRes = await fetchApi('/api/events/evt_target_api_35', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(emptyBodyRes.status).toBe(400);

    const notFoundRes = await fetchApi('/api/events/evt_missing', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'dismissed' }),
    });
    expect(notFoundRes.status).toBe(404);
  });

  it('GET /api/items filters by triageResult (pending/relevant) and sourceId', async () => {
    const pendingRes = await fetchApi('/api/items?triageResult=pending');
    expect(pendingRes.status).toBe(200);
    const pending = listItemsResponseSchema.parse(await pendingRes.json());
    expect(pending.pagination.total).toBe(2);
    expect(pending.data.every((item) => item.triageResult === null)).toBe(true);

    const relevantRes = await fetchApi(
      '/api/items?triageResult=relevant&sourceId=apple_review_guidelines',
    );
    const relevant = listItemsResponseSchema.parse(await relevantRes.json());
    expect(relevant.data).toHaveLength(1);
    expect(relevant.data[0]?.id).toBe('item_seed_003');
  });

  it('GET /api/apps and GET /api/apps/:packageName/impacts return app profiles and sorted impacts', async () => {
    const appsRes = await fetchApi('/api/apps');
    expect(appsRes.status).toBe(200);
    const apps = listAppsResponseSchema.parse(await appsRes.json());
    expect(apps.data.map((a) => a.packageName)).toEqual([
      'com.example.scanner',
      'com.example.translator',
      'com.example.recorder',
    ]);

    const impactsRes = await fetchApi('/api/apps/com.example.translator/impacts');
    expect(impactsRes.status).toBe(200);
    const appImpacts = getAppImpactsResponseSchema.parse(await impactsRes.json());
    expect(appImpacts.data.app.name).toBe('Translator');
    expect(appImpacts.data.impacts.map((i) => i.impact)).toEqual(['direct', 'possible']);
    expect(appImpacts.data.impacts[0]?.event.id).toBe('evt_target_api_35');

    const missingRes = await fetchApi('/api/apps/com.example.unknown/impacts');
    expect(missingRes.status).toBe(404);
  });

  it('POST /api/admin/classify enforces X-Admin-Token, validates payload, and classifies pending items', async () => {
    const unauthRes = await fetchApi('/api/admin/classify', { method: 'POST' });
    expect(unauthRes.status).toBe(401);
    expect(apiErrorResponseSchema.parse(await unauthRes.json()).error.code).toBe('UNAUTHORIZED');

    const wrongTokenRes = await fetchApi('/api/admin/classify', {
      method: 'POST',
      headers: { 'X-Admin-Token': 'wrong-token' },
    });
    expect(wrongTokenRes.status).toBe(401);

    const invalidLimitRes = await fetchApi('/api/admin/classify', {
      method: 'POST',
      headers: {
        'X-Admin-Token': 'test-admin-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ limit: 50 }),
    });
    expect(invalidLimitRes.status).toBe(400);

    let callIndex = 0;
    const geminiReplies: unknown[] = [
      { relevant: true, reason: 'Official Play Data safety account deletion rule.' },
      {
        type: 'enforcement_wave',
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
        title_vi: 'Google Play kiểm tra tự động link xóa tài khoản',
        summary_vi:
          'Google Play sẽ tự động kiểm tra link xóa tài khoản trong biểu mẫu Data safety.',
        evidence_quote:
          'Google Play will begin automated verification of in-app and web account deletion links listed in the Data safety form.',
        confidence: 0.93,
      },
      { relevant: false, reason: 'Informational billing sheet reminder only.' },
    ];

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const payload = geminiReplies[callIndex] ?? geminiReplies[geminiReplies.length - 1];
      callIndex += 1;
      return new Response(
        JSON.stringify({
          id: `v1_mock_${callIndex}`,
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [{ type: 'text', text: JSON.stringify(payload) }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const validRes = await handleApiRequest(
        new Request('http://localhost/api/admin/classify', {
          method: 'POST',
          headers: { 'X-Admin-Token': 'test-admin-token' },
        }),
        env,
      );
      expect(validRes.status).toBe(200);
      const payload = classifyBatchResponseSchema.parse(await validRes.json());
      expect(payload.data.processed).toBe(2);
      expect(payload.data.relevant).toBe(1);
      expect(payload.data.irrelevant).toBe(1);
      expect(payload.data.failed).toBe(0);
      expect(payload.data.remaining).toBe(0);
      expect(payload.data.dryRun).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      const createdEventId = payload.data.results.find(
        (r) => r.itemId === 'item_seed_005',
      )?.eventId;
      expect(createdEventId).toBe('evt_seed_hash_005');

      const detailRes = await fetchApi(`/api/events/${createdEventId}`);
      expect(detailRes.status).toBe(200);
      const detail = getEventDetailResponseSchema.parse(await detailRes.json());
      expect(detail.data.titleVi).toContain('xóa tài khoản');
      expect(detail.data.items).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('scheduled() skips safely without GEMINI_API_KEY and runs classify batch when configured', async () => {
    const controller = {
      cron: '0 * * * *',
      scheduledTime: Date.now(),
      noRetry: () => undefined,
    } as ScheduledController;
    const ctx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
      props: {},
    } as unknown as ExecutionContext;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          id: 'v1_sched',
          status: 'completed',
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({ relevant: false, reason: 'Scheduled triage skip.' }),
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const isolatedEnv = { ...env, SELF: undefined };
      await worker.scheduled?.(controller, { ...isolatedEnv, GEMINI_API_KEY: undefined }, ctx);
      expect(fetchSpy).not.toHaveBeenCalled();

      await worker.scheduled?.(controller, isolatedEnv, ctx);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('handles CORS preflight, disallowed origins, 405, and 404 properly', async () => {
    const preflightRes = await fetchApi('/api/events', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173' },
    });
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
    expect(preflightRes.headers.get('Vary')).toBe('Origin');

    const disallowedRes = await fetchApi('/api/events', {
      headers: { Origin: 'https://evil.example' },
    });
    expect(disallowedRes.status).toBe(200);
    expect(disallowedRes.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const wrongMethodRes = await fetchApi('/api/events', { method: 'DELETE' });
    expect(wrongMethodRes.status).toBe(405);
    expect(apiErrorResponseSchema.parse(await wrongMethodRes.json()).error.code).toBe(
      'METHOD_NOT_ALLOWED',
    );

    const unknownRouteRes = await fetchApi('/api/does-not-exist');
    expect(unknownRouteRes.status).toBe(404);
  });
});
