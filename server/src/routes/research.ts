import { Router, type Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { ResearchMessage, toResearchMessageDTO } from '../models/ResearchMessage.js';
import { ResearchResult, toResearchResultDTO } from '../models/ResearchResult.js';
import {
  ResearchSession,
  toResearchSessionDTO,
  type ResearchSessionStatus,
} from '../models/ResearchSession.js';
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
 * POST /api/research/analyze
 * Phase 5 intake: runs Query Understanding + Fact Extraction, Deterministic Temporal Resolution
 * with corpus enrichment, and Research Query Planning. Does NOT generate a final LLM legal answer.
 */
researchRouter.post(
  '/analyze',
  validateBody(analyzeRequestSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof analyzeRequestSchema>;
    const userId = new mongoose.Types.ObjectId(req.user!.id);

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
