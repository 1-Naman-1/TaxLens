import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { getEnv } from '../../config/env.js';
import { LegalDocument, type LegalDocumentDoc } from '../../models/LegalDocument.js';
import { ResearchMessage } from '../../models/ResearchMessage.js';
import {
  ResearchResult,
  toResearchResultDTO,
  type GeneratedClaimItem,
  type ResearchResultDTO,
  type ResearchResultStatus,
  type RetrievedEvidenceItem,
  type StructuredResearchAnswer,
  type VerificationResults,
} from '../../models/ResearchResult.js';
import {
  ResearchSession,
  type ResearchSessionDoc,
  type ResearchSessionStatus,
} from '../../models/ResearchSession.js';
import { log } from '../../utils/logger.js';
import type { LlmService } from '../interfaces/index.js';
import { LlmServiceError } from '../llm/errors.js';
import {
  analyzeQueryWithLlm,
  buildInsufficientEvidenceResult,
  buildResearchQueryPlan,
  extractGeneratedClaims,
  synthesizeGroundedAnswer,
  type MissingMaterialFact,
  type PlannedRetrievalSubQuery,
  type ResearchQueryPlan,
  type StructuredQueryRepresentation,
  type TemporalResolution,
} from '../research/index.js';
import {
  HybridLegalRetriever,
  type RetrievedCandidateProvenance,
} from '../retrieval/hybridRetriever.js';
import { runWithUsageContext, setCurrentUsageSessionId } from '../usage/index.js';
import {
  enrichTemporalResolutionWithCorpus,
  resolveTemporalApplicability,
} from '../temporal/index.js';
import {
  verifyResearchResult,
  type RegistryLoader,
  type RegistrySnapshot,
} from '../verification/index.js';

export const WORKFLOW_STAGES = [
  'QUERY_UNDERSTANDING',
  'TEMPORAL_RESOLUTION',
  'QUERY_PLANNING',
  'HYBRID_RETRIEVAL',
  'ANSWER_SYNTHESIS',
  'CLAIM_VERIFICATION',
  'FINALIZING',
] as const;

export type WorkflowStage = (typeof WORKFLOW_STAGES)[number];

export interface WorkflowStageEvent {
  workflowRunId: string;
  stage: WorkflowStage;
  status: 'STARTED' | 'COMPLETED' | 'SKIPPED' | 'RETRYING' | 'FAILED';
  message: string;
  timestamp: string;
  meta?: Record<string, unknown>;
}

export const MAX_RETRIEVAL_ATTEMPTS = 2;

export interface ResearchWorkflowDeps {
  llmService?: LlmService;
  retriever?: HybridLegalRetriever;
  registryLoader?: RegistryLoader;
  registrySnapshot?: RegistrySnapshot;
  onStageEvent?: (event: WorkflowStageEvent) => void;
}

export interface RunResearchWorkflowInput {
  sessionId?: string;
  userId: string;
  rawQuery?: string;
  proceedWithAssumptions?: boolean;
  maxEvidenceChunks?: number;
  maxContextChars?: number;
}

export interface RunResearchWorkflowOutput {
  workflowRunId: string;
  sessionId: string;
  title: string;
  sessionStatus: ResearchSessionStatus;
  haltedForClarification: boolean;
  structuredQuery: StructuredQueryRepresentation | null;
  clarificationQuestions: MissingMaterialFact[];
  temporalResolution: TemporalResolution | null;
  queryPlan: ResearchQueryPlan | null;
  result: ResearchResultDTO | null;
  providerError: { code: string; message: string } | null;
}

// ---------------------------------------------------------------------------
// LangGraph State Annotation (PRD Section 8.1 & 8.7)
// ---------------------------------------------------------------------------

const ResearchGraphAnnotation = Annotation.Root({
  workflowRunId: Annotation<string>(),
  startedAt: Annotation<number>(),
  sessionId: Annotation<string | null>(),
  userId: Annotation<string>(),
  rawQuery: Annotation<string>(),
  skipQueryUnderstanding: Annotation<boolean>(),
  proceedWithAssumptions: Annotation<boolean>(),
  maxEvidenceChunks: Annotation<number>(),
  maxContextChars: Annotation<number>(),

  title: Annotation<string>(),
  structuredQuery: Annotation<StructuredQueryRepresentation | null>(),
  clarificationQuestions: Annotation<MissingMaterialFact[]>(),
  haltedForClarification: Annotation<boolean>(),

  temporalResolution: Annotation<TemporalResolution | null>(),
  queryPlan: Annotation<ResearchQueryPlan | null>(),

  retrievalAttempts: Annotation<number>(),
  usedRelaxedRetry: Annotation<boolean>(),
  hasStrictFiltersToRelax: Annotation<boolean>(),
  retrievedEvidence: Annotation<RetrievedEvidenceItem[]>(),
  degradedWarnings: Annotation<string[]>(),

  resultStatus: Annotation<ResearchResultStatus | null>(),
  structuredAnswer: Annotation<StructuredResearchAnswer | null>(),
  generatedClaims: Annotation<GeneratedClaimItem[]>(),
  verificationResults: Annotation<VerificationResults | null>(),
  verificationRetryRequested: Annotation<boolean>(),
  verificationRetryReasons: Annotation<string[]>(),

  persistedResult: Annotation<ResearchResultDTO | null>(),
  persistedSessionStatus: Annotation<ResearchSessionStatus>(),
  stagesCompleted: Annotation<string[]>(),
  providerError: Annotation<{ code: string; message: string } | null>(),
});

export type ResearchGraphState = typeof ResearchGraphAnnotation.State;

function emitStage(
  deps: ResearchWorkflowDeps,
  workflowRunId: string,
  stage: WorkflowStage,
  status: WorkflowStageEvent['status'],
  message: string,
  meta?: Record<string, unknown>
): void {
  if (!deps.onStageEvent) return;
  deps.onStageEvent({
    workflowRunId,
    stage,
    status,
    message,
    timestamp: new Date().toISOString(),
    meta,
  });
}

function appendStage(existing: string[], stageName: string): string[] {
  return existing.includes(stageName) ? existing : [...existing, stageName];
}

function toProviderError(err: unknown): { code: string; message: string } {
  if (err instanceof LlmServiceError) {
    return { code: err.code, message: err.message };
  }
  if (err instanceof Error) {
    const lower = err.message.toLowerCase();
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
      return {
        code: 'LLM_QUOTA_EXHAUSTED',
        message: 'AI provider quota or rate limit exceeded. Please retry later.',
      };
    }
    if (lower.includes('timeout') || lower.includes('aborted')) {
      return {
        code: 'WORKFLOW_TIMEOUT',
        message: `Research stage timed out: ${err.message}`,
      };
    }
    return { code: 'WORKFLOW_ERROR', message: err.message };
  }
  return { code: 'WORKFLOW_ERROR', message: String(err) };
}

function hasRelaxableFilters(subQueries: PlannedRetrievalSubQuery[]): boolean {
  return subQueries.some(
    (sq) =>
      Boolean(sq.filters.identifier) ||
      Boolean(sq.filters.targetDate && !sq.filters.includeUnknownDates) ||
      (sq.filters.documentTypes && sq.filters.documentTypes.length > 0 && sq.filters.documentTypes.length < 5)
  );
}

function relaxSubQueryFilters(subQuery: PlannedRetrievalSubQuery): PlannedRetrievalSubQuery {
  return {
    ...subQuery,
    label: `${subQuery.label} (Relaxed Retry)`,
    filters: {
      ...subQuery.filters,
      identifier: null,
      includeUnknownDates: true,
      documentTypes: undefined,
      maxSourceTier: 5,
    },
    topK: Math.min(12, subQuery.topK + 3),
  };
}

function buildFallbackFailedAnswer(
  structuredQuery: StructuredQueryRepresentation | null,
  providerError: { code: string; message: string }
): StructuredResearchAnswer {
  return {
    shortAnswer: `Research workflow could not complete due to an upstream error (${providerError.code}): ${providerError.message}`,
    factsConsidered: structuredQuery
      ? [
          ...structuredQuery.confirmedFacts.map((f) => ({
            label: f.label,
            value: f.value,
            source: 'CONFIRMED' as const,
          })),
          ...structuredQuery.suppliedFacts.map((f) => ({
            label: f.label,
            value: f.value,
            source: 'SUPPLIED' as const,
          })),
        ]
      : [],
    missingFactsAndAssumptions: structuredQuery
      ? structuredQuery.assumptions.map((a) => ({
          item: a,
          type: 'ASSUMPTION' as const,
          impact: 'Logged before failure; session state remains preserved.',
        }))
      : [],
    potentiallyApplicableLegislation: [],
    relevantProvisions: [],
    reasoning: [],
    applicablePeriodAndVersion: {
      periodSummary: 'Workflow halted before completing version analysis.',
      versionSummary: 'Unavailable due to workflow error.',
      dateCaveats: ['No final legal answer was produced.'],
    },
    amendmentAndEffectiveDateAnalysis: {
      summary: 'Unavailable due to workflow error.',
      amendmentItems: [],
      unknownDateWarnings: [],
    },
    supportingOfficialSources: [],
    uncertaintiesAndVerificationPoints: [
      `Error [${providerError.code}]: ${providerError.message}`,
      'Existing ResearchSession facts and messages were preserved intact. Fix the error or retry shortly.',
    ],
  };
}

function mapCandidateToEvidenceItem(
  cand: RetrievedCandidateProvenance,
  index: number,
  legalDoc: LegalDocumentDoc | undefined
): RetrievedEvidenceItem {
  return {
    evidenceKey: `E${index + 1}`,
    chunkId: cand.chunkId,
    legalDocumentId: cand.legalDocumentId,
    documentTitle: cand.documentTitle,
    documentType: cand.documentType,
    sourceTier: cand.sourceTier,
    issuingAuthority: cand.issuingAuthority,
    provisionId: cand.provisionId,
    provisionVersionId: cand.provisionVersionId,
    identifier: cand.identifier,
    hierarchyPath: [...cand.hierarchyPath],
    versionIdentifier: cand.versionIdentifier,
    validFrom: cand.validFrom ?? null,
    validUntil: cand.validUntil ?? null,
    publicationDate: legalDoc?.publicationDate ?? null,
    officialUrl: cand.officialUrl ?? legalDoc?.officialUrl ?? null,
    retrievedAt: legalDoc?.retrievedAt ?? null,
    lastVerifiedAt: legalDoc?.lastVerifiedAt ?? null,
    verificationStatus: cand.verificationStatus,
    excerptText: cand.matchedText,
    expandedContext: cand.expandedContext.map((ctx) => ({ ...ctx })),
    scores: {
      vectorScore: cand.scores.vectorScore,
      vectorRank: cand.scores.vectorRank,
      bm25Score: cand.scores.bm25Score,
      bm25Rank: cand.scores.bm25Rank,
      rrfScore: cand.scores.rrfScore,
      sourceTierBoost: cand.scores.sourceTierBoost,
      rerankScore: cand.scores.rerankScore,
      finalScore: cand.scores.finalScore,
      matchSources: [...cand.scores.matchSources],
      reasons: [...cand.scores.reasons],
    },
  };
}

/**
 * Strips any unrecognized evidenceKey reference (preventing hallucinated citations
 * such as "E99" when only E1..E3 exist in retrievedEvidence).
 * Serves as the clean Phase 6 structural seam for Phase 7's full Claim-to-Evidence verifier.
 */
export function runPhase6VerificationHook(
  answer: StructuredResearchAnswer,
  retrievedEvidence: RetrievedEvidenceItem[],
  claims: GeneratedClaimItem[]
): {
  cleanedAnswer: StructuredResearchAnswer;
  cleanedClaims: GeneratedClaimItem[];
  verificationResults: VerificationResults;
} {
  const validKeys = new Set(retrievedEvidence.map((e) => e.evidenceKey));
  const strippedKeys = new Set<string>();
  const notes: string[] = [];

  const filterKeys = (keys: string[]): string[] => {
    const kept: string[] = [];
    for (const k of keys) {
      if (validKeys.has(k)) {
        kept.push(k);
      } else {
        strippedKeys.add(k);
      }
    }
    return kept;
  };

  const cleanedProvisions = answer.relevantProvisions.map((p) => ({
    ...p,
    evidenceKeys: filterKeys(p.evidenceKeys),
  }));

  const cleanedReasoning = answer.reasoning.map((r) => ({
    ...r,
    evidenceKeys: filterKeys(r.evidenceKeys),
  }));

  const cleanedAmendments = answer.amendmentAndEffectiveDateAnalysis.amendmentItems.map((a) => ({
    ...a,
    evidenceKeys: filterKeys(a.evidenceKeys),
  }));

  const cleanedSources = answer.supportingOfficialSources.filter((s) => {
    if (validKeys.has(s.evidenceKey)) return true;
    strippedKeys.add(s.evidenceKey);
    return false;
  });

  // Backfill canonical URL/title/documentType from retrievedEvidence so LLM cannot alter provenance
  const evidenceByKey = new Map(retrievedEvidence.map((e) => [e.evidenceKey, e]));
  const verifiedSources = cleanedSources.map((s) => {
    const real = evidenceByKey.get(s.evidenceKey);
    if (!real) return s;
    return {
      ...s,
      title: real.documentTitle,
      documentType: real.documentType,
      sourceTier: real.sourceTier,
      identifier: real.identifier,
      officialUrl: real.officialUrl,
    };
  });

  const cleanedClaims = claims.map((c) => ({
    ...c,
    citedEvidenceKeys: filterKeys(c.citedEvidenceKeys),
  }));

  if (strippedKeys.size > 0) {
    notes.push(
      `Stripped unrecognized evidenceKey reference(s): ${Array.from(strippedKeys).sort().join(', ')}.`
    );
  }

  notes.push(
    `Phase 6 structural key mapping complete (${validKeys.size} evidence item(s) in registry). Full claim-to-evidence entailment checking plugs in here in Phase 7.`
  );

  return {
    cleanedAnswer: {
      ...answer,
      relevantProvisions: cleanedProvisions,
      reasoning: cleanedReasoning,
      amendmentAndEffectiveDateAnalysis: {
        ...answer.amendmentAndEffectiveDateAnalysis,
        amendmentItems: cleanedAmendments,
      },
      supportingOfficialSources: verifiedSources,
    },
    cleanedClaims,
    verificationResults: {
      stage: 'PHASE_6_PRE_VERIFICATION',
      checkedAt: new Date(),
      notes,
    },
  };
}

/**
 * Builds and compiles the stateful LangGraph workflow connecting Phase 4 hybrid retrieval
 * and Phase 5 query understanding / temporal resolution to Phase 6 grounded answer synthesis.
 */
export function buildResearchGraph(deps: ResearchWorkflowDeps = {}) {
  const graph = new StateGraph(ResearchGraphAnnotation)
    .addNode('understandQuery', async (state: ResearchGraphState) => {
      if (state.skipQueryUnderstanding && state.structuredQuery) {
        emitStage(
          deps,
          state.workflowRunId,
          'QUERY_UNDERSTANDING',
          'SKIPPED',
          'Using confirmed structured query from active research session.'
        );
        return {
          stagesCompleted: appendStage(state.stagesCompleted, 'QUERY_UNDERSTANDING_SKIPPED'),
        };
      }

      emitStage(
        deps,
        state.workflowRunId,
        'QUERY_UNDERSTANDING',
        'STARTED',
        'Extracting facts, dates, and identifying missing material information...'
      );

      const extraction = await analyzeQueryWithLlm(state.rawQuery, deps.llmService);

      emitStage(
        deps,
        state.workflowRunId,
        'QUERY_UNDERSTANDING',
        'COMPLETED',
        'Structured facts and dates extracted.'
      );

      return {
        title: extraction.title,
        structuredQuery: extraction.structuredQuery,
        clarificationQuestions: extraction.clarificationQuestions,
        stagesCompleted: appendStage(state.stagesCompleted, 'QUERY_UNDERSTANDING'),
      };
    })

    .addNode('checkClarification', async (state: ResearchGraphState) => {
      const sq = state.structuredQuery;
      const hasCriticalMissing =
        sq?.missingMaterialFacts.some((m) => m.priority === 'CRITICAL') ?? false;

      if (hasCriticalMissing && !state.proceedWithAssumptions) {
        emitStage(
          deps,
          state.workflowRunId,
          'QUERY_UNDERSTANDING',
          'COMPLETED',
          'Critical facts or dates missing — pausing for user clarification.'
        );
        return {
          haltedForClarification: true,
          persistedSessionStatus: 'AWAITING_CLARIFICATION' as ResearchSessionStatus,
          stagesCompleted: appendStage(state.stagesCompleted, 'CHECK_CLARIFICATION_HALTED'),
        };
      }

      return {
        haltedForClarification: false,
        stagesCompleted: appendStage(state.stagesCompleted, 'CHECK_CLARIFICATION_PASSED'),
      };
    })

    .addNode('resolveTemporalLaw', async (state: ResearchGraphState) => {
      emitStage(
        deps,
        state.workflowRunId,
        'TEMPORAL_RESOLUTION',
        'STARTED',
        'Resolving applicable fiscal period and 1961 vs 2025 Act framework...'
      );

      const sq = state.structuredQuery!;
      const baseTemporal = resolveTemporalApplicability({
        dates: sq.dates,
        researchContext: sq.researchContext,
        queryText: sq.originalQuery,
      });

      const enriched = await enrichTemporalResolutionWithCorpus(baseTemporal, sq, {
        retriever: deps.retriever,
      });

      emitStage(
        deps,
        state.workflowRunId,
        'TEMPORAL_RESOLUTION',
        'COMPLETED',
        `Temporal analysis finished (${enriched.evidenceStatus}).`,
        { evidenceStatus: enriched.evidenceStatus }
      );

      return {
        temporalResolution: enriched,
        stagesCompleted: appendStage(state.stagesCompleted, 'TEMPORAL_RESOLUTION'),
      };
    })

    .addNode('planRetrieval', async (state: ResearchGraphState) => {
      emitStage(
        deps,
        state.workflowRunId,
        'QUERY_PLANNING',
        'STARTED',
        'Planning targeted statutory, transitional, and circular sub-queries...'
      );

      const plan = buildResearchQueryPlan(state.structuredQuery!, state.temporalResolution!);

      emitStage(
        deps,
        state.workflowRunId,
        'QUERY_PLANNING',
        'COMPLETED',
        `Generated ${plan.totalSubQueries} retrieval sub-query plan(s).`
      );

      return {
        queryPlan: plan,
        hasStrictFiltersToRelax: hasRelaxableFilters(plan.subQueries),
        stagesCompleted: appendStage(state.stagesCompleted, 'QUERY_PLANNING'),
      };
    })

    .addNode('executeHybridRetrieval', async (state: ResearchGraphState) => {
      const attempt = state.retrievalAttempts + 1;
      const isRetry = attempt > 1;
      const plan = state.queryPlan!;
      const warnings = [...state.degradedWarnings];

      emitStage(
        deps,
        state.workflowRunId,
        'HYBRID_RETRIEVAL',
        isRetry ? 'RETRYING' : 'STARTED',
        isRetry
          ? state.verificationRetryRequested
            ? 'Claim verification found missing evidence — running bounded refined retrieval retry (attempt 2/2)...'
            : 'Attempt 1 returned zero candidates — relaxing secondary metadata filters once (bounded retry)...'
          : `Searching official corpus across ${plan.subQueries.length} sub-query(s)...`,
        { attempt, isRetry, triggeredByVerification: state.verificationRetryRequested }
      );

      const retriever = deps.retriever ?? new HybridLegalRetriever();
      const subQueriesToRun = isRetry
        ? plan.subQueries.map(relaxSubQueryFilters)
        : plan.subQueries;

      if (isRetry) {
        const retainedActs = Array.from(
          new Set(
            subQueriesToRun
              .map((sq) => sq.filters.actOrRulesName)
              .filter((v): v is string => Boolean(v))
          )
        );
        const triggerReason = state.verificationRetryRequested
          ? `claim verification missing evidence (${state.verificationRetryReasons.join('; ') || 'insufficient citations'})`
          : 'zero initial retrieval candidates';
        warnings.push(
          `Bounded retrieval retry executed (attempt ${attempt}/${MAX_RETRIEVAL_ATTEMPTS}) triggered by ${triggerReason}: relaxed strict identifier/documentType filters and included unknown-date records${
            retainedActs.length > 0 ? ` while retaining actOrRulesName filter (${retainedActs.join(', ')})` : ''
          }.`
        );
      }

      const dedupedByChunk = new Map<string, RetrievedCandidateProvenance>();

      for (const sq of subQueriesToRun) {
        try {
          const searchResult = await retriever.search({
            query: sq.query,
            filters: {
              actOrRulesName: sq.filters.actOrRulesName ?? undefined,
              documentTypes: sq.filters.documentTypes,
              maxSourceTier: sq.filters.maxSourceTier as 1 | 2 | 3 | 4 | 5 | undefined,
              identifier: sq.filters.identifier ?? undefined,
              targetDate: sq.filters.targetDate ?? undefined,
              includeUnknownDates: sq.filters.includeUnknownDates,
            },
            topK: sq.topK,
            expandParentContext: true,
            maxContextChars: state.maxContextChars,
          });

          if (searchResult.degraded && searchResult.degradedReasons.length > 0) {
            for (const r of searchResult.degradedReasons) {
              if (!warnings.includes(r)) warnings.push(r);
            }
          }

          for (const cand of searchResult.candidates) {
            const existing = dedupedByChunk.get(cand.chunkId);
            if (!existing || cand.scores.finalScore > existing.scores.finalScore) {
              dedupedByChunk.set(cand.chunkId, cand);
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          warnings.push(`Retrieval sub-query "${sq.id}" failed: ${msg}`);
          log('warn', 'Hybrid retrieval sub-query failed inside LangGraph node', {
            subQueryId: sq.id,
            attempt,
            error: msg,
          });
        }
      }

      // Rank deduplicated candidates and enforce maxEvidenceChunks + maxContextChars budget
      const sorted = Array.from(dedupedByChunk.values())
        .sort((a, b) => b.scores.finalScore - a.scores.finalScore)
        .slice(0, state.maxEvidenceChunks);

      const docIds = Array.from(new Set(sorted.map((c) => c.legalDocumentId)));
      let docsById = new Map<string, LegalDocumentDoc>();
      if (docIds.length > 0) {
        try {
          const docs = await LegalDocument.find({ _id: { $in: docIds } }).select('-extractedText');
          docsById = new Map(docs.map((d) => [d.id ?? String(d._id), d]));
        } catch {
          warnings.push('Could not hydrate full LegalDocument timestamps for retrieved evidence.');
        }
      }

      const evidenceItems: RetrievedEvidenceItem[] = [];
      let usedChars = 0;
      for (const cand of sorted) {
        const len = cand.matchedText.length;
        if (evidenceItems.length > 0 && usedChars + len > state.maxContextChars) {
          break;
        }
        usedChars += len;
        evidenceItems.push(
          mapCandidateToEvidenceItem(cand, evidenceItems.length, docsById.get(cand.legalDocumentId))
        );
      }

      const stageTag = isRetry ? `HYBRID_RETRIEVAL_ATTEMPT_${attempt}` : 'HYBRID_RETRIEVAL_ATTEMPT_1';

      if (evidenceItems.length > 0 || attempt >= MAX_RETRIEVAL_ATTEMPTS || !state.hasStrictFiltersToRelax) {
        emitStage(
          deps,
          state.workflowRunId,
          'HYBRID_RETRIEVAL',
          'COMPLETED',
          `Retrieved ${evidenceItems.length} official evidence excerpt(s) across ${attempt} attempt(s).`,
          { attempt, evidenceCount: evidenceItems.length }
        );
      }

      return {
        retrievalAttempts: attempt,
        usedRelaxedRetry: isRetry,
        verificationRetryRequested: false,
        verificationRetryReasons: [],
        retrievedEvidence: evidenceItems,
        degradedWarnings: warnings,
        stagesCompleted: appendStage(state.stagesCompleted, stageTag),
      };
    })

    .addNode('synthesizeAnswer', async (state: ResearchGraphState) => {
      emitStage(
        deps,
        state.workflowRunId,
        'ANSWER_SYNTHESIS',
        'STARTED',
        state.retrievedEvidence.length === 0
          ? 'Zero evidence found — generating explicit insufficient-evidence abstention...'
          : `Drafting source-grounded research note from ${state.retrievedEvidence.length} evidence excerpt(s)...`
      );

      const synthesisInput = {
        structuredQuery: state.structuredQuery!,
        temporalResolution: state.temporalResolution!,
        retrievedEvidence: state.retrievedEvidence,
      };

      const output =
        state.retrievedEvidence.length === 0
          ? buildInsufficientEvidenceResult(
              synthesisInput,
              'No matching official Income-tax provisions, rules, or circulars were retrieved from the indexed corpus after bounded hybrid search.'
            )
          : await synthesizeGroundedAnswer(synthesisInput, deps.llmService);

      emitStage(
        deps,
        state.workflowRunId,
        'ANSWER_SYNTHESIS',
        'COMPLETED',
        output.status === 'INSUFFICIENT_EVIDENCE'
          ? 'Abstained due to insufficient corpus evidence.'
          : 'Structured FR-09 research answer drafted.'
      );

      return {
        resultStatus: output.status,
        structuredAnswer: output.structuredAnswer,
        generatedClaims: output.generatedClaims,
        stagesCompleted: appendStage(state.stagesCompleted, 'ANSWER_SYNTHESIS'),
      };
    })

    .addNode('verificationHook', async (state: ResearchGraphState) => {
      emitStage(
        deps,
        state.workflowRunId,
        'CLAIM_VERIFICATION',
        'STARTED',
        'Validating citations, source hierarchy, dates, and claim-to-evidence support...',
        { attempt: state.retrievalAttempts }
      );

      const answer = state.structuredAnswer!;
      const rawClaims =
        state.generatedClaims.length > 0
          ? state.generatedClaims
          : extractGeneratedClaims(answer);

      const verification = await verifyResearchResult({
        resultStatus: state.resultStatus ?? 'COMPLETED',
        answer,
        claims: rawClaims,
        retrievedEvidence: state.retrievedEvidence,
        structuredQuery: state.structuredQuery!,
        temporalResolution: state.temporalResolution,
        llmService: deps.llmService,
        registryLoader: deps.registryLoader,
        registrySnapshot: deps.registrySnapshot,
      });

      const canRetry =
        verification.shouldRetryRetrieval && state.retrievalAttempts < MAX_RETRIEVAL_ATTEMPTS;

      if (canRetry) {
        emitStage(
          deps,
          state.workflowRunId,
          'CLAIM_VERIFICATION',
          'RETRYING',
          `Verification flagged missing evidence (${verification.retryReasons[0] ?? 'insufficient support'}) — triggering bounded retrieval retry...`,
          {
            attempt: state.retrievalAttempts,
            overallStatus: verification.verificationResults.overallStatus,
            retryReasons: verification.retryReasons,
          }
        );

        return {
          verificationRetryRequested: true,
          verificationRetryReasons: verification.retryReasons,
          verificationResults: verification.verificationResults,
          stagesCompleted: appendStage(state.stagesCompleted, 'CLAIM_VERIFICATION_RETRY_REQUESTED'),
        };
      }

      // If retry budget is already spent and verification still failed with missing critical evidence,
      // force explicit INSUFFICIENT_EVIDENCE abstention with missing-evidence disclosure.
      let finalStatus: ResearchResultStatus = verification.finalStatus;
      let finalAnswer = verification.cleanedAnswer;
      const finalVerification = verification.verificationResults;

      if (verification.shouldRetryRetrieval && state.retrievalAttempts >= MAX_RETRIEVAL_ATTEMPTS) {
        finalStatus = 'INSUFFICIENT_EVIDENCE';
        const reasonText = `Verification could not substantiate critical claims after ${state.retrievalAttempts} retrieval attempt(s): ${verification.retryReasons.join(' ')}`;
        if (
          finalVerification.overallStatus !== 'FAILED_VERIFICATION' &&
          finalVerification.overallStatus !== 'INSUFFICIENT_EVIDENCE'
        ) {
          finalVerification.overallStatus = 'INSUFFICIENT_EVIDENCE';
        }
        finalVerification.notes.push(
          `Retry budget exhausted (${state.retrievalAttempts}/${MAX_RETRIEVAL_ATTEMPTS}); finalized as INSUFFICIENT_EVIDENCE.`
        );
        if (!finalAnswer.shortAnswer.toLowerCase().includes('insufficient evidence')) {
          finalAnswer = {
            ...finalAnswer,
            shortAnswer: `Insufficient evidence after bounded verification (${state.retrievalAttempts}/${MAX_RETRIEVAL_ATTEMPTS} retrieval attempts). ${reasonText}`,
            uncertaintiesAndVerificationPoints: [
              reasonText,
              ...finalAnswer.uncertaintiesAndVerificationPoints,
            ],
          };
        }
      }

      emitStage(
        deps,
        state.workflowRunId,
        'CLAIM_VERIFICATION',
        'COMPLETED',
        `Verification complete: ${finalVerification.overallStatus} (${finalVerification.metrics?.supportedCount ?? 0} supported, ${finalVerification.metrics?.removedCount ?? 0} removed, ${finalVerification.metrics?.strippedInvalidCitations ?? 0} stripped).`,
        {
          overallStatus: finalVerification.overallStatus,
          metrics: finalVerification.metrics,
        }
      );

      return {
        resultStatus: finalStatus,
        structuredAnswer: finalAnswer,
        generatedClaims: verification.cleanedClaims,
        retrievedEvidence: verification.verifiedEvidence,
        verificationResults: finalVerification,
        verificationRetryRequested: false,
        verificationRetryReasons: [],
        stagesCompleted: appendStage(state.stagesCompleted, 'CLAIM_VERIFICATION_PHASE_7'),
      };
    })

    .addNode('persistResult', async (state: ResearchGraphState) => {
      emitStage(
        deps,
        state.workflowRunId,
        'FINALIZING',
        'STARTED',
        'Saving research result and provenance snapshot...'
      );

      const userIdObj = new mongoose.Types.ObjectId(state.userId);
      let sessionDoc: ResearchSessionDoc | null = null;

      if (state.sessionId && mongoose.Types.ObjectId.isValid(state.sessionId)) {
        sessionDoc = await ResearchSession.findOne({ _id: state.sessionId, userId: userIdObj });
      }

      if (!sessionDoc) {
        sessionDoc = new ResearchSession({
          userId: userIdObj,
          title: state.title || 'Tax Research Query',
          originalQuery: state.structuredQuery?.originalQuery ?? state.rawQuery,
          status: 'COMPLETED',
          activeStructuredQuery: state.structuredQuery,
          activeTemporalResolution: state.temporalResolution,
          activeQueryPlan: state.queryPlan,
        });
      } else {
        sessionDoc.title = state.title || sessionDoc.title;
        sessionDoc.status = 'COMPLETED';
        sessionDoc.activeStructuredQuery = state.structuredQuery as unknown as Record<
          string,
          unknown
        >;
        sessionDoc.activeTemporalResolution = state.temporalResolution as unknown as Record<
          string,
          unknown
        >;
        sessionDoc.activeQueryPlan = state.queryPlan as unknown as Record<string, unknown>;
      }
      await sessionDoc.save();
      setCurrentUsageSessionId(sessionDoc.id ?? String(sessionDoc._id));

      const sessionObjId = sessionDoc._id as mongoose.Types.ObjectId;
      const existingResults = await ResearchResult.find({ sessionId: sessionObjId }).sort({
        runNumber: -1,
      });
      const nextRunNumber =
        existingResults.length > 0 && existingResults[0]
          ? existingResults[0].runNumber + 1
          : 1;

      const stagesWithFinal = appendStage(state.stagesCompleted, 'PERSIST_RESULT');
      const resultStatus: ResearchResultStatus = state.resultStatus ?? 'COMPLETED';

      const resultDoc = new ResearchResult({
        sessionId: sessionObjId,
        runNumber: nextRunNumber,
        status: resultStatus,
        applicableLawCandidates: state.temporalResolution?.candidateLegislation ?? [],
        temporalAnalysis: state.temporalResolution,
        retrievedEvidence: state.retrievedEvidence,
        structuredAnswer: state.structuredAnswer!,
        generatedClaims: state.generatedClaims,
        verificationResults: state.verificationResults ?? {
          stage: 'PHASE_7_VERIFIED',
          overallStatus: 'INSUFFICIENT_EVIDENCE',
          checkedAt: new Date(),
          checksPerformed: [],
          metrics: {
            totalClaims: 0,
            supportedCount: 0,
            partiallySupportedCount: 0,
            unsupportedCount: 0,
            removedCount: 0,
            strippedInvalidCitations: 0,
            conflictsDetected: 0,
          },
          claimAudits: [],
          strippedCitations: [],
          notes: [],
        },
        executionMeta: {
          workflowRunId: state.workflowRunId,
          stagesCompleted: stagesWithFinal,
          retrievalAttempts: state.retrievalAttempts,
          durationMs: Date.now() - state.startedAt,
          degradedWarnings: state.degradedWarnings,
          providerError: state.providerError,
        },
      });
      await resultDoc.save();

      const assistantMsg = new ResearchMessage({
        sessionId: sessionObjId,
        role: 'ASSISTANT',
        content: state.structuredAnswer!.shortAnswer,
        extractedFacts: [],
        confirmedFacts: state.structuredQuery?.confirmedFacts ?? [],
        assumptions: state.structuredQuery?.assumptions ?? [],
        clarificationQuestions: [],
      });
      await assistantMsg.save();

      emitStage(
        deps,
        state.workflowRunId,
        'FINALIZING',
        'COMPLETED',
        `Saved research result run #${nextRunNumber} (${resultStatus}).`,
        { runNumber: nextRunNumber, resultStatus }
      );

      return {
        sessionId: sessionDoc.id ?? String(sessionDoc._id),
        persistedResult: toResearchResultDTO(resultDoc),
        persistedSessionStatus: 'COMPLETED' as ResearchSessionStatus,
        stagesCompleted: stagesWithFinal,
      };
    })

    // Graph wiring & conditional edges
    .addEdge(START, 'understandQuery')
    .addEdge('understandQuery', 'checkClarification')
    .addConditionalEdges('checkClarification', (state: ResearchGraphState) => {
      return state.haltedForClarification ? END : 'resolveTemporalLaw';
    })
    .addEdge('resolveTemporalLaw', 'planRetrieval')
    .addEdge('planRetrieval', 'executeHybridRetrieval')
    .addConditionalEdges('executeHybridRetrieval', (state: ResearchGraphState) => {
      if (
        state.retrievedEvidence.length === 0 &&
        state.retrievalAttempts < MAX_RETRIEVAL_ATTEMPTS &&
        state.hasStrictFiltersToRelax
      ) {
        return 'executeHybridRetrieval';
      }
      return 'synthesizeAnswer';
    })
    .addEdge('synthesizeAnswer', 'verificationHook')
    .addConditionalEdges('verificationHook', (state: ResearchGraphState) => {
      if (
        state.verificationRetryRequested &&
        state.retrievalAttempts < MAX_RETRIEVAL_ATTEMPTS
      ) {
        return 'executeHybridRetrieval';
      }
      return 'persistResult';
    })
    .addEdge('persistResult', END);

  return graph.compile();
}

/**
 * Executes the full stateful LangGraph research workflow with graceful error recovery:
 * provider quota/timeout/vector-store/DB errors never corrupt existing ResearchSession facts
 * or messages.
 */
export async function executeResearchWorkflow(
  input: RunResearchWorkflowInput,
  deps: ResearchWorkflowDeps = {}
): Promise<RunResearchWorkflowOutput> {
  const env = getEnv();
  const workflowRunId = `run_${crypto.randomUUID().slice(0, 12)}`;
  const startedAt = Date.now();
  const userIdObj = new mongoose.Types.ObjectId(input.userId);

  const maxEvidenceChunks = Math.min(20, Math.max(1, input.maxEvidenceChunks ?? env.RETRIEVAL_DEFAULT_TOP_K));
  const maxContextChars = Math.min(
    60_000,
    Math.max(1000, input.maxContextChars ?? env.RETRIEVAL_MAX_CONTEXT_CHARS)
  );

  let existingSession: ResearchSessionDoc | null = null;
  if (input.sessionId && mongoose.Types.ObjectId.isValid(input.sessionId)) {
    existingSession = await ResearchSession.findOne({
      _id: input.sessionId,
      userId: userIdObj,
    });
  }

  const existingStructured = existingSession?.activeStructuredQuery
    ? (existingSession.activeStructuredQuery as unknown as StructuredQueryRepresentation)
    : null;

  const initialRawQuery = input.rawQuery?.trim() || existingSession?.originalQuery || '';
  const skipQueryUnderstanding = Boolean(existingStructured && !input.rawQuery?.trim());

  const compiled = buildResearchGraph(deps);

  return runWithUsageContext(
    {
      userId: input.userId,
      sessionId: existingSession ? existingSession.id ?? String(existingSession._id) : null,
    },
    async () => {
      try {
        const finalState = await compiled.invoke({
      workflowRunId,
      startedAt,
      sessionId: existingSession ? existingSession.id ?? String(existingSession._id) : null,
      userId: input.userId,
      rawQuery: initialRawQuery,
      skipQueryUnderstanding,
      proceedWithAssumptions: Boolean(input.proceedWithAssumptions),
      maxEvidenceChunks,
      maxContextChars,

      title: existingSession?.title ?? 'Tax Research Query',
      structuredQuery: existingStructured,
      clarificationQuestions: existingStructured?.missingMaterialFacts ?? [],
      haltedForClarification: false,

      temporalResolution: null,
      queryPlan: null,

      retrievalAttempts: 0,
      usedRelaxedRetry: false,
      hasStrictFiltersToRelax: false,
      retrievedEvidence: [],
      degradedWarnings: [],

      resultStatus: null,
      structuredAnswer: null,
      generatedClaims: [],
      verificationResults: null,
      verificationRetryRequested: false,
      verificationRetryReasons: [],

      persistedResult: null,
      persistedSessionStatus: existingSession?.status ?? 'DRAFT',
      stagesCompleted: [],
      providerError: null,
    });

    // If paused cleanly at clarification gate, persist/update session without running retrieval or synthesis
    if (finalState.haltedForClarification) {
      let targetSession = existingSession;
      if (!targetSession && finalState.structuredQuery) {
        targetSession = new ResearchSession({
          userId: userIdObj,
          title: finalState.title || 'Tax Research Query',
          originalQuery: finalState.structuredQuery.originalQuery,
          status: 'AWAITING_CLARIFICATION',
          activeStructuredQuery: finalState.structuredQuery,
          activeTemporalResolution: null,
          activeQueryPlan: null,
        });
        await targetSession.save();

        const userMsg = new ResearchMessage({
          sessionId: targetSession._id,
          role: 'USER',
          content: finalState.structuredQuery.originalQuery,
          extractedFacts: {
            suppliedFacts: finalState.structuredQuery.suppliedFacts,
            inferredFacts: finalState.structuredQuery.inferredFacts,
          },
          confirmedFacts: [],
          assumptions: [],
          clarificationQuestions: [],
        });
        await userMsg.save();

        if (finalState.clarificationQuestions.length > 0) {
          const clarMsg = new ResearchMessage({
            sessionId: targetSession._id,
            role: 'SYSTEM_CLARIFICATION',
            content:
              'Additional material facts or period details are required before running full legal research.',
            extractedFacts: [],
            confirmedFacts: [],
            assumptions: [],
            clarificationQuestions: finalState.clarificationQuestions,
          });
          await clarMsg.save();
        }
      }

      return {
        workflowRunId,
        sessionId: targetSession
          ? targetSession.id ?? String(targetSession._id)
          : finalState.sessionId ?? '',
        title: finalState.title,
        sessionStatus: 'AWAITING_CLARIFICATION',
        haltedForClarification: true,
        structuredQuery: finalState.structuredQuery,
        clarificationQuestions: finalState.clarificationQuestions,
        temporalResolution: null,
        queryPlan: null,
        result: null,
        providerError: null,
      };
    }

    return {
      workflowRunId,
      sessionId: finalState.sessionId ?? '',
      title: finalState.title,
      sessionStatus: finalState.persistedSessionStatus,
      haltedForClarification: false,
      structuredQuery: finalState.structuredQuery,
      clarificationQuestions: finalState.clarificationQuestions,
      temporalResolution: finalState.temporalResolution,
      queryPlan: finalState.queryPlan,
      result: finalState.persistedResult,
      providerError: finalState.providerError,
    };
  } catch (err) {
    const providerError = toProviderError(err);
    log('error', 'Research LangGraph workflow failed gracefully', {
      workflowRunId,
      sessionId: existingSession ? String(existingSession._id) : null,
      code: providerError.code,
      message: providerError.message,
    });

    emitStage(deps, workflowRunId, 'FINALIZING', 'FAILED', providerError.message, {
      code: providerError.code,
    });

    let failedResultDTO: ResearchResultDTO | null = null;
    if (existingSession) {
      // Preserve activeStructuredQuery, activeTemporalResolution, activeQueryPlan & messages untouched!
      try {
        existingSession.status = 'FAILED';
        await existingSession.save();

        const sessionObjId = existingSession._id as mongoose.Types.ObjectId;
        const priorResults = await ResearchResult.find({ sessionId: sessionObjId }).sort({
          runNumber: -1,
        });
        const nextRunNumber =
          priorResults.length > 0 && priorResults[0] ? priorResults[0].runNumber + 1 : 1;

        const failedDoc = new ResearchResult({
          sessionId: sessionObjId,
          runNumber: nextRunNumber,
          status: 'FAILED',
          applicableLawCandidates: [],
          temporalAnalysis: existingSession.activeTemporalResolution ?? null,
          retrievedEvidence: [],
          structuredAnswer: buildFallbackFailedAnswer(existingStructured, providerError),
          generatedClaims: [],
          verificationResults: {
            stage: 'PHASE_7_VERIFIED',
            overallStatus: 'FAILED_VERIFICATION',
            checkedAt: null,
            checksPerformed: [],
            claimAudits: [],
            strippedCitations: [],
            notes: [`Workflow failed before completion: ${providerError.code}`],
          },
          executionMeta: {
            workflowRunId,
            stagesCompleted: [],
            retrievalAttempts: 0,
            durationMs: Date.now() - startedAt,
            degradedWarnings: [providerError.message],
            providerError,
          },
        });
        await failedDoc.save();
        failedResultDTO = toResearchResultDTO(failedDoc);
      } catch (persistErr) {
        log('warn', 'Could not persist FAILED ResearchResult snapshot', {
          error: persistErr instanceof Error ? persistErr.message : String(persistErr),
        });
      }
    }

    return {
      workflowRunId,
      sessionId: existingSession ? existingSession.id ?? String(existingSession._id) : '',
      title: existingSession?.title ?? 'Tax Research Query',
      sessionStatus: 'FAILED',
      haltedForClarification: false,
      structuredQuery: existingStructured,
      clarificationQuestions: existingStructured?.missingMaterialFacts ?? [],
      temporalResolution: null,
      queryPlan: null,
      result: failedResultDTO,
      providerError,
    };
  }
    }
  );
}
