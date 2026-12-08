import {
  classifyBatchRequestSchema,
  detectWavesRequestSchema,
  listEventsQuerySchema,
  listItemsQuerySchema,
  patchEventBodySchema,
  type ClassifyBatchResponse,
  type DetectWavesResponse,
  type GetAppImpactsResponse,
  type GetEventDetailResponse,
  type ListAppsResponse,
  type ListEventsResponse,
  type ListItemsResponse,
  type PatchEventResponse,
} from '../contracts';
import { RadarRepository } from '../db/repo';
import type { Env } from '../env';
import { getHealthReport } from '../health';
import { LlmError } from '../llm';
import { classifyPendingItems } from '../pipeline/classify';
import { detectCommunityWaves } from '../pipeline/cluster';
import {
  buildCorsHeaders,
  buildPaginationMeta,
  errorResponse,
  jsonResponse,
  logJson,
  parseJsonBody,
  parseQueryParams,
  verifyAdminToken,
} from './http';

const EVENT_DETAIL_PATTERN = /^\/api\/events\/([^/]+)$/;
const APP_IMPACTS_PATTERN = /^\/api\/apps\/([^/]+)\/impacts$/;

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export async function handleApiRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const pathname = normalizePathname(url.pathname);
  const method = request.method.toUpperCase();
  const corsHeaders = buildCorsHeaders(request, env);

  logJson({
    level: 'info',
    sourceId: null,
    step: 'fetch',
    msg: `${method} ${pathname}`,
  });

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    // GET /health | GET /api/health
    if (pathname === '/health' || pathname === '/api/health') {
      if (method !== 'GET') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      const report = await getHealthReport(env);
      return jsonResponse(report, 200, corsHeaders);
    }

    const repo = new RadarRepository(env.DB);

    // GET /api/events
    if (pathname === '/api/events') {
      if (method !== 'GET') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      const parsed = parseQueryParams(url, listEventsQuerySchema);
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }
      const { events, total } = await repo.listEvents(parsed.data);
      const response: ListEventsResponse = {
        data: events,
        pagination: buildPaginationMeta(total, parsed.data.limit, parsed.data.offset),
      };
      return jsonResponse(response, 200, corsHeaders);
    }

    // GET | PATCH /api/events/:id
    const eventMatch = EVENT_DETAIL_PATTERN.exec(pathname);
    if (eventMatch?.[1]) {
      const eventId = safeDecodeSegment(eventMatch[1]);
      if (!eventId) {
        return errorResponse('BAD_REQUEST', 'Invalid event id encoding', 400, corsHeaders);
      }

      if (method === 'GET') {
        const detail = await repo.getEventDetail(eventId);
        if (!detail) {
          return errorResponse('NOT_FOUND', `Event not found: ${eventId}`, 404, corsHeaders);
        }
        const response: GetEventDetailResponse = { data: detail };
        return jsonResponse(response, 200, corsHeaders);
      }

      if (method === 'PATCH') {
        const parsed = await parseJsonBody(request, patchEventBodySchema);
        if (!parsed.ok) {
          return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
        }
        const updated = await repo.patchEvent(eventId, parsed.data);
        if (!updated) {
          return errorResponse('NOT_FOUND', `Event not found: ${eventId}`, 404, corsHeaders);
        }
        const response: PatchEventResponse = { data: updated };
        return jsonResponse(response, 200, corsHeaders);
      }

      return errorResponse('METHOD_NOT_ALLOWED', `Method ${method} not allowed`, 405, corsHeaders);
    }

    // GET /api/items
    if (pathname === '/api/items') {
      if (method !== 'GET') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      const parsed = parseQueryParams(url, listItemsQuerySchema);
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }
      const { items, total } = await repo.listItems(parsed.data);
      const response: ListItemsResponse = {
        data: items,
        pagination: buildPaginationMeta(total, parsed.data.limit, parsed.data.offset),
      };
      return jsonResponse(response, 200, corsHeaders);
    }

    // GET /api/apps
    if (pathname === '/api/apps') {
      if (method !== 'GET') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      const apps = await repo.listApps();
      const response: ListAppsResponse = { data: apps };
      return jsonResponse(response, 200, corsHeaders);
    }

    // GET /api/apps/:packageName/impacts
    const appImpactsMatch = APP_IMPACTS_PATTERN.exec(pathname);
    if (appImpactsMatch?.[1]) {
      if (method !== 'GET') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      const packageName = safeDecodeSegment(appImpactsMatch[1]);
      if (!packageName) {
        return errorResponse('BAD_REQUEST', 'Invalid packageName encoding', 400, corsHeaders);
      }
      const appImpacts = await repo.getAppWithImpacts(packageName);
      if (!appImpacts) {
        return errorResponse('NOT_FOUND', `App not found: ${packageName}`, 404, corsHeaders);
      }
      const response: GetAppImpactsResponse = { data: appImpacts };
      return jsonResponse(response, 200, corsHeaders);
    }

    // POST /api/admin/classify
    if (pathname === '/api/admin/classify') {
      if (method !== 'POST') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      if (!verifyAdminToken(request, env)) {
        return errorResponse('UNAUTHORIZED', 'Missing or invalid X-Admin-Token', 401, corsHeaders);
      }
      const parsed = await parseJsonBody(request, classifyBatchRequestSchema, {
        allowEmptyObject: true,
      });
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }

      const batchResult = await classifyPendingItems(env, parsed.data);
      const response: ClassifyBatchResponse = { data: batchResult };
      return jsonResponse(response, 200, corsHeaders);
    }

    // POST /api/admin/waves
    if (pathname === '/api/admin/waves') {
      if (method !== 'POST') {
        return errorResponse(
          'METHOD_NOT_ALLOWED',
          `Method ${method} not allowed`,
          405,
          corsHeaders,
        );
      }
      if (!verifyAdminToken(request, env)) {
        return errorResponse('UNAUTHORIZED', 'Missing or invalid X-Admin-Token', 401, corsHeaders);
      }
      const parsed = await parseJsonBody(request, detectWavesRequestSchema, {
        allowEmptyObject: true,
      });
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }

      try {
        const waveResult = await detectCommunityWaves(env, parsed.data);
        const response: DetectWavesResponse = { data: waveResult };
        return jsonResponse(response, 200, corsHeaders);
      } catch (waveErr: unknown) {
        if (waveErr instanceof LlmError) {
          return errorResponse('INTERNAL_ERROR', waveErr.message, 502, corsHeaders, {
            code: waveErr.code,
            status: waveErr.status,
            retryable: waveErr.retryable,
          });
        }
        throw waveErr;
      }
    }

    return errorResponse('NOT_FOUND', `Route not found: ${pathname}`, 404, corsHeaders);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logJson({
      level: 'error',
      sourceId: null,
      step: 'fetch',
      msg: `Unhandled error on ${method} ${pathname}: ${message}`,
    });
    return errorResponse('INTERNAL_ERROR', 'Internal server error', 500, corsHeaders);
  }
}
