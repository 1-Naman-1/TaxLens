import { z } from 'zod';
import { DOCUMENT_TYPES } from '../../models/LegalDocument.js';

/**
 * All 10 test categories required by PRD Section 15.2.
 */
export const EVAL_CATEGORIES = [
  'CURRENT_PERIOD_LOOKUP',
  'HISTORICAL_PERIOD_LOOKUP',
  'AMENDMENT_EFFECTIVE_DATE',
  'ACT_1961_VS_2025',
  'MISSING_FACT_CLARIFICATION',
  'EXACT_SECTION_SUBSECTION',
  'IRRELEVANT_PROVISION_REJECTION',
  'CITATION_AND_SOURCE_TEXT_VALIDATION',
  'INSUFFICIENT_EVIDENCE_ABSTENTION',
  'CONFLICTING_OR_INCOMPLETE_SOURCES',
] as const;

export type EvalCategory = (typeof EVAL_CATEGORIES)[number];

export const evalCorpusDocSchema = z.object({
  docKey: z.string().trim().min(1),
  title: z.string().trim().min(1),
  documentType: z.enum(DOCUMENT_TYPES),
  issuingAuthority: z.string().trim().min(1),
  actOrRulesName: z.string().trim().min(1),
  officialUrl: z.string().trim().url().nullable().default(null),
  identifier: z.string().trim().min(1),
  versionIdentifier: z.string().trim().min(1),
  publicationDate: z.string().trim().nullable().default(null),
  validFrom: z.string().trim().nullable().default(null),
  validUntil: z.string().trim().nullable().default(null),
  excerptText: z.string().trim().min(1),
  hierarchyPath: z.array(z.string().trim().min(1)).default([]),
});

export type EvalCorpusDoc = z.infer<typeof evalCorpusDocSchema>;

/**
 * Each evaluation case captures PRD Section 15.1 fields without confidential client identifiers.
 */
export const evalCaseSchema = z.object({
  id: z.string().trim().min(1),
  category: z.enum(EVAL_CATEGORIES),
  originalQuestion: z.string().trim().min(5),
  relevantFacts: z.array(z.string().trim()).default([]),
  missingFacts: z.array(z.string().trim()).default([]),
  expectedLegalIssue: z.string().trim().min(1),
  expectedSourceDocuments: z.array(z.string().trim()).default([]),
  expectedProvisions: z.array(z.string().trim()).default([]),
  irrelevantProvisionsToReject: z.array(z.string().trim()).default([]),
  relevantDateOrPeriod: z.string().trim().nullable().default(null),
  expectedActFramework: z.array(z.string().trim()).default([]),
  expectedVersionIdentifier: z.string().trim().nullable().default(null),
  knownAmendmentsOrTransitionIssues: z.array(z.string().trim()).default([]),
  expectedAbstention: z.boolean().default(false),
  expectedClarification: z.boolean().default(false),
  expectedConflictCaveat: z.boolean().default(false),
  expertReviewedExpectedResult: z.string().trim().min(1),
  /** Optional synthetic injection payload used only in offline smoke tests */
  syntheticFaultInjection: z
    .object({
      fakeEvidenceKey: z.string().trim().optional(),
      fakeOfficialUrl: z.string().trim().optional(),
      misclassifiedFaqAsStatute: z.boolean().optional(),
      fabricatedQuote: z.string().trim().optional(),
    })
    .optional(),
});

export type EvalCase = z.infer<typeof evalCaseSchema>;

export const evalDatasetSchema = z.object({
  schemaVersion: z.literal('1.0'),
  datasetName: z.string().trim().min(1),
  description: z.string().trim().min(1),
  /** Must be true for synthetic plumbing fixtures; false ONLY for real CA-reviewed anonymised sets */
  isSynthetic: z.boolean(),
  reviewerStatus: z.enum(['SYNTHETIC_PLUMBING_ONLY', 'PENDING_CA_REVIEW', 'CA_REVIEWED']),
  warningBanner: z.string().trim().optional(),
  /** Optional offline corpus fixtures (never treated as authoritative legal data) */
  offlineCorpusFixtures: z.array(evalCorpusDocSchema).default([]),
  cases: z.array(evalCaseSchema).min(1),
});

export type EvalDataset = z.infer<typeof evalDatasetSchema>;

/**
 * All 10 quality metrics required by PRD Section 15.4.
 */
export interface EvalMetricsSummary {
  retrievalRecall: number;
  topPassagePrecision: number;
  provisionIdentificationAccuracy: number;
  historicalVersionSelectionAccuracy: number;
  citationValidityRate: number;
  claimToEvidenceSupportRate: number;
  unsupportedClaimRate: number;
  correctAbstentionRate: number;
  clarificationQualityRate: number;
  averageCompletionTimeMs: number;
}

export interface EvalCaseReport {
  id: string;
  category: EvalCategory;
  passed: boolean;
  durationMs: number;
  status: string;
  overallVerificationStatus: string | null;
  retrievalRecall: number | null;
  topPassagePrecision: number | null;
  provisionIdentified: boolean | null;
  historicalVersionMatched: boolean | null;
  citationValidityRate: number | null;
  claimSupportRate: number | null;
  unsupportedClaimRate: number | null;
  abstentionMatched: boolean | null;
  clarificationMatched: boolean | null;
  notes: string[];
}

export interface EvalRunReport {
  schemaVersion: '1.0';
  runId: string;
  generatedAt: string;
  mode: 'offline' | 'live';
  datasetName: string;
  isSynthetic: boolean;
  reviewerStatus: EvalDataset['reviewerStatus'];
  disclaimer: string;
  categoriesCovered: EvalCategory[];
  totalCases: number;
  passedCases: number;
  metrics: EvalMetricsSummary;
  caseReports: EvalCaseReport[];
}
