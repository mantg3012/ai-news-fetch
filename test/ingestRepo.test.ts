import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SourceConfig } from '../src/config';
import {
  crawlItemRowSchema,
  crawlSourceRowSchema,
  parseKeywordHits,
} from '../src/contracts/crawler';
import {
  getSnapshots,
  insertItem,
  insertItems,
  isFirstSourceRun,
  recordSourceFailure,
  recordSourceSuccess,
  replaceSnapshots,
  syncSources,
} from '../src/db/ingestRepo';
import migrationSql from '../src/db/migrations/0001_init.sql?raw';
import type { NormalizedItem } from '../src/pipeline/normalize';

const SOURCE_PLAY_DEADLINES: SourceConfig = {
  id: 'play_policy_deadlines',
  name: 'Google Play Policy Deadlines',
  platform: 'android',
  kind: 'html_diff',
  trust: 'official',
  url: 'https://support.google.com/googleplay/android-developer/table/12921780',
  schedule: '0 */12 * * *',
  enabled: true,
  selector: 'article',
  section_by: 'tr',
  render_js: false,
};

const SOURCE_APPLE_NEWS: SourceConfig = {
  id: 'apple_dev_news',
  name: 'Apple Developer News',
  platform: 'ios',
  kind: 'rss',
  trust: 'official',
  url: 'https://developer.apple.com/news/rss/',
  schedule: '0 * * * *',
  enabled: true,
};

function makeNormalizedItem(overrides: Partial<NormalizedItem> = {}): NormalizedItem {
  return {
    sourceId: SOURCE_PLAY_DEADLINES.id,
    url: 'https://support.google.com/googleplay/android-developer/table/12921780#target-api?utm_source=test',
    canonicalUrl:
      'https://support.google.com/googleplay/android-developer/table/12921780#target-api',
    title: 'Target API level 35 requirement',
    body: 'Apps must target Android 15 (API level 35) by August 31, 2026.',
    diffBefore: 'Apps must target Android 14 (API level 34) by August 31, 2025.',
    author: 'Google Play Team',
    publishedAt: '2026-05-01T00:00:00.000Z',
    fetchedAt: '2026-12-07T02:00:00.000Z',
    contentHash: 'sha256-item-1',
    keywordHits: ['policy', 'deadline'],
    ...overrides,
  };
}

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

describe('ingestRepo', () => {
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

  it('satisfies Crawler -> Classify D1 contract for sources and items', async () => {
    await syncSources(env.DB, [SOURCE_PLAY_DEADLINES, SOURCE_APPLE_NEWS]);
    await recordSourceSuccess(env.DB, SOURCE_PLAY_DEADLINES.id, '2026-12-07T02:00:00.000Z');

    const item1 = makeNormalizedItem();
    const item2 = makeNormalizedItem({
      sourceId: SOURCE_APPLE_NEWS.id,
      url: 'https://developer.apple.com/news/?id=abc123',
      canonicalUrl: 'https://developer.apple.com/news/?id=abc123',
      title: null,
      body: 'Upcoming App Store Connect requirement.',
      diffBefore: undefined,
      author: undefined,
      publishedAt: undefined,
      contentHash: 'sha256-item-2',
      keywordHits: [],
    });

    expect(await insertItem(env.DB, item1)).toBe('inserted');
    expect(await insertItem(env.DB, item2)).toBe('inserted');

    const sourceRows = await env.DB.prepare('SELECT * FROM sources ORDER BY id').all();
    expect(sourceRows.results).toHaveLength(2);
    for (const rawRow of sourceRows.results) {
      const parsed = crawlSourceRowSchema.parse(rawRow);
      expect(parsed.enabled).toBe(1);
    }

    const itemRows = await env.DB.prepare('SELECT * FROM items ORDER BY content_hash').all();
    expect(itemRows.results).toHaveLength(2);
    for (const rawRow of itemRows.results) {
      const parsed = crawlItemRowSchema.parse(rawRow);
      expect(parsed.triage_result).toBeNull();
      expect(parsed.extracted_json).toBeNull();
      expect(parsed.event_id).toBeNull();
      expect(parsed.digested_at).toBeNull();
    }
  });

  it('deduplicates items by content_hash and formats keyword_hits properly', async () => {
    const withKeywords = makeNormalizedItem({
      contentHash: 'hash-with-keywords',
      keywordHits: ['policy', 'deadline'],
    });
    const withoutKeywords = makeNormalizedItem({
      contentHash: 'hash-without-keywords',
      keywordHits: [],
    });

    expect(await insertItem(env.DB, withKeywords)).toBe('inserted');
    expect(
      await insertItem(env.DB, {
        ...withKeywords,
        title: 'Different title for duplicate hash',
      }),
    ).toBe('duplicate');
    expect(await insertItem(env.DB, withoutKeywords)).toBe('inserted');

    const rows = await env.DB.prepare(
      'SELECT content_hash, title, keyword_hits FROM items ORDER BY content_hash',
    ).all<{ content_hash: string; title: string | null; keyword_hits: string | null }>();

    expect(rows.results).toHaveLength(2);

    const rowWith = rows.results.find((row) => row.content_hash === 'hash-with-keywords');
    const rowWithout = rows.results.find((row) => row.content_hash === 'hash-without-keywords');

    expect(rowWith?.title).toBe('Target API level 35 requirement');
    expect(rowWith?.keyword_hits).toBe('["policy","deadline"]');
    expect(parseKeywordHits(rowWith?.keyword_hits)).toEqual(['policy', 'deadline']);
    expect(rowWithout?.keyword_hits).toBeNull();
    expect(parseKeywordHits(rowWithout?.keyword_hits)).toEqual([]);
  });

  it('rejects invalid item rows via crawlItemRowSchema before writing to D1', async () => {
    const invalidItem = makeNormalizedItem({
      canonicalUrl: 'not-a-valid-url',
      contentHash: 'hash-invalid-url',
    });

    await expect(insertItem(env.DB, invalidItem)).rejects.toThrow();

    const countRow = await env.DB.prepare('SELECT COUNT(*) AS count FROM items').first<{
      count: number;
    }>();
    expect(countRow?.count).toBe(0);
  });

  it('disables removed sources on second syncSources while preserving health columns', async () => {
    await syncSources(env.DB, [SOURCE_PLAY_DEADLINES, SOURCE_APPLE_NEWS]);

    await recordSourceSuccess(env.DB, SOURCE_PLAY_DEADLINES.id, '2026-12-07T01:00:00.000Z');
    await recordSourceFailure(
      env.DB,
      SOURCE_PLAY_DEADLINES.id,
      'Temporary 503',
      '2026-12-07T01:30:00.000Z',
    );
    await recordSourceSuccess(env.DB, SOURCE_APPLE_NEWS.id, '2026-12-07T01:15:00.000Z');
    await recordSourceFailure(
      env.DB,
      SOURCE_APPLE_NEWS.id,
      'Timeout fetching RSS',
      '2026-12-07T01:45:00.000Z',
    );

    const updatedPlay: SourceConfig = {
      ...SOURCE_PLAY_DEADLINES,
      name: 'Google Play Policy Deadlines (Updated)',
    };

    await syncSources(env.DB, [updatedPlay]);

    const rawPlay = await env.DB.prepare('SELECT * FROM sources WHERE id = ?')
      .bind(SOURCE_PLAY_DEADLINES.id)
      .first();
    const rawApple = await env.DB.prepare('SELECT * FROM sources WHERE id = ?')
      .bind(SOURCE_APPLE_NEWS.id)
      .first();

    const playRow = crawlSourceRowSchema.parse(rawPlay);
    const appleRow = crawlSourceRowSchema.parse(rawApple);

    expect(playRow.enabled).toBe(1);
    expect(playRow.name).toBe('Google Play Policy Deadlines (Updated)');
    expect(playRow.last_success_at).toBe('2026-12-07T01:00:00.000Z');
    expect(playRow.last_error_at).toBe('2026-12-07T01:30:00.000Z');
    expect(playRow.last_error).toBe('Temporary 503');
    expect(playRow.consecutive_failures).toBe(1);

    expect(appleRow.enabled).toBe(0);
    expect(appleRow.last_success_at).toBe('2026-12-07T01:15:00.000Z');
    expect(appleRow.last_error_at).toBe('2026-12-07T01:45:00.000Z');
    expect(appleRow.last_error).toBe('Timeout fetching RSS');
    expect(appleRow.consecutive_failures).toBe(1);
  });

  it('replaces and retrieves snapshots scoped per source', async () => {
    expect((await getSnapshots(env.DB, SOURCE_PLAY_DEADLINES.id)).size).toBe(0);

    await replaceSnapshots(
      env.DB,
      SOURCE_PLAY_DEADLINES.id,
      [
        { sectionKey: 'sec-1', contentHash: 'h1', text: 'Section 1 text' },
        { sectionKey: 'sec-2', contentHash: 'h2', text: 'Section 2 text' },
      ],
      '2026-12-07T00:00:00.000Z',
    );

    await replaceSnapshots(
      env.DB,
      SOURCE_APPLE_NEWS.id,
      [{ sectionKey: 'apple-1', contentHash: 'ah1', text: 'Apple section' }],
      '2026-12-07T00:00:00.000Z',
    );

    const initialPlay = await getSnapshots(env.DB, SOURCE_PLAY_DEADLINES.id);
    expect(initialPlay.size).toBe(2);
    expect(initialPlay.get('sec-1')).toEqual({ contentHash: 'h1', text: 'Section 1 text' });
    expect(initialPlay.get('sec-2')).toEqual({ contentHash: 'h2', text: 'Section 2 text' });

    await replaceSnapshots(
      env.DB,
      SOURCE_PLAY_DEADLINES.id,
      [
        { sectionKey: 'sec-2', contentHash: 'h2-updated', text: 'Section 2 updated' },
        { sectionKey: 'sec-3', contentHash: 'h3', text: 'Section 3 new' },
      ],
      '2026-12-07T12:00:00.000Z',
    );

    const replacedPlay = await getSnapshots(env.DB, SOURCE_PLAY_DEADLINES.id);
    expect(replacedPlay.size).toBe(2);
    expect(replacedPlay.has('sec-1')).toBe(false);
    expect(replacedPlay.get('sec-2')).toEqual({
      contentHash: 'h2-updated',
      text: 'Section 2 updated',
    });
    expect(replacedPlay.get('sec-3')).toEqual({ contentHash: 'h3', text: 'Section 3 new' });

    const untouchedApple = await getSnapshots(env.DB, SOURCE_APPLE_NEWS.id);
    expect(untouchedApple.size).toBe(1);
    expect(untouchedApple.get('apple-1')).toEqual({
      contentHash: 'ah1',
      text: 'Apple section',
    });
  });

  it('tracks source health failures, truncates long errors, and resets on success', async () => {
    await syncSources(env.DB, [SOURCE_PLAY_DEADLINES]);

    await recordSourceFailure(
      env.DB,
      SOURCE_PLAY_DEADLINES.id,
      'First failure: HTTP 500',
      '2026-12-07T01:00:00.000Z',
    );

    const longError = 'E'.repeat(1500);
    await recordSourceFailure(
      env.DB,
      SOURCE_PLAY_DEADLINES.id,
      longError,
      '2026-12-07T02:00:00.000Z',
    );

    const afterFailures = crawlSourceRowSchema.parse(
      await env.DB.prepare('SELECT * FROM sources WHERE id = ?')
        .bind(SOURCE_PLAY_DEADLINES.id)
        .first(),
    );

    expect(afterFailures.consecutive_failures).toBe(2);
    expect(afterFailures.last_error_at).toBe('2026-12-07T02:00:00.000Z');
    expect(afterFailures.last_error).toHaveLength(1000);
    expect(afterFailures.last_error).toBe('E'.repeat(1000));
    expect(afterFailures.last_success_at).toBeNull();

    await recordSourceSuccess(env.DB, SOURCE_PLAY_DEADLINES.id, '2026-12-07T03:00:00.000Z');

    const afterSuccess = crawlSourceRowSchema.parse(
      await env.DB.prepare('SELECT * FROM sources WHERE id = ?')
        .bind(SOURCE_PLAY_DEADLINES.id)
        .first(),
    );

    expect(afterSuccess.consecutive_failures).toBe(0);
    expect(afterSuccess.last_success_at).toBe('2026-12-07T03:00:00.000Z');
  });

  it('detects first source run and marks digested_at = fetched_at when markDigested is true', async () => {
    await syncSources(env.DB, [SOURCE_APPLE_NEWS]);
    expect(await isFirstSourceRun(env.DB, SOURCE_APPLE_NEWS.id)).toBe(true);

    const firstRunItem: NormalizedItem = {
      sourceId: SOURCE_APPLE_NEWS.id,
      url: 'https://developer.apple.com/news/?id=initial-rss',
      canonicalUrl: 'https://developer.apple.com/news/?id=initial-rss',
      title: 'Initial RSS post',
      body: 'Policy update from initial RSS fetch.',
      contentHash: 'hash_initial_rss_001',
      keywordHits: ['policy'],
      fetchedAt: '2026-12-08T01:00:00.000Z',
    };

    const res = await insertItems(env.DB, [firstRunItem], { markDigested: true });
    expect(res).toEqual({ inserted: 1, duplicates: 0 });

    const stored = crawlItemRowSchema.parse(
      await env.DB.prepare('SELECT * FROM items WHERE content_hash = ?')
        .bind(firstRunItem.contentHash)
        .first(),
    );
    expect(stored.triage_result).toBeNull();
    expect(stored.digested_at).toBe(firstRunItem.fetchedAt);

    await recordSourceSuccess(env.DB, SOURCE_APPLE_NEWS.id, '2026-12-08T01:00:05.000Z');
    expect(await isFirstSourceRun(env.DB, SOURCE_APPLE_NEWS.id)).toBe(false);
  });
});
