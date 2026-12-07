import { AlertRepository, type AlertEventRow } from '../db/alertRepo';
import type { Env } from '../env';
import { handleLarkCardCallback } from '../outputs/lark/callback';
import { buildAlertCard, computeStateFingerprint } from '../outputs/lark/card';
import { larkClient } from '../outputs/lark/client';
import { buildDailyDigest, sendDailyDigestWithResult } from '../outputs/lark/digest';
import type { ExtractedPolicy } from '../pipeline/extract';
import type { ScoreResult } from '../pipeline/score';
import {
  getEventDetailResponseSchema,
  listEventsQuerySchema,
  listItemsQuerySchema,
  patchEventBodySchema,
  sendAlertRequestSchema,
  sendDigestRequestSchema,
  type ApiErrorCode,
} from './schemas';

async function fetchRemoteAlertEvent(
  sourceApiBaseUrl: string,
  eventId?: string,
): Promise<AlertEventRow | null> {
  const base = sourceApiBaseUrl.replace(/\/+$/, '');
  let targetId = eventId;

  if (!targetId) {
    const listRes = await fetch(`${base}/api/events?sort=severity&limit=1`);
    if (!listRes.ok) return null;
    const listJson = (await listRes.json()) as { data?: Array<{ id?: string }> };
    targetId = listJson.data?.[0]?.id;
    if (!targetId) return null;
  }

  const detailRes = await fetch(`${base}/api/events/${encodeURIComponent(targetId)}`);
  if (!detailRes.ok) return null;
  const parsed = getEventDetailResponseSchema.safeParse(await detailRes.json());
  if (!parsed.success) return null;

  const detail = parsed.data.data;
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
    evidenceQuote: detail.items.find((item) => item.evidenceQuote)?.evidenceQuote ?? null,
    impacts: detail.impacts,
  };
}

function resolveCorsOrigin(request: Request, env: Env): string {
  const origin = request.headers.get('Origin');
  if (!origin) return '*';

  const configured = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (configured.length === 0) {
    return origin;
  }

  if (configured.includes('*') || configured.includes(origin)) {
    return origin;
  }

  return configured[0] ?? '*';
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(request, env),
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function withCors(response: Response, request: Request, env: Env): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(buildCorsHeaders(request, env))) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonSuccess(data: unknown, request: Request, env: Env, status = 200): Response {
  return withCors(
    Response.json(data, {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
    }),
    request,
    env,
  );
}

function jsonError(
  code: ApiErrorCode,
  message: string,
  status: number,
  request: Request,
  env: Env,
  details?: unknown,
): Response {
  return withCors(
    Response.json(
      {
        error: {
          code,
          message,
          ...(details !== undefined ? { details } : {}),
        },
      },
      {
        status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
      },
    ),
    request,
    env,
  );
}

function requireAdminToken(request: Request, env: Env): Response | null {
  if (!env.ADMIN_TOKEN) {
    return null;
  }
  const token = request.headers.get('X-Admin-Token');
  if (token !== env.ADMIN_TOKEN) {
    return jsonError('UNAUTHORIZED', 'Missing or invalid X-Admin-Token header', 401, request, env);
  }
  return null;
}

async function parseJsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}

export async function handleApiRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: buildCorsHeaders(request, env),
    });
  }

  try {
    const repo = new AlertRepository(env.DB);

    if (path === '/health' || path === '/api/health') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only GET is allowed for health endpoint', 405, request, env);
      }
      const sources = await repo.listSourceHealth();
      const hasDegraded = sources.some((src) => src.enabled && src.consecutiveFailures > 0);
      return jsonSuccess(
        {
          status: hasDegraded ? 'degraded' : 'ok',
          service: 'store-policy-radar',
          checkedAt: new Date().toISOString(),
          sources,
        },
        request,
        env,
      );
    }

    if (path === '/api/events') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only GET is allowed for /api/events', 405, request, env);
      }
      const rawQuery = Object.fromEntries(url.searchParams.entries());
      const parsed = listEventsQuerySchema.safeParse(rawQuery);
      if (!parsed.success) {
        return jsonError('BAD_REQUEST', 'Invalid query parameters', 400, request, env, parsed.error.flatten());
      }
      const result = await repo.listEvents(parsed.data);
      return jsonSuccess(result, request, env);
    }

    if (path.startsWith('/api/events/')) {
      const eventId = decodeURIComponent(path.slice('/api/events/'.length));
      if (!eventId || eventId.includes('/')) {
        return jsonError('NOT_FOUND', 'Event route not found', 404, request, env);
      }

      if (request.method === 'GET') {
        const detail = await repo.getEventDetail(eventId);
        if (!detail) {
          return jsonError('NOT_FOUND', `Event '${eventId}' not found`, 404, request, env);
        }
        return jsonSuccess({ data: detail }, request, env);
      }

      if (request.method === 'PATCH') {
        let body: unknown;
        try {
          body = await parseJsonBody(request);
        } catch {
          return jsonError('BAD_REQUEST', 'Invalid JSON body', 400, request, env);
        }
        const parsed = patchEventBodySchema.safeParse(body);
        if (!parsed.success) {
          return jsonError('BAD_REQUEST', 'Invalid event patch body', 400, request, env, parsed.error.flatten());
        }
        const updated = await repo.applyEventFeedback(eventId, parsed.data);
        if (!updated) {
          return jsonError('NOT_FOUND', `Event '${eventId}' not found`, 404, request, env);
        }
        return jsonSuccess({ data: updated }, request, env);
      }

      return jsonError('METHOD_NOT_ALLOWED', 'Method not allowed on /api/events/:id', 405, request, env);
    }

    if (path === '/api/items') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only GET is allowed for /api/items', 405, request, env);
      }
      const rawQuery = Object.fromEntries(url.searchParams.entries());
      const parsed = listItemsQuerySchema.safeParse(rawQuery);
      if (!parsed.success) {
        return jsonError('BAD_REQUEST', 'Invalid query parameters', 400, request, env, parsed.error.flatten());
      }
      const result = await repo.listItems(parsed.data);
      return jsonSuccess(result, request, env);
    }

    if (path === '/api/apps') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only GET is allowed for /api/apps', 405, request, env);
      }
      const apps = await repo.listApps();
      return jsonSuccess({ data: apps }, request, env);
    }

    if (path.startsWith('/api/apps/') && path.endsWith('/impacts')) {
      if (request.method !== 'GET') {
        return jsonError(
          'METHOD_NOT_ALLOWED',
          'Only GET is allowed for /api/apps/:packageName/impacts',
          405,
          request,
          env,
        );
      }
      const middle = path.slice('/api/apps/'.length, path.length - '/impacts'.length);
      const packageName = decodeURIComponent(middle);
      if (!packageName || packageName.includes('/')) {
        return jsonError('BAD_REQUEST', 'Invalid packageName', 400, request, env);
      }
      const result = await repo.getAppImpacts(packageName);
      if (!result) {
        return jsonError('NOT_FOUND', `App '${packageName}' not found`, 404, request, env);
      }
      return jsonSuccess({ data: result }, request, env);
    }

    if (path === '/digest/preview') {
      if (request.method !== 'POST') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only POST is allowed for /digest/preview', 405, request, env);
      }
      const authError = requireAdminToken(request, env);
      if (authError) return authError;

      const includeDigestedFallback = url.searchParams.get('fallback') === '1';
      const preview = await buildDailyDigest(env, new Date(), { includeDigestedFallback });
      return jsonSuccess(preview, request, env);
    }

    if (path === '/api/admin/lark/send-digest') {
      if (request.method !== 'POST') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only POST is allowed', 405, request, env);
      }
      const authError = requireAdminToken(request, env);
      if (authError) return authError;

      let body: unknown = {};
      try {
        body = await parseJsonBody(request);
      } catch {
        return jsonError('BAD_REQUEST', 'Invalid JSON body', 400, request, env);
      }
      const parsed = sendDigestRequestSchema.safeParse(body);
      if (!parsed.success) {
        return jsonError('BAD_REQUEST', 'Invalid request body', 400, request, env, parsed.error.flatten());
      }

      if (parsed.data.previewOnly) {
        const preview = await buildDailyDigest(env, new Date(), {
          includeDigestedFallback: parsed.data.forceIncludeDigested,
        });
        return jsonSuccess({ data: { messageId: null, preview } }, request, env);
      }

      const result = await sendDailyDigestWithResult(env, new Date(), {
        includeDigestedFallback: parsed.data.forceIncludeDigested,
      });
      return jsonSuccess({ data: result }, request, env);
    }

    if (path === '/api/admin/lark/send-alert') {
      if (request.method !== 'POST') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only POST is allowed', 405, request, env);
      }
      const authError = requireAdminToken(request, env);
      if (authError) return authError;

      let body: unknown = {};
      try {
        body = await parseJsonBody(request);
      } catch {
        return jsonError('BAD_REQUEST', 'Invalid JSON body', 400, request, env);
      }
      const parsed = sendAlertRequestSchema.safeParse(body);
      if (!parsed.success) {
        return jsonError('BAD_REQUEST', 'Invalid request body', 400, request, env, parsed.error.flatten());
      }

      let eventPayload: AlertEventRow | null = null;
      if (parsed.data.sourceApiBaseUrl) {
        eventPayload = await fetchRemoteAlertEvent(parsed.data.sourceApiBaseUrl, parsed.data.eventId);
      }
      if (!eventPayload) {
        eventPayload = await repo.getAlertEventPayload(parsed.data.eventId);
      }
      if (!eventPayload) {
        return jsonError('NOT_FOUND', 'No matching policy event found to alert', 404, request, env);
      }

      const extracted: ExtractedPolicy = {
        type: eventPayload.type,
        platform: eventPayload.platform,
        regions: ['GLOBAL'],
        effective_date: eventPayload.hasOfficial ? eventPayload.effectiveDate : null,
        affects: eventPayload.affects ?? {
          permissions: [],
          sdks: [],
          target_api: null,
          app_categories: [],
          account_types: [],
        },
        summary_vi: eventPayload.summaryVi,
        evidence_quote: eventPayload.evidenceQuote ?? '',
        confidence: 0.95,
      };

      const score: ScoreResult = {
        severity: eventPayload.severity,
        impacts: eventPayload.impacts.map((imp) => ({
          packageName: imp.packageName,
          impact: imp.impact,
          reason: imp.reason ?? '',
          actionVi: imp.actionVi ?? '',
          dueDate: imp.dueDate,
        })),
      };

      const fingerprint = computeStateFingerprint(eventPayload.id, extracted, score);
      if (!parsed.data.force) {
        const latestAlert = await repo.getLatestAlertByEvent(eventPayload.id);
        if (latestAlert?.stateFingerprint === fingerprint) {
          const card = buildAlertCard(eventPayload.id, extracted, score, eventPayload.evidenceUrls, {
            titleVi: eventPayload.titleVi,
            hasOfficial: eventPayload.hasOfficial,
            corroboration: eventPayload.corroboration,
            larkAppId: env.LARK_APP_ID,
            webAppUrl: env.WEB_APP_URL,
          });
          return jsonSuccess(
            {
              data: {
                messageId: latestAlert.larkMessageId,
                eventId: eventPayload.id,
                skippedDuplicate: true,
                card,
              },
            },
            request,
            env,
          );
        }
      }

      const chatId = env.LARK_CHAT_ID_ALERT;
      if (!chatId) {
        return jsonError('BAD_REQUEST', 'Missing LARK_CHAT_ID_ALERT secret', 400, request, env);
      }

      const card = buildAlertCard(eventPayload.id, extracted, score, eventPayload.evidenceUrls, {
        titleVi: eventPayload.titleVi,
        hasOfficial: eventPayload.hasOfficial,
        corroboration: eventPayload.corroboration,
        larkAppId: env.LARK_APP_ID,
        webAppUrl: env.WEB_APP_URL,
      });

      const sent = await larkClient.sendInteractiveCard(chatId, card, env);
      await repo.recordAlert({
        eventId: eventPayload.id,
        kind: 'alert',
        channel: chatId,
        sentAt: new Date().toISOString(),
        larkMessageId: sent.messageId,
        stateFingerprint: fingerprint,
      });

      return jsonSuccess(
        {
          data: {
            messageId: sent.messageId,
            eventId: eventPayload.id,
            skippedDuplicate: false,
            card,
          },
        },
        request,
        env,
      );
    }

    if (path === '/api/admin/lark/chats') {
      if (request.method !== 'GET') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only GET is allowed', 405, request, env);
      }
      const authError = requireAdminToken(request, env);
      if (authError) return authError;

      const chats = await larkClient.listChats(env);
      return jsonSuccess({ data: chats }, request, env);
    }

    if (path === '/lark/callback') {
      if (request.method !== 'POST') {
        return jsonError('METHOD_NOT_ALLOWED', 'Only POST is allowed for /lark/callback', 405, request, env);
      }
      const callbackResponse = await handleLarkCardCallback(request, env);
      return withCors(callbackResponse, request, env);
    }

    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    return jsonError('INTERNAL_ERROR', message, 500, request, env);
  }
}
