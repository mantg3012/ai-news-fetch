import { z } from 'zod';
import { getEventDetailResponseSchema } from '../contracts';
import { AlertRepository, type AlertEventRow } from '../db/alertRepo';
import type { Env } from '../env';
import { handleLarkCardCallback } from '../outputs/lark/callback';
import { buildAlertCard, computeStateFingerprint } from '../outputs/lark/card';
import { larkClient } from '../outputs/lark/client';
import { buildDailyDigest, sendDailyDigestWithResult } from '../outputs/lark/digest';
import type { ExtractedPolicy } from '../pipeline/extract';
import type { ScoreResult } from '../pipeline/score';
import {
  buildCorsHeaders,
  errorResponse,
  jsonResponse,
  logJson,
  parseJsonBody,
  verifyAdminToken,
} from './http';

const sendDigestRequestSchema = z.object({
  forceIncludeDigested: z.boolean().default(false),
  previewOnly: z.boolean().default(false),
});

const sendAlertRequestSchema = z.object({
  eventId: z.string().min(1).optional(),
  force: z.boolean().default(false),
  sourceApiBaseUrl: z.url().optional(),
});

const LARK_PATHS = new Set([
  '/digest/preview',
  '/api/admin/lark/send-digest',
  '/api/admin/lark/send-alert',
  '/api/admin/lark/chats',
  '/lark/callback',
]);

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

function attachCors(response: Response, corsHeaders: Record<string, string>): Response {
  if (Object.keys(corsHeaders).length === 0) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function handleLarkRequest(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (!LARK_PATHS.has(pathname)) {
    return null;
  }

  const corsHeaders = buildCorsHeaders(request, env);
  const method = request.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    if (pathname === '/digest/preview') {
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
      const includeDigestedFallback = url.searchParams.get('fallback') === '1';
      const preview = await buildDailyDigest(env, new Date(), { includeDigestedFallback });
      return jsonResponse(preview, 200, corsHeaders);
    }

    if (pathname === '/api/admin/lark/send-digest') {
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
      const parsed = await parseJsonBody(request, sendDigestRequestSchema, {
        allowEmptyObject: true,
      });
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }

      if (parsed.data.previewOnly) {
        const preview = await buildDailyDigest(env, new Date(), {
          includeDigestedFallback: parsed.data.forceIncludeDigested,
        });
        return jsonResponse({ data: { messageId: null, preview } }, 200, corsHeaders);
      }

      const result = await sendDailyDigestWithResult(env, new Date(), {
        includeDigestedFallback: parsed.data.forceIncludeDigested,
      });
      return jsonResponse({ data: result }, 200, corsHeaders);
    }

    if (pathname === '/api/admin/lark/send-alert') {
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
      const parsed = await parseJsonBody(request, sendAlertRequestSchema, {
        allowEmptyObject: true,
      });
      if (!parsed.ok) {
        return errorResponse('BAD_REQUEST', parsed.message, 400, corsHeaders, parsed.details);
      }

      const repo = new AlertRepository(env.DB);
      let eventPayload: AlertEventRow | null = null;
      if (parsed.data.sourceApiBaseUrl) {
        eventPayload = await fetchRemoteAlertEvent(
          parsed.data.sourceApiBaseUrl,
          parsed.data.eventId,
        );
      }
      if (!eventPayload) {
        eventPayload = await repo.getAlertEventPayload(parsed.data.eventId);
      }
      if (!eventPayload) {
        return errorResponse(
          'NOT_FOUND',
          'No matching policy event found to alert',
          404,
          corsHeaders,
        );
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
        title_vi: eventPayload.titleVi,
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

      const cardOptions = {
        titleVi: eventPayload.titleVi,
        hasOfficial: eventPayload.hasOfficial,
        corroboration: eventPayload.corroboration,
        larkAppId: env.LARK_APP_ID,
        webAppUrl: env.WEB_APP_URL,
        webAppMode: env.LARK_WEB_APP_MODE,
      };

      const fingerprint = computeStateFingerprint(eventPayload.id, extracted, score);
      if (!parsed.data.force) {
        const latestAlert = await repo.getLatestAlertByEvent(eventPayload.id);
        if (latestAlert?.stateFingerprint === fingerprint) {
          const card = buildAlertCard(
            eventPayload.id,
            extracted,
            score,
            eventPayload.evidenceUrls,
            cardOptions,
          );
          return jsonResponse(
            {
              data: {
                messageId: latestAlert.larkMessageId,
                eventId: eventPayload.id,
                skippedDuplicate: true,
                card,
              },
            },
            200,
            corsHeaders,
          );
        }
      }

      const chatId = env.LARK_CHAT_ID_ALERT;
      if (!chatId) {
        return errorResponse('BAD_REQUEST', 'Missing LARK_CHAT_ID_ALERT secret', 400, corsHeaders);
      }

      const card = buildAlertCard(
        eventPayload.id,
        extracted,
        score,
        eventPayload.evidenceUrls,
        cardOptions,
      );
      const sent = await larkClient.sendInteractiveCard(chatId, card, env);
      await repo.recordAlert({
        eventId: eventPayload.id,
        kind: 'alert',
        channel: chatId,
        sentAt: new Date().toISOString(),
        larkMessageId: sent.messageId,
        stateFingerprint: fingerprint,
      });

      return jsonResponse(
        {
          data: {
            messageId: sent.messageId,
            eventId: eventPayload.id,
            skippedDuplicate: false,
            card,
          },
        },
        200,
        corsHeaders,
      );
    }

    if (pathname === '/api/admin/lark/chats') {
      if (method !== 'GET') {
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
      const chats = await larkClient.listChats(env);
      return jsonResponse({ data: chats }, 200, corsHeaders);
    }

    // POST /lark/callback
    if (method !== 'POST') {
      return errorResponse('METHOD_NOT_ALLOWED', `Method ${method} not allowed`, 405, corsHeaders);
    }
    const callbackResponse = await handleLarkCardCallback(request, env);
    return attachCors(callbackResponse, corsHeaders);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logJson({
      level: 'error',
      sourceId: null,
      step: 'lark_router',
      msg: `Unhandled error on ${method} ${pathname}: ${message}`,
    });
    return errorResponse('INTERNAL_ERROR', message, 500, corsHeaders);
  }
}
