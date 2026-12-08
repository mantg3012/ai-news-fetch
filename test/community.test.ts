import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forumCollector,
  parseAppleForumsHtml,
  parseHnAlgoliaJson,
  parsePlayCommunityHtml,
  parseStackExchangeJson,
} from '../src/collectors/forum';
import { parseRedditListingJson, redditCollector } from '../src/collectors/reddit';
import { getSourcesConfig, type RedditSourceConfig } from '../src/config';
import type { Env } from '../src/env';

const APPLE_FORUMS_SAMPLE_HTML = `
<!DOCTYPE html>
<html>
  <body>
    <nav><a class="post-title" href="/forums/thread/000">Nav Noise</a></nav>
    <main>
      <article class="article-entry" role="row">
        <div class="article-summary">
          <div class="article-summary-title">
            <a class="post-title no-underline" href="/forums/thread/774960">
              <span class="action-icons pinned"></span>
              <span class="underline">Handling ITMS-91061: Missing privacy manifest</span>
            </a>
          </div>
          <div class="excerpt">
            Starting February 12, 2025, if a new app includes a privacy-impacting third-party SDK,
            the SDK must include a privacy manifest file.
          </div>
        </div>
      </article>
      <article class="article-entry" role="row">
        <div class="article-summary">
          <div class="article-summary-title">
            <a class="post-title no-underline" href="/forums/thread/857761">
              <span class="underline">Guideline 5.1.1 rejections after iOS SDK update</span>
            </a>
          </div>
          <div class="excerpt">Multiple teams are reporting automated Guideline 5.1.1 rejections.</div>
        </div>
      </article>
    </main>
  </body>
</html>
`;

const PLAY_COMMUNITY_SAMPLE_HTML = `
<!doctype html>
<html>
  <body>
    <article>
      <div class="thread-list-group">
        <a
          class="thread-list-thread"
          href="/googleplay/android-developer/thread/480502894/vpnservice-policy?hl=en"
          title="Does a local-only VpnService use require an Organization account?"
        >
          <span class="thread-list-thread__top-row">
            <span class="thread-list-thread__title">
              Does a local-only VpnService use require an Organization account?
            </span>
          </span>
          <span class="thread-list-thread__bottom-row">
            <span
              class="thread-list-thread__snippet"
              title="Full post body: Google Play policy says VpnService apps must declare usage in Play Console &amp; comply with organization requirements."
            >
              Truncated preview...
            </span>
          </span>
        </a>
        <a
          class="thread-list-thread"
          href="/googleplay/android-developer/thread/480502999/fgs-wave?hl=en"
          title="Sudden wave of FOREGROUND_SERVICE_MICROPHONE rejections"
        >
          <span class="thread-list-thread__title">
            Sudden wave of FOREGROUND_SERVICE_MICROPHONE rejections
          </span>
          <span class="thread-list-thread__snippet">
            Several audio apps rejected today with automated permission enforcement notice.
          </span>
        </a>
      </div>
    </article>
  </body>
</html>
`;

const HN_ALGOLIA_SAMPLE_JSON = JSON.stringify({
  hits: [
    {
      objectID: '49000001',
      title: 'Google Play enforcing new developer verification rules across SEA',
      url: 'https://example.com/play-verification',
      story_text: null,
      author: 'mobiledev',
      created_at: '2026-12-07T08:00:00.000Z',
      points: 142,
      num_comments: 67,
    },
    {
      objectID: '49000002',
      title: 'Ask HN: App Store rejection wave for PrivacyInfo.xcprivacy?',
      url: null,
      story_text: '<p>Anyone else seeing automated App Store rejections today?</p>',
      author: 'iosbuilder',
      created_at: '2026-12-06T12:00:00.000Z',
      points: 55,
      num_comments: 31,
    },
    {
      objectID: '40000000',
      title: 'Very old Google Play post from last year',
      url: 'https://example.com/old',
      story_text: null,
      author: 'olddev',
      created_at: '2025-01-01T00:00:00.000Z',
      points: 10,
      num_comments: 2,
    },
  ],
});

const STACK_EXCHANGE_SAMPLE_JSON = JSON.stringify({
  items: [
    {
      question_id: 80019935,
      title: 'Google Play Console rejected build &amp; flagged FOREGROUND_SERVICE_LOCATION',
      link: 'https://stackoverflow.com/questions/80019935/google-play-fgs-location',
      body: '<p>We submitted an update today and received an <strong>automated policy rejection</strong> for FOREGROUND_SERVICE_LOCATION.</p>',
      tags: ['android', 'google-play-console'],
      creation_date: Math.floor(Date.parse('2026-12-07T09:30:00.000Z') / 1000),
      score: 4,
      answer_count: 1,
      owner: { display_name: 'Hari &amp; Co' },
    },
    {
      question_id: 80019940,
      title: 'App Store Connect ITMS-91061 privacy manifest warning',
      link: 'https://stackoverflow.com/questions/80019940/itms-91061',
      body: null,
      tags: ['app-store-connect', 'ios'],
      creation_date: Math.floor(Date.parse('2026-12-06T15:00:00.000Z') / 1000),
      score: 2,
      answer_count: 0,
      owner: null,
    },
    {
      question_id: 70000001,
      title: 'Stale Stack Overflow question from last year',
      link: 'https://stackoverflow.com/questions/70000001/stale',
      body: '<p>Too old.</p>',
      tags: ['google-play-console'],
      creation_date: Math.floor(Date.parse('2025-01-15T00:00:00.000Z') / 1000),
      score: 1,
      answer_count: 0,
      owner: { display_name: 'old_dev' },
    },
  ],
});

const REDDIT_LISTING_SAMPLE_JSON = JSON.stringify({
  data: {
    children: [
      {
        kind: 't3',
        data: {
          id: 'abc123',
          title: 'Anyone else hit by Play Store FGS permission enforcement wave?',
          selftext: 'Our app was rejected overnight for FOREGROUND_SERVICE_MICROPHONE.',
          permalink: '/r/androiddev/comments/abc123/fgs_wave/',
          url: 'https://www.reddit.com/r/androiddev/comments/abc123/fgs_wave/',
          author: 'android_lead',
          created_utc: Math.floor(Date.parse('2026-12-07T10:00:00.000Z') / 1000),
          link_flair_text: 'Policy',
        },
      },
      {
        kind: 't3',
        data: {
          id: 'def456',
          title: 'Google Play updates Data safety account deletion enforcement',
          selftext: '',
          permalink: '/r/androiddev/comments/def456/data_safety/',
          url: 'https://developer.android.com/policy-blog',
          author: '[deleted]',
          created_utc: Math.floor(Date.parse('2026-12-06T10:00:00.000Z') / 1000),
          link_flair_text: null,
        },
      },
      {
        kind: 't3',
        data: {
          id: 'old999',
          title: 'Stale post older than 30 days',
          selftext: 'Should be filtered out.',
          permalink: '/r/androiddev/comments/old999/stale/',
          author: 'stale_user',
          created_utc: Math.floor(Date.parse('2025-05-01T00:00:00.000Z') / 1000),
        },
      },
    ],
  },
});

describe('Phase 2 community collectors (forum.ts & reddit.ts)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses Apple Developer Forums threads and strips nav noise', async () => {
    const source = getSourcesConfig().find((s) => s.id === 'forum_apple_app_review')!;
    const items = await parseAppleForumsHtml(APPLE_FORUMS_SAMPLE_HTML, source);

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      sourceId: 'forum_apple_app_review',
      url: 'https://developer.apple.com/forums/thread/774960',
      title: 'Handling ITMS-91061: Missing privacy manifest',
      body: 'Starting February 12, 2025, if a new app includes a privacy-impacting third-party SDK, the SDK must include a privacy manifest file.',
    });
    expect(items[1]?.url).toBe('https://developer.apple.com/forums/thread/857761');
  });

  it('parses Google Play Developer Community threads using full snippet title attribute', async () => {
    const source = getSourcesConfig().find((s) => s.id === 'forum_play_dev_community')!;
    const items = await parsePlayCommunityHtml(PLAY_COMMUNITY_SAMPLE_HTML, source);

    expect(items).toHaveLength(2);
    expect(items[0]?.url).toBe(
      'https://support.google.com/googleplay/android-developer/thread/480502894/vpnservice-policy?hl=en',
    );
    expect(items[0]?.title).toBe(
      'Does a local-only VpnService use require an Organization account?',
    );
    expect(items[0]?.body).toContain('Full post body: Google Play policy says VpnService');
    expect(items[0]?.body).toContain('& comply');
    expect(items[1]?.body).toContain('Several audio apps rejected today');
  });

  it('parses Hacker News Algolia JSON and filters items older than 30 days', () => {
    const source = getSourcesConfig().find((s) => s.id === 'forum_hn_google_play')!;
    const items = parseHnAlgoliaJson(
      HN_ALGOLIA_SAMPLE_JSON,
      source,
      new Date('2026-12-08T00:00:00.000Z'),
    );

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      sourceId: 'forum_hn_google_play',
      url: 'https://news.ycombinator.com/item?id=49000001',
      title: 'Google Play enforcing new developer verification rules across SEA',
      author: 'mobiledev',
      publishedAt: '2026-12-07T08:00:00.000Z',
    });
    expect(items[0]?.body).toContain('https://example.com/play-verification');
    expect(items[1]?.body).toBe('Anyone else seeing automated App Store rejections today?');
  });

  it('parses Stack Exchange API JSON (with and without body) and filters questions older than 30 days', async () => {
    const source = getSourcesConfig().find((s) => s.id === 'forum_so_play_console')!;
    const items = parseStackExchangeJson(
      STACK_EXCHANGE_SAMPLE_JSON,
      source,
      new Date('2026-12-08T00:00:00.000Z'),
    );

    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      sourceId: 'forum_so_play_console',
      url: 'https://stackoverflow.com/questions/80019935/google-play-fgs-location',
      title: 'Google Play Console rejected build & flagged FOREGROUND_SERVICE_LOCATION',
      body: '[android, google-play-console] We submitted an update today and received an automated policy rejection for FOREGROUND_SERVICE_LOCATION.',
      author: 'Hari & Co',
      publishedAt: '2026-12-07T09:30:00.000Z',
    });
    expect(items[1]?.author).toBeUndefined();
    expect(items[1]?.body).toContain('[app-store-connect, ios]');
    expect(items[1]?.body).toContain('Stack Overflow (score=2, answers=0)');

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
    try {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const collected = await forumCollector.collect(source, env, {
        prefetchedBody: STACK_EXCHANGE_SAMPLE_JSON,
      });
      expect(collected.items).toHaveLength(2);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ForumCollector supports pre-fetched push HTML without upstream fetch and guards 0 threads', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const source = getSourcesConfig().find((s) => s.id === 'forum_play_dev_community')!;

    const result = await forumCollector.collect(source, env, {
      prefetchedBody: PLAY_COMMUNITY_SAMPLE_HTML,
    });
    expect(result.items).toHaveLength(2);
    expect(fetchSpy).not.toHaveBeenCalled();

    await expect(
      forumCollector.collect(source, env, {
        prefetchedBody: '<article><p>Empty page</p></article>',
      }),
    ).rejects.toThrow(/parse guard failed/i);
  });

  it('parses Reddit Listing JSON and authenticates via OAuth2 client_credentials', async () => {
    const source: RedditSourceConfig = {
      id: 'reddit_androiddev',
      name: 'Reddit – r/androiddev',
      platform: 'android',
      trust: 'community',
      kind: 'reddit',
      url: 'https://oauth.reddit.com/r/androiddev/new?limit=25',
      schedule: '0 * * * *',
      enabled: false,
    };
    const parsed = parseRedditListingJson(
      REDDIT_LISTING_SAMPLE_JSON,
      source,
      new Date('2026-12-08T00:00:00.000Z'),
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      sourceId: 'reddit_androiddev',
      url: 'https://www.reddit.com/r/androiddev/comments/abc123/fgs_wave/',
      title: 'Anyone else hit by Play Store FGS permission enforcement wave?',
      body: '[Policy] Our app was rejected overnight for FOREGROUND_SERVICE_MICROPHONE.',
      author: 'u/android_lead',
      publishedAt: '2026-12-07T10:00:00.000Z',
    });
    expect(parsed[1]?.author).toBeUndefined();
    expect(parsed[1]?.body).toContain('https://developer.android.com/policy-blog');

    // Fails clearly when OAuth secrets are absent
    await expect(
      redditCollector.collect(source, {
        ...env,
        REDDIT_CLIENT_ID: undefined,
        REDDIT_CLIENT_SECRET: undefined,
      }),
    ).rejects.toThrow(/REDDIT_CLIENT_ID/);

    // Full OAuth token exchange + authorized listing fetch
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-08T00:00:00.000Z'));
    try {
      const calls: Array<{ url: string; auth: string | null }> = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        calls.push({ url, auth: headers.get('Authorization') });
        if (url === 'https://www.reddit.com/api/v1/access_token') {
          return new Response(JSON.stringify({ access_token: 'mock_reddit_token' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(REDDIT_LISTING_SAMPLE_JSON, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

      const redditEnv: Env = {
        ...env,
        REDDIT_CLIENT_ID: 'client_123',
        REDDIT_CLIENT_SECRET: 'secret_456',
      };
      const collected = await redditCollector.collect(source, redditEnv);
      expect(collected.items).toHaveLength(2);
      expect(calls).toHaveLength(2);
      expect(calls[0]?.auth).toMatch(/^Basic /);
      expect(calls[1]?.auth).toBe('Bearer mock_reddit_token');
    } finally {
      vi.useRealTimers();
    }
  });
});
