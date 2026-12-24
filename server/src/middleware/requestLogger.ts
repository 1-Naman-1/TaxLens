import type { NextFunction, Request, Response } from 'express';
import { log } from '../utils/logger.js';

/**
 * Logs HTTP method, path, status, and latency only — never cookies, headers, bodies, or credentials.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    log('info', 'http_request', {
      method: req.method,
      path: req.originalUrl.split('?')[0],
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    });
  });

  next();
}
