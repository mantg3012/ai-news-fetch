import type { Env } from '../../env';

export interface LarkInteractiveCard {
  schema?: string;
  config?: Record<string, unknown>;
  header?: Record<string, unknown>;
  elements: Record<string, unknown>[];
}

export interface SendLarkMessageResult {
  messageId: string;
}

export interface LarkChatSummary {
  chatId: string;
  name: string;
  description?: string;
  ownerId?: string;
}

interface TokenCacheEntry {
  token: string;
  expiresAtMs: number;
}

interface LarkTenantTokenResponse {
  code: number;
  msg: string;
  tenant_access_token?: string;
  expire?: number;
}

interface LarkSendMessageResponse {
  code: number;
  msg: string;
  data?: {
    message_id?: string;
  };
}

interface LarkListChatsResponse {
  code: number;
  msg: string;
  data?: {
    items?: Array<{
      chat_id?: string;
      name?: string;
      description?: string;
      owner_id?: string;
    }>;
  };
}

const tokenCache = new Map<string, TokenCacheEntry>();

export function resetLarkTokenCache(): void {
  tokenCache.clear();
}

function getBaseUrl(env: Env): string {
  return (env.LARK_BASE_URL || 'https://open.larksuite.com').replace(/\/+$/, '');
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string, init: RequestInit, maxRetries = 2): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(url, init);
      if (!isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }
    } catch (error) {
      lastError = error;
      if (attempt === maxRetries) {
        throw error;
      }
    }
    await sleepMs(150 * 2 ** attempt);
  }
  throw lastError instanceof Error ? lastError : new Error('Lark HTTP request failed');
}

/**
 * Lark / Feishu Open API client with token caching and retry backoff.
 */
export class LarkClient {
  async getTenantAccessToken(env: Env): Promise<string> {
    const appId = env.LARK_APP_ID;
    const appSecret = env.LARK_APP_SECRET;
    if (!appId || !appSecret) {
      throw new Error('Missing LARK_APP_ID or LARK_APP_SECRET');
    }

    const baseUrl = getBaseUrl(env);
    const cacheKey = `${baseUrl}:${appId}`;
    const cached = tokenCache.get(cacheKey);
    const now = Date.now();
    if (cached && cached.expiresAtMs > now) {
      return cached.token;
    }

    const response = await fetchWithRetry(
      `${baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          app_id: appId,
          app_secret: appSecret,
        }),
      },
    );

    if (!response.ok) {
      throw new Error(`Lark auth HTTP ${response.status}`);
    }

    const payload = (await response.json()) as LarkTenantTokenResponse;
    if (payload.code !== 0 || !payload.tenant_access_token) {
      throw new Error(`Lark auth error (${payload.code}): ${payload.msg}`);
    }

    const expireSeconds = payload.expire ?? 7200;
    const safetyWindowMs = Math.min(120_000, Math.floor(expireSeconds * 500));
    tokenCache.set(cacheKey, {
      token: payload.tenant_access_token,
      expiresAtMs: now + expireSeconds * 1000 - safetyWindowMs,
    });

    return payload.tenant_access_token;
  }

  async sendInteractiveCard(
    chatId: string,
    card: LarkInteractiveCard,
    env: Env,
  ): Promise<SendLarkMessageResult> {
    if (!chatId) {
      throw new Error('Missing target Lark chatId');
    }

    const token = await this.getTenantAccessToken(env);
    const baseUrl = getBaseUrl(env);
    const response = await fetchWithRetry(
      `${baseUrl}/open-apis/im/v1/messages?receive_id_type=chat_id`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=utf-8',
        },
        body: JSON.stringify({
          receive_id: chatId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
        }),
      },
    );

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      throw new Error(`Lark send message HTTP ${response.status}: ${errorText.slice(0, 300)}`);
    }

    const payload = (await response.json()) as LarkSendMessageResponse;
    if (payload.code !== 0 || !payload.data?.message_id) {
      throw new Error(`Lark send message failed (${payload.code}): ${payload.msg}`);
    }

    return {
      messageId: payload.data.message_id,
    };
  }

  async listChats(env: Env): Promise<LarkChatSummary[]> {
    const token = await this.getTenantAccessToken(env);
    const baseUrl = getBaseUrl(env);
    const response = await fetchWithRetry(`${baseUrl}/open-apis/im/v1/chats?page_size=50`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      throw new Error(`Lark list chats HTTP ${response.status}`);
    }

    const payload = (await response.json()) as LarkListChatsResponse;
    if (payload.code !== 0) {
      throw new Error(`Lark list chats failed (${payload.code}): ${payload.msg}`);
    }

    return (payload.data?.items ?? [])
      .filter(
        (
          item,
        ): item is { chat_id: string; name?: string; description?: string; owner_id?: string } =>
          Boolean(item.chat_id),
      )
      .map((item) => ({
        chatId: item.chat_id,
        name: item.name ?? 'Unnamed group',
        description: item.description,
        ownerId: item.owner_id,
      }));
  }
}

export const larkClient = new LarkClient();
