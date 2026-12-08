import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  EyeOff,
  FileDiff,
  Quote,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDrawerEntrance } from '../hooks/useGsapAnimations';
import type { EventDetailDto, EventStatus, PatchEventBody } from '../types/api';
import {
  EVENT_STATUS_LABELS,
  EVENT_TYPE_LABELS,
  formatHcmDate,
  formatHcmDateTime,
  formatRelativeDeadline,
} from '../utils/format';
import { ImpactBadge, PlatformBadge, SeverityPill, StatusBadge, TrustBadge } from './StatusBadges';
import { ErrorState, ListSkeleton } from './StateViews';

const STATUS_OPTIONS: EventStatus[] = [
  'new',
  'monitoring',
  'confirmed',
  'action_needed',
  'done',
  'dismissed',
];

export function EventDetailDrawer({
  eventId,
  detail,
  isLoading,
  error,
  isMutating,
  onClose,
  onRetry,
  onPatch,
}: {
  eventId: string | null;
  detail: EventDetailDto | null;
  isLoading: boolean;
  error: string | null;
  isMutating: boolean;
  onClose: () => void;
  onRetry: () => void;
  onPatch: (patch: PatchEventBody) => Promise<void>;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [expandedDiffs, setExpandedDiffs] = useState<Record<string, boolean>>({});

  useDrawerEntrance(panelRef, Boolean(eventId), eventId);

  useEffect(() => {
    if (!eventId) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocus?.focus?.();
    };
  }, [eventId, onClose]);

  if (!eventId) return null;

  const toggleDiff = (itemId: string) => {
    setExpandedDiffs((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 backdrop-blur-[1px]"
        style={{ backgroundColor: 'var(--color-backdrop)' }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-drawer-title"
        className="drawer-scroll relative z-10 flex h-[100dvh] w-full max-w-2xl flex-col bg-[var(--color-bg-surface)]"
        style={{ boxShadow: 'var(--shadow-drawer)' }}
      >
        <header className="flex items-start justify-between gap-4 border-b border-[var(--color-border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <p className="font-mono-code text-xs text-[var(--color-text-muted)]">{eventId}</p>
            <h2
              id="event-drawer-title"
              className="mt-1 text-lg font-semibold text-[var(--color-text-primary)]"
            >
              {detail?.titleVi ?? 'Chi tiết sự kiện chính sách'}
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết sự kiện"
            className="btn-interactive inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[var(--color-border-subtle)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div className="drawer-scroll flex-1 overflow-y-auto px-5 py-5">
          {isLoading && <ListSkeleton rows={3} />}
          {!isLoading && error && <ErrorState message={error} onRetry={onRetry} />}

          {!isLoading && !error && detail && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityPill severity={detail.severity} />
                <StatusBadge status={detail.status} />
                <PlatformBadge platform={detail.platform} />
                <TrustBadge hasOfficial={detail.hasOfficial} corroboration={detail.corroboration} />
                <span className="rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--color-text-secondary)]">
                  {EVENT_TYPE_LABELS[detail.type]}
                </span>
              </div>

              <section
                aria-label="Tóm tắt chính sách"
                className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-canvas)] p-4"
              >
                <p className="text-sm leading-relaxed text-[var(--color-text-primary)]">
                  {detail.summaryVi}
                </p>
                <dl className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--color-border-subtle)] pt-3 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-[var(--color-text-muted)]">Ngày hiệu lực</dt>
                    <dd className="mt-0.5 flex items-center gap-1.5 font-semibold text-[var(--color-text-primary)] tabular-nums">
                      <CalendarClock
                        className="h-3.5 w-3.5 text-[var(--color-accent-text)]"
                        aria-hidden="true"
                      />
                      {detail.hasOfficial && detail.effectiveDate ? (
                        <span>
                          {formatHcmDate(detail.effectiveDate)} (
                          {formatRelativeDeadline(detail.effectiveDate)})
                        </span>
                      ) : (
                        <span className="font-normal text-[var(--color-text-muted)]">
                          Chưa có hạn chính thức
                        </span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--color-text-muted)]">Phát hiện đầu tiên</dt>
                    <dd className="mt-0.5 font-medium text-[var(--color-text-secondary)] tabular-nums">
                      {formatHcmDateTime(detail.firstSeen)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[var(--color-text-muted)]">Cập nhật gần nhất</dt>
                    <dd className="mt-0.5 font-medium text-[var(--color-text-secondary)] tabular-nums">
                      {formatHcmDateTime(detail.lastSeen)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section
                aria-label="Cập nhật trạng thái sự kiện"
                className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-4"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex-1">
                    <label
                      htmlFor="drawer-status-select"
                      className="block text-xs font-semibold text-[var(--color-text-secondary)]"
                    >
                      Chuyển trạng thái xử lý
                    </label>
                    <select
                      id="drawer-status-select"
                      value={detail.status}
                      disabled={isMutating}
                      onChange={(e) => {
                        void onPatch({ status: e.target.value as EventStatus });
                      }}
                      className="mt-1.5 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
                    >
                      {STATUS_OPTIONS.map((status) => (
                        <option key={status} value={status}>
                          {EVENT_STATUS_LABELS[status]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => {
                        void onPatch({ feedback: 'seen', ackBy: 'lark_webapp_user' });
                      }}
                      className="btn-interactive inline-flex items-center gap-1.5 rounded-lg bg-[var(--color-accent-solid)] px-3.5 py-2 text-sm font-medium text-[var(--color-text-inverse)] hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>Đã xem</span>
                    </button>
                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => {
                        void onPatch({
                          status: 'dismissed',
                          feedback: 'irrelevant',
                          ackBy: 'lark_webapp_user',
                        });
                      }}
                      className="btn-interactive inline-flex items-center gap-1.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
                    >
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                      <span>Không liên quan</span>
                    </button>
                  </div>
                </div>
              </section>

              {detail.affects && (
                <section aria-label="Phạm vi kỹ thuật bị ảnh hưởng">
                  <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                    Phạm vi kỹ thuật áp dụng
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {detail.affects.target_api !== null && (
                      <span className="font-mono-code rounded-md border border-[var(--color-info-border)] bg-[var(--color-info-bg)] px-2 py-1 text-xs text-[var(--color-info-text)]">
                        targetSdk &ge; {detail.affects.target_api}
                      </span>
                    )}
                    {detail.affects.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="font-mono-code rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-1 text-xs text-[var(--color-text-secondary)]"
                      >
                        {perm}
                      </span>
                    ))}
                    {detail.affects.sdks.map((sdk) => (
                      <span
                        key={sdk}
                        className="font-mono-code rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-1 text-xs text-[var(--color-text-secondary)]"
                      >
                        {sdk}
                      </span>
                    ))}
                    {detail.affects.app_categories.map((cat) => (
                      <span
                        key={cat}
                        className="rounded-md border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-2 py-1 text-xs text-[var(--color-text-secondary)]"
                      >
                        Danh mục: {cat}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              <section aria-label="Ảnh hưởng theo ứng dụng">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Ứng dụng bị ảnh hưởng ({detail.impacts.length})
                </h3>
                {detail.impacts.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                    Chưa ghi nhận ứng dụng nội bộ nào chịu tác động trực tiếp.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2.5">
                    {detail.impacts.map((imp) => (
                      <li
                        key={imp.packageName}
                        className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                              {imp.appName ?? imp.packageName}
                            </p>
                            <p className="font-mono-code text-xs text-[var(--color-text-muted)]">
                              {imp.packageName}
                            </p>
                          </div>
                          <ImpactBadge impact={imp.impact} />
                        </div>
                        {imp.reason && (
                          <p className="mt-2 text-xs text-[var(--color-text-secondary)]">
                            <strong>Lý do:</strong> {imp.reason}
                          </p>
                        )}
                        {imp.actionVi && (
                          <p className="mt-1 text-xs text-[var(--color-accent-text)]">
                            <strong>Hành động:</strong> {imp.actionVi}
                            {imp.dueDate ? ` (hạn ${formatHcmDate(imp.dueDate)})` : ''}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-label="Nguồn bằng chứng gốc">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Bằng chứng gốc ({detail.items.length})
                </h3>
                {detail.items.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--color-text-muted)]">
                    Chưa có bài viết chi tiết gắn kèm sự kiện này.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-3">
                    {detail.items.map((item) => {
                      const isDiffOpen = Boolean(expandedDiffs[item.id]);
                      return (
                        <li
                          key={item.id}
                          className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-[var(--color-text-primary)]">
                                {item.sourceName}
                              </span>
                              <TrustBadge trust={item.sourceTrust} />
                            </div>
                            {item.confidence !== null && (
                              <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
                                Tin cậy {Math.round(item.confidence * 100)}%
                              </span>
                            )}
                          </div>

                          <a
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2 inline-flex items-start gap-1.5 text-sm font-medium text-[var(--color-accent-text)] hover:underline"
                          >
                            <span>{item.title ?? item.url}</span>
                            <ExternalLink
                              className="mt-0.5 h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          </a>

                          {item.evidenceQuote && (
                            <blockquote className="mt-2.5 flex gap-2 rounded-lg border-l-2 border-[var(--color-accent-solid)] bg-[var(--color-accent-soft)] px-3 py-2 text-xs text-[var(--color-text-secondary)]">
                              <Quote
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-accent-text)]"
                                aria-hidden="true"
                              />
                              <span>{item.evidenceQuote}</span>
                            </blockquote>
                          )}

                          {item.diffBefore && (
                            <div className="mt-2.5">
                              <button
                                type="button"
                                onClick={() => toggleDiff(item.id)}
                                className="btn-interactive inline-flex items-center gap-1.5 rounded-md border border-[var(--color-border-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-subtle)]"
                              >
                                <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {isDiffOpen ? 'Ẩn nội dung cũ' : 'Xem diff trước thay đổi'}
                                </span>
                                {isDiffOpen ? (
                                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </button>
                              {isDiffOpen && (
                                <pre className="font-mono-code mt-2 overflow-x-auto rounded-lg border border-[var(--color-critical-border)] bg-[var(--color-critical-bg)] p-2.5 text-xs whitespace-pre-wrap text-[var(--color-critical-text)]">
                                  - {item.diffBefore}
                                </pre>
                              )}
                            </div>
                          )}

                          {item.keywordHits.length > 0 && (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {item.keywordHits.map((kw) => (
                                <span
                                  key={kw}
                                  className="rounded border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
                                >
                                  #{kw}
                                </span>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
