import type { Collector, Env, RawItem, SourceConfig } from './types';

/**
 * HTML section-level diff collector.
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 6 - Collector `html_diff` & Section 7 - Phase 0):
 * - Fetch HTML (or use Browser Rendering when `render_js: true`) with explicit bot User-Agent.
 * - Extract `selector` region, strip nav/footer/script/style/aside, split by `section_by`.
 * - Compare section hashes against D1 `snapshots` (new -> RawItem, changed -> RawItem with `diffBefore`,
 *   removed -> log only; first run stores snapshot without creating items; guard against >50% section drop).
 */
export class HtmlDiffCollector implements Collector {
  async collect(_source: SourceConfig, _env: Env): Promise<RawItem[]> {
    throw new Error('Not implemented');
  }
}

export const htmlDiffCollector: Collector = new HtmlDiffCollector();
