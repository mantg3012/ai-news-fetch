import { logJson } from '../api/http';
import { getSnapshots, replaceSnapshots, type SnapshotSectionInput } from '../db/ingestRepo';
import { fetchText, type FetchTextOptions } from '../ingest/fetchText';
import { decodeEntities } from './text';
import type { CollectOptions, CollectResult, Collector, Env, RawItem, SourceConfig } from './types';

const IGNORED_SELECTOR = 'nav, footer, script, style, aside';
const HEADING_TAG_RE = /^h[1-6]$/i;
const HEADING_CANDIDATE_SELECTOR = 'td, th, strong, b';
const SIMPLE_TAG_SELECTOR = /^[a-z][a-z0-9]*$/;
const FALLBACK_HEADING_MAX_CHARS = 80;
const textEncoder = new TextEncoder();

export interface Section {
  key: string;
  heading: string;
  anchor?: string;
  text: string;
  contentHash: string;
}

interface RawSection {
  headingParts: string[];
  textParts: string[];
  anchor?: string;
  isHeadingTag: boolean;
  inHeading: boolean;
  headingLocked: boolean;
  candidateDepth: number;
}

function cleanText(parts: string[]): string {
  return decodeEntities(parts.join('')).replace(/\s+/g, ' ').trim();
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Extracts content sections from `html` inside `selector`, split by `sectionBy`,
 * using the Workers built-in `HTMLRewriter`.
 */
export async function extractSections(
  html: string,
  selector: string,
  sectionBy: string,
): Promise<Section[]> {
  const rawSections: RawSection[] = [];
  let scopeDepth = 0;
  let dropDepth = 0;
  let currentSection: RawSection | null = null;

  const finishCurrentSection = (): void => {
    if (currentSection !== null) {
      rawSections.push(currentSection);
      currentSection = null;
    }
  };

  const rewriter = new HTMLRewriter()
    .on(selector, {
      element(el) {
        scopeDepth += 1;
        el.onEndTag(() => {
          scopeDepth = Math.max(0, scopeDepth - 1);
          if (scopeDepth === 0) {
            finishCurrentSection();
          }
        });
      },
    })
    .on(IGNORED_SELECTOR, {
      element(el) {
        dropDepth += 1;
        el.onEndTag(() => {
          dropDepth = Math.max(0, dropDepth - 1);
        });
      },
    })
    .on(sectionBy, {
      element(el) {
        if (scopeDepth === 0 || dropDepth > 0) {
          return;
        }
        finishCurrentSection();

        const isHeadingTag = HEADING_TAG_RE.test(el.tagName);
        const rawId = el.getAttribute('id')?.trim();
        const section: RawSection = {
          headingParts: [],
          textParts: [],
          ...(rawId ? { anchor: rawId } : {}),
          isHeadingTag,
          inHeading: isHeadingTag,
          headingLocked: false,
          candidateDepth: 0,
        };
        currentSection = section;

        el.onEndTag(() => {
          if (currentSection !== section) {
            return;
          }
          if (section.isHeadingTag) {
            section.inHeading = false;
            section.textParts.push(' ');
          } else {
            finishCurrentSection();
          }
        });
      },
    })
    .on(HEADING_CANDIDATE_SELECTOR, {
      element(el) {
        if (scopeDepth === 0 || dropDepth > 0 || currentSection === null) {
          return;
        }
        const section = currentSection;
        if (section.isHeadingTag || section.headingLocked) {
          return;
        }

        if (section.candidateDepth === 0) {
          section.headingParts = [];
        }
        section.candidateDepth += 1;

        el.onEndTag(() => {
          if (currentSection !== section) {
            return;
          }
          section.candidateDepth = Math.max(0, section.candidateDepth - 1);
          if (section.candidateDepth === 0 && !section.headingLocked) {
            if (cleanText(section.headingParts).length > 0) {
              section.headingLocked = true;
            } else {
              section.headingParts = [];
            }
          }
        });
      },
    })
    .on('*', {
      element() {
        if (scopeDepth === 0 || dropDepth > 0 || currentSection === null) {
          return;
        }
        currentSection.textParts.push(' ');
        if (currentSection.inHeading || currentSection.candidateDepth > 0) {
          currentSection.headingParts.push(' ');
        }
      },
    })
    .onDocument({
      text(chunk) {
        if (
          scopeDepth === 0 ||
          dropDepth > 0 ||
          currentSection === null ||
          chunk.text.length === 0
        ) {
          return;
        }
        currentSection.textParts.push(chunk.text);
        if (currentSection.inHeading || currentSection.candidateDepth > 0) {
          currentSection.headingParts.push(chunk.text);
        }
      },
    });

  const transformed = rewriter.transform(new Response(html));
  await transformed.arrayBuffer();
  finishCurrentSection();

  const sections: Section[] = [];
  const keyCounts = new Map<string, number>();

  for (const raw of rawSections) {
    const text = cleanText(raw.textParts);
    if (text.length === 0) {
      continue;
    }

    const extractedHeading = cleanText(raw.headingParts);
    const heading =
      extractedHeading.length > 0 ? extractedHeading : text.slice(0, FALLBACK_HEADING_MAX_CHARS);
    const [baseKey, contentHash] = await Promise.all([sha256Hex(heading), sha256Hex(text)]);
    const occurrence = (keyCounts.get(baseKey) ?? 0) + 1;
    keyCounts.set(baseKey, occurrence);

    const key = occurrence === 1 ? baseKey : `${baseKey}#${occurrence}`;
    sections.push({
      key,
      heading,
      ...(raw.anchor !== undefined ? { anchor: raw.anchor } : {}),
      text,
      contentHash,
    });
  }

  return sections;
}

/**
 * Pure section-level diff between previous D1 snapshots and current extracted sections.
 * First run (`previous.size === 0`) emits no items and no removals.
 */
export function diffSections(
  source: SourceConfig,
  previous: Map<string, { contentHash: string; text: string }>,
  current: Section[],
): { items: RawItem[]; removed: string[] } {
  if (previous.size === 0) {
    return { items: [], removed: [] };
  }

  const items: RawItem[] = [];
  const currentKeys = new Set<string>();

  for (const section of current) {
    currentKeys.add(section.key);
    const prev = previous.get(section.key);
    const url = section.anchor ? `${source.url}#${section.anchor}` : source.url;

    if (prev === undefined) {
      items.push({
        sourceId: source.id,
        url,
        title: section.heading,
        body: section.text,
      });
    } else if (prev.contentHash !== section.contentHash) {
      items.push({
        sourceId: source.id,
        url,
        title: section.heading,
        body: section.text,
        diffBefore: prev.text,
      });
    }
  }

  const removed: string[] = [];
  for (const key of previous.keys()) {
    if (!currentKeys.has(key)) {
      removed.push(key);
    }
  }

  return { items, removed };
}

function sliceHtmlByMarkers(html: string, markers?: FetchTextOptions): string {
  if (!markers?.start || !markers.end) {
    return html;
  }
  const startIdx = html.indexOf(markers.start);
  if (startIdx === -1) {
    return html;
  }
  const endIdx = html.indexOf(markers.end, startIdx + markers.start.length);
  if (endIdx === -1) {
    return html;
  }
  return html.slice(startIdx, endIdx + markers.end.length);
}

/**
 * HTML section-level diff collector.
 * Fetches configured HTML region (or uses trusted pre-fetched HTML when provided),
 * extracts sections, guards against broken pages, diffs against D1 snapshots,
 * and defers snapshot persistence to `commit()`.
 */
export class HtmlDiffCollector implements Collector {
  async collect(source: SourceConfig, env: Env, options?: CollectOptions): Promise<CollectResult> {
    if (source.kind !== 'html_diff') {
      throw new Error(
        `HtmlDiffCollector requires source.kind === "html_diff", got "${source.kind}" for source "${source.id}"`,
      );
    }

    const markers: FetchTextOptions | undefined = SIMPLE_TAG_SELECTOR.test(source.selector)
      ? { start: `<${source.selector}`, end: `</${source.selector}>` }
      : undefined;

    const html =
      options?.prefetchedBody !== undefined
        ? sliceHtmlByMarkers(options.prefetchedBody, markers)
        : await fetchText(source.url, markers);
    const [sections, previous] = await Promise.all([
      extractSections(html, source.selector, source.section_by),
      getSnapshots(env.DB, source.id),
    ]);

    if (sections.length === 0 || (previous.size > 0 && sections.length < previous.size * 0.5)) {
      throw new Error(
        `HTML diff parse guard failed for ${source.id}: extracted ${sections.length} sections (previous: ${previous.size})`,
      );
    }

    const { items, removed } = diffSections(source, previous, sections);

    if (removed.length > 0) {
      logJson({
        level: 'info',
        sourceId: source.id,
        step: 'html_diff',
        msg: `Removed ${removed.length} section(s): ${removed.join(', ')}`,
      });
    }

    const snapshotInputs: SnapshotSectionInput[] = sections.map((section) => ({
      sectionKey: section.key,
      contentHash: section.contentHash,
      text: section.text,
    }));

    // Unchanged page: skip rewriting every section (D1 writes are the main CPU cost per run).
    const changed = previous.size === 0 || items.length > 0 || removed.length > 0;
    return changed
      ? {
          items,
          commit: () =>
            replaceSnapshots(env.DB, source.id, snapshotInputs, new Date().toISOString()),
        }
      : { items };
  }
}

export const htmlDiffCollector: Collector = new HtmlDiffCollector();
