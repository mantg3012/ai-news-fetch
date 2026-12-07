import { describe, expect, it } from 'vitest';
import {
  getKeywordsConfig,
  getSourcesConfig,
  loadConfig,
  parseKeywordsConfig,
  parseSourcesConfig,
} from '../src/config';

describe('config loader and Zod validation', () => {
  it('loads and validates bundled config/sources.yaml and config/keywords.yaml', () => {
    const config = loadConfig();

    expect(config.sources).toHaveLength(6);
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
    ]);

    for (const source of config.sources) {
      expect(source.trust).toBe('official');
      expect(source.enabled).toBe(true);
    }

    const htmlDiffSources = config.sources.filter((source) => source.kind === 'html_diff');
    expect(htmlDiffSources).toHaveLength(4);
    for (const source of htmlDiffSources) {
      expect(source.selector.length).toBeGreaterThan(0);
      expect(source.section_by.length).toBeGreaterThan(0);
      expect(source.render_js).toBe(false);
    }

    expect(config.keywords.include).toContain('policy');
    expect(config.keywords.include).toContain('privacy manifest');
    expect(config.keywords.include).toHaveLength(17);
    expect(config.keywords.exclude).toEqual(['job', 'hiring']);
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
