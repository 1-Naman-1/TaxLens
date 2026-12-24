import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import {
  INGESTION_JOB_STATUSES,
  IngestionJob,
  toIngestionJobDTO,
} from '../models/IngestionJob.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const ingestionJobsRouter = Router();

const listJobsQuerySchema = z.object({
  status: z.enum(INGESTION_JOB_STATUSES).optional(),
  legalDocumentId: z.string().trim().optional(),
  limit: z.coerce.number().int().positive().max(100).default(50),
});

ingestionJobsRouter.use(requireAuth);

/**
 * GET /api/ingestion-jobs
 * Lists recent ingestion jobs with optional status and document filters.
 */
ingestionJobsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listJobsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid ingestion jobs query parameters.');
    }

    const filter: Record<string, unknown> = {};
    if (parsed.data.status) {
      filter.status = parsed.data.status;
    }
    if (parsed.data.legalDocumentId) {
      if (!mongoose.isValidObjectId(parsed.data.legalDocumentId)) {
        throw new AppError(400, 'INVALID_SOURCE_ID', 'Invalid legalDocumentId filter.');
      }
      filter.legalDocumentId = parsed.data.legalDocumentId;
    }

    const jobs = await IngestionJob.find(filter)
      .sort({ createdAt: -1 })
      .limit(parsed.data.limit);

    res.status(200).json({
      jobs: jobs.map(toIngestionJobDTO),
    });
  })
);
