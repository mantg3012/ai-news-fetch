import {
  MOCK_APPS,
  MOCK_DIGEST_PREVIEW,
  MOCK_EVENTS,
  MOCK_HEALTH,
  MOCK_IMPACTS,
  MOCK_ITEMS,
} from '../data/mockData';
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

export const STAGING_API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ||
  'https://store-policy-radar-staging.study-compass.workers.dev';

const DEFAULT_ADMIN_TOKEN =
  (import.meta.env.VITE_ADMIN_TOKEN as string | undefined) ?? 'dev-admin-token';

export type DataSourceMode = 'staging' | 'local' | 'mock';

const mockEventsState: EventDetailDto[] = MOCK_EVENTS.map((event) => ({ ...event }));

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

function resolveDataUrl(mode: DataSourceMode, path: string): string {
  if (mode === 'staging') {
    return `${STAGING_API_BASE}${path}`;
  }
  return path;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { error?: { message?: string } };
      if (errBody.error?.message) {
        message = errBody.error.message;
      }
    } catch {
      // ignore parse failure
    }
    throw new Error(message);
  }

  return (await response.json()) as T;
}

export function isLarkWebView(): boolean {
  const w = window as unknown as { h5sdk?: unknown };
  return typeof w.h5sdk !== 'undefined' || /Lark|Feishu/i.test(navigator.userAgent);
}

export const apiClient = {
  async getHealth(mode: DataSourceMode): Promise<HealthResponse> {
    if (mode === 'mock') return MOCK_HEALTH;
    return fetchJson<HealthResponse>(resolveDataUrl(mode, '/api/health'));
  },

  async listEvents(mode: DataSourceMode, query: ListEventsQuery): Promise<ListEventsResponse> {
    if (mode === 'mock') {
      let filtered = [...mockEventsState];
      if (query.platform) filtered = filtered.filter((e) => e.platform === query.platform);
      if (query.status) filtered = filtered.filter((e) => e.status === query.status);
      if (query.type) filtered = filtered.filter((e) => e.type === query.type);
      if (query.minSeverity !== undefined) {
        filtered = filtered.filter((e) => e.severity >= (query.minSeverity ?? 0));
      }
      if (query.packageName) {
        filtered = filtered.filter((e) =>
          e.impacts.some((imp) => imp.packageName === query.packageName && imp.impact !== 'none'),
        );
      }
      if (query.q) {
        const needle = query.q.toLowerCase();
        filtered = filtered.filter(
          (e) =>
            e.titleVi.toLowerCase().includes(needle) ||
            e.summaryVi.toLowerCase().includes(needle),
        );
      }
      const limit = query.limit ?? 20;
      const offset = query.offset ?? 0;
      const slice = filtered.slice(offset, offset + limit);
      return {
        data: slice,
        pagination: {
          total: filtered.length,
          limit,
          offset,
          hasMore: offset + limit < filtered.length,
        },
      };
    }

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
    return fetchJson<ListEventsResponse>(resolveDataUrl(mode, `/api/events${qs}`));
  },

  async getEventDetail(mode: DataSourceMode, eventId: string): Promise<EventDetailDto> {
    if (mode === 'mock') {
      const found = mockEventsState.find((e) => e.id === eventId);
      if (!found) throw new Error(`Không tìm thấy sự kiện ${eventId}`);
      return found;
    }
    const res = await fetchJson<GetEventDetailResponse>(
      resolveDataUrl(mode, `/api/events/${encodeURIComponent(eventId)}`),
    );
    return res.data;
  },

  async patchEvent(
    mode: DataSourceMode,
    eventId: string,
    body: PatchEventBody,
  ): Promise<EventSummaryDto> {
    if (mode === 'mock') {
      const idx = mockEventsState.findIndex((e) => e.id === eventId);
      if (idx === -1) throw new Error(`Không tìm thấy sự kiện ${eventId}`);
      const current = mockEventsState[idx]!;
      const nextStatus =
        body.status ??
        (body.feedback === 'irrelevant'
          ? 'dismissed'
          : body.feedback === 'seen' && current.status === 'new'
            ? 'monitoring'
            : current.status);
      const updated: EventDetailDto = {
        ...current,
        status: nextStatus,
        lastSeen: new Date().toISOString(),
      };
      mockEventsState[idx] = updated;
      return updated;
    }

    const res = await fetchJson<PatchEventResponse>(
      resolveDataUrl(mode, `/api/events/${encodeURIComponent(eventId)}`),
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    );
    return res.data;
  },

  async listItems(mode: DataSourceMode, query: ListItemsQuery): Promise<ListItemsResponse> {
    if (mode === 'mock') {
      let filtered = [...MOCK_ITEMS];
      if (query.sourceId) filtered = filtered.filter((i) => i.sourceId === query.sourceId);
      if (query.triageResult) {
        filtered = filtered.filter((i) =>
          query.triageResult === 'pending'
            ? i.triageResult === null
            : i.triageResult === query.triageResult,
        );
      }
      if (query.eventId) filtered = filtered.filter((i) => i.eventId === query.eventId);
      const limit = query.limit ?? 20;
      const offset = query.offset ?? 0;
      return {
        data: filtered.slice(offset, offset + limit),
        pagination: {
          total: filtered.length,
          limit,
          offset,
          hasMore: offset + limit < filtered.length,
        },
      };
    }

    const qs = buildQueryString({
      sourceId: query.sourceId,
      triageResult: query.triageResult,
      eventId: query.eventId,
      limit: query.limit,
      offset: query.offset,
    });
    return fetchJson<ListItemsResponse>(resolveDataUrl(mode, `/api/items${qs}`));
  },

  async listApps(mode: DataSourceMode): Promise<AppDto[]> {
    if (mode === 'mock') return MOCK_APPS;
    const res = await fetchJson<ListAppsResponse>(resolveDataUrl(mode, '/api/apps'));
    return res.data;
  },

  async getAppImpacts(
    mode: DataSourceMode,
    packageName: string,
  ): Promise<GetAppImpactsResponse['data']> {
    if (mode === 'mock') {
      const app = MOCK_APPS.find((a) => a.packageName === packageName);
      if (!app) throw new Error(`Không tìm thấy app ${packageName}`);
      const impacts = MOCK_IMPACTS.filter((imp) => imp.packageName === packageName)
        .map((imp) => {
          const event = mockEventsState.find((e) => e.id === imp.eventId);
          return event ? { ...imp, event } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      return { app, impacts };
    }
    const res = await fetchJson<GetAppImpactsResponse>(
      resolveDataUrl(mode, `/api/apps/${encodeURIComponent(packageName)}/impacts`),
    );
    return res.data;
  },

  async getDigestPreview(mode: DataSourceMode, adminToken = DEFAULT_ADMIN_TOKEN): Promise<DigestPreview> {
    if (mode === 'mock') return MOCK_DIGEST_PREVIEW;
    return fetchJson<DigestPreview>('/digest/preview?fallback=1', {
      method: 'POST',
      headers: {
        'X-Admin-Token': adminToken,
      },
    });
  },

  async sendDigestToLark(
    mode: DataSourceMode,
    options?: { forceIncludeDigested?: boolean; adminToken?: string },
  ): Promise<SendLarkCardResponse['data']> {
    if (mode === 'mock') {
      return {
        messageId: 'om_mock_digest_001',
        preview: MOCK_DIGEST_PREVIEW,
      };
    }
    const res = await fetchJson<SendLarkCardResponse>('/api/admin/lark/send-digest', {
      method: 'POST',
      headers: {
        'X-Admin-Token': options?.adminToken ?? DEFAULT_ADMIN_TOKEN,
      },
      body: JSON.stringify({
        previewOnly: false,
        forceIncludeDigested: options?.forceIncludeDigested ?? true,
      }),
    });
    return res.data;
  },

  async sendAlertToLark(
    mode: DataSourceMode,
    options?: { eventId?: string; force?: boolean; adminToken?: string },
  ): Promise<SendLarkCardResponse['data']> {
    if (mode === 'mock') {
      return {
        messageId: 'om_mock_alert_001',
        eventId: options?.eventId ?? MOCK_EVENTS[0]?.id,
        skippedDuplicate: false,
      };
    }
    const res = await fetchJson<SendLarkCardResponse>('/api/admin/lark/send-alert', {
      method: 'POST',
      headers: {
        'X-Admin-Token': options?.adminToken ?? DEFAULT_ADMIN_TOKEN,
      },
      body: JSON.stringify({
        eventId: options?.eventId,
        force: options?.force ?? true,
        sourceApiBaseUrl: mode === 'staging' ? STAGING_API_BASE : undefined,
      }),
    });
    return res.data;
  },
};
