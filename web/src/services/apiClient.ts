import type {
  AppDto,
  DigestPreview,
  EventDetailDto,
  EventSummaryDto,
  GetAppImpactsResponse,
  GetEventDetailResponse,
  HealthResponse,
  ListAppsResponse,
  ListEventsQuery,
  ListEventsResponse,
  ListItemsQuery,
  ListItemsResponse,
  PatchEventBody,
  PatchEventResponse,
  SendLarkCardResponse,
} from '../types/api';

export const API_BASE_URL =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ||
  'https://store-policy-radar-staging.study-compass.workers.dev';

export const LARK_WORKER_BASE_URL =
  (import.meta.env.VITE_LARK_WORKER_BASE_URL as string | undefined)?.replace(/\/+$/, '') || '';

const DEFAULT_ADMIN_TOKEN =
  (import.meta.env.VITE_ADMIN_TOKEN as string | undefined) ?? 'dev-admin-token';

export interface FormattedApiError {
  message: string;
  endpoint?: string;
  hint?: string;
}

export class ApiRequestError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly endpoint: string;
  readonly hint: string | null;

  constructor(options: {
    message: string;
    status: number | null;
    code: string | null;
    endpoint: string;
    hint: string | null;
  }) {
    super(options.message);
    this.name = 'ApiRequestError';
    this.status = options.status;
    this.code = options.code;
    this.endpoint = options.endpoint;
    this.hint = options.hint;
  }
}

export function formatApiError(err: unknown, fallbackMessage: string): FormattedApiError {
  if (err instanceof ApiRequestError) {
    return {
      message: err.message,
      endpoint: err.endpoint,
      hint: err.hint ?? undefined,
    };
  }
  if (err instanceof Error && err.message) {
    return { message: err.message };
  }
  return { message: fallbackMessage };
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') {
      search.set(key, String(value));
    }
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : '';
}

function resolveApiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

function resolveLarkUrl(path: string): string {
  return `${LARK_WORKER_BASE_URL}${path}`;
}

function isLarkRouteUrl(url: string): boolean {
  return url.startsWith('/digest') || url.startsWith('/api/admin/lark') || url.startsWith('/lark');
}

function parseErrorPayload(rawText: string): { code: string | null; message: string | null } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { code: null, message: null };
  }

  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { code?: unknown; message?: unknown } | unknown;
      message?: unknown;
    };
    if (parsed.error && typeof parsed.error === 'object') {
      const errObj = parsed.error as { code?: unknown; message?: unknown };
      return {
        code: typeof errObj.code === 'string' && errObj.code.trim() ? errObj.code.trim() : null,
        message:
          typeof errObj.message === 'string' && errObj.message.trim()
            ? errObj.message.trim()
            : null,
      };
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return { code: null, message: parsed.error.trim() };
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return { code: null, message: parsed.message.trim() };
    }
  } catch {
    // non-JSON response body
  }

  return {
    code: null,
    message: trimmed.slice(0, 240),
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const endpoint = `${method} ${url}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    const rawErrMessage = err instanceof Error ? err.message : String(err);
    throw new ApiRequestError({
      status: null,
      code: 'NETWORK_ERROR',
      endpoint,
      message: `Không kết nối được tới máy chủ API (${rawErrMessage})`,
      hint: 'Kiểm tra kết nối mạng, cấu hình CORS (ALLOWED_ORIGINS) hoặc trạng thái Cloudflare Worker.',
    });
  }

  if (!response.ok) {
    const rawText = await response.text();
    const { code: parsedCode, message: parsedMessage } = parseErrorPayload(rawText);

    if (response.status === 500 && !parsedMessage && isLarkRouteUrl(url)) {
      throw new ApiRequestError({
        status: 500,
        code: 'WORKER_UNREACHABLE',
        endpoint,
        message: 'HTTP 500 — Không kết nối được tới Cloudflare Worker xử lý Lark Bot.',
        hint: 'Worker local (http://127.0.0.1:8787) chưa chạy hoặc đã dừng. Hãy chạy "npx wrangler dev --port 8787 --ip 127.0.0.1" hoặc cấu hình VITE_LARK_WORKER_BASE_URL.',
      });
    }

    if (response.status === 401) {
      const code = parsedCode ?? 'UNAUTHORIZED';
      throw new ApiRequestError({
        status: 401,
        code,
        endpoint,
        message: `HTTP 401 (${code}) — ${parsedMessage || 'Thiếu hoặc sai X-Admin-Token'}`,
        hint: 'Kiểm tra VITE_ADMIN_TOKEN trong web/.env phải khớp với ADMIN_TOKEN trong .dev.vars hoặc Worker secret.',
      });
    }

    if (response.status === 404) {
      const code = parsedCode ?? 'NOT_FOUND';
      throw new ApiRequestError({
        status: 404,
        code,
        endpoint,
        message: `HTTP 404 (${code}) — ${parsedMessage || 'Không tìm thấy endpoint hoặc dữ liệu yêu cầu'}`,
        hint: 'Kiểm tra Worker đang trỏ tới đã bật route Lark (src/api/larkRouter.ts) hoặc ID bản ghi còn tồn tại.',
      });
    }

    const detail = parsedMessage || response.statusText || 'Lỗi máy chủ không xác định';
    const message = `HTTP ${response.status}${parsedCode ? ` (${parsedCode})` : ''} — ${detail}`;
    const hint = /LARK_|Lark/i.test(detail)
      ? 'Kiểm tra biến LARK_APP_ID, LARK_APP_SECRET, LARK_CHAT_ID_ALERT, LARK_CHAT_ID_DIGEST trong .dev.vars và đảm bảo Bot đã được thêm vào nhóm & publish version.'
      : null;

    throw new ApiRequestError({
      status: response.status,
      code: parsedCode,
      endpoint,
      message,
      hint,
    });
  }

  return (await response.json()) as T;
}

export function isLarkWebView(): boolean {
  const w = window as unknown as { h5sdk?: unknown };
  return typeof w.h5sdk !== 'undefined' || /Lark|Feishu/i.test(navigator.userAgent);
}

export const apiClient = {
  async getHealth(): Promise<HealthResponse> {
    return fetchJson<HealthResponse>(resolveApiUrl('/api/health'));
  },

  async listEvents(query: ListEventsQuery): Promise<ListEventsResponse> {
    const qs = buildQueryString({
      platform: query.platform,
      status: query.status,
      type: query.type,
      minSeverity: query.minSeverity,
      packageName: query.packageName,
      q: query.q,
      sort: query.sort,
      limit: query.limit,
      offset: query.offset,
    });
    return fetchJson<ListEventsResponse>(resolveApiUrl(`/api/events${qs}`));
  },

  async getEventDetail(eventId: string): Promise<EventDetailDto> {
    const res = await fetchJson<GetEventDetailResponse>(
      resolveApiUrl(`/api/events/${encodeURIComponent(eventId)}`),
    );
    return res.data;
  },

  async patchEvent(eventId: string, body: PatchEventBody): Promise<EventSummaryDto> {
    const res = await fetchJson<PatchEventResponse>(
      resolveApiUrl(`/api/events/${encodeURIComponent(eventId)}`),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    );
    return res.data;
  },

  async listItems(query: ListItemsQuery): Promise<ListItemsResponse> {
    const qs = buildQueryString({
      sourceId: query.sourceId,
      triageResult: query.triageResult,
      eventId: query.eventId,
      limit: query.limit,
      offset: query.offset,
    });
    return fetchJson<ListItemsResponse>(resolveApiUrl(`/api/items${qs}`));
  },

  async listApps(): Promise<AppDto[]> {
    const res = await fetchJson<ListAppsResponse>(resolveApiUrl('/api/apps'));
    return res.data;
  },

  async getAppImpacts(packageName: string): Promise<GetAppImpactsResponse['data']> {
    const res = await fetchJson<GetAppImpactsResponse>(
      resolveApiUrl(`/api/apps/${encodeURIComponent(packageName)}/impacts`),
    );
    return res.data;
  },

  async getDigestPreview(adminToken = DEFAULT_ADMIN_TOKEN): Promise<DigestPreview> {
    return fetchJson<DigestPreview>(resolveLarkUrl('/digest/preview?fallback=1'), {
      method: 'POST',
      headers: {
        'X-Admin-Token': adminToken,
      },
    });
  },

  async sendDigestToLark(options?: {
    forceIncludeDigested?: boolean;
    adminToken?: string;
  }): Promise<SendLarkCardResponse['data']> {
    const res = await fetchJson<SendLarkCardResponse>(
      resolveLarkUrl('/api/admin/lark/send-digest'),
      {
        method: 'POST',
        headers: {
          'X-Admin-Token': options?.adminToken ?? DEFAULT_ADMIN_TOKEN,
        },
        body: JSON.stringify({
          previewOnly: false,
          forceIncludeDigested: options?.forceIncludeDigested ?? true,
        }),
      },
    );
    return res.data;
  },

  async sendAlertToLark(options?: {
    eventId?: string;
    force?: boolean;
    adminToken?: string;
  }): Promise<SendLarkCardResponse['data']> {
    const res = await fetchJson<SendLarkCardResponse>(
      resolveLarkUrl('/api/admin/lark/send-alert'),
      {
        method: 'POST',
        headers: {
          'X-Admin-Token': options?.adminToken ?? DEFAULT_ADMIN_TOKEN,
        },
        body: JSON.stringify({
          eventId: options?.eventId,
          force: options?.force ?? true,
          sourceApiBaseUrl: API_BASE_URL,
        }),
      },
    );
    return res.data;
  },
};
