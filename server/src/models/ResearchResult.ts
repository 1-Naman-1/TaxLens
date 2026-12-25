import mongoose, { Schema, type Document, type Model } from 'mongoose';
import { z } from 'zod';
import {
  DOCUMENT_TYPES,
  VERIFICATION_STATUSES,
  type LegalDocumentType,
  type SourceTier,
  type VerificationStatus,
} from './LegalDocument.js';

export const RESEARCH_RESULT_STATUSES = [
  'COMPLETED',
  'INSUFFICIENT_EVIDENCE',
  'FAILED',
] as const;
export type ResearchResultStatus = (typeof RESEARCH_RESULT_STATUSES)[number];

export const REASONING_BASIS_TYPES = [
  'STATUTORY_TEXT',
  'DEPARTMENTAL_GUIDANCE',
  'AI_INTERPRETATION',
  'USER_FACT_ASSUMPTION',
  'UNRESOLVED_QUESTION',
] as const;
export type ReasoningBasisType = (typeof REASONING_BASIS_TYPES)[number];

export const VERIFICATION_OVERALL_STATUSES = [
  'EVIDENCE_CHECKS_PASSED',
  'PASSED_WITH_CAVEATS',
  'INSUFFICIENT_EVIDENCE',
  'FAILED_VERIFICATION',
] as const;
export type VerificationOverallStatus = (typeof VERIFICATION_OVERALL_STATUSES)[number];

export const CLAIM_SUPPORT_STATUSES = [
  'SUPPORTED',
  'PARTIALLY_SUPPORTED',
  'UNSUPPORTED',
  'CONTRADICTED',
] as const;
export type ClaimSupportStatus = (typeof CLAIM_SUPPORT_STATUSES)[number];

export const CLAIM_CATEGORIES = [
  'STATUTORY_SOURCE_TEXT',
  'DEPARTMENTAL_GUIDANCE',
  'AI_INTERPRETATION',
  'USER_FACT_ASSUMPTION',
  'UNRESOLVED_QUESTION',
] as const;
export type ClaimCategory = (typeof CLAIM_CATEGORIES)[number];

export const VERIFICATION_ISSUE_FLAGS = [
  'MISSING_CITATION',
  'HALLUCINATED_REFERENCE',
  'QUOTE_NOT_IN_SOURCE',
  'SOURCE_TIER_MISMATCH',
  'TEMPORAL_MISMATCH',
  'OVERSTATED_CERTAINTY',
  'UNSUPPLIED_FACT_INTRODUCED',
  'CONFLICTING_SOURCES',
] as const;
export type VerificationIssueFlag = (typeof VERIFICATION_ISSUE_FLAGS)[number];

export const VERIFICATION_ACTIONS_TAKEN = [
  'KEPT',
  'DOWNGRADED_TO_QUALIFIED',
  'RECLASSIFIED_GUIDANCE',
  'REMOVED',
] as const;
export type VerificationActionTaken = (typeof VERIFICATION_ACTIONS_TAKEN)[number];

export const VERIFICATION_STAGES = [
  'PHASE_6_PRE_VERIFICATION',
  'PHASE_7_VERIFIED',
] as const;
export type VerificationStage = (typeof VERIFICATION_STAGES)[number];

// ---------------------------------------------------------------------------
// Zod Schemas for FR-09 Structured Research Answer (10 Required Sections)
// ---------------------------------------------------------------------------

export const factConsideredSchema = z.object({
  label: z.string().trim().min(1),
  value: z.string().trim().min(1),
  source: z.enum(['CONFIRMED', 'SUPPLIED']),
});

export const missingFactOrAssumptionSchema = z.object({
  item: z.string().trim().min(1),
  type: z.enum(['MISSING_FACT', 'ASSUMPTION']),
  impact: z.string().trim().min(1),
});

export const applicableLegislationItemSchema = z.object({
  actOrRulesName: z.string().trim().min(1),
  role: z.string().trim().min(1),
  rationale: z.string().trim().min(1),
});

export const relevantProvisionItemSchema = z.object({
  actOrRulesName: z.string().trim().min(1),
  identifier: z.string().trim().min(1),
  heading: z.string().trim().nullable().optional().default(null),
  sourceTier: z.number().int().min(1).max(5),
  evidenceKeys: z.array(z.string().trim().min(1)).default([]),
});

export const reasoningItemSchema = z.object({
  point: z.string().trim().min(1),
  explanation: z.string().trim().min(1),
  evidenceKeys: z.array(z.string().trim().min(1)).default([]),
  basisType: z.enum(REASONING_BASIS_TYPES),
});

export const applicablePeriodAndVersionSchema = z.object({
  periodSummary: z.string().trim().min(1),
  versionSummary: z.string().trim().min(1),
  dateCaveats: z.array(z.string().trim().min(1)).default([]),
});

export const amendmentItemSchema = z.object({
  description: z.string().trim().min(1),
  effectiveDate: z.string().trim().nullable().default(null),
  evidenceKeys: z.array(z.string().trim().min(1)).default([]),
});

export const amendmentAndEffectiveDateAnalysisSchema = z.object({
  summary: z.string().trim().min(1),
  amendmentItems: z.array(amendmentItemSchema).default([]),
  unknownDateWarnings: z.array(z.string().trim().min(1)).default([]),
});

export const supportingOfficialSourceSchema = z.object({
  evidenceKey: z.string().trim().min(1),
  title: z.string().trim().min(1),
  documentType: z.string().trim().min(1),
  sourceTier: z.number().int().min(1).max(5),
  identifier: z.string().trim().nullable().optional().default(null),
  officialUrl: z.string().trim().nullable().default(null),
  relevanceNote: z.string().trim().min(1),
});

/**
 * FR-09 strictly validated 10-section structured research response.
 */
export const structuredResearchAnswerSchema = z.object({
  shortAnswer: z.string().trim().min(1),
  factsConsidered: z.array(factConsideredSchema).default([]),
  missingFactsAndAssumptions: z.array(missingFactOrAssumptionSchema).default([]),
  potentiallyApplicableLegislation: z.array(applicableLegislationItemSchema).default([]),
  relevantProvisions: z.array(relevantProvisionItemSchema).default([]),
  reasoning: z.array(reasoningItemSchema).default([]),
  applicablePeriodAndVersion: applicablePeriodAndVersionSchema,
  amendmentAndEffectiveDateAnalysis: amendmentAndEffectiveDateAnalysisSchema,
  supportingOfficialSources: z.array(supportingOfficialSourceSchema).default([]),
  uncertaintiesAndVerificationPoints: z.array(z.string().trim().min(1)).default([]),
});

export type StructuredResearchAnswer = z.infer<typeof structuredResearchAnswerSchema>;

/**
 * Schema expected directly from the Answer Synthesis LLM call.
 */
export const llmAnswerSynthesisSchema = z.object({
  status: z.enum(['COMPLETED', 'INSUFFICIENT_EVIDENCE']),
  insufficientEvidenceReason: z.string().trim().nullable().optional().default(null),
  structuredAnswer: structuredResearchAnswerSchema,
});
export type LlmAnswerSynthesisPayload = z.infer<typeof llmAnswerSynthesisSchema>;

// ---------------------------------------------------------------------------
// Evidence, Claims, Verification Placeholder & Execution Metadata Types
// ---------------------------------------------------------------------------

export interface ExpandedEvidenceContext {
  relation: 'PARENT_PROVISION' | 'DEFINED_IN';
  provisionId: string;
  identifier: string;
  heading: string | null;
  provisionType: string;
  versionIdentifier: string | null;
  text: string;
}

export interface RetrievedEvidenceItem {
  evidenceKey: string;
  chunkId: string;
  legalDocumentId: string;
  documentTitle: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  issuingAuthority: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  identifier: string | null;
  hierarchyPath: string[];
  versionIdentifier: string | null;
  validFrom: Date | null;
  validUntil: Date | null;
  publicationDate: Date | null;
  officialUrl: string | null;
  retrievedAt: Date | null;
  lastVerifiedAt: Date | null;
  verificationStatus: VerificationStatus;
  excerptText: string;
  expandedContext: ExpandedEvidenceContext[];
  scores: {
    vectorScore: number | null;
    vectorRank: number | null;
    bm25Score: number | null;
    bm25Rank: number | null;
    rrfScore: number;
    sourceTierBoost: number;
    rerankScore: number;
    finalScore: number;
    matchSources: Array<'vector' | 'bm25' | 'identifier'>;
    reasons: string[];
  };
}

export interface GeneratedClaimItem {
  claimId: string;
  text: string;
  citedEvidenceKeys: string[];
  basisType: string;
}

export interface ClaimAuditItem {
  claimId: string;
  claimText: string;
  citedEvidenceKeys: string[];
  supportStatus: ClaimSupportStatus;
  claimCategory: ClaimCategory;
  issues: VerificationIssueFlag[];
  rationale: string;
  actionTaken: VerificationActionTaken;
}

export interface StrippedCitationItem {
  location: string;
  kind: 'EVIDENCE_KEY' | 'OFFICIAL_URL' | 'PROVISION_IDENTIFIER' | 'EFFECTIVE_DATE';
  originalValue: string;
  reason: string;
}

export interface VerificationMetrics {
  totalClaims: number;
  supportedCount: number;
  partiallySupportedCount: number;
  unsupportedCount: number;
  removedCount: number;
  strippedInvalidCitations: number;
  conflictsDetected: number;
}

export interface VerificationResults {
  stage: VerificationStage;
  overallStatus?: VerificationOverallStatus;
  checkedAt: Date | null;
  checksPerformed?: string[];
  metrics?: VerificationMetrics;
  claimAudits?: ClaimAuditItem[];
  strippedCitations?: StrippedCitationItem[];
  notes: string[];
}

/** @deprecated Use VerificationResults */
export type VerificationHookResults = VerificationResults;

export interface ExecutionMetadata {
  workflowRunId: string;
  stagesCompleted: string[];
  retrievalAttempts: number;
  durationMs: number;
  degradedWarnings: string[];
  providerError?: {
    code: string;
    message: string;
  } | null;
}

export interface ResearchResultAttributes {
  sessionId: mongoose.Types.ObjectId;
  runNumber: number;
  status: ResearchResultStatus;
  applicableLawCandidates: unknown[];
  temporalAnalysis: Record<string, unknown> | null;
  retrievedEvidence: RetrievedEvidenceItem[];
  structuredAnswer: StructuredResearchAnswer;
  generatedClaims: GeneratedClaimItem[];
  verificationResults: VerificationHookResults;
  executionMeta: ExecutionMetadata;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResearchResultDoc extends Document, ResearchResultAttributes {
  id: string;
}

export interface ResearchResultDTO {
  id: string;
  sessionId: string;
  runNumber: number;
  status: ResearchResultStatus;
  applicableLawCandidates: unknown[];
  temporalAnalysis: Record<string, unknown> | null;
  retrievedEvidence: RetrievedEvidenceItem[];
  structuredAnswer: StructuredResearchAnswer;
  generatedClaims: GeneratedClaimItem[];
  verificationResults: VerificationHookResults;
  executionMeta: ExecutionMetadata;
  createdAt: Date;
  updatedAt: Date;
}

const expandedEvidenceContextSchema = new Schema<ExpandedEvidenceContext>(
  {
    relation: { type: String, enum: ['PARENT_PROVISION', 'DEFINED_IN'], required: true },
    provisionId: { type: String, required: true },
    identifier: { type: String, required: true },
    heading: { type: String, default: null },
    provisionType: { type: String, required: true },
    versionIdentifier: { type: String, default: null },
    text: { type: String, required: true },
  },
  { _id: false }
);

const retrievedEvidenceItemSchema = new Schema<RetrievedEvidenceItem>(
  {
    evidenceKey: { type: String, required: true },
    chunkId: { type: String, required: true },
    legalDocumentId: { type: String, required: true },
    documentTitle: { type: String, required: true },
    documentType: { type: String, enum: DOCUMENT_TYPES, required: true },
    sourceTier: { type: Number, enum: [1, 2, 3, 4, 5], required: true },
    issuingAuthority: { type: String, required: true },
    provisionId: { type: String, default: null },
    provisionVersionId: { type: String, default: null },
    identifier: { type: String, default: null },
    hierarchyPath: { type: [String], default: [] },
    versionIdentifier: { type: String, default: null },
    validFrom: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    publicationDate: { type: Date, default: null },
    officialUrl: { type: String, default: null },
    retrievedAt: { type: Date, default: null },
    lastVerifiedAt: { type: Date, default: null },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      required: true,
      default: 'UNVERIFIED',
    },
    excerptText: { type: String, required: true },
    expandedContext: { type: [expandedEvidenceContextSchema], default: [] },
    scores: { type: Schema.Types.Mixed, required: true },
  },
  { _id: false }
);

const generatedClaimSchema = new Schema<GeneratedClaimItem>(
  {
    claimId: { type: String, required: true },
    text: { type: String, required: true },
    citedEvidenceKeys: { type: [String], default: [] },
    basisType: { type: String, required: true },
  },
  { _id: false }
);

const researchResultSchema = new Schema<ResearchResultDoc>(
  {
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ResearchSession',
      required: true,
      index: true,
    },
    runNumber: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'runNumber must be a positive integer.',
      },
    },
    status: {
      type: String,
      enum: RESEARCH_RESULT_STATUSES,
      required: true,
    },
    applicableLawCandidates: {
      type: [Schema.Types.Mixed],
      default: [],
    },
    temporalAnalysis: {
      type: Schema.Types.Mixed,
      default: null,
    },
    retrievedEvidence: {
      type: [retrievedEvidenceItemSchema],
      default: [],
    },
    structuredAnswer: {
      type: Schema.Types.Mixed,
      required: true,
    },
    generatedClaims: {
      type: [generatedClaimSchema],
      default: [],
    },
    verificationResults: {
      type: {
        stage: {
          type: String,
          enum: VERIFICATION_STAGES,
          required: true,
          default: 'PHASE_7_VERIFIED',
        },
        overallStatus: {
          type: String,
          enum: VERIFICATION_OVERALL_STATUSES,
          default: undefined,
        },
        checkedAt: { type: Date, default: null },
        checksPerformed: { type: [String], default: [] },
        metrics: { type: Schema.Types.Mixed, default: undefined },
        claimAudits: { type: [Schema.Types.Mixed], default: [] },
        strippedCitations: { type: [Schema.Types.Mixed], default: [] },
        notes: { type: [String], default: [] },
      },
      _id: false,
      required: true,
      default: () => ({
        stage: 'PHASE_7_VERIFIED',
        checkedAt: null,
        checksPerformed: [],
        claimAudits: [],
        strippedCitations: [],
        notes: [],
      }),
    },
    executionMeta: {
      type: {
        workflowRunId: { type: String, required: true },
        stagesCompleted: { type: [String], default: [] },
        retrievalAttempts: { type: Number, required: true, default: 0 },
        durationMs: { type: Number, required: true, default: 0 },
        degradedWarnings: { type: [String], default: [] },
        providerError: {
          type: {
            code: { type: String, required: true },
            message: { type: String, required: true },
          },
          _id: false,
          default: null,
        },
      },
      _id: false,
      required: true,
    },
  },
  {
    collection: 'research_results',
    timestamps: true,
    minimize: false,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

researchResultSchema.index({ sessionId: 1, runNumber: -1 }, { unique: true });
researchResultSchema.index({ sessionId: 1, createdAt: -1 });

export function toResearchResultDTO(doc: ResearchResultDoc): ResearchResultDTO {
  return {
    id: doc.id ?? String(doc._id),
    sessionId: String(doc.sessionId),
    runNumber: doc.runNumber,
    status: doc.status,
    applicableLawCandidates: Array.isArray(doc.applicableLawCandidates)
      ? [...doc.applicableLawCandidates]
      : [],
    temporalAnalysis: (doc.temporalAnalysis as Record<string, unknown> | null) ?? null,
    retrievedEvidence: Array.isArray(doc.retrievedEvidence) ? [...doc.retrievedEvidence] : [],
    structuredAnswer: doc.structuredAnswer,
    generatedClaims: Array.isArray(doc.generatedClaims) ? [...doc.generatedClaims] : [],
    verificationResults: {
      stage: doc.verificationResults?.stage ?? 'PHASE_6_PRE_VERIFICATION',
      overallStatus: doc.verificationResults?.overallStatus,
      checkedAt: doc.verificationResults?.checkedAt ?? null,
      checksPerformed: [...(doc.verificationResults?.checksPerformed ?? [])],
      metrics: doc.verificationResults?.metrics,
      claimAudits: [...(doc.verificationResults?.claimAudits ?? [])],
      strippedCitations: [...(doc.verificationResults?.strippedCitations ?? [])],
      notes: [...(doc.verificationResults?.notes ?? [])],
    },
    executionMeta: {
      workflowRunId: doc.executionMeta.workflowRunId,
      stagesCompleted: [...(doc.executionMeta.stagesCompleted ?? [])],
      retrievalAttempts: doc.executionMeta.retrievalAttempts,
      durationMs: doc.executionMeta.durationMs,
      degradedWarnings: [...(doc.executionMeta.degradedWarnings ?? [])],
      providerError: doc.executionMeta.providerError ?? null,
    },
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const ResearchResult: Model<ResearchResultDoc> =
  (mongoose.models.ResearchResult as Model<ResearchResultDoc> | undefined) ??
  mongoose.model<ResearchResultDoc>('ResearchResult', researchResultSchema);
