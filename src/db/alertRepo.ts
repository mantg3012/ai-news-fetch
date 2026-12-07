import {
  appProfileDataSchema,
  eventStatusSchema,
  eventTypeSchema,
  extractedAffectsSchema,
  impactLevelSchema,
  triageStatusSchema,
  type AppDto,
  type AppImpactItemDto,
  type EventDetailDto,
  type EventEvidenceItemDto,
  type EventFeedback,
  type EventImpactDto,
  type EventStatus,
  type EventSummaryDto,
  type ItemDto,
  type ListEventsQuery,
  type ListItemsQuery,
  type PaginationMeta,
  type SourceHealthDto,
} from '../api/schemas';
import {
  getSourcesConfig,
  sourceKindSchema,
  sourcePlatformSchema,
  sourceTrustSchema,
  type SourceConfig,
  type SourcePlatform,
  type SourceTrust,
} from '../config';
import type { Env } from '../env';

export interface UndigestedItemRecord {
  id: string;
  sourceId: string;
  sourceName: string;
  platform: SourcePlatform;
  title: string;
  url: string;
  isUpdate: boolean;
  keywordHits: string[];
  fetchedAt: string;
}

export interface AlertRecord {
  id: string;
  eventId: string | null;
  kind: 'digest_daily' | 'digest_weekly' | 'alert' | 'health';
  channel: string;
  sentAt: string;
  larkMessageId: string | null;
  stateFingerprint: string | null;
  ackBy: string | null;
  feedback: EventFeedback | null;
  taskId: string | null;
}

export interface AlertEventRow {
  id: string;
  type: EventSummaryDto['type'];
  platform: SourcePlatform;
  titleVi: string;
  summaryVi: string;
  effectiveDate: string | null;
  affects: EventSummaryDto['affects'];
  hasOfficial: boolean;
  corroboration: number;
  severity: number;
  status: EventStatus;
  evidenceUrls: string[];
  evidenceQuote: string | null;
  impacts: EventImpactDto[];
}

interface RawSourceRow {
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

interface RawEventRow {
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
  direct_impact_count?: number;
}

interface RawItemRow {
  id: string;
  source_id: string;
  source_name?: string | null;
  source_trust?: string | null;
  source_platform?: string | null;
  url: string;
  title: string | null;
  body: string | null;
  diff_before: string | null;
  author: string | null;
  published_at: string | null;
  fetched_at: string;
  keyword_hits: string | null;
  triage_result: string | null;
  extracted_json: string | null;
  event_id: string | null;
  digested_at: string | null;
}

interface RawImpactRow {
  event_id: string;
  package_name: string;
  app_name: string | null;
  impact: string;
  reason: string | null;
  action_vi: string | null;
  due_date: string | null;
}

interface RawAppRow {
  package_name: string;
  name: string;
  profile_json: string;
  updated_at: string;
}

interface RawAlertRow {
  id: string;
  event_id: string | null;
  kind: string;
  channel: string;
  sent_at: string;
  lark_message_id: string | null;
  state_fingerprint: string | null;
  ack_by: string | null;
  feedback: string | null;
  task_id: string | null;
}

function getSourceFallbackMap(): Map<string, SourceConfig> {
  const map = new Map<string, SourceConfig>();
  try {
    for (const source of getSourcesConfig()) {
      map.set(source.id, source);
    }
  } catch {
    // Allow isolated tests without bundled config if needed
  }
  return map;
}

function parseJsonSafe<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function parseKeywordHits(raw: string | null): string[] {
  const parsed = parseJsonSafe<unknown>(raw);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is string => typeof entry === 'string');
}

function parseAffects(raw: string | null): EventSummaryDto['affects'] {
  const parsed = parseJsonSafe<unknown>(raw);
  if (!parsed) return null;
  const result = extractedAffectsSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

function mapEventRow(row: RawEventRow): EventSummaryDto {
  const parsedType = eventTypeSchema.safeParse(row.type);
  const parsedPlatform = sourcePlatformSchema.safeParse(row.platform);
  const parsedStatus = eventStatusSchema.safeParse(row.status);
  const hasOfficial = row.has_official === 1;

  return {
    id: row.id,
    type: parsedType.success ? parsedType.data : 'other',
    platform: parsedPlatform.success ? parsedPlatform.data : 'both',
    titleVi: row.title_vi,
    summaryVi: row.summary_vi,
    effectiveDate: hasOfficial ? row.effective_date : null,
    affects: parseAffects(row.affects_json),
    hasOfficial,
    corroboration: Math.max(1, row.corroboration),
    severity: Math.min(100, Math.max(0, row.severity)),
    status: parsedStatus.success ? parsedStatus.data : 'new',
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    directImpactCount: row.direct_impact_count ?? 0,
  };
}

function mapItemRow(row: RawItemRow): ItemDto {
  const parsedTriage = row.triage_result ? triageStatusSchema.safeParse(row.triage_result) : null;
  return {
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
    triageResult: parsedTriage?.success ? parsedTriage.data : null,
    eventId: row.event_id,
    digestedAt: row.digested_at,
  };
}

function mapAppRow(row: RawAppRow): AppDto {
  const parsedJson = parseJsonSafe<unknown>(row.profile_json) ?? {};
  const parsedProfile = appProfileDataSchema.safeParse(parsedJson);
  return {
    packageName: row.package_name,
    name: row.name,
    profile: parsedProfile.success ? parsedProfile.data : appProfileDataSchema.parse({}),
    updatedAt: row.updated_at,
  };
}

function mapImpactRow(row: RawImpactRow): EventImpactDto {
  const parsedImpact = impactLevelSchema.safeParse(row.impact);
  return {
    eventId: row.event_id,
    packageName: row.package_name,
    appName: row.app_name,
    impact: parsedImpact.success ? parsedImpact.data : 'none',
    reason: row.reason,
    actionVi: row.action_vi,
    dueDate: row.due_date,
  };
}

function buildPagination(total: number, limit: number, offset: number): PaginationMeta {
  return {
    total,
    limit,
    offset,
    hasMore: offset + limit < total,
  };
}

export class AlertRepository {
  constructor(private readonly db: Env['DB']) {}

  async listSourceHealth(): Promise<SourceHealthDto[]> {
    const result = await this.db
      .prepare(
        `SELECT id, name, platform, kind, trust, url, enabled, last_success_at, last_error_at, last_error, consecutive_failures
         FROM sources
         ORDER BY name ASC`,
      )
      .all<RawSourceRow>();

    return result.results.map((row) => ({
      id: row.id,
      name: row.name,
      platform: sourcePlatformSchema.catch('both').parse(row.platform),
      kind: sourceKindSchema.catch('rss').parse(row.kind),
      trust: sourceTrustSchema.catch('official').parse(row.trust),
      url: row.url,
      enabled: row.enabled === 1,
      lastSuccessAt: row.last_success_at,
      lastErrorAt: row.last_error_at,
      lastError: row.last_error,
      consecutiveFailures: row.consecutive_failures,
    }));
  }

  async listUndigestedItems(options?: {
    includeDigestedFallback?: boolean;
  }): Promise<UndigestedItemRecord[]> {
    const fallbackMap = getSourceFallbackMap();
    const whereClause = options?.includeDigestedFallback ? '1=1' : 'i.digested_at IS NULL';
    const query = `
      SELECT
        i.id,
        i.source_id,
        s.name AS source_name,
        s.platform AS source_platform,
        i.url,
        i.title,
        i.diff_before,
        i.fetched_at,
        i.keyword_hits
      FROM items i
      LEFT JOIN sources s ON s.id = i.source_id
      WHERE ${whereClause}
      ORDER BY
        CASE WHEN i.keyword_hits IS NOT NULL AND i.keyword_hits != '[]' AND i.keyword_hits != '' THEN 0 ELSE 1 END ASC,
        i.fetched_at DESC
    `;

    const result = await this.db.prepare(query).all<RawItemRow>();
    return result.results.map((row) => {
      const fallback = fallbackMap.get(row.source_id);
      const parsedPlatform = sourcePlatformSchema.safeParse(
        row.source_platform ?? fallback?.platform ?? 'both',
      );
      return {
        id: row.id,
        sourceId: row.source_id,
        sourceName: row.source_name ?? fallback?.name ?? row.source_id,
        platform: parsedPlatform.success ? parsedPlatform.data : 'both',
        title: row.title?.trim() || row.url,
        url: row.url,
        isUpdate: row.diff_before !== null && row.diff_before.trim().length > 0,
        keywordHits: parseKeywordHits(row.keyword_hits),
        fetchedAt: row.fetched_at,
      };
    });
  }

  async markItemsDigested(itemIds: string[], digestedAt: string): Promise<void> {
    if (itemIds.length === 0) return;
    const placeholders = itemIds.map(() => '?').join(', ');
    await this.db
      .prepare(`UPDATE items SET digested_at = ? WHERE id IN (${placeholders})`)
      .bind(digestedAt, ...itemIds)
      .run();
  }

  async recordAlert(input: {
    id?: string;
    eventId: string | null;
    kind: AlertRecord['kind'];
    channel: string;
    sentAt: string;
    larkMessageId: string | null;
    stateFingerprint: string | null;
    ackBy?: string | null;
    feedback?: EventFeedback | null;
  }): Promise<string> {
    const id = input.id ?? crypto.randomUUID();
    await this.db
      .prepare(
        `INSERT INTO alerts (id, event_id, kind, channel, sent_at, lark_message_id, state_fingerprint, ack_by, feedback, task_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .bind(
        id,
        input.eventId,
        input.kind,
        input.channel,
        input.sentAt,
        input.larkMessageId,
        input.stateFingerprint,
        input.ackBy ?? null,
        input.feedback ?? null,
      )
      .run();
    return id;
  }

  async getLatestAlertByEvent(eventId: string): Promise<AlertRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT id, event_id, kind, channel, sent_at, lark_message_id, state_fingerprint, ack_by, feedback, task_id
         FROM alerts
         WHERE event_id = ?
         ORDER BY sent_at DESC
         LIMIT 1`,
      )
      .bind(eventId)
      .first<RawAlertRow>();

    if (!row) return null;
    return {
      id: row.id,
      eventId: row.event_id,
      kind: (row.kind as AlertRecord['kind']) ?? 'alert',
      channel: row.channel,
      sentAt: row.sent_at,
      larkMessageId: row.lark_message_id,
      stateFingerprint: row.state_fingerprint,
      ackBy: row.ack_by,
      feedback: row.feedback === 'seen' || row.feedback === 'irrelevant' ? row.feedback : null,
      taskId: row.task_id,
    };
  }

  async listEvents(query: ListEventsQuery): Promise<{
    data: EventSummaryDto[];
    pagination: PaginationMeta;
  }> {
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
        `EXISTS (SELECT 1 FROM event_impacts ei_f WHERE ei_f.event_id = e.id AND ei_f.package_name = ? AND ei_f.impact != 'none')`,
      );
      params.push(query.packageName);
    }
    if (query.q) {
      conditions.push('(LOWER(e.title_vi) LIKE ? OR LOWER(e.summary_vi) LIKE ?)');
      const term = `%${query.q.toLowerCase()}%`;
      params.push(term, term);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    let orderSql = 'e.last_seen DESC';
    if (query.sort === 'severity') {
      orderSql = 'e.severity DESC, e.last_seen DESC';
    } else if (query.sort === 'effective_date') {
      orderSql =
        'CASE WHEN e.has_official = 1 AND e.effective_date IS NOT NULL THEN 0 ELSE 1 END ASC, e.effective_date ASC, e.severity DESC';
    }

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM events e ${whereSql}`)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRow?.total ?? 0;

    const rows = await this.db
      .prepare(
        `SELECT
           e.id, e.type, e.platform, e.title_vi, e.summary_vi, e.effective_date,
           e.affects_json, e.has_official, e.corroboration, e.severity, e.status,
           e.first_seen, e.last_seen,
           (SELECT COUNT(*) FROM event_impacts ei WHERE ei.event_id = e.id AND ei.impact = 'direct') AS direct_impact_count
         FROM events e
         ${whereSql}
         ORDER BY ${orderSql}
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, query.limit, query.offset)
      .all<RawEventRow>();

    return {
      data: rows.results.map(mapEventRow),
      pagination: buildPagination(total, query.limit, query.offset),
    };
  }

  async getEventSummary(eventId: string): Promise<EventSummaryDto | null> {
    const row = await this.db
      .prepare(
        `SELECT
           e.id, e.type, e.platform, e.title_vi, e.summary_vi, e.effective_date,
           e.affects_json, e.has_official, e.corroboration, e.severity, e.status,
           e.first_seen, e.last_seen,
           (SELECT COUNT(*) FROM event_impacts ei WHERE ei.event_id = e.id AND ei.impact = 'direct') AS direct_impact_count
         FROM events e
         WHERE e.id = ?`,
      )
      .bind(eventId)
      .first<RawEventRow>();

    return row ? mapEventRow(row) : null;
  }

  async getEventDetail(eventId: string): Promise<EventDetailDto | null> {
    const summary = await this.getEventSummary(eventId);
    if (!summary) return null;

    const fallbackMap = getSourceFallbackMap();
    const itemsRows = await this.db
      .prepare(
        `SELECT
           i.id, i.source_id, s.name AS source_name, s.trust AS source_trust,
           i.url, i.title, i.body, i.diff_before, i.author, i.published_at,
           i.fetched_at, i.keyword_hits, i.triage_result, i.extracted_json, i.event_id, i.digested_at
         FROM items i
         LEFT JOIN sources s ON s.id = i.source_id
         WHERE i.event_id = ?
         ORDER BY i.fetched_at DESC`,
      )
      .bind(eventId)
      .all<RawItemRow>();

    const items: EventEvidenceItemDto[] = itemsRows.results.map((row) => {
      const fallback = fallbackMap.get(row.source_id);
      const parsedTrust = sourceTrustSchema.safeParse(
        row.source_trust ?? fallback?.trust ?? 'official',
      );
      const extracted = parseJsonSafe<{ evidence_quote?: unknown; confidence?: unknown }>(
        row.extracted_json,
      );
      const evidenceQuote =
        typeof extracted?.evidence_quote === 'string' ? extracted.evidence_quote : null;
      const confidence =
        typeof extracted?.confidence === 'number' &&
        extracted.confidence >= 0 &&
        extracted.confidence <= 1
          ? extracted.confidence
          : null;

      return {
        id: row.id,
        sourceId: row.source_id,
        sourceName: row.source_name ?? fallback?.name ?? row.source_id,
        sourceTrust: (parsedTrust.success ? parsedTrust.data : 'official') as SourceTrust,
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

    const impactRows = await this.db
      .prepare(
        `SELECT
           ei.event_id, ei.package_name, a.name AS app_name, ei.impact, ei.reason, ei.action_vi, ei.due_date
         FROM event_impacts ei
         LEFT JOIN apps a ON a.package_name = ei.package_name
         WHERE ei.event_id = ?
         ORDER BY
           CASE ei.impact WHEN 'direct' THEN 0 WHEN 'possible' THEN 1 ELSE 2 END ASC,
           ei.package_name ASC`,
      )
      .bind(eventId)
      .all<RawImpactRow>();

    return {
      ...summary,
      items,
      impacts: impactRows.results.map(mapImpactRow),
    };
  }

  async applyEventFeedback(
    eventId: string,
    patch: {
      status?: EventStatus;
      feedback?: EventFeedback;
      ackBy?: string;
    },
  ): Promise<EventSummaryDto | null> {
    const existing = await this.getEventSummary(eventId);
    if (!existing) return null;

    let nextStatus = patch.status;
    if (!nextStatus && patch.feedback === 'irrelevant') {
      nextStatus = 'dismissed';
    } else if (!nextStatus && patch.feedback === 'seen' && existing.status === 'new') {
      nextStatus = 'monitoring';
    }

    const now = new Date().toISOString();
    if (nextStatus) {
      await this.db
        .prepare(`UPDATE events SET status = ?, last_seen = ? WHERE id = ?`)
        .bind(nextStatus, now, eventId)
        .run();
    }

    if (patch.feedback !== undefined || patch.ackBy !== undefined) {
      const latestAlert = await this.getLatestAlertByEvent(eventId);
      if (latestAlert) {
        await this.db
          .prepare(
            `UPDATE alerts
             SET feedback = COALESCE(?, feedback),
                 ack_by = COALESCE(?, ack_by)
             WHERE id = ?`,
          )
          .bind(patch.feedback ?? null, patch.ackBy ?? null, latestAlert.id)
          .run();
      } else {
        await this.recordAlert({
          eventId,
          kind: 'alert',
          channel: 'web_app',
          sentAt: now,
          larkMessageId: null,
          stateFingerprint: null,
          ackBy: patch.ackBy ?? null,
          feedback: patch.feedback ?? null,
        });
      }
    }

    return this.getEventSummary(eventId);
  }

  async listItems(query: ListItemsQuery): Promise<{
    data: ItemDto[];
    pagination: PaginationMeta;
  }> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (query.sourceId) {
      conditions.push('source_id = ?');
      params.push(query.sourceId);
    }
    if (query.triageResult) {
      if (query.triageResult === 'pending') {
        conditions.push('triage_result IS NULL');
      } else {
        conditions.push('triage_result = ?');
        params.push(query.triageResult);
      }
    }
    if (query.eventId) {
      conditions.push('event_id = ?');
      params.push(query.eventId);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM items ${whereSql}`)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRow?.total ?? 0;

    const rows = await this.db
      .prepare(
        `SELECT id, source_id, url, title, body, diff_before, author, published_at, fetched_at,
                keyword_hits, triage_result, extracted_json, event_id, digested_at
         FROM items
         ${whereSql}
         ORDER BY fetched_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, query.limit, query.offset)
      .all<RawItemRow>();

    return {
      data: rows.results.map(mapItemRow),
      pagination: buildPagination(total, query.limit, query.offset),
    };
  }

  async listApps(): Promise<AppDto[]> {
    const rows = await this.db
      .prepare(
        `SELECT package_name, name, profile_json, updated_at
         FROM apps
         ORDER BY name ASC`,
      )
      .all<RawAppRow>();

    return rows.results.map(mapAppRow);
  }

  async getAppImpacts(packageName: string): Promise<{
    app: AppDto;
    impacts: AppImpactItemDto[];
  } | null> {
    const appRow = await this.db
      .prepare(
        `SELECT package_name, name, profile_json, updated_at
         FROM apps
         WHERE package_name = ?`,
      )
      .bind(packageName)
      .first<RawAppRow>();

    if (!appRow) return null;
    const app = mapAppRow(appRow);

    const rows = await this.db
      .prepare(
        `SELECT
           ei.event_id, ei.package_name, ? AS app_name, ei.impact, ei.reason, ei.action_vi, ei.due_date,
           e.id AS e_id, e.type, e.platform, e.title_vi, e.summary_vi, e.effective_date,
           e.affects_json, e.has_official, e.corroboration, e.severity, e.status, e.first_seen, e.last_seen,
           (SELECT COUNT(*) FROM event_impacts ei2 WHERE ei2.event_id = e.id AND ei2.impact = 'direct') AS direct_impact_count
         FROM event_impacts ei
         INNER JOIN events e ON e.id = ei.event_id
         WHERE ei.package_name = ?
         ORDER BY
           CASE ei.impact WHEN 'direct' THEN 0 WHEN 'possible' THEN 1 ELSE 2 END ASC,
           e.severity DESC`,
      )
      .bind(app.name, packageName)
      .all<RawImpactRow & RawEventRow>();

    const impacts: AppImpactItemDto[] = rows.results.map((row) => ({
      ...mapImpactRow(row),
      event: mapEventRow({ ...row, id: row.event_id }),
    }));

    return { app, impacts };
  }

  async getAlertEventPayload(eventId?: string): Promise<AlertEventRow | null> {
    let targetId = eventId;
    if (!targetId) {
      const top = await this.db
        .prepare(
          `SELECT id FROM events
           WHERE status NOT IN ('done', 'dismissed')
           ORDER BY severity DESC, last_seen DESC
           LIMIT 1`,
        )
        .first<{ id: string }>();
      targetId = top?.id;
    }

    if (!targetId) return null;
    const detail = await this.getEventDetail(targetId);
    if (!detail) return null;

    const evidenceQuote =
      detail.items.find((item) => item.evidenceQuote)?.evidenceQuote ?? null;

    return {
      id: detail.id,
      type: detail.type,
      platform: detail.platform,
      titleVi: detail.titleVi,
      summaryVi: detail.summaryVi,
      effectiveDate: detail.effectiveDate,
      affects: detail.affects,
      hasOfficial: detail.hasOfficial,
      corroboration: detail.corroboration,
      severity: detail.severity,
      status: detail.status,
      evidenceUrls: detail.items.map((item) => item.url),
      evidenceQuote,
      impacts: detail.impacts,
    };
  }
}
