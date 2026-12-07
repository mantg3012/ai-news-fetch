import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { getSourcesConfig } from '../src/config';
import { RadarRepository } from '../src/db/repo';
import { resetAndSeedDb } from './helpers/db';

describe('RadarRepository (D1 integration)', () => {
  beforeEach(async () => {
    await resetAndSeedDb();
  });

  it('syncSources upserts metadata while preserving health counters', async () => {
    await env.DB.prepare(
      `UPDATE sources
       SET consecutive_failures = 2, last_error = 'HTTP 503'
       WHERE id = 'play_policy_deadlines'`,
    ).run();

    const repo = new RadarRepository(env.DB);
    await repo.syncSources(getSourcesConfig());

    const source = await repo.getSourceById('play_policy_deadlines');
    expect(source).not.toBeNull();
    expect(source?.consecutive_failures).toBe(2);
    expect(source?.last_error).toBe('HTTP 503');
    expect(source?.name).toBe('Google Play – Policy Deadlines');
  });

  it('lists pending items and tracks classification updates', async () => {
    const repo = new RadarRepository(env.DB);

    expect(await repo.countPendingItems()).toBe(2);

    const pending = await repo.listPendingItemsForClassify(5);
    expect(pending.map((item) => item.id)).toEqual(['item_seed_005', 'item_seed_006']);

    const explicit = await repo.listPendingItemsForClassify(5, ['item_seed_006']);
    expect(explicit.map((item) => item.id)).toEqual(['item_seed_006']);

    await repo.upsertEvent({
      id: 'evt_community_signal',
      type: 'enforcement_wave',
      platform: 'android',
      titleVi: 'Tín hiệu cộng đồng về kiểm duyệt account deletion',
      summaryVi: 'Nhiều nhà phát triển báo cáo kiểm tra tự động liên kết xoá tài khoản.',
      effectiveDate: '2026-09-01', // Must be forced to null because hasOfficial = false
      affects: null,
      hasOfficial: false,
      corroboration: 2,
      severity: 55,
      status: 'monitoring',
      firstSeen: '2026-12-07T02:00:00.000Z',
      lastSeen: '2026-12-07T02:00:00.000Z',
    });

    await repo.saveItemClassification(
      'item_seed_005',
      'relevant',
      JSON.stringify({ evidence_quote: 'automated verification', confidence: 0.88 }),
      'evt_community_signal',
    );

    expect(await repo.countPendingItems()).toBe(1);

    const createdEvent = await repo.getEventSummary('evt_community_signal');
    expect(createdEvent).not.toBeNull();
    expect(createdEvent?.hasOfficial).toBe(false);
    expect(createdEvent?.effectiveDate).toBeNull();
  });

  it('falls back to config/sources.yaml metadata when a source row is missing from D1', async () => {
    await env.DB.prepare(`DELETE FROM sources WHERE id = 'play_policy_deadlines'`).run();

    const repo = new RadarRepository(env.DB);
    const detail = await repo.getEventDetail('evt_target_api_35');

    expect(detail).not.toBeNull();
    expect(detail?.items).toHaveLength(1);
    expect(detail?.items[0]?.sourceName).toBe('Google Play – Policy Deadlines');
    expect(detail?.items[0]?.sourceTrust).toBe('official');
  });
});
