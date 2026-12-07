export type SourcePlatform = 'android' | 'ios' | 'both';
export type SourceKind = 'rss' | 'html_diff' | 'reddit' | 'forum';
export type SourceTrust = 'official' | 'community' | 'news';
export type TriageStatus = 'relevant' | 'irrelevant' | 'error';
export type ItemTriageFilter = 'pending' | 'relevant' | 'irrelevant' | 'error';

export type EventType =
  | 'policy_new'
  | 'policy_update'
  | 'deadline'
  | 'enforcement_wave'
  | 'mass_removal'
  | 'api_change'
  | 'other';

export type EventStatus =
  | 'new'
  | 'monitoring'
  | 'confirmed'
  | 'action_needed'
  | 'done'
  | 'dismissed';

export type ImpactLevel = 'direct' | 'possible' | 'none';
export type EventFeedback = 'seen' | 'irrelevant';
export type EventSort = 'last_seen' | 'severity' | 'effective_date';

export interface ExtractedAffects {
  permissions: string[];
  sdks: string[];
  target_api: number | null;
  app_categories: string[];
  account_types: string[];
}

export interface PaginationMeta {
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export interface EventSummaryDto {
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
  directImpactCount: number;
}

export interface EventEvidenceItemDto {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceTrust: SourceTrust;
  url: string;
  title: string | null;
  body: string | null;
  diffBefore: string | null;
  author: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  keywordHits: string[];
  evidenceQuote: string | null;
  confidence: number | null;
}

export interface EventImpactDto {
  eventId: string;
  packageName: string;
  appName: string | null;
  impact: ImpactLevel;
  reason: string | null;
  actionVi: string | null;
  dueDate: string | null;
}

export interface EventDetailDto extends EventSummaryDto {
  items: EventEvidenceItemDto[];
  impacts: EventImpactDto[];
}

export interface ListEventsQuery {
  platform?: SourcePlatform;
  status?: EventStatus;
  type?: EventType;
  minSeverity?: number;
  packageName?: string;
  q?: string;
  sort?: EventSort;
  limit?: number;
  offset?: number;
}

export interface ListEventsResponse {
  data: EventSummaryDto[];
  pagination: PaginationMeta;
}

export interface GetEventDetailResponse {
  data: EventDetailDto;
}

export interface PatchEventBody {
  status?: EventStatus;
  feedback?: EventFeedback;
  ackBy?: string;
}

export interface PatchEventResponse {
  data: EventSummaryDto;
}

export interface ListItemsQuery {
  sourceId?: string;
  triageResult?: ItemTriageFilter;
  eventId?: string;
  limit?: number;
  offset?: number;
}

export interface ItemDto {
  id: string;
  sourceId: string;
  url: string;
  title: string | null;
  body: string | null;
  diffBefore: string | null;
  author: string | null;
  publishedAt: string | null;
  fetchedAt: string;
  keywordHits: string[];
  triageResult: TriageStatus | null;
  eventId: string | null;
  digestedAt: string | null;
}

export interface ListItemsResponse {
  data: ItemDto[];
  pagination: PaginationMeta;
}

export interface AppProfileData {
  platforms: SourcePlatform[];
  ui_stack?: 'compose' | 'views';
  target_sdk?: number;
  permissions: string[];
  sdks: string[];
  category?: string;
  markets: string[];
  owner_lark_open_id?: string;
}

export interface AppDto {
  packageName: string;
  name: string;
  profile: AppProfileData;
  updatedAt: string;
}

export interface ListAppsResponse {
  data: AppDto[];
}

export interface AppImpactItemDto extends EventImpactDto {
  event: EventSummaryDto;
}

export interface GetAppImpactsResponse {
  data: {
    app: AppDto;
    impacts: AppImpactItemDto[];
  };
}

export interface SourceHealthDto {
  id: string;
  name: string;
  platform: SourcePlatform;
  kind: SourceKind;
  trust: SourceTrust;
  url: string;
  enabled: boolean;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  checkedAt: string;
  sources: SourceHealthDto[];
}

export interface DigestPreviewItem {
  id: string;
  sourceId: string;
  sourceName: string;
  platform: string;
  title: string;
  url: string;
  isUpdate: boolean;
  keywordHits: string[];
}

export interface DigestPreview {
  dateLabel: string;
  totalItems: number;
  displayedItems: number;
  truncatedCount: number;
  groups: Record<string, Record<string, DigestPreviewItem[]>>;
  card: {
    config?: Record<string, unknown>;
    header?: Record<string, unknown>;
    elements: Record<string, unknown>[];
  };
}

export interface SendLarkCardResponse {
  data: {
    messageId: string | null;
    eventId?: string;
    skippedDuplicate?: boolean;
    preview?: DigestPreview;
    card?: Record<string, unknown>;
  };
}
