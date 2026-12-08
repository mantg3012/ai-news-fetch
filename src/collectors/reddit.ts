import { z } from 'zod';
import { decodeEntities } from './text';
import type { CollectOptions, CollectResult, Collector, Env, RawItem, SourceConfig } from './types';

const REDDIT_USER_AGENT = 'StorePolicyRadarBot/0.1 (by /u/store-policy-radar)';
const REDDIT_TOKEN_URL = 'https://www.reddit.com/api/v1/access_token';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_REDDIT_POSTS = 25;

const redditTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().optional(),
  expires_in: z.number().optional(),
});

const redditPostDataSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  selftext: z.string().optional().default(''),
  permalink: z.string().min(1),
  url: z.string().optional(),
  author: z.string().optional(),
  created_utc: z.number().optional(),
  score: z.number().optional(),
  num_comments: z.number().optional(),
  link_flair_text: z.string().nullable().optional(),
  stickied: z.boolean().optional(),
});

const redditListingSchema = z.object({
  data: z.object({
    children: z.array(
      z.object({
        kind: z.string().optional(),
        data: redditPostDataSchema,
      }),
    ),
  }),
});

function cleanText(raw: string): string {
  return decodeEntities(raw).replace(/\s+/g, ' ').trim();
}

/**
 * Pure parser converting Reddit Data API Listing JSON into normalized collector `RawItem[]`.
 */
export function parseRedditListingJson(
  jsonText: string,
  source: Pick<SourceConfig, 'id'>,
  now: Date = new Date(),
): RawItem[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (error: unknown) {
    throw new Error(
      `Invalid Reddit listing JSON for ${source.id}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const parsed = redditListingSchema.parse(raw);
  const cutoffMs = now.getTime() - MAX_AGE_MS;
  const items: RawItem[] = [];
  const seenUrls = new Set<string>();

  for (const child of parsed.data.children) {
    if (items.length >= MAX_REDDIT_POSTS) {
      break;
    }

    const post = child.data;
    const publishedDate =
      typeof post.created_utc === 'number' && Number.isFinite(post.created_utc)
        ? new Date(post.created_utc * 1_000)
        : null;
    if (publishedDate !== null && publishedDate.getTime() < cutoffMs) {
      continue;
    }

    const permalinkUrl = post.permalink.startsWith('http')
      ? post.permalink
      : `https://www.reddit.com${post.permalink.startsWith('/') ? '' : '/'}${post.permalink}`;
    if (seenUrls.has(permalinkUrl)) {
      continue;
    }
    seenUrls.add(permalinkUrl);

    const title = cleanText(post.title);
    const selftext = cleanText(post.selftext);
    const flair = post.link_flair_text ? cleanText(post.link_flair_text) : '';
    const flairPrefix = flair.length > 0 ? `[${flair}] ` : '';

    let body: string;
    if (selftext.length > 0) {
      body = `${flairPrefix}${selftext}`;
    } else if (post.url && post.url.trim().length > 0 && post.url.trim() !== permalinkUrl) {
      body = `${flairPrefix}${title} — Link: ${post.url.trim()}`;
    } else {
      body = `${flairPrefix}${title}`;
    }

    const rawAuthor = post.author?.trim();
    const author =
      rawAuthor && rawAuthor !== '[deleted]' && rawAuthor !== '[removed]'
        ? `u/${rawAuthor}`
        : undefined;

    items.push({
      sourceId: source.id,
      url: permalinkUrl,
      title,
      body,
      ...(author !== undefined ? { author } : {}),
      ...(publishedDate !== null ? { publishedAt: publishedDate.toISOString() } : {}),
    });
  }

  return items;
}

async function fetchRedditAccessToken(clientId: string, clientSecret: string): Promise<string> {
  const credentials = btoa(`${clientId}:${clientSecret}`);
  const res = await fetch(REDDIT_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': REDDIT_USER_AGENT,
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Reddit OAuth token HTTP ${res.status}`);
  }

  const raw: unknown = await res.json();
  return redditTokenResponseSchema.parse(raw).access_token;
}

/**
 * Reddit community collector (Phase 2).
 * Authenticates via Reddit OAuth2 `client_credentials` (`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`)
 * and collects posts from configured `oauth.reddit.com` subreddit endpoints.
 */
export class RedditCollector implements Collector {
  async collect(source: SourceConfig, env: Env, options?: CollectOptions): Promise<CollectResult> {
    if (source.kind !== 'reddit') {
      throw new Error(`RedditCollector only supports kind "reddit", got "${source.kind}"`);
    }

    if (options?.prefetchedBody !== undefined) {
      return { items: parseRedditListingJson(options.prefetchedBody, source, new Date()) };
    }

    const clientId = env.REDDIT_CLIENT_ID?.trim();
    const clientSecret = env.REDDIT_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      throw new Error(
        `Reddit OAuth credentials (REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET) are not configured for ${source.id}`,
      );
    }

    const accessToken = await fetchRedditAccessToken(clientId, clientSecret);
    const res = await fetch(source.url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'User-Agent': REDDIT_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching Reddit feed ${source.url}`);
    }

    const jsonText = await res.text();
    return { items: parseRedditListingJson(jsonText, source, new Date()) };
  }
}

export const redditCollector: Collector = new RedditCollector();
