import { applyD1Migrations } from 'cloudflare:test';
import { env, exports } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { handleLarkCardCallback } from '../src/outputs/lark/callback';
import { buildAlertCard, computeStateFingerprint } from '../src/outputs/lark/card';
import { LarkClient, resetLarkTokenCache } from '../src/outputs/lark/client';
import { buildDailyDigest } from '../src/outputs/lark/digest';
import type { ExtractedPolicy } from '../src/pipeline/extract';
import type { ScoreResult } from '../src/pipeline/score';

function getWorkerEnv(): Env {
  return env as unknown as Env;
}

describe('Lark Bot outputs (digest, alert card, callback, client, larkRouter)', () => {
  beforeAll(async () => {
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  beforeEach(async () => {
    resetLarkTokenCache();
    vi.restoreAllMocks();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM alerts'),
      env.DB.prepare('DELETE FROM event_impacts'),
      env.DB.prepare('DELETE FROM items'),
      env.DB.prepare('DELETE FROM snapshots'),
      env.DB.prepare('DELETE FROM events'),
      env.DB.prepare('DELETE FROM apps'),
      env.DB.prepare('DELETE FROM sources'),
    ]);
  });

  it('buildDailyDigest handles empty undigested state cleanly', async () => {
    const workerEnv = getWorkerEnv();
    const preview = await buildDailyDigest(workerEnv, new Date('2026-12-07T02:00:00.000Z'));

    expect(preview.totalItems).toBe(0);
    expect(preview.displayedItems).toBe(0);
    expect(preview.truncatedCount).toBe(0);
    expect(preview.dateLabel).toBe('07/12/2026');
    expect((preview.card.header as { title: { content: string } }).title.content).toBe(
      'Store Policy Radar · 07/12/2026',
    );
  });

  it('buildDailyDigest prioritizes keyword hits, groups by platform/source, and caps at 25 items', async () => {
    const workerEnv = getWorkerEnv();
    await env.DB.prepare(
      `INSERT INTO sources (id, name, platform, kind, trust, url, enabled)
       VALUES ('android_dev_blog', 'Android Developers Blog', 'android', 'rss', 'official', 'https://android-developers.googleblog.com/feeds/posts/default', 1)`,
    ).run();

    const inserts: D1PreparedStatement[] = [];
    for (let i = 1; i <= 27; i += 1) {
      const hasKw = i >= 25;
      inserts.push(
        env.DB.prepare(
          `INSERT INTO items (id, source_id, url, title, body, diff_before, fetched_at, content_hash, keyword_hits, digested_at)
           VALUES (?, 'android_dev_blog', ?, ?, 'Body', ?, ?, ?, ?, NULL)`,
        ).bind(
          `item-${i}`,
          `https://example.com/${i}`,
          hasKw ? `Urgent Policy ${i}` : `Regular Post ${i}`,
          i === 26 ? 'old content' : null,
          `2026-12-07T01:${String(i).padStart(2, '0')}:00.000Z`,
          `hash-${i}`,
          hasKw ? '["policy","deadline"]' : '[]',
        ),
      );
    }
    await env.DB.batch(inserts);

    const preview = await buildDailyDigest(workerEnv, new Date('2026-12-07T02:00:00.000Z'));

    expect(preview.totalItems).toBe(27);
    expect(preview.displayedItems).toBe(25);
    expect(preview.truncatedCount).toBe(2);

    const androidGroup = preview.groups.android?.['Android Developers Blog'] ?? [];
    expect(androidGroup).toHaveLength(25);
    expect(androidGroup[0]?.title).toContain('Urgent Policy');
    expect(androidGroup.some((item) => item.isUpdate)).toBe(true);

    const previewWithAppLink = await buildDailyDigest(
      { ...workerEnv, LARK_APP_ID: 'cli_test_app', WEB_APP_URL: 'http://localhost:5174' },
      new Date('2026-12-07T02:00:00.000Z'),
    );
    const serializedDigest = JSON.stringify(previewWithAppLink.card);
    expect(serializedDigest).toContain(
      'https://applink.larksuite.com/client/web_app/open?appId=cli_test_app&mode=window',
    );
    expect(serializedDigest).toContain('**[Cập nhật]**');
    expect(serializedDigest).not.toContain('`[Cập nhật]`');
    expect(serializedDigest).toContain('+19 tin khác');

    const previewCustomMode = await buildDailyDigest(
      {
        ...workerEnv,
        LARK_APP_ID: 'cli_test_app',
        LARK_WEB_APP_MODE: 'appCenter',
      },
      new Date('2026-12-07T02:00:00.000Z'),
    );
    expect(JSON.stringify(previewCustomMode.card)).toContain(
      'https://applink.larksuite.com/client/web_app/open?appId=cli_test_app&mode=appCenter',
    );

    const previewFallback = await buildDailyDigest(
      { ...workerEnv, LARK_APP_ID: undefined, WEB_APP_URL: 'http://localhost:5174' },
      new Date('2026-12-07T02:00:00.000Z'),
    );
    expect(JSON.stringify(previewFallback.card)).toContain('http://localhost:5174');
  });

  it('buildAlertCard enforces red/orange/blue headers, AppLink modes (default window), and fallback', () => {
    const extracted: ExtractedPolicy = {
      type: 'deadline',
      platform: 'android',
      regions: ['GLOBAL'],
      effective_date: '2027-01-31',
      affects: {
        permissions: ['android.permission.FOREGROUND_SERVICE_MICROPHONE'],
        sdks: [],
        target_api: 35,
        app_categories: [],
        account_types: [],
      },
      title_vi: 'Deadline API 35',
      summary_vi: 'Cần nâng targetSdk lên 35.',
      evidence_quote: 'Apps must target API level 35',
      confidence: 0.96,
    };

    const score: ScoreResult = {
      severity: 90,
      impacts: [
        {
          packageName: 'com.luan.aiassistant',
          impact: 'direct',
          reason: 'target_sdk = 34',
          actionVi: 'Nâng targetSdk lên 35',
          dueDate: '2027-01-31',
        },
      ],
    };

    const cardWithAppLink = buildAlertCard(
      'evt_test_1',
      extracted,
      score,
      ['https://play.google.com/policy'],
      {
        titleVi: 'Deadline API 35',
        hasOfficial: true,
        larkAppId: 'cli_test_app',
        webAppUrl: 'http://localhost:5174',
      },
    );

    expect((cardWithAppLink.header as { template: string }).template).toBe('red');
    const serializedAppLink = JSON.stringify(cardWithAppLink);
    expect(serializedAppLink).toContain('2027-01-31');
    expect(serializedAppLink).toContain('Đã xem');
    expect(serializedAppLink).toContain('Tạo task');
    expect(serializedAppLink).toContain('Không liên quan');
    expect(serializedAppLink).toContain('Xem chi tiết');
    expect(serializedAppLink).toContain('App trực tiếp: com.luan.aiassistant');
    expect(serializedAppLink).not.toContain('Trích dẫn gốc');
    expect(serializedAppLink).not.toContain('Hành động đề xuất theo app');
    expect(serializedAppLink).toContain(
      'https://applink.larksuite.com/client/web_app/open?appId=cli_test_app&mode=window&path=%2F%3FeventId%3Devt_test_1',
    );

    const cardSidebarOverride = buildAlertCard(
      'evt_test_1',
      extracted,
      score,
      ['https://play.google.com/policy'],
      {
        titleVi: 'Deadline API 35',
        hasOfficial: true,
        larkAppId: 'cli_test_app',
        webAppMode: 'sidebar-semi',
      },
    );
    expect(JSON.stringify(cardSidebarOverride)).toContain(
      'https://applink.larksuite.com/client/web_app/open?appId=cli_test_app&mode=sidebar-semi&path=%2F%3FeventId%3Devt_test_1',
    );

    const cardAppCenterOverride = buildAlertCard(
      'evt_test_1',
      extracted,
      score,
      ['https://play.google.com/policy'],
      {
        titleVi: 'Deadline API 35',
        hasOfficial: true,
        larkAppId: 'cli_test_app',
        webAppMode: 'appCenter',
      },
    );
    expect(JSON.stringify(cardAppCenterOverride)).toContain(
      'https://applink.larksuite.com/client/web_app/open?appId=cli_test_app&mode=appCenter&path=%2F%3FeventId%3Devt_test_1',
    );

    const cardFallback = buildAlertCard(
      'evt_test_1',
      extracted,
      score,
      ['https://play.google.com/policy'],
      {
        titleVi: 'Deadline API 35',
        hasOfficial: true,
        webAppUrl: 'http://localhost:5174',
      },
    );
    expect(JSON.stringify(cardFallback)).toContain('http://localhost:5174/?eventId=evt_test_1');

    const fp1 = computeStateFingerprint('evt_test_1', extracted, score);
    const fp2 = computeStateFingerprint('evt_test_1', extracted, { ...score, severity: 75 });
    expect(fp1).not.toBe(fp2);
  });

  it('handleLarkCardCallback verifies challenge and updates D1 event feedback', async () => {
    const workerEnv = getWorkerEnv();
    await env.DB.prepare(
      `INSERT INTO events (id, type, platform, title_vi, summary_vi, has_official, corroboration, severity, status, first_seen, last_seen)
       VALUES ('evt_cb_1', 'deadline', 'android', 'Test Event', 'Summary', 1, 1, 80, 'new', '2026-12-07T00:00:00.000Z', '2026-12-07T00:00:00.000Z')`,
    ).run();

    const challengeReq = new Request('https://example.com/lark/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'url_verification', challenge: 'abc123' }),
    });
    const challengeRes = await handleLarkCardCallback(challengeReq, workerEnv);
    expect(challengeRes.status).toBe(200);
    expect(await challengeRes.json()).toEqual({ challenge: 'abc123' });

    const seenReq = new Request('https://example.com/lark/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        open_id: 'ou_tester',
        action: { value: { action: 'seen', eventId: 'evt_cb_1' } },
      }),
    });
    const seenRes = await handleLarkCardCallback(seenReq, workerEnv);
    const seenJson = (await seenRes.json()) as { toast: { type: string; content: string } };
    expect(seenJson.toast.type).toBe('success');

    const updatedEvent = await env.DB.prepare('SELECT status FROM events WHERE id = ?')
      .bind('evt_cb_1')
      .first<{ status: string }>();
    expect(updatedEvent?.status).toBe('monitoring');

    const taskReq = new Request('https://example.com/lark/callback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        open_id: 'ou_tester',
        action: { value: { action: 'create_task', eventId: 'evt_cb_1' } },
      }),
    });
    const taskRes = await handleLarkCardCallback(taskReq, workerEnv);
    const taskJson = (await taskRes.json()) as { toast: { type: string; content: string } };
    expect(taskJson.toast.content).toContain('Phase 3');
  });

  it('LarkClient caches tenant_access_token and retries transient 5xx on sendInteractiveCard', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ code: 0, msg: 'ok', tenant_access_token: 'tok_cached', expire: 7200 }),
      )
      .mockResolvedValueOnce(new Response('Upstream error', { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({ code: 0, msg: 'ok', data: { message_id: 'om_msg_123' } }),
      );

    vi.stubGlobal('fetch', fetchMock);

    const client = new LarkClient();
    const mockEnv = {
      ...getWorkerEnv(),
      LARK_BASE_URL: 'https://open.larksuite.com',
      LARK_APP_ID: 'cli_test',
      LARK_APP_SECRET: 'sec_test',
    };

    const result = await client.sendInteractiveCard('oc_group_1', { elements: [] }, mockEnv);
    expect(result.messageId).toBe('om_msg_123');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const tokenAgain = await client.getTenantAccessToken(mockEnv);
    expect(tokenAgain).toBe('tok_cached');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('larkRouter enforces X-Admin-Token and serves digest preview and Lark callback via Worker fetch', async () => {
    const unauthRes = await exports.default.fetch(
      new Request('http://localhost/digest/preview', { method: 'POST' }),
    );
    expect(unauthRes.status).toBe(401);

    const previewRes = await exports.default.fetch(
      new Request('http://localhost/digest/preview', {
        method: 'POST',
        headers: { 'X-Admin-Token': 'test-admin-token' },
      }),
    );
    expect(previewRes.status).toBe(200);
    const previewJson = (await previewRes.json()) as { totalItems: number; card: unknown };
    expect(previewJson.totalItems).toBe(0);
    expect(previewJson.card).toBeTruthy();

    const sendDigestPreviewRes = await exports.default.fetch(
      new Request('http://localhost/api/admin/lark/send-digest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': 'test-admin-token',
        },
        body: JSON.stringify({ previewOnly: true }),
      }),
    );
    expect(sendDigestPreviewRes.status).toBe(200);
    const sendDigestPreviewJson = (await sendDigestPreviewRes.json()) as {
      data: { messageId: string | null; preview: { totalItems: number } };
    };
    expect(sendDigestPreviewJson.data.messageId).toBeNull();
    expect(sendDigestPreviewJson.data.preview.totalItems).toBe(0);

    const callbackRes = await exports.default.fetch(
      new Request('http://localhost/lark/callback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'url_verification', challenge: 'xyz789' }),
      }),
    );
    expect(callbackRes.status).toBe(200);
    expect(await callbackRes.json()).toEqual({ challenge: 'xyz789' });
  });
});
