import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { IngestionJob, toIngestionJobDTO } from '../models/IngestionJob.js';
import {
  DOCUMENT_TYPES,
  EXTRACTION_STATUSES,
  LegalDocument,
  VERIFICATION_STATUSES,
  getSourceTierForDocumentType,
  toLegalDocumentSummaryDTO,
  type SupportedMimeType,
} from '../models/LegalDocument.js';
import {
  DocumentChunk,
  EMBEDDING_STATUSES,
  toDocumentChunkDTO,
} from '../models/DocumentChunk.js';
import { IngestionPipeline } from '../services/ingestion/index.js';
import { parseLegalDocumentStructure } from '../services/parsing/index.js';
import {
  indexLegalDocument,
  invalidateRetrievalCache,
  rebuildCorpusEmbeddings,
} from '../services/retrieval/index.js';
import { createStorageService } from '../services/storage/index.js';
import { persistParsedDocumentProvisions } from '../services/versioning/index.js';
import { AppError, asyncHandler } from '../utils/errors.js';

export const sourcesRouter = Router();

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.html', '.htm']);

const nullableStringField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

const nullableUrlField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val) => {
    if (val === null || val === undefined) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  })
  .refine(
    (val) => {
      if (val === null) return true;
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'officialUrl must be a valid http(s) URL.' }
  );

const nullableDateField = z
  .union([z.string(), z.date(), z.null(), z.undefined()])
  .transform((val, ctx) => {
    if (val === null || val === undefined || val === '') return null;
    const date = val instanceof Date ? val : new Date(val.trim());
    if (Number.isNaN(date.getTime())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invalid date format. Use ISO-8601 date (YYYY-MM-DD).',
      });
      return z.NEVER;
    }
    return date;
  });

const stringListField = z
  .union([z.array(z.string()), z.string(), z.undefined()])
  .transform((val) => {
    if (!val) return [];
    if (Array.isArray(val)) {
      return val.map((item) => item.trim()).filter(Boolean);
    }
    return val
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  });

const applicablePeriodsSchema = z
  .union([
    z.string().transform((str, ctx) => {
      if (!str.trim()) return { financialYears: [], assessmentYears: [], taxYears: [] };
      try {
        return JSON.parse(str) as unknown;
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'applicablePeriods must be valid JSON.',
        });
        return z.NEVER;
      }
    }),
    z.object({
      financialYears: stringListField.optional(),
      assessmentYears: stringListField.optional(),
      taxYears: stringListField.optional(),
    }),
    z.undefined(),
  ])
  .pipe(
    z
      .object({
        financialYears: stringListField.default([]),
        assessmentYears: stringListField.default([]),
        taxYears: stringListField.default([]),
      })
      .default({ financialYears: [], assessmentYears: [], taxYears: [] })
  );

const provenanceBaseSchema = z.object({
  title: z.string().trim().min(1, 'Document title is required.').max(300),
  documentType: z.enum(DOCUMENT_TYPES),
  legalStatusNote: nullableStringField.optional(),
  issuingAuthority: z.string().trim().min(1, 'Issuing authority is required.').max(200),
  actOrRulesName: nullableStringField.optional(),
  officialUrl: nullableUrlField.optional(),
  publicationDate: nullableDateField.optional(),
  commencementDate: nullableDateField.optional(),
  effectiveFrom: nullableDateField.optional(),
  effectiveUntil: nullableDateField.optional(),
  applicablePeriods: applicablePeriodsSchema.optional(),
  amendmentInfo: nullableStringField.optional(),
});

const fetchUrlBodySchema = provenanceBaseSchema.extend({
  officialUrl: z
    .string()
    .trim()
    .min(1, 'Official URL is required.')
    .refine(
      (val) => {
        try {
          const parsed = new URL(val);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'officialUrl must be a valid http(s) URL.' }
    ),
});

const reviewBodySchema = z.object({
  verificationStatus: z.enum(VERIFICATION_STATUSES),
  title: z.string().trim().min(1).max(300).optional(),
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  legalStatusNote: nullableStringField.optional(),
  issuingAuthority: z.string().trim().min(1).max(200).optional(),
  actOrRulesName: nullableStringField.optional(),
  officialUrl: nullableUrlField.optional(),
  publicationDate: nullableDateField.optional(),
  commencementDate: nullableDateField.optional(),
  effectiveFrom: nullableDateField.optional(),
  effectiveUntil: nullableDateField.optional(),
  applicablePeriods: applicablePeriodsSchema.optional(),
  amendmentInfo: nullableStringField.optional(),
});

const listSourcesQuerySchema = z.object({
  documentType: z.enum(DOCUMENT_TYPES).optional(),
  extractionStatus: z.enum(EXTRACTION_STATUSES).optional(),
  verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
  search: z.string().trim().max(150).optional(),
});

const detailQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(20).default(5),
});

const parseDocumentBodySchema = z
  .object({
    validFrom: nullableDateField.optional(),
    validUntil: nullableDateField.optional(),
    versionIdentifier: nullableStringField.optional(),
    closePriorVersion: z.boolean().optional().default(false),
    amendmentSourceRef: z
      .object({
        amendmentActOrNotification: nullableStringField.optional(),
        officialUrl: nullableUrlField.optional(),
        sourceDocumentId: z
          .union([z.string(), z.null(), z.undefined()])
          .transform((val) => (val && val.trim() ? val.trim() : null))
          .refine((val) => val === null || mongoose.isValidObjectId(val), {
            message: 'amendmentSourceRef.sourceDocumentId must be a valid ObjectId.',
          })
          .optional(),
        effectiveDateNote: nullableStringField.optional(),
      })
      .nullable()
      .optional(),
  })
  .default({});

const indexDocumentBodySchema = z
  .object({
    forceReembed: z.boolean().optional().default(false),
  })
  .default({});

const listChunksQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  embeddingStatus: z.enum(EMBEDDING_STATUSES).optional(),
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function detectValidatedUploadMimeType(
  file: Express.Multer.File
): SupportedMimeType {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new AppError(
      415,
      'UNSUPPORTED_FILE_TYPE',
      'Only .pdf, .html, and .htm official documents are supported.'
    );
  }

  const reported = (file.mimetype || '').toLowerCase();
  const isPdfMagic = file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';

  if (ext === '.pdf') {
    if (reported && reported !== 'application/pdf' && reported !== 'application/octet-stream') {
      throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', `Invalid MIME type "${reported}" for PDF file.`);
    }
    if (!isPdfMagic) {
      throw new AppError(
        400,
        'INVALID_PDF_FILE',
        'Uploaded .pdf file does not begin with a valid %PDF- header.'
      );
    }
    return 'application/pdf';
  }

  if (
    reported &&
    reported !== 'text/html' &&
    reported !== 'application/xhtml+xml' &&
    reported !== 'text/plain' &&
    reported !== 'application/octet-stream'
  ) {
    throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', `Invalid MIME type "${reported}" for HTML file.`);
  }
  return 'text/html';
}

function createUploadMiddleware() {
  const maxBytes = getEnv().MAX_INGEST_FILE_SIZE_MB * 1024 * 1024;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 1,
    },
    fileFilter(_req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        cb(
          new AppError(
            415,
            'UNSUPPORTED_FILE_TYPE',
            'Only .pdf, .html, and .htm official documents are accepted.'
          )
        );
        return;
      }
      cb(null, true);
    },
  });

  return (req: Request, res: Response, next: NextFunction): void => {
    upload.single('file')(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          next(
            new AppError(
              413,
              'FILE_TOO_LARGE',
              `Uploaded file exceeds the ${getEnv().MAX_INGEST_FILE_SIZE_MB} MB limit.`
            )
          );
          return;
        }
        next(new AppError(400, 'UPLOAD_ERROR', err.message));
        return;
      }
      next(err);
    });
  };
}

function parseZodPayload<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload.', details);
  }
  return parsed.data;
}

function assertValidObjectId(id: string): void {
  if (!mongoose.isValidObjectId(id)) {
    throw new AppError(400, 'INVALID_SOURCE_ID', 'Invalid legal document identifier.');
  }
}

sourcesRouter.use(requireAuth);

/**
 * POST /api/sources/upload
 * Multipart file upload (.pdf / .html / .htm) with provenance metadata.
 */
sourcesRouter.post(
  '/upload',
  (req, res, next) => createUploadMiddleware()(req, res, next),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'Please attach a PDF or HTML file under field "file".');
    }

    const mimeType = detectValidatedUploadMimeType(req.file);
    const provenance = parseZodPayload(provenanceBaseSchema, req.body);

    const pipeline = new IngestionPipeline();
    const result = await pipeline.ingestFromBuffer({
      buffer: req.file.buffer,
      mimeType,
      originalFileName: req.file.originalname,
      provenance,
      sourceInputType: 'FILE_UPLOAD',
      sourceUrlOrFile: req.file.originalname,
    });

    const statusCode = result.outcome === 'CREATED' ? 201 : 200;
    res.status(statusCode).json({
      outcome: result.outcome,
      document: toLegalDocumentSummaryDTO(result.document),
      job: toIngestionJobDTO(result.job),
    });
  })
);

/**
 * POST /api/sources/fetch-url
 * Controlled fetch from an allowlisted official Indian government domain.
 */
sourcesRouter.post(
  '/fetch-url',
  validateBody(fetchUrlBodySchema),
  asyncHandler(async (req, res) => {
    const payload = req.body as z.infer<typeof fetchUrlBodySchema>;
    const pipeline = new IngestionPipeline();
    const result = await pipeline.ingestFromUrl({
      officialUrl: payload.officialUrl,
      provenance: payload,
      sourceInputType: 'URL_FETCH',
    });

    const statusCode = result.outcome === 'CREATED' ? 201 : 200;
    res.status(statusCode).json({
      outcome: result.outcome,
      document: toLegalDocumentSummaryDTO(result.document),
      job: toIngestionJobDTO(result.job),
    });
  })
);

/**
 * POST /api/sources/rebuild-embeddings
 * Controlled corpus-wide re-indexing / embedding rebuild (FR-14) with rate-limit-safe batching.
 * Registered before /:id routes so Express does not interpret "rebuild-embeddings" as a document ID.
 */
sourcesRouter.post(
  '/rebuild-embeddings',
  validateBody(indexDocumentBodySchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof indexDocumentBodySchema>;
    const summary = await rebuildCorpusEmbeddings({
      forceReembed: body.forceReembed,
    });
    res.status(200).json({ summary });
  })
);

/**
 * GET /api/sources/chunk-stats
 * Lightweight per-document chunk count & embedding status aggregation for the Sources table.
 */
sourcesRouter.get(
  '/chunk-stats',
  asyncHandler(async (_req, res) => {
    const chunks = await DocumentChunk.find({}).select(
      'legalDocumentId embeddingStatus embeddingModel updatedAt'
    );

    const statsByDocumentId: Record<
      string,
      {
        totalChunks: number;
        indexedChunks: number;
        pendingChunks: number;
        failedChunks: number;
        embeddingModel: string | null;
        lastIndexedAt: string | null;
      }
    > = {};

    for (const chunk of chunks) {
      const docId = String(chunk.legalDocumentId);
      const entry =
        statsByDocumentId[docId] ??
        (statsByDocumentId[docId] = {
          totalChunks: 0,
          indexedChunks: 0,
          pendingChunks: 0,
          failedChunks: 0,
          embeddingModel: null,
          lastIndexedAt: null,
        });

      entry.totalChunks += 1;
      if (chunk.embeddingStatus === 'INDEXED') {
        entry.indexedChunks += 1;
        if (chunk.embeddingModel) entry.embeddingModel = chunk.embeddingModel;
        const ts = chunk.updatedAt instanceof Date ? chunk.updatedAt.toISOString() : null;
        if (ts && (!entry.lastIndexedAt || ts > entry.lastIndexedAt)) {
          entry.lastIndexedAt = ts;
        }
      } else if (chunk.embeddingStatus === 'FAILED') {
        entry.failedChunks += 1;
      } else {
        entry.pendingChunks += 1;
      }
    }

    res.status(200).json({ statsByDocumentId });
  })
);

/**
 * POST /api/sources/:id/index
 * Chunks, embeds (skipping unchanged chunks), and indexes a LegalDocument into MongoDB + Qdrant.
 */
sourcesRouter.post(
  '/:id/index',
  validateBody(indexDocumentBodySchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const body = req.body as z.infer<typeof indexDocumentBodySchema>;
    const summary = await indexLegalDocument(id, {
      forceReembed: body.forceReembed,
    });

    res.status(200).json({ summary });
  })
);

/**
 * GET /api/sources/:id/chunks
 * Paginated inspection of generated DocumentChunk records and embedding status for a document.
 */
sourcesRouter.get(
  '/:id/chunks',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const doc = await LegalDocument.findById(id).select('_id title');
    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    const query = parseZodPayload(listChunksQuerySchema, req.query);
    const filter: Record<string, unknown> = {
      legalDocumentId: new mongoose.Types.ObjectId(id),
    };
    if (query.embeddingStatus) {
      filter.embeddingStatus = query.embeddingStatus;
    }

    const allChunks = await DocumentChunk.find(filter).sort({
      provisionVersionId: 1,
      chunkIndex: 1,
    });

    const total = allChunks.length;
    const totalPages = Math.max(1, Math.ceil(total / query.limit));
    const skip = (query.page - 1) * query.limit;
    const slice = allChunks.slice(skip, skip + query.limit);

    const counts = {
      totalChunks: allChunks.length,
      indexedCount: allChunks.filter((c) => c.embeddingStatus === 'INDEXED').length,
      pendingCount: allChunks.filter((c) => c.embeddingStatus === 'PENDING').length,
      failedCount: allChunks.filter((c) => c.embeddingStatus === 'FAILED').length,
    };

    res.status(200).json({
      legalDocumentId: id,
      documentTitle: doc.title,
      counts,
      chunks: slice.map(toDocumentChunkDTO),
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages,
      },
    });
  })
);

/**
 * POST /api/sources/:id/reingest
 * Re-ingests an existing document via replacement file upload, officialUrl re-fetch, or stored-file re-extraction.
 */
sourcesRouter.post(
  '/:id/reingest',
  (req, res, next) => {
    const contentType = req.headers['content-type'] ?? '';
    if (contentType.includes('multipart/form-data')) {
      createUploadMiddleware()(req, res, next);
      return;
    }
    next();
  },
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const pipeline = new IngestionPipeline();
    const replacementFile = req.file
      ? {
          buffer: req.file.buffer,
          mimeType: detectValidatedUploadMimeType(req.file),
          originalFileName: req.file.originalname,
        }
      : undefined;

    const result = await pipeline.reingestDocument(id, { replacementFile });
    invalidateRetrievalCache();
    res.status(200).json({
      outcome: result.outcome,
      document: toLegalDocumentSummaryDTO(result.document),
      job: toIngestionJobDTO(result.job),
    });
  })
);

/**
 * PATCH /api/sources/:id/review
 * Updates manual verification status and verified provenance metadata.
 */
sourcesRouter.patch(
  '/:id/review',
  validateBody(reviewBodySchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const doc = await LegalDocument.findById(id).select('-extractedText');
    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    const updates = req.body as z.infer<typeof reviewBodySchema>;
    doc.verificationStatus = updates.verificationStatus;
    doc.lastVerifiedAt = updates.verificationStatus === 'VERIFIED' ? new Date() : null;

    if (updates.title !== undefined) doc.title = updates.title;
    if (updates.documentType !== undefined) {
      doc.documentType = updates.documentType;
      doc.sourceTier = getSourceTierForDocumentType(updates.documentType);
    }
    if (updates.legalStatusNote !== undefined) doc.legalStatusNote = updates.legalStatusNote;
    if (updates.issuingAuthority !== undefined) doc.issuingAuthority = updates.issuingAuthority;
    if (updates.actOrRulesName !== undefined) doc.actOrRulesName = updates.actOrRulesName;
    if (updates.officialUrl !== undefined) doc.officialUrl = updates.officialUrl;
    if (updates.publicationDate !== undefined) doc.publicationDate = updates.publicationDate;
    if (updates.commencementDate !== undefined) doc.commencementDate = updates.commencementDate;
    if (updates.effectiveFrom !== undefined) doc.effectiveFrom = updates.effectiveFrom;
    if (updates.effectiveUntil !== undefined) doc.effectiveUntil = updates.effectiveUntil;
    if (updates.applicablePeriods !== undefined) doc.applicablePeriods = updates.applicablePeriods;
    if (updates.amendmentInfo !== undefined) doc.amendmentInfo = updates.amendmentInfo;

    await doc.save();
    invalidateRetrievalCache();

    res.status(200).json({
      document: toLegalDocumentSummaryDTO(doc),
    });
  })
);

/**
 * GET /api/sources
 * Lists corpus documents (without raw extractedText) plus live summary counts.
 */
sourcesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = parseZodPayload(listSourcesQuerySchema, req.query);
    const filter: Record<string, unknown> = {};

    if (query.documentType) filter.documentType = query.documentType;
    if (query.extractionStatus) filter.extractionStatus = query.extractionStatus;
    if (query.verificationStatus) filter.verificationStatus = query.verificationStatus;
    if (query.search) {
      const pattern = new RegExp(escapeRegex(query.search), 'i');
      filter.$or = [
        { title: pattern },
        { actOrRulesName: pattern },
        { issuingAuthority: pattern },
      ];
    }

    const [docs, allStatsDocs, failedJobsCount] = await Promise.all([
      LegalDocument.find(filter).select('-extractedText').sort({ updatedAt: -1 }),
      LegalDocument.find({}).select('extractionStatus verificationStatus'),
      IngestionJob.countDocuments({ status: 'FAILED' }),
    ]);

    const stats = {
      totalDocuments: allStatsDocs.length,
      extractedCount: allStatsDocs.filter((d) => d.extractionStatus === 'EXTRACTED').length,
      needsReviewCount: allStatsDocs.filter(
        (d) => d.extractionStatus === 'NEEDS_REVIEW' || d.verificationStatus === 'NEEDS_REVIEW'
      ).length,
      failedExtractionCount: allStatsDocs.filter((d) => d.extractionStatus === 'FAILED').length,
      verifiedCount: allStatsDocs.filter((d) => d.verificationStatus === 'VERIFIED').length,
      failedJobsCount,
    };

    res.status(200).json({
      documents: docs.map(toLegalDocumentSummaryDTO),
      stats,
    });
  })
);

/**
 * GET /api/sources/:id
 * Returns full document metadata, paginated extracted text preview, and recent IngestionJob history.
 */
sourcesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const { page, limit } = parseZodPayload(detailQuerySchema, req.query);

    const [doc, jobs] = await Promise.all([
      LegalDocument.findById(id),
      IngestionJob.find({ legalDocumentId: id }).sort({ createdAt: -1 }).limit(20),
    ]);

    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    const allPages = doc.extractedText ?? [];
    const totalPages = allPages.length;
    const startIndex = (page - 1) * limit;
    const slice = allPages.slice(startIndex, startIndex + limit).map((item, idx) => ({
      pageNumber: item.pageNumber ?? startIndex + idx + 1,
      text: item.text.length > 25_000 ? `${item.text.slice(0, 25_000)}\n\n[Truncated for preview]` : item.text,
    }));

    res.status(200).json({
      document: toLegalDocumentSummaryDTO(doc),
      extractedPreview: {
        page,
        limit,
        totalPages,
        hasNextPage: startIndex + limit < totalPages,
        pages: slice,
      },
      jobs: jobs.map(toIngestionJobDTO),
    });
  })
);

/**
 * GET /api/sources/:id/original
 * Streams the stored original raw PDF/HTML file to the authorised user.
 */
sourcesRouter.get(
  '/:id/original',
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const doc = await LegalDocument.findById(id).select('-extractedText');
    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    const storage = createStorageService(undefined, doc.storageRef.provider);
    const buffer = await storage.getObject(doc.storageRef.key);
    const safeDownloadName = path.basename(doc.originalFileName || 'source-document').replace(/["\r\n]/g, '_');

    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Length', String(buffer.byteLength));
    res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(buffer);
  })
);

/**
 * POST /api/sources/:id/parse
 * Deterministically parses an ingested LegalDocument into structured Provision and ProvisionVersion trees.
 */
sourcesRouter.post(
  '/:id/parse',
  validateBody(parseDocumentBodySchema),
  asyncHandler(async (req, res) => {
    const id = String(req.params.id ?? '');
    assertValidObjectId(id);

    const doc = await LegalDocument.findById(id);
    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    if (doc.extractionStatus === 'FAILED' || !doc.extractedText || doc.extractedText.length === 0) {
      throw new AppError(
        400,
        'NO_EXTRACTED_TEXT',
        'Document has no extracted text available to parse. Run extraction or upload a readable file first.'
      );
    }

    const body = req.body as z.infer<typeof parseDocumentBodySchema>;
    const parseOutput = parseLegalDocumentStructure({
      documentType: doc.documentType,
      sourceTier: doc.sourceTier,
      title: doc.title,
      actOrRulesName: doc.actOrRulesName,
      contentHash: doc.contentHash,
      extractedText: doc.extractedText,
    });

    const summary = await persistParsedDocumentProvisions(doc, parseOutput, {
      validFrom: body.validFrom,
      validUntil: body.validUntil,
      versionIdentifier: body.versionIdentifier,
      closePriorVersion: body.closePriorVersion,
      amendmentSourceRef: body.amendmentSourceRef,
    });

    res.status(200).json({ summary });
  })
);
