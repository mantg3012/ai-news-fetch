import { ArrowUpRight, ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { EmptyState, ErrorState, ListSkeleton } from '../components/StateViews';
import { useStagedEntrance } from '../hooks/useGsapAnimations';
import { apiClient } from '../services/apiClient';
import type { ItemDto, ItemTriageFilter, PaginationMeta, SourceHealthDto } from '../types/api';
import { formatHcmDateTime } from '../utils/format';

const TRIAGE_LABELS: Record<ItemTriageFilter, { label: string; bg: string; text: string }> = {
  pending: {
    label: 'Chờ phân loại',
    bg: 'var(--color-high-bg)',
    text: 'var(--color-high-text)',
  },
  relevant: {
    label: 'Liên quan',
    bg: 'var(--color-resolved-bg)',
    text: 'var(--color-resolved-text)',
  },
  irrelevant: {
    label: 'Bỏ qua',
    bg: 'var(--color-neutral-bg)',
    text: 'var(--color-neutral-text)',
  },
  error: {
    label: 'Lỗi xử lý',
    bg: 'var(--color-critical-bg)',
    text: 'var(--color-critical-text)',
  },
};

export function ItemsView({
  sources,
  onOpenEvent,
}: {
  sources: SourceHealthDto[];
  onOpenEvent: (eventId: string) => void;
}) {
  const viewRef = useRef<HTMLDivElement>(null);
  useStagedEntrance(viewRef, 'items-view');

  const [sourceId, setSourceId] = useState<string>('');
  const [triageResult, setTriageResult] = useState<string>('');
  const [items, setItems] = useState<ItemDto[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    total: 0,
    limit: 20,
    offset: 0,
    hasMore: false,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    apiClient
      .listItems({
        sourceId: sourceId || undefined,
        triageResult: (triageResult || undefined) as ItemTriageFilter | undefined,
        limit: 25,
        offset: 0,
      })
      .then((res) => {
        if (!cancelled) {
          setItems(res.data);
          setPagination(res.pagination);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Lỗi tải danh sách tin gốc');
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceId, triageResult, reloadTick]);

  return (
    <div ref={viewRef} className="space-y-5">
      <header
        data-gsap-enter
        className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1 className="text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
            Tin gốc thu thập (Raw Items)
          </h1>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Kiểm tra dữ liệu thô từ crawler, trạng thái triage AI và tình trạng gửi Daily Digest.
          </p>
        </div>
        <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
          Tổng: {pagination.total} mục
        </span>
      </header>

      <section data-gsap-enter className="surface-card rounded-xl p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="items-source"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Lọc theo nguồn
            </label>
            <select
              id="items-source"
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Tất cả nguồn</option>
              {sources.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="items-triage"
              className="block text-xs font-medium text-[var(--color-text-secondary)]"
            >
              Trạng thái triage
            </label>
            <select
              id="items-triage"
              value={triageResult}
              onChange={(e) => setTriageResult(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-3 py-2 text-base text-[var(--color-text-primary)] sm:text-sm"
            >
              <option value="">Tất cả trạng thái</option>
              <option value="pending">Chờ phân loại (pending)</option>
              <option value="relevant">Liên quan (relevant)</option>
              <option value="irrelevant">Bỏ qua (irrelevant)</option>
              <option value="error">Lỗi (error)</option>
            </select>
          </div>
        </div>
      </section>

      <section data-gsap-enter>
        {isLoading && <ListSkeleton rows={4} />}
        {!isLoading && error && (
          <ErrorState message={error} onRetry={() => setReloadTick((v) => v + 1)} />
        )}
        {!isLoading && !error && items.length === 0 && (
          <EmptyState
            title="Không có mục tin nào"
            description="Không tìm thấy bản ghi items khớp với bộ lọc hiện tại."
          />
        )}
        {!isLoading && !error && items.length > 0 && (
          <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {items.map((item) => {
              const statusKey: ItemTriageFilter = item.triageResult ?? 'pending';
              const triageBadge = TRIAGE_LABELS[statusKey];
              return (
                <li key={item.id} className="surface-card rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded-md px-2 py-0.5 text-xs font-semibold"
                        style={{
                          backgroundColor: triageBadge.bg,
                          color: triageBadge.text,
                        }}
                      >
                        {triageBadge.label}
                      </span>
                      <span className="font-mono-code text-xs text-[var(--color-text-muted)]">
                        {item.sourceId}
                      </span>
                      {item.diffBefore && (
                        <span className="rounded bg-[var(--color-accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-accent-text)]">
                          Cập nhật HTML
                        </span>
                      )}
                      {item.digestedAt ? (
                        <span className="text-xs text-[var(--color-text-muted)]">
                          Đã gửi digest
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-[var(--color-accent-text)]">
                          Chưa gửi digest
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[var(--color-text-muted)] tabular-nums">
                      {formatHcmDateTime(item.fetchedAt)}
                    </span>
                  </div>

                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-2 inline-flex items-start gap-1.5 text-sm font-semibold text-[var(--color-text-primary)] hover:text-[var(--color-accent-text)]"
                  >
                    <span>{item.title ?? item.url}</span>
                    <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </a>

                  {item.body && (
                    <p className="mt-1 line-clamp-2 max-w-[75ch] text-xs text-[var(--color-text-secondary)]">
                      {item.body}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {item.keywordHits.map((kw) => (
                        <span
                          key={kw}
                          className="rounded border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--color-text-secondary)]"
                        >
                          #{kw}
                        </span>
                      ))}
                    </div>
                    {item.eventId && (
                      <button
                        type="button"
                        onClick={() => onOpenEvent(item.eventId!)}
                        className="btn-interactive inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)] hover:underline"
                      >
                        <span>Mở sự kiện {item.eventId}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
