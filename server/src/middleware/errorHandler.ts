import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../utils/errors.js';
import { log } from '../utils/logger.js';

/**
 * Fallback 404 handler for unknown API endpoints.
 */
export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.path}`));
}

/**
 * Centralized Express error handler returning uniform JSON error envelopes.
 */
export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Handle malformed JSON body errors from express.json()
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      },
    });
    return;
  }

  // Handle oversized JSON payloads cleanly (body-parser / express.json)
  if (
    typeof err === 'object' &&
    err !== null &&
    ('type' in err && (err as { type?: string }).type === 'entity.too.large')
  ) {
    res.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the maximum allowed size.',
      },
    });
    return;
  }

  log('error', 'unhandled_server_error', {
    error: err instanceof Error ? err : new Error(String(err)),
  });

  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
    },
  });
}
