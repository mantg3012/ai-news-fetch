const USER_AGENT = 'StorePolicyRadarBot/0.1';
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 1000;

export interface FetchTextOptions {
  start?: string;
  end?: string;
  maxBytes?: number;
  retryDelayMs?: number;
}

class NonRetryableFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableFetchError';
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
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
 * bounded retries on 5xx/429/network errors, and optional streaming early-stop
 * via `{ start, end, maxBytes }`.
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
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!res.ok) {
        await cancelBodySafely(res);
        const message = `HTTP ${res.status} fetching ${url}`;
        if (isRetryableStatus(res.status)) {
          throw new Error(message);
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
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
