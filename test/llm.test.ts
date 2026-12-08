import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import {
  buildExtractPrompt,
  buildTriagePrompt,
  callStructuredLlm,
  callStructuredLlmWithMeta,
  DEFAULT_GEMINI_EXTRACT_FALLBACK_MODELS,
  DEFAULT_GEMINI_EXTRACT_MODEL,
  DEFAULT_GEMINI_TRIAGE_MODEL,
  EXTRACT_BODY_MAX_CHARS,
  extractOutputSchema,
  GEMINI_INTERACTIONS_URL,
  getExtractFallbackModel,
  getExtractFallbackModels,
  getExtractModel,
  getTriageModel,
  LlmError,
  TRIAGE_BODY_MAX_CHARS,
  triageOutputSchema,
  truncateTextForPrompt,
  zodToGeminiJsonSchema,
} from '../src/llm';

function makeTestEnv(overrides: Partial<Env> = {}): Env {
  return {
    DB: {} as D1Database,
    LARK_BASE_URL: 'https://open.larksuite.com',
    GEMINI_API_KEY: 'test-gemini-key',
    GEMINI_TRIAGE_MODEL: DEFAULT_GEMINI_TRIAGE_MODEL,
    GEMINI_EXTRACT_MODEL: DEFAULT_GEMINI_EXTRACT_MODEL,
    ...overrides,
  };
}

function makeInteractionOkResponse(
  outputJson: unknown,
  options: {
    id?: string;
    model?: string;
    includeThoughtStep?: boolean;
    wrapInCodeFence?: boolean;
    splitTextParts?: boolean;
    usage?: {
      total_input_tokens?: number;
      total_output_tokens?: number;
      total_thought_tokens?: number;
      total_cached_tokens?: number;
      total_tokens?: number;
    };
  } = {},
): Response {
  const rawText = JSON.stringify(outputJson);
  const textPayload = options.wrapInCodeFence ? `\`\`\`json\n${rawText}\n\`\`\`` : rawText;

  const contentParts = options.splitTextParts
    ? [
        { type: 'text', text: textPayload.slice(0, Math.floor(textPayload.length / 2)) },
        { type: 'text', text: textPayload.slice(Math.floor(textPayload.length / 2)) },
      ]
    : [{ type: 'text', text: textPayload }];

  const steps: Array<Record<string, unknown>> = [];
  if (options.includeThoughtStep) {
    steps.push({
      type: 'thought',
      signature: 'sig_test_123',
      summary: [{ type: 'text', text: 'Checking policy criteria...' }],
    });
  }
  steps.push({
    type: 'model_output',
    content: contentParts,
  });

  return new Response(
    JSON.stringify({
      id: options.id ?? 'v1_interaction_test_001',
      model: options.model ?? DEFAULT_GEMINI_TRIAGE_MODEL,
      status: 'completed',
      steps,
      usage: options.usage ?? {
        total_input_tokens: 120,
        total_output_tokens: 35,
        total_thought_tokens: 10,
        total_cached_tokens: 0,
        total_tokens: 165,
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    },
  );
}

describe('LLM model resolution & Gemini JSON Schema conversion', () => {
  it('resolves model names from env with safe defaults', () => {
    expect(getTriageModel(makeTestEnv({ GEMINI_TRIAGE_MODEL: undefined }))).toBe(
      DEFAULT_GEMINI_TRIAGE_MODEL,
    );
    expect(getExtractModel(makeTestEnv({ GEMINI_EXTRACT_MODEL: '   ' }))).toBe(
      DEFAULT_GEMINI_EXTRACT_MODEL,
    );
    expect(getTriageModel(makeTestEnv({ GEMINI_TRIAGE_MODEL: 'gemini-3.5-flash-lite' }))).toBe(
      'gemini-3.5-flash-lite',
    );

    // Fallback chain defaults, comma-separated parsing, deduplication, and opt-out
    expect(
      getExtractFallbackModels(makeTestEnv({ GEMINI_EXTRACT_FALLBACK_MODEL: undefined })),
    ).toEqual([...DEFAULT_GEMINI_EXTRACT_FALLBACK_MODELS]);
    expect(getExtractFallbackModel(makeTestEnv({ GEMINI_EXTRACT_FALLBACK_MODEL: undefined }))).toBe(
      'gemini-3.8-flash',
    );
    expect(
      getExtractFallbackModels(
        makeTestEnv({
          GEMINI_EXTRACT_FALLBACK_MODEL:
            ' gemini-3.8-flash , gemini-3.5-flash-lite, gemini-3.8-flash , ',
        }),
      ),
    ).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    expect(
      getExtractFallbackModels(makeTestEnv({ GEMINI_EXTRACT_FALLBACK_MODEL: 'none' })),
    ).toEqual([]);
    expect(
      getExtractFallbackModel(makeTestEnv({ GEMINI_EXTRACT_FALLBACK_MODEL: 'off' })),
    ).toBeNull();
    expect(getExtractFallbackModels(makeTestEnv({ GEMINI_EXTRACT_FALLBACK_MODEL: '   ' }))).toEqual(
      [],
    );
  });

  it('converts triage and extract Zod v4 schemas into clean Gemini JSON Schemas', () => {
    const triageSchema = zodToGeminiJsonSchema(triageOutputSchema);
    expect(triageSchema.$schema).toBeUndefined();
    expect(triageSchema.type).toBe('object');
    expect(triageSchema.required).toEqual(['relevant', 'reason']);

    const extractSchema = zodToGeminiJsonSchema(extractOutputSchema);
    expect(extractSchema.$schema).toBeUndefined();

    const props = extractSchema.properties as Record<string, Record<string, unknown>>;
    expect(props.effective_date?.type).toEqual(['string', 'null']);
    expect(props.effective_date?.format).toBe('date');
    expect(props.effective_date?.pattern).toBeUndefined();
    expect(props.effective_date?.anyOf).toBeUndefined();

    expect(props.title_vi?.minLength).toBeUndefined();
    expect(props.title_vi?.maxLength).toBeUndefined();

    const affectsProps = (props.affects?.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(affectsProps.target_api?.type).toEqual(['integer', 'null']);
    expect(affectsProps.target_api?.minimum).toBeUndefined();
    expect(affectsProps.target_api?.maximum).toBeUndefined();
    expect(affectsProps.target_api?.anyOf).toBeUndefined();
  });
});

describe('callStructuredLlmWithMeta & callStructuredLlm', () => {
  it('sends Interactions v1 request with header auth and parses thought + multi-part model_output', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = typeof input === 'string' ? input : input.toString();
      capturedInit = init;
      return makeInteractionOkResponse(
        { relevant: true, reason: 'Mandates targetSdk 35 deadline on Google Play.' },
        { includeThoughtStep: true, splitTextParts: true, model: DEFAULT_GEMINI_TRIAGE_MODEL },
      );
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await callStructuredLlmWithMeta(
        {
          model: DEFAULT_GEMINI_TRIAGE_MODEL,
          systemPrompt: 'Classify relevance.',
          userPrompt: 'Target API 35 deadline announced.',
          schema: triageOutputSchema,
          maxOutputTokens: 256,
          thinkingLevel: 'minimal',
          sourceId: 'play_policy_deadlines',
          step: 'triage.llm',
        },
        makeTestEnv(),
        { fetchImpl: mockFetch, sleep: async () => undefined },
      );

      expect(capturedUrl).toBe(GEMINI_INTERACTIONS_URL);
      expect(capturedUrl).not.toContain('test-gemini-key');
      expect(capturedInit?.method).toBe('POST');

      const headers = new Headers(capturedInit?.headers);
      expect(headers.get('x-goog-api-key')).toBe('test-gemini-key');
      expect(headers.get('Content-Type')).toBe('application/json');

      const sentBody = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
      expect(sentBody.model).toBe(DEFAULT_GEMINI_TRIAGE_MODEL);
      expect(sentBody.system_instruction).toBe('Classify relevance.');
      expect(sentBody.input).toBe('Target API 35 deadline announced.');
      expect(sentBody.store).toBe(false);
      expect(sentBody.response_format).toMatchObject({
        type: 'text',
        mime_type: 'application/json',
      });
      expect(sentBody.generation_config).toEqual({
        max_output_tokens: 256,
        thinking_level: 'minimal',
      });

      expect(result.data).toEqual({
        relevant: true,
        reason: 'Mandates targetSdk 35 deadline on Google Play.',
      });
      expect(result.interactionId).toBe('v1_interaction_test_001');
      expect(result.attempts).toBe(1);
      expect(result.usage).toEqual({
        inputTokens: 120,
        outputTokens: 35,
        thoughtTokens: 10,
        cachedTokens: 0,
        totalTokens: 165,
      });

      expect(logSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(logged.level).toBe('info');
      expect(logged.sourceId).toBe('play_policy_deadlines');
      expect(logged.step).toBe('triage.llm');
      expect(logged.meta).toMatchObject({
        model: DEFAULT_GEMINI_TRIAGE_MODEL,
        totalTokens: 165,
        attempts: 1,
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('parses structured extractOutputSchema even when wrapped in markdown json fences', async () => {
    const sampleExtract = {
      type: 'deadline',
      platform: 'android',
      regions: [],
      effective_date: '2026-08-31',
      affects: {
        permissions: [],
        sdks: [],
        target_api: 35,
        app_categories: [],
        account_types: [],
      },
      title_vi: 'Google Play bắt buộc nâng targetSdk lên Android 15 (API 35)',
      summary_vi:
        'Ứng dụng mới và bản cập nhật trên Google Play phải target API 35 trước ngày 31/08/2026.',
      evidence_quote:
        'new apps and app updates submitted to Google Play must target Android 15 (API level 35) or higher.',
      confidence: 0.96,
    };

    const mockFetch: typeof fetch = async () =>
      makeInteractionOkResponse(sampleExtract, {
        model: DEFAULT_GEMINI_EXTRACT_MODEL,
        wrapInCodeFence: true,
      });

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const data = await callStructuredLlm(
        {
          model: DEFAULT_GEMINI_EXTRACT_MODEL,
          systemPrompt: 'Extract policy.',
          userPrompt: 'Body text...',
          schema: extractOutputSchema,
          thinkingLevel: 'low',
        },
        makeTestEnv(),
        { fetchImpl: mockFetch, sleep: async () => undefined },
      );

      expect(data).toEqual(sampleExtract);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('fails fast with MISSING_API_KEY without calling fetch when key is absent', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv({ GEMINI_API_KEY: '   ' }),
          { fetchImpl: fetchSpy },
        ),
      ).rejects.toMatchObject({
        name: 'LlmError',
        code: 'MISSING_API_KEY',
        retryable: false,
        attempts: 0,
      });

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
    }
  });

  it('retries 429 (respecting Retry-After) and 5xx up to 2 times before succeeding', async () => {
    const sleepDelays: number[] = [];
    let callCount = 0;

    const mockFetch: typeof fetch = async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota' } }),
          { status: 429, headers: { 'Retry-After': '1' } },
        );
      }
      if (callCount === 2) {
        return new Response('Service temporarily unavailable', { status: 503 });
      }
      return makeInteractionOkResponse({ relevant: false, reason: 'UI tutorial post.' });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      const result = await callStructuredLlmWithMeta(
        {
          model: DEFAULT_GEMINI_TRIAGE_MODEL,
          systemPrompt: 's',
          userPrompt: 'u',
          schema: triageOutputSchema,
        },
        makeTestEnv(),
        {
          fetchImpl: mockFetch,
          maxRetries: 2,
          retryBaseDelayMs: 500,
          sleep: async (ms) => {
            sleepDelays.push(ms);
          },
        },
      );

      expect(callCount).toBe(3);
      expect(result.attempts).toBe(3);
      expect(result.data.relevant).toBe(false);
      // Attempt 1 used Retry-After: 1s -> 1000ms; Attempt 2 used 500 * 2^1 -> 1000ms
      expect(sleepDelays).toEqual([1_000, 1_000]);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('stops after maxRetries on persistent 500 errors and throws LlmError', async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({ error: { code: 500, status: 'INTERNAL', message: 'Backend fault' } }),
        { status: 500 },
      );
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv(),
          { fetchImpl: mockFetch, maxRetries: 2, sleep: async () => undefined },
        ),
      ).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        status: 500,
        retryable: true,
        attempts: 3,
      });

      expect(callCount).toBe(3);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('does not retry non-retryable 400 HTTP errors', async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async () => {
      callCount += 1;
      return new Response(
        JSON.stringify({
          error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Invalid schema' },
        }),
        { status: 400 },
      );
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv(),
          { fetchImpl: mockFetch, maxRetries: 2, sleep: async () => undefined },
        ),
      ).rejects.toMatchObject({
        code: 'HTTP_ERROR',
        status: 400,
        retryable: false,
        attempts: 1,
      });

      expect(callCount).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('throws SCHEMA_VALIDATION_ERROR without retry when JSON fails Zod validation', async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async () => {
      callCount += 1;
      return makeInteractionOkResponse({
        type: 'deadline',
        platform: 'android',
        regions: [],
        effective_date: '2026-02-30', // Invalid calendar date
        affects: {
          permissions: [],
          sdks: [],
          target_api: 35,
          app_categories: [],
          account_types: [],
        },
        title_vi: 'Tiêu đề thử nghiệm',
        summary_vi: 'Tóm tắt thử nghiệm đủ độ dài để kiểm tra ngày không hợp lệ.',
        evidence_quote: 'Target API 35 required.',
        confidence: 1.5, // Out of 0..1 range
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      let caught: unknown;
      try {
        await callStructuredLlm(
          {
            model: DEFAULT_GEMINI_EXTRACT_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: extractOutputSchema,
          },
          makeTestEnv(),
          { fetchImpl: mockFetch, maxRetries: 2, sleep: async () => undefined },
        );
      } catch (err: unknown) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(LlmError);
      expect(caught).toMatchObject({
        code: 'SCHEMA_VALIDATION_ERROR',
        retryable: false,
        attempts: 1,
      });
      expect(callCount).toBe(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('throws INTERACTION_FAILED when interaction status is failed', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'v1_failed',
          status: 'failed',
          errors: [{ code: 'SAFETY', message: 'Blocked by safety filter' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv(),
          { fetchImpl: mockFetch, sleep: async () => undefined },
        ),
      ).rejects.toMatchObject({
        code: 'INTERACTION_FAILED',
        attempts: 1,
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('throws INVALID_JSON when model_output text is not parseable JSON', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          id: 'v1_bad_json',
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text: 'not valid json {' }] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv(),
          { fetchImpl: mockFetch, sleep: async () => undefined },
        ),
      ).rejects.toMatchObject({
        code: 'INVALID_JSON',
        attempts: 1,
      });
    } finally {
      logSpy.mockRestore();
    }
  });

  it('retries on AbortError timeout and throws TIMEOUT after exhausting retries', async () => {
    let callCount = 0;
    const mockFetch: typeof fetch = async (_input, init) => {
      callCount += 1;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    };

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(
        callStructuredLlm(
          {
            model: DEFAULT_GEMINI_TRIAGE_MODEL,
            systemPrompt: 's',
            userPrompt: 'u',
            schema: triageOutputSchema,
          },
          makeTestEnv(),
          {
            fetchImpl: mockFetch,
            timeoutMs: 15,
            maxRetries: 1,
            sleep: async () => undefined,
          },
        ),
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
        retryable: true,
        attempts: 2,
      });

      expect(callCount).toBe(2);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('Prompt truncation budget & builders', () => {
  it('preserves head and tail verbatim when truncating oversized text', () => {
    const headSnippet = 'HEAD_POLICY_SENTENCE: Must target API 35.';
    const tailSnippet = 'TAIL_DEADLINE_SENTENCE: Effective August 31, 2026.';
    const longBody = `${headSnippet} ${'x'.repeat(500)} ${tailSnippet}`;

    const result = truncateTextForPrompt(longBody, 260);
    expect(result.truncated).toBe(true);
    expect(result.text.length).toBeLessThanOrEqual(260);
    expect(result.omittedChars).toBeGreaterThan(300);
    expect(result.text).toContain(headSnippet);
    expect(result.text).toContain(tailSnippet);
    expect(result.text).toContain('[... truncated ');
  });

  it('builds triage prompt with bounded body, diff_before, and matched keywords', () => {
    const oversizedBody = `Opening notice. ${'A'.repeat(TRIAGE_BODY_MAX_CHARS + 1_000)} Closing deadline.`;
    const built = buildTriagePrompt({
      sourceId: 'play_policy_deadlines',
      sourceName: 'Google Play – Policy Deadlines',
      platform: 'android',
      trust: 'official',
      url: 'https://play.google.com/about/updates-resources/updates/',
      title: 'Target API level 35 requirement',
      body: oversizedBody,
      diffBefore: 'Previous requirement was API 34.',
      publishedAt: '2026-12-07T00:00:00.000Z',
      keywordHits: ['target api', 'deadline'],
    });

    expect(built.systemPrompt).toContain('Store Policy Radar');
    expect(built.userPrompt).toContain('matched_keywords: target api, deadline');
    expect(built.userPrompt).toContain('<diff_before>');
    expect(built.userPrompt).toContain('Previous requirement was API 34.');
    expect(built.userPrompt).toContain('[... truncated ');
    expect(built.userPrompt).toContain('Closing deadline.');
  });

  it('builds extract prompt enforcing null effective_date rule for non-official sources', () => {
    const built = buildExtractPrompt({
      sourceId: 'reddit_androiddev',
      sourceName: 'r/androiddev',
      platform: 'android',
      trust: 'community',
      url: 'https://www.reddit.com/r/androiddev/comments/abc123/wave/',
      title: 'Apps being rejected for FGS mic',
      body: `Users report rejections. ${'B'.repeat(EXTRACT_BODY_MAX_CHARS + 500)} End report.`,
      diffBefore: null,
      publishedAt: '2026-12-07T01:00:00.000Z',
    });

    expect(built.systemPrompt).toContain('Official = Truth, Community = Signal');
    expect(built.userPrompt).toContain('non-official');
    expect(built.userPrompt).toContain('effective_date: null');
    expect(built.userPrompt).toContain('[... truncated ');
    expect(built.userPrompt).toContain('End report.');
    expect(built.userPrompt).not.toContain('<diff_before>');
  });
});
