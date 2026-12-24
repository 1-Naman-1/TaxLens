import {
  IngestionJob,
  PROCESSING_VERSION,
  type IngestionJobDoc,
  type SourceInputType,
} from '../../models/IngestionJob.js';
import {
  LegalDocument,
  getSourceTierForDocumentType,
  type ApplicablePeriods,
  type ExtractionStatus,
  type LegalDocumentDoc,
  type LegalDocumentType,
  type SupportedMimeType,
} from '../../models/LegalDocument.js';
import { AppError } from '../../utils/errors.js';
import type { ExtractedDocumentContent, ObjectStorageService } from '../interfaces/index.js';
import { buildImmutableStorageKey, createStorageService } from '../storage/index.js';
import { DocumentExtractionService } from './extractor.js';
import { computeSha256 } from './hash.js';
import { fetchOfficialSource, type FetchOfficialSourceOptions } from './urlFetcher.js';

export interface SourceProvenanceInput {
  title: string;
  documentType: LegalDocumentType;
  legalStatusNote?: string | null;
  issuingAuthority: string;
  actOrRulesName?: string | null;
  officialUrl?: string | null;
  publicationDate?: Date | null;
  commencementDate?: Date | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentInfo?: string | null;
}

export interface IngestBufferInput {
  buffer: Buffer;
  mimeType: SupportedMimeType;
  originalFileName: string;
  provenance: SourceProvenanceInput;
  sourceInputType: SourceInputType;
  sourceUrlOrFile: string;
  existingDocumentId?: string;
}

export interface IngestUrlInput {
  officialUrl: string;
  provenance: Omit<SourceProvenanceInput, 'officialUrl'> & { officialUrl?: string | null };
  sourceInputType?: SourceInputType;
  existingDocumentId?: string;
  fetchOptions?: FetchOfficialSourceOptions;
}

export type IngestionOutcome =
  | 'CREATED'
  | 'UPDATED_NEW_HASH'
  | 'REEXTRACTED'
  | 'SKIPPED_UNCHANGED'
  | 'NEEDS_REVIEW'
  | 'FAILED';

export interface IngestionResult {
  document: LegalDocumentDoc;
  job: IngestionJobDoc;
  outcome: IngestionOutcome;
}

export interface IngestionPipelineDependencies {
  storage?: ObjectStorageService;
  extractor?: DocumentExtractionService;
}

function normalizeOptionalString(val?: string | null): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Strictly preserves unknown dates as `null`.
 * Never auto-copies `publicationDate` into `commencementDate` or `effectiveFrom`.
 */
function normalizeOptionalDate(val?: Date | null): Date | null {
  if (!val) return null;
  if (!(val instanceof Date) || Number.isNaN(val.getTime())) return null;
  return val;
}

function normalizePeriods(periods?: ApplicablePeriods): ApplicablePeriods {
  const cleanList = (arr?: string[]) =>
    (arr ?? []).map((item) => item.trim()).filter(Boolean);
  return {
    financialYears: cleanList(periods?.financialYears),
    assessmentYears: cleanList(periods?.assessmentYears),
    taxYears: cleanList(periods?.taxYears),
  };
}

function mapExtractionToStatuses(extracted: ExtractedDocumentContent): {
  extractionStatus: ExtractionStatus;
  jobStatus: 'SUCCEEDED' | 'NEEDS_REVIEW';
} {
  if (extracted.needsReview) {
    return { extractionStatus: 'NEEDS_REVIEW', jobStatus: 'NEEDS_REVIEW' };
  }
  return { extractionStatus: 'EXTRACTED', jobStatus: 'SUCCEEDED' };
}

export class IngestionPipeline {
  private readonly storage: ObjectStorageService;
  private readonly extractor: DocumentExtractionService;

  constructor(deps: IngestionPipelineDependencies = {}) {
    this.storage = deps.storage ?? createStorageService();
    this.extractor = deps.extractor ?? new DocumentExtractionService();
  }

  /**
   * Ingests a local/uploaded PDF or HTML buffer idempotently.
   */
  public async ingestFromBuffer(input: IngestBufferInput): Promise<IngestionResult> {
    const startedAt = new Date();
    const contentHash = computeSha256(input.buffer);

    let existingDoc: LegalDocumentDoc | null = null;
    if (input.existingDocumentId) {
      existingDoc = await LegalDocument.findById(input.existingDocumentId);
      if (!existingDoc) {
        throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found for re-ingestion.');
      }
    } else {
      const normalizedUrl = normalizeOptionalString(input.provenance.officialUrl);
      existingDoc = await LegalDocument.findOne(
        normalizedUrl
          ? { $or: [{ contentHash }, { officialUrl: normalizedUrl }] }
          : { contentHash }
      );
    }

    // Case 1: Identical content hash already exists and was successfully extracted -> SKIPPED_UNCHANGED
    if (
      existingDoc &&
      existingDoc.contentHash === contentHash &&
      existingDoc.extractionStatus === 'EXTRACTED'
    ) {
      const job = await IngestionJob.create({
        legalDocumentId: existingDoc._id,
        sourceInputType: input.sourceInputType,
        sourceUrlOrFile: input.sourceUrlOrFile,
        status: 'SKIPPED_UNCHANGED',
        startedAt,
        completedAt: new Date(),
        contentHash,
        previousContentHash: existingDoc.contentHash,
        processingVersion: PROCESSING_VERSION,
        errorDetails: null,
      });

      return {
        document: existingDoc,
        job,
        outcome: 'SKIPPED_UNCHANGED',
      };
    }

    const previousContentHash = existingDoc ? existingDoc.contentHash : null;
    const isHashChanged = Boolean(existingDoc && existingDoc.contentHash !== contentHash);

    // Store raw original bytes immutably (never overwriting previous versions on hash change)
    const storageKey = buildImmutableStorageKey(contentHash, input.originalFileName);
    const stored = await this.storage.putObject(storageKey, input.buffer, input.mimeType);

    const job = await IngestionJob.create({
      legalDocumentId: existingDoc ? existingDoc._id : null,
      sourceInputType: input.sourceInputType,
      sourceUrlOrFile: input.sourceUrlOrFile,
      status: 'RUNNING',
      startedAt,
      completedAt: null,
      contentHash,
      previousContentHash,
      processingVersion: PROCESSING_VERSION,
      errorDetails: null,
    });

    const now = new Date();
    let doc: LegalDocumentDoc;
    if (existingDoc) {
      doc = existingDoc;
      if (isHashChanged) {
        doc.contentHash = contentHash;
        doc.storageRef = stored.storageRef;
        doc.mimeType = input.mimeType;
        doc.originalFileName = input.originalFileName;
        doc.fileSizeBytes = input.buffer.byteLength;
        doc.retrievedAt = now;
        // Content changed -> force re-review and clear previous verification timestamp
        doc.verificationStatus = 'NEEDS_REVIEW';
        doc.lastVerifiedAt = null;
      }
      doc.extractionStatus = 'PROCESSING';
    } else {
      doc = new LegalDocument({
        title: input.provenance.title.trim(),
        documentType: input.provenance.documentType,
        sourceTier: getSourceTierForDocumentType(input.provenance.documentType),
        legalStatusNote: normalizeOptionalString(input.provenance.legalStatusNote),
        issuingAuthority: input.provenance.issuingAuthority.trim(),
        actOrRulesName: normalizeOptionalString(input.provenance.actOrRulesName),
        officialUrl: normalizeOptionalString(input.provenance.officialUrl),
        publicationDate: normalizeOptionalDate(input.provenance.publicationDate),
        commencementDate: normalizeOptionalDate(input.provenance.commencementDate),
        effectiveFrom: normalizeOptionalDate(input.provenance.effectiveFrom),
        effectiveUntil: normalizeOptionalDate(input.provenance.effectiveUntil),
        applicablePeriods: normalizePeriods(input.provenance.applicablePeriods),
        amendmentInfo: normalizeOptionalString(input.provenance.amendmentInfo),
        mimeType: input.mimeType,
        originalFileName: input.originalFileName,
        fileSizeBytes: input.buffer.byteLength,
        contentHash,
        storageRef: stored.storageRef,
        extractedText: [],
        extractionSummary: {
          pageCount: 0,
          charCount: 0,
          extractorVersion: PROCESSING_VERSION,
          warnings: [],
        },
        extractionStatus: 'PROCESSING',
        verificationStatus: 'UNVERIFIED',
        retrievedAt: now,
        lastVerifiedAt: null,
      });
    }

    try {
      const extracted = await this.extractor.extract(input.buffer, input.mimeType);
      const { extractionStatus, jobStatus } = mapExtractionToStatuses(extracted);

      doc.extractedText = extracted.pages;
      doc.extractionSummary = {
        pageCount: extracted.pageCount,
        charCount: extracted.charCount,
        extractorVersion: extracted.extractorVersion,
        warnings: extracted.warnings,
      };
      doc.extractionStatus = extractionStatus;
      if (extracted.needsReview && doc.verificationStatus === 'VERIFIED') {
        doc.verificationStatus = 'NEEDS_REVIEW';
        doc.lastVerifiedAt = null;
      }
      await doc.save();

      job.legalDocumentId = doc._id;
      job.status = jobStatus;
      job.completedAt = new Date();
      job.errorDetails = null;
      await job.save();

      const outcome: IngestionOutcome = extracted.needsReview
        ? 'NEEDS_REVIEW'
        : isHashChanged
          ? 'UPDATED_NEW_HASH'
          : existingDoc
            ? 'REEXTRACTED'
            : 'CREATED';

      return { document: doc, job, outcome };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Text extraction failed.';
      const code = err instanceof AppError ? err.code : 'EXTRACTION_FAILED';

      doc.extractedText = [];
      doc.extractionSummary = {
        pageCount: 0,
        charCount: 0,
        extractorVersion: PROCESSING_VERSION,
        warnings: [message],
      };
      doc.extractionStatus = 'FAILED';
      await doc.save();

      job.legalDocumentId = doc._id;
      job.status = 'FAILED';
      job.completedAt = new Date();
      job.errorDetails = {
        code,
        message,
      };
      await job.save();

      return { document: doc, job, outcome: 'FAILED' };
    }
  }

  /**
   * Fetches an allowlisted official URL and feeds it through the idempotent ingestion pipeline.
   * Records a FAILED IngestionJob if fetching fails before document creation.
   */
  public async ingestFromUrl(input: IngestUrlInput): Promise<IngestionResult> {
    const startedAt = new Date();
    const sourceInputType = input.sourceInputType ?? 'URL_FETCH';

    try {
      const fetched = await fetchOfficialSource(input.officialUrl, input.fetchOptions);
      return await this.ingestFromBuffer({
        buffer: fetched.buffer,
        mimeType: fetched.mimeType,
        originalFileName: fetched.fileName,
        provenance: {
          ...input.provenance,
          officialUrl: input.provenance.officialUrl ?? fetched.finalUrl,
        },
        sourceInputType,
        sourceUrlOrFile: fetched.finalUrl,
        existingDocumentId: input.existingDocumentId,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch official URL.';
      const code = err instanceof AppError ? err.code : 'URL_FETCH_FAILED';
      const details = err instanceof AppError && typeof err.details === 'string' ? err.details : undefined;

      await IngestionJob.create({
        legalDocumentId: input.existingDocumentId ?? null,
        sourceInputType,
        sourceUrlOrFile: input.officialUrl,
        status: 'FAILED',
        startedAt,
        completedAt: new Date(),
        contentHash: null,
        previousContentHash: null,
        processingVersion: PROCESSING_VERSION,
        errorDetails: {
          code,
          message,
          ...(details ? { details } : {}),
        },
      });

      throw err;
    }
  }

  /**
   * Re-ingests an existing document either from a newly uploaded replacement buffer,
   * by re-fetching its officialUrl, or by re-extracting the stored original file.
   */
  public async reingestDocument(
    documentId: string,
    options: {
      replacementFile?: {
        buffer: Buffer;
        mimeType: SupportedMimeType;
        originalFileName: string;
      };
      fetchOptions?: FetchOfficialSourceOptions;
    } = {}
  ): Promise<IngestionResult> {
    const doc = await LegalDocument.findById(documentId);
    if (!doc) {
      throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
    }

    const baseProvenance: SourceProvenanceInput = {
      title: doc.title,
      documentType: doc.documentType,
      legalStatusNote: doc.legalStatusNote,
      issuingAuthority: doc.issuingAuthority,
      actOrRulesName: doc.actOrRulesName,
      officialUrl: doc.officialUrl,
      publicationDate: doc.publicationDate,
      commencementDate: doc.commencementDate,
      effectiveFrom: doc.effectiveFrom,
      effectiveUntil: doc.effectiveUntil,
      applicablePeriods: doc.applicablePeriods,
      amendmentInfo: doc.amendmentInfo,
    };

    if (options.replacementFile) {
      return this.ingestFromBuffer({
        buffer: options.replacementFile.buffer,
        mimeType: options.replacementFile.mimeType,
        originalFileName: options.replacementFile.originalFileName,
        provenance: baseProvenance,
        sourceInputType: 'REINGEST',
        sourceUrlOrFile: options.replacementFile.originalFileName,
        existingDocumentId: doc.id ?? String(doc._id),
      });
    }

    if (doc.officialUrl) {
      return this.ingestFromUrl({
        officialUrl: doc.officialUrl,
        provenance: baseProvenance,
        sourceInputType: 'REINGEST',
        existingDocumentId: doc.id ?? String(doc._id),
        fetchOptions: options.fetchOptions,
      });
    }

    // Offline manual upload with no URL: re-run extraction on stored original bytes
    const storedBytes = await this.storage.getObject(doc.storageRef.key);
    return this.ingestFromBuffer({
      buffer: storedBytes,
      mimeType: doc.mimeType,
      originalFileName: doc.originalFileName,
      provenance: baseProvenance,
      sourceInputType: 'REINGEST',
      sourceUrlOrFile: doc.originalFileName,
      existingDocumentId: doc.id ?? String(doc._id),
    });
  }
}
