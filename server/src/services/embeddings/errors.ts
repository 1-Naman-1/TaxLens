import { AppError } from '../../utils/errors.js';

export type EmbeddingErrorCode =
  | 'EMBEDDING_CONFIG_MISSING'
  | 'EMBEDDING_QUOTA_EXHAUSTED'
  | 'EMBEDDING_TIMEOUT'
  | 'EMBEDDING_PROVIDER_ERROR';

export class EmbeddingServiceError extends AppError {
  constructor(statusCode: number, code: EmbeddingErrorCode, message: string, details?: unknown) {
    super(statusCode, code, message, details);
    this.name = 'EmbeddingServiceError';
  }
}
