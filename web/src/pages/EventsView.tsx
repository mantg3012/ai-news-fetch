import {
  AlertTriangle,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useRef } from 'react';
import { PlatformBadge, SeverityPill, StatusBadge, TrustBadge } from '../components/StatusBadges';
import { EmptyState, ErrorState, ListSkeleton } from '../components/StateViews';
import { useAnimatedCounter, useStagedEntrance } from '../hooks/useGsapAnimations';
import type {
  AppDto,
  EventSort,
  EventStatus,
  EventSummaryDto,
  EventType,
  ListEventsQuery,
  PaginationMeta,
  SourcePlatform,
} from '../types/api';
import {
  EVENT_STATUS_LABELS,
  EVENT_TYPE_LABELS,
  formatHcmDate,
  formatHcmDateTime,
  formatRelativeDeadline,
  getSeverityTier,
} from '../utils/format';

function KpiStatCard({
  label,
  value,
  hint,
  accent,
}: {
  label: string;
  value: number;
  hint: string;
  accent?: 'critical' | 'primary' | 'amber' | 'neutral';
}) {
  const numRef = useRef<HTMLParagraphElement>(null);
  useAnimatedCounter(numRef, value);

  const toneColor =
    accent === 'critical'
      ? 'var(--color-critical-text)'
      : accent === 'amber'
        ? 'var(--color-high-text)'
        : accent === 'primary'
          ? 'var(--color-accent-text)'
          : 'var(--color-text-primary)';

  return (
    <div className="surface-card rounded-xl px-4 py-3.5">
      <p className="text-xs font-medium text-[var(--color-text-muted)]">{label}</p>
      <p
        ref={numRef}
        className="mt-1 text-2xl font-bold leading-[1.15] tabular-nums"
        style={{ color: toneColor }}
      >
        {value}
      </p>
      <p className="mt-1 text-xs text-[var(--color-text-secondary)]">{hint}</p>
    </div>
  );
}

export function EventsView({
  events,
  pagination,
  apps,
  query,
  isLoading,
  error,
  onQueryChange,
  onResetFilters,
  onSelectEvent,
  onRetry,
}: {
  events: EventSummaryDto[];
  pagination: PaginationMeta;
  apps: AppDto[];
  query: ListEventsQuery;
  isLoading: boolean;
  error: string | null;
  onQueryChange: (patch: Partial<ListEventsQuery>) => void;
  onResetFilters: () => void;
  onSelectEvent: (eventId: string) => void;
  onRetry: () => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  useStagedEntrance(viewRef, 'events-view');

  const actionNeededCount = events.filter(
    (e) => e.status === 'action_needed' || e.status === 'confirmed' || e.status === 'new',
  ).length;
  const officialDeadlineCount = events.filter(
    (e) => e.hasOfficial && e.effectiveDate !== null,
  ).length;
  const directAppsSum = events.reduce((acc, e) => acc + e.directImpactCount, 0);
  const trendingCount = events.filter((e) => e.corroboration >= 2).length;

  const hasActiveFilters = Boolean(
    query.q ||
    query.platform ||
    query.status ||
    query.type ||
    query.minSeverity !== undefined ||
    query.packageName,
  );

  return (
    <div ref={viewRef} className="space-y-5">
      <header
        data-gsap-enter
        className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1 className="text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
            Radar chính sách Store
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Theo dõi thay đổi Google Play &amp; App Store, đánh giá mức ảnh hưởng theo từng ứng
            dụng.
          </p>
        </div>
        <span className="text-xs font-medium text-[var(--color-text-muted)] tabular-nums">
          Tổng: {pagination.total} sự kiện
        </span>
      </header>

      <section
        data-gsap-enter
        aria-label="Chỉ số tổng quan"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <KpiStatCard
          label="Cần xử lý / Theo dõi"
          value={actionNeededCount}
          hint="Mới, xác nhận hoặc cần hành động"
          accent="critical"
        />
        <KpiStatCard
          label="Deadline chính thức"
          value={officialDeadlineCount}
          hint="Chỉ tính từ nguồn official"
          accent="primary"
        />
        <KpiStatCard
          label="Lượt app ảnh hưởng"
          value={directAppsSum}
          hint="Tác động trực tiếp cần sửa"
          accent="amber"
        />
        <KpiStatCard
          label="Tín hiệu đa nguồn"
          value={trendingCount}
          hint="Được xác nhận từ >= 2 nguồn"
          accent="neutral"
        />
      </section>

      <section data-gsap-enter aria-label="Bộ lọc sự kiện" className="surface-card rounded-xl p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          <div className="sm:col-span-2">
            <label
              htmlFor="events-search"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Tìm kiếm tiêu đề / tóm tắt
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              <input
                id="events-search"
                type="search"
                value={query.q ?? ''}
                onChange={(e) => onQueryChange({ q: e.target.value || undefined, offset: 0 })}
                placeholder="VD: targetSdk, READ_MEDIA_IMAGES, Privacy Manifest..."
                className="w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] py-2 pr-3 pl-9 text-base text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] sm:text-sm"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="events-platform"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Nền tảng
            </label>
            <select
              id="events-platform"
              value={query.platform ?? ''}
              onChange={(e) =>
                onQueryChange({
                  platform: (e.target.value || undefined) as SourcePlatform | undefined,
                  offset: 0,
                })
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Tất cả nền tảng</option>
              <option value="android">Google Play (Android)</option>
              <option value="ios">App Store (iOS)</option>
              <option value="both">Android &amp; iOS</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="events-status"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Trạng thái
            </label>
            <select
              id="events-status"
              value={query.status ?? ''}
              onChange={(e) =>
                onQueryChange({
                  status: (e.target.value || undefined) as EventStatus | undefined,
                  offset: 0,
                })
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Tất cả trạng thái</option>
              {Object.entries(EVENT_STATUS_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="events-type"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Loại sự kiện
            </label>
            <select
              id="events-type"
              value={query.type ?? ''}
              onChange={(e) =>
                onQueryChange({
                  type: (e.target.value || undefined) as EventType | undefined,
                  offset: 0,
                })
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Tất cả loại</option>
              {Object.entries(EVENT_TYPE_LABELS).map(([val, label]) => (
                <option key={val} value={val}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="events-app"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Ứng dụng bị ảnh hưởng
            </label>
            <select
              id="events-app"
              value={query.packageName ?? ''}
              onChange={(e) =>
                onQueryChange({ packageName: e.target.value || undefined, offset: 0 })
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Mọi ứng dụng</option>
              {apps.map((app) => (
                <option key={app.packageName} value={app.packageName}>
                  {app.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="events-severity"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Mức độ tối thiểu
            </label>
            <select
              id="events-severity"
              value={query.minSeverity ?? ''}
              onChange={(e) =>
                onQueryChange({
                  minSeverity: e.target.value ? Number(e.target.value) : undefined,
                  offset: 0,
                })
              }
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Mọi mức độ (0+)</option>
              <option value="80">Nghiêm trọng (80+)</option>
              <option value="60">Cao trở lên (60+)</option>
              <option value="40">Trung bình trở lên (40+)</option>
            </select>
          </div>

          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label
                htmlFor="events-sort"
                className="block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Sắp xếp
              </label>
              <select
                id="events-sort"
                value={query.sort ?? 'last_seen'}
                onChange={(e) => onQueryChange({ sort: e.target.value as EventSort, offset: 0 })}
                className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
              >
                <option value="last_seen">Mới cập nhật</option>
                <option value="severity">Mức nghiêm trọng</option>
                <option value="effective_date">Deadline gần nhất</option>
              </select>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                title="Xoá toàn bộ bộ lọc"
                className="btn-interactive inline-flex h-[38px] items-center gap-1 rounded-lg border border-[var(--color-border-strong)] px-3 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Đặt lại</span>
              </button>
            )}
          </div>
        </div>
      </section>

      <section data-gsap-enter aria-label="Danh sách sự kiện chính sách">
        {isLoading && <ListSkeleton rows={4} />}
        {!isLoading && error && <ErrorState message={error} onRetry={onRetry} />}
        {!isLoading && !error && events.length === 0 && (
          <EmptyState
            title="Không tìm thấy sự kiện phù hợp"
            description="Thử nới lỏng bộ lọc nền tảng, mức độ nghiêm trọng hoặc xoá từ khoá tìm kiếm."
            actionLabel={hasActiveFilters ? 'Xoá bộ lọc' : undefined}
            onAction={hasActiveFilters ? onResetFilters : undefined}
          />
        )}

        {!isLoading && !error && events.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
            {events.map((evt) => {
              const tier = getSeverityTier(evt.severity);
              const relativeDue = evt.hasOfficial
                ? formatRelativeDeadline(evt.effectiveDate)
                : null;

              return (
                <li key={evt.id}>
                  <button
                    type="button"
                    onClick={() => onSelectEvent(evt.id)}
                    className="surface-card surface-interactive w-full rounded-xl p-4 text-start"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityPill severity={evt.severity} />
                        <PlatformBadge platform={evt.platform} />
                        <TrustBadge
                          hasOfficial={evt.hasOfficial}
                          corroboration={evt.corroboration}
                        />
                        {evt.corroboration >= 2 && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--color-info-border)] bg-[var(--color-info-bg)] px-2 py-0.5 text-xs font-medium text-[var(--color-info-text)] tabular-nums">
                            <TrendingUp className="h-3 w-3" aria-hidden="true" />
                            <span>{evt.corroboration} nguồn</span>
                          </span>
                        )}
                      </div>
                      <StatusBadge status={evt.status} />
                    </div>

                    <h2 className="mt-2.5 text-base font-semibold text-[var(--color-text-primary)]">
                      {evt.titleVi}
                    </h2>
                    <p className="mt-1 line-clamp-2 max-w-[75ch] text-sm text-[var(--color-text-secondary)]">
                      {evt.summaryVi}
                    </p>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border-subtle)] pt-3 text-xs">
                      <div className="flex flex-wrap items-center gap-4 text-[var(--color-text-muted)]">
                        {evt.hasOfficial && evt.effectiveDate ? (
                          <span className="inline-flex items-center gap-1 font-medium text-[var(--color-text-primary)] tabular-nums">
                            <CalendarClock
                              className="h-3.5 w-3.5 text-[var(--color-accent-text)]"
                              aria-hidden="true"
                            />
                            <span>
                              Hạn: {formatHcmDate(evt.effectiveDate)}
                              {relativeDue ? ` (${relativeDue})` : ''}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Chưa có hạn chính thức</span>
                          </span>
                        )}

                        {evt.directImpactCount > 0 && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[var(--color-critical-text)] tabular-nums">
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{evt.directImpactCount} app ảnh hưởng trực tiếp</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="hidden w-20 overflow-hidden rounded-full bg-[var(--color-bg-subtle)] sm:block">
                          <div
                            className="h-1.5 rounded-full"
                            style={{
                              width: `${evt.severity}%`,
                              backgroundColor: tier.barVar,
                            }}
                          />
                        </div>
                        <span className="text-[var(--color-text-muted)] tabular-nums">
                          {formatHcmDateTime(evt.lastSeen)}
                        </span>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {!isLoading && !error && pagination.total > pagination.limit && (
          <div className="mt-4 flex items-center justify-between">
            <p className="text-xs text-[var(--color-text-muted)] tabular-nums">
              Hiển thị {pagination.offset + 1}–
              {Math.min(pagination.offset + pagination.limit, pagination.total)} trên{' '}
              {pagination.total}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={pagination.offset === 0}
                onClick={() =>
                  onQueryChange({
                    offset: Math.max(0, pagination.offset - pagination.limit),
                  })
                }
                className="btn-interactive inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                <span>Trước</span>
              </button>
              <button
                type="button"
                disabled={!pagination.hasMore}
                onClick={() =>
                  onQueryChange({
                    offset: pagination.offset + pagination.limit,
                  })
                }
                className="btn-interactive inline-flex items-center gap-1 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--color-text-primary)] disabled:opacity-40"
              >
                <span>Sau</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
