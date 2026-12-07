import type { Env } from '../env';
import type { ExtractedPolicy } from './extract';
import type { NormalizedItem } from './normalize';

export interface ClusterMatch {
  eventId: string | null;
  isNewEvent: boolean;
}

/**
 * Semantic event clustering via Cloudflare Vectorize (Phase 2).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 8 - Phase 2: Cluster):
 * - Match embeddings in Vectorize within the same platform and a 14-day time window.
 * - Attach to existing event or create a new event and update independent `corroboration` count.
 */
export async function clusterItem(
  _item: NormalizedItem,
  _extracted: ExtractedPolicy,
  _env: Env,
): Promise<ClusterMatch> {
  throw new Error('Not implemented');
}
