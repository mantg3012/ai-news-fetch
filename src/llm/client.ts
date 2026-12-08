import { z } from 'zod';
import { logJson } from '../api/http';
import type { Env } from '../env';

/**
 * Official Google Gemini Interactions API (`v1` GA) REST endpoint.
 * Authenticated via `x-goog-api-key` header (never passed in query strings).
 */
export const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1/interactions';

export const DEFAULT_GEMINI_TRIAGE_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_EXTRACT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_GEMINI_EXTRACT_FALLBACK_MODEL = 'gemini-3.8-flash';
export const DEFAULT_GEMINI_EXTRACT_FALLBACK_MODELS: readonly string[] = [
  DEFAULT_GEMINI_EXTRACT_FALLBACK_MODEL,
  DEFAULT_GEMINI_TRIAGE_MODEL,
];

export const DEFAULT_LLM_TIMEOUT_MS = 20_000;
export const DEFAULT_LLM_MAX_RETRIES = 2;
export const DEFAULT_LLM_RETRY_BASE_DELAY_MS = 500;
export const MAX_RETRY_AFTER_MS = 5_000;

export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';

export type LlmErrorCode =
  | 'MISSING_API_KEY'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_RESPONSE'
  | 'INTERACTION_FAILED'
  | 'INVALID_JSON'
  | 'SCHEMA_VALIDATION_ERROR';

export interface LlmErrorOptions {
  code: LlmErrorCode;
  message: string;
  retryable?: boolean;
  status?: number;
  attempts?: number;
  details?: unknown;
  cause?: unknown;
}

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly attempts: number;
  readonly details?: unknown;

  constructor(options: LlmErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'LlmError';
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.attempts = options.attempts ?? 1;
    this.details = options.details;
  }
}

export interface LlmTokenUsage {
  inputTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface StructuredLlmRequest<TSchema extends z.ZodType> {
  model: string;
  systemPrompt: string;
  userPrompt: string;
  schema: TSchema;
  /** Optional explicit JSON Schema override; defaults to `zodToGeminiJsonSchema(schema)`. */
  jsonSchema?: Record<string, unknown>;
  /** Optional max output tokens passed to `generation_config.max_output_tokens`. */
  maxOutputTokens?: number;
  /**
   * Optional thinking level passed to `generation_config.thinking_level`.
   * Note: `minimal` is supported on `gemini-3.5-flash-lite` (default), NOT on Gemini 4 models
   * (`gemini-4-hydrogen` supports `low` | `medium` | `high` | `xhigh`).
   */
  thinkingLevel?: GeminiThinkingLevel;
  /** Optional source ID attached to structured JSON logs. */
  sourceId?: string | null;
  /** Optional step label attached to structured JSON logs. */
  step?: string;
}

export interface StructuredLlmOptions {
  endpointUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export interface StructuredLlmResponse<T> {
  data: T;
  model: string;
  interactionId: string | null;
  usage: LlmTokenUsage;
  latencyMs: number;
  attempts: number;
}

const geminiContentPartSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
});

const geminiStepSchema = z.object({
  type: z.string(),
  content: z.array(geminiContentPartSchema).optional(),
});

const geminiErrorItemSchema = z.object({
  code: z.string().optional(),
  message: z.string().optional(),
});

const geminiUsageSchema = z.object({
  total_input_tokens: z.number().int().min(0).optional(),
  total_output_tokens: z.number().int().min(0).optional(),
  total_thought_tokens: z.number().int().min(0).optional(),
  total_cached_tokens: z.number().int().min(0).optional(),
  total_tokens: z.number().int().min(0).optional(),
});

const geminiInteractionEnvelopeSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  status: z.string(),
  steps: z.array(geminiStepSchema).optional(),
  errors: z.array(geminiErrorItemSchema).optional(),
  usage: geminiUsageSchema.optional(),
});

const geminiHttpErrorBodySchema = z.object({
  error: z
    .object({
      code: z.union([z.number(), z.string()]).optional(),
      message: z.string().optional(),
      status: z.string().optional(),
    })
    .optional(),
});

type GeminiStep = z.infer<typeof geminiStepSchema>;
type GeminiUsage = z.infer<typeof geminiUsageSchema>;

const UNSUPPORTED_SCHEMA_KEYS = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minProperties',
  'maxProperties',
  'uniqueItems',
  'contains',
  'minContains',
  'maxContains',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'pattern',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Recursively normalizes a JSON Schema object into the clean subset accepted by Gemini's
 * Interactions API `response_format.schema`:
 * - Strips `$schema`, `pattern`, and server-ignored string/object/array length bounds.
 * - Drops redundant JS safe-integer bounds (`±Number.MAX_SAFE_INTEGER`) emitted by `z.number().int()`
 *   to keep Gemini's constrained-decoding state machine compact.
 * - Simplifies Zod v4 nullable unions `anyOf: [T, { type: "null" }]` into `type: [T.type, "null"]`.
 */
export function sanitizeGeminiJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => sanitizeGeminiJsonSchema(item));
  }

  if (!isPlainRecord(node)) {
    return node;
  }

  // Collapse nullable `anyOf: [branch, { type: "null" }]` to Gemini's preferred `type: [T, "null"]`.
  if (Array.isArray(node.anyOf) && node.anyOf.length === 2) {
    const cleanedBranches = node.anyOf.map((branch) => sanitizeGeminiJsonSchema(branch));
    const nullIndex = cleanedBranches.findIndex(
      (branch) =>
        isPlainRecord(branch) && branch.type === 'null' && Object.keys(branch).length === 1,
    );
    const otherBranch = cleanedBranches[nullIndex === 0 ? 1 : 0];
    if (nullIndex !== -1 && isPlainRecord(otherBranch) && typeof otherBranch.type === 'string') {
      const merged: Record<string, unknown> = {
        ...otherBranch,
        type: [otherBranch.type, 'null'],
      };
      if (typeof node.description === 'string' && merged.description === undefined) {
        merged.description = node.description;
      }
      if (typeof node.title === 'string' && merged.title === undefined) {
        merged.title = node.title;
      }
      return merged;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_SCHEMA_KEYS.has(key)) {
      continue;
    }

    if (
      (key === 'minimum' || key === 'maximum') &&
      typeof value === 'number' &&
      Math.abs(value) >= Number.MAX_SAFE_INTEGER
    ) {
      continue;
    }

    if (key === 'properties' && isPlainRecord(value)) {
      const cleanedProps: Record<string, unknown> = {};
      for (const [propKey, propSchema] of Object.entries(value)) {
        cleanedProps[propKey] = sanitizeGeminiJsonSchema(propSchema);
      }
      out[key] = cleanedProps;
      continue;
    }

    out[key] = sanitizeGeminiJsonSchema(value);
  }

  return out;
}

/**
 * Converts a Zod v4 schema into a Gemini-compatible JSON Schema object.
 */
export function zodToGeminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const rawSchema: unknown = z.toJSONSchema(schema, { unrepresentable: 'any' });
  const sanitized = sanitizeGeminiJsonSchema(rawSchema);
  if (!isPlainRecord(sanitized)) {
    throw new LlmError({
      code: 'INVALID_RESPONSE',
      message: 'Failed to convert Zod schema to a JSON Schema object',
      retryable: false,
    });
  }
  return sanitized;
}

export function getTriageModel(env: Env): string {
  const configured = env.GEMINI_TRIAGE_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_GEMINI_TRIAGE_MODEL;
}

export function getExtractModel(env: Env): string {
  const configured = env.GEMINI_EXTRACT_MODEL?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_GEMINI_EXTRACT_MODEL;
}

/**
 * Resolves the ordered, deduplicated fallback model chain for structured extraction.
 * Parses comma-separated `GEMINI_EXTRACT_FALLBACK_MODEL` (e.g. `"gemini-3.8-flash,gemini-3.5-flash-lite"`),
 * returns `[]` when explicitly disabled (`""`, `"none"`, `"off"`), and defaults to
 * `['gemini-3.8-flash', 'gemini-3.5-flash-lite']` for Gemini Free Tier resilience.
 */
export function getExtractFallbackModels(env: Env): string[] {
  const raw = env.GEMINI_EXTRACT_FALLBACK_MODEL;
  if (raw !== undefined) {
    const trimmed = raw.trim();
    if (
      trimmed.length === 0 ||
      trimmed.toLowerCase() === 'none' ||
      trimmed.toLowerCase() === 'off'
    ) {
      return [];
    }

    const seen = new Set<string>();
    const models: string[] = [];
    for (const entry of trimmed.split(',')) {
      const model = entry.trim();
      const lower = model.toLowerCase();
      if (model.length === 0 || lower === 'none' || lower === 'off') {
        continue;
      }
      if (!seen.has(model)) {
        seen.add(model);
        models.push(model);
      }
    }
    return models;
  }

  return [...DEFAULT_GEMINI_EXTRACT_FALLBACK_MODELS];
}

export function getExtractFallbackModel(env: Env): string | null {
  return getExtractFallbackModels(env)[0] ?? null;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1_000), MAX_RETRY_AFTER_MS);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? Math.min(delta, MAX_RETRY_AFTER_MS) : 0;
  }
  return null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function mapUsage(raw: GeminiUsage | undefined): LlmTokenUsage {
  return {
    inputTokens: raw?.total_input_tokens ?? 0,
    outputTokens: raw?.total_output_tokens ?? 0,
    thoughtTokens: raw?.total_thought_tokens ?? 0,
    cachedTokens: raw?.total_cached_tokens ?? 0,
    totalTokens: raw?.total_tokens ?? 0,
  };
}

/**
 * Extracts combined text from the last consecutive run of `model_output` steps,
 * matching the official Google GenAI SDK `interaction.output_text` semantics.
 */
function extractOutputText(steps: GeminiStep[] | undefined): string | null {
  if (!steps || steps.length === 0) {
    return null;
  }

  let end = steps.length - 1;
  while (end >= 0 && steps[end]?.type !== 'model_output') {
    end -= 1;
  }
  if (end < 0) {
    return null;
  }

  let start = end;
  while (start > 0 && steps[start - 1]?.type === 'model_output') {
    start -= 1;
  }

  const textParts: string[] = [];
  for (let i = start; i <= end; i += 1) {
    const contentBlocks = steps[i]?.content ?? [];
    for (const block of contentBlocks) {
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      }
    }
  }

  const combined = textParts.join('').trim();
  return combined.length > 0 ? combined : null;
}

function stripJsonCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return fenced?.[1] !== undefined ? fenced[1].trim() : trimmed;
}

function summarizeHttpErrorBody(rawBody: string): string {
  const trimmed = rawBody.trim();
  if (trimmed.length === 0) {
    return 'Empty error response body';
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const result = geminiHttpErrorBodySchema.safeParse(parsed);
    if (result.success && result.data.error?.message) {
      const statusPart = result.data.error.status ? `${result.data.error.status}: ` : '';
      return `${statusPart}${result.data.error.message}`;
    }
  } catch {
    // Fall back to truncated plain text snippet
  }
  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}...` : trimmed;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

/**
 * Calls Google Gemini Interactions API (`v1`) with JSON Schema structured output,
 * validates the parsed payload with Zod, retries transient errors (429/5xx/network/timeout),
 * logs 1-line JSON telemetry, and returns the validated result with token usage metadata.
 */
export async function callStructuredLlmWithMeta<TSchema extends z.ZodType>(
  request: StructuredLlmRequest<TSchema>,
  env: Env,
  options: StructuredLlmOptions = {},
): Promise<StructuredLlmResponse<z.infer<TSchema>>> {
  const step = request.step ?? 'llm.call';
  const sourceId = request.sourceId ?? null;
  const apiKey = env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    const err = new LlmError({
      code: 'MISSING_API_KEY',
      message: 'GEMINI_API_KEY is not configured',
      retryable: false,
      attempts: 0,
    });
    logJson({
      level: 'error',
      sourceId,
      step,
      msg: 'Gemini structured call failed',
      meta: { model: request.model, code: err.code, error: err.message },
    });
    throw err;
  }

  const endpointUrl = options.endpointUrl ?? GEMINI_INTERACTIONS_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_LLM_MAX_RETRIES);
  const retryBaseDelayMs = Math.max(0, options.retryBaseDelayMs ?? DEFAULT_LLM_RETRY_BASE_DELAY_MS);
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;

  const jsonSchema = request.jsonSchema ?? zodToGeminiJsonSchema(request.schema);

  const generationConfig: Record<string, unknown> = {};
  if (request.maxOutputTokens !== undefined) {
    generationConfig.max_output_tokens = request.maxOutputTokens;
  }
  if (request.thinkingLevel !== undefined) {
    generationConfig.thinking_level = request.thinkingLevel;
  }

  const payload: Record<string, unknown> = {
    model: request.model,
    system_instruction: request.systemPrompt,
    input: request.userPrompt,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: jsonSchema,
    },
  };

  if (Object.keys(generationConfig).length > 0) {
    payload.generation_config = generationConfig;
  }

  const serializedPayload = JSON.stringify(payload);
  const startedAt = Date.now();
  const maxAttempts = maxRetries + 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let retryAfterMs: number | null = null;

    try {
      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      let rawResponseText: string;
      try {
        let response: Response;
        try {
          response = await fetchImpl(endpointUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: serializedPayload,
            signal: controller.signal,
          });
        } catch (fetchError: unknown) {
          if (isAbortError(fetchError)) {
            throw new LlmError({
              code: 'TIMEOUT',
              message: `Gemini request timed out after ${timeoutMs}ms`,
              retryable: true,
              attempts: attempt,
              cause: fetchError,
            });
          }
          throw new LlmError({
            code: 'NETWORK_ERROR',
            message:
              fetchError instanceof Error
                ? `Gemini network error: ${fetchError.message}`
                : 'Gemini network error',
            retryable: true,
            attempts: attempt,
            cause: fetchError,
          });
        }

        if (!response.ok) {
          const rawErrorBody = await response.text();
          retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
          const summary = summarizeHttpErrorBody(rawErrorBody);
          throw new LlmError({
            code: 'HTTP_ERROR',
            message: `Gemini API HTTP ${response.status}: ${summary}`,
            status: response.status,
            retryable: isRetryableStatus(response.status),
            attempts: attempt,
          });
        }

        try {
          rawResponseText = await response.text();
        } catch (bodyError: unknown) {
          if (isAbortError(bodyError)) {
            throw new LlmError({
              code: 'TIMEOUT',
              message: `Gemini response body timed out after ${timeoutMs}ms`,
              retryable: true,
              attempts: attempt,
              cause: bodyError,
            });
          }
          throw new LlmError({
            code: 'NETWORK_ERROR',
            message:
              bodyError instanceof Error
                ? `Gemini response read error: ${bodyError.message}`
                : 'Gemini response read error',
            retryable: true,
            attempts: attempt,
            cause: bodyError,
          });
        }
      } finally {
        clearTimeout(timeoutHandle);
      }
      let rawEnvelope: unknown;
      try {
        rawEnvelope = JSON.parse(rawResponseText);
      } catch (parseError: unknown) {
        throw new LlmError({
          code: 'INVALID_RESPONSE',
          message: 'Gemini API returned non-JSON HTTP 200 response',
          retryable: false,
          attempts: attempt,
          cause: parseError,
        });
      }

      const envelopeResult = geminiInteractionEnvelopeSchema.safeParse(rawEnvelope);
      if (!envelopeResult.success) {
        throw new LlmError({
          code: 'INVALID_RESPONSE',
          message: 'Gemini API response did not match Interactions v1 envelope',
          retryable: false,
          attempts: attempt,
          details: envelopeResult.error.issues,
        });
      }

      const envelope = envelopeResult.data;
      const usage = mapUsage(envelope.usage);

      if (envelope.status !== 'completed') {
        const errorDetail = envelope.errors
          ?.map((item) => [item.code, item.message].filter(Boolean).join(': '))
          .filter((msg) => msg.length > 0)
          .join('; ');
        throw new LlmError({
          code: 'INTERACTION_FAILED',
          message: errorDetail
            ? `Gemini interaction ended with status "${envelope.status}": ${errorDetail}`
            : `Gemini interaction ended with status "${envelope.status}"`,
          retryable: false,
          attempts: attempt,
          details: envelope.errors,
        });
      }

      const outputText = extractOutputText(envelope.steps);
      if (!outputText) {
        throw new LlmError({
          code: 'INVALID_RESPONSE',
          message: 'Gemini interaction completed without text model_output content',
          retryable: false,
          attempts: attempt,
        });
      }

      let parsedOutput: unknown;
      try {
        parsedOutput = JSON.parse(stripJsonCodeFences(outputText));
      } catch (jsonError: unknown) {
        throw new LlmError({
          code: 'INVALID_JSON',
          message: 'Gemini model output is not valid JSON',
          retryable: false,
          attempts: attempt,
          cause: jsonError,
        });
      }

      const validated = request.schema.safeParse(parsedOutput);
      if (!validated.success) {
        throw new LlmError({
          code: 'SCHEMA_VALIDATION_ERROR',
          message: 'Gemini JSON output failed Zod schema validation',
          retryable: false,
          attempts: attempt,
          details: validated.error.issues,
        });
      }

      const latencyMs = Date.now() - startedAt;
      logJson({
        level: 'info',
        sourceId,
        step,
        msg: 'Gemini structured call succeeded',
        meta: {
          model: envelope.model ?? request.model,
          interactionId: envelope.id ?? null,
          latencyMs,
          attempts: attempt,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          thoughtTokens: usage.thoughtTokens,
          cachedTokens: usage.cachedTokens,
          totalTokens: usage.totalTokens,
        },
      });

      return {
        data: validated.data,
        model: envelope.model ?? request.model,
        interactionId: envelope.id ?? null,
        usage,
        latencyMs,
        attempts: attempt,
      };
    } catch (error: unknown) {
      const llmError =
        error instanceof LlmError
          ? error
          : new LlmError({
              code: 'NETWORK_ERROR',
              message: error instanceof Error ? error.message : 'Unknown LLM client error',
              retryable: false,
              attempts: attempt,
              cause: error,
            });

      const canRetry = llmError.retryable && attempt < maxAttempts;
      if (canRetry) {
        const delayMs = retryAfterMs ?? retryBaseDelayMs * 2 ** (attempt - 1);
        logJson({
          level: 'warn',
          sourceId,
          step,
          msg: 'Retrying Gemini structured call',
          meta: {
            model: request.model,
            attempt,
            maxAttempts,
            delayMs,
            code: llmError.code,
            status: llmError.status,
          },
        });
        if (delayMs > 0) {
          await sleep(delayMs);
        }
        continue;
      }

      const latencyMs = Date.now() - startedAt;
      logJson({
        level: 'error',
        sourceId,
        step,
        msg: 'Gemini structured call failed',
        meta: {
          model: request.model,
          code: llmError.code,
          status: llmError.status,
          latencyMs,
          attempts: attempt,
          error: llmError.message,
        },
      });
      throw llmError;
    }
  }

  throw new LlmError({
    code: 'NETWORK_ERROR',
    message: 'Gemini structured call exhausted retries',
    retryable: false,
    attempts: maxAttempts,
  });
}

/**
 * Convenience wrapper returning only the Zod-validated structured payload.
 */
export async function callStructuredLlm<TSchema extends z.ZodType>(
  request: StructuredLlmRequest<TSchema>,
  env: Env,
  options: StructuredLlmOptions = {},
): Promise<z.infer<TSchema>> {
  const response = await callStructuredLlmWithMeta(request, env, options);
  return response.data;
}
