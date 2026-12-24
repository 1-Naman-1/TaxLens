import crypto from 'node:crypto';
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
import { User, type UserDocument } from '../src/models/User.js';
import {
  DocumentExtractionService,
  IngestionPipeline,
  computeSha256,
  fetchOfficialSource,
  validateOfficialUrl,
} from '../src/services/ingestion/index.js';
import {
  LocalStorageAdapter,
  R2StorageAdapter,
  SupabaseStorageAdapter,
  buildImmutableStorageKey,
} from '../src/services/storage/index.js';

/**
 * Generates a minimal valid PDF 1.4 buffer containing optional text lines on page 1.
 * Used to test real PDF.js extraction without committing binary fixtures.
 */
function buildMinimalPdfBuffer(lines: string[]): Buffer {
  const escapedLines = lines.map((line) =>
    line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  );
  const streamCommands =
    escapedLines.length > 0
      ? [
          'BT',
          '/F1 12 Tf',
          '50 750 Td',
          ...escapedLines.map((l, idx) => (idx === 0 ? `(${l}) Tj` : `0 -18 Td (${l}) Tj`)),
          'ET',
        ].join('\n')
      : '';

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamCommands, 'ascii')} >>\nstream\n${streamCommands}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    const off = String(offsets[i]).padStart(10, '0');
    pdf += `${off} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

describe('TaxLens Phase 2 Ingestion Pipeline, Storage, and Corpus APIs', () => {
  const TEST_EMAIL = 'ca.article@taxlens.in';
  const TEST_PASSWORD = 'StrongTestPassword!2026';

  let tempStorageDir: string;
  let app: ReturnType<typeof createApp>;
  let userStore: Map<string, UserDocument>;
  let docStore: Map<string, LegalDocumentDoc>;
  let jobStore: Map<string, IngestionJobDoc>;

  function attachDocSave(doc: LegalDocumentDoc): LegalDocumentDoc {
    doc.save = vi.fn(async () => {
      if (!doc.createdAt) doc.createdAt = new Date();
      doc.updatedAt = new Date();
      await doc.validate();
      docStore.set(doc.id ?? String(doc._id), doc);
      return doc;
    }) as unknown as LegalDocumentDoc['save'];
    return doc;
  }

  function attachJobSave(job: IngestionJobDoc): IngestionJobDoc {
    job.save = vi.fn(async () => {
      if (!job.createdAt) job.createdAt = new Date();
      job.updatedAt = new Date();
      jobStore.set(job.id ?? String(job._id), job);
      return job;
    }) as unknown as IngestionJobDoc['save'];
    return job;
  }

  function makeQueryResult<T>(items: T[]) {
    const result = {
      select: vi.fn(() => result),
      sort: vi.fn(() => result),
      limit: vi.fn((n: number) => items.slice(0, n)),
      then: (resolve: (val: T[]) => void, reject?: (err: unknown) => void) =>
        Promise.resolve(items).then(resolve, reject),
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
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'taxlens-storage-test-'));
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
    userStore = new Map();
    docStore = new Map();
    jobStore = new Map();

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
      const docs = Array.from(docStore.values());
      const matched =
        docs.find((doc) => {
          if (Array.isArray(query.$or)) {
            return (query.$or as Array<Record<string, unknown>>).some((cond) => {
              if (cond.contentHash && doc.contentHash === cond.contentHash) return true;
              if (cond.officialUrl && doc.officialUrl === cond.officialUrl) return true;
              return false;
            });
          }
          if (query.contentHash && doc.contentHash === query.contentHash) return true;
          if (query.officialUrl && doc.officialUrl === query.officialUrl) return true;
          return false;
        }) ?? null;
      return makeSingleQueryResult(matched) as unknown as ReturnType<typeof LegalDocument.findOne>;
    }) as typeof LegalDocument.findOne);

    vi.spyOn(LegalDocument, 'findById').mockImplementation(((id: string) => {
      const matched = docStore.get(String(id)) ?? null;
      return makeSingleQueryResult(matched) as unknown as ReturnType<typeof LegalDocument.findById>;
    }) as typeof LegalDocument.findById);

    vi.spyOn(LegalDocument, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      let items = Array.from(docStore.values());
      if (filter.documentType) items = items.filter((d) => d.documentType === filter.documentType);
      if (filter.extractionStatus) {
        items = items.filter((d) => d.extractionStatus === filter.extractionStatus);
      }
      if (filter.verificationStatus) {
        items = items.filter((d) => d.verificationStatus === filter.verificationStatus);
      }
      if (Array.isArray(filter.$or)) {
        items = items.filter((d) =>
          (filter.$or as Array<Record<string, RegExp>>).some((cond) => {
            if (cond.title) return cond.title.test(d.title);
            if (cond.actOrRulesName && d.actOrRulesName) return cond.actOrRulesName.test(d.actOrRulesName);
            if (cond.issuingAuthority) return cond.issuingAuthority.test(d.issuingAuthority);
            return false;
          })
        );
      }
      return makeQueryResult(items) as unknown as ReturnType<typeof LegalDocument.find>;
    }) as typeof LegalDocument.find);

    vi.spyOn(IngestionJob, 'create').mockImplementation((async (data: Record<string, unknown>) => {
      const job = new IngestionJob({
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      attachJobSave(job);
      jobStore.set(job.id, job);
      return job;
    }) as unknown as typeof IngestionJob.create);

    vi.spyOn(IngestionJob, 'find').mockImplementation(((filter: Record<string, unknown> = {}) => {
      let items = Array.from(jobStore.values());
      if (filter.status) items = items.filter((j) => j.status === filter.status);
      if (filter.legalDocumentId) {
        items = items.filter((j) => String(j.legalDocumentId) === String(filter.legalDocumentId));
      }
      items.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return makeQueryResult(items) as unknown as ReturnType<typeof IngestionJob.find>;
    }) as typeof IngestionJob.find);

    vi.spyOn(IngestionJob, 'countDocuments').mockImplementation((async (filter: Record<string, unknown> = {}) => {
      let items = Array.from(jobStore.values());
      if (filter.status) items = items.filter((j) => j.status === filter.status);
      return items.length;
    }) as unknown as typeof IngestionJob.countDocuments);

    // Ensure any newly instantiated LegalDocument in pipeline attaches mocked save
    vi.spyOn(LegalDocument.prototype, 'save').mockImplementation(function (this: LegalDocumentDoc) {
      if (!this.createdAt) this.createdAt = new Date();
      this.updatedAt = new Date();
      const id = this.id ?? String(this._id);
      docStore.set(id, this);
      return Promise.resolve(this);
    });
  });

  it('computes SHA-256 deterministically and produces SKIPPED_UNCHANGED on identical re-upload', async () => {
    const htmlBuffer = Buffer.from(
      '<html><body><main><h1>Section 44AB</h1><p>Audit of accounts of certain persons carrying on business or profession.</p></main></body></html>',
      'utf8'
    );
    const expectedHash = crypto.createHash('sha256').update(htmlBuffer).digest('hex');
    expect(computeSha256(htmlBuffer)).toBe(expectedHash);

    const agent = await seedAndLoginAgent();

    const firstRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Section 44AB Extract')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Parliament of India')
      .field('actOrRulesName', 'Income-tax Act, 1961')
      .attach('file', htmlBuffer, { filename: 'sec-44ab.html', contentType: 'text/html' });

    expect(firstRes.status).toBe(201);
    expect(firstRes.body.outcome).toBe('CREATED');
    expect(firstRes.body.document.contentHash).toBe(expectedHash);
    expect(firstRes.body.document.sourceTier).toBe(1);
    expect(firstRes.body.document.extractionStatus).toBe('EXTRACTED');
    expect(firstRes.body.document.verificationStatus).toBe('UNVERIFIED');

    // Identical re-upload must skip duplicate record/file and emit SKIPPED_UNCHANGED
    const secondRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Section 44AB Extract')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Parliament of India')
      .attach('file', htmlBuffer, { filename: 'sec-44ab.html', contentType: 'text/html' });

    expect(secondRes.status).toBe(200);
    expect(secondRes.body.outcome).toBe('SKIPPED_UNCHANGED');
    expect(secondRes.body.job.status).toBe('SKIPPED_UNCHANGED');
    expect(docStore.size).toBe(1);
    expect(jobStore.size).toBe(2);
  });

  it('preserves prior raw file immutably and marks verificationStatus NEEDS_REVIEW when content hash changes', async () => {
    const agent = await seedAndLoginAgent();

    const v1Bytes = Buffer.from(
      '<html><body><h1>CBDT Circular No. 1</h1><p>Initial guidance text on TDS compliance for FY 2025-26.</p></body></html>',
      'utf8'
    );
    const v2Bytes = Buffer.from(
      '<html><body><h1>CBDT Circular No. 1 (Corrigendum)</h1><p>Updated guidance text with amended effective threshold.</p></body></html>',
      'utf8'
    );

    const createRes = await agent
      .post('/api/sources/upload')
      .field('title', 'CBDT Circular No. 1')
      .field('documentType', 'NOTIFICATION_CIRCULAR')
      .field('issuingAuthority', 'CBDT')
      .attach('file', v1Bytes, { filename: 'circular-1.html', contentType: 'text/html' });

    expect(createRes.status).toBe(201);
    const docId = createRes.body.document.id as string;
    const oldStorageKey = createRes.body.document.storageRef.key as string;
    const oldHash = createRes.body.document.contentHash as string;

    // Manually mark VERIFIED first so we verify hash change resets it to NEEDS_REVIEW
    const reviewRes = await agent
      .patch(`/api/sources/${docId}/review`)
      .send({ verificationStatus: 'VERIFIED' });
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.document.verificationStatus).toBe('VERIFIED');
    expect(reviewRes.body.document.lastVerifiedAt).toBeTruthy();

    // Re-ingest with modified bytes
    const reingestRes = await agent
      .post(`/api/sources/${docId}/reingest`)
      .attach('file', v2Bytes, { filename: 'circular-1.html', contentType: 'text/html' });

    expect(reingestRes.status).toBe(200);
    expect(reingestRes.body.outcome).toBe('UPDATED_NEW_HASH');
    expect(reingestRes.body.document.contentHash).not.toBe(oldHash);
    expect(reingestRes.body.document.verificationStatus).toBe('NEEDS_REVIEW');
    expect(reingestRes.body.document.lastVerifiedAt).toBeNull();
    expect(reingestRes.body.job.previousContentHash).toBe(oldHash);

    const newStorageKey = reingestRes.body.document.storageRef.key as string;
    expect(newStorageKey).not.toBe(oldStorageKey);

    // Both old and new raw files must exist untouched in local immutable storage
    const storage = new LocalStorageAdapter(tempStorageDir);
    expect(await storage.exists(oldStorageKey)).toBe(true);
    expect(await storage.exists(newStorageKey)).toBe(true);
    expect((await storage.getObject(oldStorageKey)).toString('utf8')).toBe(v1Bytes.toString('utf8'));
    expect((await storage.getObject(newStorageKey)).toString('utf8')).toBe(v2Bytes.toString('utf8'));
  });

  it('never copies publicationDate to commencementDate or effectiveFrom; unknown dates remain null', async () => {
    const agent = await seedAndLoginAgent();
    const pdfBytes = buildMinimalPdfBuffer([
      'THE INCOME-TAX ACT, 2025',
      'Section 1. Short title, extent and commencement.',
    ]);

    const res = await agent
      .post('/api/sources/upload')
      .field('title', 'Finance Bill / Notification with Publication Date Only')
      .field('documentType', 'NOTIFICATION_CIRCULAR')
      .field('issuingAuthority', 'CBDT')
      .field('publicationDate', '2026-02-01')
      .attach('file', pdfBytes, { filename: 'pub-only.pdf', contentType: 'application/pdf' });

    expect(res.status).toBe(201);
    expect(res.body.document.publicationDate).toBe('2026-02-01T00:00:00.000Z');
    expect(res.body.document.commencementDate).toBeNull();
    expect(res.body.document.effectiveFrom).toBeNull();
    expect(res.body.document.effectiveUntil).toBeNull();
    expect(res.body.document.extractionStatus).toBe('EXTRACTED');
    expect(res.body.document.extractionSummary.pageCount).toBe(1);
    expect(res.body.document.extractionSummary.charCount).toBeGreaterThan(20);
  });

  it('marks empty/unextractable PDFs as NEEDS_REVIEW (never EXTRACTED) and rejects invalid file types', async () => {
    const agent = await seedAndLoginAgent();

    // Blank scanned-like PDF (valid PDF structure with zero extractable text)
    const emptyTextPdf = buildMinimalPdfBuffer([]);
    const blankRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Scanned Gazette PDF')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'Ministry of Law and Justice')
      .attach('file', emptyTextPdf, { filename: 'scanned.pdf', contentType: 'application/pdf' });

    expect(blankRes.status).toBe(200);
    expect(blankRes.body.outcome).toBe('NEEDS_REVIEW');
    expect(blankRes.body.document.extractionStatus).toBe('NEEDS_REVIEW');
    expect(blankRes.body.job.status).toBe('NEEDS_REVIEW');
    expect(blankRes.body.document.extractionSummary.warnings.length).toBeGreaterThan(0);

    // Unsupported extension (.txt)
    const badExtRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Unsupported Text File')
      .field('documentType', 'FAQ_EXPLANATORY')
      .field('issuingAuthority', 'CBDT')
      .attach('file', Buffer.from('plain text'), { filename: 'notes.txt', contentType: 'text/plain' });

    expect(badExtRes.status).toBe(415);
    expect(badExtRes.body.error?.code).toBe('UNSUPPORTED_FILE_TYPE');

    // Spoofed .pdf without %PDF- header
    const spoofedPdfRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Spoofed PDF')
      .field('documentType', 'STATUTE')
      .field('issuingAuthority', 'CBDT')
      .attach('file', Buffer.from('not-actually-a-pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });

    expect(spoofedPdfRes.status).toBe(400);
    expect(spoofedPdfRes.body.error?.code).toBe('INVALID_PDF_FILE');
  });

  it('blocks non-official domains, non-HTTP schemes, private/localhost SSRF URLs, and unsafe redirects', async () => {
    expect(() => validateOfficialUrl('file:///etc/passwd')).toThrowError(/http:\/\/ and https:\/\//i);
    expect(() => validateOfficialUrl('http://localhost:4000/api/health')).toThrowError(/SSRF/i);
    expect(() => validateOfficialUrl('http://127.0.0.1/admin')).toThrowError(/Direct IP address/i);
    expect(() => validateOfficialUrl('http://169.254.169.254/latest/meta-data/')).toThrowError(
      /Direct IP address/i
    );
    expect(() => validateOfficialUrl('https://example.com/tax-blog.html')).toThrowError(/allowlist/i);

    // HTTP endpoint rejects non-official URL and records a FAILED IngestionJob
    const agent = await seedAndLoginAgent();
    const blockedFetchRes = await agent.post('/api/sources/fetch-url').send({
      officialUrl: 'http://127.0.0.1:4000/api/health',
      title: 'Blocked SSRF Probe',
      documentType: 'STATUTE',
      issuingAuthority: 'Test',
    });
    expect(blockedFetchRes.status).toBe(403);
    expect(blockedFetchRes.body.error?.code).toBe('SSRF_BLOCKED');
    expect(Array.from(jobStore.values()).some((j) => j.status === 'FAILED')).toBe(true);

    // Allowlisted domain that DNS-resolves to private IP must be blocked
    await expect(
      fetchOfficialSource('https://incometaxindia.gov.in/test.pdf', {
        dnsLookup: async () => ['127.0.0.1'],
      })
    ).rejects.toMatchObject({ code: 'SSRF_BLOCKED', statusCode: 403 });

    // Redirect from allowlisted domain to non-allowlisted domain must be blocked
    await expect(
      fetchOfficialSource('https://incometaxindia.gov.in/redirect', {
        dnsLookup: async () => ['103.25.10.10'],
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'https://evil.example.org/payload.pdf' },
          }),
      })
    ).rejects.toMatchObject({ code: 'DOMAIN_NOT_ALLOWLISTED', statusCode: 403 });

    // Controlled fetch succeeding on allowlisted domain
    const validPdf = buildMinimalPdfBuffer(['CBDT Notification No. 12/2025']);
    const fetched = await fetchOfficialSource('https://www.indiacode.nic.in/doc.pdf', {
      dnsLookup: async () => ['164.100.10.20'],
      fetchImpl: async () =>
        new Response(new Uint8Array(validPdf), {
          status: 200,
          headers: { 'content-type': 'application/pdf' },
        }),
    });
    expect(fetched.mimeType).toBe('application/pdf');
    expect(fetched.buffer.equals(validPdf)).toBe(true);
  });

  it('rejects all unauthenticated /api/sources/* and /api/ingestion-jobs requests with 401', async () => {
    const fakeId = new mongoose.Types.ObjectId().toHexString();

    const responses = await Promise.all([
      request(app).get('/api/sources'),
      request(app).get(`/api/sources/${fakeId}`),
      request(app).get(`/api/sources/${fakeId}/original`),
      request(app).post('/api/sources/upload'),
      request(app).post('/api/sources/fetch-url').send({}),
      request(app).post(`/api/sources/${fakeId}/reingest`).send({}),
      request(app).patch(`/api/sources/${fakeId}/review`).send({ verificationStatus: 'VERIFIED' }),
      request(app).get('/api/ingestion-jobs'),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.body.error?.code).toBe('UNAUTHORIZED');
    }
  });

  it('omits extractedText from list responses, serves paginated preview & original bytes, and supports storage adapters', async () => {
    const agent = await seedAndLoginAgent();
    const pdfBytes = buildMinimalPdfBuffer([
      'Income-tax Rules, 1962',
      'Rule 11UA Valuation of unquoted equity shares.',
    ]);

    const uploadRes = await agent
      .post('/api/sources/upload')
      .field('title', 'Income-tax Rules, 1962 — Rule 11UA')
      .field('documentType', 'RULES')
      .field('issuingAuthority', 'CBDT')
      .field('actOrRulesName', 'Income-tax Rules, 1962')
      .attach('file', pdfBytes, { filename: 'rule-11ua.pdf', contentType: 'application/pdf' });

    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.document.id as string;
    expect(uploadRes.body.document.sourceTier).toBe(2);

    // List endpoint omits extractedText
    const listRes = await agent.get('/api/sources');
    expect(listRes.status).toBe(200);
    expect(listRes.body.documents).toHaveLength(1);
    expect(listRes.body.documents[0].extractedText).toBeUndefined();
    expect(listRes.body.stats.totalDocuments).toBe(1);
    expect(listRes.body.stats.extractedCount).toBe(1);

    // Detail endpoint returns paginated extractedPreview + jobs
    const detailRes = await agent.get(`/api/sources/${docId}?page=1&limit=5`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.extractedPreview.totalPages).toBe(1);
    expect(detailRes.body.extractedPreview.pages[0].text).toContain('Rule 11UA');
    expect(detailRes.body.jobs).toHaveLength(1);

    // Original file stream returns identical raw bytes
    const origRes = await agent.get(`/api/sources/${docId}/original`);
    expect(origRes.status).toBe(200);
    expect(origRes.headers['content-type']).toContain('application/pdf');
    expect(Buffer.compare(origRes.body as Buffer, pdfBytes)).toBe(0);

    // Ingestion jobs endpoint
    const jobsRes = await agent.get('/api/ingestion-jobs');
    expect(jobsRes.status).toBe(200);
    expect(jobsRes.body.jobs).toHaveLength(1);

    // Verify R2StorageAdapter & SupabaseStorageAdapter contracts with mocked transports
    const sentCommands: unknown[] = [];
    const mockS3 = {
      send: vi.fn(async (cmd: unknown) => {
        sentCommands.push(cmd);
        const name = (cmd as { constructor?: { name?: string } })?.constructor?.name;
        if (name === 'HeadObjectCommand') {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        if (name === 'GetObjectCommand') {
          return {
            Body: {
              transformToByteArray: async () => new Uint8Array(Buffer.from('r2-bytes')),
            },
          };
        }
        return {};
      }),
    };
    const r2 = new R2StorageAdapter(
      {
        accountId: 'acc123',
        accessKeyId: 'key',
        secretAccessKey: 'secret',
        bucket: 'taxlens-r2',
      },
      mockS3 as never
    );
    const key = buildImmutableStorageKey('abc123', 'act.pdf');
    const r2Meta = await r2.putObject(key, Buffer.from('r2-bytes'), 'application/pdf');
    expect(r2Meta.storageRef).toEqual({
      provider: 'r2',
      bucketOrPath: 'taxlens-r2',
      key,
    });
    expect((await r2.getObject(key)).toString('utf8')).toBe('r2-bytes');
    await r2.deleteObject(key);
    expect(sentCommands.length).toBeGreaterThanOrEqual(4);

    // Supabase adapter contract with mocked fetch
    const originalFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'POST') return new Response('{}', { status: 200 });
        if (init?.method === 'GET' && String(_url).includes('/object/info/')) {
          return new Response('{}', { status: 200 });
        }
        if (init?.method === 'GET') {
          return new Response(Buffer.from('supa-bytes'), { status: 200 });
        }
        if (init?.method === 'DELETE') return new Response('{}', { status: 200 });
        return new Response('unexpected', { status: 500 });
      })
    );
    try {
      const supa = new SupabaseStorageAdapter({
        url: 'https://proj.supabase.co',
        serviceRoleKey: 'service-key',
        bucket: 'taxlens-supa',
      });
      const supaMeta = await supa.putObject(key, Buffer.from('supa-bytes'), 'application/pdf');
      expect(supaMeta.storageRef.provider).toBe('supabase');
      expect(await supa.exists(key)).toBe(true);
      expect((await supa.getObject(key)).toString('utf8')).toBe('supa-bytes');
      await supa.deleteObject(key);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }

    // Verify DocumentExtractionService HTML extraction preserves headings and tables
    const extractor = new DocumentExtractionService();
    const htmlExtracted = await extractor.extract(
      Buffer.from(
        '<html><head><style>.x{}</style></head><body><nav>Menu</nav><main><h2>Section 115BAC</h2><table><tr><th>Slab</th><th>Rate</th></tr><tr><td>Up to 3L</td><td>Nil</td></tr></table></main></body></html>'
      ),
      'text/html'
    );
    expect(htmlExtracted.needsReview).toBe(false);
    expect(htmlExtracted.plainText).toContain('## Section 115BAC');
    expect(htmlExtracted.plainText).toContain('Slab | Rate');
    expect(htmlExtracted.plainText).not.toContain('Menu');

    // Keep unused import lint-clean check
    expect(IngestionPipeline).toBeDefined();
  });
});
