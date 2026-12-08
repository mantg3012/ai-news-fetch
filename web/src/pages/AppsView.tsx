import { AppWindow, ArrowUpRight, Layers, Shield } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState, ErrorState, ListSkeleton } from '../components/StateViews';
import { ImpactBadge, PlatformBadge, SeverityPill, StatusBadge } from '../components/StatusBadges';
import { useStagedEntrance } from '../hooks/useGsapAnimations';
import { apiClient } from '../services/apiClient';
import type { AppDto, AppImpactItemDto } from '../types/api';
import { formatHcmDate } from '../utils/format';

export function AppsView({
  apps,
  isLoadingApps,
  appsError,
  onRetryApps,
  onOpenEvent,
}: {
  apps: AppDto[];
  isLoadingApps: boolean;
  appsError: string | null;
  onRetryApps: () => void;
  onOpenEvent: (eventId: string) => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  useStagedEntrance(viewRef, 'apps-view');

  const [selectedPkg, setSelectedPkg] = useState<string | null>(null);
  const [impacts, setImpacts] = useState<AppImpactItemDto[]>([]);
  const [isLoadingImpacts, setIsLoadingImpacts] = useState(false);
  const [impactsError, setImpactsError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedPkg && apps.length > 0) {
      setSelectedPkg(apps[0]!.packageName);
    }
  }, [apps, selectedPkg]);

  useEffect(() => {
    if (!selectedPkg) return;
    let cancelled = false;
    setIsLoadingImpacts(true);
    setImpactsError(null);
    apiClient
      .getAppImpacts(selectedPkg)
      .then((res) => {
        if (!cancelled) {
          setImpacts(res.impacts);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setImpactsError(err instanceof Error ? err.message : 'Lỗi tải tác động ứng dụng');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingImpacts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPkg]);

  const activeApp = apps.find((a) => a.packageName === selectedPkg) ?? null;

  return (
    <div ref={viewRef} className="space-y-5">
      <header data-gsap-enter>
        <h1 className="text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
          Ứng dụng &amp; Mức ảnh hưởng
        </h1>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Hồ sơ kỹ thuật (`targetSdk`, quyền, SDK) của các app đang theo dõi và danh sách policy tác
          động.
        </p>
      </header>

      {isLoadingApps && <ListSkeleton rows={3} />}
      {!isLoadingApps && appsError && <ErrorState message={appsError} onRetry={onRetryApps} />}
      {!isLoadingApps && !appsError && apps.length === 0 && (
        <EmptyState
          title="Chưa có hồ sơ ứng dụng"
          description="Danh sách app trong bảng apps hiện đang trống."
        />
      )}

      {!isLoadingApps && !appsError && apps.length > 0 && (
        <div data-gsap-enter className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-5">
            {apps.map((app) => {
              const selected = app.packageName === selectedPkg;
              return (
                <button
                  key={app.packageName}
                  type="button"
                  onClick={() => setSelectedPkg(app.packageName)}
                  className="surface-card surface-interactive w-full rounded-xl p-4 text-start"
                  style={{
                    borderColor: selected ? 'var(--color-accent-solid)' : undefined,
                    backgroundColor: selected ? 'var(--color-accent-soft)' : undefined,
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                        {app.name}
                      </p>
                      <p className="font-mono-code truncate text-xs text-[var(--color-text-muted)]">
                        {app.packageName}
                      </p>
                    </div>
                    {app.profile.target_sdk !== undefined && (
                      <span className="font-mono-code shrink-0 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-2 py-0.5 text-xs font-semibold text-[var(--color-text-primary)] tabular-nums">
                        API {app.profile.target_sdk}
                      </span>
                    )}
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {app.profile.platforms.map((p) => (
                      <PlatformBadge key={p} platform={p} />
                    ))}
                    {app.profile.category && (
                      <span className="rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-2 py-0.5 text-xs text-[var(--color-text-secondary)]">
                        {app.profile.category}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-7">
            {activeApp && (
              <div className="surface-card rounded-xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-border-subtle)] pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <AppWindow
                        className="h-5 w-5 text-[var(--color-accent-text)]"
                        aria-hidden="true"
                      />
                      <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">
                        {activeApp.name}
                      </h2>
                    </div>
                    <p className="font-mono-code mt-0.5 text-xs text-[var(--color-text-muted)]">
                      {activeApp.packageName}
                    </p>
                  </div>
                  {activeApp.profile.markets.length > 0 && (
                    <span className="text-xs text-[var(--color-text-secondary)]">
                      Thị trường: <strong>{activeApp.profile.markets.join(', ')}</strong>
                    </span>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Quyền Android ({activeApp.profile.permissions.length})</span>
                    </h3>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {activeApp.profile.permissions.map((perm) => (
                        <span
                          key={perm}
                          className="font-mono-code rounded border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--color-text-secondary)]"
                        >
                          {perm.replace('android.permission.', '')}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">
                      <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>SDK tích hợp ({activeApp.profile.sdks.length})</span>
                    </h3>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {activeApp.profile.sdks.map((sdk) => (
                        <span
                          key={sdk}
                          className="font-mono-code rounded border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--color-text-secondary)]"
                        >
                          {sdk}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-6 border-t border-[var(--color-border-subtle)] pt-4">
                  <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                    Sự kiện chính sách liên quan ({impacts.length})
                  </h3>

                  <div className="mt-3">
                    {isLoadingImpacts && <ListSkeleton rows={2} />}
                    {!isLoadingImpacts && impactsError && (
                      <ErrorState
                        message={impactsError}
                        onRetry={() => setSelectedPkg(activeApp.packageName)}
                      />
                    )}
                    {!isLoadingImpacts && !impactsError && impacts.length === 0 && (
                      <EmptyState
                        title="Không có sự kiện ảnh hưởng"
                        description="Ứng dụng này hiện không nằm trong danh sách tác động của chính sách nào."
                      />
                    )}
                    {!isLoadingImpacts && !impactsError && impacts.length > 0 && (
                      <ul className="space-y-3">
                        {impacts.map((item) => (
                          <li
                            key={item.eventId}
                            className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-canvas)] p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <ImpactBadge impact={item.impact} />
                                <SeverityPill severity={item.event.severity} />
                              </div>
                              <StatusBadge status={item.event.status} />
                            </div>
                            <p className="mt-2 text-sm font-semibold text-[var(--color-text-primary)]">
                              {item.event.titleVi}
                            </p>
                            {item.reason && (
                              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                                <strong>Lý do:</strong> {item.reason}
                              </p>
                            )}
                            {item.actionVi && (
                              <p className="mt-1 text-xs text-[var(--color-accent-text)]">
                                <strong>Cần làm:</strong> {item.actionVi}
                                {item.dueDate ? ` (hạn ${formatHcmDate(item.dueDate)})` : ''}
                              </p>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenEvent(item.eventId)}
                              className="btn-interactive mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                            >
                              <span>Xem chi tiết sự kiện</span>
                              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
