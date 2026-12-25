import { GoogleGenAI } from '@google/genai';
import type {
  LlmGenerationResult,
  LlmService,
  LlmStructuredRequest,
} from '../interfaces/index.js';
import { log } from '../../utils/logger.js';
import {
  classifyErrorToUsageStatus,
  mapSchemaNameToOperationType,
  recordUsage,
} from '../usage/index.js';
import { LlmServiceError } from './errors.js';

export interface GeminiLlmOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as { status?: unknown; statusCode?: unknown; code?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.code === 'number') return candidate.code;
  return null;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('quota') || msg.includes('resource_exhausted');
}

function isRateLimitError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('rate limit') || msg.includes('429');
}

function isTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('timeout') || msg.includes('aborted') || msg.includes('etimedout');
}

function isRetryableProviderError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 429 || (status !== null && status >= 500 && status <= 599)) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    isRateLimitError(err) ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('unavailable') ||
    msg.includes('503') ||
    msg.includes('500')
  );
}

/**
 * Extracts raw JSON text from an LLM response, stripping markdown code fences if emitted.
 */
function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced && fenced[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

/**
 * Production Gemini LLM adapter built on the official @google/genai SDK.
 * Enforces strict JSON output validated against a Zod schema, retrying once on malformed JSON
 * and translating quota, rate-limit, timeout, and config errors into typed LlmServiceError.
 */
export class GeminiLlmService implements LlmService {
  readonly provider = 'gemini' as const;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly client: GoogleGenAI;

  constructor(options: GeminiLlmOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new LlmServiceError(
        503,
        'LLM_CONFIG_MISSING',
        'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in server/.env or switch LLM_PROVIDER=mock for offline development.'
      );
    }

    this.model = options.model ?? 'gemini-2.5-flash';
    this.timeoutMs = Math.max(1000, options.timeoutMs ?? 30000);
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.client = new GoogleGenAI({ apiKey: options.apiKey.trim() });
  }

  async generateStructured<T>(
    request: LlmStructuredRequest<T>
  ): Promise<LlmGenerationResult<T>> {
    const startedAt = Date.now();
    const operationType = mapSchemaNameToOperationType(request.schemaName);
    let prompt = request.prompt;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let hasTokenCounts = false;

    // Allow at most one retry specifically for malformed JSON / schema validation failure.
    const maxFormatAttempts = 2;

    try {
      for (let formatAttempt = 0; formatAttempt < maxFormatAttempts; formatAttempt++) {
        const response = await this.invokeWithRetry(prompt, request.systemInstruction, request.temperature);

        if (response.inputTokens !== null || response.outputTokens !== null) {
          hasTokenCounts = true;
          totalInputTokens += response.inputTokens ?? 0;
          totalOutputTokens += response.outputTokens ?? 0;
        }

        const jsonText = extractJsonText(response.text);
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(jsonText);
        } catch (parseErr) {
          if (formatAttempt === 0) {
            log('warn', 'Gemini returned malformed JSON; retrying once with corrective instruction', {
              schemaName: request.schemaName,
              model: this.model,
              error: parseErr instanceof Error ? parseErr.message : String(parseErr),
            });
            prompt = `${request.prompt}\n\nIMPORTANT: Your previous response was not valid JSON (${parseErr instanceof Error ? parseErr.message : 'parse error'}). Return ONLY a single valid JSON object matching the required schema, with no markdown fences or extra commentary.`;
            continue;
          }
          throw new LlmServiceError(
            502,
            'LLM_INVALID_OUTPUT',
            `Gemini returned malformed JSON for schema "${request.schemaName}" after retry.`,
            { schemaName: request.schemaName, model: this.model }
          );
        }

        const validated = request.schema.safeParse(parsedJson);
        if (!validated.success) {
          const issues = validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
          if (formatAttempt === 0) {
            log('warn', 'Gemini JSON failed schema validation; retrying once', {
              schemaName: request.schemaName,
              model: this.model,
              issues,
            });
            prompt = `${request.prompt}\n\nIMPORTANT: Your previous JSON response failed schema validation: ${issues}. Fix these exact fields and return ONLY a single valid JSON object matching the required schema.`;
            continue;
          }
          throw new LlmServiceError(
            502,
            'LLM_INVALID_OUTPUT',
            `Gemini response failed validation for schema "${request.schemaName}" after retry.`,
            { schemaName: request.schemaName, model: this.model, issues: validated.error.issues }
          );
        }

        const inputTokens = hasTokenCounts ? totalInputTokens : null;
        const outputTokens = hasTokenCounts ? totalOutputTokens : null;

        void recordUsage({
          provider: this.provider,
          model: this.model,
          operationType,
          inputTokens,
          outputTokens,
          requestStatus: 'SUCCESS',
          durationMs: Date.now() - startedAt,
          errorCode: null,
          estimatedCostInr: null,
          estimatedCostUsd: null,
        });

        return {
          data: validated.data,
          usage: {
            inputTokens,
            outputTokens,
            model: this.model,
          },
        };
      }

      throw new LlmServiceError(
        502,
        'LLM_INVALID_OUTPUT',
        `Unable to produce valid structured output for "${request.schemaName}".`
      );
    } catch (err) {
      const code = err instanceof LlmServiceError ? err.code : 'LLM_PROVIDER_ERROR';
      const classified = classifyErrorToUsageStatus(code, err);
      void recordUsage({
        provider: this.provider,
        model: this.model,
        operationType,
        inputTokens: hasTokenCounts ? totalInputTokens : null,
        outputTokens: hasTokenCounts ? totalOutputTokens : null,
        requestStatus: classified.requestStatus,
        durationMs: Date.now() - startedAt,
        errorCode: classified.errorCode,
        estimatedCostInr: null,
        estimatedCostUsd: null,
      });
      throw err;
    }
  }

  private async invokeWithRetry(
    prompt: string,
    systemInstruction?: string,
    temperature?: number
  ): Promise<{ text: string; inputTokens: number | null; outputTokens: number | null }> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        let response;
        try {
          response = await this.client.models.generateContent({
            model: this.model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              temperature: temperature ?? 0.1,
              systemInstruction,
              abortSignal: controller.signal,
            },
          });
        } finally {
          clearTimeout(timer);
        }

        const text = response.text ?? '';
        if (!text.trim()) {
          throw new LlmServiceError(
            502,
            'LLM_INVALID_OUTPUT',
            'Gemini returned an empty response body.'
          );
        }

        return {
          text,
          inputTokens: response.usageMetadata?.promptTokenCount ?? null,
          outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
        };
      } catch (err) {
        lastError = err;
        if (err instanceof LlmServiceError) {
          throw err;
        }

        if (isQuotaError(err) && !isRateLimitError(err)) {
          break;
        }

        const retryable = isRetryableProviderError(err);
        if (!retryable || attempt === this.maxRetries) {
          break;
        }

        const backoffMs = Math.min(6000, 400 * 2 ** attempt) + Math.floor(Math.random() * 150);
        log('warn', 'Gemini LLM request failed; retrying with backoff', {
          model: this.model,
          attempt: attempt + 1,
          maxRetries: this.maxRetries,
          backoffMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await sleep(backoffMs);
      }
    }

    if (isQuotaError(lastError)) {
      throw new LlmServiceError(
        429,
        'LLM_QUOTA_EXHAUSTED',
        'Gemini API quota has been exhausted. Check your Gemini API billing/quota limits and retry later.',
        { model: this.model }
      );
    }

    if (isRateLimitError(lastError)) {
      throw new LlmServiceError(
        429,
        'LLM_RATE_LIMITED',
        'Gemini API rate limit exceeded. Wait a moment before retrying your research query.',
        { model: this.model }
      );
    }

    if (isTimeoutError(lastError)) {
      throw new LlmServiceError(
        504,
        'LLM_TIMEOUT',
        `Gemini API request timed out after ${this.timeoutMs}ms.`,
        { model: this.model }
      );
    }

    throw new LlmServiceError(
      502,
      'LLM_PROVIDER_ERROR',
      `Gemini API request failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      { model: this.model }
    );
  }
}
