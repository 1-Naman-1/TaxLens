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
import { UsageRecord, type UsageRecordDoc } from '../src/models/UsageRecord.js';
import { User, type UserDocument } from '../src/models/User.js';
import { MockDeterministicEmbeddingService } from '../src/services/embeddings/mockEmbeddingService.js';
import { MockDeterministicLlmService } from '../src/services/llm/mockLlmService.js';
import {
  HybridLegalRetriever,
  LocalBm25KeywordSearchService,
  RetrievalLruCache,
  invalidateRetrievalCache,
} from '../src/services/retrieval/index.js';
import { runWithUsageContext } from '../src/services/usage/index.js';
import { InMemoryVectorStore } from '../src/services/vector/inMemoryVectorStore.js';

describe('TaxLens Phase 8 — History, PDF Export, Usage, Cache, Settings & Security', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let app: ReturnType<typeof createApp>;
  let testUserId: mongoose.Types.ObjectId;
  let userStore: Map<string, UserDocument>;
  let sessionStore: Map<string, ResearchSessionDoc>;
  let messageStore: Map<string, ResearchMessageDoc>;
  let resultStore: Map<string, ResearchResultDoc>;
  let usageStore: Map<string, UsageRecordDoc>;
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
      sort: vi.fn(() => query),
      catch: (fn: (err: unknown) => unknown) => Promise.resolve(item).catch(fn),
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

  function matchSessionFilter(
    doc: ResearchSessionDoc,
    filter: Record<string, unknown>
  ): boolean {
    if (filter._id && String(doc._id) !== String(filter._id)) return false;
    if (filter.userId && String(doc.userId) !== String(filter.userId)) return false;
    if (filter.status && doc.status !== filter.status) return false;
    if (Array.isArray(filter.$or)) {
      const matchedOr = filter.$or.some((clause) => {
        const c = clause as Record<string, RegExp>;
        if (c.title instanceof RegExp) return c.title.test(doc.title);
        if (c.originalQuery instanceof RegExp) return c.originalQuery.test(doc.originalQuery);
        return false;
      });
      if (!matchedOr) return false;
    }
    return true;
  }

  function seedSessionWithResult(params: {
    title: string;
    originalQuery: string;
    status: ResearchSessionDoc['status'];
    actName?: string;
    withResult?: boolean;
  }) {
    const sid = new mongoose.Types.ObjectId();
    const session = attachSave(
      new ResearchSession({
        _id: sid,
        userId: testUserId,
        title: params.title,
        originalQuery: params.originalQuery,
        status: params.status,
        activeStructuredQuery: {
          originalQuery: params.originalQuery,
          suppliedFacts: [{ key: 'fy', label: 'Financial Year', value: '2025-26', source: 'SUPPLIED' }],
          inferredFacts: [{ key: 'act', label: 'Inferred Act check', value: 'Verify transition', reason: 'FY 2025-26', source: 'INFERRED' }],
          confirmedFacts: [{ key: 'payer', label: 'Payer status', value: 'Resident company', confirmedByUser: true }],
          assumptions: ['Proceeding assuming no PE in India.'],
          missingMaterialFacts: [],
        },
        activeTemporalResolution: {
          candidateLegislation: [
            {
              actOrRulesName: params.actName ?? 'Income-tax Act, 1961',
              role: 'PRIMARY_CANDIDATE',
              reason: 'FY 2025-26 precedes 1 April 2026 commencement of the 2025 Act.',
            },
          ],
          suppliedDatesAndPeriods: [{ field: 'financialYear', label: 'Financial Year', value: '2025-26' }],
          inferredPeriods: [],
          crossBoundaryTransition: false,
        },
        activeQueryPlan: null,
      }),
      sessionStore
    );
    session.id = String(sid);
    (session as unknown as { createdAt: Date; updatedAt: Date }).createdAt = new Date();
    (session as unknown as { createdAt: Date; updatedAt: Date }).updatedAt = new Date();
    sessionStore.set(session.id, session);

    const msgId = new mongoose.Types.ObjectId();
    const msg = attachSave(
      new ResearchMessage({
        _id: msgId,
        sessionId: sid,
        role: 'USER',
        content: params.originalQuery,
      }),
      messageStore
    );
    msg.id = String(msgId);
    messageStore.set(msg.id, msg);

    let resultDoc: ResearchResultDoc | null = null;
    if (params.withResult !== false) {
      const rid = new mongoose.Types.ObjectId();
      resultDoc = attachSave(
        new ResearchResult({
          _id: rid,
          sessionId: sid,
          runNumber: 1,
          status: 'COMPLETED',
          applicableLawCandidates: [
            { actOrRulesName: params.actName ?? 'Income-tax Act, 1961', role: 'PRIMARY_CANDIDATE' },
          ],
          temporalAnalysis: session.activeTemporalResolution,
          retrievedEvidence: [
            {
              evidenceKey: 'E1',
              chunkId: String(new mongoose.Types.ObjectId()),
              legalDocumentId: String(new mongoose.Types.ObjectId()),
              documentTitle: 'Income-tax Act, 1961',
              documentType: 'STATUTE',
              sourceTier: 1,
              issuingAuthority: 'Parliament of India',
              provisionId: null,
              provisionVersionId: null,
              identifier: 'Section 194J',
              hierarchyPath: ['Income-tax Act, 1961', 'Section 194J'],
              versionIdentifier: 'v1',
              validFrom: new Date('2020-04-01T00:00:00.000Z'),
              validUntil: null,
              publicationDate: new Date('1961-09-13T00:00:00.000Z'),
              officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
              retrievedAt: new Date(),
              lastVerifiedAt: null,
              verificationStatus: 'VERIFIED',
              excerptText: 'Fees for professional or technical services subject to TDS at prescribed rates.',
              expandedContext: [],
              scores: {
                vectorScore: 0.9,
                vectorRank: 1,
                bm25Score: 5.0,
                bm25Rank: 1,
                rrfScore: 0.036,
                sourceTierBoost: 1.15,
                rerankScore: 0.85,
                finalScore: 0.92,
                matchSources: ['vector', 'bm25'],
                reasons: ['Exact identifier match'],
              },
            },
          ],
          structuredAnswer: {
            shortAnswer: 'Section 194J of the Income-tax Act, 1961 applies to fees for technical services [E1].',
            factsConsidered: [
              { label: 'Payer status', value: 'Resident company', source: 'CONFIRMED' },
              { label: 'Financial Year', value: '2025-26', source: 'SUPPLIED' },
            ],
            missingFactsAndAssumptions: [
              { item: 'No PE confirmed', type: 'ASSUMPTION', impact: 'Verify treaty position.' },
            ],
            potentiallyApplicableLegislation: [
              {
                actOrRulesName: params.actName ?? 'Income-tax Act, 1961',
                role: 'PRIMARY_CANDIDATE',
                rationale: 'FY 2025-26 falls under the 1961 Act.',
              },
            ],
            relevantProvisions: [
              {
                actOrRulesName: 'Income-tax Act, 1961',
                identifier: 'Section 194J',
                heading: 'Fees for professional or technical services',
                sourceTier: 1,
                evidenceKeys: ['E1'],
              },
            ],
            reasoning: [
              {
                point: 'Statutory TDS requirement',
                explanation: 'Official text mandates TDS on technical service payments above threshold.',
                evidenceKeys: ['E1'],
                basisType: 'STATUTORY_TEXT',
              },
              {
                point: 'Preliminary interpretation',
                explanation: 'Check threshold applicability against aggregate FY payments.',
                evidenceKeys: ['E1'],
                basisType: 'AI_INTERPRETATION',
              },
            ],
            applicablePeriodAndVersion: {
              periodSummary: 'FY 2025-26 (prior to 1 April 2026 transition).',
              versionSummary: 'Evaluated against Section 194J version valid from 2020-04-01.',
              dateCaveats: ['validUntil is Unknown; confirm no later Finance Act amendment.'],
            },
            amendmentAndEffectiveDateAnalysis: {
              summary: 'One source has open-ended validity; verify manually.',
              amendmentItems: [
                {
                  description: 'Section 194J amendment effective 2020-04-01',
                  effectiveDate: '2020-04-01',
                  evidenceKeys: ['E1'],
                },
              ],
              unknownDateWarnings: ['E1 validUntil is Unknown.'],
            },
            supportingOfficialSources: [
              {
                evidenceKey: 'E1',
                title: 'Income-tax Act, 1961',
                documentType: 'STATUTE',
                sourceTier: 1,
                identifier: 'Section 194J',
                officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
                relevanceNote: 'Primary statutory withholding provision.',
              },
            ],
            uncertaintiesAndVerificationPoints: [
              'Confirm invoice vs credit date and seek Chartered Accountant review.',
            ],
          },
          generatedClaims: [],
          verificationResults: {
            stage: 'PHASE_7_VERIFIED',
            overallStatus: 'PASSED_WITH_CAVEATS',
            checkedAt: new Date(),
            checksPerformed: ['SOURCE_REGISTRY_CHECK'],
            metrics: {
              totalClaims: 2,
              supportedCount: 2,
              partiallySupportedCount: 0,
              unsupportedCount: 0,
              removedCount: 0,
              strippedInvalidCitations: 1,
              conflictsDetected: 0,
            },
            claimAudits: [],
            strippedCitations: [
              {
                location: 'reasoning[0]',
                kind: 'EVIDENCE_KEY',
                originalValue: 'E99',
                reason: 'Not present in retrieved evidence pack.',
              },
            ],
            notes: ['Stripped invalid citation E99.'],
          },
          executionMeta: {
            workflowRunId: 'run_phase8_test',
            stagesCompleted: ['QUERY_UNDERSTANDING', 'HYBRID_RETRIEVAL', 'ANSWER_SYNTHESIS'],
            retrievalAttempts: 1,
            durationMs: 120,
            degradedWarnings: [],
            providerError: null,
          },
        }),
        resultStore
      );
      resultDoc.id = String(rid);
      (resultDoc as unknown as { createdAt: Date; updatedAt: Date }).createdAt = new Date();
      (resultDoc as unknown as { createdAt: Date; updatedAt: Date }).updatedAt = new Date();
      resultStore.set(resultDoc.id, resultDoc);
    }

    return { session, msg, resultDoc };
  }

  async function loginAgent() {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    });
    expect(res.status).toBe(200);
    return agent;
  }

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/taxlens-phase8-test';
    process.env.JWT_SECRET = 'phase8-test-jwt-secret-key-at-least-32-chars-long!';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.COOKIE_SECURE = 'false';
    process.env.COOKIE_SAME_SITE = 'lax';
    process.env.LLM_PROVIDER = 'mock';
    process.env.EMBEDDING_PROVIDER = 'mock';
    process.env.VECTOR_STORE_PROVIDER = 'memory';
    process.env.STORAGE_PROVIDER = 'local';
    process.env.GEMINI_API_KEY = 'super-secret-gemini-api-key-never-leak';
    process.env.QDRANT_API_KEY = 'super-secret-qdrant-api-key-never-leak';
    process.env.QDRANT_URL = 'https://secret.qdrant.example:6333';
    resetEnvCache();
    app = createApp();
  });

  afterAll(() => {
    vi.restoreAllMocks();
    resetEnvCache();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    invalidateRetrievalCache();

    userStore = new Map();
    sessionStore = new Map();
    messageStore = new Map();
    resultStore = new Map();
    usageStore = new Map();
    legalDocStore = new Map();
    chunkStore = new Map();

    testUserId = new mongoose.Types.ObjectId();
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 4);
    const userDoc = attachSave(
      new User({
        _id: testUserId,
        email: TEST_EMAIL,
        passwordHash,
        status: 'active',
        lastLoginAt: null,
      }),
      userStore
    );
    userDoc.id = String(testUserId);
    userStore.set(userDoc.id, userDoc);

    // User mocks
    vi.spyOn(User, 'findOne').mockImplementation((filter: unknown) => {
      const email = (filter as { email?: string }).email;
      const found = Array.from(userStore.values()).find((u) => u.email === email) ?? null;
      return makeSingleQuery(found) as never;
    });
    vi.spyOn(User, 'findById').mockImplementation((id: unknown) => {
      const found = userStore.get(String(id)) ?? null;
      return makeSingleQuery(found) as never;
    });

    // ResearchSession mocks
    vi.spyOn(ResearchSession, 'find').mockImplementation((filter: unknown) => {
      const list = Array.from(sessionStore.values()).filter((s) =>
        matchSessionFilter(s, (filter ?? {}) as Record<string, unknown>)
      );
      return makeListQuery(list) as never;
    });
    vi.spyOn(ResearchSession, 'findOne').mockImplementation((filter: unknown) => {
      const found =
        Array.from(sessionStore.values()).find((s) =>
          matchSessionFilter(s, (filter ?? {}) as Record<string, unknown>)
        ) ?? null;
      return makeSingleQuery(found) as never;
    });
    vi.spyOn(ResearchSession, 'deleteOne').mockImplementation(async (filter: unknown) => {
      const id = String((filter as { _id?: unknown })._id ?? '');
      const existed = sessionStore.delete(id);
      return { acknowledged: true, deletedCount: existed ? 1 : 0 } as never;
    });
    vi.spyOn(ResearchSession, 'deleteMany').mockImplementation(async (filter: unknown) => {
      const userId = String((filter as { userId?: unknown }).userId ?? '');
      let count = 0;
      for (const [id, s] of sessionStore.entries()) {
        if (String(s.userId) === userId) {
          sessionStore.delete(id);
          count += 1;
        }
      }
      return { acknowledged: true, deletedCount: count } as never;
    });

    // ResearchMessage mocks
    vi.spyOn(ResearchMessage, 'find').mockImplementation((filter: unknown) => {
      const sid = String((filter as { sessionId?: unknown }).sessionId ?? '');
      const list = Array.from(messageStore.values()).filter((m) => String(m.sessionId) === sid);
      return makeListQuery(list) as never;
    });
    vi.spyOn(ResearchMessage, 'deleteMany').mockImplementation(async (filter: unknown) => {
      const f = filter as { sessionId?: unknown };
      let count = 0;
      const inList =
        f.sessionId && typeof f.sessionId === 'object' && '$in' in f.sessionId
          ? new Set(((f.sessionId as { $in: unknown[] }).$in ?? []).map(String))
          : null;
      const exactSid = !inList && f.sessionId ? String(f.sessionId) : null;
      for (const [id, m] of messageStore.entries()) {
        if ((inList && inList.has(String(m.sessionId))) || (exactSid && String(m.sessionId) === exactSid)) {
          messageStore.delete(id);
          count += 1;
        }
      }
      return { acknowledged: true, deletedCount: count } as never;
    });

    // ResearchResult mocks
    vi.spyOn(ResearchResult, 'find').mockImplementation((filter: unknown) => {
      const f = filter as { sessionId?: unknown };
      const inList =
        f.sessionId && typeof f.sessionId === 'object' && '$in' in f.sessionId
          ? new Set(((f.sessionId as { $in: unknown[] }).$in ?? []).map(String))
          : null;
      const exactSid = !inList && f.sessionId ? String(f.sessionId) : null;
      const list = Array.from(resultStore.values()).filter((r) => {
        if (inList) return inList.has(String(r.sessionId));
        if (exactSid) return String(r.sessionId) === exactSid;
        return true;
      });
      return makeListQuery(list) as never;
    });
    vi.spyOn(ResearchResult, 'findOne').mockImplementation((filter: unknown) => {
      const f = filter as { _id?: unknown; sessionId?: unknown };
      const found =
        Array.from(resultStore.values()).find(
          (r) =>
            (!f._id || String(r._id) === String(f._id)) &&
            (!f.sessionId || String(r.sessionId) === String(f.sessionId))
        ) ?? null;
      return makeSingleQuery(found) as never;
    });
    vi.spyOn(ResearchResult, 'deleteMany').mockImplementation(async (filter: unknown) => {
      const f = filter as { sessionId?: unknown };
      let count = 0;
      const inList =
        f.sessionId && typeof f.sessionId === 'object' && '$in' in f.sessionId
          ? new Set(((f.sessionId as { $in: unknown[] }).$in ?? []).map(String))
          : null;
      const exactSid = !inList && f.sessionId ? String(f.sessionId) : null;
      for (const [id, r] of resultStore.entries()) {
        if ((inList && inList.has(String(r.sessionId))) || (exactSid && String(r.sessionId) === exactSid)) {
          resultStore.delete(id);
          count += 1;
        }
      }
      return { acknowledged: true, deletedCount: count } as never;
    });

    // UsageRecord mocks
    vi.spyOn(UsageRecord.prototype, 'save').mockImplementation(async function (this: UsageRecordDoc) {
      const anyDoc = this as unknown as { createdAt?: Date };
      if (!anyDoc.createdAt) anyDoc.createdAt = new Date();
      const id = String(this._id);
      this.id = id;
      usageStore.set(id, this);
      return this;
    });
    vi.spyOn(UsageRecord, 'find').mockImplementation((filter: unknown) => {
      const f = filter as { userId?: unknown; createdAt?: { $gte?: Date } };
      const list = Array.from(usageStore.values()).filter((u) => {
        if (f.userId && String(u.userId) !== String(f.userId)) return false;
        if (f.createdAt?.$gte && u.createdAt < f.createdAt.$gte) return false;
        return true;
      });
      return makeListQuery(list) as never;
    });
    vi.spyOn(UsageRecord, 'findOne').mockImplementation((filter: unknown) => {
      const f = filter as { userId?: unknown; requestStatus?: { $in?: string[] } };
      const statuses = f.requestStatus?.$in ? new Set(f.requestStatus.$in) : null;
      const found =
        Array.from(usageStore.values()).find(
          (u) =>
            (!f.userId || String(u.userId) === String(f.userId)) &&
            (!statuses || statuses.has(u.requestStatus))
        ) ?? null;
      return makeSingleQuery(found) as never;
    });
    vi.spyOn(UsageRecord, 'updateMany').mockImplementation(async () => {
      return { acknowledged: true, modifiedCount: 0 } as never;
    });

    // Corpus counts mocks for provider-status & cache signature
    vi.spyOn(LegalDocument, 'countDocuments').mockResolvedValue(legalDocStore.size as never);
    vi.spyOn(LegalDocument, 'findOne').mockImplementation(() => makeSingleQuery(null) as never);
    vi.spyOn(LegalDocument, 'find').mockImplementation(() =>
      makeListQuery(Array.from(legalDocStore.values())) as never
    );
    vi.spyOn(DocumentChunk, 'countDocuments').mockResolvedValue(chunkStore.size as never);
    vi.spyOn(DocumentChunk, 'findOne').mockImplementation(() => makeSingleQuery(null) as never);
    vi.spyOn(DocumentChunk, 'find').mockImplementation(() =>
      makeListQuery(Array.from(chunkStore.values())) as never
    );
    vi.spyOn(Provision, 'countDocuments').mockResolvedValue(3 as never);
    vi.spyOn(ProvisionVersion, 'countDocuments').mockResolvedValue(5 as never);
  });

  // -------------------------------------------------------------------------
  // 1. Auth guard checks (401 on all new endpoints)
  // -------------------------------------------------------------------------
  it('rejects unauthenticated requests with 401 on all Phase 8 endpoints', async () => {
    const fakeId = String(new mongoose.Types.ObjectId());
    const checks = [
      request(app).get('/api/research/history'),
      request(app).delete('/api/research/history').send({ confirm: 'DELETE_ALL_RESEARCH' }),
      request(app).patch(`/api/research/${fakeId}`).send({ title: 'Renamed' }),
      request(app).delete(`/api/research/${fakeId}`),
      request(app).get(`/api/research/${fakeId}/export/pdf`),
      request(app).post('/api/settings/change-password').send({
        currentPassword: 'old',
        newPassword: 'newpassword123',
      }),
      request(app).get('/api/settings/usage'),
      request(app).get('/api/settings/provider-status'),
    ];
    const responses = await Promise.all(checks);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  // -------------------------------------------------------------------------
  // 2. Research History APIs (FR-12)
  // -------------------------------------------------------------------------
  it('supports history listing, search, status filter, act filter, rename, reopen, and cascading delete', async () => {
    const s1 = seedSessionWithResult({
      title: 'Section 194J Technical Fee TDS',
      originalQuery: 'Does Section 194J apply to software technical consultancy in FY 2025-26?',
      status: 'COMPLETED',
      actName: 'Income-tax Act, 1961',
      withResult: true,
    });
    const s2 = seedSessionWithResult({
      title: 'Capital Gains Transition Check',
      originalQuery: 'Sale of unlisted shares in May 2026 under new Act.',
      status: 'AWAITING_CLARIFICATION',
      actName: 'Income-tax Act, 2025',
      withResult: false,
    });

    const agent = await loginAgent();

    // List all
    const listRes = await agent.get('/api/research/history');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(2);
    const firstSummary = listRes.body.items.find((i: { id: string }) => i.id === s1.session.id);
    expect(firstSummary.sourceCount).toBe(1);
    expect(firstSummary.latestVerificationStatus).toBe('PASSED_WITH_CAVEATS');
    expect(firstSummary.candidateActs).toContain('Income-tax Act, 1961');

    // Search
    const searchRes = await agent.get('/api/research/history?search=194J');
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.items).toHaveLength(1);
    expect(searchRes.body.items[0].id).toBe(s1.session.id);

    // Status filter
    const statusRes = await agent.get('/api/research/history?status=AWAITING_CLARIFICATION');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.items).toHaveLength(1);
    expect(statusRes.body.items[0].id).toBe(s2.session.id);

    // Act filter
    const actRes = await agent.get('/api/research/history?actFilter=2025');
    expect(actRes.status).toBe(200);
    expect(actRes.body.items).toHaveLength(1);
    expect(actRes.body.items[0].id).toBe(s2.session.id);

    // Rename
    const renameRes = await agent
      .patch(`/api/research/${s1.session.id}`)
      .send({ title: 'Updated 194J Research Note' });
    expect(renameRes.status).toBe(200);
    expect(renameRes.body.session.title).toBe('Updated 194J Research Note');

    // Reopen
    const reopenRes = await agent.get(`/api/research/${s1.session.id}`);
    expect(reopenRes.status).toBe(200);
    expect(reopenRes.body.session.title).toBe('Updated 194J Research Note');
    expect(reopenRes.body.latestResult.retrievedEvidence).toHaveLength(1);

    // Cascading single delete
    const delRes = await agent.delete(`/api/research/${s1.session.id}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deletedMessages).toBe(1);
    expect(delRes.body.deletedResults).toBe(1);
    expect(sessionStore.has(s1.session.id)).toBe(false);
    expect(Array.from(messageStore.values()).filter((m) => String(m.sessionId) === s1.session.id)).toHaveLength(0);
    expect(Array.from(resultStore.values()).filter((r) => String(r.sessionId) === s1.session.id)).toHaveLength(0);
  });

  it('rejects bulk history deletion without exact confirmation string and succeeds with it', async () => {
    seedSessionWithResult({
      title: 'Bulk Test Session',
      originalQuery: 'Test query for bulk delete.',
      status: 'COMPLETED',
    });

    const agent = await loginAgent();

    const badRes = await agent
      .delete('/api/research/history')
      .send({ confirm: 'WRONG_CONFIRM' });
    expect(badRes.status).toBe(400);
    expect(sessionStore.size).toBe(1);

    const okRes = await agent
      .delete('/api/research/history')
      .send({ confirm: 'DELETE_ALL_RESEARCH' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.deletedSessions).toBe(1);
    expect(sessionStore.size).toBe(0);
    expect(messageStore.size).toBe(0);
    expect(resultStore.size).toBe(0);
  });

  // -------------------------------------------------------------------------
  // 3. PDF Research Report Export (FR-13)
  // -------------------------------------------------------------------------
  it('exports a valid PDF research report containing required text, official URL, and disclaimer', async () => {
    const { session } = seedSessionWithResult({
      title: 'Section 194J Export Test',
      originalQuery: 'Does Section 194J apply to technical fee payment in FY 2025-26?',
      status: 'COMPLETED',
    });

    const agent = await loginAgent();
    const res = await agent
      .get(`/api/research/${session.id}/export/pdf`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toContain('attachment; filename="taxlens-research-');
    const pdfBuf = res.body as Buffer;
    expect(pdfBuf.byteLength).toBeGreaterThan(500);
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    // Extract actual rendered text using the existing pdfjs-dist extractor + check raw link annotation
    const { DocumentExtractionService } = await import('../src/services/ingestion/extractor.js');
    const extractor = new DocumentExtractionService();
    const extracted = await extractor.extract(pdfBuf, 'application/pdf');
    const extractedText = extracted.plainText;

    expect(extractedText).toContain('TAXLENS INDIA');
    expect(extractedText).toContain('MANDATORY PROFESSIONAL DISCLAIMER');
    expect(extractedText).toContain('Chartered Accountant');
    expect(extractedText).toContain('Section 194J');
    expect(extractedText).toContain('PASSED_WITH_CAVEATS');
    expect(extractedText).toContain('https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx');
    expect(extractedText).toContain('E99');

    // Confirm clickable URI link annotation exists inside PDF structure
    const rawPdf = pdfBuf.toString('latin1');
    expect(rawPdf).toContain('/URI (https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx)');
  });

  // -------------------------------------------------------------------------
  // 4. UsageRecord tracking & Settings /api/settings/usage aggregation
  // -------------------------------------------------------------------------
  it('records UsageRecord entries on mock LLM/embedding calls and aggregates /api/settings/usage', async () => {
    const llm = new MockDeterministicLlmService();
    const embeddings = new MockDeterministicEmbeddingService({ dimensions: 32 });

    await runWithUsageContext({ userId: String(testUserId) }, async () => {
      const { z } = await import('zod');
      const { llmQueryExtractionSchema } = await import('../src/services/research/schemas.js');
      await llm.generateStructured({
        prompt: '<USER_QUERY>Section 194J TDS on technical fee in FY 2025-26</USER_QUERY>',
        schemaName: 'StructuredQueryExtraction',
        schema: llmQueryExtractionSchema,
      });
      await embeddings.embedQuery('Section 194J technical fee');
      await embeddings.embedDocuments(['doc chunk 1', 'doc chunk 2']);
    });

    // Allow microtask/void recordUsage writes to settle
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(usageStore.size).toBe(3);

    const agent = await loginAgent();
    const usageRes = await agent.get('/api/settings/usage');
    expect(usageRes.status).toBe(200);
    expect(usageRes.body.windows.last24h.totalRequests).toBe(3);
    expect(usageRes.body.windows.last24h.byOperationType.QUERY_UNDERSTANDING.requests).toBe(1);
    expect(usageRes.body.windows.last24h.byOperationType.EMBEDDING_QUERY.requests).toBe(1);
    expect(usageRes.body.windows.last24h.byOperationType.EMBEDDING_DOCUMENT.requests).toBe(1);
    expect(usageRes.body.windows.last30d.totalTokens).toBeGreaterThan(0);
    expect(usageRes.body.recentLogs).toHaveLength(3);
    // Costs remain null unless verified pricing is configured — never fabricated
    expect(usageRes.body.recentLogs[0].estimatedCostUsd).toBeNull();
    expect(usageRes.body.recentLogs[0].estimatedCostInr).toBeNull();
    expect(usageRes.body.notice).toContain('does not promise unlimited free usage');
  });

  // -------------------------------------------------------------------------
  // 5. Safe Retrieval Cache hits and automatic invalidation
  // -------------------------------------------------------------------------
  it('caches repeated identical hybrid retrieval queries and invalidates on corpus update', async () => {
    const cache = new RetrievalLruCache({ maxEntries: 10, ttlMs: 60_000 });
    const embeddingService = new MockDeterministicEmbeddingService({ dimensions: 32 });
    const embedSpy = vi.spyOn(embeddingService, 'embedQuery');
    const vectorStore = new InMemoryVectorStore();
    await vectorStore.ensureCollection(32);

    const docId = new mongoose.Types.ObjectId();
    const chunkId = new mongoose.Types.ObjectId();
    const doc = new LegalDocument({
      _id: docId,
      title: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      issuingAuthority: 'Parliament of India',
      actOrRulesName: 'Income-tax Act, 1961',
      officialUrl: 'https://www.incometaxindia.gov.in/',
      mimeType: 'application/pdf',
      originalFileName: 'ita.pdf',
      fileSizeBytes: 100,
      contentHash: 'b'.repeat(64),
      storageRef: { provider: 'local', bucketOrPath: './storage', key: 'ita.pdf' },
      extractedText: [],
      extractionSummary: { charCount: 100, extractorVersion: 'test', warnings: [] },
      extractionStatus: 'EXTRACTED',
      verificationStatus: 'VERIFIED',
    });
    legalDocStore.set(String(docId), doc);

    const chunk = new DocumentChunk({
      _id: chunkId,
      legalDocumentId: docId,
      chunkIndex: 0,
      chunkText: 'Section 194J provides TDS on fees for technical services.',
      contextualizedText: '[Income-tax Act, 1961 > Section 194J]\nSection 194J provides TDS on fees for technical services.',
      contentHash: 'c'.repeat(64),
      headingPath: ['Income-tax Act, 1961', 'Section 194J'],
      metadata: {
        actOrRulesName: 'Income-tax Act, 1961',
        documentType: 'STATUTE',
        sourceTier: 1,
        provisionType: 'SECTION',
        identifier: 'Section 194J',
        versionNumber: 1,
        versionIdentifier: 'v1',
        validFrom: new Date('2020-04-01T00:00:00.000Z'),
        validUntil: null,
        applicablePeriods: { financialYears: [], assessmentYears: [], taxYears: [] },
        officialUrl: 'https://www.incometaxindia.gov.in/',
        verificationStatus: 'VERIFIED',
      },
      embeddingStatus: 'INDEXED',
      embeddingModel: 'mock-deterministic-v1',
      embeddingDimensions: 32,
      qdrantPointId: String(new mongoose.Types.ObjectId()),
      tokenCountEstimate: 15,
    });
    chunkStore.set(String(chunkId), chunk);

    const { vectors } = await embeddingService.embedDocuments([chunk.contextualizedText]);
    await vectorStore.upsertPoints([
      {
        id: chunk.qdrantPointId,
        vector: vectors[0]!,
        payload: {
          chunkId: String(chunkId),
          legalDocumentId: String(docId),
          provisionId: null,
          provisionVersionId: null,
          actOrRulesName: 'Income-tax Act, 1961',
          documentType: 'STATUTE',
          sourceTier: 1,
          identifier: 'Section 194J',
          validFromTs: Date.UTC(2020, 3, 1),
          validUntilTs: null,
          hasKnownValidityDates: true,
          verificationStatus: 'VERIFIED',
        },
      },
    ]);

    const retriever = new HybridLegalRetriever({
      embeddingService,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
      cache,
    });

    const first = await retriever.search({ query: 'Section 194J technical services' });
    expect(first.cacheHit).toBe(false);
    expect(embedSpy).toHaveBeenCalledTimes(1);

    const second = await retriever.search({ query: '  section 194j   TECHNICAL services ' });
    expect(second.cacheHit).toBe(true);
    expect(embedSpy).toHaveBeenCalledTimes(1); // Skipped redundant query embedding!

    // Simulate document/chunk re-indexing invalidation
    cache.invalidateAll();

    const third = await retriever.search({ query: 'Section 194J technical services' });
    expect(third.cacheHit).toBe(false);
    expect(embedSpy).toHaveBeenCalledTimes(2);
  });

  // -------------------------------------------------------------------------
  // 6. Change Password & Provider Health (NO secret leaks)
  // -------------------------------------------------------------------------
  it('validates current password on change-password, updates hash, and allows login with new password', async () => {
    const agent = await loginAgent();

    // Reject wrong current password
    const wrongRes = await agent.post('/api/settings/change-password').send({
      currentPassword: 'WrongCurrentPassword!',
      newPassword: 'BrandNewStrongPassword!2027',
    });
    expect(wrongRes.status).toBe(401);
    expect(wrongRes.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

    // Succeed with valid current password
    const okRes = await agent.post('/api/settings/change-password').send({
      currentPassword: TEST_PASSWORD,
      newPassword: 'BrandNewStrongPassword!2027',
    });
    expect(okRes.status).toBe(200);

    // Old password no longer works
    const oldLogin = await request(app).post('/api/auth/login').send({
      email: TEST_EMAIL,
      password: TEST_PASSWORD,
    });
    expect(oldLogin.status).toBe(401);

    // New password works
    const newLogin = await request(app).post('/api/auth/login').send({
      email: TEST_EMAIL,
      password: 'BrandNewStrongPassword!2027',
    });
    expect(newLogin.status).toBe(200);
  });

  it('returns provider & corpus health from /api/settings/provider-status WITHOUT leaking any secrets', async () => {
    const agent = await loginAgent();
    const res = await agent.get('/api/settings/provider-status');

    expect(res.status).toBe(200);
    expect(res.body.mongodb).toBeDefined();
    expect(res.body.vectorStore.provider).toBe('memory');
    expect(res.body.storage.provider).toBe('local');
    expect(res.body.llm.provider).toBe('mock');
    expect(res.body.embeddings.provider).toBe('mock');
    expect(res.body.corpus.totalProvisions).toBe(3);
    expect(res.body.corpus.totalProvisionVersions).toBe(5);

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('super-secret-gemini-api-key-never-leak');
    expect(serialized).not.toContain('super-secret-qdrant-api-key-never-leak');
    expect(serialized).not.toContain('secret.qdrant.example');
    expect(serialized).not.toContain('phase8-test-jwt-secret');
    expect(serialized).not.toContain('mongodb://');
  });
});
