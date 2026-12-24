/**
 * Phase 2–6 service contracts.
 * - Phase 2: ObjectStorageService, DocumentParserService
 * - Phase 4: EmbeddingService, VectorStoreService, KeywordSearchService, RerankerService
 * - Phase 5–6: LLMService
 */

import type { ZodType, ZodTypeDef } from 'zod';
import type { DocumentChunkDTO } from '../../models/DocumentChunk.js';
import type { LegalDocumentType, SourceTier } from '../../models/LegalDocument.js';

export type StorageProvider = 'local' | 'supabase' | 'r2';

export interface StorageRef {
  provider: StorageProvider;
  bucketOrPath: string;
  key: string;
}

export interface StoredObjectMetadata {
  provider: StorageProvider;
  bucketOrPath: string;
  key: string;
  storageRef: StorageRef;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export interface ObjectStorageService {
  readonly provider: StorageProvider;
  putObject(key: string, body: Buffer, contentType: string): Promise<StoredObjectMetadata>;
  getObject(key: string): Promise<Buffer>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<void>;
}

/**
 * Shared legal + temporal metadata filter applied consistently across
 * Qdrant vector search and BM25 keyword retrieval.
 */
export interface RetrievalFilters {
  actOrRulesName?: string | null;
  documentTypes?: LegalDocumentType[];
  maxSourceTier?: SourceTier;
  identifier?: string | null;
  /** Target point-in-time date (YYYY-MM-DD or Date). */
  targetDate?: Date | string | null;
  /**
   * When targetDate is provided, whether to also include chunks whose validity dates
   * are unknown (null). Flagged as unverified-date rather than silently dropped.
   */
  includeUnknownDates?: boolean;
}

export interface VectorPointPayload {
  chunkId: string;
  legalDocumentId: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  actOrRulesName: string | null;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  identifier: string | null;
  validFromTs: number | null;
  validUntilTs: number | null;
  hasKnownValidityDates: boolean;
  verificationStatus: string;
  [key: string]: unknown;
}

export interface VectorPointRecord {
  id: string;
  vector: number[];
  payload: VectorPointPayload;
}

export interface VectorSearchHit {
  pointId: string;
  chunkId: string;
  score: number;
  payload: VectorPointPayload;
}

export interface VectorStoreService {
  readonly provider: 'qdrant' | 'memory';
  ensureCollection(vectorSize: number): Promise<void>;
  upsertPoints(points: VectorPointRecord[]): Promise<void>;
  deleteByPointIds(pointIds: string[]): Promise<void>;
  deleteByDocumentId(legalDocumentId: string): Promise<void>;
  search(
    queryVector: number[],
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<VectorSearchHit[]>;
}

export interface KeywordSearchHit {
  chunkId: string;
  chunk: DocumentChunkDTO;
  score: number;
  matchedTerms: string[];
  exactIdentifierMatch: boolean;
}

export interface KeywordSearchService {
  readonly provider: 'bm25_local' | 'atlas_search';
  search(
    query: string,
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<KeywordSearchHit[]>;
}

export interface LlmTokenUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  model: string;
}

export interface LlmGenerationResult<T> {
  data: T;
  usage: LlmTokenUsage;
}

export interface LlmStructuredRequest<T> {
  prompt: string;
  schemaName: string;
  schema: ZodType<T, ZodTypeDef, unknown>;
  systemInstruction?: string;
  temperature?: number;
}

export interface LlmService {
  readonly provider: 'gemini' | 'mock';
  readonly model: string;
  generateStructured<T>(request: LlmStructuredRequest<T>): Promise<LlmGenerationResult<T>>;
}

/** @deprecated Use LlmService */
export type LLMService = LlmService;

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

export interface EmbeddingBatchResult {
  vectors: number[][];
  model: string;
  dimensions: number;
  usage: LlmTokenUsage;
}

export interface EmbeddingService {
  readonly provider: 'gemini' | 'mock';
  readonly model: string;
  readonly dimensions: number;
  embedDocuments(texts: string[]): Promise<EmbeddingBatchResult>;
  embedQuery(text: string): Promise<{ vector: number[]; model: string; dimensions: number; usage: LlmTokenUsage }>;
}

export interface RerankCandidateInput {
  chunk: DocumentChunkDTO;
  vectorScore: number | null;
  bm25Score: number | null;
  rrfScore: number;
  sourceTierBoost: number;
  exactIdentifierMatch: boolean;
  matchSources: Array<'vector' | 'bm25' | 'identifier'>;
}

export interface RerankScoreOutput {
  rerankScore: number;
  finalScore: number;
  reasons: string[];
}

export interface RerankerService {
  readonly name: string;
  rerank(
    query: string,
    candidates: RerankCandidateInput[],
    filters?: RetrievalFilters
  ): Promise<Map<string, RerankScoreOutput>>;
}

export interface ExtractedTextPage {
  pageNumber?: number;
  text: string;
}

export interface ExtractedDocumentContent {
  pages: ExtractedTextPage[];
  plainText: string;
  pageCount?: number;
  charCount: number;
  extractorVersion: string;
  warnings: string[];
  needsReview: boolean;
}

export interface DocumentParserService {
  extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocumentContent>;
}
