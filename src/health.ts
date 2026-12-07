import type { HealthResponse } from './contracts';
import { recordSourceFailure, recordSourceSuccess } from './db/ingestRepo';
import { mapSourceRowToHealthDto, RadarRepository } from './db/repo';
import type { Env } from './env';

export type HealthReport = HealthResponse;

const SERVICE_NAME = 'store-policy-radar';
const DEGRADED_FAILURE_THRESHOLD = 3;

/**
 * Record source collection success/failure in D1 `sources`.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Health check): Lark health alerts (outside Crawler):
 * - Alert to `LARK_CHAT_ID_ALERT` when `consecutive_failures >= 3` or no success for 48h
 *   (rate-limited to max 1 alert per source per day via `alerts` table).
 */
export async function recordSourceRunResult(
  sourceId: string,
  result: { ok: true } | { ok: false; error: string },
  env: Env,
): Promise<void> {
  const now = new Date().toISOString();
  if (result.ok) {
    await recordSourceSuccess(env.DB, sourceId, now);
  } else {
    await recordSourceFailure(env.DB, sourceId, result.error, now);
  }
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
