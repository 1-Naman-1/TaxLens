import type { RetrievedCandidateProvenance } from './retrieval';

export type ResearchSessionStatus =
  | 'DRAFT'
  | 'AWAITING_CLARIFICATION'
  | 'READY_FOR_RESEARCH'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'FAILED';

export type ResearchContext =
  | 'TRANSACTION_COMPLIANCE'
  | 'ASSESSMENT_PROCEEDING'
  | 'APPEAL_LITIGATION'
  | 'GENERAL_INTERPRETATION'
  | 'UNCLEAR';

export type TemporalEvidenceStatus =
  | 'RESOLVED_FROM_CORPUS'
  | 'CANDIDATE_WITH_CAVEATS'
  | 'UNRESOLVED';

export interface ExtractedParty {
  role: string;
  entityType: string | null;
  residentialStatus: 'RESIDENT' | 'NON_RESIDENT' | 'RNOR' | 'UNKNOWN';
  source: 'SUPPLIED' | 'INFERRED';
}

export interface ExtractedAmount {
  value: number | null;
  currency: string | null;
  rawText: string | null;
  source: 'SUPPLIED' | 'INFERRED';
}

export interface ExtractedDates {
  transactionDate: string | null;
  paymentOrCreditDate: string | null;
  previousYear: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  taxYear: string | null;
  returnOrCompliancePeriod: string | null;
  proceedingOrNoticeDate: string | null;
  amendmentReferenceDate: string | null;
}

export interface SuppliedFact {
  key: string;
  label: string;
  value: string;
  source: 'SUPPLIED';
}

export interface InferredFact {
  key: string;
  label: string;
  value: string;
  reason: string;
  source: 'INFERRED';
}

export interface ConfirmedFact {
  key: string;
  label: string;
  value: string;
  confirmedByUser: true;
}

export interface MissingMaterialFact {
  key: string;
  question: string;
  whyItMatters: string;
  priority: 'CRITICAL' | 'IMPORTANT';
}

export interface StructuredQueryRepresentation {
  originalQuery: string;
  issueDescription: string;
  researchContext: ResearchContext;
  transactionCategory: string;
  parties: ExtractedParty[];
  amount: ExtractedAmount | null;
  dates: ExtractedDates;
  suppliedFacts: SuppliedFact[];
  inferredFacts: InferredFact[];
  confirmedFacts: ConfirmedFact[];
  assumptions: string[];
  missingMaterialFacts: MissingMaterialFact[];
  candidateLegalConcepts: string[];
  explicitStatutoryRefs: string[];
  searchTerms: string[];
}

export interface SuppliedDateEntry {
  field: keyof ExtractedDates;
  label: string;
  value: string;
  normalizedIsoDate: string | null;
}

export interface InferredPeriodEntry {
  field: 'previousYear' | 'financialYear' | 'assessmentYear' | 'taxYear';
  value: string;
  inferredFrom: string;
  isInferred: true;
}

export interface CandidateLegislation {
  actOrRulesName: string;
  role: 'PRIMARY_CANDIDATE' | 'SECONDARY_TRANSITIONAL' | 'PROCEDURAL_CHECK';
  reason: string;
}

export interface CandidateProvisionVersionSummary {
  provisionId: string;
  provisionKey: string;
  actOrRulesName: string;
  identifier: string;
  heading: string | null;
  versionId: string | null;
  versionIdentifier: string | null;
  validFrom: string | null;
  validUntil: string | null;
  verificationStatus: string;
  resolutionStatus: 'RESOLVED' | 'UNRESOLVED' | 'AMBIGUOUS';
  reason: string;
}

export interface RelevantAmendment {
  provisionIdentifier?: string;
  amendmentSource?: string;
  effectiveDate: string | null;
  note: string;
}

export interface CorpusMatchSummary {
  chunkId: string;
  legalDocumentId: string;
  documentTitle: string;
  documentType: string;
  sourceTier: number;
  actOrRulesName: string | null;
  identifier: string | null;
  versionIdentifier: string | null;
  validFrom: string | null;
  validUntil: string | null;
  verificationStatus: string;
  officialUrl: string | null;
  excerpt: string;
}

export interface TransitionalCheck {
  topic: string;
  reason: string;
  corpusMatches: CorpusMatchSummary[];
}

export interface TemporalResolution {
  suppliedDatesAndPeriods: SuppliedDateEntry[];
  inferredPeriods: InferredPeriodEntry[];
  resolvedTargetDate: string | null;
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

export interface PlannedRetrievalSubQuery {
  id: string;
  purpose: 'PRIMARY_SUBSTANTIVE' | 'TRANSITIONAL_SAVINGS' | 'RULES_CIRCULAR_FOLLOWUP';
  label: string;
  query: string;
  filters: {
    actOrRulesName?: string | null;
    documentTypes?: string[];
    maxSourceTier?: number;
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

export interface ResearchAnalyzeResponse {
  sessionId: string;
  title: string;
  status: ResearchSessionStatus;
  structuredQuery: StructuredQueryRepresentation;
  clarificationQuestions: MissingMaterialFact[];
  temporalResolution: TemporalResolution;
  queryPlan: ResearchQueryPlan;
  previewCandidates: RetrievedCandidateProvenance[];
  previewDegraded: boolean;
  previewDegradedReasons: string[];
  usage?: {
    inputTokens: number | null;
    outputTokens: number | null;
    model: string;
  };
}

export interface ResearchSessionDTO {
  id: string;
  userId: string;
  title: string;
  originalQuery: string;
  status: ResearchSessionStatus;
  activeStructuredQuery: StructuredQueryRepresentation | null;
  activeTemporalResolution: TemporalResolution | null;
  activeQueryPlan: ResearchQueryPlan | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchMessageDTO {
  id: string;
  sessionId: string;
  role: 'USER' | 'SYSTEM_CLARIFICATION' | 'ASSISTANT';
  content: string;
  extractedFacts: unknown;
  confirmedFacts: unknown;
  assumptions: string[];
  clarificationQuestions: MissingMaterialFact[];
  createdAt: string;
}

export interface ResearchSessionDetailResponse {
  session: ResearchSessionDTO;
  messages: ResearchMessageDTO[];
}

export interface ClarifyPayload {
  answers?: string;
  updatedFacts?: Record<string, string>;
  confirmedFactKeys?: string[];
  updatedDates?: Partial<ExtractedDates>;
  proceedWithAssumptions?: boolean;
  includePreview?: boolean;
}
