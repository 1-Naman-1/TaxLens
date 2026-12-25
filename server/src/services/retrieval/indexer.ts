import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { getEnv } from '../../config/env.js';
import { DocumentChunk, type DocumentChunkDoc } from '../../models/DocumentChunk.js';
import { LegalDocument, type LegalDocumentDoc } from '../../models/LegalDocument.js';
import { Provision, type ProvisionDoc } from '../../models/Provision.js';
import { ProvisionVersion, type ProvisionVersionDoc } from '../../models/ProvisionVersion.js';
import { log } from '../../utils/logger.js';
import { AppError } from '../../utils/errors.js';
import { createEmbeddingService } from '../embeddings/index.js';
import type {
  EmbeddingService,
  VectorPointRecord,
  VectorStoreService,
} from '../interfaces/index.js';
import {
  createVectorStoreService,
  dateToUtcEndTs,
  dateToUtcStartTs,
} from '../vector/index.js';
import { chunkProvisionVersion, type GeneratedChunk } from './chunker.js';
import { invalidateRetrievalCache } from './retrievalCache.js';

export interface IndexDocumentOptions {
  forceReembed?: boolean;
  targetChars?: number;
  overlapChars?: number;
  embeddingService?: EmbeddingService;
  vectorStore?: VectorStoreService;
}

export interface DocumentIndexingSummary {
  legalDocumentId: string;
  documentTitle: string;
  provisionVersionsProcessed: number;
  totalChunks: number;
  newlyEmbedded: number;
  skippedUnchanged: number;
  deletedObsolete: number;
  failed: number;
  embeddingModel: string;
  embeddingDimensions: number;
  vectorStoreProvider: string;
  durationMs: number;
  warnings: string[];
}

export interface CorpusRebuildSummary {
  documentsProcessed: number;
  documentsSucceeded: number;
  documentsFailed: number;
  totalChunks: number;
  newlyEmbedded: number;
  skippedUnchanged: number;
  deletedObsolete: number;
  failedChunks: number;
  durationMs: number;
  results: Array<{
    legalDocumentId: string;
    title: string;
    status: 'INDEXED' | 'FAILED';
    summary?: DocumentIndexingSummary;
    error?: string;
  }>;
}

function toVectorPointRecord(chunkDoc: DocumentChunkDoc, vector: number[]): VectorPointRecord {
  const validFromTs = dateToUtcStartTs(chunkDoc.metadata.validFrom);
  const validUntilTs = dateToUtcEndTs(chunkDoc.metadata.validUntil);
  return {
    id: chunkDoc.qdrantPointId,
    vector,
    payload: {
      chunkId: chunkDoc.id ?? String(chunkDoc._id),
      legalDocumentId: String(chunkDoc.legalDocumentId),
      provisionId: chunkDoc.provisionId ? String(chunkDoc.provisionId) : null,
      provisionVersionId: chunkDoc.provisionVersionId
        ? String(chunkDoc.provisionVersionId)
        : null,
      actOrRulesName: chunkDoc.metadata.actOrRulesName ?? null,
      documentType: chunkDoc.metadata.documentType,
      sourceTier: chunkDoc.metadata.sourceTier,
      identifier: chunkDoc.metadata.identifier ?? null,
      validFromTs,
      validUntilTs,
      hasKnownValidityDates: validFromTs !== null || validUntilTs !== null,
      verificationStatus: chunkDoc.metadata.verificationStatus,
    },
  };
}

function buildGeneratedChunksForDocument(
  doc: LegalDocumentDoc,
  versions: ProvisionVersionDoc[],
  provisionsById: Map<string, ProvisionDoc>,
  targetChars: number,
  overlapChars: number,
  warnings: string[]
): GeneratedChunk[] {
  const docId = doc.id ?? String(doc._id);
  const generated: GeneratedChunk[] = [];

  if (versions.length > 0) {
    // Structure-aware provision-first chunking preserving ALL historical versions
    for (const version of versions) {
      const provIdStr = String(version.provisionId);
      const prov = provisionsById.get(provIdStr);
      if (!prov) {
        warnings.push(
          `Provision ${provIdStr} referenced by version ${version.versionIdentifier} was not found; chunked with document-level metadata.`
        );
      }

      const chunks = chunkProvisionVersion(
        {
          legalDocumentId: docId,
          provisionId: provIdStr,
          provisionVersionId: version.id ?? String(version._id),
          headingPath: prov?.hierarchyPath ?? (doc.actOrRulesName ? [doc.actOrRulesName] : [doc.title]),
          heading: prov?.heading ?? null,
          exactText: version.exactText,
          pageRange: version.pageRange ?? null,
          metadata: {
            actOrRulesName: prov?.actOrRulesName ?? doc.actOrRulesName ?? null,
            documentType: doc.documentType,
            sourceTier: doc.sourceTier,
            provisionType: prov?.provisionType ?? null,
            identifier: prov?.identifier ?? null,
            versionNumber: version.versionNumber,
            versionIdentifier: version.versionIdentifier,
            validFrom: version.validFrom ?? null,
            validUntil: version.validUntil ?? null,
            applicablePeriods: {
              financialYears: [...(version.applicablePeriods?.financialYears ?? [])],
              assessmentYears: [...(version.applicablePeriods?.assessmentYears ?? [])],
              taxYears: [...(version.applicablePeriods?.taxYears ?? [])],
            },
            officialUrl: doc.officialUrl ?? null,
            verificationStatus: version.verificationStatus,
          },
        },
        { targetChars, overlapChars }
      );
      generated.push(...chunks);
    }
    return generated;
  }

  // Fallback for unparsed extracted documents (e.g., short circular/FAQ not yet split into provisions)
  const extractedPages = doc.extractedText ?? [];
  if (extractedPages.length === 0) {
    throw new AppError(
      400,
      'NO_INDEXABLE_CONTENT',
      'Document has no parsed ProvisionVersions and no extracted text to chunk.'
    );
  }

  warnings.push(
    'Document has no parsed ProvisionVersions yet; chunking raw extracted pages. Run "Parse Provisions" for provision-level provenance.'
  );

  let runningIndex = 0;
  for (const page of extractedPages) {
    const pageNum = page.pageNumber;
    const chunks = chunkProvisionVersion(
      {
        legalDocumentId: docId,
        provisionId: null,
        provisionVersionId: null,
        headingPath: doc.actOrRulesName ? [doc.actOrRulesName, doc.title] : [doc.title],
        heading: pageNum ? `Page ${pageNum}` : null,
        exactText: page.text,
        pageRange: pageNum ? { startPage: pageNum, endPage: pageNum } : null,
        metadata: {
          actOrRulesName: doc.actOrRulesName ?? null,
          documentType: doc.documentType,
          sourceTier: doc.sourceTier,
          provisionType: null,
          identifier: null,
          versionNumber: null,
          versionIdentifier: null,
          validFrom: doc.effectiveFrom ?? doc.commencementDate ?? null,
          validUntil: doc.effectiveUntil ?? null,
          applicablePeriods: {
            financialYears: [...(doc.applicablePeriods?.financialYears ?? [])],
            assessmentYears: [...(doc.applicablePeriods?.assessmentYears ?? [])],
            taxYears: [...(doc.applicablePeriods?.taxYears ?? [])],
          },
          officialUrl: doc.officialUrl ?? null,
          verificationStatus: doc.verificationStatus,
        },
      },
      { targetChars, overlapChars }
    );
    for (const chunk of chunks) {
      chunk.chunkIndex = runningIndex++;
      generated.push(chunk);
    }
  }
  return generated;
}

/**
 * Chunks, idempotently embeds (skipping unchanged chunks), and indexes a single
 * LegalDocument's ProvisionVersion records into MongoDB DocumentChunk + Qdrant.
 */
export async function indexLegalDocument(
  legalDocumentId: string,
  options?: IndexDocumentOptions
): Promise<DocumentIndexingSummary> {
  const startedAt = Date.now();
  const env = getEnv();
  const warnings: string[] = [];

  if (!mongoose.isValidObjectId(legalDocumentId)) {
    throw new AppError(400, 'INVALID_SOURCE_ID', 'Invalid legal document identifier.');
  }

  const doc = await LegalDocument.findById(legalDocumentId);
  if (!doc) {
    throw new AppError(404, 'SOURCE_NOT_FOUND', 'Legal document not found.');
  }

  const embeddingService = options?.embeddingService ?? createEmbeddingService();
  const vectorStore = options?.vectorStore ?? createVectorStoreService();
  const targetChars = options?.targetChars ?? env.CHUNK_TARGET_CHARS;
  const overlapChars = options?.overlapChars ?? env.CHUNK_OVERLAP_CHARS;
  const forceReembed = Boolean(options?.forceReembed);

  const docObjId = doc._id as mongoose.Types.ObjectId;
  const docIdStr = doc.id ?? String(doc._id);

  // Load ALL ProvisionVersions sourced from this document (never dropping older versions)
  const versions = await ProvisionVersion.find({ sourceDocumentId: docObjId }).sort({
    provisionId: 1,
    versionNumber: 1,
  });

  const provisionIds = Array.from(new Set(versions.map((v) => String(v.provisionId))));
  const provisions =
    provisionIds.length > 0
      ? await Provision.find({ _id: { $in: provisionIds } })
      : [];
  const provisionsById = new Map<string, ProvisionDoc>(
    provisions.map((p) => [p.id ?? String(p._id), p])
  );

  const generatedChunks = buildGeneratedChunksForDocument(
    doc,
    versions,
    provisionsById,
    targetChars,
    overlapChars,
    warnings
  );

  // Ensure vector collection exists with matching dimension
  await vectorStore.ensureCollection(embeddingService.dimensions);

  // Load existing chunks for this document to perform idempotent change detection
  const existingChunks = await DocumentChunk.find({ legalDocumentId: docObjId });
  const existingByKey = new Map<string, DocumentChunkDoc>();
  for (const existing of existingChunks) {
    const key = `${existing.provisionVersionId ? String(existing.provisionVersionId) : 'doc'}::${existing.chunkIndex}`;
    existingByKey.set(key, existing);
  }

  const seenKeys = new Set<string>();
  const toEmbed: Array<{ generated: GeneratedChunk; existing?: DocumentChunkDoc }> = [];
  let skippedUnchanged = 0;

  for (const chunk of generatedChunks) {
    const key = `${chunk.provisionVersionId ?? 'doc'}::${chunk.chunkIndex}`;
    seenKeys.add(key);
    const existing = existingByKey.get(key);

    if (
      !forceReembed &&
      existing &&
      existing.contentHash === chunk.contentHash &&
      existing.embeddingModel === embeddingService.model &&
      existing.embeddingDimensions === embeddingService.dimensions &&
      existing.embeddingStatus === 'INDEXED'
    ) {
      skippedUnchanged++;
      continue;
    }

    toEmbed.push({ generated: chunk, existing });
  }

  // Delete obsolete chunks whose (provisionVersionId, chunkIndex) no longer exist
  const obsoleteChunks = existingChunks.filter((existing) => {
    const key = `${existing.provisionVersionId ? String(existing.provisionVersionId) : 'doc'}::${existing.chunkIndex}`;
    return !seenKeys.has(key);
  });

  let deletedObsolete = 0;
  if (obsoleteChunks.length > 0) {
    const obsoletePointIds = obsoleteChunks.map((c) => c.qdrantPointId);
    const obsoleteMongoIds = obsoleteChunks.map((c) => c._id);
    await vectorStore.deleteByPointIds(obsoletePointIds);
    await DocumentChunk.deleteMany({ _id: { $in: obsoleteMongoIds } });
    deletedObsolete = obsoleteChunks.length;
  }

  let newlyEmbedded = 0;
  let failed = 0;

  if (toEmbed.length > 0) {
    // Persist PENDING chunk records first so failed embedding runs never corrupt prior valid IDs
    const chunkDocsToUpsert: DocumentChunkDoc[] = [];
    for (const item of toEmbed) {
      const { generated, existing } = item;
      if (existing) {
        existing.provisionId = generated.provisionId
          ? new mongoose.Types.ObjectId(generated.provisionId)
          : null;
        existing.provisionVersionId = generated.provisionVersionId
          ? new mongoose.Types.ObjectId(generated.provisionVersionId)
          : null;
        existing.chunkText = generated.chunkText;
        existing.contextualizedText = generated.contextualizedText;
        existing.contentHash = generated.contentHash;
        existing.pageRange = generated.pageRange;
        existing.headingPath = generated.headingPath;
        existing.metadata = generated.metadata;
        existing.tokenCountEstimate = generated.tokenCountEstimate;
        existing.embeddingStatus = 'PENDING';
        await existing.save();
        chunkDocsToUpsert.push(existing);
      } else {
        const created = new DocumentChunk({
          legalDocumentId: docObjId,
          provisionId: generated.provisionId
            ? new mongoose.Types.ObjectId(generated.provisionId)
            : null,
          provisionVersionId: generated.provisionVersionId
            ? new mongoose.Types.ObjectId(generated.provisionVersionId)
            : null,
          chunkIndex: generated.chunkIndex,
          chunkText: generated.chunkText,
          contextualizedText: generated.contextualizedText,
          contentHash: generated.contentHash,
          pageRange: generated.pageRange,
          headingPath: generated.headingPath,
          metadata: generated.metadata,
          embeddingStatus: 'PENDING',
          embeddingModel: null,
          embeddingDimensions: null,
          qdrantPointId: crypto.randomUUID(),
          tokenCountEstimate: generated.tokenCountEstimate,
        });
        await created.save();
        chunkDocsToUpsert.push(created);
      }
    }

    try {
      const texts = chunkDocsToUpsert.map((c) => c.contextualizedText);
      const embeddingResult = await embeddingService.embedDocuments(texts);
      const points: VectorPointRecord[] = [];

      for (let i = 0; i < chunkDocsToUpsert.length; i++) {
        const chunkDoc = chunkDocsToUpsert[i]!;
        const vector = embeddingResult.vectors[i];
        if (!vector) {
          chunkDoc.embeddingStatus = 'FAILED';
          await chunkDoc.save();
          failed++;
          continue;
        }
        points.push(toVectorPointRecord(chunkDoc, vector));
      }

      if (points.length > 0) {
        await vectorStore.upsertPoints(points);
        const successPointIds = new Set(points.map((p) => p.id));
        for (const chunkDoc of chunkDocsToUpsert) {
          if (successPointIds.has(chunkDoc.qdrantPointId)) {
            chunkDoc.embeddingStatus = 'INDEXED';
            chunkDoc.embeddingModel = embeddingResult.model;
            chunkDoc.embeddingDimensions = embeddingResult.dimensions;
            await chunkDoc.save();
            newlyEmbedded++;
          }
        }
      }
    } catch (err) {
      // Mark pending chunks as FAILED without deleting previously indexed chunks or throwing silently
      for (const chunkDoc of chunkDocsToUpsert) {
        if (chunkDoc.embeddingStatus === 'PENDING') {
          chunkDoc.embeddingStatus = 'FAILED';
          await chunkDoc.save();
          failed++;
        }
      }
      log('error', 'Document embedding/indexing failed', {
        legalDocumentId: docIdStr,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  }

  // Invalidate retrieval cache whenever a document's chunks/embeddings change
  invalidateRetrievalCache();

  const durationMs = Date.now() - startedAt;
  log('info', 'Completed document retrieval indexing', {
    legalDocumentId: docIdStr,
    totalChunks: generatedChunks.length,
    newlyEmbedded,
    skippedUnchanged,
    deletedObsolete,
    failed,
    durationMs,
  });

  return {
    legalDocumentId: docIdStr,
    documentTitle: doc.title,
    provisionVersionsProcessed: versions.length,
    totalChunks: generatedChunks.length,
    newlyEmbedded,
    skippedUnchanged,
    deletedObsolete,
    failed,
    embeddingModel: embeddingService.model,
    embeddingDimensions: embeddingService.dimensions,
    vectorStoreProvider: vectorStore.provider,
    durationMs,
    warnings,
  };
}

/**
 * Controlled corpus-wide re-indexing / embedding rebuild (FR-14) running
 * documents sequentially to respect free-tier Gemini rate limits.
 */
export async function rebuildCorpusEmbeddings(
  options?: IndexDocumentOptions
): Promise<CorpusRebuildSummary> {
  const startedAt = Date.now();
  const docs = await LegalDocument.find({
    extractionStatus: { $in: ['EXTRACTED', 'NEEDS_REVIEW'] },
  }).sort({ sourceTier: 1, createdAt: 1 });

  const results: CorpusRebuildSummary['results'] = [];
  let documentsSucceeded = 0;
  let documentsFailed = 0;
  let totalChunks = 0;
  let newlyEmbedded = 0;
  let skippedUnchanged = 0;
  let deletedObsolete = 0;
  let failedChunks = 0;

  for (const doc of docs) {
    const id = doc.id ?? String(doc._id);
    try {
      const summary = await indexLegalDocument(id, options);
      documentsSucceeded++;
      totalChunks += summary.totalChunks;
      newlyEmbedded += summary.newlyEmbedded;
      skippedUnchanged += summary.skippedUnchanged;
      deletedObsolete += summary.deletedObsolete;
      failedChunks += summary.failed;
      results.push({
        legalDocumentId: id,
        title: doc.title,
        status: 'INDEXED',
        summary,
      });
    } catch (err) {
      documentsFailed++;
      const message = err instanceof Error ? err.message : String(err);
      results.push({
        legalDocumentId: id,
        title: doc.title,
        status: 'FAILED',
        error: message,
      });
      log('warn', 'Corpus rebuild skipped failed document', {
        legalDocumentId: id,
        title: doc.title,
        error: message,
      });
    }
  }

  invalidateRetrievalCache();

  return {
    documentsProcessed: docs.length,
    documentsSucceeded,
    documentsFailed,
    totalChunks,
    newlyEmbedded,
    skippedUnchanged,
    deletedObsolete,
    failedChunks,
    durationMs: Date.now() - startedAt,
    results,
  };
}
