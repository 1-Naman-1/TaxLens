import { AppError } from '../../utils/errors.js';

export type LlmErrorCode =
  | 'LLM_CONFIG_MISSING'
  | 'LLM_QUOTA_EXHAUSTED'
  | 'LLM_RATE_LIMITED'
  | 'LLM_TIMEOUT'
  | 'LLM_INVALID_OUTPUT'
  | 'LLM_PROVIDER_ERROR';

export class LlmServiceError extends AppError {
  constructor(statusCode: number, code: LlmErrorCode, message: string, details?: unknown) {
    super(statusCode, code, message, details);
    this.name = 'LlmServiceError';
  }
}
