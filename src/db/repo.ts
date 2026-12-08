import { z } from 'zod';
import {
  getSourcesConfig,
  sourceKindSchema,
  sourcePlatformSchema,
  sourceTrustSchema,
  type SourceConfig,
  type SourcePlatform,
  type SourceTrust,
} from '../config';
import {
  appProfileDataSchema,
  crawlItemRowSchema,
  eventStatusSchema,
  eventTypeSchema,
  extractedAffectsSchema,
  impactLevelSchema,
  parseKeywordHits,
  triageStatusSchema,
  type AppDto,
  type AppImpactItemDto,
  type AppProfileData,
  type CrawlItemRow,
  type EventDetailDto,
  type EventEvidenceItemDto,
  type EventImpactDto,
  type EventStatus,
  type EventSummaryDto,
  type EventType,
  type ExtractedAffects,
  type ImpactLevel,
  type ItemDto,
  type ListEventsQuery,
  type ListItemsQuery,
  type PatchEventBody,
  type SourceHealthDto,
  type TriageStatus,
} from '../contracts';
import type { Env } from '../env';
import type { NormalizedItem } from '../pipeline/normalize';

export interface SourceHealthRow {
  id: string;
  name: string;
  platform: string;
  kind: string;
  trust: string;
  url: string;
  enabled: number;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
}

export interface SnapshotRow {
  source_id: string;
  section_key: string;
  content_hash: string;
  text: string;
  fetched_at: string;
}

export interface UpsertEventInput {
  id: string;
  type: EventType;
  platform: SourcePlatform;
  titleVi: string;
  summaryVi: string;
  effectiveDate: string | null;
  affects: ExtractedAffects | null;
  hasOfficial: boolean;
  corroboration: number;
  severity: number;
  status: EventStatus;
  firstSeen: string;
  lastSeen: string;
}

export interface UpsertEventImpactInput {
  packageName: string;
  impact: ImpactLevel;
  reason: string | null;
  actionVi: string | null;
  dueDate: string | null;
}

export interface CommunityWaveCandidateRow extends CrawlItemRow {
  source_platform: SourcePlatform;
  source_name: string;
}

export interface ExistingWaveEventRef {
  id: string;
  slug: string;
  titleVi: string;
  summaryVi: string;
  linkedItemCount: number;
}

interface CountRow {
  total: number;
}

interface EventRowWithCounts {
  id: string;
  type: string;
  platform: string;
  title_vi: string;
  summary_vi: string;
  effective_date: string | null;
  affects_json: string | null;
  has_official: number;
  corroboration: number;
  severity: number;
  status: string;
  first_seen: string;
  last_seen: string;
  direct_impact_count: number;
}

interface EventEvidenceJoinRow {
  id: string;
  source_id: string;
  source_name: string | null;
  source_trust: string | null;
  url: string;
  title: string | null;
  body: string | null;
  diff_before: string | null;
  author: string | null;
  published_at: string | null;
  fetched_at: string;
  keyword_hits: string | null;
  extracted_json: string | null;
}

interface EventImpactJoinRow {
  event_id: string;
  package_name: string;
  app_name: string | null;
  impact: string;
  reason: string | null;
  action_vi: string | null;
  due_date: string | null;
}

interface ItemTableRow {
  id: string;
  source_id: string;
  url: string;
  title: string | null;
  body: string | null;
  diff_before: string | null;
  author: string | null;
  published_at: string | null;
  fetched_at: string;
  content_hash: string;
  keyword_hits: string | null;
  triage_result: string | null;
  extracted_json: string | null;
  event_id: string | null;
  digested_at: string | null;
}

interface CommunityWaveCandidateQueryRow extends ItemTableRow {
  source_platform: string;
  source_name: string;
}

interface ExistingWaveQueryRow {
  id: string;
  title_vi: string;
  summary_vi: string;
  linked_item_count: number;
}

interface AppRow {
  package_name: string;
  name: string;
  profile_json: string;
  updated_at: string;
}

interface AppImpactWithEventJoinRow extends EventRowWithCounts {
  impact_event_id: string;
  impact_package_name: string;
  impact_level: string;
  impact_reason: string | null;
  impact_action_vi: string | null;
  impact_due_date: string | null;
}

const extractedEvidenceMetaSchema = z.object({
  evidence_quote: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
});

function parseAffectsJson(raw: string | null): ExtractedAffects | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = extractedAffectsSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function parseExtractedEvidence(raw: string | null): {
  evidenceQuote: string | null;
  confidence: number | null;
} {
  if (!raw) {
    return { evidenceQuote: null, confidence: null };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = extractedEvidenceMetaSchema.safeParse(parsed);
    if (!result.success) {
      return { evidenceQuote: null, confidence: null };
    }
    return {
      evidenceQuote: result.data.evidence_quote ?? null,
      confidence: result.data.confidence ?? null,
    };
  } catch {
    return { evidenceQuote: null, confidence: null };
  }
}

function parseAppProfileJson(raw: string): AppProfileData {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = appProfileDataSchema.safeParse(parsed);
    if (result.success) {
      return result.data;
    }
  } catch {
    // Fall through to safe default profile
  }
  return appProfileDataSchema.parse({});
}

function parseEventType(raw: string): EventType {
  const parsed = eventTypeSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'other';
}

function parsePlatform(raw: string): SourcePlatform {
  const parsed = sourcePlatformSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'both';
}

function parseEventStatus(raw: string): EventStatus {
  const parsed = eventStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'new';
}

function parseImpactLevel(raw: string): ImpactLevel {
  const parsed = impactLevelSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'none';
}

function parseTriageStatus(raw: string | null): TriageStatus | null {
  if (raw === null) {
    return null;
  }
  const parsed = triageStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function mapEventRowToSummary(row: EventRowWithCounts): EventSummaryDto {
  const hasOfficial = row.has_official === 1;
  return {
    id: row.id,
    type: parseEventType(row.type),
    platform: parsePlatform(row.platform),
    titleVi: row.title_vi,
    summaryVi: row.summary_vi,
    effectiveDate: hasOfficial ? row.effective_date : null,
    affects: parseAffectsJson(row.affects_json),
    hasOfficial,
    corroboration: Math.max(1, row.corroboration),
    severity: Math.min(100, Math.max(0, row.severity)),
    status: parseEventStatus(row.status),
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    directImpactCount: Math.max(0, Number(row.direct_impact_count ?? 0)),
  };
}

function resolveSourceFallback(
  sourceId: string,
  dbName: string | null,
  dbTrust: string | null,
): { sourceName: string; sourceTrust: SourceTrust } {
  const configSource = getSourcesConfig().find((source) => source.id === sourceId);
  const parsedDbTrust = dbTrust ? sourceTrustSchema.safeParse(dbTrust) : null;
  const sourceTrust: SourceTrust =
    parsedDbTrust && parsedDbTrust.success
      ? parsedDbTrust.data
      : (configSource?.trust ?? 'community');

  return {
    sourceName: dbName ?? configSource?.name ?? sourceId,
    sourceTrust,
  };
}

export function mapSourceRowToHealthDto(row: SourceHealthRow): SourceHealthDto {
  const parsedPlatform = sourcePlatformSchema.safeParse(row.platform);
  const parsedKind = sourceKindSchema.safeParse(row.kind);
  const parsedTrust = sourceTrustSchema.safeParse(row.trust);

  return {
    id: row.id,
    name: row.name,
    platform: parsedPlatform.success ? parsedPlatform.data : 'both',
    kind: parsedKind.success ? parsedKind.data : 'rss',
    trust: parsedTrust.success ? parsedTrust.data : 'community',
    url: row.url,
    enabled: row.enabled === 1,
    lastSuccessAt: row.last_success_at,
    lastErrorAt: row.last_error_at,
    lastError: row.last_error,
    consecutiveFailures: Math.max(0, row.consecutive_failures),
  };
}

const EVENT_SUMMARY_SELECT = `
  SELECT
    e.id,
    e.type,
    e.platform,
    e.title_vi,
    e.summary_vi,
    e.effective_date,
    e.affects_json,
    e.has_official,
    e.corroboration,
    e.severity,
    e.status,
    e.first_seen,
    e.last_seen,
    (
      SELECT COUNT(*)
      FROM event_impacts ei
      WHERE ei.event_id = e.id AND ei.impact = 'direct'
    ) AS direct_impact_count
  FROM events e
`;

/**
 * D1 repository layer for sources, items, events, apps, event_impacts, and alerts.
 * Crawler-owned snapshot/upsert methods remain stubbed for the Backend Crawler stream.
 */
export class RadarRepository {
  constructor(private readonly db: Env['DB']) {}

  async syncSources(sources: SourceConfig[]): Promise<void> {
    if (sources.length === 0) {
      return;
    }

    const statements = sources.map((source) =>
      this.db
        .prepare(
          `INSERT INTO sources (id, name, platform, kind, trust, url, enabled)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             platform = excluded.platform,
             kind = excluded.kind,
             trust = excluded.trust,
             url = excluded.url,
             enabled = excluded.enabled`,
        )
        .bind(
          source.id,
          source.name,
          source.platform,
          source.kind,
          source.trust,
          source.url,
          source.enabled ? 1 : 0,
        ),
    );

    await this.db.batch(statements);
  }

  async listSourceHealth(): Promise<SourceHealthRow[]> {
    const result = await this.db
      .prepare(
        `SELECT id, name, platform, kind, trust, url, enabled,
                last_success_at, last_error_at, last_error, consecutive_failures
         FROM sources
         ORDER BY platform ASC, id ASC`,
      )
      .all<SourceHealthRow>();

    return result.results;
  }

  async getSourceById(sourceId: string): Promise<SourceHealthRow | null> {
    return this.db
      .prepare(
        `SELECT id, name, platform, kind, trust, url, enabled,
                last_success_at, last_error_at, last_error, consecutive_failures
         FROM sources
         WHERE id = ?`,
      )
      .bind(sourceId)
      .first<SourceHealthRow>();
  }

  async listPendingItemsForClassify(limit: number, itemIds?: string[]): Promise<CrawlItemRow[]> {
    let rows: ItemTableRow[];

    if (itemIds && itemIds.length > 0) {
      const placeholders = itemIds.map(() => '?').join(', ');
      const result = await this.db
        .prepare(
          `SELECT id, source_id, url, title, body, diff_before, author, published_at,
                  fetched_at, content_hash, keyword_hits, triage_result, extracted_json,
                  event_id, digested_at
           FROM items
           WHERE id IN (${placeholders})
           ORDER BY fetched_at ASC
           LIMIT ?`,
        )
        .bind(...itemIds, limit)
        .all<ItemTableRow>();
      rows = result.results;
    } else {
      const result = await this.db
        .prepare(
          `SELECT id, source_id, url, title, body, diff_before, author, published_at,
                  fetched_at, content_hash, keyword_hits, triage_result, extracted_json,
                  event_id, digested_at
           FROM items
           WHERE triage_result IS NULL
           ORDER BY fetched_at ASC
           LIMIT ?`,
        )
        .bind(limit)
        .all<ItemTableRow>();
      rows = result.results;
    }

    return rows.map((row) =>
      crawlItemRowSchema.parse({
        ...row,
        triage_result: parseTriageStatus(row.triage_result),
      }),
    );
  }

  async countPendingItems(): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM items WHERE triage_result IS NULL`)
      .first<CountRow>();

    return Number(row?.total ?? 0);
  }

  /**
   * Lists recent unassigned community items matching at least one compliance keyword,
   * used by the Community Wave Detector (`src/pipeline/cluster.ts`).
   */
  async listCommunityWaveCandidates(
    sinceIso: string,
    limit = 60,
  ): Promise<CommunityWaveCandidateRow[]> {
    const result = await this.db
      .prepare(
        `SELECT
           i.id, i.source_id, i.url, i.title, i.body, i.diff_before, i.author,
           i.published_at, i.fetched_at, i.content_hash, i.keyword_hits,
           i.triage_result, i.extracted_json, i.event_id, i.digested_at,
           s.platform AS source_platform,
           s.name AS source_name
         FROM items i
         INNER JOIN sources s ON s.id = i.source_id
         WHERE s.trust = 'community'
           AND i.fetched_at >= ?
           AND i.event_id IS NULL
           AND i.keyword_hits IS NOT NULL
           AND i.keyword_hits != '[]'
         ORDER BY i.fetched_at DESC, i.id ASC
         LIMIT ?`,
      )
      .bind(sinceIso, limit)
      .all<CommunityWaveCandidateQueryRow>();

    return result.results.map((row) => {
      const parsedItem = crawlItemRowSchema.parse({
        id: row.id,
        source_id: row.source_id,
        url: row.url,
        title: row.title,
        body: row.body,
        diff_before: row.diff_before,
        author: row.author,
        published_at: row.published_at,
        fetched_at: row.fetched_at,
        content_hash: row.content_hash,
        keyword_hits: row.keyword_hits,
        triage_result: parseTriageStatus(row.triage_result),
        extracted_json: row.extracted_json,
        event_id: row.event_id,
        digested_at: row.digested_at,
      });

      return {
        ...parsedItem,
        source_platform: parsePlatform(row.source_platform),
        source_name: row.source_name,
      };
    });
  }

  /**
   * Lists open community wave events (`evt_wave_<platform>_<slug>`) seen within the recent window
   * so newly crawled posts can attach to an existing wave instead of duplicating events.
   */
  async listRecentWaveEvents(
    platform: SourcePlatform,
    sinceIso: string,
  ): Promise<ExistingWaveEventRef[]> {
    const prefix = `evt_wave_${platform}_`;
    const result = await this.db
      .prepare(
        `SELECT
           e.id,
           e.title_vi,
           e.summary_vi,
           (SELECT COUNT(*) FROM items i WHERE i.event_id = e.id) AS linked_item_count
         FROM events e
         WHERE e.id LIKE ?
           AND e.platform = ?
           AND e.has_official = 0
           AND e.status NOT IN ('done', 'dismissed')
           AND e.last_seen >= ?
         ORDER BY e.last_seen DESC
         LIMIT 20`,
      )
      .bind(`${prefix}%`, platform, sinceIso)
      .all<ExistingWaveQueryRow>();

    return result.results
      .filter((row) => row.id.startsWith(prefix) && row.id.length > prefix.length)
      .map((row) => ({
        id: row.id,
        slug: row.id.slice(prefix.length),
        titleVi: row.title_vi,
        summaryVi: row.summary_vi,
        linkedItemCount: Math.max(0, Number(row.linked_item_count ?? 0)),
      }));
  }

  async countItemsForEvent(eventId: string): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM items WHERE event_id = ?`)
      .bind(eventId)
      .first<CountRow>();

    return Number(row?.total ?? 0);
  }

  async saveItemClassification(
    itemId: string,
    triageResult: TriageStatus,
    extractedJson: string | null,
    eventId: string | null,
  ): Promise<void> {
    await this.db
      .prepare(
        `UPDATE items
         SET triage_result = ?, extracted_json = ?, event_id = ?
         WHERE id = ?`,
      )
      .bind(triageResult, extractedJson, eventId, itemId)
      .run();
  }

  async listItems(query: ListItemsQuery): Promise<{ items: ItemDto[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.sourceId) {
      conditions.push('source_id = ?');
      params.push(query.sourceId);
    }

    if (query.triageResult === 'pending') {
      conditions.push('triage_result IS NULL');
    } else if (query.triageResult) {
      conditions.push('triage_result = ?');
      params.push(query.triageResult);
    }

    if (query.eventId) {
      conditions.push('event_id = ?');
      params.push(query.eventId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM items ${whereClause}`)
      .bind(...params)
      .first<CountRow>();

    const rows = await this.db
      .prepare(
        `SELECT id, source_id, url, title, body, diff_before, author, published_at,
                fetched_at, content_hash, keyword_hits, triage_result, extracted_json,
                event_id, digested_at
         FROM items
         ${whereClause}
         ORDER BY fetched_at DESC, id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, query.limit, query.offset)
      .all<ItemTableRow>();

    const items: ItemDto[] = rows.results.map((row) => ({
      id: row.id,
      sourceId: row.source_id,
      url: row.url,
      title: row.title,
      body: row.body,
      diffBefore: row.diff_before,
      author: row.author,
      publishedAt: row.published_at,
      fetchedAt: row.fetched_at,
      keywordHits: parseKeywordHits(row.keyword_hits),
      triageResult: parseTriageStatus(row.triage_result),
      eventId: row.event_id,
      digestedAt: row.digested_at,
    }));

    return {
      items,
      total: Number(countRow?.total ?? 0),
    };
  }

  async listEvents(query: ListEventsQuery): Promise<{ events: EventSummaryDto[]; total: number }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.platform) {
      conditions.push('e.platform = ?');
      params.push(query.platform);
    }

    if (query.status) {
      conditions.push('e.status = ?');
      params.push(query.status);
    }

    if (query.type) {
      conditions.push('e.type = ?');
      params.push(query.type);
    }

    if (query.minSeverity !== undefined) {
      conditions.push('e.severity >= ?');
      params.push(query.minSeverity);
    }

    if (query.packageName) {
      conditions.push(
        `EXISTS (
           SELECT 1 FROM event_impacts ei
           WHERE ei.event_id = e.id AND ei.package_name = ? AND ei.impact != 'none'
         )`,
      );
      params.push(query.packageName);
    }

    if (query.q) {
      const pattern = `%${query.q.toLowerCase()}%`;
      conditions.push('(LOWER(e.title_vi) LIKE ? OR LOWER(e.summary_vi) LIKE ?)');
      params.push(pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    let orderByClause = 'ORDER BY e.last_seen DESC, e.severity DESC';
    if (query.sort === 'severity') {
      orderByClause = 'ORDER BY e.severity DESC, e.last_seen DESC';
    } else if (query.sort === 'effective_date') {
      orderByClause =
        'ORDER BY CASE WHEN e.effective_date IS NULL THEN 1 ELSE 0 END ASC, e.effective_date ASC, e.severity DESC';
    }

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM events e ${whereClause}`)
      .bind(...params)
      .first<CountRow>();

    const rows = await this.db
      .prepare(
        `${EVENT_SUMMARY_SELECT}
         ${whereClause}
         ${orderByClause}
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, query.limit, query.offset)
      .all<EventRowWithCounts>();

    return {
      events: rows.results.map(mapEventRowToSummary),
      total: Number(countRow?.total ?? 0),
    };
  }

  async getEventSummary(eventId: string): Promise<EventSummaryDto | null> {
    const row = await this.db
      .prepare(`${EVENT_SUMMARY_SELECT} WHERE e.id = ?`)
      .bind(eventId)
      .first<EventRowWithCounts>();

    return row ? mapEventRowToSummary(row) : null;
  }

  async getEventDetail(eventId: string): Promise<EventDetailDto | null> {
    const summary = await this.getEventSummary(eventId);
    if (!summary) {
      return null;
    }

    const [evidenceRes, impactsRes] = await Promise.all([
      this.db
        .prepare(
          `SELECT
             i.id,
             i.source_id,
             s.name AS source_name,
             s.trust AS source_trust,
             i.url,
             i.title,
             i.body,
             i.diff_before,
             i.author,
             i.published_at,
             i.fetched_at,
             i.keyword_hits,
             i.extracted_json
           FROM items i
           LEFT JOIN sources s ON s.id = i.source_id
           WHERE i.event_id = ?
           ORDER BY i.fetched_at DESC, i.id ASC`,
        )
        .bind(eventId)
        .all<EventEvidenceJoinRow>(),
      this.db
        .prepare(
          `SELECT
             ei.event_id,
             ei.package_name,
             a.name AS app_name,
             ei.impact,
             ei.reason,
             ei.action_vi,
             ei.due_date
           FROM event_impacts ei
           LEFT JOIN apps a ON a.package_name = ei.package_name
           WHERE ei.event_id = ?
           ORDER BY
             CASE ei.impact WHEN 'direct' THEN 0 WHEN 'possible' THEN 1 ELSE 2 END ASC,
             ei.package_name ASC`,
        )
        .bind(eventId)
        .all<EventImpactJoinRow>(),
    ]);

    const items: EventEvidenceItemDto[] = evidenceRes.results.map((row) => {
      const { sourceName, sourceTrust } = resolveSourceFallback(
        row.source_id,
        row.source_name,
        row.source_trust,
      );
      const { evidenceQuote, confidence } = parseExtractedEvidence(row.extracted_json);

      return {
        id: row.id,
        sourceId: row.source_id,
        sourceName,
        sourceTrust,
        url: row.url,
        title: row.title,
        body: row.body,
        diffBefore: row.diff_before,
        author: row.author,
        publishedAt: row.published_at,
        fetchedAt: row.fetched_at,
        keywordHits: parseKeywordHits(row.keyword_hits),
        evidenceQuote,
        confidence,
      };
    });

    const impacts: EventImpactDto[] = impactsRes.results.map((row) => ({
      eventId: row.event_id,
      packageName: row.package_name,
      appName: row.app_name,
      impact: parseImpactLevel(row.impact),
      reason: row.reason,
      actionVi: row.action_vi,
      dueDate: row.due_date,
    }));

    return {
      ...summary,
      items,
      impacts,
    };
  }

  async patchEvent(
    eventId: string,
    body: PatchEventBody,
    now: Date = new Date(),
  ): Promise<EventSummaryDto | null> {
    const existing = await this.getEventSummary(eventId);
    if (!existing) {
      return null;
    }

    const statements: D1PreparedStatement[] = [];

    if (body.status !== undefined) {
      statements.push(
        this.db.prepare(`UPDATE events SET status = ? WHERE id = ?`).bind(body.status, eventId),
      );
    }

    if (body.feedback !== undefined || body.ackBy !== undefined) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO alerts (id, event_id, kind, channel, sent_at, ack_by, feedback)
             VALUES (?, ?, 'alert', 'web_ui', ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            eventId,
            now.toISOString(),
            body.ackBy ?? null,
            body.feedback ?? null,
          ),
      );
    }

    if (statements.length > 0) {
      await this.db.batch(statements);
    }

    return this.getEventSummary(eventId);
  }

  async upsertEvent(input: UpsertEventInput): Promise<void> {
    const safeEffectiveDate = input.hasOfficial ? input.effectiveDate : null;
    await this.db
      .prepare(
        `INSERT INTO events (
           id, type, platform, title_vi, summary_vi, effective_date, affects_json,
           has_official, corroboration, severity, status, first_seen, last_seen
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           type = excluded.type,
           platform = excluded.platform,
           title_vi = excluded.title_vi,
           summary_vi = excluded.summary_vi,
           effective_date = excluded.effective_date,
           affects_json = excluded.affects_json,
           has_official = excluded.has_official,
           corroboration = excluded.corroboration,
           severity = excluded.severity,
           status = excluded.status,
           last_seen = excluded.last_seen`,
      )
      .bind(
        input.id,
        input.type,
        input.platform,
        input.titleVi,
        input.summaryVi,
        safeEffectiveDate,
        input.affects ? JSON.stringify(input.affects) : null,
        input.hasOfficial ? 1 : 0,
        input.corroboration,
        input.severity,
        input.status,
        input.firstSeen,
        input.lastSeen,
      )
      .run();
  }

  async upsertEventImpacts(eventId: string, impacts: UpsertEventImpactInput[]): Promise<void> {
    if (impacts.length === 0) {
      return;
    }

    const statements = impacts.map((impact) =>
      this.db
        .prepare(
          `INSERT INTO event_impacts (event_id, package_name, impact, reason, action_vi, due_date)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(event_id, package_name) DO UPDATE SET
             impact = excluded.impact,
             reason = excluded.reason,
             action_vi = excluded.action_vi,
             due_date = excluded.due_date`,
        )
        .bind(
          eventId,
          impact.packageName,
          impact.impact,
          impact.reason,
          impact.actionVi,
          impact.dueDate,
        ),
    );

    await this.db.batch(statements);
  }

  async listApps(): Promise<AppDto[]> {
    const result = await this.db
      .prepare(
        `SELECT package_name, name, profile_json, updated_at
         FROM apps
         ORDER BY name ASC, package_name ASC`,
      )
      .all<AppRow>();

    return result.results.map((row) => ({
      packageName: row.package_name,
      name: row.name,
      profile: parseAppProfileJson(row.profile_json),
      updatedAt: row.updated_at,
    }));
  }

  async getAppWithImpacts(
    packageName: string,
  ): Promise<{ app: AppDto; impacts: AppImpactItemDto[] } | null> {
    const appRow = await this.db
      .prepare(
        `SELECT package_name, name, profile_json, updated_at
         FROM apps
         WHERE package_name = ?`,
      )
      .bind(packageName)
      .first<AppRow>();

    if (!appRow) {
      return null;
    }

    const app: AppDto = {
      packageName: appRow.package_name,
      name: appRow.name,
      profile: parseAppProfileJson(appRow.profile_json),
      updatedAt: appRow.updated_at,
    };

    const rows = await this.db
      .prepare(
        `SELECT
           ei.event_id AS impact_event_id,
           ei.package_name AS impact_package_name,
           ei.impact AS impact_level,
           ei.reason AS impact_reason,
           ei.action_vi AS impact_action_vi,
           ei.due_date AS impact_due_date,
           e.id,
           e.type,
           e.platform,
           e.title_vi,
           e.summary_vi,
           e.effective_date,
           e.affects_json,
           e.has_official,
           e.corroboration,
           e.severity,
           e.status,
           e.first_seen,
           e.last_seen,
           (
             SELECT COUNT(*)
             FROM event_impacts ei2
             WHERE ei2.event_id = e.id AND ei2.impact = 'direct'
           ) AS direct_impact_count
         FROM event_impacts ei
         INNER JOIN events e ON e.id = ei.event_id
         WHERE ei.package_name = ?
         ORDER BY
           CASE ei.impact WHEN 'direct' THEN 0 WHEN 'possible' THEN 1 ELSE 2 END ASC,
           e.severity DESC,
           e.last_seen DESC`,
      )
      .bind(packageName)
      .all<AppImpactWithEventJoinRow>();

    const impacts: AppImpactItemDto[] = rows.results.map((row) => ({
      eventId: row.impact_event_id,
      packageName: row.impact_package_name,
      appName: app.name,
      impact: parseImpactLevel(row.impact_level),
      reason: row.impact_reason,
      actionVi: row.impact_action_vi,
      dueDate: row.impact_due_date,
      event: mapEventRowToSummary(row),
    }));

    return { app, impacts };
  }

  /**
   * TODO(IMPLEMENTATION_BRIEF.md Section 6 - Collector `html_diff`): Owned by Backend Crawler.
   */
  async getSnapshots(_sourceId: string): Promise<SnapshotRow[]> {
    throw new Error('Not implemented');
  }

  /**
   * TODO(IMPLEMENTATION_BRIEF.md Section 6 - `normalize.ts` & Section 7): Owned by Backend Crawler.
   */
  async upsertItem(_item: NormalizedItem, _markDigested?: boolean): Promise<boolean> {
    throw new Error('Not implemented');
  }
}
