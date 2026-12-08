import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getKeywordsConfig, type SourceConfig } from '../src/config';
import type { AppDto } from '../src/contracts';
import { RadarRepository } from '../src/db/repo';
import type { Env } from '../src/env';
import { classifyPendingItems, resolveOrCreateEventId } from '../src/pipeline/classify';
import {
  EVIDENCE_MISMATCH_CONFIDENCE_CAP,
  extractPolicy,
  normalizeForQuoteMatch,
  verifyEvidenceQuote,
  type ExtractedPolicy,
} from '../src/pipeline/extract';
import type { NormalizedItem } from '../src/pipeline/normalize';
import {
  assessAppImpact,
  computeSeverity,
  deriveInitialEventStatus,
  scoreEvent,
} from '../src/pipeline/score';
import { evaluateKeywordRules, triageItem } from '../src/pipeline/triage';
import { resetAndSeedDb } from './helpers/db';

function makeGeminiOkResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      id: 'v1_test_interaction',
      status: 'completed',
      steps: [
        {
          type: 'model_output',
          content: [{ type: 'text', text: JSON.stringify(payload) }],
        },
      ],
      usage: {
        total_input_tokens: 100,
        total_output_tokens: 40,
        total_thought_tokens: 5,
        total_cached_tokens: 0,
        total_tokens: 145,
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

function makeSampleItem(overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    sourceId: 'play_policy_deadlines',
    url: 'https://play.google.com/about/updates-resources/updates/#target-api-35',
    canonicalUrl: 'https://play.google.com/about/updates-resources/updates/#target-api-35',
    title: 'Target API level 35 requirement',
    body: 'Starting August 31, 2026, new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
    contentHash: 'hash_sample_001',
    keywordHits: [],
    fetchedAt: '2026-12-07T02:00:00.000Z',
    ...overrides,
  };
}

const OFFICIAL_ANDROID_SOURCE: Pick<SourceConfig, 'id' | 'name' | 'platform' | 'trust' | 'url'> = {
  id: 'play_policy_deadlines',
  name: 'Google Play – Policy Deadlines',
  platform: 'android',
  trust: 'official',
  url: 'https://play.google.com/about/updates-resources/updates/',
};

const COMMUNITY_ANDROID_SOURCE: Pick<SourceConfig, 'id' | 'name' | 'platform' | 'trust' | 'url'> = {
  id: 'reddit_androiddev',
  name: 'r/androiddev',
  platform: 'android',
  trust: 'community',
  url: 'https://www.reddit.com/r/androiddev/',
};

describe('triage.ts (rule-first + fast Gemini triage)', () => {
  const keywords = getKeywordsConfig();

  it('rejects empty bodies, excluded terms, and non-matching items with 0 LLM calls', async () => {
    const fetchSpy = vi.fn<typeof fetch>();

    const emptyRes = await triageItem(makeSampleItem({ body: '   ' }), keywords, env, {
      llmOptions: { fetchImpl: fetchSpy },
    });
    expect(emptyRes.relevant).toBe(false);
    expect(emptyRes.reason).toContain('empty');

    const hiringRes = await triageItem(
      makeSampleItem({
        title: 'Android Policy Engineer Hiring Now',
        body: 'Great remote job opportunity working on Play Console compliance tools.',
      }),
      keywords,
      env,
      { llmOptions: { fetchImpl: fetchSpy } },
    );
    expect(hiringRes.relevant).toBe(false);
    expect(hiringRes.reason).toContain('Excluded');

    const noKeywordRes = await triageItem(
      makeSampleItem({
        title: 'Compose animation tips',
        body: 'Use spring physics in Jetpack Compose for smoother scrolling.',
        keywordHits: ['policy'], // Intentionally stale to verify rule-first re-evaluates body
      }),
      keywords,
      env,
      { llmOptions: { fetchImpl: fetchSpy } },
    );
    expect(noKeywordRes.relevant).toBe(false);
    expect(noKeywordRes.reason).toContain('No include keywords');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not falsely exclude Android technical terms like JobScheduler', () => {
    const ruleEval = evaluateKeywordRules(
      'Background policy update for JobScheduler',
      'New Google Play policy restrictions apply to JobScheduler and foreground service tasks.',
      keywords,
    );
    expect(ruleEval.passed).toBe(true);
    expect(ruleEval.matchedExclude).toEqual([]);
    expect(ruleEval.matchedInclude).toContain('policy');
    expect(ruleEval.matchedInclude).toContain('foreground service');
  });

  it('calls fast Gemini model when keyword rules pass', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () =>
      makeGeminiOkResponse({
        relevant: true,
        reason: 'Announces mandatory Google Play target API 35 deadline.',
      }),
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await triageItem(makeSampleItem(), keywords, env, {
        source: OFFICIAL_ANDROID_SOURCE,
        llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        relevant: true,
        reason: 'Announces mandatory Google Play target API 35 deadline.',
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('matches real-world store compliance updates while rejecting unrelated engineering case studies', () => {
    const playQuality = evaluateKeywordRules(
      'Elevating apps: New adaptive quality standards on Google Play',
      'Google Play is introducing new adaptive app quality requirements that go into effect April 2027.',
      keywords,
    );
    expect(playQuality.passed).toBe(true);
    expect(playQuality.matchedInclude).toContain('quality standard');
    expect(playQuality.matchedInclude).toContain('requirement');

    const devVerification = evaluateKeywordRules(
      'Expanding Android developer verification in 2027',
      'Our user protections successfully went live on September 30 across Brazil, Indonesia, Singapore, and Thailand.',
      keywords,
    );
    expect(devVerification.passed).toBe(true);
    expect(devVerification.matchedInclude).toContain('developer verification');

    const appleTax = evaluateKeywordRules(
      'Tax and price updates for apps, In-App Purchases, and subscriptions',
      'Your proceeds from the sale of eligible apps and In-App Purchases have been modified.',
      keywords,
    );
    expect(appleTax.passed).toBe(true);
    expect(appleTax.matchedInclude).toContain('in-app purchase');

    const cameraCaseStudy = evaluateKeywordRules(
      'How SmileID Scaled Identity Verification to 18,000+ Android Device Types with CameraX',
      'Identity verification apps for banking require clear, high-resolution face captures.',
      keywords,
    );
    expect(cameraCaseStudy.passed).toBe(false);
  });

  it('sends modified html_diff sections (with diffBefore) to LLM triage even without literal include keywords', async () => {
    const mockFetch = vi.fn<typeof fetch>(async () =>
      makeGeminiOkResponse({
        relevant: true,
        reason: 'Mandates minimum Xcode/iOS SDK version for App Store Connect uploads.',
      }),
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const noKeywordTitle = 'Minimum Xcode and iOS SDK build version';
      const noKeywordBody =
        'Starting April 28, 2026, apps uploaded to App Store Connect must be built with Xcode 16 and the iOS 18 SDK.';
      expect(evaluateKeywordRules(noKeywordTitle, noKeywordBody, keywords).passed).toBe(false);

      const result = await triageItem(
        makeSampleItem({
          sourceId: 'apple_upcoming_requirements',
          title: noKeywordTitle,
          body: noKeywordBody,
          diffBefore:
            'Starting April 24, 2025, apps uploaded to App Store Connect must use Xcode 15.',
        }),
        keywords,
        env,
        {
          llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
        },
      );

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(result.relevant).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('extract.ts (structured extraction + deterministic guardrails)', () => {
  it('matches quotes across Unicode NFC, smart quotes, dashes, and whitespace differences', () => {
    const body =
      'Starting August 31, 2026,\n\t“new apps” and app updates — submitted to Google Play — must target API 35.';
    const quote = '"new apps" and app updates - submitted to Google Play - must target API 35.';
    expect(normalizeForQuoteMatch(body)).toContain(normalizeForQuoteMatch(quote));
    expect(verifyEvidenceQuote(quote, body, null)).toBe(true);
    expect(verifyEvidenceQuote('completely fabricated sentence', body, 'Target API')).toBe(false);
  });

  it('hard-forces effective_date = null for non-official sources and caps confidence on unverified quote', async () => {
    const mockFetch: typeof fetch = async () =>
      makeGeminiOkResponse({
        type: 'enforcement_wave',
        platform: 'android',
        regions: ['US', 'us'],
        effective_date: '2026-09-15', // Hallucinated date from community source!
        affects: {
          permissions: ['RECORD_AUDIO', 'record_audio'],
          sdks: ['admob'],
          target_api: null,
          app_categories: ['TOOLS'],
          account_types: [],
        },
        title_vi: 'Cộng đồng báo cáo làn sóng từ chối quyền RECORD_AUDIO',
        summary_vi:
          'Nhiều nhà phát triển trên Reddit phản ánh ứng dụng dùng RECORD_AUDIO bị từ chối đột ngột.',
        evidence_quote: 'This sentence does not exist anywhere in the post body.',
        confidence: 0.92,
      });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const extracted = await extractPolicy(
        makeSampleItem({
          sourceId: 'reddit_androiddev',
          title: 'Anyone else seeing sudden Play rejections for audio apps?',
          body: 'Our voice app was rejected today with an enforcement notice about permissions.',
        }),
        COMMUNITY_ANDROID_SOURCE,
        env,
        { llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined } },
      );

      // Guardrail #1: non-official MUST force effective_date = null
      expect(extracted.effective_date).toBeNull();
      // Guardrail #2: unverified quote MUST cap confidence <= 0.4
      expect(extracted.confidence).toBe(EVIDENCE_MISMATCH_CONFIDENCE_CAP);
      // Arrays deduplicated case-insensitively
      expect(extracted.regions).toEqual(['US']);
      expect(extracted.affects.permissions).toEqual(['RECORD_AUDIO']);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('preserves official effective_date and confidence when evidence_quote matches body', async () => {
    const mockFetch: typeof fetch = async () =>
      makeGeminiOkResponse({
        type: 'deadline',
        platform: 'android',
        regions: [],
        effective_date: '2026-08-31',
        affects: {
          permissions: [],
          sdks: [],
          target_api: 35,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'Google Play bắt buộc targetSdk 35 từ 31/08/2026',
        summary_vi:
          'Mọi ứng dụng mới và bản cập nhật gửi lên Google Play phải target API 35 từ 31/08/2026.',
        evidence_quote:
          'new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
        confidence: 0.96,
      });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const extracted = await extractPolicy(makeSampleItem(), OFFICIAL_ANDROID_SOURCE, env, {
        llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
      });

      expect(extracted.effective_date).toBe('2026-08-31');
      expect(extracted.confidence).toBe(0.96);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('falls back to gemini-3.8-flash when primary extract model returns transient 503', async () => {
    const calledModels: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const sent = JSON.parse(String(init?.body)) as { model: string };
      calledModels.push(sent.model);
      if (sent.model === 'gemini-4-hydrogen') {
        return new Response(
          JSON.stringify({
            error: { code: 503, status: 'UNAVAILABLE', message: 'High demand' },
          }),
          { status: 503 },
        );
      }
      return makeGeminiOkResponse({
        type: 'deadline',
        platform: 'android',
        regions: [],
        effective_date: '2026-08-31',
        affects: {
          permissions: [],
          sdks: [],
          target_api: 35,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'Google Play bắt buộc nâng targetSdk 35',
        summary_vi: 'Ứng dụng trên Google Play phải target Android 15 (API 35) từ 31/08/2026.',
        evidence_quote:
          'new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
        confidence: 0.94,
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const extracted = await extractPolicy(makeSampleItem(), OFFICIAL_ANDROID_SOURCE, env, {
        llmOptions: { fetchImpl: mockFetch, maxRetries: 0, sleep: async () => undefined },
      });

      expect(calledModels).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
      expect(extracted.effective_date).toBe('2026-08-31');
      expect(extracted.affects.target_api).toBe(35);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('cascades through 3-tier Free Tier fallback chain (hydrogen -> 3.8-flash -> 3.5-flash-lite) and skips fallback on non-retryable 400', async () => {
    const calledModels: string[] = [];
    const mockFetch: typeof fetch = async (_input, init) => {
      const sent = JSON.parse(String(init?.body)) as { model: string };
      calledModels.push(sent.model);
      if (sent.model === 'gemini-4-hydrogen' || sent.model === 'gemini-3.8-flash') {
        return new Response(
          JSON.stringify({
            error: { code: 503, status: 'UNAVAILABLE', message: 'High demand' },
          }),
          { status: 503 },
        );
      }
      return makeGeminiOkResponse({
        type: 'deadline',
        platform: 'android',
        regions: [],
        effective_date: '2026-08-31',
        affects: {
          permissions: [],
          sdks: [],
          target_api: 35,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'Google Play bắt buộc nâng targetSdk 35',
        summary_vi: 'Ứng dụng trên Google Play phải target Android 15 (API 35) từ 31/08/2026.',
        evidence_quote:
          'new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
        confidence: 0.91,
      });
    };

    const envWithThreeTier: Env = {
      ...env,
      GEMINI_EXTRACT_MODEL: 'gemini-4-hydrogen',
      GEMINI_EXTRACT_FALLBACK_MODEL: 'gemini-3.8-flash,gemini-3.5-flash-lite',
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const extracted = await extractPolicy(
        makeSampleItem(),
        OFFICIAL_ANDROID_SOURCE,
        envWithThreeTier,
        {
          llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
        },
      );

      expect(calledModels).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.8-flash',
        'gemini-3.5-flash-lite',
      ]);
      expect(extracted.affects.target_api).toBe(35);

      // Non-retryable 400 on primary must NOT cascade to fallback tiers
      const badRequestModels: string[] = [];
      const badFetch: typeof fetch = async (_input, init) => {
        const sent = JSON.parse(String(init?.body)) as { model: string };
        badRequestModels.push(sent.model);
        return new Response(
          JSON.stringify({
            error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Bad schema' },
          }),
          { status: 400 },
        );
      };

      await expect(
        extractPolicy(makeSampleItem(), OFFICIAL_ANDROID_SOURCE, envWithThreeTier, {
          llmOptions: { fetchImpl: badFetch, sleep: async () => undefined },
        }),
      ).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 400, retryable: false });
      expect(badRequestModels).toEqual(['gemini-4-hydrogen']);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('score.ts (impact assessment, severity & initial status)', () => {
  const sampleApps: AppDto[] = [
    {
      packageName: 'com.example.translator',
      name: 'Translator',
      profile: {
        platforms: ['android', 'ios'],
        target_sdk: 34,
        permissions: ['RECORD_AUDIO', 'FOREGROUND_SERVICE_MICROPHONE'],
        sdks: ['firebase-analytics', 'admob'],
        category: 'TOOLS',
        markets: ['VN', 'US', 'JP'],
      },
      updatedAt: '2026-12-07T00:00:00.000Z',
    },
    {
      packageName: 'com.example.scanner',
      name: 'PDF Scanner',
      profile: {
        platforms: ['android', 'ios'],
        target_sdk: 35,
        permissions: ['CAMERA'],
        sdks: ['firebase-analytics', 'mlkit'],
        category: 'PRODUCTIVITY',
        markets: ['VN', 'DE'],
      },
      updatedAt: '2026-12-07T00:00:00.000Z',
    },
    {
      packageName: 'com.example.recorder',
      name: 'Voice Recorder',
      profile: {
        platforms: ['android'],
        target_sdk: 34,
        permissions: ['RECORD_AUDIO', 'FOREGROUND_SERVICE_MICROPHONE'],
        sdks: ['admob'],
        category: 'TOOLS',
        markets: ['VN', 'US', 'KR'],
      },
      updatedAt: '2026-12-07T00:00:00.000Z',
    },
  ];

  it('scores Android target_api deadline as direct impact for apps below target_sdk', async () => {
    const extracted: ExtractedPolicy = {
      type: 'deadline',
      platform: 'android',
      regions: [],
      effective_date: '2026-12-20',
      affects: {
        permissions: [],
        sdks: [],
        target_api: 35,
        app_categories: [],
        account_types: [],
      },
      title_vi: 'Bắt buộc nâng targetSdk 35',
      summary_vi: 'Cần nâng targetSdk lên 35 trước ngày 20/12/2026.',
      evidence_quote: 'must target API 35',
      confidence: 0.95,
    };

    const result = await scoreEvent(extracted, true, 1, env, {
      apps: sampleApps,
      now: new Date('2026-12-07T00:00:00.000Z'),
    });

    expect(result.impacts.map((i) => [i.packageName, i.impact])).toEqual([
      ['com.example.recorder', 'direct'],
      ['com.example.translator', 'direct'],
    ]);
    expect(result.impacts[0]?.dueDate).toBe('2026-12-20');
    expect(result.severity).toBe(100);
  });

  it('matches permissions ignoring android.permission prefix, respects platform & EU region', () => {
    const euIosPolicy: ExtractedPolicy = {
      type: 'policy_update',
      platform: 'ios',
      regions: ['EU'],
      effective_date: '2026-06-01',
      affects: {
        permissions: [],
        sdks: ['firebase_analytics'],
        target_api: null,
        app_categories: [],
        account_types: [],
      },
      title_vi: 'App Store EU cập nhật Privacy Manifest',
      summary_vi: 'Yêu cầu bổ sung Privacy Manifest tại EU.',
      evidence_quote: 'EU Privacy Manifest update',
      confidence: 0.9,
    };

    // Only scanner has market 'DE' (in EU) AND platform 'ios'
    expect(assessAppImpact(euIosPolicy, sampleApps[0]!, true)).toBeNull();
    expect(assessAppImpact(euIosPolicy, sampleApps[2]!, true)).toBeNull();
    const scannerImpact = assessAppImpact(euIosPolicy, sampleApps[1]!, true);
    expect(scannerImpact?.impact).toBe('possible');
    expect(scannerImpact?.reason).toContain('firebase-analytics');

    const permPolicy: ExtractedPolicy = {
      ...euIosPolicy,
      platform: 'android',
      regions: [],
      affects: {
        permissions: ['android.permission.FOREGROUND_SERVICE_MICROPHONE'],
        sdks: [],
        target_api: null,
        app_categories: [],
        account_types: [],
      },
    };
    const recorderImpact = assessAppImpact(permPolicy, sampleApps[2]!, false);
    expect(recorderImpact?.impact).toBe('direct');
    // Non-official source must never set dueDate on impact
    expect(recorderImpact?.dueDate).toBeNull();
  });

  it('penalizes low confidence and never escalates unverified extraction to action_needed', () => {
    const lowConfidence: ExtractedPolicy = {
      type: 'deadline',
      platform: 'android',
      regions: [],
      effective_date: '2026-12-15',
      affects: {
        permissions: ['RECORD_AUDIO'],
        sdks: [],
        target_api: null,
        app_categories: [],
        account_types: [],
      },
      title_vi: 'Cảnh báo độ tin cậy thấp',
      summary_vi: 'Trích xuất không khớp bằng chứng gốc.',
      evidence_quote: 'unverified',
      confidence: EVIDENCE_MISMATCH_CONFIDENCE_CAP,
    };

    const severity = computeSeverity({
      extracted: lowConfidence,
      hasOfficial: true,
      corroboration: 1,
      impacts: [
        {
          packageName: 'com.example.recorder',
          impact: 'direct',
          reason: 'RECORD_AUDIO',
          actionVi: 'Check',
          dueDate: '2026-12-15',
        },
      ],
      now: new Date('2026-12-07T00:00:00.000Z'),
    });
    expect(severity).toBeLessThan(85);

    const status = deriveInitialEventStatus({
      hasOfficial: true,
      severity: 90,
      confidence: EVIDENCE_MISMATCH_CONFIDENCE_CAP,
      directImpactCount: 2,
      corroboration: 1,
    });
    expect(status).toBe('monitoring');
  });
});

describe('classify.ts (batch orchestrator + D1 integration)', () => {
  beforeEach(async () => {
    await resetAndSeedDb();
  });

  it('supports dryRun without mutating D1 items or events', async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { input: string };
      if (body.input.includes('Determine whether')) {
        return makeGeminiOkResponse({ relevant: true, reason: 'Official store compliance rule.' });
      }
      return makeGeminiOkResponse({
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
        title_vi: 'Google Play kiểm tra tự động link xóa tài khoản',
        summary_vi:
          'Google Play bắt đầu xác minh tự động đường dẫn xóa tài khoản trong Data safety.',
        evidence_quote:
          'Google Play will begin automated verification of in-app and web account deletion links listed in the Data safety form.',
        confidence: 0.92,
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await classifyPendingItems(env, {
        limit: 1,
        dryRun: true,
        llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
      });

      expect(result.dryRun).toBe(true);
      expect(result.processed).toBe(1);
      expect(result.relevant).toBe(1);
      expect(result.remaining).toBe(2);
      expect(result.results[0]?.eventId).toMatch(/^evt_/);

      const repo = new RadarRepository(env.DB);
      expect(await repo.countPendingItems()).toBe(2);
      expect(await repo.getEventDetail(result.results[0]!.eventId!)).toBeNull();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('classifies pending items, persists events/impacts, stays idempotent, and marks poison pills as error', async () => {
    // Insert 1 non-keyword pending item and 1 item that will trigger a simulated LLM error
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO items (
           id, source_id, url, title, body, fetched_at, content_hash, triage_result
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).bind(
        'item_irrelevant_rule',
        'android_dev_blog',
        'https://android-developers.googleblog.com/2026/12/ui-tips.html',
        'Material 3 typography tips',
        'How to customize font families in Jetpack Compose screens.',
        '2026-12-07T02:10:00.000Z',
        'hash_irrelevant_rule',
      ),
      env.DB.prepare(
        `INSERT INTO items (
           id, source_id, url, title, body, fetched_at, content_hash, triage_result
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).bind(
        'item_poison_pill',
        'play_policy_deadlines',
        'https://play.google.com/about/updates-resources/updates/#poison',
        'Policy enforcement glitch',
        'Policy enforcement notice that triggers simulated permanent 400 error.',
        '2026-12-07T02:15:00.000Z',
        'hash_poison_pill',
      ),
      env.DB.prepare(
        `INSERT INTO items (
           id, source_id, url, title, body, fetched_at, content_hash, triage_result
         ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
      ).bind(
        'item_transient_503',
        'play_policy_deadlines',
        'https://play.google.com/about/updates-resources/updates/#transient',
        'Policy deadline transient outage',
        'Policy deadline notice hitting temporary 503 outage across models.',
        '2026-12-07T02:20:00.000Z',
        'hash_transient_503',
      ),
    ]);

    const mockFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { input: string };
      if (body.input.includes('triggers simulated permanent 400 error')) {
        return new Response(
          JSON.stringify({
            error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Malformed request' },
          }),
          { status: 400 },
        );
      }
      if (body.input.includes('temporary 503 outage across models')) {
        return new Response('Service temporarily unavailable', { status: 503 });
      }
      if (body.input.includes('Determine whether')) {
        if (body.input.includes('external billing')) {
          return makeGeminiOkResponse({ relevant: false, reason: 'No action required.' });
        }
        return makeGeminiOkResponse({ relevant: true, reason: 'Official Data safety rule.' });
      }
      return makeGeminiOkResponse({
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
        title_vi: 'Google Play xác minh tự động link xóa tài khoản',
        summary_vi:
          'Google Play sẽ kiểm tra tự động các đường dẫn xóa tài khoản đã khai báo trong biểu mẫu Data safety.',
        evidence_quote:
          'Google Play will begin automated verification of in-app and web account deletion links listed in the Data safety form.',
        confidence: 0.94,
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const batch = await classifyPendingItems(env, {
        limit: 10,
        llmOptions: { fetchImpl: mockFetch, maxRetries: 0, sleep: async () => undefined },
      });

      expect(batch.processed).toBe(5);
      expect(batch.relevant).toBe(1);
      expect(batch.irrelevant).toBe(2);
      expect(batch.failed).toBe(2);
      // Transient 503 stays pending (NULL) for automatic recovery; permanent 400 is marked `error`
      expect(batch.remaining).toBe(1);

      const relevantOutcome = batch.results.find((r) => r.itemId === 'item_seed_005');
      expect(relevantOutcome?.triageResult).toBe('relevant');
      expect(relevantOutcome?.eventId).toBe('evt_seed_hash_005');

      const repo = new RadarRepository(env.DB);
      const detail = await repo.getEventDetail('evt_seed_hash_005');
      expect(detail).not.toBeNull();
      expect(detail?.items.map((i) => i.id)).toEqual(['item_seed_005']);
      // General Android policy yields `possible` impacts across all 3 Android-capable seeded apps
      expect(detail?.impacts).toHaveLength(3);
      expect(detail?.impacts.every((impact) => impact.impact === 'possible')).toBe(true);

      // Permanent poison pill marked `error` in D1 so next batch won't loop on it
      const poisonRow = await env.DB.prepare(
        `SELECT triage_result FROM items WHERE id = 'item_poison_pill'`,
      ).first<{ triage_result: string | null }>();
      expect(poisonRow?.triage_result).toBe('error');

      // Transient 503 outage stays NULL in D1 so next run retries cleanly
      const transientRow = await env.DB.prepare(
        `SELECT triage_result FROM items WHERE id = 'item_transient_503'`,
      ).first<{ triage_result: string | null }>();
      expect(transientRow?.triage_result).toBeNull();

      // Idempotent re-run on explicit itemId updates same event without duplicating events
      const countBefore = await env.DB.prepare(`SELECT COUNT(*) AS total FROM events`).first<{
        total: number;
      }>();
      const rerun = await classifyPendingItems(env, {
        itemIds: ['item_seed_005'],
        llmOptions: { fetchImpl: mockFetch, sleep: async () => undefined },
      });
      expect(rerun.results[0]?.eventId).toBe('evt_seed_hash_005');
      const countAfter = await env.DB.prepare(`SELECT COUNT(*) AS total FROM events`).first<{
        total: number;
      }>();
      expect(countAfter?.total).toBe(countBefore?.total);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('does not poison D1 items when GEMINI_API_KEY is missing', async () => {
    const envWithoutKey: Env = { ...env, GEMINI_API_KEY: undefined };
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      const batch = await classifyPendingItems(envWithoutKey, { limit: 1 });
      expect(batch.processed).toBe(1);
      expect(batch.failed).toBe(1);
      expect(batch.results[0]?.error).toContain('GEMINI_API_KEY');
      // Item stays pending (NULL) so it will run cleanly once the secret is configured
      expect(batch.remaining).toBe(2);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('resolves deterministic event IDs from existing event_id or content_hash', () => {
    expect(
      resolveOrCreateEventId({
        id: 'item_1',
        source_id: 's',
        url: 'https://example.com',
        title: null,
        body: null,
        diff_before: null,
        author: null,
        published_at: null,
        fetched_at: '2026-12-07T00:00:00.000Z',
        content_hash: 'abcdef1234567890',
        keyword_hits: null,
        triage_result: null,
        extracted_json: null,
        event_id: 'evt_existing',
        digested_at: null,
      }),
    ).toBe('evt_existing');
  });
});
