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

/**
 * Lark / Feishu Open API client.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Lark client):
 * - Fetch and cache `tenant_access_token` via `POST ${LARK_BASE_URL}/open-apis/auth/v3/tenant_access_token/internal`.
 * - Send interactive cards via `POST /open-apis/im/v1/messages?receive_id_type=chat_id`.
 * - Retry up to 2 times with exponential backoff on 5xx / rate limit errors.
 */
export class LarkClient {
  async getTenantAccessToken(_env: Env): Promise<string> {
    throw new Error('Not implemented');
  }

  async sendInteractiveCard(
    _chatId: string,
    _card: LarkInteractiveCard,
    _env: Env,
  ): Promise<SendLarkMessageResult> {
    throw new Error('Not implemented');
  }
}

export const larkClient = new LarkClient();
