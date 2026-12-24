import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { DOCUMENT_TYPES } from '../models/LegalDocument.js';
import { HybridLegalRetriever } from '../services/retrieval/index.js';
import { asyncHandler } from '../utils/errors.js';

export const retrievalRouter = Router();

const nullableStringField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const nullableDateField = z
  .union([z.string(), z.date(), z.null(), z.undefined()])
  .transform((val, ctx) => {
    if (val === null || val === undefined || val === '') return null;
    const date = val instanceof Date ? val : new Date(val.trim());
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid targetDate format. Use ISO-8601 date (YYYY-MM-DD).',
      });
      return z.NEVER;
    }
    return date;
  });

const retrievalSearchSchema = z.object({
  query: z.string().trim().min(2, 'Search query must be at least 2 characters.').max(1000),
  filters: z
    .object({
      actOrRulesName: nullableStringField.optional(),
      documentTypes: z.array(z.enum(DOCUMENT_TYPES)).optional(),
      maxSourceTier: z.coerce.number().int().min(1).max(5).optional(),
      identifier: nullableStringField.optional(),
      targetDate: nullableDateField.optional(),
      includeUnknownDates: z.boolean().optional().default(true),
    })
    .optional(),
  topK: z.coerce.number().int().min(1).max(20).optional().default(8),
  expandParentContext: z.boolean().optional().default(true),
  maxContextChars: z.coerce.number().int().min(500).max(100000).optional(),
});

retrievalRouter.use(requireAuth);

/**
 * POST /api/retrieval/search
 * Protected hybrid retrieval inspection endpoint (Vector + BM25 + RRF + Reranking + Parent Expansion).
 */
retrievalRouter.post(
  '/search',
  validateBody(retrievalSearchSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof retrievalSearchSchema>;
    const retriever = new HybridLegalRetriever();
    const result = await retriever.search({
      query: body.query,
      filters: body.filters
        ? {
            actOrRulesName: body.filters.actOrRulesName ?? undefined,
            documentTypes:
              body.filters.documentTypes && body.filters.documentTypes.length > 0
                ? body.filters.documentTypes
                : undefined,
            maxSourceTier: body.filters.maxSourceTier as 1 | 2 | 3 | 4 | 5 | undefined,
            identifier: body.filters.identifier ?? undefined,
            targetDate: body.filters.targetDate ?? undefined,
            includeUnknownDates: body.filters.includeUnknownDates,
          }
        : undefined,
      topK: body.topK,
      expandParentContext: body.expandParentContext,
      maxContextChars: body.maxContextChars,
    });

    res.status(200).json(result);
  })
);
