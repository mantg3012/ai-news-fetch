const USER_AGENT = 'StorePolicyRadarBot/0.1';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1000;
const MAX_RETRY_AFTER_MS = 10_000;

export interface FetchTextOptions {
  start?: string;
  end?: string;
  maxBytes?: number;
  retryDelayMs?: number;
  /** Retry HTTP 429 even when Retry-After is absent (default false to avoid hammering rate-limited hosts). */
  retryOn429?: boolean;
}

class NonRetryableFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableFetchError';
  }
}

class RetryableFetchError extends Error {
  readonly retryAfterMs: number | null;

  constructor(message: string, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'RetryableFetchError';
    this.retryAfterMs = retryAfterMs;
  }
}

function isRetryableServerStatus(status: number): boolean {
  return status >= 500 && status <= 599;
}

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (headerValue === null) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

async function cancelBodySafely(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Ignore cancellation errors on non-OK responses.
  }
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readStreamWithOptions(
  res: Response,
  url: string,
  opts: FetchTextOptions,
): Promise<string> {
  const { start: startMarker, end: endMarker, maxBytes } = opts;

  if (res.body === null) {
    if (startMarker !== undefined) {
      throw new NonRetryableFetchError(`Start marker not found in empty response from ${url}`);
    }
    if (endMarker !== undefined) {
      throw new NonRetryableFetchError(`End marker not found in empty response from ${url}`);
    }
    return '';
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const minEndSearchIndex = startMarker !== undefined ? startMarker.length : 0;

  let bytesRead = 0;
  let foundStart = startMarker === undefined;
  let buffer = '';

  const processDecoded = (decoded: string): string | null => {
    if (!foundStart && startMarker !== undefined) {
      buffer += decoded;
      const startIdx = buffer.indexOf(startMarker);
      if (startIdx === -1) {
        if (startMarker.length > 1) {
          if (buffer.length >= startMarker.length) {
            buffer = buffer.slice(-(startMarker.length - 1));
          }
        } else {
          buffer = '';
        }
        return null;
      }

      foundStart = true;
      buffer = buffer.slice(startIdx);
      if (endMarker !== undefined) {
        const endIdx = buffer.indexOf(endMarker, minEndSearchIndex);
        if (endIdx !== -1) {
          return buffer.slice(0, endIdx + endMarker.length);
        }
      }
      return null;
    }

    const prevLen = buffer.length;
    buffer += decoded;
    if (endMarker !== undefined) {
      const overlap = Math.max(0, endMarker.length - 1);
      const searchFrom = Math.max(minEndSearchIndex, prevLen - overlap);
      const endIdx = buffer.indexOf(endMarker, searchFrom);
      if (endIdx !== -1) {
        return buffer.slice(0, endIdx + endMarker.length);
      }
    }
    return null;
  };

  try {
    if (maxBytes !== undefined && maxBytes <= 0) {
      await reader.cancel();
      if (startMarker !== undefined || endMarker !== undefined) {
        throw new NonRetryableFetchError(
          `Exceeded maxBytes (${maxBytes}) before finding requested markers in ${url}`,
        );
      }
      return '';
    }

    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        const flushed = decoder.decode();
        if (flushed.length > 0) {
          const matched = processDecoded(flushed);
          if (matched !== null) {
            return matched;
          }
        }
        break;
      }

      bytesRead += value.byteLength;
      const decoded = decoder.decode(value, { stream: true });
      const matched = processDecoded(decoded);
      if (matched !== null) {
        await reader.cancel();
        return matched;
      }

      if (maxBytes !== undefined && bytesRead >= maxBytes) {
        await reader.cancel();
        if (!foundStart) {
          throw new NonRetryableFetchError(
            `Start marker not found within ${maxBytes} bytes in ${url}`,
          );
        }
        if (endMarker !== undefined) {
          throw new NonRetryableFetchError(
            `End marker not found within ${maxBytes} bytes in ${url}`,
          );
        }
        return buffer;
      }
    }

    if (!foundStart) {
      throw new NonRetryableFetchError(`Start marker not found before end of stream in ${url}`);
    }
    if (endMarker !== undefined) {
      throw new NonRetryableFetchError(`End marker not found before end of stream in ${url}`);
    }
    return buffer;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Fetch text from a URL with a custom User-Agent, 20s per-attempt timeout,
 * bounded retries on 5xx/network errors (and 429 only when a short Retry-After <= 10s
 * is provided or `retryOn429` is set), and optional streaming early-stop via
 * `{ start, end, maxBytes }`.
 */
export async function fetchText(url: string, opts?: FetchTextOptions): Promise<string> {
  const retryDelayMs = opts?.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const useStreaming =
    opts !== undefined &&
    (opts.start !== undefined || opts.end !== undefined || opts.maxBytes !== undefined);

  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!res.ok) {
        await cancelBodySafely(res);
        const message = `HTTP ${res.status} fetching ${url}`;

        if (res.status === 429) {
          const retryAfterHeader = res.headers.get('Retry-After');
          const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
          const canRetry429 =
            (retryAfterMs !== null && retryAfterMs <= MAX_RETRY_AFTER_MS) ||
            (retryAfterMs === null && opts?.retryOn429 === true);
          if (canRetry429) {
            throw new RetryableFetchError(message, retryAfterMs);
          }
          const detail =
            retryAfterHeader !== null && retryAfterHeader.trim().length > 0
              ? `${message} (Retry-After: ${retryAfterHeader.trim()})`
              : message;
          throw new NonRetryableFetchError(detail);
        }

        if (isRetryableServerStatus(res.status)) {
          throw new RetryableFetchError(message);
        }
        throw new NonRetryableFetchError(message);
      }

      if (!useStreaming) {
        return await res.text();
      }

      return await readStreamWithOptions(res, url, opts);
    } catch (error) {
      if (error instanceof NonRetryableFetchError) {
        throw error;
      }
      lastError = error;
      if (attempt <= MAX_RETRIES) {
        const delayMs =
          error instanceof RetryableFetchError && error.retryAfterMs !== null
            ? error.retryAfterMs
            : retryDelayMs * attempt;
        await sleep(delayMs);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
