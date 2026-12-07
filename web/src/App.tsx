import gsap from 'gsap';
import {
  Activity,
  AppWindow,
  Bot,
  Database,
  FileText,
  Moon,
  Radar,
  ShieldAlert,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EventDetailDrawer } from './components/EventDetailDrawer';
import { ToastRegion, type ToastMessage } from './components/StateViews';
import { useTheme } from './hooks/useTheme';
import { AppsView } from './pages/AppsView';
import { EventsView } from './pages/EventsView';
import { HealthView } from './pages/HealthView';
import { ItemsView } from './pages/ItemsView';
import { LarkPreviewView } from './pages/LarkPreviewView';
import { apiClient, isLarkWebView, type DataSourceMode } from './services/apiClient';
import type {
  AppDto,
  EventDetailDto,
  EventSummaryDto,
  HealthResponse,
  ListEventsQuery,
  PaginationMeta,
  PatchEventBody,
} from './types/api';

type NavTab = 'events' | 'apps' | 'items' | 'health' | 'lark';

const NAV_ITEMS: Array<{ id: NavTab; label: string; shortLabel: string; icon: typeof ShieldAlert }> = [
  { id: 'events', label: 'Sự kiện', shortLabel: 'Sự kiện', icon: ShieldAlert },
  { id: 'apps', label: 'Ứng dụng', shortLabel: 'Apps', icon: AppWindow },
  { id: 'items', label: 'Tin gốc', shortLabel: 'Tin gốc', icon: FileText },
  { id: 'health', label: 'Nguồn crawl', shortLabel: 'Nguồn', icon: Activity },
  { id: 'lark', label: 'Lark Bot', shortLabel: 'Lark Bot', icon: Bot },
];

const DATA_MODES: Array<{ id: DataSourceMode; label: string }> = [
  { id: 'staging', label: 'Staging' },
  { id: 'local', label: 'Local' },
  { id: 'mock', label: 'Mock' },
];

function readInitialEventId(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('eventId');
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('events');
  const [mode, setMode] = useState<DataSourceMode>('staging');
  const [inLark] = useState<boolean>(() => isLarkWebView());
  const { theme, toggleTheme } = useTheme();

  const [query, setQuery] = useState<ListEventsQuery>({
    sort: 'last_seen',
    limit: 20,
    offset: 0,
  });

  const [events, setEvents] = useState<EventSummaryDto[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta>({
    total: 0,
    limit: 20,
    offset: 0,
    hasMore: false,
  });
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsReloadTick, setEventsReloadTick] = useState(0);

  const [apps, setApps] = useState<AppDto[]>([]);
  const [appsLoading, setAppsLoading] = useState(true);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [appsReloadTick, setAppsReloadTick] = useState(0);

  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthReloadTick, setHealthReloadTick] = useState(0);

  const [selectedEventId, setSelectedEventId] = useState<string | null>(() => readInitialEventId());
  const [eventDetail, setEventDetail] = useState<EventDetailDto | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [isMutatingEvent, setIsMutatingEvent] = useState(false);

  const [toast, setToast] = useState<ToastMessage | null>(null);

  const desktopNavRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  const pushToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ id: Date.now(), kind, text });
  }, []);

  useEffect(() => {
    if (!toast || toast.kind === 'error') return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Sliding GSAP indicator on desktop navigation rail
  useEffect(() => {
    const container = desktopNavRef.current;
    const indicator = indicatorRef.current;
    if (!container || !indicator) return;
    const activeBtn = container.querySelector<HTMLButtonElement>(`[data-nav-tab="${activeTab}"]`);
    if (!activeBtn) return;

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.to(indicator, {
        y: activeBtn.offsetTop,
        height: activeBtn.offsetHeight,
        duration: 0.22,
        ease: 'power2.out',
      });
    });
    mm.add('(prefers-reduced-motion: reduce)', () => {
      gsap.set(indicator, {
        y: activeBtn.offsetTop,
        height: activeBtn.offsetHeight,
      });
    });

    return () => {
      mm.revert();
    };
  }, [activeTab]);

  useEffect(() => {
    let cancelled = false;
    setEventsLoading(true);
    setEventsError(null);
    apiClient
      .listEvents(mode, query)
      .then((res) => {
        if (!cancelled) {
          setEvents(res.data);
          setPagination(res.pagination);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setEventsError(err instanceof Error ? err.message : 'Lỗi tải danh sách sự kiện');
        }
      })
      .finally(() => {
        if (!cancelled) setEventsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, query, eventsReloadTick]);

  useEffect(() => {
    let cancelled = false;
    setAppsLoading(true);
    setAppsError(null);
    apiClient
      .listApps(mode)
      .then((res) => {
        if (!cancelled) setApps(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setAppsError(err instanceof Error ? err.message : 'Lỗi tải danh sách ứng dụng');
        }
      })
      .finally(() => {
        if (!cancelled) setAppsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, appsReloadTick]);

  useEffect(() => {
    let cancelled = false;
    setHealthLoading(true);
    setHealthError(null);
    apiClient
      .getHealth(mode)
      .then((res) => {
        if (!cancelled) setHealth(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setHealthError(err instanceof Error ? err.message : 'Lỗi tải health');
        }
      })
      .finally(() => {
        if (!cancelled) setHealthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, healthReloadTick]);

  const loadEventDetail = useCallback(
    async (eventId: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const detail = await apiClient.getEventDetail(mode, eventId);
        setEventDetail(detail);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Lỗi tải chi tiết sự kiện');
      } finally {
        setDetailLoading(false);
      }
    },
    [mode],
  );

  useEffect(() => {
    if (!selectedEventId) {
      setEventDetail(null);
      return;
    }
    void loadEventDetail(selectedEventId);
  }, [selectedEventId, loadEventDetail]);

  const handleOpenEvent = useCallback((eventId: string) => {
    setSelectedEventId(eventId);
    const url = new URL(window.location.href);
    url.searchParams.set('eventId', eventId);
    window.history.replaceState({}, '', url);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setSelectedEventId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('eventId');
    window.history.replaceState({}, '', url);
  }, []);

  const handlePatchEvent = useCallback(
    async (patch: PatchEventBody) => {
      if (!selectedEventId) return;
      setIsMutatingEvent(true);
      try {
        const updated = await apiClient.patchEvent(mode, selectedEventId, patch);
        setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
        setEventDetail((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
        pushToast('success', 'Đã cập nhật trạng thái sự kiện.');
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Không thể cập nhật sự kiện');
      } finally {
        setIsMutatingEvent(false);
      }
    },
    [mode, selectedEventId, pushToast],
  );

  const cycleModeMobile = () => {
    setMode((prev) => (prev === 'staging' ? 'local' : prev === 'local' ? 'mock' : 'staging'));
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[var(--color-bg-canvas)] text-[var(--color-text-primary)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[var(--color-accent-solid)] focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Chuyển tới nội dung chính
      </a>

      <div className="flex min-h-[100dvh] w-full flex-col md:flex-row">
        {/* Desktop Navigation Rail */}
        <aside className="hidden md:sticky md:top-0 md:flex md:h-[100dvh] md:w-56 md:shrink-0 md:flex-col md:justify-between md:border-r md:border-[var(--color-border-subtle)] md:bg-[var(--color-bg-surface)] md:p-4">
          <div>
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--color-accent-solid)] text-white">
                <Radar className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight text-[var(--color-text-primary)]">
                  Policy Radar
                </p>
                <p className="text-[11px] text-[var(--color-text-muted)]">
                  {inLark ? 'Lark Web App' : 'Lark Workspace UI'}
                </p>
              </div>
            </div>

            <nav aria-label="Điều hướng chính" className="relative mt-6" ref={desktopNavRef}>
              <span
                ref={indicatorRef}
                aria-hidden="true"
                className="pointer-events-none absolute left-0 w-1 rounded-full bg-[var(--color-accent-solid)]"
              />
              <ul className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-nav-tab={item.id}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setActiveTab(item.id)}
                        className="btn-interactive flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium"
                        style={{
                          backgroundColor: active ? 'var(--color-accent-soft)' : 'transparent',
                          color: active ? 'var(--color-accent-text)' : 'var(--color-text-secondary)',
                        }}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              className="btn-interactive flex w-full items-center justify-between rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-canvas)] px-3 py-2.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:border-[var(--color-border-strong)]"
            >
              <span className="flex items-center gap-2">
                {theme === 'dark' ? (
                  <Sun className="h-4 w-4 text-[var(--color-high-text)]" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4 text-[var(--color-accent-text)]" aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}</span>
              </span>
              <span className="rounded bg-[var(--color-bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                {theme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </button>

            <div className="rounded-xl border border-[var(--color-border-subtle)] bg-[var(--color-bg-canvas)] p-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)]">
                <Database className="h-3.5 w-3.5 text-[var(--color-accent-text)]" aria-hidden="true" />
                <span>Nguồn dữ liệu API</span>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-1">
                {DATA_MODES.map((item) => {
                  const selected = mode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setMode(item.id)}
                      className="btn-interactive rounded-md px-1.5 py-1.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: selected
                          ? 'var(--color-accent-solid)'
                          : 'var(--color-bg-surface)',
                        color: selected ? '#ffffff' : 'var(--color-text-secondary)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>

        {/* Mobile Header */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] px-4 py-3 md:hidden">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent-solid)] text-white">
              <Radar className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-sm font-bold text-[var(--color-text-primary)]">
              Policy Radar
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              className="btn-interactive inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] text-[var(--color-text-primary)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 text-[var(--color-high-text)]" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={cycleModeMobile}
              className="btn-interactive rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-bg-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--color-text-primary)]"
            >
              {mode === 'staging' ? 'API: Staging' : mode === 'local' ? 'API: Local' : 'API: Mock'}
            </button>
          </div>
        </header>

        {/* Full-Width Main Content */}
        <main id="main-content" className="min-w-0 flex-1 px-4 pt-5 pb-24 sm:px-6 lg:px-8 md:pb-8">
          {activeTab === 'events' && (
            <EventsView
              events={events}
              pagination={pagination}
              apps={apps}
              query={query}
              isLoading={eventsLoading}
              error={eventsError}
              onQueryChange={(patch) => setQuery((prev) => ({ ...prev, ...patch }))}
              onResetFilters={() => setQuery({ sort: 'last_seen', limit: 20, offset: 0 })}
              onSelectEvent={handleOpenEvent}
              onRetry={() => setEventsReloadTick((v) => v + 1)}
            />
          )}

          {activeTab === 'apps' && (
            <AppsView
              mode={mode}
              apps={apps}
              isLoadingApps={appsLoading}
              appsError={appsError}
              onRetryApps={() => setAppsReloadTick((v) => v + 1)}
              onOpenEvent={handleOpenEvent}
            />
          )}

          {activeTab === 'items' && (
            <ItemsView
              mode={mode}
              sources={health?.sources ?? []}
              onOpenEvent={handleOpenEvent}
            />
          )}

          {activeTab === 'health' && (
            <HealthView
              health={health}
              isLoading={healthLoading}
              error={healthError}
              onRetry={() => setHealthReloadTick((v) => v + 1)}
            />
          )}

          {activeTab === 'lark' && (
            <LarkPreviewView mode={mode} events={events} onNotify={pushToast} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Điều hướng di động"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--color-border-subtle)] bg-[var(--color-bg-surface)] pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="grid grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className="btn-interactive flex w-full flex-col items-center gap-0.5 py-2 text-[11px] font-medium"
                  style={{
                    color: active ? 'var(--color-accent-text)' : 'var(--color-text-muted)',
                  }}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  <span>{item.shortLabel}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <EventDetailDrawer
        eventId={selectedEventId}
        detail={eventDetail}
        isLoading={detailLoading}
        error={detailError}
        isMutating={isMutatingEvent}
        onClose={handleCloseDrawer}
        onRetry={() => {
          if (selectedEventId) void loadEventDetail(selectedEventId);
        }}
        onPatch={handlePatchEvent}
      />

      <ToastRegion toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

export default App;
