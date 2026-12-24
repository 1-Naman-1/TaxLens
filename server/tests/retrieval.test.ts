import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { DocumentChunk, type DocumentChunkDoc } from '../src/models/DocumentChunk.js';
import { LegalDocument, type LegalDocumentDoc } from '../src/models/LegalDocument.js';
import { Provision, type ProvisionDoc } from '../src/models/Provision.js';
import { ProvisionVersion, type ProvisionVersionDoc } from '../src/models/ProvisionVersion.js';
import { User, type UserDocument } from '../src/models/User.js';
import { MockDeterministicEmbeddingService } from '../src/services/embeddings/index.js';
import {
  HybridLegalRetriever,
  LocalBm25KeywordSearchService,
  chunkProvisionVersion,
  indexLegalDocument,
} from '../src/services/retrieval/index.js';
import { InMemoryVectorStore } from '../src/services/vector/index.js';

describe('TaxLens Phase 4 Chunking, Embeddings, Vector Indexing & Hybrid Retrieval', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let app: ReturnType<typeof createApp>;
  let userStore: Map<string, UserDocument>;
  let docStore: Map<string, LegalDocumentDoc>;
  let provisionStore: Map<string, ProvisionDoc>;
  let versionStore: Map<string, ProvisionVersionDoc>;
  let chunkStore: Map<string, DocumentChunkDoc>;

  function makeQueryResult<T>(items: T[]) {
    let current = [...items];
    const result = {
      select: vi.fn(() => result),
      sort: vi.fn((sortSpec: Record<string, 1 | -1>) => {
        const entries = Object.entries(sortSpec);
        current.sort((a, b) => {
          for (const [field, dir] of entries) {
            const av = (a as Record<string, unknown>)[field];
            const bv = (b as Record<string, unknown>)[field];
            if (av === bv) continue;
            if (av === null || av === undefined) return dir;
            if (bv === null || bv === undefined) return -dir;
            if (av instanceof Date && bv instanceof Date) {
              return (av.getTime() - bv.getTime()) * dir;
            }
            if (typeof av === 'number' && typeof bv === 'number') {
              return (av - bv) * dir;
            }
            return String(av).localeCompare(String(bv)) * dir;
          }
          return 0;
        });
        return result;
      }),
      limit: vi.fn((n: number) => {
        current = current.slice(0, n);
        return result;
      }),
      then: (resolve: (val: T[]) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(current).then(resolve, reject),
    };
    return result;
  }

  function makeSingleQueryResult<T>(item: T | null) {
    const result = {
      select: vi.fn(() => result),
      then: (resolve: (val: T | null) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(item).then(resolve, reject),
    };
    return result;
  }

  function getNested(obj: Record<string, unknown>, dottedPath: string): unknown {
    return dottedPath.split('.').reduce<unknown>((acc, key) => {
      if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
        return (acc as Record<string, unknown>)[key];
      }
      return undefined;
    }, obj);
  }

  function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
    for (const [key, val] of Object.entries(filter)) {
      const docVal = getNested(doc, key);
      if (val && typeof val === 'object') {
        if ('$in' in val && Array.isArray((val as { $in: unknown[] }).$in)) {
          const allowed = new Set((val as { $in: unknown[] }).$in.map((x) => String(x)));
          if (!allowed.has(String(docVal))) return false;
          continue;
        }
        if ('$lte' in val) {
          if (typeof docVal !== 'number' || docVal > (val as { $lte: number }).$lte) return false;
          continue;
        }
      }
      if (val instanceof RegExp) {
        if (typeof docVal !== 'string' || !val.test(docVal)) return false;
        continue;
      }
      if (val === null) {
        if (docVal !== null && docVal !== undefined) return false;
        continue;
      }
      if (String(docVal) !== String(val)) return false;
    }
    return true;
  }

  function attachSave<T extends mongoose.Document & { id: string }>(
    doc: T,
    store: Map<string, T>
  ): T {
    doc.save = vi.fn(async () => {
      const anyDoc = doc as unknown as { createdAt?: Date; updatedAt?: Date };
      if (!anyDoc.createdAt) anyDoc.createdAt = new Date();
      anyDoc.updatedAt = new Date();
      await doc.validate();
      store.set(doc.id ?? String(doc._id), doc);
      return doc;
    }) as unknown as T['save'];
    return doc;
  }

  function saveDoc(attrs: Record<string, unknown>): LegalDocumentDoc {
    const doc = new LegalDocument(attrs);
    attachSave(doc, docStore);
    docStore.set(doc.id ?? String(doc._id), doc);
    return doc;
  }

  function saveProvision(attrs: Record<string, unknown>): ProvisionDoc {
    const prov = new Provision(attrs);
    attachSave(prov, provisionStore);
    provisionStore.set(prov.id ?? String(prov._id), prov);
    return prov;
  }

  function saveVersion(attrs: Record<string, unknown>): ProvisionVersionDoc {
    const ver = new ProvisionVersion(attrs);
    attachSave(ver, versionStore);
    versionStore.set(ver.id ?? String(ver._id), ver);
    return ver;
  }

  async function seedAndLoginAgent() {
    const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
    const user = new User({
      email: TEST_EMAIL,
      passwordHash,
      status: 'active',
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    attachSave(user, userStore);
    userStore.set(user.id, user);

    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);
    return agent;
  }

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/taxlens-test';
    process.env.JWT_SECRET = 'phase4-test-secret-must-be-at-least-32-chars-long';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.COOKIE_SECURE = 'false';
    process.env.COOKIE_SAME_SITE = 'lax';
    process.env.EMBEDDING_PROVIDER = 'mock';
    process.env.VECTOR_STORE_PROVIDER = 'memory';
    process.env.KEYWORD_SEARCH_PROVIDER = 'bm25_local';
    process.env.GEMINI_EMBEDDING_DIMENSIONS = '64';
    resetEnvCache();
    app = createApp();
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    userStore = new Map();
    docStore = new Map();
    provisionStore = new Map();
    versionStore = new Map();
    chunkStore = new Map();

    // Hook DocumentChunk.prototype.save so `new DocumentChunk(...).save()` persists to chunkStore
    vi.spyOn(DocumentChunk.prototype, 'save').mockImplementation(async function (
      this: DocumentChunkDoc
    ) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      await this.validate();
      const key = this.id ?? String(this._id);
      chunkStore.set(key, this);
      return this;
    });

    vi.spyOn(User, 'findOne').mockImplementation((filter: Record<string, unknown>) => {
      const email = String(filter.email ?? '');
      const matched = Array.from(userStore.values()).find((u) => u.email === email) ?? null;
      return makeSingleQueryResult(matched) as never;
    });

    vi.spyOn(User, 'findById').mockImplementation((id: unknown) => {
      const matched = userStore.get(String(id)) ?? null;
      return makeSingleQueryResult(matched) as never;
    });

    vi.spyOn(LegalDocument, 'findById').mockImplementation((id: unknown) => {
      const matched = docStore.get(String(id)) ?? null;
      return makeSingleQueryResult(matched) as never;
    });

    vi.spyOn(LegalDocument, 'find').mockImplementation((filter: Record<string, unknown> = {}) => {
      const list = Array.from(docStore.values()).filter((d) =>
        matchesFilter(d as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(list) as never;
    });

    vi.spyOn(Provision, 'find').mockImplementation((filter: Record<string, unknown> = {}) => {
      const list = Array.from(provisionStore.values()).filter((p) =>
        matchesFilter(p as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(list) as never;
    });

    vi.spyOn(ProvisionVersion, 'find').mockImplementation(
      (filter: Record<string, unknown> = {}) => {
        const list = Array.from(versionStore.values()).filter((v) =>
          matchesFilter(v as unknown as Record<string, unknown>, filter)
        );
        return makeQueryResult(list) as never;
      }
    );

    vi.spyOn(DocumentChunk, 'find').mockImplementation((filter: Record<string, unknown> = {}) => {
      const list = Array.from(chunkStore.values()).filter((c) =>
        matchesFilter(c as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(list) as never;
    });

    vi.spyOn(DocumentChunk, 'deleteMany').mockImplementation(
      async (filter: Record<string, unknown> = {}) => {
        let deletedCount = 0;
        for (const [id, c] of chunkStore.entries()) {
          if (matchesFilter(c as unknown as Record<string, unknown>, filter)) {
            chunkStore.delete(id);
            deletedCount++;
          }
        }
        return { acknowledged: true, deletedCount } as never;
      }
    );
  });

  function seedBaseDoc(overrides?: Partial<Record<string, unknown>>) {
    return saveDoc({
      title: 'The Income-tax Act, 1961 (Test Fixture)',
      documentType: 'STATUTE',
      sourceTier: 1,
      issuingAuthority: 'Parliament of India',
      actOrRulesName: 'Income-tax Act, 1961',
      officialUrl: 'https://www.incometaxindia.gov.in/pages/acts/income-tax-act.aspx',
      mimeType: 'application/pdf',
      originalFileName: 'ita-1961.pdf',
      fileSizeBytes: 1024,
      contentHash: 'a'.repeat(64),
      storageRef: { provider: 'local', bucketOrPath: '/tmp', key: 'ita-1961.pdf' },
      extractedText: [{ pageNumber: 1, text: 'Statutory sample fixture.' }],
      extractionSummary: { pageCount: 1, charCount: 25, extractorVersion: 'test-v1', warnings: [] },
      extractionStatus: 'EXTRACTED',
      verificationStatus: 'VERIFIED',
      ...overrides,
    });
  }

  it('chunks verbatim statutory text with hierarchy breadcrumb and preserves boundaries on long sections', () => {
    const shortText =
      'Any person responsible for paying to a resident any sum by way of fees for professional services shall deduct ten per cent of such sum.';
    const shortChunks = chunkProvisionVersion({
      legalDocumentId: new mongoose.Types.ObjectId().toString(),
      provisionId: new mongoose.Types.ObjectId().toString(),
      provisionVersionId: new mongoose.Types.ObjectId().toString(),
      headingPath: ['Chapter XVII-B', 'Section 194J', 'Sub-section (1)'],
      heading: 'Fees for professional or technical services',
      exactText: shortText,
      pageRange: { startPage: 10, endPage: 10 },
      metadata: {
        actOrRulesName: 'Income-tax Act, 1961',
        documentType: 'STATUTE',
        sourceTier: 1,
        provisionType: 'SUBSECTION',
        identifier: '194J(1)',
        versionNumber: 1,
        versionIdentifier: 'v1-FA-2020',
        validFrom: new Date('2020-04-01T00:00:00.000Z'),
        validUntil: new Date('2024-03-31T00:00:00.000Z'),
        applicablePeriods: { financialYears: ['FY 2022-23'] },
        officialUrl: 'https://www.incometaxindia.gov.in/',
        verificationStatus: 'VERIFIED',
      },
    });

    expect(shortChunks).toHaveLength(1);
    expect(shortChunks[0]!.chunkText).toBe(shortText);
    expect(shortChunks[0]!.contextualizedText).toContain('Income-tax Act, 1961');
    expect(shortChunks[0]!.contextualizedText).toContain('Section 194J');
    expect(shortChunks[0]!.contextualizedText).toContain('Version: v1-FA-2020');
    expect(shortChunks[0]!.contextualizedText).toContain(shortText);

    // Long section split at statutory boundaries (clauses/proviso/explanation)
    const longBody = [
      '(a) fees for professional services rendered by a resident assessee shall attract deduction of income-tax at source in accordance with the threshold limits specified herein for the relevant financial year and paid after crediting the account.',
      '(b) fees for technical services excluding services covered by construction or assembly contracts shall attract tax deduction at the prescribed statutory rate applicable during the financial year.',
      'Provided that nothing contained in this sub-section shall apply where the aggregate amount paid or credited during the financial year does not exceed thirty thousand rupees for each specified category separately.',
      'Explanation 1.—For the purposes of this section, professional services means services rendered by a person in the course of carrying on legal, medical, engineering or architectural profession or the profession of accountancy.',
    ].join('\n');

    const longChunks = chunkProvisionVersion(
      {
        legalDocumentId: new mongoose.Types.ObjectId().toString(),
        provisionId: null,
        provisionVersionId: null,
        headingPath: ['Income-tax Act, 1961', 'Section 194J'],
        heading: 'Fees for professional or technical services',
        exactText: longBody,
        pageRange: null,
        metadata: {
          actOrRulesName: 'Income-tax Act, 1961',
          documentType: 'STATUTE',
          sourceTier: 1,
          provisionType: 'SECTION',
          identifier: '194J',
          versionNumber: 1,
          versionIdentifier: 'v1',
          validFrom: null,
          validUntil: null,
          applicablePeriods: {},
          officialUrl: null,
          verificationStatus: 'UNVERIFIED',
        },
      },
      { targetChars: 350, overlapChars: 60 }
    );

    expect(longChunks.length).toBeGreaterThan(1);
    for (const chunk of longChunks) {
      expect(chunk.contextualizedText).toContain('[Income-tax Act, 1961 > Section 194J');
      expect(chunk.contentHash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('indexes multiple ProvisionVersions independently and skips re-embedding unchanged chunks', async () => {
    const doc = seedBaseDoc();
    const prov = saveProvision({
      provisionKey: 'ita1961:sec:194J',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194J',
      heading: 'Fees for professional or technical services',
      hierarchyPath: ['Chapter XVII-B', 'Section 194J'],
      latestDocumentId: doc._id,
    });

    const v1 = saveVersion({
      provisionId: prov._id,
      versionNumber: 1,
      versionIdentifier: 'v1-2020',
      exactText: 'Threshold limit of thirty thousand rupees under section 194J for technical services.',
      contentHash: '1'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: new Date('2024-03-31T00:00:00.000Z'),
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const v2 = saveVersion({
      provisionId: prov._id,
      versionNumber: 2,
      versionIdentifier: 'v2-2024',
      exactText: 'Amended threshold limit of fifty thousand rupees under section 194J for technical services.',
      contentHash: '2'.repeat(64),
      validFrom: new Date('2024-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const embedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();

    const first = await indexLegalDocument(doc.id, {
      embeddingService: embedder,
      vectorStore,
    });

    expect(first.totalChunks).toBe(2);
    expect(first.newlyEmbedded).toBe(2);
    expect(first.skippedUnchanged).toBe(0);
    expect(first.deletedObsolete).toBe(0);
    expect(vectorStore.size()).toBe(2);
    expect(embedder.callCount).toBe(2);

    // Confirm both v1 and v2 chunks co-exist without overwriting older version
    const storedChunks = Array.from(chunkStore.values());
    expect(storedChunks.some((c) => String(c.provisionVersionId) === v1.id)).toBe(true);
    expect(storedChunks.some((c) => String(c.provisionVersionId) === v2.id)).toBe(true);

    // Second run with zero content changes must skip re-embedding completely
    const second = await indexLegalDocument(doc.id, {
      embeddingService: embedder,
      vectorStore,
    });

    expect(second.totalChunks).toBe(2);
    expect(second.newlyEmbedded).toBe(0);
    expect(second.skippedUnchanged).toBe(2);
    expect(embedder.callCount).toBe(2); // Zero extra embedding calls!
  });

  it('ranks exact statutory identifier #1 via BM25 + RRF over semantically similar distractors', async () => {
    const doc = seedBaseDoc();
    const distractorProv = saveProvision({
      provisionKey: 'ita1961:sec:194C',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194C',
      heading: 'Payments to contractors',
      hierarchyPath: ['Chapter XVII-B', 'Section 194C'],
      latestDocumentId: doc._id,
    });
    const exactProv = saveProvision({
      provisionKey: 'ita1961:sec:194J',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194J',
      heading: 'Fees for professional or technical services',
      hierarchyPath: ['Chapter XVII-B', 'Section 194J'],
      latestDocumentId: doc._id,
    });
    const ruleProv = saveProvision({
      provisionKey: 'itr1962:rule:115',
      actOrRulesName: 'Income-tax Rules, 1962',
      documentType: 'RULES',
      sourceTier: 2,
      provisionType: 'RULE',
      identifier: 'Rule 115',
      heading: 'Rate of exchange for conversion into rupees',
      hierarchyPath: ['Part XV', 'Rule 115'],
      latestDocumentId: doc._id,
    });

    saveVersion({
      provisionId: distractorProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText:
        'Payments to contractors and sub-contractors for carrying out any work including deduction of tax at source TDS fees services.',
      contentHash: 'c'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });
    saveVersion({
      provisionId: exactProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText:
        'Any person paying fees for professional or technical services or royalty shall deduct income-tax at source at specified rates.',
      contentHash: 'd'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });
    saveVersion({
      provisionId: ruleProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText:
        'The rate of exchange for calculation of value in rupees of any income expressed in foreign currency shall be the telegraphic transfer buying rate.',
      contentHash: 'e'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const embedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();
    await indexLegalDocument(doc.id, { embeddingService: embedder, vectorStore });

    const retriever = new HybridLegalRetriever({
      embeddingService: embedder,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
    });

    const secResult = await retriever.search({
      query: 'Section 194J TDS fees services',
      topK: 3,
    });
    expect(secResult.candidates.length).toBeGreaterThanOrEqual(1);
    expect(secResult.candidates[0]!.identifier).toBe('194J');
    expect(secResult.candidates[0]!.scores.matchSources).toContain('bm25');
    expect(secResult.candidates[0]!.scores.matchSources).toContain('identifier');

    const ruleResult = await retriever.search({
      query: 'Rule 115 exchange rate foreign currency',
      topK: 3,
    });
    expect(ruleResult.candidates[0]!.identifier).toBe('Rule 115');
  });

  it('weights Tier 1 STATUTE above Tier 5 FAQ_EXPLANATORY for equivalent textual relevance', async () => {
    const statuteDoc = seedBaseDoc({
      title: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
    });
    const faqDoc = seedBaseDoc({
      title: 'Departmental Explanatory FAQ',
      documentType: 'FAQ_EXPLANATORY',
      sourceTier: 5,
      issuingAuthority: 'CBDT FAQ Portal',
    });

    const sharedText =
      'Tax deduction at source applies on royalty payments exceeding the statutory monetary threshold during the financial year.';

    const statuteProv = saveProvision({
      provisionKey: 'ita1961:sec:194J-statute',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194J',
      heading: 'Royalty TDS',
      hierarchyPath: ['Income-tax Act, 1961', 'Section 194J'],
      latestDocumentId: statuteDoc._id,
    });
    const faqProv = saveProvision({
      provisionKey: 'faq:item:royalty',
      actOrRulesName: 'Income-tax FAQs',
      documentType: 'FAQ_EXPLANATORY',
      sourceTier: 5,
      provisionType: 'FAQ_ITEM',
      identifier: 'FAQ-12',
      heading: 'Royalty TDS',
      hierarchyPath: ['Departmental FAQs', 'FAQ-12'],
      latestDocumentId: faqDoc._id,
    });

    saveVersion({
      provisionId: statuteProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText: sharedText,
      contentHash: 'f'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: statuteDoc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });
    saveVersion({
      provisionId: faqProv._id,
      versionNumber: 1,
      versionIdentifier: 'faq-v1',
      exactText: sharedText,
      contentHash: '0'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: faqDoc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const embedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();
    await indexLegalDocument(statuteDoc.id, { embeddingService: embedder, vectorStore });
    await indexLegalDocument(faqDoc.id, { embeddingService: embedder, vectorStore });

    const retriever = new HybridLegalRetriever({
      embeddingService: embedder,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
    });

    const result = await retriever.search({
      query: 'royalty payments monetary threshold tax deduction at source',
      topK: 5,
    });

    expect(result.candidates.length).toBe(2);
    expect(result.candidates[0]!.documentType).toBe('STATUTE');
    expect(result.candidates[0]!.sourceTier).toBe(1);
    expect(result.candidates[1]!.documentType).toBe('FAQ_EXPLANATORY');
    expect(result.candidates[1]!.sourceTier).toBe(5);
    expect(result.candidates[0]!.scores.finalScore).toBeGreaterThan(
      result.candidates[1]!.scores.finalScore
    );
  });

  it('filters historical targetDate strictly so 2022 queries return v1 and exclude v2 (effective 2024)', async () => {
    const doc = seedBaseDoc();
    const prov = saveProvision({
      provisionKey: 'ita1961:sec:194J-hist',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194J',
      heading: 'Historical threshold rule',
      hierarchyPath: ['Income-tax Act, 1961', 'Section 194J'],
      latestDocumentId: doc._id,
    });

    saveVersion({
      provisionId: prov._id,
      versionNumber: 1,
      versionIdentifier: 'v1-FA-2020',
      exactText: 'For FY 2022-23 the statutory threshold limit was thirty thousand rupees.',
      contentHash: 'a'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: new Date('2024-03-31T00:00:00.000Z'),
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });
    saveVersion({
      provisionId: prov._id,
      versionNumber: 2,
      versionIdentifier: 'v2-FA-2024',
      exactText: 'From 1 April 2024 the statutory threshold limit became fifty thousand rupees.',
      contentHash: 'b'.repeat(64),
      validFrom: new Date('2024-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const embedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();
    await indexLegalDocument(doc.id, { embeddingService: embedder, vectorStore });

    const retriever = new HybridLegalRetriever({
      embeddingService: embedder,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
    });

    const res2022 = await retriever.search({
      query: 'statutory threshold limit',
      filters: {
        targetDate: '2022-06-15',
        includeUnknownDates: false,
      },
      topK: 5,
    });

    expect(res2022.candidates).toHaveLength(1);
    expect(res2022.candidates[0]!.versionIdentifier).toBe('v1-FA-2020');
    expect(res2022.candidates[0]!.matchedText).toContain('thirty thousand rupees');
    expect(res2022.candidates[0]!.dateMatchStatus).toBe('EXACT_WINDOW');

    const res2025 = await retriever.search({
      query: 'statutory threshold limit',
      filters: {
        targetDate: '2025-05-01',
        includeUnknownDates: false,
      },
      topK: 5,
    });

    expect(res2025.candidates).toHaveLength(1);
    expect(res2025.candidates[0]!.versionIdentifier).toBe('v2-FA-2024');
    expect(res2025.candidates[0]!.matchedText).toContain('fifty thousand rupees');
  });

  it('expands parent-provision context when a child PROVISO or SUBSECTION is matched', async () => {
    const doc = seedBaseDoc();
    const parentProv = saveProvision({
      provisionKey: 'ita1961:sec:194J-parent',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '194J',
      heading: 'Fees for professional or technical services',
      hierarchyPath: ['Chapter XVII-B', 'Section 194J'],
      latestDocumentId: doc._id,
    });

    saveVersion({
      provisionId: parentProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1-parent',
      exactText: 'Section 194J governs tax deduction at source on fees for professional or technical services.',
      contentHash: '9'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const provisoProv = saveProvision({
      provisionKey: 'ita1961:sec:194J:proviso:1',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'PROVISO',
      identifier: '194J-proviso-1',
      heading: 'Individual/HUF exemption proviso',
      hierarchyPath: ['Chapter XVII-B', 'Section 194J', 'First Proviso'],
      parentProvisionId: parentProv._id,
      latestDocumentId: doc._id,
    });

    saveVersion({
      provisionId: provisoProv._id,
      versionNumber: 1,
      versionIdentifier: 'v1-proviso',
      exactText:
        'Provided that an individual or Hindu undivided family whose total sales do not exceed the audit turnover limit shall not be liable to deduct tax.',
      contentHash: '8'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const embedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();
    await indexLegalDocument(doc.id, { embeddingService: embedder, vectorStore });

    const retriever = new HybridLegalRetriever({
      embeddingService: embedder,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
    });

    const result = await retriever.search({
      query: 'individual Hindu undivided family audit turnover limit exemption proviso',
      topK: 3,
      expandParentContext: true,
    });

    const matchedProviso = result.candidates.find((c) => c.identifier === '194J-proviso-1');
    expect(matchedProviso).toBeDefined();
    expect(matchedProviso!.expandedContext.length).toBe(1);
    expect(matchedProviso!.expandedContext[0]!.relation).toBe('PARENT_PROVISION');
    expect(matchedProviso!.expandedContext[0]!.identifier).toBe('194J');
    expect(matchedProviso!.expandedContext[0]!.text).toContain('governs tax deduction at source');
  });

  it('degrades gracefully to BM25 when embedding provider fails without crashing', async () => {
    const doc = seedBaseDoc();
    const prov = saveProvision({
      provisionKey: 'ita1961:sec:44AB',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '44AB',
      heading: 'Audit of accounts',
      hierarchyPath: ['Income-tax Act, 1961', 'Section 44AB'],
      latestDocumentId: doc._id,
    });
    saveVersion({
      provisionId: prov._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText: 'Every person carrying on business shall get his accounts audited if total sales exceed one crore.',
      contentHash: '7'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const workingEmbedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    const vectorStore = new InMemoryVectorStore();
    await indexLegalDocument(doc.id, { embeddingService: workingEmbedder, vectorStore });

    const failingEmbedder = new MockDeterministicEmbeddingService({ dimensions: 64 });
    vi.spyOn(failingEmbedder, 'embedQuery').mockRejectedValue(new Error('429 quota exhausted'));

    const retriever = new HybridLegalRetriever({
      embeddingService: failingEmbedder,
      vectorStore,
      keywordSearch: new LocalBm25KeywordSearchService(),
    });

    const result = await retriever.search({
      query: 'Section 44AB audit of accounts',
      topK: 3,
    });

    expect(result.degraded).toBe(true);
    expect(result.degradedReasons.length).toBeGreaterThan(0);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]!.identifier).toBe('44AB');
    expect(result.candidates[0]!.scores.vectorScore).toBeNull();
    expect(result.candidates[0]!.scores.bm25Score).toBeGreaterThan(0);
  });

  it('rejects unauthenticated requests to all Phase 4 retrieval & indexing routes with 401 and allows authenticated calls', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();

    const r1 = await request(app).post(`/api/sources/${fakeId}/index`).send({});
    expect(r1.status).toBe(401);

    const r2 = await request(app).post('/api/sources/rebuild-embeddings').send({});
    expect(r2.status).toBe(401);

    const r3 = await request(app).get(`/api/sources/${fakeId}/chunks`);
    expect(r3.status).toBe(401);

    const r4 = await request(app).get('/api/sources/chunk-stats');
    expect(r4.status).toBe(401);

    const r5 = await request(app).post('/api/retrieval/search').send({ query: 'Section 194J' });
    expect(r5.status).toBe(401);

    // Authenticated end-to-end smoke check via HTTP API
    const doc = seedBaseDoc();
    const prov = saveProvision({
      provisionKey: 'ita1961:sec:80C',
      actOrRulesName: 'Income-tax Act, 1961',
      documentType: 'STATUTE',
      sourceTier: 1,
      provisionType: 'SECTION',
      identifier: '80C',
      heading: 'Deduction in respect of life insurance premia',
      hierarchyPath: ['Chapter VI-A', 'Section 80C'],
      latestDocumentId: doc._id,
    });
    saveVersion({
      provisionId: prov._id,
      versionNumber: 1,
      versionIdentifier: 'v1',
      exactText: 'Deduction allowed up to one lakh fifty thousand rupees under section 80C.',
      contentHash: '6'.repeat(64),
      validFrom: new Date('2020-04-01T00:00:00.000Z'),
      validUntil: null,
      sourceDocumentId: doc._id,
      verificationStatus: 'VERIFIED',
      parserMetadata: { parserVersion: 'v3', confidence: 'HIGH', warnings: [], manuallyEdited: false },
    });

    const agent = await seedAndLoginAgent();

    const indexRes = await agent.post(`/api/sources/${doc.id}/index`).send({});
    expect(indexRes.status).toBe(200);
    expect(indexRes.body.summary.totalChunks).toBe(1);
    expect(indexRes.body.summary.newlyEmbedded).toBe(1);

    const chunksRes = await agent.get(`/api/sources/${doc.id}/chunks`);
    expect(chunksRes.status).toBe(200);
    expect(chunksRes.body.chunks).toHaveLength(1);
    expect(chunksRes.body.chunks[0].embeddingStatus).toBe('INDEXED');

    const statsRes = await agent.get('/api/sources/chunk-stats');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.statsByDocumentId[doc.id].indexedChunks).toBe(1);

    const searchRes = await agent.post('/api/retrieval/search').send({
      query: 'Section 80C life insurance deduction',
      topK: 5,
    });
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.candidates[0].identifier).toBe('80C');
  });
});
