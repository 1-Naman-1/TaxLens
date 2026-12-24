import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { IngestionJob, type IngestionJobDoc } from '../src/models/IngestionJob.js';
import { LegalDocument, type LegalDocumentDoc } from '../src/models/LegalDocument.js';
import { Provision, type ProvisionDoc } from '../src/models/Provision.js';
import { ProvisionVersion, type ProvisionVersionDoc } from '../src/models/ProvisionVersion.js';
import { User, type UserDocument } from '../src/models/User.js';
import { parseLegalDocumentStructure } from '../src/services/parsing/index.js';
import { resolveProvisionVersionForDate } from '../src/services/versioning/index.js';

describe('TaxLens Phase 3 Legal Structure Parsing, Historical Versioning, and Diff APIs', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let tempStorageDir: string;
  let app: ReturnType<typeof createApp>;
  let userStore: Map<string, UserDocument>;
  let docStore: Map<string, LegalDocumentDoc>;
  let jobStore: Map<string, IngestionJobDoc>;
  let provisionStore: Map<string, ProvisionDoc>;
  let versionStore: Map<string, ProvisionVersionDoc>;

  function makeQueryResult<T>(items: T[], defaultSort?: (a: T, b: T) => number) {
    let current = [...items];
    if (defaultSort) {
      current.sort(defaultSort);
    }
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

  function matchesFilter(doc: Record<string, unknown>, filter: Record<string, unknown>): boolean {
    for (const [key, val] of Object.entries(filter)) {
      if (key === '$or' && Array.isArray(val)) {
        const ok = (val as Array<Record<string, unknown>>).some((sub) => matchesFilter(doc, sub));
        if (!ok) return false;
        continue;
      }
      if (key === '$and' && Array.isArray(val)) {
        const ok = (val as Array<Record<string, unknown>>).every((sub) => matchesFilter(doc, sub));
        if (!ok) return false;
        continue;
      }
      const docVal = doc[key];
      if (val && typeof val === 'object' && '$in' in val && Array.isArray((val as { $in: unknown[] }).$in)) {
        const set = new Set((val as { $in: unknown[] }).$in.map((x) => String(x)));
        if (!set.has(String(docVal))) return false;
        continue;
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
    user.save = vi.fn(async () => {
      user.updatedAt = new Date();
      userStore.set(user.id, user);
      return user;
    }) as unknown as UserDocument['save'];
    userStore.set(user.id, user);

    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(loginRes.status).toBe(200);
    return agent;
  }

  beforeAll(async () => {
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taxlens-phase3-test-'));
    process.env.PORT = '4000';
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = 'mongodb://localhost:27017/taxlens-test';
    process.env.JWT_SECRET = 'test-secret-key-at-least-32-characters-long!!';
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.COOKIE_SECURE = 'false';
    process.env.COOKIE_SAME_SITE = 'lax';
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = tempStorageDir;
    process.env.MAX_INGEST_FILE_SIZE_MB = '25';
    resetEnvCache();
    app = createApp();
  });

  afterAll(async () => {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    userStore = new Map();
    docStore = new Map();
    jobStore = new Map();
    provisionStore = new Map();
    versionStore = new Map();

    vi.spyOn(User, 'findOne').mockImplementation(((query: { email?: string }) => {
      const targetEmail = query?.email?.toLowerCase().trim();
      const matched = Array.from(userStore.values()).find((u) => u.email === targetEmail) ?? null;
      return {
        select: vi.fn(async () => matched),
      } as unknown as ReturnType<typeof User.findOne>;
    }) as typeof User.findOne);

    vi.spyOn(User, 'findById').mockImplementation((async (id: string) => {
      return userStore.get(String(id)) ?? null;
    }) as unknown as typeof User.findById);

    vi.spyOn(LegalDocument, 'findOne').mockImplementation(((query: Record<string, unknown>) => {
      const matched =
        Array.from(docStore.values()).find((doc) =>
          matchesFilter(doc as unknown as Record<string, unknown>, query)
        ) ?? null;
      return makeSingleQueryResult(matched) as unknown as ReturnType<typeof LegalDocument.findOne>;
    }) as typeof LegalDocument.findOne);

    vi.spyOn(LegalDocument, 'findById').mockImplementation(((id: string) => {
      return makeSingleQueryResult(docStore.get(String(id)) ?? null) as unknown as ReturnType<
        typeof LegalDocument.findById
      >;
    }) as typeof LegalDocument.findById);

    vi.spyOn(LegalDocument, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      const items = Array.from(docStore.values()).filter((doc) =>
        matchesFilter(doc as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(items) as unknown as ReturnType<typeof LegalDocument.find>;
    }) as typeof LegalDocument.find);

    vi.spyOn(LegalDocument.prototype, 'save').mockImplementation(function (this: LegalDocumentDoc) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      docStore.set(this.id ?? String(this._id), this);
      return Promise.resolve(this);
    });

    vi.spyOn(IngestionJob, 'create').mockImplementation((async (data: Record<string, unknown>) => {
      const job = new IngestionJob({ ...data, createdAt: new Date(), updatedAt: new Date() });
      jobStore.set(job.id, job);
      return job;
    }) as unknown as typeof IngestionJob.create);

    vi.spyOn(IngestionJob.prototype, 'save').mockImplementation(function (this: IngestionJobDoc) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      jobStore.set(this.id ?? String(this._id), this);
      return Promise.resolve(this);
    });

    vi.spyOn(IngestionJob, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      const items = Array.from(jobStore.values()).filter((job) =>
        matchesFilter(job as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(items) as unknown as ReturnType<typeof IngestionJob.find>;
    }) as typeof IngestionJob.find);

    vi.spyOn(IngestionJob, 'countDocuments').mockImplementation((async (filter: Record<string, unknown> = {}) => {
      return Array.from(jobStore.values()).filter((job) =>
        matchesFilter(job as unknown as Record<string, unknown>, filter)
      ).length;
    }) as unknown as typeof IngestionJob.countDocuments);

    // Provision mocks
    vi.spyOn(Provision, 'findOne').mockImplementation(((query: Record<string, unknown>) => {
      const matched =
        Array.from(provisionStore.values()).find((p) =>
          matchesFilter(p as unknown as Record<string, unknown>, query)
        ) ?? null;
      return makeSingleQueryResult(matched) as unknown as ReturnType<typeof Provision.findOne>;
    }) as typeof Provision.findOne);

    vi.spyOn(Provision, 'findById').mockImplementation(((id: string) => {
      return makeSingleQueryResult(provisionStore.get(String(id)) ?? null) as unknown as ReturnType<
        typeof Provision.findById
      >;
    }) as typeof Provision.findById);

    vi.spyOn(Provision, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      const items = Array.from(provisionStore.values()).filter((p) =>
        matchesFilter(p as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(items) as unknown as ReturnType<typeof Provision.find>;
    }) as typeof Provision.find);

    vi.spyOn(Provision.prototype, 'save').mockImplementation(async function (this: ProvisionDoc) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      await this.validate();
      provisionStore.set(this.id ?? String(this._id), this);
      return this;
    });

    // ProvisionVersion mocks
    vi.spyOn(ProvisionVersion, 'findOne').mockImplementation(((query: Record<string, unknown>) => {
      const matched =
        Array.from(versionStore.values()).find((v) =>
          matchesFilter(v as unknown as Record<string, unknown>, query)
        ) ?? null;
      return makeSingleQueryResult(matched) as unknown as ReturnType<typeof ProvisionVersion.findOne>;
    }) as typeof ProvisionVersion.findOne);

    vi.spyOn(ProvisionVersion, 'findById').mockImplementation(((id: string) => {
      return makeSingleQueryResult(versionStore.get(String(id)) ?? null) as unknown as ReturnType<
        typeof ProvisionVersion.findById
      >;
    }) as typeof ProvisionVersion.findById);

    vi.spyOn(ProvisionVersion, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      const items = Array.from(versionStore.values()).filter((v) =>
        matchesFilter(v as unknown as Record<string, unknown>, filter)
      );
      return makeQueryResult(items) as unknown as ReturnType<typeof ProvisionVersion.find>;
    }) as typeof ProvisionVersion.find);

    vi.spyOn(ProvisionVersion.prototype, 'save').mockImplementation(async function (
      this: ProvisionVersionDoc
    ) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      await this.validate();
      versionStore.set(this.id ?? String(this._id), this);
      return this;
    });
  });

  it('parses realistic Indian statutory text preserving Chapter -> Section -> Sub-section -> Clause -> Proviso -> Explanation hierarchy and unverified cross-references', () => {
    const sampleActText = [
      'CHAPTER XVII-B',
      'DEDUCTION AT SOURCE',
      '',
      '194J. Fees for professional or technical services.—(1) Any person, not being an individual or a Hindu undivided family, who is responsible for paying to a resident any sum by way of—',
      '(a) fees for professional services, or',
      '(b) fees for technical services,',
      'shall, at the time of credit of such sum to the account of the payee or at the time of payment thereof in cash or by issue of a cheque or draft or by any other mode, whichever is earlier, deduct an amount equal to ten per cent of such sum as income-tax on income comprised therein:',
      'Provided that no deduction shall be made under this section where the aggregate of the amounts of such sums credited or paid during the financial year does not exceed thirty thousand rupees.',
      'Explanation.—For the purposes of this section, reference may also be made to section 194C and rule 37BB.',
      '(2) Nothing contained in sub-section (1) shall apply to any sum paid by an individual exclusively for personal purposes.',
    ].join('\n');

    const parsed = parseLegalDocumentStructure({
      documentType: 'STATUTE',
      sourceTier: 1,
      title: 'Income-tax Act, 1961 (Chapter XVII-B Extract)',
      actOrRulesName: 'Income-tax Act, 1961',
      contentHash: 'abcdef1234567890',
      extractedText: [{ pageNumber: 1, text: sampleActText }],
    });

    expect(parsed.overallConfidence).toBe('HIGH');
    const keys = parsed.provisions.map((p) => p.provisionKey);
    expect(keys).toContain('ITA_1961::CH_XVII_B');
    expect(keys).toContain('ITA_1961::SEC_194J');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_1');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_1::CLAUSE_a');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_1::CLAUSE_b');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_1::PROVISO_1');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_1::EXPL_1');
    expect(keys).toContain('ITA_1961::SEC_194J::SUBSEC_2');

    const sec194j = parsed.provisions.find((p) => p.provisionKey === 'ITA_1961::SEC_194J')!;
    expect(sec194j.parentProvisionKey).toBe('ITA_1961::CH_XVII_B');
    expect(sec194j.heading).toBe('Fees for professional or technical services');
    expect(sec194j.hierarchyPath).toEqual([
      'Income-tax Act, 1961',
      'Chapter XVII-B — DEDUCTION AT SOURCE',
      'Section 194J',
    ]);
    expect(sec194j.exactText).toContain('ten per cent');
    expect(sec194j.exactText).toContain('Provided that no deduction');

    const expl = parsed.provisions.find((p) => p.provisionKey === 'ITA_1961::SEC_194J::SUBSEC_1::EXPL_1')!;
    expect(expl.relatedProvisionRefs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetIdentifier: 'Section 194C',
          relationType: 'CROSS_REFERENCE',
          verified: false,
        }),
        expect.objectContaining({
          targetIdentifier: 'Rule 37BB',
          relationType: 'CROSS_REFERENCE',
          verified: false,
        }),
      ])
    );
  });

  it('preserves lower sourceTier for Circulars and degrades gracefully with LOW confidence on unstructured text', () => {
    const circularParsed = parseLegalDocumentStructure({
      documentType: 'NOTIFICATION_CIRCULAR',
      sourceTier: 3,
      title: 'CBDT Circular No. 12/2022',
      actOrRulesName: 'CBDT Circular No. 12/2022',
      contentHash: '9988776655443322',
      extractedText: [
        {
          pageNumber: 1,
          text: '1. Clarifications regarding TDS under section 194R.\n2. Guidelines for valuation of perquisites.',
        },
      ],
    });
    expect(circularParsed.provisions.length).toBe(2);
    expect(circularParsed.provisions[0]?.sourceTier).toBe(3);
    expect(circularParsed.provisions[0]?.provisionType).toBe('CIRCULAR_ITEM');
    expect(circularParsed.provisions[0]?.provisionKey).toBe('CIRCULAR::9988776655::PARA_1');

    const unstructuredParsed = parseLegalDocumentStructure({
      documentType: 'STATUTE',
      sourceTier: 1,
      title: 'Unstructured Gazette Notice',
      actOrRulesName: 'Income-tax Act, 1961',
      contentHash: '1122334455667788',
      extractedText: [
        {
          pageNumber: 1,
          text: 'This PDF text extraction contains prose without standard section numbering headers.',
        },
      ],
    });
    expect(unstructuredParsed.overallConfidence).toBe('LOW');
    expect(unstructuredParsed.warnings.length).toBeGreaterThan(0);
    expect(unstructuredParsed.provisions.length).toBe(1);
    expect(unstructuredParsed.provisions[0]?.provisionType).toBe('OTHER');
    expect(unstructuredParsed.provisions[0]?.confidence).toBe('LOW');
  });

  it('preserves v1 immutably when an amended v2 is parsed, enforces idempotency, supports point-in-time at-date resolution, and computes accurate diffs', async () => {
    const agent = await seedAndLoginAgent();

    const v1Html = Buffer.from(
      `<html><body><main>
        <h1>CHAPTER XVII-B</h1>
        <p>194J. Fees for professional or technical services.—(1) Any person shall deduct an amount equal to ten per cent of such sum as income-tax.</p>
        <p>Provided that no deduction shall be made where aggregate sum does not exceed thirty thousand rupees.</p>
      </main></body></html>`,
      'utf8'
    );

    // 1. Ingest v1 document (effectiveFrom = 2020-04-01, publicationDate = 2020-03-27)
    const uploadV1 = await agent
      .post('/api/sources/upload')
      .field('title', 'Income-tax Act 1961 Sec 194J (FY 2020-21)')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Parliament of India')
      .field('actOrRulesName', 'Income-tax Act, 1961')
      .field('officialUrl', 'https://www.indiacode.nic.in/ita1961-v1')
      .field('publicationDate', '2020-03-27')
      .field('effectiveFrom', '2020-04-01')
      .attach('file', v1Html, { filename: '194j-v1.html', contentType: 'text/html' });
    expect(uploadV1.status).toBe(201);
    const docV1Id = uploadV1.body.document.id as string;

    // 2. Parse v1
    const parseV1 = await agent.post(`/api/sources/${docV1Id}/parse`).send({});
    expect(parseV1.status).toBe(200);
    expect(parseV1.body.summary.provisionsCreated).toBeGreaterThanOrEqual(3);
    expect(parseV1.body.summary.versionsCreated).toBeGreaterThanOrEqual(3);

    // 3. Idempotency: re-parsing the exact same document creates 0 new versions
    const parseV1Again = await agent.post(`/api/sources/${docV1Id}/parse`).send({});
    expect(parseV1Again.status).toBe(200);
    expect(parseV1Again.body.summary.provisionsCreated).toBe(0);
    expect(parseV1Again.body.summary.versionsCreated).toBe(0);
    expect(parseV1Again.body.summary.unchangedSkipped).toBe(parseV1.body.summary.versionsCreated);

    // Locate Section 194J provision
    const listRes = await agent.get('/api/provisions?identifier=194J&provisionType=SECTION');
    expect(listRes.status).toBe(200);
    expect(listRes.body.provisions.length).toBe(1);
    const sec194jId = listRes.body.provisions[0].id as string;

    // 4. Ingest amended v2 document (e.g., 2% rate for technical services, w.e.f. 2023-04-01)
    const v2Html = Buffer.from(
      `<html><body><main>
        <h1>CHAPTER XVII-B</h1>
        <p>194J. Fees for professional or technical services.—(1) Any person shall deduct an amount equal to two per cent of such sum as income-tax for technical services.</p>
        <p>Provided that no deduction shall be made where aggregate sum does not exceed thirty thousand rupees.</p>
      </main></body></html>`,
      'utf8'
    );
    const uploadV2 = await agent
      .post('/api/sources/upload')
      .field('title', 'Income-tax Act 1961 Sec 194J (As amended by Finance Act, 2023)')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Parliament of India')
      .field('actOrRulesName', 'Income-tax Act, 1961')
      .field('officialUrl', 'https://www.indiacode.nic.in/ita1961-v2')
      .field('amendmentInfo', 'Finance Act, 2023')
      .attach('file', v2Html, { filename: '194j-v2.html', contentType: 'text/html' });
    expect(uploadV2.status).toBe(201);
    const docV2Id = uploadV2.body.document.id as string;

    // Parse v2 with explicit validFrom + closePriorVersion: true
    const parseV2 = await agent.post(`/api/sources/${docV2Id}/parse`).send({
      validFrom: '2023-04-01',
      versionIdentifier: 'FA-2023-w.e.f-2023-04-01',
      closePriorVersion: true,
      amendmentSourceRef: {
        amendmentActOrNotification: 'Finance Act, 2023',
        officialUrl: 'https://egazette.gov.in/finance-act-2023.pdf',
      },
    });
    expect(parseV2.status).toBe(200);
    // Chapter and Proviso text did not change, so only Section 194J and Sub-section 194J(1) got v2!
    expect(parseV2.body.summary.versionsCreated).toBe(2);
    expect(parseV2.body.summary.unchangedSkipped).toBe(2);

    // 5. Inspect Provision Detail: both v1 and v2 preserved, v1 NOT overwritten
    const detailRes = await agent.get(`/api/provisions/${sec194jId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.versions.length).toBe(2);

    const v2Record = detailRes.body.versions[0]; // newest first
    const v1Record = detailRes.body.versions[1];
    expect(v2Record.versionNumber).toBe(2);
    expect(v2Record.versionIdentifier).toBe('FA-2023-w.e.f-2023-04-01');
    expect(v2Record.exactText).toContain('two per cent of such sum as income-tax for technical services');

    expect(v1Record.versionNumber).toBe(1);
    expect(v1Record.exactText).not.toContain('two per cent');
    expect(v1Record.exactText).toContain('ten per cent of such sum');
    expect(v1Record.validFrom.slice(0, 10)).toBe('2020-04-01');
    expect(v1Record.validUntil.slice(0, 10)).toBe('2023-03-31');

    // 6. Historical point-in-time lookup: earlier date MUST return v1, not v2
    const atEarlyDate = await agent.get(`/api/provisions/${sec194jId}/at-date?date=2021-06-15`);
    expect(atEarlyDate.status).toBe(200);
    expect(atEarlyDate.body.resolution.status).toBe('RESOLVED');
    expect(atEarlyDate.body.resolution.resolvedVersion.id).toBe(v1Record.id);
    expect(atEarlyDate.body.resolution.resolvedVersion.versionNumber).toBe(1);

    const atLaterDate = await agent.get(`/api/provisions/${sec194jId}/at-date?date=2024-06-15`);
    expect(atLaterDate.status).toBe(200);
    expect(atLaterDate.body.resolution.status).toBe('RESOLVED');
    expect(atLaterDate.body.resolution.resolvedVersion.id).toBe(v2Record.id);
    expect(atLaterDate.body.resolution.resolvedVersion.versionNumber).toBe(2);

    // 7. Amendment Diff API
    const compareRes = await agent.get(
      `/api/provisions/${sec194jId}/compare?v1=${v1Record.id}&v2=${v2Record.id}`
    );
    expect(compareRes.status).toBe(200);
    const cmp = compareRes.body.comparison;
    expect(cmp.stats.hasTextChanges).toBe(true);
    expect(cmp.stats.addedParts).toBeGreaterThan(0);
    expect(cmp.wordDiff.some((h: { type: string; value: string }) => h.type === 'added' && h.value.includes('two'))).toBe(true);
    expect(cmp.wordDiff.some((h: { type: string; value: string }) => h.type === 'removed' && h.value.includes('ten'))).toBe(true);
    expect(cmp.baseVersion.sourceDocument.officialUrl).toBe('https://www.indiacode.nic.in/ita1961-v1');
    expect(cmp.targetVersion.version.amendmentSourceRef.amendmentActOrNotification).toBe('Finance Act, 2023');
    expect(cmp.legalApplicabilityCaveat).toContain('Textual comparison only');
    // Since verificationStatus is UNVERIFIED, completenessWarnings must surface
    expect(cmp.completenessWarnings.length).toBeGreaterThan(0);
  });

  it('returns UNRESOLVED on at-date when dates are null/unknown and supports manual append + metadata correction', async () => {
    const agent = await seedAndLoginAgent();

    const html = Buffer.from(
      `<html><body><main>
        <p>44AB. Audit of accounts.—Every person carrying on business shall get his accounts audited.</p>
      </main></body></html>`,
      'utf8'
    );

    // Upload WITHOUT effectiveFrom/commencementDate (only publicationDate, which MUST NOT become validFrom)
    const uploadRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Section 44AB (No Effective Date)')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Parliament of India')
      .field('actOrRulesName', 'Income-tax Act, 1961')
      .field('publicationDate', '2024-02-01')
      .attach('file', html, { filename: '44ab.html', contentType: 'text/html' });
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.document.id as string;

    const parseRes = await agent.post(`/api/sources/${docId}/parse`).send({});
    expect(parseRes.status).toBe(200);

    const listRes = await agent.get('/api/provisions?identifier=44AB');
    const provId = listRes.body.provisions[0].id as string;

    const detailBefore = await agent.get(`/api/provisions/${provId}`);
    const v1 = detailBefore.body.versions[0];
    expect(v1.validFrom).toBeNull();
    expect(v1.validUntil).toBeNull();

    // Point-in-time query with unknown dates MUST return UNRESOLVED (never guess)
    const atDateRes = await agent.get(`/api/provisions/${provId}/at-date?date=2024-05-01`);
    expect(atDateRes.status).toBe(200);
    expect(atDateRes.body.resolution.status).toBe('UNRESOLVED');
    expect(atDateRes.body.resolution.resolvedVersion).toBeNull();

    // Controlled manual append of v2
    const manualV2 = await agent.post(`/api/provisions/${provId}/versions`).send({
      exactText:
        '44AB. Audit of accounts.—Every person carrying on business shall get his accounts audited if turnover exceeds one crore rupees.',
      sourceDocumentId: docId,
      versionIdentifier: 'v2-manual-unverified',
      validFrom: null,
    });
    expect(manualV2.status).toBe(201);
    expect(manualV2.body.version.versionNumber).toBe(2);
    expect(manualV2.body.version.validFrom).toBeNull();

    // Compare v1 vs v2 includes completenessWarnings for null validFrom
    const cmpRes = await agent.get(
      `/api/provisions/${provId}/compare?v1=${v1.id}&v2=${manualV2.body.version.id}`
    );
    expect(cmpRes.status).toBe(200);
    expect(
      cmpRes.body.comparison.completenessWarnings.some((w: string) => w.includes('validFrom'))
    ).toBe(true);

    // Controlled PATCH metadata correction
    const patchRes = await agent
      .patch(`/api/provisions/${provId}/versions/${v1.id}`)
      .send({
        validFrom: '2020-04-01',
        verificationStatus: 'VERIFIED',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.version.parserMetadata.manuallyEdited).toBe(true);
    expect(patchRes.body.version.sourceDocumentId).toBe(docId);
    expect(patchRes.body.version.verificationStatus).toBe('VERIFIED');
  });

  it('pure resolver returns AMBIGUOUS when two versions have overlapping date windows', () => {
    const baseVersion = {
      provisionId: 'p1',
      exactText: 'text',
      contentHash: 'h1',
      applicablePeriods: {},
      amendmentSourceRef: null,
      sourceDocumentId: 'd1',
      pageRange: null,
      verificationStatus: 'VERIFIED' as const,
      parserMetadata: {
        parserVersion: 'v1',
        confidence: 'HIGH' as const,
        warnings: [],
        manuallyEdited: false,
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const result = resolveProvisionVersionForDate(
      [
        {
          ...baseVersion,
          id: 'ver1',
          versionNumber: 1,
          versionIdentifier: 'v1',
          validFrom: new Date('2020-04-01T00:00:00.000Z'),
          validUntil: null,
        },
        {
          ...baseVersion,
          id: 'ver2',
          versionNumber: 2,
          versionIdentifier: 'v2',
          validFrom: new Date('2023-04-01T00:00:00.000Z'),
          validUntil: null,
        },
      ],
      '2024-06-01'
    );

    expect(result.status).toBe('AMBIGUOUS');
    expect(result.resolvedVersion).toBeNull();
    expect(result.candidateVersions.length).toBe(2);
  });

  it('rejects all unauthenticated /api/provisions/* and /api/sources/:id/parse requests with 401', async () => {
    const fakeId = new mongoose.Types.ObjectId().toString();
    const fakeV1 = new mongoose.Types.ObjectId().toString();
    const fakeV2 = new mongoose.Types.ObjectId().toString();

    const requests = [
      request(app).post(`/api/sources/${fakeId}/parse`).send({}),
      request(app).get('/api/provisions'),
      request(app).get(`/api/provisions/${fakeId}`),
      request(app).get(`/api/provisions/${fakeId}/at-date?date=2024-04-01`),
      request(app).post(`/api/provisions/${fakeId}/versions`).send({}),
      request(app).patch(`/api/provisions/${fakeId}/versions/${fakeV1}`).send({}),
      request(app).get(`/api/provisions/${fakeId}/compare?v1=${fakeV1}&v2=${fakeV2}`),
    ];

    const responses = await Promise.all(requests);
    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });
});
