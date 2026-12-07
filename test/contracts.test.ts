import { describe, expect, it } from 'vitest';
import {
  classifyBatchRequestSchema,
  classifyBatchResponseSchema,
  classifyInputItemSchema,
  crawlItemRowSchema,
  crawlSourceRowSchema,
  eventDetailDtoSchema,
  healthResponseSchema,
  listEventsQuerySchema,
  listItemsQuerySchema,
  MAX_CLASSIFY_BATCH_SIZE,
  parseKeywordHits,
  patchEventBodySchema,
} from '../src/contracts';

describe('Crawler input contracts', () => {
  it('validates a valid crawled source and pending item row', () => {
    const source = crawlSourceRowSchema.parse({
      id: 'play_policy_deadlines',
      name: 'Google Play – Policy Deadlines',
      platform: 'android',
      kind: 'html_diff',
      trust: 'official',
      url: 'https://play.google.com/about/updates-resources/updates/',
      enabled: 1,
      last_success_at: '2026-12-07T01:00:00.000Z',
      last_error_at: null,
      last_error: null,
      consecutive_failures: 0,
    });

    const item = crawlItemRowSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      source_id: source.id,
      url: 'https://play.google.com/about/updates-resources/updates/#target-api-35',
      title: 'Target API level 35 requirement',
      body: 'Starting August 31, 2026, new apps must target Android 15 (API level 35).',
      diff_before: null,
      author: null,
      published_at: '2026-12-07T00:30:00.000Z',
      fetched_at: '2026-12-07T01:00:00.000Z',
      content_hash: 'abc123def456',
      keyword_hits: '["target api","deadline"]',
      triage_result: null,
      extracted_json: null,
      event_id: null,
      digested_at: null,
    });

    const input = classifyInputItemSchema.parse({
      item,
      source: {
        id: source.id,
        name: source.name,
        platform: source.platform,
        kind: source.kind,
        trust: source.trust,
        url: source.url,
      },
    });

    expect(input.item.triage_result).toBeNull();
    expect(input.source.trust).toBe('official');
  });

  it('defensively parses keyword_hits JSON strings', () => {
    expect(parseKeywordHits('["policy","deadline"]')).toEqual(['policy', 'deadline']);
    expect(parseKeywordHits(null)).toEqual([]);
    expect(parseKeywordHits('')).toEqual([]);
    expect(parseKeywordHits('not-valid-json')).toEqual([]);
    expect(parseKeywordHits('{"not":"an-array"}')).toEqual([]);
  });
});

describe('Frontend & Admin HTTP API contracts', () => {
  it('coerces and validates GET /api/events query params with defaults', () => {
    const defaults = listEventsQuerySchema.parse({});
    expect(defaults).toEqual({
      sort: 'last_seen',
      limit: 20,
      offset: 0,
    });

    const filtered = listEventsQuerySchema.parse({
      platform: 'android',
      status: 'action_needed',
      type: 'deadline',
      minSeverity: '70',
      packageName: 'com.example.translator',
      q: 'targetSdk',
      sort: 'severity',
      limit: '50',
      offset: '10',
    });

    expect(filtered.minSeverity).toBe(70);
    expect(filtered.limit).toBe(50);
    expect(filtered.offset).toBe(10);
  });

  it('rejects out-of-range pagination and severity filters', () => {
    expect(() => listEventsQuerySchema.parse({ limit: '500' })).toThrow();
    expect(() => listEventsQuerySchema.parse({ minSeverity: '150' })).toThrow();
    expect(() => listItemsQuerySchema.parse({ offset: '-1' })).toThrow();
  });

  it('requires at least one mutable field in PATCH /api/events/:id', () => {
    expect(() => patchEventBodySchema.parse({})).toThrow(/At least one/);
    expect(patchEventBodySchema.parse({ status: 'done', feedback: 'seen' })).toEqual({
      status: 'done',
      feedback: 'seen',
    });
  });

  it('enforces Workers batch size safety cap on POST /api/admin/classify', () => {
    expect(classifyBatchRequestSchema.parse({})).toEqual({
      limit: 5,
      dryRun: false,
    });

    expect(() =>
      classifyBatchRequestSchema.parse({ limit: MAX_CLASSIFY_BATCH_SIZE + 1 }),
    ).toThrow();

    const response = classifyBatchResponseSchema.parse({
      data: {
        processed: 1,
        relevant: 1,
        irrelevant: 0,
        failed: 0,
        remaining: 0,
        dryRun: false,
        results: [
          {
            itemId: 'item-1',
            sourceId: 'play_policy_deadlines',
            triageResult: 'relevant',
            reason: 'Mandatory targetSdk deadline',
            eventId: 'evt-1',
            error: null,
          },
        ],
      },
    });
    expect(response.data.processed).toBe(1);
  });

  it('validates event detail and health response DTOs', () => {
    const detail = eventDetailDtoSchema.parse({
      id: 'evt-1',
      type: 'deadline',
      platform: 'android',
      titleVi: 'Yêu cầu nâng targetSdk lên API 35',
      summaryVi: 'Các app mới và cập nhật phải target API 35 trước 31/08/2026.',
      effectiveDate: '2026-08-31',
      affects: {
        permissions: [],
        sdks: [],
        target_api: 35,
        app_categories: [],
        account_types: [],
      },
      hasOfficial: true,
      corroboration: 1,
      severity: 85,
      status: 'action_needed',
      firstSeen: '2026-12-07T02:00:00.000Z',
      lastSeen: '2026-12-07T02:00:00.000Z',
      directImpactCount: 1,
      items: [
        {
          id: 'item-1',
          sourceId: 'play_policy_deadlines',
          sourceName: 'Google Play – Policy Deadlines',
          sourceTrust: 'official',
          url: 'https://play.google.com/about/updates-resources/updates/#target-api-35',
          title: 'Target API level 35 requirement',
          body: 'Starting August 31, 2026, new apps must target Android 15 (API level 35).',
          diffBefore: null,
          author: null,
          publishedAt: '2026-12-07T00:30:00.000Z',
          fetchedAt: '2026-12-07T01:00:00.000Z',
          keywordHits: ['target api', 'deadline'],
          evidenceQuote: 'new apps must target Android 15 (API level 35)',
          confidence: 0.95,
        },
      ],
      impacts: [
        {
          eventId: 'evt-1',
          packageName: 'com.example.translator',
          appName: 'Translator',
          impact: 'direct',
          reason: 'Current target_sdk is 34 (< 35)',
          actionVi: 'Nâng targetSdk lên 35 và test quyền Android 15',
          dueDate: '2026-08-31',
        },
      ],
    });
    expect(detail.items).toHaveLength(1);
    expect(detail.impacts).toHaveLength(1);

    const health = healthResponseSchema.parse({
      status: 'ok',
      service: 'store-policy-radar',
      checkedAt: '2026-12-07T02:00:00.000Z',
      sources: [],
    });
    expect(health.status).toBe('ok');
  });
});
