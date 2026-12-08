import { AlertCircle, CheckCircle2, Inbox, RefreshCw, X } from 'lucide-react';

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label="Đang tải dữ liệu">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="surface-card rounded-xl p-4 animate-pulse">
          <div className="flex items-center justify-between gap-4">
            <div className="h-4 w-36 rounded bg-[var(--color-bg-subtle)]" />
            <div className="h-5 w-24 rounded bg-[var(--color-bg-subtle)]" />
          </div>
          <div className="mt-3 h-5 w-3/4 rounded bg-[var(--color-bg-subtle)]" />
          <div className="mt-2 h-4 w-full rounded bg-[var(--color-bg-subtle)]" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div role="status" className="surface-card rounded-xl px-6 py-12 text-center">
      <Inbox className="mx-auto h-10 w-10 text-[var(--color-text-muted)]" aria-hidden="true" />
      <h3 className="mt-3 text-base font-semibold text-[var(--color-text-primary)]">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-sm text-[var(--color-text-muted)]">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="btn-interactive mt-4 inline-flex items-center gap-2 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-4 py-2 text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  title,
  message,
  endpoint,
  hint,
  onRetry,
}: {
  title?: string;
  message: string;
  endpoint?: string;
  hint?: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-[var(--color-critical-border)] bg-[var(--color-critical-bg)] px-5 py-6"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <AlertCircle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-critical-text)]"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1.5">
            <h3 className="text-sm font-semibold text-[var(--color-critical-text)]">
              {title ?? 'Không thể tải dữ liệu từ API'}
            </h3>
            <p className="whitespace-pre-line break-words text-sm text-[var(--color-text-primary)]">
              {message}
            </p>
            {endpoint && (
              <p className="font-mono-code break-all text-xs text-[var(--color-text-muted)]">
                Endpoint: {endpoint}
              </p>
            )}
            {hint && (
              <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">
                <strong>Gợi ý xử lý:</strong> {hint}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="btn-interactive inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--color-accent-solid)] px-3.5 py-2 text-sm font-medium text-[var(--color-text-inverse)] hover:bg-[var(--color-accent-hover)]"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Thử lại</span>
        </button>
      </div>
    </div>
  );
}

export interface ToastMessage {
  id: number;
  kind: 'success' | 'error';
  text: string;
}

export function ToastRegion({
  toast,
  onDismiss,
}: {
  toast: ToastMessage | null;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed right-4 bottom-20 z-50 flex max-w-sm flex-col gap-2 sm:bottom-5"
    >
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-[var(--color-bg-surface)] px-4 py-3 text-sm"
          style={{
            boxShadow: 'var(--shadow-toast)',
            borderColor:
              toast.kind === 'error'
                ? 'var(--color-critical-border)'
                : 'var(--color-resolved-border)',
          }}
        >
          {toast.kind === 'error' ? (
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-critical-text)]"
              aria-hidden="true"
            />
          ) : (
            <CheckCircle2
              className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-resolved-text)]"
              aria-hidden="true"
            />
          )}
          <span className="flex-1 text-[var(--color-text-primary)]">{toast.text}</span>
          <button
            type="button"
            aria-label="Đóng thông báo"
            onClick={onDismiss}
            className="btn-interactive rounded p-0.5 text-[var(--color-text-muted)] hover:bg-[var(--color-bg-subtle)] hover:text-[var(--color-text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
