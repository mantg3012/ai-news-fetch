import { z } from 'zod';
import { fetchText, type FetchTextOptions } from '../ingest/fetchText';
import { decodeEntities, htmlToText } from './text';
import type { CollectOptions, CollectResult, Collector, Env, RawItem, SourceConfig } from './types';

const MAX_FORUM_THREADS = 30;
const FORUM_HTML_MAX_BYTES = 512 * 1024;
const JSON_API_MAX_BYTES = 256 * 1024;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SIMPLE_TAG_SELECTOR = /^[a-z][a-z0-9]*$/;
const IGNORED_SELECTOR = 'nav, footer, script, style, aside';

const hnAlgoliaHitSchema = z.object({
  objectID: z.string().min(1),
  title: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  story_text: z.string().nullable().optional(),
  author: z.string().nullable().optional(),
  created_at: z.string().nullable().optional(),
  points: z.number().nullable().optional(),
  num_comments: z.number().nullable().optional(),
});

const hnAlgoliaResponseSchema = z.object({
  hits: z.array(hnAlgoliaHitSchema),
});

const stackExchangeOwnerSchema = z.object({
  display_name: z.string().nullable().optional(),
});

const stackExchangeQuestionSchema = z.object({
  question_id: z.number().int().positive(),
  title: z.string().min(1),
  link: z.string().url(),
  body: z.string().nullable().optional(),
  tags: z.array(z.string()).optional(),
  creation_date: z.number().int().positive().nullable().optional(),
  score: z.number().nullable().optional(),
  answer_count: z.number().nullable().optional(),
  owner: stackExchangeOwnerSchema.nullable().optional(),
});

const stackExchangeResponseSchema = z.object({
  items: z.array(stackExchangeQuestionSchema),
});

function cleanText(raw: string): string {
  return decodeEntities(raw).replace(/\s+/g, ' ').trim();
}

function resolveAbsoluteUrl(href: string, baseUrl: string): string | null {
  const trimmed = href.trim();
  if (trimmed.length === 0 || trimmed.startsWith('#') || trimmed.startsWith('javascript:')) {
    return null;
  }
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return null;
  }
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

function parseIsoDate(raw: string | null | undefined): Date | null {
  if (!raw) {
    return null;
  }
  const parsed = new Date(raw.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Parses Hacker News Algolia Search API (`hn.algolia.com/api/v1/search_by_date`) JSON into `RawItem[]`.
 */
export function parseHnAlgoliaJson(
  jsonText: string,
  source: Pick<SourceConfig, 'id' | 'url'>,
  now: Date = new Date(),
): RawItem[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (error: unknown) {
    throw new Error(
      `Invalid Hacker News Algolia JSON for ${source.id}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const parsed = hnAlgoliaResponseSchema.parse(raw);
  const cutoffMs = now.getTime() - MAX_AGE_MS;
  const items: RawItem[] = [];
  const seenUrls = new Set<string>();

  for (const hit of parsed.hits) {
    if (items.length >= MAX_FORUM_THREADS) {
      break;
    }

    const title = hit.title ? cleanText(hit.title) : '';
    if (title.length === 0) {
      continue;
    }

    const publishedDate = parseIsoDate(hit.created_at);
    if (publishedDate !== null && publishedDate.getTime() < cutoffMs) {
      continue;
    }

    const discussionUrl = `https://news.ycombinator.com/item?id=${encodeURIComponent(hit.objectID)}`;
    if (seenUrls.has(discussionUrl)) {
      continue;
    }
    seenUrls.add(discussionUrl);

    const storyBody = hit.story_text ? htmlToText(hit.story_text) : '';
    const linkedUrl = hit.url?.trim();
    const metaSuffix = `Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments)`;

    let body: string;
    if (storyBody.length > 0) {
      body = linkedUrl ? `${storyBody} — Link: ${linkedUrl}` : storyBody;
    } else if (linkedUrl) {
      body = `${title} — Source: ${linkedUrl} — ${metaSuffix}`;
    } else {
      body = `${title} — ${metaSuffix}`;
    }

    const author = hit.author?.trim();
    const item: RawItem = {
      sourceId: source.id,
      url: discussionUrl,
      title,
      body,
      ...(author ? { author } : {}),
      ...(publishedDate !== null ? { publishedAt: publishedDate.toISOString() } : {}),
    };
    items.push(item);
  }

  return items;
}

/**
 * Parses Stack Exchange API v2.3 (`/2.3/questions`) JSON into `RawItem[]`.
 * Works with or without `filter=withbody` (decodes HTML entities and strips HTML tags).
 */
export function parseStackExchangeJson(
  jsonText: string,
  source: Pick<SourceConfig, 'id' | 'url'>,
  now: Date = new Date(),
): RawItem[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (error: unknown) {
    throw new Error(
      `Invalid Stack Exchange JSON for ${source.id}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const parsed = stackExchangeResponseSchema.parse(raw);
  const cutoffMs = now.getTime() - MAX_AGE_MS;
  const items: RawItem[] = [];
  const seenUrls = new Set<string>();

  for (const question of parsed.items) {
    if (items.length >= MAX_FORUM_THREADS) {
      break;
    }

    const title = cleanText(question.title);
    if (title.length === 0) {
      continue;
    }

    const publishedDate =
      typeof question.creation_date === 'number' ? new Date(question.creation_date * 1_000) : null;
    if (publishedDate !== null && publishedDate.getTime() < cutoffMs) {
      continue;
    }

    const url = question.link.trim();
    if (url.length === 0 || seenUrls.has(url)) {
      continue;
    }
    seenUrls.add(url);

    const cleanedTags = (question.tags ?? [])
      .map((tag) => cleanText(tag))
      .filter((tag) => tag.length > 0);
    const tagPrefix = cleanedTags.length > 0 ? `[${cleanedTags.join(', ')}] ` : '';
    const cleanedBody = question.body ? htmlToText(question.body) : '';
    const metaSuffix = `Stack Overflow (score=${question.score ?? 0}, answers=${question.answer_count ?? 0})`;
    const body =
      cleanedBody.length > 0
        ? `${tagPrefix}${cleanedBody}`
        : `${tagPrefix}${title} — ${metaSuffix}`;

    const rawAuthor = question.owner?.display_name ? cleanText(question.owner.display_name) : '';
    const item: RawItem = {
      sourceId: source.id,
      url,
      title,
      body,
      ...(rawAuthor.length > 0 ? { author: rawAuthor } : {}),
      ...(publishedDate !== null ? { publishedAt: publishedDate.toISOString() } : {}),
    };
    items.push(item);
  }

  return items;
}

/**
 * Parses Apple Developer Forums tag listing HTML (`developer.apple.com/forums/tags/...`)
 * using Workers built-in `HTMLRewriter`.
 */
export async function parseAppleForumsHtml(
  html: string,
  source: Pick<SourceConfig, 'id' | 'url'>,
): Promise<RawItem[]> {
  interface AppleThreadDraft {
    href: string | null;
    titleParts: string[];
    underlineTitleParts: string[];
    excerptParts: string[];
  }

  const drafts: AppleThreadDraft[] = [];
  let current: AppleThreadDraft | null = null;
  let dropDepth = 0;
  let inTitleLink = false;
  let inUnderline = false;
  let excerptDepth = 0;

  const finishCurrent = (): void => {
    if (current !== null) {
      drafts.push(current);
      current = null;
      inTitleLink = false;
      inUnderline = false;
      excerptDepth = 0;
    }
  };

  const rewriter = new HTMLRewriter()
    .on(IGNORED_SELECTOR, {
      element(el) {
        dropDepth += 1;
        el.onEndTag(() => {
          dropDepth = Math.max(0, dropDepth - 1);
        });
      },
    })
    .on('article.article-entry', {
      element(el) {
        if (dropDepth > 0) {
          return;
        }
        finishCurrent();
        const draft: AppleThreadDraft = {
          href: null,
          titleParts: [],
          underlineTitleParts: [],
          excerptParts: [],
        };
        current = draft;
        el.onEndTag(() => {
          if (current === draft) {
            finishCurrent();
          }
        });
      },
    })
    .on('article.article-entry a.post-title', {
      element(el) {
        if (dropDepth > 0 || current === null) {
          return;
        }
        const href = el.getAttribute('href');
        if (href && current.href === null) {
          current.href = href;
        }
        inTitleLink = true;
        el.onEndTag(() => {
          inTitleLink = false;
        });
      },
    })
    .on('article.article-entry a.post-title span.underline', {
      element(el) {
        if (dropDepth > 0 || current === null) {
          return;
        }
        inUnderline = true;
        el.onEndTag(() => {
          inUnderline = false;
        });
      },
    })
    .on('article.article-entry div.excerpt', {
      element(el) {
        if (dropDepth > 0 || current === null) {
          return;
        }
        excerptDepth += 1;
        el.onEndTag(() => {
          excerptDepth = Math.max(0, excerptDepth - 1);
        });
      },
    })
    .on('article.article-entry div.excerpt *', {
      element() {
        if (dropDepth === 0 && current !== null && excerptDepth > 0) {
          current.excerptParts.push(' ');
        }
      },
    })
    .onDocument({
      text(chunk) {
        if (dropDepth > 0 || current === null || chunk.text.length === 0) {
          return;
        }
        if (inUnderline) {
          current.underlineTitleParts.push(chunk.text);
        }
        if (inTitleLink) {
          current.titleParts.push(chunk.text);
        }
        if (excerptDepth > 0) {
          current.excerptParts.push(chunk.text);
        }
      },
    });

  await rewriter.transform(new Response(html)).arrayBuffer();
  finishCurrent();

  const items: RawItem[] = [];
  const seenUrls = new Set<string>();

  for (const draft of drafts) {
    if (items.length >= MAX_FORUM_THREADS) {
      break;
    }
    if (!draft.href) {
      continue;
    }
    const url = resolveAbsoluteUrl(draft.href, source.url);
    if (!url || seenUrls.has(url)) {
      continue;
    }

    const underlineTitle = cleanText(draft.underlineTitleParts.join(''));
    const fallbackTitle = cleanText(draft.titleParts.join(''));
    const title = underlineTitle.length > 0 ? underlineTitle : fallbackTitle;
    if (title.length === 0) {
      continue;
    }

    const excerpt = cleanText(draft.excerptParts.join(''));
    seenUrls.add(url);
    items.push({
      sourceId: source.id,
      url,
      title,
      body: excerpt.length > 0 ? excerpt : title,
    });
  }

  return items;
}

/**
 * Parses Google Play Developer Community thread listing HTML
 * (`support.google.com/googleplay/android-developer/threads`) using built-in `HTMLRewriter`.
 */
export async function parsePlayCommunityHtml(
  html: string,
  source: Pick<SourceConfig, 'id' | 'url'>,
): Promise<RawItem[]> {
  interface PlayThreadDraft {
    href: string | null;
    attrTitle: string | null;
    titleParts: string[];
    snippetAttr: string | null;
    snippetParts: string[];
  }

  const drafts: PlayThreadDraft[] = [];
  let current: PlayThreadDraft | null = null;
  let dropDepth = 0;
  let inTitle = false;
  let inSnippet = false;

  const finishCurrent = (): void => {
    if (current !== null) {
      drafts.push(current);
      current = null;
      inTitle = false;
      inSnippet = false;
    }
  };

  const rewriter = new HTMLRewriter()
    .on(IGNORED_SELECTOR, {
      element(el) {
        dropDepth += 1;
        el.onEndTag(() => {
          dropDepth = Math.max(0, dropDepth - 1);
        });
      },
    })
    .on('a.thread-list-thread', {
      element(el) {
        if (dropDepth > 0) {
          return;
        }
        finishCurrent();
        const draft: PlayThreadDraft = {
          href: el.getAttribute('href'),
          attrTitle: el.getAttribute('title'),
          titleParts: [],
          snippetAttr: null,
          snippetParts: [],
        };
        current = draft;
        el.onEndTag(() => {
          if (current === draft) {
            finishCurrent();
          }
        });
      },
    })
    .on('a.thread-list-thread .thread-list-thread__title', {
      element(el) {
        if (dropDepth > 0 || current === null) {
          return;
        }
        inTitle = true;
        el.onEndTag(() => {
          inTitle = false;
        });
      },
    })
    .on('a.thread-list-thread .thread-list-thread__snippet', {
      element(el) {
        if (dropDepth > 0 || current === null) {
          return;
        }
        const attr = el.getAttribute('title');
        if (attr && attr.trim().length > 0) {
          current.snippetAttr = attr;
        }
        inSnippet = true;
        el.onEndTag(() => {
          inSnippet = false;
        });
      },
    })
    .onDocument({
      text(chunk) {
        if (dropDepth > 0 || current === null || chunk.text.length === 0) {
          return;
        }
        if (inTitle) {
          current.titleParts.push(chunk.text);
        }
        if (inSnippet) {
          current.snippetParts.push(chunk.text);
        }
      },
    });

  await rewriter.transform(new Response(html)).arrayBuffer();
  finishCurrent();

  const items: RawItem[] = [];
  const seenUrls = new Set<string>();

  for (const draft of drafts) {
    if (items.length >= MAX_FORUM_THREADS) {
      break;
    }
    if (!draft.href) {
      continue;
    }
    const url = resolveAbsoluteUrl(draft.href, source.url);
    if (!url || seenUrls.has(url)) {
      continue;
    }

    const title = cleanText(draft.titleParts.join('')) || cleanText(draft.attrTitle ?? '');
    if (title.length === 0) {
      continue;
    }

    const fullSnippet = cleanText(draft.snippetAttr ?? '');
    const inlineSnippet = cleanText(draft.snippetParts.join(''));
    const body =
      fullSnippet.length > 0 ? fullSnippet : inlineSnippet.length > 0 ? inlineSnippet : title;

    seenUrls.add(url);
    items.push({
      sourceId: source.id,
      url,
      title,
      body,
    });
  }

  return items;
}

/**
 * Generic fallback HTML forum thread link extractor using built-in `HTMLRewriter`.
 */
export async function parseGenericForumHtml(
  html: string,
  source: Pick<SourceConfig, 'id' | 'url'> & { selector?: string },
): Promise<RawItem[]> {
  interface GenericLinkDraft {
    href: string | null;
    textParts: string[];
  }

  const scopeSelector = source.selector ?? 'main';
  const drafts: GenericLinkDraft[] = [];
  let scopeDepth = 0;
  let dropDepth = 0;
  let current: GenericLinkDraft | null = null;

  const rewriter = new HTMLRewriter()
    .on(scopeSelector, {
      element(el) {
        scopeDepth += 1;
        el.onEndTag(() => {
          scopeDepth = Math.max(0, scopeDepth - 1);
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
    .on('a[href]', {
      element(el) {
        if (scopeDepth === 0 || dropDepth > 0) {
          return;
        }
        const draft: GenericLinkDraft = {
          href: el.getAttribute('href'),
          textParts: [],
        };
        current = draft;
        el.onEndTag(() => {
          if (current === draft) {
            drafts.push(draft);
            current = null;
          }
        });
      },
    })
    .onDocument({
      text(chunk) {
        if (scopeDepth > 0 && dropDepth === 0 && current !== null && chunk.text.length > 0) {
          current.textParts.push(chunk.text);
        }
      },
    });

  await rewriter.transform(new Response(html)).arrayBuffer();

  const items: RawItem[] = [];
  const seenUrls = new Set<string>();
  for (const draft of drafts) {
    if (items.length >= MAX_FORUM_THREADS) {
      break;
    }
    if (!draft.href) {
      continue;
    }
    const url = resolveAbsoluteUrl(draft.href, source.url);
    const title = cleanText(draft.textParts.join(''));
    if (!url || title.length < 15 || seenUrls.has(url)) {
      continue;
    }
    seenUrls.add(url);
    items.push({
      sourceId: source.id,
      url,
      title,
      body: title,
    });
  }

  return items;
}

/**
 * Community forum & discussion collector (Phase 2):
 * - Hacker News Algolia Search API (`hn.algolia.com`)
 * - Stack Exchange API v2.3 (`api.stackexchange.com`)
 * - Apple Developer Forums (`developer.apple.com/forums/...`)
 * - Google Play Developer Community (`support.google.com/googleplay/android-developer/threads`)
 * - Generic HTML forum fallback via `HTMLRewriter`
 */
export class ForumCollector implements Collector {
  async collect(source: SourceConfig, _env: Env, options?: CollectOptions): Promise<CollectResult> {
    if (source.kind !== 'forum') {
      throw new Error(`ForumCollector only supports kind "forum", got "${source.kind}"`);
    }

    const parsedUrl = new URL(source.url);
    const host = parsedUrl.hostname.toLowerCase();

    if (host === 'hn.algolia.com') {
      const jsonText =
        options?.prefetchedBody !== undefined
          ? options.prefetchedBody
          : await fetchText(source.url, { maxBytes: JSON_API_MAX_BYTES });
      return { items: parseHnAlgoliaJson(jsonText, source, new Date()) };
    }

    if (host === 'api.stackexchange.com') {
      const jsonText =
        options?.prefetchedBody !== undefined
          ? options.prefetchedBody
          : await fetchText(source.url, { maxBytes: JSON_API_MAX_BYTES });
      return { items: parseStackExchangeJson(jsonText, source, new Date()) };
    }

    const selector = source.selector ?? (host === 'support.google.com' ? 'article' : 'main');
    const markers: FetchTextOptions | undefined = SIMPLE_TAG_SELECTOR.test(selector)
      ? { start: `<${selector}`, end: `</${selector}>`, maxBytes: FORUM_HTML_MAX_BYTES }
      : { maxBytes: FORUM_HTML_MAX_BYTES };

    const html =
      options?.prefetchedBody !== undefined
        ? sliceHtmlByMarkers(options.prefetchedBody, markers)
        : await fetchText(source.url, markers);

    let items: RawItem[];
    if (host === 'developer.apple.com' && parsedUrl.pathname.startsWith('/forums')) {
      items = await parseAppleForumsHtml(html, source);
    } else if (host === 'support.google.com') {
      items = await parsePlayCommunityHtml(html, source);
    } else {
      items = await parseGenericForumHtml(html, { ...source, selector });
    }

    if (items.length === 0) {
      throw new Error(`Forum parse guard failed for ${source.id}: extracted 0 threads`);
    }

    return { items };
  }
}

export const forumCollector: Collector = new ForumCollector();
