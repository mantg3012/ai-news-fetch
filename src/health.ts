import type { SourceHealthRow } from './db/repo';
import type { Env } from './env';

export interface HealthReport {
  status: 'ok' | 'degraded';
  checkedAt: string;
  sources: SourceHealthRow[];
}

/**
 * Record source collection success/failure and trigger Lark health alerts when degraded.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Health check):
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
 * Build the live health report returned by `GET /health`.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 7 - Endpoint `GET /health`): Query D1 `sources` table.
 */
export async function getHealthReport(_env: Env): Promise<HealthReport> {
  throw new Error('Not implemented');
}
