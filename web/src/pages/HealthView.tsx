import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  PauseCircle,
  RefreshCw,
} from 'lucide-react';
import { useRef } from 'react';
import { EmptyState, ErrorState, ListSkeleton } from '../components/StateViews';
import { PlatformBadge, TrustBadge } from '../components/StatusBadges';
import { useStagedEntrance } from '../hooks/useGsapAnimations';
import type { HealthResponse } from '../types/api';
import { formatHcmDateTime } from '../utils/format';

export function HealthView({
  health,
  isLoading,
  error,
  onRetry,
}: {
  health: HealthResponse | null;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  useStagedEntrance(viewRef, 'health-view');

  const healthyCount =
    health?.sources.filter((s) => s.enabled && s.consecutiveFailures === 0).length ?? 0;
  const failingCount =
    health?.sources.filter((s) => s.enabled && s.consecutiveFailures > 0).length ?? 0;
  const pausedCount = health?.sources.filter((s) => !s.enabled).length ?? 0;

  return (
    <div ref={viewRef} className="space-y-5">
      <header
        data-gsap-enter
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h1 className="text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
            Tình trạng nguồn thu thập
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Giám sát tiến trình crawl từ nguồn chính thức, báo công nghệ và diễn đàn cộng đồng.
          </p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="btn-interactive inline-flex items-center gap-1.5 self-start rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Làm mới</span>
        </button>
      </header>

      {isLoading && <ListSkeleton rows={3} />}
      {!isLoading && error && <ErrorState message={error} onRetry={onRetry} />}
      {!isLoading && !error && !health && (
        <EmptyState
          title="Không có dữ liệu health"
          description="Không nhận được phản hồi từ /api/health."
        />
      )}

      {!isLoading && !error && health && (
        <>
          <section
            data-gsap-enter
            className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-xl p-4"
          >
            <div className="flex items-center gap-3">
              <div
                className="flex h-10 w-10 items-center justify-center rounded-lg"
                style={{
                  backgroundColor:
                    health.status === 'ok' ? 'var(--color-resolved-bg)' : 'var(--color-high-bg)',
                  color:
                    health.status === 'ok'
                      ? 'var(--color-resolved-text)'
                      : 'var(--color-high-text)',
                }}
              >
                <Activity className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Hệ thống:{' '}
                  {health.status === 'ok' ? 'Hoạt động bình thường' : 'Có nguồn gặp gián đoạn'}
                </p>
                <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
                  Kiểm tra lúc: {formatHcmDateTime(health.checkedAt)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs font-medium tabular-nums">
              <span className="text-[var(--color-resolved-text)]">{healthyCount} ổn định</span>
              <span className="text-[var(--color-high-text)]">{failingCount} đang lỗi</span>
              {pausedCount > 0 && (
                <span className="text-[var(--color-text-muted)]">{pausedCount} tạm tắt</span>
              )}
            </div>
          </section>

          <section data-gsap-enter className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {health.sources.map((src) => {
              const isPaused = !src.enabled;
              const isFailing = src.enabled && src.consecutiveFailures > 0;
              return (
                <article key={src.id} className="surface-card rounded-xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {isPaused ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold"
                            style={{
                              backgroundColor: 'var(--color-neutral-bg)',
                              borderColor: 'var(--color-neutral-border)',
                              color: 'var(--color-neutral-text)',
                            }}
                          >
                            <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Tạm tắt</span>
                          </span>
                        ) : isFailing ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums"
                            style={{
                              backgroundColor: 'var(--color-high-bg)',
                              borderColor: 'var(--color-high-border)',
                              color: 'var(--color-high-text)',
                            }}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Lỗi liên tiếp: {src.consecutiveFailures}</span>
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold"
                            style={{
                              backgroundColor: 'var(--color-resolved-bg)',
                              borderColor: 'var(--color-resolved-border)',
                              color: 'var(--color-resolved-text)',
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Ổn định</span>
                          </span>
                        )}
                        <PlatformBadge platform={src.platform} />
                        <TrustBadge trust={src.trust} />
                        <span className="font-mono-code rounded bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--color-text-secondary)]">
                          {src.kind}
                        </span>
                      </div>
                      <h2 className="mt-2 text-base font-semibold text-[var(--color-text-primary)]">
                        {src.name}
                      </h2>
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 text-xs text-[var(--color-accent-text)] hover:underline"
                      >
                        <span className="break-all">{src.url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </a>
                    </div>

                    <div className="text-xs text-[var(--color-text-muted)] tabular-nums sm:text-end">
                      <p>Thành công gần nhất: {formatHcmDateTime(src.lastSuccessAt)}</p>
                      {src.lastErrorAt && (
                        <p className="mt-0.5 text-[var(--color-critical-text)]">
                          Lỗi gần nhất: {formatHcmDateTime(src.lastErrorAt)}
                        </p>
                      )}
                    </div>
                  </div>

                  {src.lastError && (
                    <div className="font-mono-code mt-3 rounded-lg border border-[var(--color-critical-border)] bg-[var(--color-critical-bg)] px-3 py-2 text-xs text-[var(--color-critical-text)]">
                      {src.lastError}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        </>
      )}
    </div>
  );
}
