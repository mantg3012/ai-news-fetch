import type {
  EventStatus,
  EventType,
  ImpactLevel,
  SourcePlatform,
  SourceTrust,
} from '../types/api';

const HCM_DATETIME = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const HCM_DATE = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function formatHcmDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return HCM_DATETIME.format(date);
}

export function formatHcmDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00.000Z` : iso);
  if (Number.isNaN(date.getTime())) return iso;
  return HCM_DATE.format(date);
}

export function formatRelativeDeadline(dateOnly: string | null): string | null {
  if (!dateOnly) return null;
  const target = new Date(`${dateOnly}T00:00:00.000Z`);
  if (Number.isNaN(target.getTime())) return null;
  const diffDays = Math.ceil((target.getTime() - Date.now()) / 86_400_000);
  if (diffDays < 0) return `Quá hạn ${Math.abs(diffDays)} ngày`;
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays <= 30) return `Còn ${diffDays} ngày`;
  const months = Math.round(diffDays / 30);
  return `Còn ~${months} tháng`;
}

export const PLATFORM_LABELS: Record<SourcePlatform, string> = {
  android: 'Google Play',
  ios: 'App Store',
  both: 'Android & iOS',
};

export const EVENT_TYPE_LABELS: Record<EventType, string> = {
  deadline: 'Deadline bắt buộc',
  policy_update: 'Cập nhật chính sách',
  policy_new: 'Chính sách mới',
  enforcement_wave: 'Làn sóng xử phạt',
  mass_removal: 'Nguy cơ gỡ app',
  api_change: 'Thay đổi API / SDK',
  other: 'Thông báo khác',
};

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  new: 'Mới phát hiện',
  monitoring: 'Đang theo dõi',
  confirmed: 'Đã xác nhận',
  action_needed: 'Cần hành động',
  done: 'Hoàn tất',
  dismissed: 'Không liên quan',
};

export const IMPACT_LABELS: Record<ImpactLevel, string> = {
  direct: 'Ảnh hưởng trực tiếp',
  possible: 'Có thể ảnh hưởng',
  none: 'Không ảnh hưởng',
};

export const TRUST_LABELS: Record<SourceTrust, string> = {
  official: 'Chính thức',
  community: 'Cộng đồng',
  news: 'Tin tức',
};

export function getSeverityTier(severity: number): {
  label: string;
  bgVar: string;
  borderVar: string;
  textVar: string;
  barVar: string;
} {
  if (severity >= 80) {
    return {
      label: 'Nghiêm trọng',
      bgVar: 'var(--color-critical-bg)',
      borderVar: 'var(--color-critical-border)',
      textVar: 'var(--color-critical-text)',
      barVar: 'var(--color-critical-bar)',
    };
  }
  if (severity >= 60) {
    return {
      label: 'Cao',
      bgVar: 'var(--color-high-bg)',
      borderVar: 'var(--color-high-border)',
      textVar: 'var(--color-high-text)',
      barVar: 'var(--color-high-bar)',
    };
  }
  return {
    label: 'Theo dõi',
    bgVar: 'var(--color-info-bg)',
    borderVar: 'var(--color-info-border)',
    textVar: 'var(--color-info-text)',
    barVar: 'var(--color-info-bar)',
  };
}

export function getStatusStyle(status: EventStatus): {
  bgVar: string;
  borderVar: string;
  textVar: string;
} {
  switch (status) {
    case 'action_needed':
      return {
        bgVar: 'var(--color-critical-bg)',
        borderVar: 'var(--color-critical-border)',
        textVar: 'var(--color-critical-text)',
      };
    case 'confirmed':
      return {
        bgVar: 'var(--color-high-bg)',
        borderVar: 'var(--color-high-border)',
        textVar: 'var(--color-high-text)',
      };
    case 'new':
    case 'monitoring':
      return {
        bgVar: 'var(--color-info-bg)',
        borderVar: 'var(--color-info-border)',
        textVar: 'var(--color-info-text)',
      };
    case 'done':
      return {
        bgVar: 'var(--color-resolved-bg)',
        borderVar: 'var(--color-resolved-border)',
        textVar: 'var(--color-resolved-text)',
      };
    case 'dismissed':
      return {
        bgVar: 'var(--color-neutral-bg)',
        borderVar: 'var(--color-neutral-border)',
        textVar: 'var(--color-neutral-text)',
      };
  }
}
