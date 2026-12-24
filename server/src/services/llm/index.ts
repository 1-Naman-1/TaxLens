import { getEnv } from '../../config/env.js';
import type { LlmService } from '../interfaces/index.js';
import { LlmServiceError } from './errors.js';
import { GeminiLlmService } from './geminiLlmService.js';
import { MockDeterministicLlmService } from './mockLlmService.js';

export { LlmServiceError, type LlmErrorCode } from './errors.js';
export { GeminiLlmService, type GeminiLlmOptions } from './geminiLlmService.js';
export { MockDeterministicLlmService } from './mockLlmService.js';

/**
 * Resolves the configured pluggable LLM provider.
 * Defaults to Gemini in production; MockDeterministicLlmService is ONLY active when
 * LLM_PROVIDER=mock is explicitly set (for offline dev/automated tests).
 */
export function createLlmService(): LlmService {
  const env = getEnv();

  if (env.LLM_PROVIDER === 'mock') {
    return new MockDeterministicLlmService();
  }

  if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY.trim().length === 0) {
    throw new LlmServiceError(
      503,
      'LLM_CONFIG_MISSING',
      'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in server/.env or set LLM_PROVIDER=mock for offline development.'
    );
  }

  return new GeminiLlmService({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
    timeoutMs: env.GEMINI_LLM_TIMEOUT_MS,
    maxRetries: env.GEMINI_LLM_MAX_RETRIES,
  });
}
