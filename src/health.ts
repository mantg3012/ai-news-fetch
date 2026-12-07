import type { HealthResponse } from './contracts';
import { mapSourceRowToHealthDto, RadarRepository } from './db/repo';
import type { Env } from './env';

export type HealthReport = HealthResponse;

const SERVICE_NAME = 'store-policy-radar';
const DEGRADED_FAILURE_THRESHOLD = 3;

/**
 * Record source collection success/failure and trigger Lark health alerts when degraded.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Health check): Owned by Crawler / Phase 0 alerts.
 * - On success: reset `consecutive_failures = 0`, set `last_success_at`.
 * - On failure: increment `consecutive_failures`, store `last_error_at` and `last_error`.
 * - Alert to `LARK_CHAT_ID_ALERT` when `consecutive_failures >= 3` or no success for 48h
 *   (rate-limited to max 1 alert per source per day via `alerts` table).
 */
export async function recordSourceRunResult(
  _sourceId: string,
  _result: { ok: true } | { ok: false; error: string },
  _env: Env,
): Promise<void> {
  throw new Error('Not implemented');
}

/**
 * Build the live health report returned by `GET /health` and `GET /api/health`.
 */
export async function getHealthReport(env: Env, now: Date = new Date()): Promise<HealthResponse> {
  const repo = new RadarRepository(env.DB);
  const rows = await repo.listSourceHealth();
  const sources = rows.map(mapSourceRowToHealthDto);
  const isDegraded = sources.some(
    (source) => source.enabled && source.consecutiveFailures >= DEGRADED_FAILURE_THRESHOLD,
  );

  return {
    status: isDegraded ? 'degraded' : 'ok',
    service: SERVICE_NAME,
    checkedAt: now.toISOString(),
    sources,
  };
}
