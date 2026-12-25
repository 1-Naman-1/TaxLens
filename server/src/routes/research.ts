import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { ResearchMessage, toResearchMessageDTO } from '../models/ResearchMessage.js';
import { ResearchResult, toResearchResultDTO } from '../models/ResearchResult.js';
import {
  RESEARCH_SESSION_STATUSES,
  ResearchSession,
  toResearchSessionDTO,
  type ResearchSessionStatus,
} from '../models/ResearchSession.js';
import { UsageRecord } from '../models/UsageRecord.js';
import {
  buildPdfFilename,
  generateResearchReportPdf,
} from '../services/export/index.js';
import {
  analyzeQueryWithLlm,
  buildResearchQueryPlan,
  datesSchema,
  mergeClarificationIntoStructuredQuery,
  previewQueryPlanCandidates,
  type StructuredQueryRepresentation,
  type TemporalResolution,
} from '../services/research/index.js';
import {
  enrichTemporalResolutionWithCorpus,
  resolveTemporalApplicability,
} from '../services/temporal/index.js';
import { setCurrentUsageSessionId } from '../services/usage/index.js';
import {
  executeResearchWorkflow,
  type WorkflowStageEvent,
} from '../services/workflow/index.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const researchRouter = Router();

const analyzeRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(5, 'Research query must be at least 5 characters.')
    .max(4000, 'Research query must not exceed 4,000 characters.'),
  sessionId: z.string().trim().optional(),
  includePreview: z.boolean().optional().default(true),
});

const clarifyRequestSchema = z.object({
  answers: z.string().trim().max(4000).optional(),
  updatedFacts: z.record(z.string().trim().min(1), z.string().max(1000)).optional(),
  confirmedFactKeys: z.array(z.string().trim().min(1)).max(50).optional(),
  updatedDates: datesSchema.partial().optional(),
  proceedWithAssumptions: z.boolean().optional().default(false),
  includePreview: z.boolean().optional().default(true),
});

const runResearchRequestSchema = z.object({
  proceedWithAssumptions: z.boolean().optional().default(false),
  maxEvidenceChunks: z.number().int().min(1).max(20).optional(),
  maxContextChars: z.number().int().min(1000).max(60000).optional(),
});

const executeResearchRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(5, 'Research query must be at least 5 characters.')
    .max(4000, 'Research query must not exceed 4,000 characters.'),
  proceedWithAssumptions: z.boolean().optional().default(false),
  maxEvidenceChunks: z.number().int().min(1).max(20).optional(),
  maxContextChars: z.number().int().min(1000).max(60000).optional(),
});

const historyQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: z.enum(RESEARCH_SESSION_STATUSES).optional(),
  actFilter: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(20),
});

const renameSessionSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Title cannot be empty.')
    .max(200, 'Title must not exceed 200 characters.'),
});

const bulkDeleteHistorySchema = z.object({
  confirm: z.literal('DELETE_ALL_RESEARCH', {
    errorMap: () => ({
      message: 'Confirmation must equal "DELETE_ALL_RESEARCH" to delete all research history.',
    }),
  }),
});

const researchActionRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anonymous',
  handler: (_req, _res, next) => {
    next(
      new AppError(
        429,
        'RATE_LIMITED',
        'Research request rate limit reached. Free-tier AI quotas are limited — please wait a few minutes before retrying.'
      )
    );
  },
});

const exportPdfRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? req.ip ?? 'anonymous',
  handler: (_req, _res, next) => {
    next(
      new AppError(
        429,
        'RATE_LIMITED',
        'Too many PDF export requests. Please wait a moment and try again.'
      )
    );
  },
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function truncatePreview(text: string, maxLen = 200): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

function extractCandidateActsFromSession(session: {
  activeTemporalResolution?: Record<string, unknown> | null;
}): string[] {
  const raw = session.activeTemporalResolution?.candidateLegislation;
  if (!Array.isArray(raw)) return [];
  const names = raw
    .map((item) =>
      item && typeof item === 'object' && 'actOrRulesName' in item
        ? String((item as { actOrRulesName?: unknown }).actOrRulesName ?? '').trim()
        : ''
    )
    .filter(Boolean);
  return Array.from(new Set(names));
}

function wantsSseStream(req: { headers: { accept?: string }; query: Record<string, unknown> }): boolean {
  const accept = req.headers.accept ?? '';
  return accept.includes('text/event-stream') || req.query.stream === 'true';
}

function initSseResponse(res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
}

function writeSseEvent(res: Response, eventName: string, data: unknown): void {
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
}

function determineSessionStatus(
  structuredQuery: StructuredQueryRepresentation,
  temporalResolution: TemporalResolution,
  proceedWithAssumptions: boolean
): ResearchSessionStatus {
  if (proceedWithAssumptions) {
    return 'READY_FOR_RESEARCH';
  }
  const hasCriticalMissing = structuredQuery.missingMaterialFacts.some(
    (m) => m.priority === 'CRITICAL'
  );
  if (hasCriticalMissing || temporalResolution.evidenceStatus === 'UNRESOLVED') {
    return 'AWAITING_CLARIFICATION';
  }
  return 'READY_FOR_RESEARCH';
}

function assertValidObjectId(rawId: string, label: string): void {
  if (!mongoose.Types.ObjectId.isValid(rawId)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid ${label} format.`);
  }
}

researchRouter.use(requireAuth);

/**
 * GET /api/research/history
 * Lists saved ResearchSession records owned by the user with search, status/act filters,
 * pagination, and lightweight summary card metadata (FR-12).
 */
researchRouter.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'Invalid history query parameters.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      );
    }

    const { search, status, actFilter, page, limit } = parsed.data;
    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const filter: Record<string, unknown> = { userId };

    if (status) {
      filter.status = status;
    }
    if (search) {
      const rx = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ title: rx }, { originalQuery: rx }];
    }

    const allSessions = await ResearchSession.find(filter).sort({ updatedAt: -1 });

    // Optional actFilter matched against candidateLegislation act names
    const filteredSessions = actFilter
      ? allSessions.filter((s) =>
          extractCandidateActsFromSession(s).some((name) =>
            name.toLowerCase().includes(actFilter.toLowerCase())
          )
        )
      : allSessions;

    const total = filteredSessions.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const startIdx = (page - 1) * limit;
    const pageSessions = filteredSessions.slice(startIdx, startIdx + limit);

    const sessionIds = pageSessions.map((s) => s._id);
    const latestResults =
      sessionIds.length > 0
        ? await ResearchResult.find({ sessionId: { $in: sessionIds } }).sort({ runNumber: -1 })
        : [];

    const latestBySession = new Map<string, (typeof latestResults)[number]>();
    for (const r of latestResults) {
      const sid = String(r.sessionId);
      if (!latestBySession.has(sid)) {
        latestBySession.set(sid, r);
      }
    }

    const items = pageSessions.map((s) => {
      const sid = s.id ?? String(s._id);
      const latest = latestBySession.get(sid);
      const latestVerificationStatus = latest
        ? latest.verificationResults?.overallStatus ?? latest.status
        : null;
      const sourceCount = latest ? (latest.retrievedEvidence?.length ?? 0) : 0;

      return {
        id: sid,
        title: s.title,
        originalQuery: truncatePreview(s.originalQuery, 200),
        status: s.status,
        candidateActs: extractCandidateActsFromSession(s),
        latestVerificationStatus,
        sourceCount,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    });

    res.status(200).json({
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  })
);

/**
 * DELETE /api/research/history
 * Bulk deletion control for Settings (Section 11.2 G & 12.2).
 * Requires explicit confirmation payload { confirm: "DELETE_ALL_RESEARCH" }.
 */
researchRouter.delete(
  '/history',
  validateBody(bulkDeleteHistorySchema),
  asyncHandler(async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const sessions = await ResearchSession.find({ userId }).select('_id');
    const sessionIds = sessions.map((s) => s._id);

    const [deletedMessages, deletedResults, deletedSessions] = await Promise.all([
      sessionIds.length > 0
        ? ResearchMessage.deleteMany({ sessionId: { $in: sessionIds } })
        : { deletedCount: 0 },
      sessionIds.length > 0
        ? ResearchResult.deleteMany({ sessionId: { $in: sessionIds } })
        : { deletedCount: 0 },
      ResearchSession.deleteMany({ userId }),
    ]);

    if (sessionIds.length > 0 && typeof UsageRecord.updateMany === 'function') {
      await UsageRecord.updateMany(
        { userId, sessionId: { $in: sessionIds } },
        { $set: { sessionId: null } }
      ).catch(() => undefined);
    }

    res.status(200).json({
      deletedSessions: deletedSessions.deletedCount ?? sessionIds.length,
      deletedMessages: deletedMessages.deletedCount ?? 0,
      deletedResults: deletedResults.deletedCount ?? 0,
    });
  })
);

/**
 * POST /api/research/analyze
 * Phase 5 intake: runs Query Understanding + Fact Extraction, Deterministic Temporal Resolution
 * with corpus enrichment, and Research Query Planning. Does NOT generate a final LLM legal answer.
 */
researchRouter.post(
  '/analyze',
  researchActionRateLimiter,
  validateBody(analyzeRequestSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof analyzeRequestSchema>;
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    if (body.sessionId) {
      setCurrentUsageSessionId(body.sessionId);
    }

    // Execute LLM extraction BEFORE mutating session state so provider errors never corrupt DB.
    const extraction = await analyzeQueryWithLlm(body.query);

    const baseTemporal = resolveTemporalApplicability({
      dates: extraction.structuredQuery.dates,
      researchContext: extraction.structuredQuery.researchContext,
      queryText: extraction.structuredQuery.originalQuery,
    });

    const temporalResolution = await enrichTemporalResolutionWithCorpus(
      baseTemporal,
      extraction.structuredQuery
    );

    const queryPlan = buildResearchQueryPlan(extraction.structuredQuery, temporalResolution);
    const status = determineSessionStatus(extraction.structuredQuery, temporalResolution, false);

    let session;
    if (body.sessionId) {
      assertValidObjectId(body.sessionId, 'sessionId');
      session = await ResearchSession.findOne({ _id: body.sessionId, userId });
      if (!session) {
        throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
      }
      session.title = extraction.title;
      session.originalQuery = extraction.structuredQuery.originalQuery;
      session.status = status;
      session.activeStructuredQuery = extraction.structuredQuery as unknown as Record<string, unknown>;
      session.activeTemporalResolution = temporalResolution as unknown as Record<string, unknown>;
      session.activeQueryPlan = queryPlan as unknown as Record<string, unknown>;
      await session.save();
    } else {
      session = new ResearchSession({
        userId,
        title: extraction.title,
        originalQuery: extraction.structuredQuery.originalQuery,
        status,
        activeStructuredQuery: extraction.structuredQuery,
        activeTemporalResolution: temporalResolution,
        activeQueryPlan: queryPlan,
      });
      await session.save();
    }

    const userMsg = new ResearchMessage({
      sessionId: session._id,
      role: 'USER',
      content: extraction.structuredQuery.originalQuery,
      extractedFacts: {
        suppliedFacts: extraction.structuredQuery.suppliedFacts,
        inferredFacts: extraction.structuredQuery.inferredFacts,
      },
      confirmedFacts: [],
      assumptions: [],
      clarificationQuestions: [],
    });
    await userMsg.save();

    if (status === 'AWAITING_CLARIFICATION' && extraction.clarificationQuestions.length > 0) {
      const clarMsg = new ResearchMessage({
        sessionId: session._id,
        role: 'SYSTEM_CLARIFICATION',
        content:
          'Additional material facts or period details are required before running full legal research.',
        extractedFacts: [],
        confirmedFacts: [],
        assumptions: [],
        clarificationQuestions: extraction.clarificationQuestions,
      });
      await clarMsg.save();
    }

    setCurrentUsageSessionId(session.id ?? String(session._id));

    const preview = body.includePreview
      ? await previewQueryPlanCandidates(queryPlan)
      : { candidates: [], degraded: false, degradedReasons: [] };

    res.status(200).json({
      sessionId: session.id ?? String(session._id),
      title: session.title,
      status: session.status,
      structuredQuery: extraction.structuredQuery,
      clarificationQuestions: extraction.clarificationQuestions,
      temporalResolution,
      queryPlan,
      previewCandidates: preview.candidates,
      previewDegraded: preview.degraded,
      previewDegradedReasons: preview.degradedReasons,
      usage: extraction.usage,
    });
  })
);

/**
 * POST /api/research/:sessionId/clarify
 * Merges user clarification replies, inline fact edits, confirmations, and date updates
 * while preserving supplied vs inferred vs confirmed provenance.
 */
researchRouter.post(
  '/:sessionId/clarify',
  validateBody(clarifyRequestSchema),
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    if (!session.activeStructuredQuery) {
      throw new AppError(
        409,
        'CONFLICT',
        'Research session has no structured query yet. Call /api/research/analyze first.'
      );
    }

    const body = req.body as z.infer<typeof clarifyRequestSchema>;
    const existingStructured = session.activeStructuredQuery as unknown as StructuredQueryRepresentation;

    const mergedStructured = mergeClarificationIntoStructuredQuery(existingStructured, {
      answers: body.answers,
      updatedFacts: body.updatedFacts,
      confirmedFactKeys: body.confirmedFactKeys,
      updatedDates: body.updatedDates,
      proceedWithAssumptions: body.proceedWithAssumptions,
    });

    const baseTemporal = resolveTemporalApplicability({
      dates: mergedStructured.dates,
      researchContext: mergedStructured.researchContext,
      queryText: mergedStructured.originalQuery,
    });

    const temporalResolution = await enrichTemporalResolutionWithCorpus(
      baseTemporal,
      mergedStructured
    );

    const queryPlan = buildResearchQueryPlan(mergedStructured, temporalResolution);
    const status = determineSessionStatus(
      mergedStructured,
      temporalResolution,
      Boolean(body.proceedWithAssumptions)
    );

    session.status = status;
    session.activeStructuredQuery = mergedStructured as unknown as Record<string, unknown>;
    session.activeTemporalResolution = temporalResolution as unknown as Record<string, unknown>;
    session.activeQueryPlan = queryPlan as unknown as Record<string, unknown>;
    await session.save();

    const userContentParts: string[] = [];
    if (body.answers) userContentParts.push(body.answers);
    if (body.updatedFacts && Object.keys(body.updatedFacts).length > 0) {
      userContentParts.push(
        `Updated facts: ${Object.entries(body.updatedFacts)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (body.updatedDates && Object.keys(body.updatedDates).length > 0) {
      userContentParts.push(
        `Updated dates: ${Object.entries(body.updatedDates)
          .filter(([, v]) => Boolean(v))
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`
      );
    }
    if (body.confirmedFactKeys && body.confirmedFactKeys.length > 0) {
      userContentParts.push(`Confirmed facts: ${body.confirmedFactKeys.join(', ')}`);
    }
    if (body.proceedWithAssumptions) {
      userContentParts.push('User chose to proceed with explicit unresolved assumptions logged.');
    }

    const userReplyMsg = new ResearchMessage({
      sessionId: session._id,
      role: 'USER',
      content: userContentParts.join(' | ') || 'Clarification submitted.',
      extractedFacts: {
        suppliedFacts: mergedStructured.suppliedFacts,
        inferredFacts: mergedStructured.inferredFacts,
      },
      confirmedFacts: mergedStructured.confirmedFacts,
      assumptions: mergedStructured.assumptions,
      clarificationQuestions: [],
    });
    await userReplyMsg.save();

    if (status === 'AWAITING_CLARIFICATION' && mergedStructured.missingMaterialFacts.length > 0) {
      const followUpMsg = new ResearchMessage({
        sessionId: session._id,
        role: 'SYSTEM_CLARIFICATION',
        content: 'Some critical facts or periods remain unresolved. Please clarify before proceeding.',
        extractedFacts: [],
        confirmedFacts: [],
        assumptions: mergedStructured.assumptions,
        clarificationQuestions: mergedStructured.missingMaterialFacts,
      });
      await followUpMsg.save();
    }

    const preview = body.includePreview
      ? await previewQueryPlanCandidates(queryPlan)
      : { candidates: [], degraded: false, degradedReasons: [] };

    res.status(200).json({
      sessionId: session.id ?? String(session._id),
      title: session.title,
      status: session.status,
      structuredQuery: mergedStructured,
      clarificationQuestions: mergedStructured.missingMaterialFacts,
      temporalResolution,
      queryPlan,
      previewCandidates: preview.candidates,
      previewDegraded: preview.degraded,
      previewDegradedReasons: preview.degradedReasons,
    });
  })
);

/**
 * POST /api/research/execute
 * Single-step Phase 6 entry point: runs Query Understanding + LangGraph workflow
 * immediately if critical facts/dates are complete, or halts cleanly at AWAITING_CLARIFICATION.
 * Supports Server-Sent Events when Accept: text/event-stream or ?stream=true.
 */
researchRouter.post(
  '/execute',
  researchActionRateLimiter,
  validateBody(executeResearchRequestSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof executeResearchRequestSchema>;
    const stream = wantsSseStream(req);

    if (stream) {
      initSseResponse(res);
    }

    const onStageEvent = (event: WorkflowStageEvent) => {
      if (stream) {
        writeSseEvent(res, 'stage', event);
      }
    };

    const output = await executeResearchWorkflow(
      {
        userId: req.user!.id,
        rawQuery: body.query,
        proceedWithAssumptions: body.proceedWithAssumptions,
        maxEvidenceChunks: body.maxEvidenceChunks,
        maxContextChars: body.maxContextChars,
      },
      { onStageEvent }
    );

    if (stream) {
      writeSseEvent(res, output.providerError ? 'workflow_error' : 'result', output);
      res.end();
      return;
    }

    if (output.providerError && !output.result) {
      const status = output.providerError.code === 'LLM_QUOTA_EXHAUSTED' ? 429 : 502;
      res.status(status).json(output);
      return;
    }

    res.status(200).json(output);
  })
);

/**
 * POST /api/research/:sessionId/run
 * Executes the Phase 6 stateful LangGraph workflow for an analyzed or clarified session.
 * Supports SSE live stage progress when Accept: text/event-stream or ?stream=true.
 */
researchRouter.post(
  '/:sessionId/run',
  researchActionRateLimiter,
  validateBody(runResearchRequestSchema),
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    if (!session.activeStructuredQuery) {
      throw new AppError(
        409,
        'CONFLICT',
        'Research session has no structured query yet. Call /api/research/analyze first.'
      );
    }

    const body = req.body as z.infer<typeof runResearchRequestSchema>;
    const stream = wantsSseStream(req);

    if (stream) {
      initSseResponse(res);
    }

    const onStageEvent = (event: WorkflowStageEvent) => {
      if (stream) {
        writeSseEvent(res, 'stage', event);
      }
    };

    const output = await executeResearchWorkflow(
      {
        sessionId,
        userId: req.user!.id,
        proceedWithAssumptions: body.proceedWithAssumptions,
        maxEvidenceChunks: body.maxEvidenceChunks,
        maxContextChars: body.maxContextChars,
      },
      { onStageEvent }
    );

    if (stream) {
      writeSseEvent(res, output.providerError ? 'workflow_error' : 'result', output);
      res.end();
      return;
    }

    res.status(200).json(output);
  })
);

/**
 * GET /api/research/:sessionId/results
 * Returns all persisted ResearchResult runs for the session (newest first)
 * including full retrievedEvidence provenance snapshots.
 */
researchRouter.get(
  '/:sessionId/results',
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    const results = await ResearchResult.find({ sessionId: session._id }).sort({
      runNumber: -1,
    });

    res.status(200).json({
      sessionId: session.id ?? String(session._id),
      results: results.map(toResearchResultDTO),
    });
  })
);

/**
 * GET /api/research/:sessionId/export/pdf
 * Exports the latest (or ?resultId=...) ResearchResult + ResearchSession as a printable PDF (FR-13).
 */
researchRouter.get(
  '/:sessionId/export/pdf',
  exportPdfRateLimiter,
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    const requestedResultId =
      typeof req.query.resultId === 'string' && req.query.resultId.trim()
        ? req.query.resultId.trim()
        : null;

    let resultDoc;
    if (requestedResultId) {
      assertValidObjectId(requestedResultId, 'resultId');
      resultDoc = await ResearchResult.findOne({
        _id: requestedResultId,
        sessionId: session._id,
      });
    } else {
      const latest = await ResearchResult.find({ sessionId: session._id })
        .sort({ runNumber: -1 })
        .limit(1);
      resultDoc = latest[0] ?? null;
    }

    if (!resultDoc) {
      throw new AppError(
        404,
        'NOT_FOUND',
        'No completed research result is available to export for this session.'
      );
    }

    const pdfBuffer = await generateResearchReportPdf({
      session: toResearchSessionDTO(session),
      result: toResearchResultDTO(resultDoc),
    });

    const filename = buildPdfFilename(session.title);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', String(pdfBuffer.byteLength));
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(pdfBuffer);
  })
);

/**
 * PATCH /api/research/:sessionId
 * Renames a saved research session's title cleanly (FR-12).
 */
researchRouter.patch(
  '/:sessionId',
  validateBody(renameSessionSchema),
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const { title } = req.body as z.infer<typeof renameSessionSchema>;

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    session.title = title;
    await session.save();

    res.status(200).json({
      session: toResearchSessionDTO(session),
    });
  })
);

/**
 * DELETE /api/research/:sessionId
 * Cascading delete of a single ResearchSession along with its messages & results,
 * unlinking UsageRecord.sessionId references so aggregate usage stays consistent (FR-12).
 */
researchRouter.delete(
  '/:sessionId',
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    const [deletedMessages, deletedResults] = await Promise.all([
      ResearchMessage.deleteMany({ sessionId: session._id }),
      ResearchResult.deleteMany({ sessionId: session._id }),
    ]);

    if (typeof UsageRecord.updateMany === 'function') {
      await UsageRecord.updateMany(
        { userId, sessionId: session._id },
        { $set: { sessionId: null } }
      ).catch(() => undefined);
    }

    await ResearchSession.deleteOne({ _id: session._id, userId });

    res.status(200).json({
      deletedSessionId: session.id ?? String(session._id),
      deletedMessages: deletedMessages.deletedCount ?? 0,
      deletedResults: deletedResults.deletedCount ?? 0,
    });
  })
);

/**
 * GET /api/research/:sessionId
 * Reloads a saved ResearchSession, its ordered ResearchMessage history, and latest ResearchResult.
 */
researchRouter.get(
  '/:sessionId',
  asyncHandler(async (req, res) => {
    const sessionId = req.params.sessionId ?? '';
    assertValidObjectId(sessionId, 'sessionId');
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    const session = await ResearchSession.findOne({ _id: sessionId, userId });
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', 'Research session not found.');
    }

    const [messages, latestResults] = await Promise.all([
      ResearchMessage.find({ sessionId: session._id }).sort({ createdAt: 1 }),
      ResearchResult.find({ sessionId: session._id }).sort({ runNumber: -1 }).limit(1),
    ]);

    const latestResult = latestResults[0] ? toResearchResultDTO(latestResults[0]) : null;

    res.status(200).json({
      session: toResearchSessionDTO(session),
      messages: messages.map(toResearchMessageDTO),
      latestResult,
    });
  })
);
