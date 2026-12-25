import { GoogleGenAI } from '@google/genai';
import type {
  EmbeddingBatchResult,
  EmbeddingService,
  EmbeddingTaskType,
  LlmTokenUsage,
} from '../interfaces/index.js';
import { log } from '../../utils/logger.js';
import { classifyErrorToUsageStatus, recordUsage } from '../usage/index.js';
import { EmbeddingServiceError } from './errors.js';

export interface GeminiEmbeddingOptions {
  apiKey: string;
  model?: string;
  dimensions?: number;
  batchSize?: number;
  batchDelayMs?: number;
  maxRetries?: number;
  timeoutMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function estimateTokens(texts: string[]): number {
  return texts.reduce((sum, text) => sum + Math.max(1, Math.ceil(text.length / 4)), 0);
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
  const status = getHttpStatus(err);
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('429')
  );
}

function isRetryableError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 429 || (status !== null && status >= 500 && status <= 599)) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    isQuotaError(err) ||
    msg.includes('timeout') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('unavailable') ||
    msg.includes('503') ||
    msg.includes('500')
  );
}

function isTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('timeout') || msg.includes('aborted') || msg.includes('etimedout');
}

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => v / norm);
}

/**
 * Gemini API embedding adapter built on the official @google/genai SDK.
 * Includes free-tier-safe batching, inter-batch throttling, and bounded exponential backoff.
 */
export class GeminiEmbeddingService implements EmbeddingService {
  readonly provider = 'gemini' as const;
  readonly model: string;
  readonly dimensions: number;
  private readonly batchSize: number;
  private readonly batchDelayMs: number;
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly client: GoogleGenAI;

  constructor(options: GeminiEmbeddingOptions) {
    if (!options.apiKey || options.apiKey.trim().length === 0) {
      throw new EmbeddingServiceError(
        503,
        'EMBEDDING_CONFIG_MISSING',
        'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in server/.env or switch EMBEDDING_PROVIDER=mock for offline development.'
      );
    }

    this.model = options.model ?? 'gemini-embedding-001';
    this.dimensions = options.dimensions ?? 768;
    this.batchSize = Math.max(1, options.batchSize ?? 16);
    this.batchDelayMs = Math.max(0, options.batchDelayMs ?? 250);
    this.maxRetries = Math.max(0, options.maxRetries ?? 3);
    this.timeoutMs = Math.max(1000, options.timeoutMs ?? 30000);
    this.client = new GoogleGenAI({ apiKey: options.apiKey.trim() });
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingBatchResult> {
    if (texts.length === 0) {
      return {
        vectors: [],
        model: this.model,
        dimensions: this.dimensions,
        usage: { inputTokens: 0, outputTokens: 0, model: this.model },
      };
    }

    const startedAt = Date.now();
    const estimatedInputTokens = estimateTokens(texts);
    try {
      const allVectors: number[][] = [];
      for (let offset = 0; offset < texts.length; offset += this.batchSize) {
        const batch = texts.slice(offset, offset + this.batchSize);
        const batchVectors = await this.embedBatchWithRetry(batch, 'RETRIEVAL_DOCUMENT');
        allVectors.push(...batchVectors);

        if (offset + this.batchSize < texts.length && this.batchDelayMs > 0) {
          await sleep(this.batchDelayMs);
        }
      }

      const usage: LlmTokenUsage = {
        inputTokens: estimatedInputTokens,
        outputTokens: 0,
        model: this.model,
      };

      void recordUsage({
        provider: this.provider,
        model: this.model,
        operationType: 'EMBEDDING_DOCUMENT',
        inputTokens: usage.inputTokens,
        outputTokens: 0,
        requestStatus: 'SUCCESS',
        durationMs: Date.now() - startedAt,
        errorCode: null,
        estimatedCostInr: null,
        estimatedCostUsd: null,
      });

      return {
        vectors: allVectors,
        model: this.model,
        dimensions: allVectors[0]?.length ?? this.dimensions,
        usage,
      };
    } catch (err) {
      const code = err instanceof EmbeddingServiceError ? err.code : 'EMBEDDING_PROVIDER_ERROR';
      const classified = classifyErrorToUsageStatus(code, err);
      void recordUsage({
        provider: this.provider,
        model: this.model,
        operationType: 'EMBEDDING_DOCUMENT',
        inputTokens: null,
        outputTokens: null,
        requestStatus: classified.requestStatus,
        durationMs: Date.now() - startedAt,
        errorCode: classified.errorCode,
        estimatedCostInr: null,
        estimatedCostUsd: null,
      });
      throw err;
    }
  }

  async embedQuery(
    text: string
  ): Promise<{ vector: number[]; model: string; dimensions: number; usage: LlmTokenUsage }> {
    const trimmed = text.trim();
    if (!trimmed) {
      throw new EmbeddingServiceError(
        400,
        'EMBEDDING_PROVIDER_ERROR',
        'Cannot generate an embedding for an empty query.'
      );
    }

    const startedAt = Date.now();
    try {
      const vectors = await this.embedBatchWithRetry([trimmed], 'RETRIEVAL_QUERY');
      const vector = vectors[0];
      if (!vector || vector.length === 0) {
        throw new EmbeddingServiceError(
          502,
          'EMBEDDING_PROVIDER_ERROR',
          'Gemini returned an empty embedding vector for the query.'
        );
      }

      const inputTokens = estimateTokens([trimmed]);
      void recordUsage({
        provider: this.provider,
        model: this.model,
        operationType: 'EMBEDDING_QUERY',
        inputTokens,
        outputTokens: 0,
        requestStatus: 'SUCCESS',
        durationMs: Date.now() - startedAt,
        errorCode: null,
        estimatedCostInr: null,
        estimatedCostUsd: null,
      });

      return {
        vector,
        model: this.model,
        dimensions: vector.length,
        usage: {
          inputTokens,
          outputTokens: 0,
          model: this.model,
        },
      };
    } catch (err) {
      const code = err instanceof EmbeddingServiceError ? err.code : 'EMBEDDING_PROVIDER_ERROR';
      const classified = classifyErrorToUsageStatus(code, err);
      void recordUsage({
        provider: this.provider,
        model: this.model,
        operationType: 'EMBEDDING_QUERY',
        inputTokens: null,
        outputTokens: null,
        requestStatus: classified.requestStatus,
        durationMs: Date.now() - startedAt,
        errorCode: classified.errorCode,
        estimatedCostInr: null,
        estimatedCostUsd: null,
      });
      throw err;
    }
  }

  private async embedBatchWithRetry(
    batch: string[],
    taskType: EmbeddingTaskType
  ): Promise<number[][]> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);

        let response;
        try {
          response = await this.client.models.embedContent({
            model: this.model,
            contents: batch,
            config: {
              taskType,
              outputDimensionality: this.dimensions,
              abortSignal: controller.signal,
            },
          });
        } finally {
          clearTimeout(timer);
        }

        const rawEmbeddings = response.embeddings ?? [];
        if (rawEmbeddings.length !== batch.length) {
          throw new EmbeddingServiceError(
            502,
            'EMBEDDING_PROVIDER_ERROR',
            `Gemini returned ${rawEmbeddings.length} embeddings for a batch of ${batch.length} texts.`
          );
        }

        return rawEmbeddings.map((item, idx) => {
          const values = item.values;
          if (!Array.isArray(values) || values.length === 0) {
            throw new EmbeddingServiceError(
              502,
              'EMBEDDING_PROVIDER_ERROR',
              `Gemini returned missing embedding values at batch index ${idx}.`
            );
          }
          // Normalize truncated embeddings per Google Gemini guidance when outputDimensionality < default
          return l2Normalize(values);
        });
      } catch (err) {
        lastError = err;
        if (err instanceof EmbeddingServiceError) {
          throw err;
        }

        const retryable = isRetryableError(err);
        if (!retryable || attempt === this.maxRetries) {
          break;
        }

        const backoffMs = Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 200);
        log('warn', 'Gemini embedding request failed; retrying with backoff', {
          model: this.model,
          taskType,
          attempt: attempt + 1,
          maxRetries: this.maxRetries,
          backoffMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await sleep(backoffMs);
      }
    }

    if (isQuotaError(lastError)) {
      throw new EmbeddingServiceError(
        429,
        'EMBEDDING_QUOTA_EXHAUSTED',
        'Gemini embedding API quota or rate limit was exhausted. Wait and retry or reduce batch size.',
        { model: this.model }
      );
    }

    if (isTimeoutError(lastError)) {
      throw new EmbeddingServiceError(
        504,
        'EMBEDDING_TIMEOUT',
        `Gemini embedding API timed out after ${this.timeoutMs}ms.`,
        { model: this.model }
      );
    }

    throw new EmbeddingServiceError(
      502,
      'EMBEDDING_PROVIDER_ERROR',
      `Gemini embedding API request failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
      { model: this.model }
    );
  }
}
