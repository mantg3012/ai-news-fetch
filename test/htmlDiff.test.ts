import { env } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  diffSections,
  extractSections,
  htmlDiffCollector,
  type Section,
} from '../src/collectors/htmlDiff';
import { getSourcesConfig, type HtmlDiffSourceConfig, type SourceConfig } from '../src/config';
import { getSnapshots } from '../src/db/ingestRepo';
import migrationSql from '../src/db/migrations/0001_init.sql?raw';
import androidPlayPoliciesHtml from './fixtures/html/android_play_policies.html?raw';
import androidPlayPoliciesModifiedHtml from './fixtures/html/android_play_policies.modified.html?raw';
import appleReviewGuidelinesHtml from './fixtures/html/apple_review_guidelines.html?raw';
import appleReviewGuidelinesModifiedHtml from './fixtures/html/apple_review_guidelines.modified.html?raw';
import appleUpcomingRequirementsHtml from './fixtures/html/apple_upcoming_requirements.html?raw';
import appleUpcomingRequirementsModifiedHtml from './fixtures/html/apple_upcoming_requirements.modified.html?raw';
import playConsoleAnnouncementsHtml from './fixtures/html/play_console_announcements.html?raw';
import playConsoleAnnouncementsModifiedHtml from './fixtures/html/play_console_announcements.modified.html?raw';
import playPolicyDeadlinesHtml from './fixtures/html/play_policy_deadlines.html?raw';
import playPolicyDeadlinesModifiedHtml from './fixtures/html/play_policy_deadlines.modified.html?raw';

interface FixtureSpec {
  sourceId: string;
  originalHtml: string;
  modifiedHtml: string;
  expectedCount: number;
  addedHeading: string;
  modifiedHeading: string;
  deletedHeading: string;
  addedAnchor?: string;
  modifiedAnchor?: string;
}

const FIXTURE_SPECS: FixtureSpec[] = [
  {
    sourceId: 'play_policy_deadlines',
    originalHtml: playPolicyDeadlinesHtml,
    modifiedHtml: playPolicyDeadlinesModifiedHtml,
    expectedCount: 14,
    addedHeading: '2027-06-15',
    modifiedHeading: '2027-04-14',
    deletedHeading: '2026-09-30',
  },
  {
    sourceId: 'play_console_announcements',
    originalHtml: playConsoleAnnouncementsHtml,
    modifiedHtml: playConsoleAnnouncementsModifiedHtml,
    expectedCount: 59,
    addedHeading: 'Policy announcement: December 7, 2026',
    modifiedHeading: 'Policy announcement: October 29, 2026',
    deletedHeading: 'Policy announcement: July 15, 2026',
    addedAnchor: 'title-19999999',
    modifiedAnchor: 'title-18100766',
  },
  {
    sourceId: 'android_play_policies',
    originalHtml: androidPlayPoliciesHtml,
    modifiedHtml: androidPlayPoliciesModifiedHtml,
    expectedCount: 5,
    addedHeading: 'Comply with December 2026 policy updates',
    modifiedHeading: 'Upcoming Android and Google Play deadlines',
    deletedHeading: 'Comply with July 2026 policy updates',
    addedAnchor: 'comply-with-december-2026-policy-updates',
    modifiedAnchor: 'upcoming-android-and-google-play-deadlines',
  },
  {
    sourceId: 'apple_review_guidelines',
    originalHtml: appleReviewGuidelinesHtml,
    modifiedHtml: appleReviewGuidelinesModifiedHtml,
    expectedCount: 49,
    addedHeading: '1.8 AI Safety and Content Disclosures',
    modifiedHeading: '1.6 Data Security',
    deletedHeading: '1.7 Reporting Criminal Activity',
    addedAnchor: 'ai-safety-and-content-disclosures',
    modifiedAnchor: 'data-security',
  },
  {
    sourceId: 'apple_upcoming_requirements',
    originalHtml: appleUpcomingRequirementsHtml,
    modifiedHtml: appleUpcomingRequirementsModifiedHtml,
    expectedCount: 31,
    addedHeading: 'Privacy Manifest and SDK Signature Updates',
    modifiedHeading: 'SDK minimum requirements',
    deletedHeading: 'Age Rating Updates',
  },
];

function getHtmlDiffSource(sourceId: string): HtmlDiffSourceConfig {
  const source = getSourcesConfig().find(
    (candidate): candidate is HtmlDiffSourceConfig =>
      candidate.kind === 'html_diff' && candidate.id === sourceId,
  );
  if (source === undefined) {
    throw new Error(`Missing html_diff source in config/sources.yaml: ${sourceId}`);
  }
  return source;
}

async function applyMigration(db: D1Database, sql: string): Promise<void> {
  const statements = sql
    .replace(/--[^\r\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

  for (const statement of statements) {
    await db.prepare(statement).run();
  }
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function mockHtmlFetch(html: string): void {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(html, {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }),
  );
}

describe('extractSections', () => {
  it.each(FIXTURE_SPECS)(
    'extracts expected section count and clean headings from $sourceId fixture',
    async (spec) => {
      const source = getHtmlDiffSource(spec.sourceId);
      const sections = await extractSections(spec.originalHtml, source.selector, source.section_by);

      expect(sections.length).toBeGreaterThan(0);
      expect(sections).toHaveLength(spec.expectedCount);

      const keys = new Set<string>();
      for (const section of sections) {
        expect(section.heading.length).toBeGreaterThan(0);
        expect(section.heading).not.toMatch(/<[^>]+>/);
        expect(section.text.length).toBeGreaterThan(0);
        expect(section.text).not.toMatch(/<[^>]+>/);
        expect(section.contentHash).toMatch(/^[0-9a-f]{64}$/);
        expect(keys.has(section.key)).toBe(false);
        keys.add(section.key);
      }
    },
  );

  it('assigns #2, #3 key suffixes when headings repeat on the same page', async () => {
    const html = `
      <main>
        <h2>APNs Certificate Update</h2><p>First update details.</p>
        <h2>Other Requirement</h2><p>Middle section.</p>
        <h2>APNs Certificate Update</h2><p>Second update details.</p>
        <h2>APNs Certificate Update</h2><p>Third update details.</p>
      </main>
    `;

    const sections = await extractSections(html, 'main', 'h2');
    expect(sections).toHaveLength(4);

    const first = sections[0];
    const third = sections[2];
    const fourth = sections[3];
    expect(first).toBeDefined();
    expect(third).toBeDefined();
    expect(fourth).toBeDefined();
    if (!first || !third || !fourth) {
      throw new Error('Expected duplicate heading sections');
    }

    expect(first.key).toMatch(/^[0-9a-f]{64}$/);
    expect(third.key).toBe(`${first.key}#2`);
    expect(fourth.key).toBe(`${first.key}#3`);
    expect(first.contentHash).not.toBe(third.contentHash);

    // Verify real fixture duplicate headings (`APNs Certificate Update` in apple_upcoming_requirements)
    const appleSource = getHtmlDiffSource('apple_upcoming_requirements');
    const appleSections = await extractSections(
      appleUpcomingRequirementsHtml,
      appleSource.selector,
      appleSource.section_by,
    );
    const apnsSections = appleSections.filter((s) => s.heading === 'APNs Certificate Update');
    expect(apnsSections).toHaveLength(2);
    expect(apnsSections[1]?.key).toBe(`${apnsSections[0]?.key}#2`);
  });

  it('drops nav/footer/script/style/aside, ignores pre-section text, decodes entities, and separates child elements', async () => {
    const html = `
      <html>
        <body>
          <article>
            <p>Intro text before first heading should be ignored.</p>
            <h2 id="sec-1">Privacy &amp; Safety</h2>
            <p>First paragraph</p><p>Second&nbsp;paragraph</p>
            <nav><h2>Nav Heading</h2><p>Nav link</p></nav>
            <script>const secret = "drop me";</script>
            <style>.hidden { display: none; }</style>
            <aside><p>Sidebar promo</p></aside>
            <footer><p>Footer copyright</p></footer>
            <p>Final&#39;s note</p>
            <h2 id="empty-sec"></h2>
          </article>
          <p>Outside article</p>
        </body>
      </html>
    `;

    const sections = await extractSections(html, 'article', 'h2');
    expect(sections).toHaveLength(1);
    expect(sections[0]?.heading).toBe('Privacy & Safety');
    expect(sections[0]?.anchor).toBe('sec-1');
    expect(sections[0]?.text).toBe(
      "Privacy & Safety First paragraph Second paragraph Final's note",
    );
  });

  it('extracts apple_review_guidelines li[data-sidenav] with 49 sections and "1.1 Objectionable Content" heading', async () => {
    const source = getHtmlDiffSource('apple_review_guidelines');
    const sections = await extractSections(
      appleReviewGuidelinesHtml,
      source.selector,
      source.section_by,
    );

    expect(sections).toHaveLength(49);
    expect(sections.some((section) => section.heading === '1.1 Objectionable Content')).toBe(true);
    const maxLen = Math.max(...sections.map((section) => section.text.length));
    expect(maxLen).toBeLessThanOrEqual(8000);
  });

  it('derives heading from first non-empty td/th/strong/b for non-h1..h6 sections and falls back to first 80 chars', async () => {
    const longPlainBody =
      'Apps without any bold or table cell heading still produce a deterministic fallback heading exceeding eighty characters in length.';
    const html = `
      <main>
        <ul>
          <li data-sidenav="1.1" id="rule-1"><span id="1.1"></span><strong>Title</strong> body text with <strong>later bold</strong> kept in body</li>
          <li data-sidenav="1.2" id="rule-2"><strong>   </strong><b>Second Title</b> extra details</li>
          <li data-sidenav="1.3" id="rule-3"><p>${longPlainBody}</p></li>
        </ul>
      </main>
    `;

    const sections = await extractSections(html, 'main', 'li[data-sidenav]');
    expect(sections).toHaveLength(3);

    expect(sections[0]?.heading).toBe('Title');
    expect(sections[0]?.anchor).toBe('rule-1');
    expect(sections[0]?.text).toBe('Title body text with later bold kept in body');

    expect(sections[1]?.heading).toBe('Second Title');
    expect(sections[1]?.anchor).toBe('rule-2');
    expect(sections[1]?.text).toBe('Second Title extra details');

    expect(sections[2]?.heading).toBe(longPlainBody.slice(0, 80));
    expect(sections[2]?.heading).toHaveLength(80);
    expect(sections[2]?.text).toBe(longPlainBody);
  });
});

describe('diffSections', () => {
  it('returns empty items and removed on first run', () => {
    const source = getHtmlDiffSource('apple_review_guidelines');
    const current: Section[] = [
      { key: 'k1', heading: 'Intro', anchor: 'intro', text: 'Intro body', contentHash: 'h1' },
    ];
    expect(diffSections(source, new Map(), current)).toEqual({ items: [], removed: [] });
  });

  it('emits added, modified with diffBefore, and removed keys', () => {
    const source = getHtmlDiffSource('apple_review_guidelines');
    const previous = new Map([
      ['k-same', { contentHash: 'h-same', text: 'Unchanged' }],
      ['k-mod', { contentHash: 'h-old', text: 'Old text' }],
      ['k-del', { contentHash: 'h-del', text: 'Removed text' }],
    ]);
    const current: Section[] = [
      { key: 'k-same', heading: 'Same', anchor: 'same', text: 'Unchanged', contentHash: 'h-same' },
      { key: 'k-mod', heading: 'Mod', anchor: 'mod', text: 'New text', contentHash: 'h-new' },
      { key: 'k-add', heading: 'Add', text: 'Added text', contentHash: 'h-add' },
    ];

    const diff = diffSections(source, previous, current);
    expect(diff.removed).toEqual(['k-del']);
    expect(diff.items).toEqual([
      {
        sourceId: source.id,
        url: `${source.url}#mod`,
        title: 'Mod',
        body: 'New text',
        diffBefore: 'Old text',
      },
      {
        sourceId: source.id,
        url: source.url,
        title: 'Add',
        body: 'Added text',
      },
    ]);
  });
});

describe('HtmlDiffCollector', () => {
  beforeAll(async () => {
    await applyMigration(env.DB, migrationSql);
  });

  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM items'),
      env.DB.prepare('DELETE FROM snapshots'),
      env.DB.prepare('DELETE FROM sources'),
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws if called with a non-html_diff source', async () => {
    const rssSource: SourceConfig | undefined = getSourcesConfig().find((s) => s.kind === 'rss');
    expect(rssSource).toBeDefined();
    if (!rssSource) {
      throw new Error('Expected an rss source in config/sources.yaml');
    }

    await expect(htmlDiffCollector.collect(rssSource, env)).rejects.toThrow(/html_diff/);
  });

  it.each(FIXTURE_SPECS)(
    'detects exact 1 added, 1 modified (with diffBefore), and 1 logged removal for $sourceId',
    async (spec) => {
      const source = getHtmlDiffSource(spec.sourceId);

      // Run 1: original fixture -> 0 items, commit persists snapshots
      mockHtmlFetch(spec.originalHtml);
      const run1 = await htmlDiffCollector.collect(source, env);
      expect(run1.items).toHaveLength(0);
      expect(run1.commit).toBeDefined();
      expect((await getSnapshots(env.DB, source.id)).size).toBe(0);

      await run1.commit?.();
      const afterRun1Snapshots = await getSnapshots(env.DB, source.id);
      expect(afterRun1Snapshots.size).toBe(spec.expectedCount);

      // Run 2: modified fixture -> exact 1 added + 1 modified + 1 removed logged as JSON
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      mockHtmlFetch(spec.modifiedHtml);
      const run2 = await htmlDiffCollector.collect(source, env);

      expect(run2.items).toHaveLength(2);
      const addedItems = run2.items.filter((item) => item.diffBefore === undefined);
      const modifiedItems = run2.items.filter((item) => item.diffBefore !== undefined);

      expect(addedItems).toHaveLength(1);
      expect(modifiedItems).toHaveLength(1);

      const added = addedItems[0];
      const modified = modifiedItems[0];
      expect(added?.sourceId).toBe(source.id);
      expect(added?.title).toBe(spec.addedHeading);
      expect(added?.url).toBe(spec.addedAnchor ? `${source.url}#${spec.addedAnchor}` : source.url);

      expect(modified?.sourceId).toBe(source.id);
      expect(modified?.title).toBe(spec.modifiedHeading);
      expect(modified?.url).toBe(
        spec.modifiedAnchor ? `${source.url}#${spec.modifiedAnchor}` : source.url,
      );
      expect(modified?.diffBefore).toBeDefined();
      expect(modified?.diffBefore).not.toBe(modified?.body);

      // Verify removed section was logged as single-line JSON via logJson
      const deletedKey = await sha256Hex(spec.deletedHeading);
      expect(afterRun1Snapshots.has(deletedKey)).toBe(true);

      const parsedLogs = logSpy.mock.calls
        .map((call) => String(call[0]))
        .map(
          (line) =>
            JSON.parse(line) as { level: string; sourceId: string; step: string; msg: string },
        );
      const removalLog = parsedLogs.find(
        (entry) => entry.sourceId === source.id && entry.step === 'html_diff',
      );
      expect(removalLog).toBeDefined();
      expect(removalLog?.level).toBe('info');
      expect(removalLog?.msg).toContain('Removed 1 section');
      expect(removalLog?.msg).toContain(deletedKey);

      // Commit updates snapshots; items table remains untouched by collector
      await run2.commit?.();
      const afterRun2Snapshots = await getSnapshots(env.DB, source.id);
      expect(afterRun2Snapshots.size).toBe(spec.expectedCount);
      expect(afterRun2Snapshots.has(deletedKey)).toBe(false);

      const itemCount = await env.DB.prepare('SELECT COUNT(*) AS count FROM items').first<{
        count: number;
      }>();
      expect(itemCount?.count).toBe(0);
    },
  );

  it('returns 0 items when running the original fixture twice consecutively (hash stability)', async () => {
    const source = getHtmlDiffSource('apple_upcoming_requirements');

    mockHtmlFetch(appleUpcomingRequirementsHtml);
    const run1 = await htmlDiffCollector.collect(source, env);
    expect(run1.items).toHaveLength(0);
    await run1.commit?.();

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    mockHtmlFetch(appleUpcomingRequirementsHtml);
    const run2 = await htmlDiffCollector.collect(source, env);
    expect(run2.items).toHaveLength(0);
    expect(run2.commit).toBeUndefined(); // unchanged page: no snapshot rewrite
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('throws with previous and current counts on >50% section drop and keeps old D1 snapshots intact', async () => {
    const source = getHtmlDiffSource('apple_review_guidelines');

    // Seed snapshots with all 49 sections
    mockHtmlFetch(appleReviewGuidelinesHtml);
    const run1 = await htmlDiffCollector.collect(source, env);
    await run1.commit?.();
    const originalSnapshots = await getSnapshots(env.DB, source.id);
    expect(originalSnapshots.size).toBe(49);

    // Truncated HTML with only 3 sections (< 50% of 49)
    const truncatedHtml = `
      <main id="main">
        <ul>
          <li data-sidenav="1.1" id="objectionable-content"><span id="1.1"></span><strong>1.1 Objectionable Content</strong><p>Truncated 1</p></li>
          <li data-sidenav="1.2" id="user-generated-content"><span id="1.2"></span><strong>1.2 User-Generated Content</strong><p>Truncated 2</p></li>
          <li data-sidenav="1.3" id="kids-category"><span id="1.3"></span><strong>1.3 Kids Category</strong><p>Truncated 3</p></li>
        </ul>
      </main>
    `;
    mockHtmlFetch(truncatedHtml);

    await expect(htmlDiffCollector.collect(source, env)).rejects.toThrow(/3.*49|49.*3/);

    const afterErrorSnapshots = await getSnapshots(env.DB, source.id);
    expect(afterErrorSnapshots.size).toBe(49);
    expect(afterErrorSnapshots).toEqual(originalSnapshots);
  });

  it('throws with counts when 0 sections are extracted and preserves existing snapshots', async () => {
    const source = getHtmlDiffSource('android_play_policies');

    // First run with 0 sections must also throw
    mockHtmlFetch('<article><p>No h3 headings at all</p></article>');
    await expect(htmlDiffCollector.collect(source, env)).rejects.toThrow(/0/);

    // Seed valid snapshots first
    mockHtmlFetch(androidPlayPoliciesHtml);
    const run1 = await htmlDiffCollector.collect(source, env);
    await run1.commit?.();
    expect((await getSnapshots(env.DB, source.id)).size).toBe(5);

    // Broken page with 0 sections throws mentioning 0 and 5, leaving snapshots intact
    mockHtmlFetch('<article><p>Maintenance page</p></article>');
    await expect(htmlDiffCollector.collect(source, env)).rejects.toThrow(/0.*5|5.*0/);
    expect((await getSnapshots(env.DB, source.id)).size).toBe(5);
  });

  it('fetches full page without markers when selector is not a simple tag name', async () => {
    const customSource: HtmlDiffSourceConfig = {
      id: 'custom_class_selector',
      name: 'Custom Class Selector Page',
      platform: 'android',
      trust: 'official',
      kind: 'html_diff',
      url: 'https://example.com/policies',
      schedule: '0 */12 * * *',
      enabled: true,
      selector: 'div.content',
      section_by: 'h2',
      render_js: false,
    };

    const html = `
      <html><body>
        <div class="sidebar"><h2>Ignore</h2><p>Sidebar</p></div>
        <div class="content"><h2 id="a">Policy A</h2><p>Details A</p></div>
      </body></html>
    `;
    mockHtmlFetch(html);

    const result = await htmlDiffCollector.collect(customSource, env);
    expect(result.items).toHaveLength(0);
    await result.commit?.();

    const snapshots = await getSnapshots(env.DB, customSource.id);
    expect(snapshots.size).toBe(1);
  });
});
