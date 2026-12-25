import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { getEnv } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { requireAuth } from './middleware/requireAuth.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { ingestionJobsRouter } from './routes/ingestionJobs.js';
import { provisionsRouter } from './routes/provisions.js';
import { researchRouter } from './routes/research.js';
import { retrievalRouter } from './routes/retrieval.js';
import { settingsRouter } from './routes/settings.js';
import { sourcesRouter } from './routes/sources.js';
import { runWithUsageContext } from './services/usage/index.js';
import { AppError } from './utils/errors.js';

/**
 * Builds and configures the Express application instance without binding to a network port.
 */
export function createApp(): Express {
  const env = getEnv();
  const app = express();

  if (env.NODE_ENV === 'production' || env.COOKIE_SECURE) {
    app.set('trust proxy', 1);
  }

  app.use(helmet());

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (env.CLIENT_ORIGIN.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(requestLogger);

  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) => {
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.'));
    },
  });
  app.use('/api', apiLimiter);

  // Public endpoints
  app.use('/api/health', healthRouter);
  app.use('/api/auth', authRouter);

  // Guard any other /api/* paths by default so unauthenticated routes cannot slip in
  app.use('/api', requireAuth);

  // Attribute downstream AI/embedding UsageRecord entries to the authenticated user
  app.use('/api', (req, _res, next) => {
    if (req.user?.id) {
      runWithUsageContext({ userId: req.user.id }, () => next());
      return;
    }
    next();
  });

  // Protected Phase 2–8 routes
  app.use('/api/sources', sourcesRouter);
  app.use('/api/ingestion-jobs', ingestionJobsRouter);
  app.use('/api/provisions', provisionsRouter);
  app.use('/api/retrieval', retrievalRouter);
  app.use('/api/research', researchRouter);
  app.use('/api/settings', settingsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
