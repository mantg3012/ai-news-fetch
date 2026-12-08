import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchText } from '../src/ingest/fetchText';
import playPolicyDeadlinesHtml from './fixtures/html/play_policy_deadlines.html?raw';

interface TrackedStream {
  stream: ReadableStream<Uint8Array>;
  getBytesPulled: () => number;
  cancelSpy: ReturnType<typeof vi.fn>;
}

function createChunkedStream(chunks: Uint8Array[]): TrackedStream {
  let index = 0;
  let bytesPulled = 0;
  const cancelSpy = vi.fn();

  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[index];
      if (next === undefined) {
        controller.close();
        return;
      }
      index += 1;
      bytesPulled += next.byteLength;
      controller.enqueue(next);
    },
    cancel() {
      cancelSpy();
    },
  });

  return {
    stream,
    getBytesPulled: () => bytesPulled,
    cancelSpy,
  };
}

function sliceIntoChunks(
  text: string,
  chunkSize: number,
): { chunks: Uint8Array[]; totalBytes: number } {
  const encoded = new TextEncoder().encode(text);
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < encoded.byteLength; offset += chunkSize) {
    chunks.push(encoded.slice(offset, offset + chunkSize));
  }
  return { chunks, totalBytes: encoded.byteLength };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('fetchText', () => {
  it('streams play_policy_deadlines fixture in 16 KB chunks, extracts <article>...</article>, cancels early, and sends User-Agent', async () => {
    const { chunks, totalBytes } = sliceIntoChunks(playPolicyDeadlinesHtml, 16 * 1024);
    const tracked = createChunkedStream(chunks);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(tracked.stream, { status: 200 }));

    const result = await fetchText(
      'https://support.google.com/googleplay/android-developer/table/12921780',
      {
        start: '<article',
        end: '</article>',
        maxBytes: 600_000,
      },
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0] ?? [];
    const headers = new Headers(init?.headers);
    expect(headers.get('User-Agent')).toBe('StorePolicyRadarBot/0.1');
    expect(headers.get('Accept')).toContain('text/html');
    expect(headers.get('Accept-Language')).toBe('en-US,en;q=0.9');
    expect(init?.signal).toBeInstanceOf(AbortSignal);

    expect(result.startsWith('<article')).toBe(true);
    expect(result.endsWith('</article>')).toBe(true);
    expect(tracked.cancelSpy).toHaveBeenCalledTimes(1);
    expect(tracked.getBytesPulled()).toBeLessThan(totalBytes);
  });

  it('returns full text when no streaming options are provided', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('hello policy world', { status: 200 }));

    const result = await fetchText('https://example.com/feed.xml');
    expect(result).toBe('hello policy world');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retries on 503 and 429 with short Retry-After and succeeds on subsequent attempt', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } }),
      )
      .mockResolvedValueOnce(new Response('ok body', { status: 200 }));

    const result = await fetchText('https://example.com/retry', { retryDelayMs: 0 });
    expect(result).toBe('ok body');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('fails fast on HTTP 429 without Retry-After (or long Retry-After) to avoid hammering rate-limited hosts', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(
        new Response('rate limited', { status: 429, headers: { 'Retry-After': '120' } }),
      );

    await expect(
      fetchText('https://support.google.com/googleplay/android-developer/table/12921780', {
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/429/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    await expect(
      fetchText('https://support.google.com/googleplay/android-developer/announcements/13412212', {
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/Retry-After: 120/);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('retries HTTP 429 without Retry-After only when retryOn429 is explicitly true', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response('recovered', { status: 200 }));

    const result = await fetchText('https://example.com/retry-429', {
      retryDelayMs: 0,
      retryOn429: true,
    });
    expect(result).toBe('recovered');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('throws immediately on 404 with status code in message and does not retry', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not found', { status: 404 }));

    await expect(fetchText('https://example.com/missing', { retryDelayMs: 0 })).rejects.toThrow(
      /404/,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('throws without retrying when maxBytes is exceeded before markers are found', async () => {
    const encoder = new TextEncoder();
    const tracked = createChunkedStream([
      encoder.encode('x'.repeat(100)),
      encoder.encode('y'.repeat(100)),
      encoder.encode('<article>too late</article>'),
    ]);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(tracked.stream, { status: 200 }));

    await expect(
      fetchText('https://example.com/large', {
        start: '<article',
        end: '</article>',
        maxBytes: 150,
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/maxBytes|not found|150/i);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(tracked.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('returns partial text and cancels when only maxBytes is provided', async () => {
    const encoder = new TextEncoder();
    const tracked = createChunkedStream([
      encoder.encode('chunk-1-'),
      encoder.encode('chunk-2-'),
      encoder.encode('chunk-3-never-read'),
    ]);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(tracked.stream, { status: 200 }));

    const result = await fetchText('https://example.com/rss.xml', { maxBytes: 12 });
    expect(result).toBe('chunk-1-chunk-2-');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(tracked.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('finds start and end markers split across chunk boundaries', async () => {
    const encoder = new TextEncoder();
    const tracked = createChunkedStream([
      encoder.encode('prefix <art'),
      encoder.encode('icle id="a">body content </art'),
      encoder.encode('icle> trailing ignored'),
      encoder.encode('more trailing'),
    ]);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(tracked.stream, { status: 200 }),
    );

    const result = await fetchText('https://example.com/split', {
      start: '<article',
      end: '</article>',
    });

    expect(result).toBe('<article id="a">body content </article>');
    expect(tracked.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('retries on network error up to 2 times and throws after 3 failed attempts', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockRejectedValueOnce(new TypeError('network down'))
      .mockRejectedValueOnce(new TypeError('still down'));

    await expect(fetchText('https://example.com/flaky', { retryDelayMs: 0 })).rejects.toThrow(
      /still down/,
    );
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('checks markers in the current chunk before triggering maxBytes', async () => {
    const encoder = new TextEncoder();
    const tracked = createChunkedStream([
      encoder.encode('prefix <article>ok</article> suffix'),
      encoder.encode('extra chunk'),
    ]);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(tracked.stream, { status: 200 }),
    );

    const result = await fetchText('https://example.com/exact-boundary', {
      start: '<article',
      end: '</article>',
      maxBytes: 10,
    });

    expect(result).toBe('<article>ok</article>');
    expect(tracked.cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('throws without retrying when stream ends without finding requested markers', async () => {
    const encoder = new TextEncoder();
    const tracked = createChunkedStream([encoder.encode('<article>unclosed content')]);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(tracked.stream, { status: 200 }));

    await expect(
      fetchText('https://example.com/unclosed', {
        start: '<article',
        end: '</article>',
        retryDelayMs: 0,
      }),
    ).rejects.toThrow(/End marker not found/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
