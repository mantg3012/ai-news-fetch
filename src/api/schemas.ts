import { z } from 'zod';
import { sourceKindSchema, sourcePlatformSchema, sourceTrustSchema } from '../config';

/**
 * Output HTTP REST API contract between API layer and Frontend / Admin callers.
 * Mirrors `docs/api.ts` verbatim so FE/BE/Lark share a single strict schema contract.
 */

export const API_ENDPOINTS = {
  health: 'GET /health',
  apiHealth: 'GET /api/health',
  listEvents: 'GET /api/events',
  getEventDetail: 'GET /api/events/:id',
  patchEvent: 'PATCH /api/events/:id',
  listItems: 'GET /api/items',
  listApps: 'GET /api/apps',
  getAppImpacts: 'GET /api/apps/:packageName/impacts',
  adminClassify: 'POST /api/admin/classify',
} as const;

export const MAX_CLASSIFY_BATCH_SIZE = 10;
export const DEFAULT_CLASSIFY_BATCH_SIZE = 5;
export const MAX_PAGE_LIMIT = 100;
export const DEFAULT_PAGE_LIMIT = 20;

export const triageStatusSchema = z.enum(['relevant', 'irrelevant', 'error']);
export type TriageStatus = z.infer<typeof triageStatusSchema>;

export const eventTypeSchema = z.enum([
  'policy_new',
  'policy_update',
  'deadline',
  'enforcement_wave',
  'mass_removal',
  'api_change',
  'other',
]);
export type EventType = z.infer<typeof eventTypeSchema>;

export const eventStatusSchema = z.enum([
  'new',
  'monitoring',
  'confirmed',
  'action_needed',
  'done',
  'dismissed',
]);
export type EventStatus = z.infer<typeof eventStatusSchema>;

export const impactLevelSchema = z.enum(['direct', 'possible', 'none']);
export type ImpactLevel = z.infer<typeof impactLevelSchema>;

export const feedbackSchema = z.enum(['seen', 'irrelevant']);
export type EventFeedback = z.infer<typeof feedbackSchema>;

export const extractedAffectsSchema = z.object({
  permissions: z.array(z.string()),
  sdks: z.array(z.string()),
  target_api: z.number().int().nullable(),
  app_categories: z.array(z.string()),
  account_types: z.array(z.string()),
});
export type ExtractedAffects = z.infer<typeof extractedAffectsSchema>;

export const apiErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'CONFLICT',
  'INTERNAL_ERROR',
]);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorResponseSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;

export const paginationMetaSchema = z.object({
  total: z.number().int().min(0),
  limit: z.number().int().min(1).max(MAX_PAGE_LIMIT),
  offset: z.number().int().min(0),
  hasMore: z.boolean(),
});
export type PaginationMeta = z.infer<typeof paginationMetaSchema>;

export const eventSortSchema = z.enum(['last_seen', 'severity', 'effective_date']);
export type EventSort = z.infer<typeof eventSortSchema>;

export const listEventsQuerySchema = z.object({
  platform: sourcePlatformSchema.optional(),
  status: eventStatusSchema.optional(),
  type: eventTypeSchema.optional(),
  minSeverity: z.coerce.number().int().min(0).max(100).optional(),
  packageName: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  sort: eventSortSchema.default('last_seen'),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;

export const eventSummaryDtoSchema = z.object({
  id: z.string().min(1),
  type: eventTypeSchema,
  platform: sourcePlatformSchema,
  titleVi: z.string().min(1),
  summaryVi: z.string().min(1),
  effectiveDate: z.string().nullable(),
  affects: extractedAffectsSchema.nullable(),
  hasOfficial: z.boolean(),
  corroboration: z.number().int().min(1),
  severity: z.number().int().min(0).max(100),
  status: eventStatusSchema,
  firstSeen: z.string().min(1),
  lastSeen: z.string().min(1),
  directImpactCount: z.number().int().min(0),
});
export type EventSummaryDto = z.infer<typeof eventSummaryDtoSchema>;

export const eventEvidenceItemDtoSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  sourceName: z.string().min(1),
  sourceTrust: sourceTrustSchema,
  url: z.url(),
  title: z.string().nullable(),
  body: z.string().nullable(),
  diffBefore: z.string().nullable(),
  author: z.string().nullable(),
  publishedAt: z.string().nullable(),
  fetchedAt: z.string().min(1),
  keywordHits: z.array(z.string()),
  evidenceQuote: z.string().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
});
export type EventEvidenceItemDto = z.infer<typeof eventEvidenceItemDtoSchema>;

export const eventImpactDtoSchema = z.object({
  eventId: z.string().min(1),
  packageName: z.string().min(1),
  appName: z.string().nullable(),
  impact: impactLevelSchema,
  reason: z.string().nullable(),
  actionVi: z.string().nullable(),
  dueDate: z.string().nullable(),
});
export type EventImpactDto = z.infer<typeof eventImpactDtoSchema>;

export const eventDetailDtoSchema = eventSummaryDtoSchema.extend({
  items: z.array(eventEvidenceItemDtoSchema),
  impacts: z.array(eventImpactDtoSchema),
});
export type EventDetailDto = z.infer<typeof eventDetailDtoSchema>;

export const listEventsResponseSchema = z.object({
  data: z.array(eventSummaryDtoSchema),
  pagination: paginationMetaSchema,
});
export type ListEventsResponse = z.infer<typeof listEventsResponseSchema>;

export const getEventDetailResponseSchema = z.object({
  data: eventDetailDtoSchema,
});
export type GetEventDetailResponse = z.infer<typeof getEventDetailResponseSchema>;

export const patchEventBodySchema = z
  .object({
    status: eventStatusSchema.optional(),
    feedback: feedbackSchema.optional(),
    ackBy: z.string().trim().min(1).max(120).optional(),
  })
  .refine(
    (body) => body.status !== undefined || body.feedback !== undefined || body.ackBy !== undefined,
    {
      message: 'At least one of status, feedback, or ackBy must be provided',
    },
  );
export type PatchEventBody = z.infer<typeof patchEventBodySchema>;

export const patchEventResponseSchema = z.object({
  data: eventSummaryDtoSchema,
});
export type PatchEventResponse = z.infer<typeof patchEventResponseSchema>;

export const itemTriageFilterSchema = z.enum(['pending', 'relevant', 'irrelevant', 'error']);
export type ItemTriageFilter = z.infer<typeof itemTriageFilterSchema>;

export const listItemsQuerySchema = z.object({
  sourceId: z.string().trim().min(1).optional(),
  triageResult: itemTriageFilterSchema.optional(),
  eventId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListItemsQuery = z.infer<typeof listItemsQuerySchema>;

export const itemDtoSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  url: z.url(),
  title: z.string().nullable(),
  body: z.string().nullable(),
  diffBefore: z.string().nullable(),
  author: z.string().nullable(),
  publishedAt: z.string().nullable(),
  fetchedAt: z.string().min(1),
  keywordHits: z.array(z.string()),
  triageResult: triageStatusSchema.nullable(),
  eventId: z.string().nullable(),
  digestedAt: z.string().nullable(),
});
export type ItemDto = z.infer<typeof itemDtoSchema>;

export const listItemsResponseSchema = z.object({
  data: z.array(itemDtoSchema),
  pagination: paginationMetaSchema,
});
export type ListItemsResponse = z.infer<typeof listItemsResponseSchema>;

export const appProfileDataSchema = z.object({
  platforms: z.array(sourcePlatformSchema).default(['android']),
  ui_stack: z.enum(['compose', 'views']).optional(),
  target_sdk: z.number().int().optional(),
  permissions: z.array(z.string()).default([]),
  sdks: z.array(z.string()).default([]),
  category: z.string().optional(),
  markets: z.array(z.string()).default([]),
  owner_lark_open_id: z.string().optional(),
});
export type AppProfileData = z.infer<typeof appProfileDataSchema>;

export const appDtoSchema = z.object({
  packageName: z.string().min(1),
  name: z.string().min(1),
  profile: appProfileDataSchema,
  updatedAt: z.string().min(1),
});
export type AppDto = z.infer<typeof appDtoSchema>;

export const listAppsResponseSchema = z.object({
  data: z.array(appDtoSchema),
});
export type ListAppsResponse = z.infer<typeof listAppsResponseSchema>;

export const appImpactItemDtoSchema = eventImpactDtoSchema.extend({
  event: eventSummaryDtoSchema,
});
export type AppImpactItemDto = z.infer<typeof appImpactItemDtoSchema>;

export const getAppImpactsResponseSchema = z.object({
  data: z.object({
    app: appDtoSchema,
    impacts: z.array(appImpactItemDtoSchema),
  }),
});
export type GetAppImpactsResponse = z.infer<typeof getAppImpactsResponseSchema>;

export const sourceHealthDtoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  platform: sourcePlatformSchema,
  kind: sourceKindSchema,
  trust: sourceTrustSchema,
  url: z.url(),
  enabled: z.boolean(),
  lastSuccessAt: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  lastError: z.string().nullable(),
  consecutiveFailures: z.number().int().min(0),
});
export type SourceHealthDto = z.infer<typeof sourceHealthDtoSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  service: z.string().min(1),
  checkedAt: z.string().min(1),
  sources: z.array(sourceHealthDtoSchema),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const sendDigestRequestSchema = z.object({
  previewOnly: z.boolean().default(false),
  forceIncludeDigested: z.boolean().default(false),
});
export type SendDigestRequest = z.infer<typeof sendDigestRequestSchema>;

export const sendAlertRequestSchema = z.object({
  eventId: z.string().trim().min(1).optional(),
  force: z.boolean().default(false),
  sourceApiBaseUrl: z.url().optional(),
});
export type SendAlertRequest = z.infer<typeof sendAlertRequestSchema>;
