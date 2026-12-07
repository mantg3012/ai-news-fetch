import type { SourceConfig } from '../config';
import type { Env } from '../env';
import type { NormalizedItem } from '../pipeline/normalize';

export interface SourceHealthRow {
  id: string;
  name: string;
  platform: string;
  kind: string;
  trust: string;
  url: string;
  enabled: number;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  consecutive_failures: number;
}

export interface SnapshotRow {
  source_id: string;
  section_key: string;
  content_hash: string;
  text: string;
  fetched_at: string;
}

/**
 * D1 repository layer for sources, snapshots, items, events, apps, event_impacts, and alerts.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 5 - Database (D1) & Section 7 - Phase 0):
 * - Implement D1 queries for syncing `sources`, reading/writing `snapshots`, deduplicated `items`
 *   inserts, digest queries, health status updates, and `alerts` audit records.
 */
export class RadarRepository {
  constructor(private readonly _db: Env['DB']) {}

  async syncSources(_sources: SourceConfig[]): Promise<void> {
    void this._db;
    throw new Error('Not implemented');
  }

  async listSourceHealth(): Promise<SourceHealthRow[]> {
    void this._db;
    throw new Error('Not implemented');
  }

  async getSnapshots(_sourceId: string): Promise<SnapshotRow[]> {
    void this._db;
    throw new Error('Not implemented');
  }

  async upsertItem(_item: NormalizedItem, _markDigested?: boolean): Promise<boolean> {
    void this._db;
    throw new Error('Not implemented');
  }
}
