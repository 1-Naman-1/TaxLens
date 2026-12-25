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
  latestResult?: ResearchResultDTO | null;
}

export interface ClarifyPayload {
  answers?: string;
  updatedFacts?: Record<string, string>;
  confirmedFactKeys?: string[];
  updatedDates?: Partial<ExtractedDates>;
  proceedWithAssumptions?: boolean;
  includePreview?: boolean;
}

// ---------------------------------------------------------------------------
// Phase 6: ResearchResult, FR-09 Structured Answer & LangGraph SSE Events
// ---------------------------------------------------------------------------

export type ResearchResultStatus = 'COMPLETED' | 'INSUFFICIENT_EVIDENCE' | 'FAILED';

export type ReasoningBasisType =
  | 'STATUTORY_TEXT'
  | 'DEPARTMENTAL_GUIDANCE'
  | 'AI_INTERPRETATION'
  | 'USER_FACT_ASSUMPTION'
  | 'UNRESOLVED_QUESTION';

export type VerificationOverallStatus =
  | 'EVIDENCE_CHECKS_PASSED'
  | 'PASSED_WITH_CAVEATS'
  | 'INSUFFICIENT_EVIDENCE'
  | 'FAILED_VERIFICATION';

export type ClaimSupportStatus =
  | 'SUPPORTED'
  | 'PARTIALLY_SUPPORTED'
  | 'UNSUPPORTED'
  | 'CONTRADICTED';

export type ClaimCategory =
  | 'STATUTORY_SOURCE_TEXT'
  | 'DEPARTMENTAL_GUIDANCE'
  | 'AI_INTERPRETATION'
  | 'USER_FACT_ASSUMPTION'
  | 'UNRESOLVED_QUESTION';

export type VerificationIssueFlag =
  | 'MISSING_CITATION'
  | 'HALLUCINATED_REFERENCE'
  | 'QUOTE_NOT_IN_SOURCE'
  | 'SOURCE_TIER_MISMATCH'
  | 'TEMPORAL_MISMATCH'
  | 'OVERSTATED_CERTAINTY'
  | 'UNSUPPLIED_FACT_INTRODUCED'
  | 'CONFLICTING_SOURCES';

export type VerificationActionTaken =
  | 'KEPT'
  | 'DOWNGRADED_TO_QUALIFIED'
  | 'RECLASSIFIED_GUIDANCE'
  | 'REMOVED';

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

export type WorkflowStage =
  | 'QUERY_UNDERSTANDING'
  | 'TEMPORAL_RESOLUTION'
  | 'QUERY_PLANNING'
  | 'HYBRID_RETRIEVAL'
  | 'ANSWER_SYNTHESIS'
  | 'CLAIM_VERIFICATION'
  | 'FINALIZING';

export interface WorkflowStageEvent {
  workflowRunId: string;
  stage: WorkflowStage;
  status: 'STARTED' | 'COMPLETED' | 'SKIPPED' | 'RETRYING' | 'FAILED';
  message: string;
  timestamp: string;
  meta?: Record<string, unknown>;
}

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
  documentType: string;
  sourceTier: number;
  issuingAuthority: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  identifier: string | null;
  hierarchyPath: string[];
  versionIdentifier: string | null;
  validFrom: string | null;
  validUntil: string | null;
  publicationDate: string | null;
  officialUrl: string | null;
  retrievedAt: string | null;
  lastVerifiedAt: string | null;
  verificationStatus: string;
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

export interface StructuredResearchAnswer {
  shortAnswer: string;
  factsConsidered: Array<{
    label: string;
    value: string;
    source: 'CONFIRMED' | 'SUPPLIED';
  }>;
  missingFactsAndAssumptions: Array<{
    item: string;
    type: 'MISSING_FACT' | 'ASSUMPTION';
    impact: string;
  }>;
  potentiallyApplicableLegislation: Array<{
    actOrRulesName: string;
    role: string;
    rationale: string;
  }>;
  relevantProvisions: Array<{
    actOrRulesName: string;
    identifier: string;
    heading?: string | null;
    sourceTier: number;
    evidenceKeys: string[];
  }>;
  reasoning: Array<{
    point: string;
    explanation: string;
    evidenceKeys: string[];
    basisType: ReasoningBasisType;
  }>;
  applicablePeriodAndVersion: {
    periodSummary: string;
    versionSummary: string;
    dateCaveats: string[];
  };
  amendmentAndEffectiveDateAnalysis: {
    summary: string;
    amendmentItems: Array<{
      description: string;
      effectiveDate: string | null;
      evidenceKeys: string[];
    }>;
    unknownDateWarnings: string[];
  };
  supportingOfficialSources: Array<{
    evidenceKey: string;
    title: string;
    documentType: string;
    sourceTier: number;
    identifier?: string | null;
    officialUrl: string | null;
    relevanceNote: string;
  }>;
  uncertaintiesAndVerificationPoints: string[];
}

export interface ResearchResultDTO {
  id: string;
  sessionId: string;
  runNumber: number;
  status: ResearchResultStatus;
  applicableLawCandidates: unknown[];
  temporalAnalysis: TemporalResolution | null;
  retrievedEvidence: RetrievedEvidenceItem[];
  structuredAnswer: StructuredResearchAnswer;
  generatedClaims: Array<{
    claimId: string;
    text: string;
    citedEvidenceKeys: string[];
    basisType: string;
  }>;
  verificationResults: {
    stage: 'PHASE_6_PRE_VERIFICATION' | 'PHASE_7_VERIFIED';
    overallStatus?: VerificationOverallStatus;
    checkedAt: string | null;
    checksPerformed?: string[];
    metrics?: VerificationMetrics;
    claimAudits?: ClaimAuditItem[];
    strippedCitations?: StrippedCitationItem[];
    notes: string[];
  };
  executionMeta: {
    workflowRunId: string;
    stagesCompleted: string[];
    retrievalAttempts: number;
    durationMs: number;
    degradedWarnings: string[];
    providerError?: { code: string; message: string } | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface RunResearchWorkflowResponse {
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

export interface ResearchResultsListResponse {
  sessionId: string;
  results: ResearchResultDTO[];
}

export interface ResearchHistoryItem {
  id: string;
  title: string;
  originalQuery: string;
  status: ResearchSessionStatus;
  candidateActs: string[];
  latestVerificationStatus: string | null;
  sourceCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchHistoryResponse {
  items: ResearchHistoryItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}
