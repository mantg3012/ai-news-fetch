import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import worker from '../src/index';

const API_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL, kind TEXT NOT NULL,
    trust TEXT NOT NULL, url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    last_success_at TEXT, last_error_at TEXT, last_error TEXT, consecutive_failures INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, source_id TEXT NOT NULL, url TEXT NOT NULL, title TEXT, body TEXT,
    diff_before TEXT, author TEXT, published_at TEXT, fetched_at TEXT NOT NULL,
    content_hash TEXT NOT NULL UNIQUE, keyword_hits TEXT, triage_result TEXT,
    extracted_json TEXT, event_id TEXT, digested_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, type TEXT NOT NULL, platform TEXT NOT NULL, title_vi TEXT NOT NULL,
    summary_vi TEXT NOT NULL, effective_date TEXT, affects_json TEXT,
    has_official INTEGER NOT NULL DEFAULT 0, corroboration INTEGER NOT NULL DEFAULT 1,
    severity INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'new',
    first_seen TEXT NOT NULL, last_seen TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS apps (
    package_name TEXT PRIMARY KEY, name TEXT NOT NULL, profile_json TEXT NOT NULL, updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS event_impacts (
    event_id TEXT NOT NULL, package_name TEXT NOT NULL, impact TEXT NOT NULL,
    reason TEXT, action_vi TEXT, due_date TEXT, PRIMARY KEY (event_id, package_name)
  )`,
  `CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY, event_id TEXT, kind TEXT NOT NULL, channel TEXT NOT NULL,
    sent_at TEXT NOT NULL, lark_message_id TEXT, state_fingerprint TEXT,
    ack_by TEXT, feedback TEXT, task_id TEXT
  )`,
];

function getEnv(): Env {
  return {
    ...(env as unknown as Env),
    ADMIN_TOKEN: 'secret-admin',
  };
}

async function callWorker(path: string, init?: RequestInit): Promise<Response> {
  const ctx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  return worker.fetch!(
    new Request(`https://worker.local${path}`, init) as Request<
      unknown,
      IncomingRequestCfProperties<unknown>
    >,
    getEnv(),
    ctx,
  );
}

describe('Worker HTTP REST API routes', () => {
  beforeAll(async () => {
    const db = getEnv().DB;
    await db.batch(API_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  });

  beforeEach(async () => {
    const db = getEnv().DB;
    await db.batch([
      db.prepare('DELETE FROM alerts'),
      db.prepare('DELETE FROM event_impacts'),
      db.prepare('DELETE FROM items'),
      db.prepare('DELETE FROM events'),
      db.prepare('DELETE FROM apps'),
      db.prepare('DELETE FROM sources'),
    ]);

    await db.batch([
      db.prepare(
        `INSERT INTO sources (id, name, platform, kind, trust, url, enabled, last_success_at, consecutive_failures)
         VALUES ('play_policy_deadlines', 'Google Play Deadlines', 'android', 'html_diff', 'official', 'https://play.google.com/updates', 1, '2026-12-07T10:00:00.000Z', 0)`,
      ),
      db.prepare(
        `INSERT INTO sources (id, name, platform, kind, trust, url, enabled, last_error_at, last_error, consecutive_failures)
         VALUES ('apple_review_guidelines', 'App Review Guidelines', 'ios', 'html_diff', 'official', 'https://developer.apple.com/guidelines', 1, '2026-12-07T11:00:00.000Z', 'HTTP 503', 2)`,
      ),
      db.prepare(
        `INSERT INTO apps (package_name, name, profile_json, updated_at)
         VALUES ('com.luan.aiassistant', 'Nova AI', '{"platforms":["android"],"target_sdk":34,"permissions":[],"sdks":[]}', '2026-12-07T08:00:00.000Z')`,
      ),
      db.prepare(
        `INSERT INTO events (id, type, platform, title_vi, summary_vi, effective_date, affects_json, has_official, corroboration, severity, status, first_seen, last_seen)
         VALUES ('evt_api_1', 'deadline', 'android', 'Nâng targetSdk 35', 'Bắt buộc nâng cấp.', '2027-01-31', '{"permissions":[],"sdks":[],"target_api":35,"app_categories":[],"account_types":[]}', 1, 2, 92, 'action_needed', '2026-12-06T00:00:00.000Z', '2026-12-07T12:00:00.000Z')`,
      ),
      db.prepare(
        `INSERT INTO events (id, type, platform, title_vi, summary_vi, effective_date, affects_json, has_official, corroboration, severity, status, first_seen, last_seen)
         VALUES ('evt_api_2', 'enforcement_wave', 'ios', 'Cảnh báo cộng đồng iOS', 'Thảo luận trên forum.', '2027-05-01', NULL, 0, 3, 60, 'monitoring', '2026-12-05T00:00:00.000Z', '2026-12-07T09:00:00.000Z')`,
      ),
      db.prepare(
        `INSERT INTO event_impacts (event_id, package_name, impact, reason, action_vi, due_date)
         VALUES ('evt_api_1', 'com.luan.aiassistant', 'direct', 'target_sdk = 34', 'Nâng lên 35', '2027-01-31')`,
      ),
      db.prepare(
        `INSERT INTO items (id, source_id, url, title, body, fetched_at, content_hash, keyword_hits, triage_result, extracted_json, event_id, digested_at)
         VALUES ('itm_1', 'play_policy_deadlines', 'https://play.google.com/updates#35', 'API 35 deadline', 'Must target 35', '2026-12-07T10:00:00.000Z', 'h1', '["targetSdk"]', 'relevant', '{"evidence_quote":"Must target 35","confidence":0.95}', 'evt_api_1', NULL)`,
      ),
      db.prepare(
        `INSERT INTO items (id, source_id, url, title, body, fetched_at, content_hash, keyword_hits, triage_result, digested_at)
         VALUES ('itm_2', 'apple_review_guidelines', 'https://developer.apple.com/guidelines#1', 'Pending item', 'Needs triage', '2026-12-07T11:00:00.000Z', 'h2', '["review guideline"]', NULL, NULL)`,
      ),
    ]);
  });

  it('GET /health and /api/health return live D1 source health', async () => {
    const res = await callWorker('/api/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      sources: Array<{ id: string; consecutiveFailures: number }>;
    };
    expect(body.status).toBe('degraded');
    expect(body.sources).toHaveLength(2);
  });

  it('GET /api/events supports filtering, sorting, and suppresses effectiveDate for non-official events', async () => {
    const res = await callWorker('/api/events?platform=android&minSeverity=80&sort=severity');
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      data: Array<{ id: string; directImpactCount: number; effectiveDate: string | null }>;
      pagination: { total: number };
    };
    expect(json.pagination.total).toBe(1);
    expect(json.data[0]?.id).toBe('evt_api_1');
    expect(json.data[0]?.directImpactCount).toBe(1);
    expect(json.data[0]?.effectiveDate).toBe('2027-01-31');

    const iosRes = await callWorker('/api/events?platform=ios');
    const iosJson = (await iosRes.json()) as {
      data: Array<{ hasOfficial: boolean; effectiveDate: string | null }>;
    };
    expect(iosJson.data[0]?.hasOfficial).toBe(false);
    expect(iosJson.data[0]?.effectiveDate).toBeNull();
  });

  it('GET /api/events/:id and PATCH /api/events/:id return and update event state', async () => {
    const detailRes = await callWorker('/api/events/evt_api_1');
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as {
      data: { items: Array<{ evidenceQuote: string }>; impacts: Array<{ packageName: string }> };
    };
    expect(detailJson.data.items).toHaveLength(1);
    expect(detailJson.data.items[0]?.evidenceQuote).toBe('Must target 35');
    expect(detailJson.data.impacts[0]?.packageName).toBe('com.luan.aiassistant');

    const patchRes = await callWorker('/api/events/evt_api_1', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'done', feedback: 'seen', ackBy: 'ou_tester' }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { data: { status: string } };
    expect(patchJson.data.status).toBe('done');
  });

  it('GET /api/items, /api/apps, /api/apps/:packageName/impacts work correctly', async () => {
    const pendingRes = await callWorker('/api/items?triageResult=pending');
    expect(pendingRes.status).toBe(200);
    const pendingJson = (await pendingRes.json()) as { data: Array<{ id: string }> };
    expect(pendingJson.data.map((i) => i.id)).toEqual(['itm_2']);

    const appsRes = await callWorker('/api/apps');
    expect(appsRes.status).toBe(200);
    const appsJson = (await appsRes.json()) as { data: Array<{ packageName: string }> };
    expect(appsJson.data).toHaveLength(1);

    const impactsRes = await callWorker('/api/apps/com.luan.aiassistant/impacts');
    expect(impactsRes.status).toBe(200);
    const impactsJson = (await impactsRes.json()) as {
      data: { impacts: Array<{ event: { id: string } }> };
    };
    expect(impactsJson.data.impacts[0]?.event.id).toBe('evt_api_1');
  });

  it('POST /digest/preview enforces X-Admin-Token and returns digest preview', async () => {
    const unauthRes = await callWorker('/digest/preview', { method: 'POST' });
    expect(unauthRes.status).toBe(401);

    const authRes = await callWorker('/digest/preview', {
      method: 'POST',
      headers: { 'X-Admin-Token': 'secret-admin' },
    });
    expect(authRes.status).toBe(200);
    const previewJson = (await authRes.json()) as { totalItems: number; displayedItems: number };
    expect(previewJson.totalItems).toBe(2);
    expect(previewJson.displayedItems).toBe(2);
  });
});
