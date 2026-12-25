import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetEnvCache } from '../src/config/env.js';
import { LegalDocument, type LegalDocumentDoc } from '../src/models/LegalDocument.js';
import { ResearchMessage, type ResearchMessageDoc } from '../src/models/ResearchMessage.js';
import {
  ResearchResult,
  type GeneratedClaimItem,
  type ResearchResultDoc,
  type RetrievedEvidenceItem,
  type StructuredResearchAnswer,
} from '../src/models/ResearchResult.js';
import { ResearchSession, type ResearchSessionDoc } from '../src/models/ResearchSession.js';
import { Provision } from '../src/models/Provision.js';
import { ProvisionVersion } from '../src/models/ProvisionVersion.js';
import type { LlmService } from '../src/services/interfaces/index.js';
import { MockDeterministicLlmService } from '../src/services/llm/mockLlmService.js';
import { EVAL_CATEGORIES } from '../src/services/evaluation/evalSchema.js';
import type { StructuredQueryRepresentation, TemporalResolution } from '../src/services/research/schemas.js';
import type { HybridLegalRetriever } from '../src/services/retrieval/hybridRetriever.js';
import {
  validateCitationsAgainstRegistry,
  verifyResearchResult,
  type RegistrySnapshot,
} from '../src/services/verification/index.js';
import {
  MAX_RETRIEVAL_ATTEMPTS,
  executeResearchWorkflow,
  type WorkflowStageEvent,
} from '../src/services/workflow/researchGraph.js';
import { runEvaluationSuite } from '../src/scripts/evalRunner.js';

function makeStructuredQuery(overrides: Partial<StructuredQueryRepresentation> = {}): StructuredQueryRepresentation {
  return {
    originalQuery:
      'Indian company paid a resident consultant Rs 5,00,000 for technical services on 2024-08-15 in FY 2024-25.',
    issueDescription: 'TDS applicability for technical services.',
    researchContext: 'TRANSACTION_COMPLIANCE',
    transactionCategory: 'TDS / Withholding',
    parties: [
      { role: 'Payer', entityType: 'Company', residentialStatus: 'RESIDENT', source: 'SUPPLIED' },
      { role: 'Payee', entityType: 'Consultant', residentialStatus: 'RESIDENT', source: 'SUPPLIED' },
    ],
    amount: { value: 500000, currency: 'INR', rawText: 'Rs 5,00,000', source: 'SUPPLIED' },
    dates: {
      transactionDate: '2024-08-15',
      paymentOrCreditDate: '2024-08-15',
      previousYear: null,
      financialYear: '2024-25',
      assessmentYear: null,
      taxYear: null,
      returnOrCompliancePeriod: null,
      proceedingOrNoticeDate: null,
      amendmentReferenceDate: null,
    },
    suppliedFacts: [
      { key: 'amount', label: 'Amount', value: 'Rs 5,00,000', source: 'SUPPLIED' },
      { key: 'financialYear', label: 'Financial Year', value: '2024-25', source: 'SUPPLIED' },
    ],
    inferredFacts: [],
    confirmedFacts: [],
    assumptions: [],
    missingMaterialFacts: [],
    candidateLegalConcepts: ['TDS / withholding tax applicability'],
    explicitStatutoryRefs: ['Section 194J'],
    searchTerms: ['194J', 'technical services'],
    ...overrides,
  };
}

function makeTemporal(targetIso: string | null = '2024-08-15'): TemporalResolution {
  return {
    suppliedDatesAndPeriods: [],
    inferredPeriods: [],
    resolvedTargetDate: targetIso,
    resolvedTargetDateIso: targetIso,
    researchContext: 'TRANSACTION_COMPLIANCE',
    crossBoundaryTransition: false,
    candidateLegislation: [
      {
        actOrRulesName: 'Income-tax Act, 1961',
        role: 'PRIMARY_CANDIDATE',
        reason: 'Target date precedes 1 April 2026.',
      },
    ],
    candidateProvisionVersions: [],
    relevantAmendmentDatesFound: [],
    transitionalOrSavingsChecks: [],
    missingFacts: [],
    evidenceStatus: 'RESOLVED_FROM_CORPUS',
    explanation: targetIso ? `Resolved to ${targetIso}.` : 'Unresolved target date.',
  };
}

function makeEvidenceAndSnapshot(opts?: {
  docType?: 'STATUTE' | 'RULES' | 'NOTIFICATION_CIRCULAR' | 'FORMS_GUIDANCE' | 'FAQ_EXPLANATORY';
  sourceTier?: 1 | 2 | 3 | 4 | 5;
  identifier?: string;
  versionIdentifier?: string;
  validFrom?: Date | null;
  validUntil?: Date | null;
  publicationDate?: Date | null;
  officialUrl?: string | null;
  excerptText?: string;
  evidenceKey?: string;
}): { evidence: RetrievedEvidenceItem; snapshot: RegistrySnapshot } {
  const docId = new mongoose.Types.ObjectId().toString();
  const provId = new mongoose.Types.ObjectId().toString();
  const verId = new mongoose.Types.ObjectId().toString();
  const documentType = opts?.docType ?? 'STATUTE';
  const sourceTier = opts?.sourceTier ?? 1;
  const identifier = opts?.identifier ?? '194J';
  const versionIdentifier = opts?.versionIdentifier ?? 'FA-2020-V1';
  const validFrom = opts?.validFrom !== undefined ? opts.validFrom : new Date('2020-04-01T00:00:00.000Z');
  const validUntil = opts?.validUntil !== undefined ? opts.validUntil : null;
  const publicationDate =
    opts?.publicationDate !== undefined ? opts.publicationDate : new Date('2020-03-27T00:00:00.000Z');
  const officialUrl =
    opts?.officialUrl !== undefined
      ? opts.officialUrl
      : 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx';
  const excerptText =
    opts?.excerptText ??
    'Section 194J: Any person responsible for paying to a resident any sum by way of fees for technical services shall deduct tax at 2% where aggregate exceeds Rs. 30,000 in a financial year.';

  const evidence: RetrievedEvidenceItem = {
    evidenceKey: opts?.evidenceKey ?? 'E1',
    chunkId: `chunk-${docId}`,
    legalDocumentId: docId,
    documentTitle:
      documentType === 'FAQ_EXPLANATORY'
        ? 'Official FAQ on TDS'
        : 'Income-tax Act, 1961 (Official Compilation)',
    documentType,
    sourceTier,
    issuingAuthority: documentType === 'FAQ_EXPLANATORY' ? 'CBDT' : 'Parliament of India',
    provisionId: provId,
    provisionVersionId: verId,
    identifier,
    hierarchyPath: ['Income-tax Act, 1961', `Section ${identifier}`],
    versionIdentifier,
    validFrom,
    validUntil,
    publicationDate,
    officialUrl,
    retrievedAt: new Date('2026-01-10T00:00:00.000Z'),
    lastVerifiedAt: null,
    verificationStatus: 'UNVERIFIED',
    excerptText,
    expandedContext: [],
    scores: {
      vectorScore: null,
      vectorRank: null,
      bm25Score: 1,
      bm25Rank: 1,
      rrfScore: 0.02,
      sourceTierBoost: 1.15,
      rerankScore: 1,
      finalScore: 0.03,
      matchSources: ['bm25'],
      reasons: [],
    },
  };

  const snapshot: RegistrySnapshot = {
    legalDocuments: new Map([
      [
        docId,
        {
          id: docId,
          title: evidence.documentTitle,
          documentType,
          sourceTier,
          officialUrl,
          publicationDate,
          effectiveFrom: validFrom,
          effectiveUntil: validUntil,
        },
      ],
    ]),
    provisions: new Map([
      [
        provId,
        {
          id: provId,
          legalDocumentId: docId,
          identifier,
          documentType,
          sourceTier,
        },
      ],
    ]),
    provisionVersions: new Map([
      [
        verId,
        {
          id: verId,
          provisionId: provId,
          versionIdentifier,
          validFrom,
          validUntil,
        },
      ],
    ]),
  };

  return { evidence, snapshot };
}

function mergeSnapshots(...snaps: RegistrySnapshot[]): RegistrySnapshot {
  const legalDocuments = new Map();
  const provisions = new Map();
  const provisionVersions = new Map();
  for (const s of snaps) {
    for (const [k, v] of s.legalDocuments) legalDocuments.set(k, v);
    for (const [k, v] of s.provisions) provisions.set(k, v);
    for (const [k, v] of s.provisionVersions) provisionVersions.set(k, v);
  }
  return { legalDocuments, provisions, provisionVersions };
}

function makeBaseAnswer(overrides: Partial<StructuredResearchAnswer> = {}): StructuredResearchAnswer {
  return {
    shortAnswer: 'Based on [E1], Section 194J applies to resident fees for technical services at 2% above Rs. 30,000.',
    factsConsidered: [
      { label: 'Amount', value: 'Rs 5,00,000', source: 'SUPPLIED' },
      { label: 'Financial Year', value: '2024-25', source: 'SUPPLIED' },
    ],
    missingFactsAndAssumptions: [],
    potentiallyApplicableLegislation: [
      { actOrRulesName: 'Income-tax Act, 1961', role: 'PRIMARY_CANDIDATE', rationale: 'FY 2024-25.' },
    ],
    relevantProvisions: [
      {
        actOrRulesName: 'Income-tax Act, 1961',
        identifier: '194J',
        heading: 'Fees for professional or technical services',
        sourceTier: 1,
        evidenceKeys: ['E1'],
      },
    ],
    reasoning: [
      {
        point: 'Section 194J technical services rate',
        explanation:
          'Under Section 194J, fees for technical services paid to a resident attract 2% TDS where aggregate exceeds Rs. 30,000 in a financial year.',
        evidenceKeys: ['E1'],
        basisType: 'STATUTORY_TEXT',
      },
    ],
    applicablePeriodAndVersion: {
      periodSummary: 'FY 2024-25 (target 2024-08-15).',
      versionSummary: 'FA-2020-V1.',
      dateCaveats: [],
    },
    amendmentAndEffectiveDateAnalysis: {
      summary: 'Valid from 2020-04-01.',
      amendmentItems: [
        {
          description: 'Section 194J version FA-2020-V1 active.',
          effectiveDate: '2020-04-01',
          evidenceKeys: ['E1'],
        },
      ],
      unknownDateWarnings: [],
    },
    supportingOfficialSources: [
      {
        evidenceKey: 'E1',
        title: 'Income-tax Act, 1961 (Official Compilation)',
        documentType: 'STATUTE',
        sourceTier: 1,
        identifier: '194J',
        officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
        relevanceNote: 'Primary statutory text.',
      },
    ],
    uncertaintiesAndVerificationPoints: ['Obtain CA review before filing.'],
    ...overrides,
  };
}

describe('TaxLens Phase 7 Verification Engine & Evaluation Harness', () => {
  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/taxlens-test';
    process.env.JWT_SECRET = 'a-very-secure-test-jwt-secret-key-at-least-32-chars';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.COOKIE_SECURE = 'false';
    process.env.COOKIE_SAME_SITE = 'lax';
    process.env.LLM_PROVIDER = 'mock';
    process.env.EMBEDDING_PROVIDER = 'mock';
    process.env.VECTOR_STORE_PROVIDER = 'memory';
    process.env.KEYWORD_SEARCH_PROVIDER = 'bm25_local';
    resetEnvCache();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('catches hallucinated section number and unknown evidenceKey (HALLUCINATED_REFERENCE, stripped)', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot();
    const answer = makeBaseAnswer({
      shortAnswer: 'Per [E1] and [E99], Section 194J and Section 999XYZ apply.',
      reasoning: [
        {
          point: 'Hallucinated reference test',
          explanation: 'Section 999XYZ states fees are exempt with zero TDS.',
          evidenceKeys: ['E1', 'E99'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      supportingOfficialSources: [
        ...makeBaseAnswer().supportingOfficialSources,
        {
          evidenceKey: 'E99',
          title: 'Invented Act',
          documentType: 'STATUTE',
          sourceTier: 1,
          identifier: '999XYZ',
          officialUrl: 'https://invented.example.invalid/999',
          relevanceNote: 'Fabricated',
        },
      ],
    });
    const claims: GeneratedClaimItem[] = [
      {
        claimId: 'C1',
        text: 'Section 999XYZ states fees are exempt with zero TDS.',
        citedEvidenceKeys: ['E1', 'E99'],
        basisType: 'STATUTORY_TEXT',
      },
    ];

    const res = await validateCitationsAgainstRegistry({
      answer,
      claims,
      retrievedEvidence: [evidence],
      temporalResolution: makeTemporal(),
      registrySnapshot: snapshot,
    });

    expect(res.cleanedAnswer.reasoning[0]!.evidenceKeys).toEqual(['E1']);
    expect(res.cleanedAnswer.supportingOfficialSources).toHaveLength(1);
    expect(res.cleanedAnswer.shortAnswer).not.toContain('[E99]');
    expect(res.strippedCitations.some((s) => s.originalValue === 'E99')).toBe(true);
    const finding = res.findingsByClaimId.get('C1');
    expect(finding?.issues).toContain('HALLUCINATED_REFERENCE');
    expect(finding?.details.some((d) => d.includes('999XYZ'))).toBe(true);
  });

  it('strips fabricated / altered officialUrl and never returns it', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot({
      officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
    });

    const answer = makeBaseAnswer({
      supportingOfficialSources: [
        {
          evidenceKey: 'E1',
          title: 'Altered Title',
          documentType: 'STATUTE',
          sourceTier: 1,
          identifier: '194J',
          officialUrl: 'https://evil-or-hallucinated.example.com/194j',
          relevanceNote: 'Primary',
        },
      ],
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer,
      claims: [
        {
          claimId: 'C1',
          text: 'Under Section 194J, fees for technical services paid to a resident attract 2% TDS.',
          citedEvidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal(),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    expect(res.cleanedAnswer.supportingOfficialSources[0]!.officialUrl).toBe(
      'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx'
    );
    expect(
      res.verificationResults.strippedCitations?.some(
        (s) =>
          s.kind === 'OFFICIAL_URL' &&
          s.originalValue === 'https://evil-or-hallucinated.example.com/194j'
      )
    ).toBe(true);
    expect(res.verificationResults.metrics?.strippedInvalidCitations).toBeGreaterThanOrEqual(1);
  });

  it('detects FAQ cited as statutory law (SOURCE_TIER_MISMATCH) and reclassifies to DEPARTMENTAL_GUIDANCE', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot({
      docType: 'FAQ_EXPLANATORY',
      sourceTier: 5,
      identifier: '194J',
      excerptText: 'FAQ explanatory guidance on Section 194J technical services TDS at 2% for residents exceeding Rs. 30,000.',
    });

    const answer = makeBaseAnswer({
      reasoning: [
        {
          point: 'FAQ explanation cited as statute',
          explanation: 'Section 194J technical services TDS at 2% for residents exceeding Rs. 30,000.',
          evidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer,
      claims: [
        {
          claimId: 'C1',
          text: 'Section 194J technical services TDS at 2% for residents exceeding Rs. 30,000.',
          citedEvidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal(),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    expect(res.cleanedAnswer.reasoning[0]!.basisType).toBe('DEPARTMENTAL_GUIDANCE');
    const audit = res.verificationResults.claimAudits?.[0];
    expect(audit?.issues).toContain('SOURCE_TIER_MISMATCH');
    expect(audit?.claimCategory).toBe('DEPARTMENTAL_GUIDANCE');
    expect(audit?.actionTaken).toBe('RECLASSIFIED_GUIDANCE');
    expect(res.verificationResults.overallStatus).toBe('PASSED_WITH_CAVEATS');
  });

  it('flags verbatim quote absent from retrieved excerpt (QUOTE_NOT_IN_SOURCE)', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot();
    const answer = makeBaseAnswer({
      reasoning: [
        {
          point: 'Unverified quote',
          explanation:
            'Section 194J explicitly says "all foreign and domestic consultancy payments are permanently exempt from tax" which applies here.',
          evidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer,
      claims: [
        {
          claimId: 'C1',
          text: answer.reasoning[0]!.explanation,
          citedEvidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal(),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    const audit = res.verificationResults.claimAudits?.[0];
    expect(audit?.issues).toContain('QUOTE_NOT_IN_SOURCE');
    expect(audit?.supportStatus).not.toBe('SUPPORTED');
    // Since the sole claim had a fabricated quote and was removed, overallStatus honestly abstains.
    expect(res.verificationResults.overallStatus).toBe('INSUFFICIENT_EVIDENCE');
  });

  it('detects temporal version mismatch (TEMPORAL_MISMATCH) and resets invented effectiveDate to null', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot({
      versionIdentifier: 'PRE-2020-V0',
      validFrom: new Date('2016-04-01T00:00:00.000Z'),
      validUntil: new Date('2020-03-31T00:00:00.000Z'),
      publicationDate: new Date('2016-05-14T00:00:00.000Z'),
    });

    const answer = makeBaseAnswer({
      amendmentAndEffectiveDateAnalysis: {
        summary: 'Amendment summary.',
        amendmentItems: [
          {
            description: 'Invented effective date item.',
            effectiveDate: '2024-04-01', // Not in metadata or excerpt!
            evidenceKeys: ['E1'],
          },
        ],
        unknownDateWarnings: [],
      },
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer,
      claims: [
        {
          claimId: 'C1',
          text: 'Under Section 194J, fees for technical services paid to a resident attract 2% TDS exceeding Rs. 30,000.',
          citedEvidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal('2024-08-15'),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    const audit = res.verificationResults.claimAudits?.[0];
    expect(audit?.issues).toContain('TEMPORAL_MISMATCH');
    expect(
      res.cleanedAnswer.amendmentAndEffectiveDateAnalysis.amendmentItems[0]!.effectiveDate
    ).toBeNull();
    expect(
      res.verificationResults.strippedCitations?.some((s) => s.kind === 'EFFECTIVE_DATE')
    ).toBe(true);
    expect(res.verificationResults.overallStatus).toBe('PASSED_WITH_CAVEATS');
  });

  it('flags overstated certainty with unknown dates / missing facts (OVERSTATED_CERTAINTY) and qualifies language', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot({
      validFrom: null,
      validUntil: null,
      publicationDate: null,
    });

    const answer = makeBaseAnswer({
      shortAnswer: 'Based on [E1], this payment is guaranteed 100% exempt under Section 194J.',
      reasoning: [
        {
          point: 'Overconfident claim',
          explanation:
            'Section 194J definitely applies and fees for technical services are guaranteed exempt.',
          evidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer,
      claims: [
        {
          claimId: 'C1',
          text: answer.reasoning[0]!.explanation,
          citedEvidenceKeys: ['E1'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery({
        missingMaterialFacts: [
          {
            key: 'dtaaStatus',
            question: 'Does payee hold TRC?',
            whyItMatters: 'Changes withholding.',
            priority: 'IMPORTANT',
          },
        ],
      }),
      temporalResolution: makeTemporal('2024-08-15'),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    const audit = res.verificationResults.claimAudits?.[0];
    expect(audit?.issues).toContain('OVERSTATED_CERTAINTY');
    expect(audit?.actionTaken).toBe('DOWNGRADED_TO_QUALIFIED');
    expect(res.cleanedAnswer.shortAnswer.toLowerCase()).not.toContain('guaranteed');
    expect(res.cleanedAnswer.reasoning[0]!.explanation.toLowerCase()).not.toContain(
      'definitely applies'
    );
    expect(
      res.cleanedAnswer.amendmentAndEffectiveDateAnalysis.unknownDateWarnings.some((w) =>
        /unknown/i.test(w)
      )
    ).toBe(true);
  });

  it('flags unsupplied taxpayer facts introduced in claims (UNSUPPLIED_FACT_INTRODUCED)', async () => {
    const { evidence, snapshot } = makeEvidenceAndSnapshot();
    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer: makeBaseAnswer({
        reasoning: [
          {
            point: 'Unsupplied treaty fact',
            explanation:
              'Since the consultant holds a valid TRC and has no permanent establishment, Section 194J technical services TDS at 2% exceeding Rs. 30,000 is modified.',
            evidenceKeys: ['E1'],
            basisType: 'AI_INTERPRETATION',
          },
        ],
      }),
      claims: [
        {
          claimId: 'C1',
          text: 'Since the consultant holds a valid TRC and has no permanent establishment, Section 194J technical services TDS at 2% exceeding Rs. 30,000 is modified.',
          citedEvidenceKeys: ['E1'],
          basisType: 'AI_INTERPRETATION',
        },
      ],
      retrievedEvidence: [evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal(),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: snapshot,
    });

    expect(res.verificationResults.claimAudits?.[0]?.issues).toContain(
      'UNSUPPLIED_FACT_INTRODUCED'
    );
  });

  it('detects conflicting retrieved sources (CONFLICTING_SOURCES) and emits explicit caveat', async () => {
    const stat = makeEvidenceAndSnapshot({
      evidenceKey: 'E1',
      docType: 'STATUTE',
      sourceTier: 1,
      identifier: '194J',
      versionIdentifier: 'FA-2020-V1',
      excerptText:
        'Section 194J: Any person paying fees for technical services shall deduct tax at 2% where aggregate exceeds Rs. 30,000.',
    });
    const faq = makeEvidenceAndSnapshot({
      evidenceKey: 'E2',
      docType: 'FAQ_EXPLANATORY',
      sourceTier: 5,
      identifier: '194J',
      versionIdentifier: 'FAQ-V1',
      excerptText:
        'FAQ on Section 194J: TDS is not required on payments below Rs. 50,000 for technical services at 10%.',
    });

    const res = await verifyResearchResult({
      resultStatus: 'COMPLETED',
      answer: makeBaseAnswer({
        reasoning: [
          {
            point: 'Check Section 194J',
            explanation: 'Section 194J fees for technical services threshold Rs. 30,000 at 2%.',
            evidenceKeys: ['E1', 'E2'],
            basisType: 'STATUTORY_TEXT',
          },
        ],
      }),
      claims: [
        {
          claimId: 'C1',
          text: 'Section 194J fees for technical services threshold Rs. 30,000 at 2%.',
          citedEvidenceKeys: ['E1', 'E2'],
          basisType: 'STATUTORY_TEXT',
        },
      ],
      retrievedEvidence: [stat.evidence, faq.evidence],
      structuredQuery: makeStructuredQuery(),
      temporalResolution: makeTemporal(),
      llmService: new MockDeterministicLlmService(),
      registrySnapshot: mergeSnapshots(stat.snapshot, faq.snapshot),
    });

    expect(res.verificationResults.metrics?.conflictsDetected).toBeGreaterThanOrEqual(1);
    expect(res.verificationResults.claimAudits?.[0]?.issues).toContain('CONFLICTING_SOURCES');
    expect(
      res.cleanedAnswer.uncertaintiesAndVerificationPoints.some((u) =>
        u.includes('CONFLICTING_SOURCES')
      )
    ).toBe(true);
    expect(res.verificationResults.overallStatus).toBe('PASSED_WITH_CAVEATS');
  });

  describe('Bounded LangGraph verification retry on unsupported claim with no evidence', () => {
    const sessionStore = new Map<string, ResearchSessionDoc>();
    const resultStore = new Map<string, ResearchResultDoc>();
    const messageStore = new Map<string, ResearchMessageDoc>();
    const legalDocStore = new Map<string, LegalDocumentDoc>();

    beforeEach(() => {
      sessionStore.clear();
      resultStore.clear();
      messageStore.clear();
      legalDocStore.clear();

      vi.spyOn(ResearchSession.prototype, 'save').mockImplementation(async function (
        this: ResearchSessionDoc
      ) {
        this.id = String(this._id);
        sessionStore.set(this.id, this);
        return this;
      });
      vi.spyOn(ResearchSession, 'findOne').mockResolvedValue(null as never);
      vi.spyOn(ResearchMessage.prototype, 'save').mockImplementation(async function (
        this: ResearchMessageDoc
      ) {
        this.id = String(this._id);
        messageStore.set(this.id, this);
        return this;
      });
      vi.spyOn(ResearchResult.prototype, 'save').mockImplementation(async function (
        this: ResearchResultDoc
      ) {
        this.id = String(this._id);
        resultStore.set(this.id, this);
        return this;
      });
      vi.spyOn(ResearchResult, 'find').mockReturnValue({
        sort: vi.fn().mockResolvedValue([]),
      } as never);
      vi.spyOn(LegalDocument, 'find').mockReturnValue({
        select: vi.fn().mockResolvedValue([]),
      } as never);
      vi.spyOn(Provision, 'find').mockReturnValue({
        select: vi.fn().mockResolvedValue([]),
      } as never);
      vi.spyOn(ProvisionVersion, 'find').mockReturnValue({
        select: vi.fn().mockResolvedValue([]),
      } as never);
    });

    it('retries retrieval at most once (hard cap 2) when claim fails verification with missing evidence, then abstains with INSUFFICIENT_EVIDENCE', async () => {
      const { evidence, snapshot } = makeEvidenceAndSnapshot();
      const events: WorkflowStageEvent[] = [];
      let searchCalls = 0;

      const stubRetriever = {
        search: vi.fn(async () => {
          searchCalls += 1;
          return {
            query: 'test',
            detectedIdentifiers: ['194J'],
            filters: {},
            candidates: [
              {
                chunkId: evidence.chunkId,
                legalDocumentId: evidence.legalDocumentId,
                documentTitle: evidence.documentTitle,
                documentType: evidence.documentType,
                sourceTier: evidence.sourceTier,
                issuingAuthority: evidence.issuingAuthority,
                provisionId: evidence.provisionId,
                provisionVersionId: evidence.provisionVersionId,
                identifier: evidence.identifier,
                hierarchyPath: evidence.hierarchyPath,
                versionIdentifier: evidence.versionIdentifier,
                validFrom: evidence.validFrom,
                validUntil: evidence.validUntil,
                officialUrl: evidence.officialUrl,
                verificationStatus: evidence.verificationStatus,
                matchedText: evidence.excerptText,
                expandedContext: [],
                scores: evidence.scores,
                dateMatchStatus: 'EXACT_MATCH',
              },
            ],
            totalMergedCandidates: 1,
            contextCharsUsed: 100,
            maxContextChars: 16000,
            degraded: false,
            degradedReasons: [],
            providers: {
              embeddingModel: 'mock',
              vectorStore: 'memory',
              keywordSearch: 'bm25_local',
              reranker: 'deterministic',
            },
            durationMs: 1,
          };
        }),
      } as unknown as HybridLegalRetriever;

      // LLM always emits an uncited claim during synthesis so verification fails twice
      const baseMock = new MockDeterministicLlmService();
      const badSynthesisLlm: LlmService = {
        provider: 'mock',
        model: 'mock-uncited',
        generateStructured: async (req) => {
          if (req.schemaName === 'StructuredResearchAnswer') {
            return {
              data: {
                status: 'COMPLETED',
                insufficientEvidenceReason: null,
                structuredAnswer: makeBaseAnswer({
                  reasoning: [
                    {
                      point: 'Unsupported uncited claim',
                      explanation: 'Claims exemption with zero source citation attached.',
                      evidenceKeys: [],
                      basisType: 'STATUTORY_TEXT',
                    },
                  ],
                  relevantProvisions: [],
                  supportingOfficialSources: [],
                }),
              } as never,
              usage: { inputTokens: 10, outputTokens: 10, model: 'mock-uncited' },
            };
          }
          if (req.schemaName === 'ClaimVerificationAudit') {
            return {
              data: {
                audits: [
                  {
                    claimId: 'C1',
                    supportStatus: 'UNSUPPORTED',
                    claimCategory: 'STATUTORY_SOURCE_TEXT',
                    issues: ['MISSING_CITATION'],
                    rationale: 'No citation provided.',
                    actionTaken: 'REMOVED',
                  },
                ],
                detectedConflicts: [],
                overallNotes: ['Uncited claim removed.'],
              } as never,
              usage: { inputTokens: 10, outputTokens: 10, model: 'mock-uncited' },
            };
          }
          return baseMock.generateStructured(req);
        },
      };

      const output = await executeResearchWorkflow(
        {
          userId: new mongoose.Types.ObjectId().toString(),
          rawQuery:
            'Indian company paid resident consultant Rs 5,00,000 for technical services on 2024-08-15 in FY 2024-25 under Section 194J.',
        },
        {
          llmService: badSynthesisLlm,
          retriever: stubRetriever,
          registrySnapshot: snapshot,
          onStageEvent: (ev) => events.push(ev),
        }
      );

      expect(output.result).toBeTruthy();
      expect(output.result!.executionMeta.retrievalAttempts).toBe(MAX_RETRIEVAL_ATTEMPTS);
      expect(output.result!.status).toBe('INSUFFICIENT_EVIDENCE');
      expect(output.result!.verificationResults.stage).toBe('PHASE_7_VERIFIED');
      expect(output.result!.verificationResults.metrics?.removedCount).toBe(1);
      expect(output.result!.structuredAnswer.reasoning).toHaveLength(0);
      expect(
        events.some((e) => e.stage === 'CLAIM_VERIFICATION' && e.status === 'RETRYING')
      ).toBe(true);
      expect(
        events.some((e) => e.stage === 'CLAIM_VERIFICATION' && e.status === 'COMPLETED')
      ).toBe(true);
      expect(searchCalls).toBeLessThanOrEqual(8);
    });
  });

  it('runs offline evalRunner smoke suite covering all 10 Section 15.2 categories and returning all 10 Section 15.4 metrics', async () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const datasetPath = path.resolve(testDir, '..', 'eval', 'dataset.smoke.json');

    const report = await runEvaluationSuite({
      mode: 'offline',
      datasetPath,
      writeReport: false,
    });

    expect(report.isSynthetic).toBe(true);
    expect(report.reviewerStatus).toBe('SYNTHETIC_PLUMBING_ONLY');
    expect(report.disclaimer).toContain('SYNTHETIC PLUMBING DATA ONLY');
    expect(report.totalCases).toBe(10);
    expect(report.passedCases).toBe(10);

    // Confirm all 10 PRD Section 15.2 categories are covered
    for (const cat of EVAL_CATEGORIES) {
      expect(report.categoriesCovered).toContain(cat);
    }

    // Confirm all 10 PRD Section 15.4 metrics exist and are finite numbers
    const m = report.metrics;
    expect(typeof m.retrievalRecall).toBe('number');
    expect(typeof m.topPassagePrecision).toBe('number');
    expect(typeof m.provisionIdentificationAccuracy).toBe('number');
    expect(typeof m.historicalVersionSelectionAccuracy).toBe('number');
    expect(typeof m.citationValidityRate).toBe('number');
    expect(typeof m.claimToEvidenceSupportRate).toBe('number');
    expect(typeof m.unsupportedClaimRate).toBe('number');
    expect(typeof m.correctAbstentionRate).toBe('number');
    expect(typeof m.clarificationQualityRate).toBe('number');
    expect(typeof m.averageCompletionTimeMs).toBe('number');
    expect(m.correctAbstentionRate).toBe(1);
    expect(m.clarificationQualityRate).toBe(1);
  });
});
