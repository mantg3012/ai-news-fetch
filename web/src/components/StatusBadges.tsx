import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  EyeOff,
  Flame,
  Layers,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import type { EventStatus, ImpactLevel, SourcePlatform, SourceTrust } from '../types/api';
import {
  EVENT_STATUS_LABELS,
  IMPACT_LABELS,
  PLATFORM_LABELS,
  TRUST_LABELS,
  getSeverityTier,
  getStatusStyle,
} from '../utils/format';

export function PlatformBadge({ platform }: { platform: SourcePlatform }) {
  const Icon = platform === 'both' ? Layers : Smartphone;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{PLATFORM_LABELS[platform]}</span>
    </span>
  );
}

export function TrustBadge({
  hasOfficial,
  corroboration,
  trust,
}: {
  hasOfficial?: boolean;
  corroboration?: number;
  trust?: SourceTrust;
}) {
  if (trust) {
    const isOfficial = trust === 'official';
    const Icon = isOfficial ? ShieldCheck : Users;
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium"
        style={{
          backgroundColor: isOfficial ? 'var(--color-resolved-bg)' : 'var(--color-high-bg)',
          borderColor: isOfficial ? 'var(--color-resolved-border)' : 'var(--color-high-border)',
          color: isOfficial ? 'var(--color-resolved-text)' : 'var(--color-high-text)',
        }}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{TRUST_LABELS[trust]}</span>
      </span>
    );
  }

  if (hasOfficial) {
    return (
      <span
        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium"
        style={{
          backgroundColor: 'var(--color-resolved-bg)',
          borderColor: 'var(--color-resolved-border)',
          color: 'var(--color-resolved-text)',
        }}
      >
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Chính thức</span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium"
      style={{
        backgroundColor: 'var(--color-high-bg)',
        borderColor: 'var(--color-high-border)',
        color: 'var(--color-high-text)',
      }}
    >
      <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="tabular-nums">Cộng đồng · {corroboration ?? 1} nguồn</span>
    </span>
  );
}

export function StatusBadge({ status }: { status: EventStatus }) {
  const palette = getStatusStyle(status);
  const Icon =
    status === 'done'
      ? CheckCircle2
      : status === 'dismissed'
        ? EyeOff
        : status === 'action_needed'
          ? AlertTriangle
          : Clock;

  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{
        backgroundColor: palette.bgVar,
        borderColor: palette.borderVar,
        color: palette.textVar,
      }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{EVENT_STATUS_LABELS[status]}</span>
    </span>
  );
}

export function SeverityPill({ severity }: { severity: number }) {
  const tier = getSeverityTier(severity);
  return (
    <div className="inline-flex items-center gap-2">
      <span
        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums"
        style={{
          backgroundColor: tier.bgVar,
          borderColor: tier.borderVar,
          color: tier.textVar,
        }}
      >
        <span>{severity}/100</span>
        <span className="font-normal">· {tier.label}</span>
      </span>
    </div>
  );
}

export function ImpactBadge({ impact }: { impact: ImpactLevel }) {
  const styles: Record<ImpactLevel, { bg: string; border: string; text: string }> = {
    direct: {
      bg: 'var(--color-critical-bg)',
      border: 'var(--color-critical-border)',
      text: 'var(--color-critical-text)',
    },
    possible: {
      bg: 'var(--color-high-bg)',
      border: 'var(--color-high-border)',
      text: 'var(--color-high-text)',
    },
    none: {
      bg: 'var(--color-neutral-bg)',
      border: 'var(--color-neutral-border)',
      text: 'var(--color-neutral-text)',
    },
  };
  const s = styles[impact];
  return (
    <span
      className="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{
        backgroundColor: s.bg,
        borderColor: s.border,
        color: s.text,
      }}
    >
      {IMPACT_LABELS[impact]}
    </span>
  );
}
