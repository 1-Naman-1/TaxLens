import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { DocumentChunk, type DocumentChunkDoc } from '../src/models/DocumentChunk.js';
import { LegalDocument, type LegalDocumentDoc } from '../src/models/LegalDocument.js';
import { Provision } from '../src/models/Provision.js';
import { ProvisionVersion } from '../src/models/ProvisionVersion.js';
import { ResearchMessage, type ResearchMessageDoc } from '../src/models/ResearchMessage.js';
import { ResearchResult, type ResearchResultDoc } from '../src/models/ResearchResult.js';
import { ResearchSession, type ResearchSessionDoc } from '../src/models/ResearchSession.js';
import { User, type UserDocument } from '../src/models/User.js';
import type { LlmService } from '../src/services/interfaces/index.js';
import { LlmServiceError } from '../src/services/llm/errors.js';
import { MockDeterministicLlmService } from '../src/services/llm/mockLlmService.js';
import { HybridLegalRetriever } from '../src/services/retrieval/hybridRetriever.js';
import {
  MAX_RETRIEVAL_ATTEMPTS,
  executeResearchWorkflow,
  runPhase6VerificationHook,
  type WorkflowStageEvent,
} from '../src/services/workflow/researchGraph.js';

describe('TaxLens Phase 6 LangGraph Research Workflow & APIs', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let app: ReturnType<typeof createApp>;
  let testUserId: mongoose.Types.ObjectId;
  let userStore: Map<string, UserDocument>;
  let sessionStore: Map<string, ResearchSessionDoc>;
  let messageStore: Map<string, ResearchMessageDoc>;
  let resultStore: Map<string, ResearchResultDoc>;
  let legalDocStore: Map<string, LegalDocumentDoc>;
  let chunkStore: Map<string, DocumentChunkDoc>;

  function attachSave<T extends mongoose.Document & { id: string }>(
    doc: T,
    store: Map<string, T>
  ): T {
    doc.save = vi.fn(async () => {
      const anyDoc = doc as unknown as { createdAt?: Date; updatedAt?: Date };
      if (!anyDoc.createdAt) anyDoc.createdAt = new Date();
      anyDoc.updatedAt = new Date();
      await doc.validate();
      const id = String(doc._id);
      doc.id = id;
      store.set(id, doc);
      return doc;
    });
    return doc;
  }

  function makeSingleQuery<T>(item: T | null) {
    const query = {
      select: vi.fn(() => query),
      then: (resolve: (val: T | null) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(item).then(resolve, reject),
    };
    return query;
  }

  function makeListQuery<T>(items: T[]) {
    let current = [...items];
    const query = {
      select: vi.fn(() => query),
      sort: vi.fn((spec: Record<string, 1 | -1>) => {
        const entries = Object.entries(spec);
        current.sort((a, b) => {
          for (const [field, dir] of entries) {
            const av = (a as Record<string, unknown>)[field];
            const bv = (b as Record<string, unknown>)[field];
            if (typeof av === 'number' && typeof bv === 'number') {
              return (av - bv) * dir;
            }
            if (av instanceof Date && bv instanceof Date) {
              return (av.getTime() - bv.getTime()) * dir;
            }
          }
          return 0;
        });
        return query;
      }),
      limit: vi.fn((n: number) => {
        current = current.slice(0, n);
        return query;
      }),
      then: (resolve: (val: T[]) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(current).then(resolve, reject),
    };
    return query;
  }

  function seedOfficialSection194J() {
    const docId = new mongoose.Types.ObjectId();
    const provId = new mongoose.Types.ObjectId();
    const verId = new mongoose.Types.ObjectId();
    const chunkId = new mongoose.Types.ObjectId();

    const legalDoc = new LegalDocument({
      _id: docId,
      title: 'Income-tax Act, 1961 (Official Compilation)',
      documentType: 'STATUTE',
      sourceTier: 1,
      issuingAuthority: 'Parliament of India',
      actOrRulesName: 'Income-tax Act, 1961',
      officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
      publicationDate: new Date('1961-09-13T00:00:00.000Z'),
      commencementDate: new Date('1962-04-01T00:00:00.000Z'),
      effectiveFrom: new Date('2020-04-01T00:00:00.000Z'),
      effectiveUntil: null,
      mimeType: 'application/pdf',
      originalFileName: 'ita-1961-194j.pdf',
      fileSizeBytes: 2048,
      contentHash: 'a'.repeat(64),
      storageRef: { provider: 'local', bucketOrPath: './storage', key: 'ita-1961-194j.pdf' },
      extractedText: [],
      extractionSummary: { charCount: 400, extractorVersion: 'test', warnings: [] },
      extractionStatus: 'EXTRACTED',
      verificationStatus: 'UNVERIFIED',
      retrievedAt: new Date('2026-01-10T00:00:00.000Z'),
      lastVerifiedAt: null,
    });
    legalDoc.id = String(docId);
    legalDocStore.set(legalDoc.id, legalDoc);

    const chunk = new DocumentChunk({
      _id: chunkId,
      legalDocumentId: docId,
      provisionId: provId,
      provisionVersionId: verId,
      chunkIndex: 0,
      chunkText:
        'Section 194J: Any person, not being an individual or a HUF, responsible for paying to a resident any sum by way of fees for professional or technical services shall deduct income-tax at 2% for fees for technical services and 10% for professional services where aggregate exceeds Rs. 30,000 in a financial year.',
      contextualizedText:
        'Income-tax Act, 1961 > Chapter XVII-B > Section 194J: Fees for professional or technical services TDS.',
      contentHash: 'b'.repeat(64),
      pageRange: { startPage: 12, endPage: 12 },
      headingPath: ['Income-tax Act, 1961', 'Chapter XVII-B', 'Section 194J'],
      metadata: {
        actOrRulesName: 'Income-tax Act, 1961',
        documentType: 'STATUTE',
        sourceTier: 1,
        provisionType: 'SECTION',
        identifier: '194J',
        versionNumber: 1,
        versionIdentifier: 'FA-2020-w.e.f-2020-04-01',
        validFrom: new Date('2020-04-01T00:00:00.000Z'),
        validUntil: null,
        applicablePeriods: { financialYears: ['2024-25'], assessmentYears: ['2025-26'], taxYears: [] },
        officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
        verificationStatus: 'UNVERIFIED',
      },
      embeddingStatus: 'INDEXED',
      embeddingModel: 'mock-embedding',
      embeddingDimensions: 16,
      qdrantPointId: new mongoose.Types.ObjectId().toString(),
      tokenCountEstimate: 80,
    });
    chunk.id = String(chunkId);
    chunkStore.set(chunk.id, chunk);

    return { legalDoc, chunk };
  }

  beforeAll(async () => {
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

    app = createApp();

    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 4);
    testUserId = new mongoose.Types.ObjectId();
    const user = new User({
      _id: testUserId,
      email: TEST_EMAIL,
      passwordHash,
      status: 'active',
      lastLoginAt: null,
    });
    user.id = String(testUserId);
    user.save = vi.fn(async () => user);

    userStore = new Map([[user.id, user]]);
    sessionStore = new Map();
    messageStore = new Map();
    resultStore = new Map();
    legalDocStore = new Map();
    chunkStore = new Map();
  });

  beforeEach(() => {
    sessionStore.clear();
    messageStore.clear();
    resultStore.clear();
    legalDocStore.clear();
    chunkStore.clear();

    vi.spyOn(User, 'findOne').mockImplementation((filter?: Record<string, unknown>) => {
      const email = filter?.email as string | undefined;
      const found = Array.from(userStore.values()).find((u) => !email || u.email === email) ?? null;
      return makeSingleQuery(found) as unknown as ReturnType<typeof User.findOne>;
    });

    vi.spyOn(User, 'findById').mockImplementation((id: unknown) => {
      const found = userStore.get(String(id)) ?? null;
      return makeSingleQuery(found) as unknown as ReturnType<typeof User.findById>;
    });

    vi.spyOn(ResearchSession.prototype, 'save').mockImplementation(async function (
      this: ResearchSessionDoc
    ) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      await this.validate();
      const id = String(this._id);
      this.id = id;
      sessionStore.set(id, this);
      return this;
    });

    vi.spyOn(ResearchSession, 'findOne').mockImplementation((filter?: Record<string, unknown>) => {
      const id = filter?._id ? String(filter._id) : null;
      const userIdFilter = filter?.userId ? String(filter.userId) : null;
      const found =
        Array.from(sessionStore.values()).find((s) => {
          if (id && String(s._id) !== id) return false;
          if (userIdFilter && String(s.userId) !== userIdFilter) return false;
          return true;
        }) ?? null;
      if (found) attachSave(found, sessionStore);
      return makeSingleQuery(found) as unknown as ReturnType<typeof ResearchSession.findOne>;
    });

    vi.spyOn(ResearchMessage.prototype, 'save').mockImplementation(async function (
      this: ResearchMessageDoc
    ) {
      if (!this.createdAt) this.createdAt = new Date();
      await this.validate();
      const id = String(this._id);
      this.id = id;
      messageStore.set(id, this);
      return this;
    });

    vi.spyOn(ResearchMessage, 'find').mockImplementation((filter?: Record<string, unknown>) => {
      const sessionIdFilter = filter?.sessionId ? String(filter.sessionId) : null;
      const items = Array.from(messageStore.values()).filter(
        (m) => !sessionIdFilter || String(m.sessionId) === sessionIdFilter
      );
      return makeListQuery(items) as unknown as ReturnType<typeof ResearchMessage.find>;
    });

    vi.spyOn(ResearchResult.prototype, 'save').mockImplementation(async function (
      this: ResearchResultDoc
    ) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      await this.validate();
      const id = String(this._id);
      this.id = id;
      resultStore.set(id, this);
      return this;
    });

    vi.spyOn(ResearchResult, 'find').mockImplementation((filter?: Record<string, unknown>) => {
      const sessionIdFilter = filter?.sessionId ? String(filter.sessionId) : null;
      const items = Array.from(resultStore.values()).filter(
        (r) => !sessionIdFilter || String(r.sessionId) === sessionIdFilter
      );
      return makeListQuery(items) as unknown as ReturnType<typeof ResearchResult.find>;
    });

    vi.spyOn(LegalDocument, 'find').mockImplementation((filter?: Record<string, unknown>) => {
      const idsFilter = (filter?._id as { $in?: unknown[] } | undefined)?.$in;
      let items = Array.from(legalDocStore.values());
      if (idsFilter) {
        const set = new Set(idsFilter.map((v) => String(v)));
        items = items.filter((d) => set.has(String(d._id)));
      }
      return makeListQuery(items) as unknown as ReturnType<typeof LegalDocument.find>;
    });

    vi.spyOn(DocumentChunk, 'find').mockImplementation((filter?: Record<string, unknown>) => {
      const idsFilter = (filter?._id as { $in?: unknown[] } | undefined)?.$in;
      let items = Array.from(chunkStore.values());
      if (idsFilter) {
        const set = new Set(idsFilter.map((v) => String(v)));
        items = items.filter((c) => set.has(String(c._id)));
      }
      return makeListQuery(items) as unknown as ReturnType<typeof DocumentChunk.find>;
    });

    vi.spyOn(Provision, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof Provision.find>
    );
    vi.spyOn(ProvisionVersion, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof ProvisionVersion.find>
    );
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  async function loginAgent() {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    return agent;
  }

  it('rejects all Phase 6 /api/research/* endpoints with 401 when unauthenticated', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const r1 = await request(app)
      .post(`/api/research/${fakeId}/run`)
      .send({});
    expect(r1.status).toBe(401);

    const r2 = await request(app)
      .post('/api/research/execute')
      .send({ query: 'What is the TDS rate under Section 194J for FY 2024-25?' });
    expect(r2.status).toBe(401);

    const r3 = await request(app).get(`/api/research/${fakeId}/results`);
    expect(r3.status).toBe(401);
  });

  it('executes full LangGraph workflow end-to-end, persists ResearchResult & Assistant message, and populates all 10 FR-09 sections', async () => {
    seedOfficialSection194J();
    const agent = await loginAgent();

    const res = await agent.post('/api/research/execute').send({
      query:
        'Indian company paid a resident consultant Rs 5,00,000 for technical services on 2024-08-15 in FY 2024-25. Is TDS applicable under Section 194J?',
    });

    expect(res.status).toBe(200);
    expect(res.body.haltedForClarification).toBe(false);
    expect(res.body.sessionStatus).toBe('COMPLETED');
    expect(res.body.result).toBeTruthy();

    const result = res.body.result;
    expect(result.runNumber).toBe(1);
    expect(result.status).toBe('COMPLETED');
    expect(result.retrievedEvidence.length).toBeGreaterThanOrEqual(1);
    expect(result.retrievedEvidence[0].evidenceKey).toBe('E1');
    expect(result.retrievedEvidence[0].identifier).toBe('194J');
    expect(result.verificationResults.stage).toBe('PHASE_7_VERIFIED');
    expect(result.verificationResults.overallStatus).toBeTruthy();
    expect(result.verificationResults.metrics).toBeTruthy();

    // Verify all 10 FR-09 structured answer sections exist
    const ans = result.structuredAnswer;
    expect(ans.shortAnswer).toBeTruthy();
    expect(Array.isArray(ans.factsConsidered)).toBe(true);
    expect(Array.isArray(ans.missingFactsAndAssumptions)).toBe(true);
    expect(Array.isArray(ans.potentiallyApplicableLegislation)).toBe(true);
    expect(Array.isArray(ans.relevantProvisions)).toBe(true);
    expect(Array.isArray(ans.reasoning)).toBe(true);
    expect(ans.applicablePeriodAndVersion.periodSummary).toBeTruthy();
    expect(ans.amendmentAndEffectiveDateAnalysis.summary).toBeTruthy();
    expect(Array.isArray(ans.supportingOfficialSources)).toBe(true);
    expect(Array.isArray(ans.uncertaintiesAndVerificationPoints)).toBe(true);

    expect(resultStore.size).toBe(1);
    expect(Array.from(messageStore.values()).some((m) => m.role === 'ASSISTANT')).toBe(true);

    // Reloading session via GET /api/research/:sessionId includes latestResult
    const reload = await agent.get(`/api/research/${res.body.sessionId}`);
    expect(reload.status).toBe(200);
    expect(reload.body.latestResult.id).toBe(result.id);

    // GET /api/research/:sessionId/results returns persisted runs
    const listRes = await agent.get(`/api/research/${res.body.sessionId}/results`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.results).toHaveLength(1);
  });

  it('pauses cleanly at AWAITING_CLARIFICATION without running retrieval or synthesis, then completes after /clarify + /run', async () => {
    seedOfficialSection194J();
    const agent = await loginAgent();

    const execRes = await agent.post('/api/research/execute').send({
      query: 'Do we need to deduct TDS on technical consultancy fees?',
    });

    expect(execRes.status).toBe(200);
    expect(execRes.body.haltedForClarification).toBe(true);
    expect(execRes.body.sessionStatus).toBe('AWAITING_CLARIFICATION');
    expect(execRes.body.result).toBeNull();
    expect(resultStore.size).toBe(0);

    const sessionId = execRes.body.sessionId as string;

    const clarifyRes = await agent.post(`/api/research/${sessionId}/clarify`).send({
      answers:
        'Indian company paid resident consultant Rs 2,00,000 in FY 2024-25 on 2024-07-10 under Section 194J.',
      updatedDates: {
        paymentOrCreditDate: '2024-07-10',
        financialYear: '2024-25',
      },
      includePreview: false,
    });
    expect(clarifyRes.status).toBe(200);
    expect(clarifyRes.body.status).toBe('READY_FOR_RESEARCH');

    const runRes = await agent.post(`/api/research/${sessionId}/run`).send({});
    expect(runRes.status).toBe(200);
    expect(runRes.body.sessionStatus).toBe('COMPLETED');
    expect(runRes.body.result.status).toBe('COMPLETED');
    expect(runRes.body.result.runNumber).toBe(1);
    expect(runRes.body.result.retrievedEvidence.length).toBeGreaterThanOrEqual(1);
  });

  it('executes bounded retrieval retry at most once (maxRetrievalAttempts=2) and never loops infinitely', async () => {
    const events: WorkflowStageEvent[] = [];
    let searchCalls = 0;

    const emptyRetriever = {
      search: vi.fn(async () => {
        searchCalls += 1;
        return {
          query: 'test',
          detectedIdentifiers: ['194XYZ'],
          filters: {},
          candidates: [],
          totalMergedCandidates: 0,
          contextCharsUsed: 0,
          maxContextChars: 16000,
          degraded: false,
          degradedReasons: [],
          providers: {
            embeddingModel: 'mock',
            vectorStore: 'memory',
            keywordSearch: 'bm25_local',
            reranker: 'deterministic',
          },
          durationMs: 2,
        };
      }),
    } as unknown as HybridLegalRetriever;

    const output = await executeResearchWorkflow(
      {
        userId: String(testUserId),
        rawQuery:
          'Indian company paid resident consultant Rs 5,00,000 on 2024-08-15 in FY 2024-25 under Section 194XYZ.',
      },
      {
        llmService: new MockDeterministicLlmService(),
        retriever: emptyRetriever,
        onStageEvent: (ev) => events.push(ev),
      }
    );

    expect(output.result).toBeTruthy();
    expect(output.result!.executionMeta.retrievalAttempts).toBe(MAX_RETRIEVAL_ATTEMPTS);
    expect(output.result!.executionMeta.retrievalAttempts).toBe(2);
    expect(output.result!.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(
      output.result!.executionMeta.degradedWarnings.some((w) =>
        w.includes('Bounded retrieval retry executed')
      )
    ).toBe(true);
    expect(events.some((e) => e.stage === 'HYBRID_RETRIEVAL' && e.status === 'RETRYING')).toBe(
      true
    );
    // Finite bounded number of calls (never infinite)
    expect(searchCalls).toBeLessThanOrEqual(8);
  });

  it('returns INSUFFICIENT_EVIDENCE for out-of-scope / empty-corpus queries instead of hallucinating', async () => {
    const agent = await loginAgent();

    const res = await agent.post('/api/research/execute').send({
      query:
        'Indian company paid Rs 2,00,000 on 2024-09-01 in FY 2024-25 regarding GST input tax credit reversal under CGST rules.',
    });

    expect(res.status).toBe(200);
    expect(res.body.result.status).toBe('INSUFFICIENT_EVIDENCE');
    expect(res.body.result.retrievedEvidence).toHaveLength(0);
    expect(res.body.result.structuredAnswer.relevantProvisions).toHaveLength(0);
    expect(res.body.result.structuredAnswer.supportingOfficialSources).toHaveLength(0);
    expect(res.body.result.structuredAnswer.shortAnswer.toLowerCase()).toContain(
      'insufficient evidence'
    );
  });

  it('strips unknown/hallucinated evidenceKey references at verificationHookNode', () => {
    const fakeEvidence = [
      {
        evidenceKey: 'E1',
        chunkId: 'c1',
        legalDocumentId: 'd1',
        documentTitle: 'Income-tax Act, 1961',
        documentType: 'STATUTE' as const,
        sourceTier: 1 as const,
        issuingAuthority: 'Parliament of India',
        provisionId: null,
        provisionVersionId: null,
        identifier: '194J',
        hierarchyPath: ['Section 194J'],
        versionIdentifier: 'v1',
        validFrom: null,
        validUntil: null,
        publicationDate: null,
        officialUrl: 'https://www.incometaxindia.gov.in/',
        retrievedAt: null,
        lastVerifiedAt: null,
        verificationStatus: 'UNVERIFIED' as const,
        excerptText: 'Section 194J excerpt',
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
          matchSources: ['bm25' as const],
          reasons: [],
        },
      },
    ];

    const rawAnswer = {
      shortAnswer: 'Preliminary note.',
      factsConsidered: [],
      missingFactsAndAssumptions: [],
      potentiallyApplicableLegislation: [],
      relevantProvisions: [
        {
          actOrRulesName: 'Income-tax Act, 1961',
          identifier: '194J',
          heading: null,
          sourceTier: 1,
          evidenceKeys: ['E1', 'E99'],
        },
      ],
      reasoning: [
        {
          point: 'Check TDS',
          explanation: 'Refers to real and hallucinated keys.',
          evidenceKeys: ['E1', 'E42'],
          basisType: 'STATUTORY_TEXT' as const,
        },
      ],
      applicablePeriodAndVersion: {
        periodSummary: 'FY 2024-25',
        versionSummary: 'v1',
        dateCaveats: [],
      },
      amendmentAndEffectiveDateAnalysis: {
        summary: 'Summary',
        amendmentItems: [
          {
            description: 'Amendment note',
            effectiveDate: null,
            evidenceKeys: ['E1', 'E77'],
          },
        ],
        unknownDateWarnings: [],
      },
      supportingOfficialSources: [
        {
          evidenceKey: 'E1',
          title: 'LLM altered title',
          documentType: 'STATUTE',
          sourceTier: 1,
          identifier: '194J',
          officialUrl: 'https://fake.example.com/',
          relevanceNote: 'Primary source',
        },
        {
          evidenceKey: 'E99',
          title: 'Hallucinated source',
          documentType: 'STATUTE',
          sourceTier: 1,
          identifier: '999Z',
          officialUrl: 'https://fake.example.com/999',
          relevanceNote: 'Invented',
        },
      ],
      uncertaintiesAndVerificationPoints: [],
    };

    const rawClaims = [
      {
        claimId: 'C1',
        text: 'Claim 1',
        citedEvidenceKeys: ['E1', 'E88'],
        basisType: 'STATUTORY_TEXT',
      },
    ];

    const { cleanedAnswer, cleanedClaims, verificationResults } = runPhase6VerificationHook(
      rawAnswer,
      fakeEvidence,
      rawClaims
    );

    expect(cleanedAnswer.relevantProvisions[0]!.evidenceKeys).toEqual(['E1']);
    expect(cleanedAnswer.reasoning[0]!.evidenceKeys).toEqual(['E1']);
    expect(cleanedAnswer.amendmentAndEffectiveDateAnalysis.amendmentItems[0]!.evidenceKeys).toEqual(
      ['E1']
    );
    expect(cleanedAnswer.supportingOfficialSources).toHaveLength(1);
    // Canonical URL & title restored from retrievedEvidence
    expect(cleanedAnswer.supportingOfficialSources[0]!.title).toBe('Income-tax Act, 1961');
    expect(cleanedAnswer.supportingOfficialSources[0]!.officialUrl).toBe(
      'https://www.incometaxindia.gov.in/'
    );
    expect(cleanedClaims[0]!.citedEvidenceKeys).toEqual(['E1']);
    expect(verificationResults.stage).toBe('PHASE_6_PRE_VERIFICATION');
    expect(verificationResults.notes.some((n) => n.includes('E99'))).toBe(true);
  });

  it('handles LLM provider quota failure gracefully while preserving existing ResearchSession state intact', async () => {
    seedOfficialSection194J();
    const agent = await loginAgent();

    // First create a valid analyzed session
    const analyzeRes = await agent.post('/api/research/analyze').send({
      query:
        'Indian company paid a resident consultant Rs 5,00,000 for technical services on 2024-08-15 in FY 2024-25 under Section 194J.',
      includePreview: false,
    });
    expect(analyzeRes.status).toBe(200);
    const sessionId = analyzeRes.body.sessionId as string;
    const originalQuerySnapshot = analyzeRes.body.structuredQuery.originalQuery;

    // Simulate quota exhaustion during answer synthesis
    const baseMock = new MockDeterministicLlmService();
    const quotaLlm: LlmService = {
      provider: 'mock',
      model: 'mock-quota-fail',
      generateStructured: async (req) => {
        if (req.schemaName === 'StructuredResearchAnswer') {
          throw new LlmServiceError(
            429,
            'LLM_QUOTA_EXHAUSTED',
            'Gemini API quota exhausted for testing.'
          );
        }
        return baseMock.generateStructured(req);
      },
    };

    const output = await executeResearchWorkflow(
      {
        sessionId,
        userId: String(testUserId),
      },
      { llmService: quotaLlm }
    );

    expect(output.sessionStatus).toBe('FAILED');
    expect(output.providerError?.code).toBe('LLM_QUOTA_EXHAUSTED');
    expect(output.result?.status).toBe('FAILED');

    // Verify existing session facts & original query remain completely uncorrupted
    const savedSession = sessionStore.get(sessionId);
    expect(savedSession).toBeTruthy();
    expect(savedSession!.originalQuery).toBe(originalQuerySnapshot);
    expect(savedSession!.activeStructuredQuery).toBeTruthy();
  });

  it('streams SSE stage progress events and final result on POST /api/research/execute?stream=true', async () => {
    seedOfficialSection194J();
    const agent = await loginAgent();

    const res = await agent
      .post('/api/research/execute?stream=true')
      .set('Accept', 'text/event-stream')
      .send({
        query:
          'Indian company paid resident consultant Rs 5,00,000 for technical services on 2024-08-15 in FY 2024-25 under Section 194J.',
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.text).toContain('event: stage');
    expect(res.text).toContain('TEMPORAL_RESOLUTION');
    expect(res.text).toContain('HYBRID_RETRIEVAL');
    expect(res.text).toContain('ANSWER_SYNTHESIS');
    expect(res.text).toContain('CLAIM_VERIFICATION');
    expect(res.text).toContain('event: result');
  });
});
