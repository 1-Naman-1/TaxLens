import { Router } from 'express';
import { getDatabaseStatus } from '../db/mongo.js';

export const healthRouter = Router();

/**
 * Reports backend process and MongoDB Atlas connection status.
 */
healthRouter.get('/', (_req, res) => {
  const db = getDatabaseStatus();
  const statusCode = db.connected ? 200 : 503;

  res.status(statusCode).json({
    status: db.connected ? 'ok' : 'degraded',
    service: 'taxlens-india-api',
    db,
    timestamp: new Date().toISOString(),
  });
});
