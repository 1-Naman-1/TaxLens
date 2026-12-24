import { AppError } from '../../utils/errors.js';

export type VectorStoreErrorCode =
  | 'VECTOR_STORE_CONFIG_MISSING'
  | 'VECTOR_STORE_UNAVAILABLE'
  | 'VECTOR_STORE_ERROR';

export class VectorStoreError extends AppError {
  constructor(statusCode: number, code: VectorStoreErrorCode, message: string, details?: unknown) {
    super(statusCode, code, message, details);
    this.name = 'VectorStoreError';
  }
}
