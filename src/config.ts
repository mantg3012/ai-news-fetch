import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import keywordsYaml from '../config/keywords.yaml';
import sourcesYaml from '../config/sources.yaml';

const cronExpressionSchema = z
  .string()
  .trim()
  .refine((value) => value.split(/\s+/).length === 5, {
    message: 'Schedule must be a valid 5-field cron expression',
  });

export const sourcePlatformSchema = z.enum(['android', 'ios', 'both']);
export const sourceTrustSchema = z.enum(['official', 'community', 'news']);
export const sourceKindSchema = z.enum(['rss', 'html_diff', 'reddit', 'forum']);

const baseSourceSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9_-]+$/, 'Source id must contain only lowercase letters, digits, _ or -'),
  name: z.string().min(1),
  platform: sourcePlatformSchema,
  trust: sourceTrustSchema,
  url: z.url(),
  schedule: cronExpressionSchema,
  enabled: z.boolean().default(true),
});

export const htmlDiffSourceSchema = baseSourceSchema.extend({
  kind: z.literal('html_diff'),
  selector: z.string().min(1),
  section_by: z.string().min(1),
  render_js: z.boolean().default(false),
});

export const rssSourceSchema = baseSourceSchema.extend({
  kind: z.literal('rss'),
});

export const redditSourceSchema = baseSourceSchema.extend({
  kind: z.literal('reddit'),
});

export const forumSourceSchema = baseSourceSchema.extend({
  kind: z.literal('forum'),
  selector: z.string().min(1).optional(),
  section_by: z.string().min(1).optional(),
  render_js: z.boolean().default(false),
});

export const sourceConfigSchema = z.discriminatedUnion('kind', [
  htmlDiffSourceSchema,
  rssSourceSchema,
  redditSourceSchema,
  forumSourceSchema,
]);

export const sourcesFileSchema = z
  .object({
    sources: z.array(sourceConfigSchema).min(1),
  })
  .superRefine((data, ctx) => {
    const seen = new Set<string>();
    for (const [index, source] of data.sources.entries()) {
      if (seen.has(source.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['sources', index, 'id'],
          message: `Duplicate source id: ${source.id}`,
        });
      }
      seen.add(source.id);
    }
  });

export const keywordsConfigSchema = z.object({
  include: z.array(z.string().min(1)).default([]),
  exclude: z.array(z.string().min(1)).default([]),
});

export type SourcePlatform = z.infer<typeof sourcePlatformSchema>;
export type SourceTrust = z.infer<typeof sourceTrustSchema>;
export type SourceKind = z.infer<typeof sourceKindSchema>;
export type HtmlDiffSourceConfig = z.infer<typeof htmlDiffSourceSchema>;
export type RssSourceConfig = z.infer<typeof rssSourceSchema>;
export type RedditSourceConfig = z.infer<typeof redditSourceSchema>;
export type ForumSourceConfig = z.infer<typeof forumSourceSchema>;
export type SourceConfig = z.infer<typeof sourceConfigSchema>;
export type KeywordsConfig = z.infer<typeof keywordsConfigSchema>;

export interface AppConfig {
  sources: SourceConfig[];
  keywords: KeywordsConfig;
}

export function parseSourcesConfig(rawYaml: string): SourceConfig[] {
  const parsed: unknown = parseYaml(rawYaml);
  return sourcesFileSchema.parse(parsed).sources;
}

export function parseKeywordsConfig(rawYaml: string): KeywordsConfig {
  const parsed: unknown = parseYaml(rawYaml);
  return keywordsConfigSchema.parse(parsed);
}

let cachedConfig: AppConfig | null = null;

/**
 * Loads and validates bundled YAML config files (`config/sources.yaml` and `config/keywords.yaml`).
 * Results are cached per isolate.
 */
export function loadConfig(): AppConfig {
  if (cachedConfig === null) {
    cachedConfig = {
      sources: parseSourcesConfig(sourcesYaml),
      keywords: parseKeywordsConfig(keywordsYaml),
    };
  }
  return cachedConfig;
}

export function getSourcesConfig(): SourceConfig[] {
  return loadConfig().sources;
}

export function getKeywordsConfig(): KeywordsConfig {
  return loadConfig().keywords;
}
