import type { SourceConfig } from '../config';
import { crawlItemRowSchema, crawlSourceRowSchema, type CrawlItemRow } from '../contracts/crawler';
import type { SnapshotRow } from './repo';
import type { NormalizedItem } from '../pipeline/normalize';

const syncSourceRowSchema = crawlSourceRowSchema.pick({
  id: true,
  name: true,
  platform: true,
  kind: true,
  trust: true,
  url: true,
  enabled: true,
});

const MAX_ERROR_LENGTH = 1000;

export interface SnapshotValue {
  contentHash: string;
  text: string;
}

export interface SnapshotSectionInput {
  sectionKey: string;
  contentHash: string;
  text: string;
}

/**
 * Synchronizes configured sources into the D1 `sources` table in a single batch.
 * Upserts metadata without touching health columns and disables sources missing from `sources`.
 */
export async function syncSources(db: D1Database, sources: SourceConfig[]): Promise<void> {
  const validatedRows = sources.map((source) =>
    syncSourceRowSchema.parse({
      id: source.id,
      name: source.name,
      platform: source.platform,
      kind: source.kind,
      trust: source.trust,
      url: source.url,
      enabled: source.enabled ? 1 : 0,
    }),
  );

  const upsertSql = `
    INSERT INTO sources (id, name, platform, kind, trust, url, enabled)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      platform = excluded.platform,
      kind = excluded.kind,
      trust = excluded.trust,
      url = excluded.url,
      enabled = excluded.enabled
  `;

  const statements: D1PreparedStatement[] = validatedRows.map((row) =>
    db
      .prepare(upsertSql)
      .bind(row.id, row.name, row.platform, row.kind, row.trust, row.url, row.enabled),
  );

  if (validatedRows.length > 0) {
    const placeholders = validatedRows.map(() => '?').join(', ');
    statements.push(
      db
        .prepare(`UPDATE sources SET enabled = 0 WHERE id NOT IN (${placeholders})`)
        .bind(...validatedRows.map((row) => row.id)),
    );
  } else {
    statements.push(db.prepare('UPDATE sources SET enabled = 0'));
  }

  await db.batch(statements);
}

/**
 * Loads all stored section snapshots for a given source, keyed by `section_key`.
 */
export async function getSnapshots(
  db: D1Database,
  sourceId: string,
): Promise<Map<string, SnapshotValue>> {
  const result = await db
    .prepare('SELECT section_key, content_hash, text FROM snapshots WHERE source_id = ?')
    .bind(sourceId)
    .all<Pick<SnapshotRow, 'section_key' | 'content_hash' | 'text'>>();

  const snapshots = new Map<string, SnapshotValue>();
  for (const row of result.results) {
    snapshots.set(row.section_key, {
      contentHash: row.content_hash,
      text: row.text,
    });
  }
  return snapshots;
}

/**
 * Replaces the complete snapshot set for `sourceId` in a single atomic D1 batch.
 */
export async function replaceSnapshots(
  db: D1Database,
  sourceId: string,
  sections: SnapshotSectionInput[],
  fetchedAt: string,
): Promise<void> {
  const statements: D1PreparedStatement[] = [
    db.prepare('DELETE FROM snapshots WHERE source_id = ?').bind(sourceId),
    ...sections.map((section) =>
      db
        .prepare(
          'INSERT INTO snapshots (source_id, section_key, content_hash, text, fetched_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(sourceId, section.sectionKey, section.contentHash, section.text, fetchedAt),
    ),
  ];

  await db.batch(statements);
}

const INSERT_ITEM_SQL = `INSERT INTO items (
    id, source_id, url, title, body, diff_before, author,
    published_at, fetched_at, content_hash, keyword_hits, digested_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(content_hash) DO NOTHING`;

export interface InsertItemsOptions {
  /**
   * When true (used on an RSS source's initial run), sets `digested_at = fetched_at`
   * so historical posts do not flood the first daily digest.
   */
  markDigested?: boolean;
}

function buildInsertStatement(
  db: D1Database,
  item: NormalizedItem,
  markDigested: boolean,
): D1PreparedStatement {
  const row: CrawlItemRow = {
    id: crypto.randomUUID(),
    source_id: item.sourceId,
    url: item.canonicalUrl,
    title: item.title,
    body: item.body,
    diff_before: item.diffBefore ?? null,
    author: item.author ?? null,
    published_at: item.publishedAt ?? null,
    fetched_at: item.fetchedAt,
    content_hash: item.contentHash,
    keyword_hits: item.keywordHits.length > 0 ? JSON.stringify(item.keywordHits) : null,
    triage_result: null,
    extracted_json: null,
    event_id: null,
    digested_at: markDigested ? item.fetchedAt : null,
  };
  const v = crawlItemRowSchema.parse(row);
  return db
    .prepare(INSERT_ITEM_SQL)
    .bind(
      v.id,
      v.source_id,
      v.url,
      v.title,
      v.body,
      v.diff_before,
      v.author,
      v.published_at,
      v.fetched_at,
      v.content_hash,
      v.keyword_hits,
      v.digested_at,
    );
}

/**
 * Returns true when `sourceId` has never completed a successful crawl yet (`last_success_at IS NULL`).
 */
export async function isFirstSourceRun(db: D1Database, sourceId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT last_success_at FROM sources WHERE id = ?')
    .bind(sourceId)
    .first<{ last_success_at: string | null }>();
  return row === null || row.last_success_at === null;
}

/**
 * Validates every item, then inserts them in ONE `db.batch` (one D1 round trip), deduplicating on
 * `content_hash`. Never writes Classify-owned columns (`triage_result`, `extracted_json`, `event_id`).
 */
export async function insertItems(
  db: D1Database,
  items: NormalizedItem[],
  options: InsertItemsOptions = {},
): Promise<{ inserted: number; duplicates: number }> {
  if (items.length === 0) {
    return { inserted: 0, duplicates: 0 };
  }
  const markDigested = options.markDigested === true;
  const results = await db.batch(items.map((item) => buildInsertStatement(db, item, markDigested)));
  const inserted = results.filter((r) => r.meta.changes > 0).length;
  return { inserted, duplicates: items.length - inserted };
}

/** Single-item form of `insertItems`. */
export async function insertItem(
  db: D1Database,
  item: NormalizedItem,
  options: InsertItemsOptions = {},
): Promise<'inserted' | 'duplicate'> {
  const { inserted } = await insertItems(db, [item], options);
  return inserted === 1 ? 'inserted' : 'duplicate';
}

/**
 * Records a successful crawl for a source, resetting `consecutive_failures` to 0.
 */
export async function recordSourceSuccess(
  db: D1Database,
  sourceId: string,
  at: string,
): Promise<void> {
  await db
    .prepare('UPDATE sources SET consecutive_failures = 0, last_success_at = ? WHERE id = ?')
    .bind(at, sourceId)
    .run();
}

/**
 * Records a failed crawl for a source, incrementing `consecutive_failures` and storing a truncated error.
 */
export async function recordSourceFailure(
  db: D1Database,
  sourceId: string,
  error: string,
  at: string,
): Promise<void> {
  await db
    .prepare(
      'UPDATE sources SET consecutive_failures = consecutive_failures + 1, last_error_at = ?, last_error = ? WHERE id = ?',
    )
    .bind(at, error.slice(0, MAX_ERROR_LENGTH), sourceId)
    .run();
}
