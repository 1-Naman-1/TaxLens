import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { DocumentChunk } from '../src/models/DocumentChunk.js';
import { LegalDocument } from '../src/models/LegalDocument.js';
import { Provision } from '../src/models/Provision.js';
import { ProvisionVersion } from '../src/models/ProvisionVersion.js';
import { ResearchMessage, type ResearchMessageDoc } from '../src/models/ResearchMessage.js';
import { ResearchResult } from '../src/models/ResearchResult.js';
import { ResearchSession, type ResearchSessionDoc } from '../src/models/ResearchSession.js';
import { User, type UserDocument } from '../src/models/User.js';

describe('TaxLens Phase 5 Research Analyze, Clarification Flow & Auth Protection', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let app: ReturnType<typeof createApp>;
  let userStore: Map<string, UserDocument>;
  let sessionStore: Map<string, ResearchSessionDoc>;
  let messageStore: Map<string, ResearchMessageDoc>;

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
    const userId = new mongoose.Types.ObjectId();
    const user = new User({
      _id: userId,
      email: TEST_EMAIL,
      passwordHash,
      status: 'active',
      lastLoginAt: null,
    });
    user.id = String(userId);
    user.save = vi.fn(async () => user);

    userStore = new Map([[user.id, user]]);
    sessionStore = new Map();
    messageStore = new Map();
  });

  beforeEach(() => {
    sessionStore.clear();
    messageStore.clear();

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
      const found = Array.from(sessionStore.values()).find((s) => {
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

    vi.spyOn(ResearchResult, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof ResearchResult.find>
    );

    // Empty corpus stubs so corpus enrichment runs cleanly offline
    vi.spyOn(Provision, 'find').mockImplementation(() => makeListQuery([]) as unknown as ReturnType<typeof Provision.find>);
    vi.spyOn(ProvisionVersion, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof ProvisionVersion.find>
    );
    vi.spyOn(DocumentChunk, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof DocumentChunk.find>
    );
    vi.spyOn(LegalDocument, 'find').mockImplementation(
      () => makeListQuery([]) as unknown as ReturnType<typeof LegalDocument.find>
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

  it('rejects all /api/research/* routes with 401 when unauthenticated', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const r1 = await request(app)
      .post('/api/research/analyze')
      .send({ query: 'Is TDS applicable on technical consultancy fees?' });
    expect(r1.status).toBe(401);

    const r2 = await request(app)
      .post(`/api/research/${fakeId}/clarify`)
      .send({ answers: 'FY 2024-25' });
    expect(r2.status).toBe(401);

    const r3 = await request(app).get(`/api/research/${fakeId}`);
    expect(r3.status).toBe(401);
  });

  it('returns AWAITING_CLARIFICATION when critical facts/dates are missing and preserves originalQuery', async () => {
    const agent = await loginAgent();
    const rawQuery = 'Do we need to deduct TDS on technical consultancy fees paid?';

    const res = await agent.post('/api/research/analyze').send({
      query: rawQuery,
      includePreview: false,
    });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('AWAITING_CLARIFICATION');
    expect(res.body.structuredQuery.originalQuery).toBe(rawQuery);
    expect(res.body.structuredQuery.confirmedFacts).toHaveLength(0);
    expect(res.body.clarificationQuestions.length).toBeGreaterThan(0);
    expect(res.body.temporalResolution.evidenceStatus).toBe('UNRESOLVED');
    expect(res.body.queryPlan.subQueries.length).toBeGreaterThanOrEqual(1);
    expect(sessionStore.size).toBe(1);
    expect(messageStore.size).toBe(2); // USER + SYSTEM_CLARIFICATION
  });

  it('merges user clarifications without erasing supplied/inferred provenance and transitions to READY_FOR_RESEARCH', async () => {
    const agent = await loginAgent();
    const rawQuery = 'Indian company paid a non-resident US company for technical services';

    const analyzeRes = await agent.post('/api/research/analyze').send({
      query: rawQuery,
      includePreview: false,
    });

    expect(analyzeRes.status).toBe(200);
    expect(analyzeRes.body.status).toBe('AWAITING_CLARIFICATION');
    const sessionId = analyzeRes.body.sessionId as string;

    const initialInferredCount = analyzeRes.body.structuredQuery.inferredFacts.length;
    const initialSuppliedCount = analyzeRes.body.structuredQuery.suppliedFacts.length;
    expect(initialInferredCount).toBeGreaterThan(0);
    expect(initialSuppliedCount).toBeGreaterThan(0);

    const clarifyRes = await agent.post(`/api/research/${sessionId}/clarify`).send({
      answers: 'Payment was made in FY 2024-25 for Rs 15 lakhs; valid TRC and Form 10F held.',
      updatedDates: {
        paymentOrCreditDate: '2024-08-15',
        financialYear: '2024-25',
      },
      confirmedFactKeys: ['possibleTreatyCheck'],
      includePreview: false,
    });

    expect(clarifyRes.status).toBe(200);
    expect(clarifyRes.body.status).toBe('READY_FOR_RESEARCH');
    expect(clarifyRes.body.structuredQuery.originalQuery).toBe(rawQuery);

    // Provenance invariants: supplied and inferred facts remain intact with their original tags
    expect(clarifyRes.body.structuredQuery.inferredFacts).toHaveLength(initialInferredCount);
    expect(
      clarifyRes.body.structuredQuery.inferredFacts.every(
        (f: { source: string }) => f.source === 'INFERRED'
      )
    ).toBe(true);
    expect(clarifyRes.body.structuredQuery.suppliedFacts).toHaveLength(initialSuppliedCount);
    expect(
      clarifyRes.body.structuredQuery.confirmedFacts.some(
        (f: { key: string; confirmedByUser: boolean }) =>
          f.key === 'possibleTreatyCheck' && f.confirmedByUser === true
      )
    ).toBe(true);

    // Temporal resolver should now identify Income-tax Act, 1961 + inferred AY 2025-26
    expect(clarifyRes.body.temporalResolution.resolvedTargetDateIso).toBe('2024-08-15');
    expect(clarifyRes.body.temporalResolution.candidateLegislation[0].actOrRulesName).toBe(
      'Income-tax Act, 1961'
    );
    expect(
      clarifyRes.body.temporalResolution.inferredPeriods.some(
        (p: { field: string; value: string; isInferred: boolean }) =>
          p.field === 'assessmentYear' && p.value === '2025-26' && p.isInferred === true
      )
    ).toBe(true);

    // Reload session via GET /api/research/:sessionId
    const getRes = await agent.get(`/api/research/${sessionId}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.session.status).toBe('READY_FOR_RESEARCH');
    expect(getRes.body.messages.length).toBeGreaterThanOrEqual(3);
  });

  it('logs unresolved assumptions explicitly when proceedWithAssumptions is true', async () => {
    const agent = await loginAgent();

    const analyzeRes = await agent.post('/api/research/analyze').send({
      query: 'Is deduction allowed on this fee payment?',
      includePreview: false,
    });
    expect(analyzeRes.body.status).toBe('AWAITING_CLARIFICATION');

    const clarifyRes = await agent
      .post(`/api/research/${analyzeRes.body.sessionId}/clarify`)
      .send({
        proceedWithAssumptions: true,
        includePreview: false,
      });

    expect(clarifyRes.status).toBe(200);
    expect(clarifyRes.body.status).toBe('READY_FOR_RESEARCH');
    expect(clarifyRes.body.structuredQuery.assumptions.length).toBeGreaterThan(0);
    expect(clarifyRes.body.structuredQuery.missingMaterialFacts.length).toBeGreaterThan(0);
  });

  it('builds a transitional query plan for post-April 2026 notice relating to FY 2023-24', async () => {
    const agent = await loginAgent();

    const res = await agent.post('/api/research/analyze').send({
      query: 'Received scrutiny notice dated 2026-11-20 under Section 148 for FY 2023-24.',
      includePreview: false,
    });

    expect(res.status).toBe(200);
    expect(res.body.temporalResolution.crossBoundaryTransition).toBe(true);
    expect(res.body.queryPlan.requiresTransitionalCheck).toBe(true);
    expect(
      res.body.queryPlan.subQueries.some(
        (sq: { purpose: string }) => sq.purpose === 'PRIMARY_SUBSTANTIVE'
      )
    ).toBe(true);
    expect(
      res.body.queryPlan.subQueries.some(
        (sq: { purpose: string }) => sq.purpose === 'TRANSITIONAL_SAVINGS'
      )
    ).toBe(true);
  });
});
