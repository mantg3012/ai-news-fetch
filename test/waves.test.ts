import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleApiRequest } from '../src/api/router';
import { getSourcesConfig } from '../src/config';
import { apiErrorResponseSchema, detectWavesResponseSchema } from '../src/contracts';
import { RadarRepository } from '../src/db/repo';
import { GEMINI_INTERACTIONS_URL } from '../src/llm';
import { detectCommunityWaves } from '../src/pipeline/cluster';
import { resetAndSeedDb } from './helpers/db';

function makeGeminiResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      id: 'v1_wave_test',
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        },
      ],
      usage: {
        total_input_tokens: 320,
        total_output_tokens: 140,
        total_thought_tokens: 20,
        total_cached_tokens: 0,
        total_tokens: 480,
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

async function seedCommunityItems(
  items: Array<{
    id: string;
    sourceId: string;
    url: string;
    title: string;
    body: string;
    fetchedAt: string;
    keywordHits: string[];
    triageResult?: string | null;
  }>,
): Promise<void> {
  const repo = new RadarRepository(env.DB);
  await repo.syncSources(getSourcesConfig());

  await env.DB.batch(
    items.map((item) =>
      env.DB.prepare(
        `INSERT INTO items (
           id, source_id, url, title, body, fetched_at, content_hash, keyword_hits, triage_result, event_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).bind(
        item.id,
        item.sourceId,
        item.url,
        item.title,
        item.body,
        item.fetchedAt,
        `hash_${item.id}`,
        JSON.stringify(item.keywordHits),
        item.triageResult ?? 'irrelevant',
      ),
    ),
  );
}

describe('Community Wave Detector (src/pipeline/cluster.ts & POST /api/admin/waves)', () => {
  const fixedNow = new Date('2026-12-08T03:00:00.000Z');

  beforeEach(async () => {
    await resetAndSeedDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('makes 0 LLM calls when fewer than minClusterSize unassigned community items exist', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    await seedCommunityItems([
      {
        id: 'single_forum_item',
        sourceId: 'forum_apple_app_review',
        url: 'https://developer.apple.com/forums/thread/900001',
        title: 'One isolated App Review question',
        body: 'Just asking about sandbox subscriptions in App Review.',
        fetchedAt: '2026-12-08T01:00:00.000Z',
        keywordHits: ['app review'],
      },
    ]);

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await detectCommunityWaves(env, {
        now: fixedNow,
        llmOptions: { fetchImpl: fetchSpy },
      });

      expect(result.scannedItems).toBe(1);
      expect(result.platformsAnalyzed).toEqual([]);
      expect(result.wavesDetected).toBe(0);
      expect(result.itemsLinked).toBe(0);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('clusters multi-post waves per platform, enforces guardrails, absorbs follow-ups idempotently, and cascades fallback', async () => {
    await seedCommunityItems([
      {
        id: 'ios_wait_1',
        sourceId: 'forum_apple_app_review',
        url: 'https://developer.apple.com/forums/thread/101',
        title: 'App stuck in Waiting for Review for 8 days',
        body: 'Our iOS app update has been in Waiting for Review since Nov 29.',
        fetchedAt: '2026-12-08T01:00:00.000Z',
        keywordHits: ['app review'],
      },
      {
        id: 'ios_wait_2',
        sourceId: 'forum_apple_app_review',
        url: 'https://developer.apple.com/forums/thread/102',
        title: 'Waiting for Review since Nov 26 even with expedited request',
        body: 'Expedited review queue unanswered for over a week.',
        fetchedAt: '2026-12-08T01:05:00.000Z',
        keywordHits: ['app review'],
      },
      {
        id: 'ios_wait_3',
        sourceId: 'forum_hn_app_store',
        url: 'https://news.ycombinator.com/item?id=555001',
        title: 'Ask HN: App Store review backlog stuck 10 days?',
        body: 'Anyone else stuck in App Review waiting queue this week?',
        fetchedAt: '2026-12-08T01:10:00.000Z',
        keywordHits: ['app review'],
      },
      {
        id: 'ios_unrelated',
        sourceId: 'forum_apple_app_review',
        url: 'https://developer.apple.com/forums/thread/103',
        title: 'How to test sandbox subscription renewals',
        body: 'How do you configure sandbox subscriptions for App Review?',
        fetchedAt: '2026-12-08T01:15:00.000Z',
        keywordHits: ['app review'],
      },
      {
        id: 'and_dda_1',
        sourceId: 'forum_play_dev_community',
        url: 'https://support.google.com/googleplay/android-developer/thread/201',
        title: 'Developer account terminated under DDA Section 11.4',
        body: 'Account terminated 12 days after identity verification under DDA Section 11.4.',
        fetchedAt: '2026-12-08T01:20:00.000Z',
        keywordHits: ['terminated', 'policy'],
      },
      {
        id: 'and_dda_2',
        sourceId: 'forum_play_dev_community',
        url: 'https://support.google.com/googleplay/android-developer/thread/202',
        title: 'Another Play Console termination under DDA 11.4',
        body: 'Our compliant studio account was suddenly terminated citing DDA Section 11.4.',
        fetchedAt: '2026-12-08T01:25:00.000Z',
        keywordHits: ['terminated', 'policy'],
      },
    ]);

    const calledModels: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const sent = JSON.parse(String(init?.body)) as { model: string; input: string };
      calledModels.push(sent.model);

      // Exercise 3-tier fallback on the iOS call (hydrogen 503 -> 3.8-flash 503 -> 3.5-flash-lite 200)
      if (
        sent.input.includes('platform "ios"') &&
        (sent.model === 'gemini-4-hydrogen' || sent.model === 'gemini-3.8-flash')
      ) {
        return new Response('High demand', { status: 503 });
      }

      if (sent.input.includes('platform "ios"')) {
        return makeGeminiResponse({
          waves: [
            {
              slug: 'app-review-waiting-backlog',
              type: 'enforcement_wave',
              title_vi: 'Cộng đồng App Store phản ánh tình trạng kẹt hàng chờ App Review 6–10 ngày',
              summary_vi:
                'Nhiều nhà phát triển trên Apple Forums và Hacker News cùng báo cáo bản cập nhật bị treo trạng thái Waiting for Review nhiều ngày không phản hồi.',
              item_ids: ['ios_wait_1', 'ios_wait_2', 'ios_wait_3', 'hallucinated_fake_id'],
              affects: {
                permissions: [],
                sdks: [],
                target_api: null,
                app_categories: [],
                account_types: [],
              },
              confidence: 0.88,
            },
            {
              // Should be dropped by guardrail: only 1 valid item (ios_wait_1 already assigned, fake_2 invalid)
              slug: 'bogus-single-wave',
              type: 'other',
              title_vi: 'Cụm giả chỉ có 1 bài',
              summary_vi: 'Cụm này phải bị bộ lọc guardrail loại bỏ.',
              item_ids: ['ios_unrelated', 'fake_2'],
              affects: {
                permissions: [],
                sdks: [],
                target_api: null,
                app_categories: [],
                account_types: [],
              },
              confidence: 0.6,
            },
          ],
        });
      }

      return makeGeminiResponse({
        waves: [
          {
            slug: 'play-dda-11-4-terminations',
            type: 'mass_removal',
            title_vi: 'Cộng đồng Google Play báo cáo hàng loạt tài khoản bị chấm dứt theo DDA 11.4',
            summary_vi:
              'Nhiều tài khoản nhà phát triển phản ánh bị khoá vĩnh viễn theo điều khoản DDA Section 11.4 ngay sau khi hoàn tất xác minh.',
            item_ids: ['and_dda_1', 'and_dda_2'],
            affects: {
              permissions: [],
              sdks: [],
              target_api: null,
              app_categories: [],
              account_types: ['personal', 'organization'],
            },
            confidence: 0.85,
          },
        ],
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await detectCommunityWaves(env, {
        now: fixedNow,
        llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
      });

      expect(result.scannedItems).toBe(6);
      expect(result.platformsAnalyzed.sort()).toEqual(['android', 'ios']);
      expect(result.wavesDetected).toBe(2);
      expect(result.itemsLinked).toBe(5);
      // Confirm 3-tier fallback ran for iOS
      expect(calledModels).toContain('gemini-3.5-flash-lite');

      const repo = new RadarRepository(env.DB);
      const iosWave = await repo.getEventDetail('evt_wave_ios_app-review-waiting-backlog');
      expect(iosWave).not.toBeNull();
      expect(iosWave?.hasOfficial).toBe(false);
      expect(iosWave?.effectiveDate).toBeNull();
      expect(iosWave?.corroboration).toBe(3);
      expect(iosWave?.status).toBe('monitoring');
      expect(iosWave?.items).toHaveLength(3);

      const androidWave = await repo.getEventDetail('evt_wave_android_play-dda-11-4-terminations');
      expect(androidWave).not.toBeNull();
      expect(androidWave?.hasOfficial).toBe(false);
      expect(androidWave?.effectiveDate).toBeNull();
      expect(androidWave?.corroboration).toBe(2);
      expect(androidWave?.items).toHaveLength(2);

      // Unrelated single post stays untouched (`irrelevant`, `event_id = NULL`)
      const unrelatedRow = await env.DB.prepare(
        `SELECT triage_result, event_id FROM items WHERE id = 'ios_unrelated'`,
      ).first<{ triage_result: string | null; event_id: string | null }>();
      expect(unrelatedRow).toEqual({ triage_result: 'irrelevant', event_id: null });

      // Follow-up run: add 1 more iOS waiting thread and verify it attaches to existing open wave
      await seedCommunityItems([
        {
          id: 'ios_wait_4',
          sourceId: 'forum_apple_app_review',
          url: 'https://developer.apple.com/forums/thread/104',
          title: 'Still Waiting for Review after 9 days',
          body: 'Another submission stuck in Waiting for Review queue.',
          fetchedAt: '2026-12-08T02:30:00.000Z',
          keywordHits: ['app review'],
        },
      ]);

      let capturedFollowupPrompt = '';
      const followupFetch: typeof fetch = async (_input, init) => {
        const sent = JSON.parse(String(init?.body)) as { input: string };
        capturedFollowupPrompt = sent.input;
        return makeGeminiResponse({
          waves: [
            {
              slug: 'app-review-waiting-backlog',
              type: 'enforcement_wave',
              title_vi: 'Cộng đồng App Store phản ánh tình trạng kẹt hàng chờ App Review 6–10 ngày',
              summary_vi:
                'Thêm báo cáo mới từ cộng đồng cho thấy tình trạng kẹt Waiting for Review trên App Store vẫn tiếp diễn.',
              item_ids: ['ios_wait_4'],
              affects: {
                permissions: [],
                sdks: [],
                target_api: null,
                app_categories: [],
                account_types: [],
              },
              confidence: 0.9,
            },
          ],
        });
      };

      const followup = await detectCommunityWaves(env, {
        now: fixedNow,
        llmOptions: { fetchImpl: followupFetch, sleep: async () => undefined },
      });

      expect(capturedFollowupPrompt).toContain('<existing_open_waves>');
      expect(capturedFollowupPrompt).toContain('slug="app-review-waiting-backlog"');
      expect(followup.wavesDetected).toBe(1);
      expect(followup.waves[0]?.isNewEvent).toBe(false);
      expect(followup.waves[0]?.corroboration).toBe(4);

      const updatedIosWave = await repo.getEventDetail('evt_wave_ios_app-review-waiting-backlog');
      expect(updatedIosWave?.corroboration).toBe(4);
      expect(updatedIosWave?.items).toHaveLength(4);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('POST /api/admin/waves enforces X-Admin-Token and supports dryRun without mutating D1', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const unauth = await handleApiRequest(
        new Request('http://localhost/api/admin/waves', { method: 'POST' }),
        env,
      );
      expect(unauth.status).toBe(401);
      expect(apiErrorResponseSchema.parse(await unauth.json()).error.code).toBe('UNAUTHORIZED');

      await seedCommunityItems([
        {
          id: 'wave_dry_1',
          sourceId: 'forum_play_dev_community',
          url: 'https://support.google.com/googleplay/android-developer/thread/301',
          title: 'Organization verification stuck on step 2',
          body: 'Cannot pass Play Console developer verification for org account.',
          fetchedAt: '2026-12-08T02:00:00.000Z',
          keywordHits: ['developer verification'],
        },
        {
          id: 'wave_dry_2',
          sourceId: 'forum_play_dev_community',
          url: 'https://support.google.com/googleplay/android-developer/thread/302',
          title: 'Google Play org verification error loop',
          body: 'Another organization account stuck in developer verification loop.',
          fetchedAt: '2026-12-08T02:05:00.000Z',
          keywordHits: ['developer verification'],
        },
      ]);

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url !== GEMINI_INTERACTIONS_URL) {
          throw new Error(`Unexpected fetch URL: ${url}`);
        }
        return makeGeminiResponse({
          waves: [
            {
              slug: 'play-org-verification-stuck',
              type: 'enforcement_wave',
              title_vi: 'Cộng đồng Google Play phản ánh lỗi kẹt xác minh tài khoản Organization',
              summary_vi:
                'Nhiều nhà phát triển báo cáo quá trình xác minh tài khoản doanh nghiệp trên Play Console bị lặp lỗi.',
              item_ids: ['wave_dry_1', 'wave_dry_2'],
              affects: {
                permissions: [],
                sdks: [],
                target_api: null,
                app_categories: [],
                account_types: ['organization'],
              },
              confidence: 0.84,
            },
          ],
        });
      });

      const okRes = await handleApiRequest(
        new Request('http://localhost/api/admin/waves', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Token': 'test-admin-token',
          },
          body: JSON.stringify({ windowDays: 7, minClusterSize: 2, dryRun: true }),
        }),
        env,
      );
      expect(okRes.status).toBe(200);
      const parsed = detectWavesResponseSchema.parse(await okRes.json());
      expect(parsed.data.dryRun).toBe(true);
      expect(parsed.data.wavesDetected).toBe(1);
      expect(parsed.data.waves[0]?.eventId).toBe('evt_wave_android_play-org-verification-stuck');

      // dryRun must NOT persist event to D1
      const repo = new RadarRepository(env.DB);
      expect(await repo.getEventDetail('evt_wave_android_play-org-verification-stuck')).toBeNull();
    } finally {
      logSpy.mockRestore();
    }
  });
});
