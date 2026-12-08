import { describe, expect, it } from 'vitest';
import wranglerToml from '../wrangler.toml?raw';
import {
  getKeywordsConfig,
  getSourcesConfig,
  loadConfig,
  parseKeywordsConfig,
  parseSourcesConfig,
} from '../src/config';

function extractWranglerCrons(toml: string): string[] {
  const lines = toml.split(/\r?\n/);
  let inTriggers = false;
  const triggerLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line.length === 0) {
      continue;
    }
    if (line.startsWith('[')) {
      inTriggers = line === '[triggers]';
      continue;
    }
    if (inTriggers) {
      triggerLines.push(line);
    }
  }

  const triggersBody = triggerLines.join('\n');
  const match = /\bcrons\s*=\s*\[([\s\S]*?)\]/.exec(triggersBody);
  if (!match?.[1]) {
    return [];
  }

  const crons: string[] = [];
  for (const itemMatch of match[1].matchAll(/["']([^"']+)["']/g)) {
    const cron = itemMatch[1];
    if (cron !== undefined) {
      crons.push(cron);
    }
  }
  return crons;
}

describe('config loader and Zod validation', () => {
  it('loads and validates bundled config/sources.yaml and config/keywords.yaml', () => {
    const config = loadConfig();

    expect(config.sources).toHaveLength(28);
    expect(getSourcesConfig()).toEqual(config.sources);
    expect(getKeywordsConfig()).toEqual(config.keywords);

    const ids = config.sources.map((source) => source.id);
    expect(ids).toEqual([
      'play_policy_deadlines',
      'play_console_announcements',
      'android_play_policies',
      'android_dev_blog',
      'apple_dev_news',
      'apple_review_guidelines',
      'apple_upcoming_requirements',
      'google_security_blog',
      'firebase_blog',
      'apple_newsroom',
      'news_9to5google',
      'news_9to5mac',
      'news_macrumors',
      'news_techcrunch_apps',
      'news_gnews_google_play',
      'news_gnews_app_store',
      'news_revenuecat',
      'news_appleinsider',
      'news_arstechnica',
      'news_github_fastlane',
      'forum_apple_app_review',
      'forum_play_dev_community',
      'forum_hn_google_play',
      'forum_hn_app_store',
      'forum_so_play_console',
      'forum_so_app_store_connect',
      'community_lobsters_ios',
      'community_lobsters_android',
    ]);

    const officialSources = config.sources.filter((source) => source.trust === 'official');
    const newsSources = config.sources.filter((source) => source.trust === 'news');
    const communitySources = config.sources.filter((source) => source.trust === 'community');
    expect(officialSources).toHaveLength(10);
    expect(newsSources).toHaveLength(10);
    expect(communitySources).toHaveLength(8);

    // All 28 sources are enabled (no gated Reddit entries)
    expect(config.sources.filter((source) => source.enabled)).toHaveLength(28);

    const htmlDiffSources = config.sources.filter((source) => source.kind === 'html_diff');
    expect(htmlDiffSources).toHaveLength(5);
    for (const source of htmlDiffSources) {
      expect(source.selector.length).toBeGreaterThan(0);
      expect(source.section_by.length).toBeGreaterThan(0);
      expect(source.render_js).toBe(false);
    }

    expect(config.keywords.include).toContain('policy');
    expect(config.keywords.include).toContain('privacy manifest');
    expect(config.keywords.include).toContain('requirement');
    expect(config.keywords.include).toContain('developer verification');
    expect(config.keywords.include).toContain('quality standard');
    expect(config.keywords.include).toContain('app review');
    expect(config.keywords.include).toContain('in-app purchase');
    expect(config.keywords.include).toHaveLength(22);
    expect(config.keywords.exclude).toEqual(['job', 'hiring']);
  });

  it('ensures every source schedule matches a cron trigger in wrangler.toml', () => {
    const crons = extractWranglerCrons(wranglerToml);
    expect(crons.length).toBeGreaterThan(0);

    const sources = getSourcesConfig();
    for (const source of sources) {
      expect(
        crons,
        `Source "${source.id}" schedule "${source.schedule}" must be in wrangler.toml`,
      ).toContain(source.schedule);
    }
  });

  it('rejects duplicate source ids', () => {
    const duplicateYaml = `
sources:
  - id: dup_source
    name: Source A
    platform: android
    trust: official
    kind: rss
    url: https://example.com/a.xml
    schedule: "0 * * * *"
  - id: dup_source
    name: Source B
    platform: ios
    trust: official
    kind: rss
    url: https://example.com/b.xml
    schedule: "0 * * * *"
`;

    expect(() => parseSourcesConfig(duplicateYaml)).toThrow(/Duplicate source id/);
  });

  it('rejects html_diff source missing required selector or section_by', () => {
    const missingSelectorYaml = `
sources:
  - id: broken_html
    name: Broken HTML Source
    platform: android
    trust: official
    kind: html_diff
    url: https://example.com/policy
    schedule: "0 */12 * * *"
`;

    expect(() => parseSourcesConfig(missingSelectorYaml)).toThrow();
  });

  it('rejects invalid URL or invalid cron expression', () => {
    const badScheduleYaml = `
sources:
  - id: bad_cron
    name: Bad Cron Source
    platform: android
    trust: official
    kind: rss
    url: https://example.com/feed.xml
    schedule: "every hour"
`;

    expect(() => parseSourcesConfig(badScheduleYaml)).toThrow(/5-field cron expression/);
  });

  it('validates keywords.yaml defaults when lists are omitted', () => {
    const minimalKeywords = parseKeywordsConfig('include:\n  - policy\n');
    expect(minimalKeywords).toEqual({
      include: ['policy'],
      exclude: [],
    });
  });
});
