import { z } from 'zod';
import { DOCUMENT_TYPES, VERIFICATION_STATUSES } from '../../models/LegalDocument.js';

export const RESEARCH_CONTEXTS = [
  'TRANSACTION_COMPLIANCE',
  'ASSESSMENT_PROCEEDING',
  'APPEAL_LITIGATION',
  'GENERAL_INTERPRETATION',
  'UNCLEAR',
] as const;
export const researchContextSchema = z.enum(RESEARCH_CONTEXTS);
export type ResearchContext = z.infer<typeof researchContextSchema>;

export const RESIDENTIAL_STATUSES = [
  'RESIDENT',
  'NON_RESIDENT',
  'RNOR',
  'UNKNOWN',
] as const;
export const residentialStatusSchema = z.enum(RESIDENTIAL_STATUSES);
export type ResidentialStatus = z.infer<typeof residentialStatusSchema>;

export const FACT_SOURCES = ['SUPPLIED', 'INFERRED'] as const;
export const factSourceSchema = z.enum(FACT_SOURCES);
export type FactSource = z.infer<typeof factSourceSchema>;

export const TRANSACTION_CATEGORIES = [
  'TDS / Withholding',
  'Capital Gains',
  'Business Expenditure',
  'Foreign Remittance',
  'Exemption/Deduction',
  'Return Compliance',
  'Penalty/Notice',
  'Other',
] as const;

export const partySchema = z.object({
  role: z.string().trim().min(1),
  entityType: z.string().trim().nullable().optional().default(null),
  residentialStatus: residentialStatusSchema.optional().default('UNKNOWN'),
  source: factSourceSchema,
});
export type ExtractedParty = z.infer<typeof partySchema>;

export const amountSchema = z.object({
  value: z.number().finite().nullable().optional().default(null),
  currency: z.string().trim().nullable().optional().default(null),
  rawText: z.string().trim().nullable().optional().default(null),
  source: factSourceSchema,
});
export type ExtractedAmount = z.infer<typeof amountSchema>;

const nullableIsoOrNull = z
  .string()
  .trim()
  .nullable()
  .optional()
  .transform((val) => {
    if (!val || val.length === 0) return null;
    return val;
  });

/**
 * Strictly separates every Indian income-tax date and period concept
 * per PRD Section 5.2. None of these fields are treated as interchangeable.
 */
export const datesSchema = z.object({
  transactionDate: nullableIsoOrNull.default(null),
  paymentOrCreditDate: nullableIsoOrNull.default(null),
  previousYear: nullableIsoOrNull.default(null),
  financialYear: nullableIsoOrNull.default(null),
  assessmentYear: nullableIsoOrNull.default(null),
  taxYear: nullableIsoOrNull.default(null),
  returnOrCompliancePeriod: nullableIsoOrNull.default(null),
  proceedingOrNoticeDate: nullableIsoOrNull.default(null),
  amendmentReferenceDate: nullableIsoOrNull.default(null),
});
export type ExtractedDates = z.infer<typeof datesSchema>;

export const suppliedFactSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  value: z.string().trim().min(1),
  source: z.literal('SUPPLIED'),
});
export type SuppliedFact = z.infer<typeof suppliedFactSchema>;

export const inferredFactSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  value: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  source: z.literal('INFERRED'),
});
export type InferredFact = z.infer<typeof inferredFactSchema>;

export const confirmedFactSchema = z.object({
  key: z.string().trim().min(1),
  label: z.string().trim().min(1),
  value: z.string().trim().min(1),
  confirmedByUser: z.literal(true),
});
export type ConfirmedFact = z.infer<typeof confirmedFactSchema>;

export const missingMaterialFactSchema = z.object({
  key: z.string().trim().min(1),
  question: z.string().trim().min(1),
  whyItMatters: z.string().trim().min(1),
  priority: z.enum(['CRITICAL', 'IMPORTANT']),
});
export type MissingMaterialFact = z.infer<typeof missingMaterialFactSchema>;

/**
 * Schema expected from the LLM extraction layer.
 * Notice `confirmedFacts` is intentionally absent: only explicit user actions
 * can create confirmed facts.
 */
export const llmQueryExtractionSchema = z.object({
  suggestedTitle: z.string().trim().min(1).max(160).optional(),
  issueDescription: z.string().trim().min(1),
  researchContext: researchContextSchema.default('UNCLEAR'),
  transactionCategory: z.string().trim().min(1).default('Other'),
  parties: z.array(partySchema).default([]),
  amount: amountSchema.nullable().default(null),
  dates: datesSchema.default({
    transactionDate: null,
    paymentOrCreditDate: null,
    previousYear: null,
    financialYear: null,
    assessmentYear: null,
    taxYear: null,
    returnOrCompliancePeriod: null,
    proceedingOrNoticeDate: null,
    amendmentReferenceDate: null,
  }),
  suppliedFacts: z.array(suppliedFactSchema).default([]),
  inferredFacts: z.array(inferredFactSchema).default([]),
  missingMaterialFacts: z.array(missingMaterialFactSchema).default([]),
  candidateLegalConcepts: z.array(z.string().trim().min(1)).default([]),
  explicitStatutoryRefs: z.array(z.string().trim().min(1)).default([]),
  searchTerms: z.array(z.string().trim().min(1)).default([]),
});
export type LlmQueryExtractionPayload = z.infer<typeof llmQueryExtractionSchema>;

/**
 * Full normalized representation persisted on ResearchSession.activeStructuredQuery
 * per FR-03 and PRD Section 8.2.
 */
export const structuredQuerySchema = z.object({
  originalQuery: z.string().min(1),
  issueDescription: z.string().trim().min(1),
  researchContext: researchContextSchema,
  transactionCategory: z.string().trim().min(1),
  parties: z.array(partySchema),
  amount: amountSchema.nullable(),
  dates: datesSchema,
  suppliedFacts: z.array(suppliedFactSchema),
  inferredFacts: z.array(inferredFactSchema),
  confirmedFacts: z.array(confirmedFactSchema),
  assumptions: z.array(z.string()).default([]),
  missingMaterialFacts: z.array(missingMaterialFactSchema),
  candidateLegalConcepts: z.array(z.string().trim().min(1)),
  explicitStatutoryRefs: z.array(z.string().trim().min(1)),
  searchTerms: z.array(z.string().trim().min(1)),
});
export type StructuredQueryRepresentation = z.infer<typeof structuredQuerySchema>;

// ---------------------------------------------------------------------------
// Temporal Resolution Types (PRD Section 5.3 & 8.3)
// ---------------------------------------------------------------------------

export const candidateLegislationSchema = z.object({
  actOrRulesName: z.string(),
  role: z.enum(['PRIMARY_CANDIDATE', 'SECONDARY_TRANSITIONAL', 'PROCEDURAL_CHECK']),
  reason: z.string(),
});
export type CandidateLegislation = z.infer<typeof candidateLegislationSchema>;

export const suppliedDateEntrySchema = z.object({
  field: z.enum([
    'transactionDate',
    'paymentOrCreditDate',
    'previousYear',
    'financialYear',
    'assessmentYear',
    'taxYear',
    'returnOrCompliancePeriod',
    'proceedingOrNoticeDate',
    'amendmentReferenceDate',
  ]),
  label: z.string(),
  value: z.string(),
  normalizedIsoDate: z.string().nullable(),
});
export type SuppliedDateEntry = z.infer<typeof suppliedDateEntrySchema>;

export const inferredPeriodEntrySchema = z.object({
  field: z.enum(['previousYear', 'financialYear', 'assessmentYear', 'taxYear']),
  value: z.string(),
  inferredFrom: z.string(),
  isInferred: z.literal(true),
});
export type InferredPeriodEntry = z.infer<typeof inferredPeriodEntrySchema>;

export const corpusMatchSummarySchema = z.object({
  chunkId: z.string(),
  legalDocumentId: z.string(),
  documentTitle: z.string(),
  documentType: z.enum(DOCUMENT_TYPES),
  sourceTier: z.number().int().min(1).max(5),
  actOrRulesName: z.string().nullable(),
  identifier: z.string().nullable(),
  versionIdentifier: z.string().nullable(),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  officialUrl: z.string().nullable(),
  excerpt: z.string(),
});
export type CorpusMatchSummary = z.infer<typeof corpusMatchSummarySchema>;

export const candidateProvisionVersionSummarySchema = z.object({
  provisionId: z.string(),
  provisionKey: z.string(),
  actOrRulesName: z.string(),
  identifier: z.string(),
  heading: z.string().nullable(),
  versionId: z.string().nullable(),
  versionIdentifier: z.string().nullable(),
  validFrom: z.string().nullable(),
  validUntil: z.string().nullable(),
  verificationStatus: z.string(),
  resolutionStatus: z.enum(['RESOLVED', 'UNRESOLVED', 'AMBIGUOUS']),
  reason: z.string(),
});
export type CandidateProvisionVersionSummary = z.infer<
  typeof candidateProvisionVersionSummarySchema
>;

export const relevantAmendmentSchema = z.object({
  provisionIdentifier: z.string().optional(),
  amendmentSource: z.string().optional(),
  effectiveDate: z.string().nullable(),
  note: z.string(),
});
export type RelevantAmendment = z.infer<typeof relevantAmendmentSchema>;

export const transitionalCheckSchema = z.object({
  topic: z.string(),
  reason: z.string(),
  corpusMatches: z.array(corpusMatchSummarySchema),
});
export type TransitionalCheck = z.infer<typeof transitionalCheckSchema>;

export const TEMPORAL_EVIDENCE_STATUSES = [
  'RESOLVED_FROM_CORPUS',
  'CANDIDATE_WITH_CAVEATS',
  'UNRESOLVED',
] as const;
export type TemporalEvidenceStatus = (typeof TEMPORAL_EVIDENCE_STATUSES)[number];

export interface TemporalResolution {
  suppliedDatesAndPeriods: SuppliedDateEntry[];
  inferredPeriods: InferredPeriodEntry[];
  resolvedTargetDate: Date | null;
  resolvedTargetDateIso: string | null;
  researchContext: ResearchContext;
  crossBoundaryTransition: boolean;
  candidateLegislation: CandidateLegislation[];
  candidateProvisionVersions: CandidateProvisionVersionSummary[];
  relevantAmendmentDatesFound: RelevantAmendment[];
  transitionalOrSavingsChecks: TransitionalCheck[];
  missingFacts: string[];
  evidenceStatus: TemporalEvidenceStatus;
  explanation: string;
}

// ---------------------------------------------------------------------------
// Research Query Plan Types (Step 5)
// ---------------------------------------------------------------------------

export interface PlannedRetrievalSubQuery {
  id: string;
  purpose: 'PRIMARY_SUBSTANTIVE' | 'TRANSITIONAL_SAVINGS' | 'RULES_CIRCULAR_FOLLOWUP';
  label: string;
  query: string;
  filters: {
    actOrRulesName?: string | null;
    documentTypes?: Array<(typeof DOCUMENT_TYPES)[number]>;
    maxSourceTier?: 1 | 2 | 3 | 4 | 5;
    identifier?: string | null;
    targetDate?: string | null;
    includeUnknownDates: boolean;
  };
  topK: number;
  rationale: string;
}

export interface ResearchQueryPlan {
  generatedAt: string;
  totalSubQueries: number;
  requiresTransitionalCheck: boolean;
  subQueries: PlannedRetrievalSubQuery[];
  notes: string[];
}
