import { getEnv } from '../../config/env.js';
import type { EmbeddingService } from '../interfaces/index.js';
import { EmbeddingServiceError } from './errors.js';
import { GeminiEmbeddingService } from './geminiEmbeddingService.js';
import { MockDeterministicEmbeddingService } from './mockEmbeddingService.js';

export { EmbeddingServiceError } from './errors.js';
export { GeminiEmbeddingService } from './geminiEmbeddingService.js';
export { MockDeterministicEmbeddingService } from './mockEmbeddingService.js';

export function createEmbeddingService(overrideProvider?: 'gemini' | 'mock'): EmbeddingService {
  const env = getEnv();
  const provider = overrideProvider ?? env.EMBEDDING_PROVIDER;

  if (provider === 'mock') {
    return new MockDeterministicEmbeddingService({
      model: env.EMBEDDING_PROVIDER === 'mock' ? 'mock-deterministic-v1' : env.GEMINI_EMBEDDING_MODEL,
      dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    });
  }

  if (!env.GEMINI_API_KEY) {
    throw new EmbeddingServiceError(
      503,
      'EMBEDDING_CONFIG_MISSING',
      'GEMINI_API_KEY is missing. Configure GEMINI_API_KEY in server/.env or set EMBEDDING_PROVIDER=mock for offline testing.'
    );
  }

  return new GeminiEmbeddingService({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_EMBEDDING_MODEL,
    dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
    batchSize: env.GEMINI_EMBEDDING_BATCH_SIZE,
    batchDelayMs: env.GEMINI_EMBEDDING_BATCH_DELAY_MS,
    maxRetries: env.GEMINI_EMBEDDING_MAX_RETRIES,
    timeoutMs: env.GEMINI_EMBEDDING_TIMEOUT_MS,
  });
}
