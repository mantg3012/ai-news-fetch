import { AlertCircle, BellRing, CheckCircle2, ExternalLink, RefreshCw, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ErrorState, ListSkeleton } from '../components/StateViews';
import { useStagedEntrance } from '../hooks/useGsapAnimations';
import { apiClient, formatApiError, type FormattedApiError } from '../services/apiClient';
import type { DigestPreview, EventSummaryDto } from '../types/api';

export function LarkPreviewView({
  events,
  onNotify,
}: {
  events: EventSummaryDto[];
  onNotify: (kind: 'success' | 'error', text: string) => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  useStagedEntrance(viewRef, 'lark-preview-view');

  const [preview, setPreview] = useState<DigestPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [previewError, setPreviewError] = useState<FormattedApiError | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string>('');
  const [isSendingDigest, setIsSendingDigest] = useState(false);
  const [isSendingAlert, setIsSendingAlert] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<FormattedApiError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!selectedEventId && events.length > 0) {
      setSelectedEventId(events[0]!.id);
    }
  }, [events, selectedEventId]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setPreviewError(null);
    apiClient
      .getDigestPreview()
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreviewError(formatApiError(err, 'Không tải được digest preview'));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadTick]);

  const handleSendDigest = async () => {
    setIsSendingDigest(true);
    setActionError(null);
    setLastResult(null);
    try {
      const res = await apiClient.sendDigestToLark({ forceIncludeDigested: true });
      const msg = `Đã gửi Daily Digest Card lên Lark (messageId: ${res.messageId ?? 'N/A'})`;
      setLastResult(msg);
      onNotify('success', msg);
    } catch (err) {
      const formatted = formatApiError(err, 'Gửi Daily Digest thất bại');
      setActionError(formatted);
      onNotify('error', formatted.message);
    } finally {
      setIsSendingDigest(false);
    }
  };

  const handleSendAlert = async () => {
    setIsSendingAlert(true);
    setActionError(null);
    setLastResult(null);
    try {
      const res = await apiClient.sendAlertToLark({
        eventId: selectedEventId || undefined,
        force: true,
      });
      const msg = `Đã gửi Alert Card (${res.eventId ?? 'top'}) lên Lark (messageId: ${res.messageId ?? 'N/A'})`;
      setLastResult(msg);
      onNotify('success', msg);
    } catch (err) {
      const formatted = formatApiError(err, 'Gửi Alert Card thất bại');
      setActionError(formatted);
      onNotify('error', formatted.message);
    } finally {
      setIsSendingAlert(false);
    }
  };

  return (
    <div ref={viewRef} className="space-y-5">
      <header
        data-gsap-enter
        className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div>
          <h1 className="text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
            Lark Bot · Xem trước &amp; Gửi thử Card
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Xem trước bản tin tổng hợp ngày và bắn Interactive Card trực tiếp vào nhóm Lark test.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setReloadTick((v) => v + 1)}
          className="btn-interactive inline-flex items-center gap-1.5 self-start rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Tạo lại preview</span>
        </button>
      </header>

      <section data-gsap-enter className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="surface-card rounded-xl p-4">
            <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
              1. Gửi Daily Digest Card (M0)
            </h2>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              Gom các tin mới theo nền tảng và nguồn, ưu tiên mục khớp từ khoá chính sách.
            </p>
            <button
              type="button"
              disabled={isSendingDigest}
              onClick={() => {
                void handleSendDigest();
              }}
              className="btn-interactive mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--color-accent-solid)] px-4 py-2.5 text-sm font-medium text-[var(--color-text-inverse)] hover:bg-[var(--color-accent-hover)] disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>
                {isSendingDigest ? 'Đang gửi lên Lark...' : 'Gửi Digest Card vào nhóm Lark'}
              </span>
            </button>
          </div>

          <div className="surface-card rounded-xl p-4">
            <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
              2. Gửi Immediate Alert Card (M1)
            </h2>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">
              Gửi thẻ cảnh báo kèm mức độ nghiêm trọng, tóm tắt chính sách và các nút callback (Đã
              xem / Không liên quan).
            </p>
            <div className="mt-3">
              <label
                htmlFor="lark-alert-event"
                className="block text-xs font-medium text-[var(--color-text-secondary)]"
              >
                Chọn sự kiện gửi thử
              </label>
              <select
                id="lark-alert-event"
                value={selectedEventId}
                onChange={(e) => setSelectedEventId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
              >
                {events.map((evt) => (
                  <option key={evt.id} value={evt.id}>
                    [{evt.severity}/100] {evt.titleVi}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={isSendingAlert}
              onClick={() => {
                void handleSendAlert();
              }}
              className="btn-interactive mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 py-2.5 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)] disabled:opacity-50"
            >
              <BellRing className="h-4 w-4 text-[var(--color-high-text)]" aria-hidden="true" />
              <span>
                {isSendingAlert ? 'Đang gửi cảnh báo...' : 'Gửi Alert Card vào nhóm Lark'}
              </span>
            </button>
          </div>

          {lastResult && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-[var(--color-resolved-border)] bg-[var(--color-resolved-bg)] p-3.5 text-xs text-[var(--color-resolved-text)]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-all font-medium">{lastResult}</span>
            </div>
          )}

          {actionError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-[var(--color-critical-border)] bg-[var(--color-critical-bg)] p-3.5 text-xs"
            >
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-critical-text)]"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-[var(--color-critical-text)]">Gửi Card thất bại</p>
                <p className="break-words text-[var(--color-text-primary)]">
                  {actionError.message}
                </p>
                {actionError.endpoint && (
                  <p className="font-mono-code break-all text-[11px] text-[var(--color-text-muted)]">
                    Endpoint: {actionError.endpoint}
                  </p>
                )}
                {actionError.hint && (
                  <p className="leading-relaxed text-[var(--color-text-secondary)]">
                    <strong>Gợi ý:</strong> {actionError.hint}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-7">
          {isLoading && <ListSkeleton rows={3} />}
          {!isLoading && previewError && (
            <ErrorState
              title="Không tải được bản xem trước Digest"
              message={previewError.message}
              endpoint={previewError.endpoint}
              hint={previewError.hint}
              onRetry={() => setReloadTick((v) => v + 1)}
            />
          )}
          {!isLoading && !previewError && preview && (
            <div className="surface-card overflow-hidden rounded-xl">
              <div className="bg-[var(--color-accent-solid)] px-4 py-3 text-white">
                <p className="text-sm font-semibold">Store Policy Radar · {preview.dateLabel}</p>
                <p className="mt-0.5 text-xs text-white/80 tabular-nums">
                  {preview.displayedItems}/{preview.totalItems} mục hiển thị
                  {preview.truncatedCount > 0 ? ` (+${preview.truncatedCount} mục khác)` : ''}
                </p>
              </div>
              <div className="space-y-4 p-4">
                {preview.totalItems === 0 ? (
                  <p className="text-sm text-[var(--color-text-muted)]">
                    Không có mục nào chưa digest trong D1.
                  </p>
                ) : (
                  Object.entries(preview.groups).map(([platform, sources]) => (
                    <div
                      key={platform}
                      className="space-y-2 border-b border-[var(--color-border-subtle)] pb-3 last:border-b-0 last:pb-0"
                    >
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--color-text-muted)]">
                        {platform}
                      </h3>
                      {Object.entries(sources).map(([sourceName, items]) => (
                        <div key={sourceName} className="space-y-1.5">
                          <p className="text-xs font-semibold text-[var(--color-text-primary)]">
                            {sourceName} ({items.length})
                          </p>
                          <ul className="space-y-1.5 pl-3">
                            {items.map((item) => (
                              <li key={item.id} className="text-xs">
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-start gap-1 font-medium text-[var(--color-accent-text)] hover:underline"
                                >
                                  <span>
                                    {item.isUpdate ? '[Cập nhật] ' : ''}
                                    {item.title}
                                  </span>
                                  <ExternalLink
                                    className="mt-0.5 h-3 w-3 shrink-0"
                                    aria-hidden="true"
                                  />
                                </a>
                                {item.keywordHits.length > 0 && (
                                  <span className="ml-2 text-[11px] text-[var(--color-text-muted)]">
                                    ({item.keywordHits.slice(0, 3).join(', ')})
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
