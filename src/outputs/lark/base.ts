import type { Env } from '../../env';

export interface BaseSyncResult {
  recordId: string;
  created: boolean;
}

/**
 * Synchronize a policy event row to Lark Base (Phase 3).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 3: Vận hành - Lark Base):
 * - Upsert one record per event with status, affected apps, deadline, and assignee columns.
 */
export async function syncEventToLarkBase(_eventId: string, _env: Env): Promise<BaseSyncResult> {
  throw new Error('Not implemented');
}
