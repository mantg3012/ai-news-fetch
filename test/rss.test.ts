import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseFeed, RssCollector, rssCollector, trimFeed } from '../src/collectors/rss';
import { getSourcesConfig } from '../src/config';
import type { RssSourceConfig } from '../src/config';
import androidBlogXml from './fixtures/rss/android_dev_blog.xml?raw';
import appleDevNewsXml from './fixtures/rss/apple_dev_news.xml?raw';

const HTML_TAG_RE = /<\/?[a-z][^>]*>/i;

function createStreamingResponse(
  text: string,
  chunkSize = 16 * 1024,
): { response: Response; getBytesPulled: () => number; totalBytes: number } {
  const encoded = new TextEncoder().encode(text);
  let offset = 0;
  let bytesPulled = 0;

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= encoded.byteLength) {
        controller.close();
        return;
      }
      const chunk = encoded.slice(offset, offset + chunkSize);
      offset += chunk.byteLength;
      bytesPulled += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });

  return {
    response: new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    }),
    getBytesPulled: () => bytesPulled,
    totalBytes: encoded.byteLength,
  };
}

function getRssSource(id: string): RssSourceConfig {
  const source = getSourcesConfig().find((s) => s.id === id);
  if (source === undefined || source.kind !== 'rss') {
    throw new Error(`Expected rss source "${id}" in config/sources.yaml`);
  }
  return source;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('parseFeed', () => {
  it('parses Atom fixture (android_dev_blog.xml), applies 30-day filter, and cleans HTML', () => {
    const newestDate = new Date('2026-12-04T00:00:00.000Z');
    const items = parseFeed(androidBlogXml, 'android_dev_blog', newestDate);

    // 20 total entries in fixture; 14 are within 30 days of 2026-12-04T00:00:00.000Z (6 older filtered out)
    const allItems = parseFeed(
      androidBlogXml,
      'android_dev_blog',
      new Date('2026-10-19T00:00:00.000Z'),
    );
    expect(allItems).toHaveLength(20);
    expect(items).toHaveLength(14);

    const first = items[0];
    expect(first).toEqual({
      sourceId: 'android_dev_blog',
      url: 'https://developer.android.com/blog/posts/the-first-beta-of-android-18',
      title: 'The first beta of Android 18',
      body: "Today we're releasing the first beta of Android 18, continuing our work to build a platform that prioritizes privacy, security, and refined performance. This build kicks off our biweekly Android 18 Beta release cycle, running in parallel with the conclusion of the Android 17 QPR3 Beta program.",
      author: 'Matthew McCullough',
      publishedAt: '2026-12-04T00:00:00.000Z',
    });

    // Multi-author entry and whitespace-trimmed author
    expect(items[2]?.author).toBe('Dohyun Kim');
    expect(items[8]?.author).toBe('Phalene Gowling, Rejane França');

    for (const item of items) {
      expect(HTML_TAG_RE.test(item.body)).toBe(false);
    }
  });

  it('parses RSS 2.0 fixture (apple_dev_news.xml), filters out exact older entries, and strips HTML', () => {
    const newestDate = new Date('2026-12-03T14:00:05.000Z');
    const allItems = parseFeed(
      appleDevNewsXml,
      'apple_dev_news',
      new Date('2020-01-01T00:00:00.000Z'),
    );
    expect(allItems).toHaveLength(146);

    const items = parseFeed(appleDevNewsXml, 'apple_dev_news', newestDate);
    // 8 items within 30 days; 138 older entries removed
    expect(items).toHaveLength(8);
    expect(allItems.length - items.length).toBe(138);

    const first = items[0];
    expect(first).toEqual({
      sourceId: 'apple_dev_news',
      url: 'https://developer.apple.com/news/?id=asa-winners-2026',
      title: 'App Store Award winners announced',
      body: 'UPDATE Join us in celebrating the outstanding work of these developers from around the world. Meet the winners',
      publishedAt: '2026-12-03T14:00:05.000Z',
    });
    expect(first !== undefined && 'author' in first).toBe(false);

    for (const item of items) {
      expect(HTML_TAG_RE.test(item.body)).toBe(false);
      expect(item.body.length).toBeGreaterThan(0);
    }
  });

  it('handles single-item RSS and single-entry Atom feeds', () => {
    const now = new Date('2026-12-07T00:00:00.000Z');
    const singleRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel>
          <title>Single RSS</title>
          <item>
            <title>&lt;b&gt;Policy Update&lt;/b&gt;</title>
            <link>https://example.com/rss-1</link>
            <description><![CDATA[<p>Body text &amp; details.</p>]]></description>
            <dc:creator>Play Policy Team</dc:creator>
            <pubDate>Mon, 07 Dec 2026 00:00:00 GMT</pubDate>
          </item>
        </channel>
      </rss>`;

    const rssItems = parseFeed(singleRss, 'single_rss', now);
    expect(rssItems).toEqual([
      {
        sourceId: 'single_rss',
        url: 'https://example.com/rss-1',
        title: 'Policy Update',
        body: 'Body text & details.',
        author: 'Play Policy Team',
        publishedAt: '2026-12-07T00:00:00.000Z',
      },
    ]);

    const singleAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Single Atom</title>
        <entry>
          <title type="html">Atom &amp; Update</title>
          <link rel="self" href="https://example.com/atom-self"/>
          <link rel="alternate" href="https://example.com/atom-1"/>
          <content type="html">&lt;div&gt;Full content&lt;/div&gt;</content>
          <summary>Short summary</summary>
          <updated>2026-12-06T12:00:00Z</updated>
        </entry>
      </feed>`;

    const atomItems = parseFeed(singleAtom, 'single_atom', now);
    expect(atomItems).toEqual([
      {
        sourceId: 'single_atom',
        url: 'https://example.com/atom-1',
        title: 'Atom & Update',
        body: 'Full content',
        publishedAt: '2026-12-06T12:00:00.000Z',
      },
    ]);
    expect(atomItems[0] !== undefined && 'author' in atomItems[0]).toBe(false);
  });

  it('skips entries without url and keeps entries without a valid date', () => {
    const now = new Date('2026-12-07T00:00:00.000Z');
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <item>
            <title>Missing Link</title>
            <description>Should be skipped</description>
            <pubDate>Mon, 07 Dec 2026 00:00:00 GMT</pubDate>
          </item>
          <item>
            <title></title>
            <link>https://example.com/no-date</link>
            <description>Undated policy notice</description>
          </item>
          <item>
            <title>Invalid Date</title>
            <link>https://example.com/bad-date</link>
            <description>Bad date still kept</description>
            <pubDate>not-a-real-date</pubDate>
          </item>
        </channel>
      </rss>`;

    const items = parseFeed(xml, 'edge_feed', now);
    expect(items).toEqual([
      {
        sourceId: 'edge_feed',
        url: 'https://example.com/no-date',
        title: null,
        body: 'Undated policy notice',
      },
      {
        sourceId: 'edge_feed',
        url: 'https://example.com/bad-date',
        title: 'Invalid Date',
        body: 'Bad date still kept',
      },
    ]);
    expect(items[0] !== undefined && 'publishedAt' in items[0]).toBe(false);
    expect(items[1] !== undefined && 'publishedAt' in items[1]).toBe(false);
  });
});

describe('trimFeed', () => {
  it('trims first 64 KB of apple_dev_news.xml so it parses validly with intact items (< 146)', () => {
    const first64Kb = new TextDecoder().decode(
      new TextEncoder().encode(appleDevNewsXml).slice(0, 64 * 1024),
    );
    expect(first64Kb.includes('</rss>')).toBe(false);

    const trimmed = trimFeed(first64Kb);
    expect(trimmed.endsWith('</item></channel></rss>')).toBe(true);

    const allTrimmedItems = parseFeed(
      trimmed,
      'apple_dev_news',
      new Date('2020-01-01T00:00:00.000Z'),
    );
    expect(allTrimmedItems.length).toBeGreaterThan(0);
    expect(allTrimmedItems.length).toBeLessThan(146);

    const fullItems = parseFeed(
      appleDevNewsXml,
      'apple_dev_news',
      new Date('2020-01-01T00:00:00.000Z'),
    );
    expect(allTrimmedItems).toEqual(fullItems.slice(0, allTrimmedItems.length));

    for (const item of allTrimmedItems) {
      expect(item.url).toMatch(/^https:\/\/developer\.apple\.com\//);
      expect(item.title).toBeTruthy();
      expect(item.body.length).toBeGreaterThan(0);
      expect(item.publishedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it('trims truncated Atom feeds after the last </entry> and leaves complete feeds untouched', () => {
    const cutPoint =
      androidBlogXml.indexOf('</entry>', androidBlogXml.indexOf('</entry>') + 1) + 40;
    const truncated = androidBlogXml.slice(0, cutPoint);
    expect(truncated.includes('</feed>')).toBe(false);

    const trimmed = trimFeed(truncated);
    expect(trimmed.endsWith('</entry></feed>')).toBe(true);

    const items = parseFeed(trimmed, 'android_dev_blog', new Date('2026-12-04T00:00:00.000Z'));
    expect(items).toHaveLength(2);

    expect(trimFeed(androidBlogXml)).toBe(androidBlogXml);
    expect(trimFeed(appleDevNewsXml)).toBe(appleDevNewsXml);
  });
});

describe('RssCollector', () => {
  it('collects streaming apple_dev_news fixture under 128 KB cap and matches parseFeed', async () => {
    const fixedNow = new Date('2026-12-03T14:00:05.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixedNow);

    const source = getRssSource('apple_dev_news');
    const streamed = createStreamingResponse(appleDevNewsXml, 16 * 1024);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(streamed.response);

    const result = await rssCollector.collect(source, env);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.commit).toBeUndefined();
    expect(streamed.getBytesPulled()).toBeLessThan(streamed.totalBytes);
    expect(result.items).toEqual(parseFeed(appleDevNewsXml, source.id, fixedNow));
  });

  it('collects streaming android_dev_blog fixture and matches parseFeed', async () => {
    const fixedNow = new Date('2026-12-04T00:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixedNow);

    const source = getRssSource('android_dev_blog');
    const streamed = createStreamingResponse(androidBlogXml, 4 * 1024);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(streamed.response);

    const collector = new RssCollector();
    const result = await collector.collect(source, env);

    expect(result.commit).toBeUndefined();
    expect(result.items).toEqual(parseFeed(androidBlogXml, source.id, fixedNow));
  });

  it('throws when given a non-rss source kind', async () => {
    const nonRssSource = getSourcesConfig().find((s) => s.kind !== 'rss');
    if (nonRssSource === undefined) {
      throw new Error('Expected at least one non-rss source in config/sources.yaml');
    }

    await expect(rssCollector.collect(nonRssSource, env)).rejects.toThrow(/rss/i);
  });
});
