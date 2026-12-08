import type { ExtractedPolicy } from '../../pipeline/extract';
import type { ScoreResult } from '../../pipeline/score';
import type { LarkInteractiveCard } from './client';

export type LarkWebAppMode = 'window' | 'appCenter' | 'sidebar-semi';

export interface BuildAlertCardOptions {
  titleVi?: string;
  hasOfficial?: boolean;
  corroboration?: number;
  larkAppId?: string;
  webAppUrl?: string;
  webAppMode?: LarkWebAppMode;
}

const EVENT_TYPE_LABELS: Record<ExtractedPolicy['type'], string> = {
  deadline: 'Hạn chót bắt buộc',
  policy_new: 'Chính sách mới',
  policy_update: 'Cập nhật chính sách',
  enforcement_wave: 'Tín hiệu xử phạt',
  mass_removal: 'Nguy cơ gỡ app',
  api_change: 'Thay đổi API / SDK',
  other: 'Thông báo khác',
};

function getHeaderTemplate(severity: number): string {
  if (severity >= 80) return 'red';
  if (severity >= 60) return 'orange';
  return 'blue';
}

function getPlatformBadge(platform: ExtractedPolicy['platform']): string {
  if (platform === 'android') return 'Google Play';
  if (platform === 'ios') return 'App Store';
  return 'Android & iOS';
}

function truncateText(value: string, maxLength: number): string {
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Build a Lark AppLink URL that opens the Web App (default `mode=window` to open a standalone
 * Lark window without piling up duplicate left-sidebar tabs), falling back to `webAppUrl` when
 * `larkAppId` is not configured.
 */
export function buildLarkWebAppUrl(options: {
  larkAppId?: string;
  webAppUrl?: string;
  path?: string;
  mode?: LarkWebAppMode;
}): string | null {
  const appId = options.larkAppId?.trim();
  if (appId) {
    const mode = options.mode ?? 'window';
    const base = `https://applink.larksuite.com/client/web_app/open?appId=${encodeURIComponent(appId)}&mode=${encodeURIComponent(mode)}`;
    return options.path ? `${base}&path=${encodeURIComponent(options.path)}` : base;
  }

  const webAppUrl = options.webAppUrl?.trim();
  if (!webAppUrl) return null;
  const normalized = webAppUrl.replace(/\/+$/, '');
  if (!options.path) return normalized;
  const suffix = options.path.startsWith('/') ? options.path : `/${options.path}`;
  return `${normalized}${suffix}`;
}

/**
 * Compute deterministic fingerprint so re-alerts fire only when state/severity/impact meaningfully changes.
 */
export function computeStateFingerprint(
  eventId: string,
  extracted: ExtractedPolicy,
  score: ScoreResult,
): string {
  const impactKey = score.impacts
    .filter((item) => item.impact !== 'none')
    .map((item) => `${item.packageName}:${item.impact}:${item.dueDate ?? ''}`)
    .sort()
    .join('|');
  return [
    eventId,
    extracted.type,
    extracted.platform,
    extracted.effective_date ?? 'none',
    Math.round(score.severity),
    impactKey,
  ].join('::');
}

/**
 * Build a compact immediate-alert Lark interactive card; full details open in the Web App.
 */
export function buildAlertCard(
  eventId: string,
  extracted: ExtractedPolicy,
  score: ScoreResult,
  _evidenceUrls: string[],
  options?: BuildAlertCardOptions,
): LarkInteractiveCard {
  const headerTemplate = getHeaderTemplate(score.severity);
  const platformLabel = getPlatformBadge(extracted.platform);
  const typeLabel = EVENT_TYPE_LABELS[extracted.type];
  const headline = options?.titleVi ?? `${typeLabel} · ${platformLabel}`;
  const summary = truncateText(extracted.summary_vi, 160);

  const directImpacts = score.impacts.filter((item) => item.impact === 'direct');
  const possibleImpacts = score.impacts.filter((item) => item.impact === 'possible');

  const deadlineOrSourceText = extracted.effective_date
    ? `**Hạn hiệu lực**\n${extracted.effective_date}`
    : `**Nguồn**\n${options?.hasOfficial ? 'Chính thức' : `Cộng đồng (${options?.corroboration ?? 1} nguồn)`}`;

  const impactSummary =
    possibleImpacts.length > 0
      ? `${directImpacts.length} trực tiếp · ${possibleImpacts.length} có thể`
      : `${directImpacts.length} trực tiếp`;

  const elements: Record<string, unknown>[] = [
    {
      tag: 'div',
      text: {
        tag: 'lark_md',
        content: `**${headline}**\n${summary}`,
      },
    },
    {
      tag: 'div',
      fields: [
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: deadlineOrSourceText,
          },
        },
        {
          is_short: true,
          text: {
            tag: 'lark_md',
            content: `**Ảnh hưởng**\n${impactSummary}`,
          },
        },
      ],
    },
  ];

  if (directImpacts.length > 0) {
    const topApps = directImpacts.slice(0, 3).map((item) => item.packageName);
    const extraCount = directImpacts.length - topApps.length;
    const suffix = extraCount > 0 ? ` (+${extraCount})` : '';
    elements.push({
      tag: 'note',
      elements: [
        {
          tag: 'plain_text',
          content: `App trực tiếp: ${topApps.join(', ')}${suffix}`,
        },
      ],
    });
  }

  elements.push({ tag: 'hr' });

  const actions: Record<string, unknown>[] = [];
  const webAppButtonUrl = buildLarkWebAppUrl({
    larkAppId: options?.larkAppId,
    webAppUrl: options?.webAppUrl,
    path: `/?eventId=${eventId}`,
    mode: options?.webAppMode,
  });

  if (webAppButtonUrl) {
    actions.push({
      tag: 'button',
      text: { tag: 'plain_text', content: 'Xem chi tiết' },
      type: 'primary',
      url: webAppButtonUrl,
    });
  }

  actions.push(
    {
      tag: 'button',
      text: { tag: 'plain_text', content: 'Đã xem' },
      type: 'default',
      value: { action: 'seen', eventId },
    },
    {
      tag: 'button',
      text: { tag: 'plain_text', content: 'Tạo task' },
      type: 'default',
      value: { action: 'create_task', eventId },
    },
    {
      tag: 'button',
      text: { tag: 'plain_text', content: 'Không liên quan' },
      type: 'danger',
      value: { action: 'irrelevant', eventId },
    },
  );

  elements.push({
    tag: 'action',
    actions,
  });

  return {
    config: { wide_screen_mode: true },
    header: {
      template: headerTemplate,
      title: {
        tag: 'plain_text',
        content: `Cảnh báo [${score.severity}/100] · ${platformLabel}`,
      },
    },
    elements,
  };
}
