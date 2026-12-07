import type { z } from 'zod';
import type { ApiErrorCode, ApiErrorResponse, PaginationMeta } from '../contracts';
import type { Env } from '../env';

export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  sourceId: string | null;
  step: string;
  msg: string;
  meta?: Record<string, unknown>;
}

export function logJson(entry: LogEntry): void {
  console.log(JSON.stringify(entry));
}

export function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const configured = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (configured.length === 0) {
    return {};
  }

  const requestOrigin = request.headers.get('Origin');
  let allowOrigin: string | null = null;

  if (configured.includes('*')) {
    allowOrigin = '*';
  } else if (requestOrigin && configured.includes(requestOrigin)) {
    allowOrigin = requestOrigin;
  }

  if (!allowOrigin) {
    return {};
  }

  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
    'Access-Control-Max-Age': '86400',
  };

  if (allowOrigin !== '*') {
    headers['Vary'] = 'Origin';
  }

  return headers;
}

export function jsonResponse<T>(
  body: T,
  status: number,
  corsHeaders: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

export function errorResponse(
  code: ApiErrorCode,
  message: string,
  status: number,
  corsHeaders: Record<string, string>,
  details?: unknown,
): Response {
  const payload: ApiErrorResponse = {
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return jsonResponse(payload, status, corsHeaders);
}

export function buildPaginationMeta(total: number, limit: number, offset: number): PaginationMeta {
  return {
    total,
    limit,
    offset,
    hasMore: offset + limit < total,
  };
}

/**
 * Constant-time token check for `X-Admin-Token` against `env.ADMIN_TOKEN`.
 */
export function verifyAdminToken(request: Request, env: Env): boolean {
  const expected = env.ADMIN_TOKEN;
  const provided = request.headers.get('X-Admin-Token');

  if (!expected || !provided) {
    return false;
  }

  const encoder = new TextEncoder();
  const expectedBytes = encoder.encode(expected);
  const providedBytes = encoder.encode(provided);

  if (expectedBytes.length !== providedBytes.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < expectedBytes.length; i += 1) {
    diff |= (expectedBytes[i] ?? 0) ^ (providedBytes[i] ?? 0);
  }
  return diff === 0;
}

export type ParseResult<T> =
  { ok: true; data: T } | { ok: false; message: string; details?: unknown };

export function parseQueryParams<TSchema extends z.ZodType>(
  url: URL,
  schema: TSchema,
): ParseResult<z.infer<TSchema>> {
  const raw: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (value !== '') {
      raw[key] = value;
    }
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      message: 'Invalid query parameters',
      details: result.error.issues,
    };
  }
  return { ok: true, data: result.data };
}

export async function parseJsonBody<TSchema extends z.ZodType>(
  request: Request,
  schema: TSchema,
  options: { allowEmptyObject?: boolean } = {},
): Promise<ParseResult<z.infer<TSchema>>> {
  const rawText = await request.text();
  let parsedJson: unknown;

  if (rawText.trim() === '') {
    if (options.allowEmptyObject) {
      parsedJson = {};
    } else {
      return {
        ok: false,
        message: 'Request body must be valid JSON',
      };
    }
  } else {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        message: 'Request body must be valid JSON',
      };
    }
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    return {
      ok: false,
      message: 'Invalid request body',
      details: result.error.issues,
    };
  }
  return { ok: true, data: result.data };
}
