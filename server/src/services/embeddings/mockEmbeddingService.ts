import crypto from 'node:crypto';
import type {
  EmbeddingBatchResult,
  EmbeddingService,
  LlmTokenUsage,
} from '../interfaces/index.js';
import { recordUsage } from '../usage/index.js';

/**
 * Deterministic offline embedding adapter used ONLY in automated Vitest suites
 * or explicit EMBEDDING_PROVIDER=mock local development. Never used silently in production.
 *
 * Hashes normalized tokens and character trigrams into a fixed-dimension L2-normalized vector
 * so identical/overlapping terms yield higher cosine similarity deterministically with zero API calls.
 */
export class MockDeterministicEmbeddingService implements EmbeddingService {
  readonly provider = 'mock' as const;
  readonly model: string;
  readonly dimensions: number;
  public callCount = 0;

  constructor(options?: { model?: string; dimensions?: number }) {
    this.model = options?.model ?? 'mock-deterministic-v1';
    this.dimensions = options?.dimensions ?? 128;
  }

  private vectorize(text: string): number[] {
    const vec = new Array<number>(this.dimensions).fill(0);
    const cleaned = text.toLowerCase().trim();
    if (!cleaned) return vec;

    const tokens = cleaned.match(/[a-z0-9()./-]+/g) ?? [cleaned];
    for (const token of tokens) {
      this.addFeature(vec, `tok:${token}`, 2.0);
      if (token.length >= 4) {
        for (let i = 0; i <= token.length - 3; i++) {
          this.addFeature(vec, `tri:${token.slice(i, i + 3)}`, 0.35);
        }
      }
    }

    const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0));
    if (norm === 0) {
      vec[0] = 1;
      return vec;
    }
    return vec.map((v) => v / norm);
  }

  private addFeature(vec: number[], feature: string, weight: number): void {
    const digest = crypto.createHash('sha256').update(feature).digest();
    const idx = digest.readUInt32BE(0) % this.dimensions;
    const sign = (digest[4]! & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  }

  async embedDocuments(texts: string[]): Promise<EmbeddingBatchResult> {
    const startedAt = Date.now();
    this.callCount += texts.length;
    const vectors = texts.map((t) => this.vectorize(t));
    const usage: LlmTokenUsage = {
      inputTokens: texts.reduce((sum, t) => sum + Math.max(1, Math.ceil(t.length / 4)), 0),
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
      vectors,
      model: this.model,
      dimensions: this.dimensions,
      usage,
    };
  }

  async embedQuery(
    text: string
  ): Promise<{ vector: number[]; model: string; dimensions: number; usage: LlmTokenUsage }> {
    const startedAt = Date.now();
    this.callCount += 1;
    const vector = this.vectorize(text);
    const inputTokens = Math.max(1, Math.ceil(text.length / 4));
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
      dimensions: this.dimensions,
      usage: {
        inputTokens,
        outputTokens: 0,
        model: this.model,
      },
    };
  }
}
