import { AlertRepository } from '../../db/alertRepo';
import type { Env } from '../../env';
import { buildLarkWebAppUrl } from './card';
import { larkClient, type LarkInteractiveCard } from './client';

export const MAX_DIGEST_CARD_ITEMS = 25;
export const MAX_CARD_DIGEST_ITEMS = 8;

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
  card: LarkInteractiveCard;
}

export interface SendDailyDigestResult {
  messageId: string | null;
  preview: DigestPreview;
}

const PLATFORM_LABELS: Record<string, string> = {
  android: 'Google Play',
  ios: 'App Store',
  both: 'Đa nền tảng',
};

export function formatHcmDateLabel(date: Date): string {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  return formatter.format(date);
}

function escapeLarkText(value: string): string {
  return value.replace(/[[\]()]/g, (ch) => `\\${ch}`);
}

function truncateTitle(value: string, maxLength = 90): string {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildDigestCard(
  dateLabel: string,
  totalItems: number,
  groups: Record<string, Record<string, DigestPreviewItem[]>>,
  webAppUrl?: string,
): LarkInteractiveCard {
  const elements: Record<string, unknown>[] = [];

  if (totalItems === 0) {
    elements.push({
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: 'Không có tin chính sách mới kể từ lần tổng hợp trước.',
      },
    });
  } else {
    const allItems = Object.values(groups).flatMap((sources) => Object.values(sources).flat());
    const keywordMatchCount = allItems.filter((item) => item.keywordHits.length > 0).length;
    const cardItems = allItems.slice(0, MAX_CARD_DIGEST_ITEMS);
    const remainingOnCard = Math.max(0, totalItems - cardItems.length);

    elements.push({
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: `**${totalItems}** tin mới · **${keywordMatchCount}** khớp từ khoá chính sách`,
      },
    });

    const itemsByPlatform = new Map<string, DigestPreviewItem[]>();
    for (const item of cardItems) {
      const list = itemsByPlatform.get(item.platform) ?? [];
      list.push(item);
      itemsByPlatform.set(item.platform, list);
    }

    for (const [platform, platformItems] of itemsByPlatform.entries()) {
      const platformTitle = PLATFORM_LABELS[platform] ?? platform.toUpperCase();
      const lines: string[] = [`**${platformTitle}**`];
      for (const item of platformItems) {
        const updateTag = item.isUpdate ? '**[Cập nhật]** ' : '';
        lines.push(`• ${updateTag}[${escapeLarkText(truncateTitle(item.title))}](${item.url})`);
      }
      elements.push({
        tag: 'div',
        text: {
          tag: 'lark_md',
          content: lines.join('\n'),
        },
      });
    }

    if (remainingOnCard > 0) {
      elements.push({
        tag: 'note',
        elements: [
          {
            tag: 'plain_text',
            content: `+${remainingOnCard} tin khác — mở Web App để xem toàn bộ.`,
          },
        ],
      });
    }
  }

  if (webAppUrl) {
    elements.push({ tag: 'hr' });
    elements.push({
      tag: 'action',
      actions: [
        {
          tag: 'button',
          text: { tag: 'plain_text', content: 'Mở Policy Radar' },
          type: 'primary',
          url: webAppUrl,
        },
      ],
    });
  }

  return {
    config: { wide_screen_mode: true },
    header: {
      template: totalItems > 0 ? 'blue' : 'turquoise',
      title: {
        tag: 'plain_text',
        content: `Store Policy Radar · ${dateLabel}`,
      },
    },
    elements,
  };
}

/**
 * Build the daily digest payload from undigested D1 items without sending it.
 */
export async function buildDailyDigest(
  env: Env,
  now = new Date(),
  options?: { includeDigestedFallback?: boolean },
): Promise<DigestPreview> {
  const repo = new AlertRepository(env.DB);
  let records = await repo.listUndigestedItems();
  if (records.length === 0 && options?.includeDigestedFallback) {
    records = await repo.listUndigestedItems({ includeDigestedFallback: true });
  }

  const dateLabel = formatHcmDateLabel(now);
  const totalItems = records.length;
  const displayed = records.slice(0, MAX_DIGEST_CARD_ITEMS);
  const truncatedCount = Math.max(0, totalItems - displayed.length);

  const groups: Record<string, Record<string, DigestPreviewItem[]>> = {};
  for (const record of displayed) {
    const platformGroup = (groups[record.platform] ??= {});
    const sourceList = (platformGroup[record.sourceName] ??= []);
    sourceList.push({
      id: record.id,
      sourceId: record.sourceId,
      sourceName: record.sourceName,
      platform: record.platform,
      title: record.title,
      url: record.url,
      isUpdate: record.isUpdate,
      keywordHits: record.keywordHits,
    });
  }

  const card = buildDigestCard(
    dateLabel,
    totalItems,
    groups,
    buildLarkWebAppUrl({
      larkAppId: env.LARK_APP_ID,
      webAppUrl: env.WEB_APP_URL,
      mode: env.LARK_WEB_APP_MODE,
    }) ?? undefined,
  );

  return {
    dateLabel,
    totalItems,
    displayedItems: displayed.length,
    truncatedCount,
    groups,
    card,
  };
}

/**
 * Send the daily digest card to `LARK_CHAT_ID_DIGEST` and return messageId + preview.
 */
export async function sendDailyDigestWithResult(
  env: Env,
  now = new Date(),
  options?: { includeDigestedFallback?: boolean },
): Promise<SendDailyDigestResult> {
  const chatId = env.LARK_CHAT_ID_DIGEST;
  if (!chatId) {
    throw new Error('Missing LARK_CHAT_ID_DIGEST');
  }

  const preview = await buildDailyDigest(env, now, options);
  const sent = await larkClient.sendInteractiveCard(chatId, preview.card, env);

  const sentAt = now.toISOString();
  const repo = new AlertRepository(env.DB);
  const itemIds = Object.values(preview.groups)
    .flatMap((sources) => Object.values(sources).flat())
    .map((item) => item.id);

  await repo.markItemsDigested(itemIds, sentAt);
  await repo.recordAlert({
    eventId: null,
    kind: 'digest_daily',
    channel: chatId,
    sentAt,
    larkMessageId: sent.messageId,
    stateFingerprint: `digest:${preview.dateLabel}:${preview.totalItems}`,
  });

  return {
    messageId: sent.messageId,
    preview,
  };
}

/**
 * Send the daily digest card to `LARK_CHAT_ID_DIGEST`, then mark `digested_at` and record `alerts`.
 */
export async function sendDailyDigest(env: Env, now = new Date()): Promise<void> {
  await sendDailyDigestWithResult(env, now);
}
