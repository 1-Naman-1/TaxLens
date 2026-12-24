/**
 * Phase 2–6 service contracts.
 * Phase 2 implements ObjectStorageService and DocumentParserService;
 * VectorStore, Embedding, and LLM services remain interfaces until Phases 4–6.
 */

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

export interface VectorSearchFilter {
  documentTypes?: string[];
  actOrRulesNames?: string[];
  effectiveOnOrBefore?: Date;
  effectiveOnOrAfter?: Date;
}

export interface VectorChunkPayload {
  id: string;
  documentId: string;
  provisionId?: string;
  provisionVersionId?: string;
  text: string;
  score?: number;
  metadata: Record<string, unknown>;
}

export interface VectorStoreService {
  upsertChunks(chunks: VectorChunkPayload[], embeddings: number[][]): Promise<void>;
  search(queryVector: number[], limit: number, filter?: VectorSearchFilter): Promise<VectorChunkPayload[]>;
  deleteByDocument(documentId: string): Promise<void>;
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

export interface LLMService {
  generateStructured<T>(prompt: string, schemaName: string): Promise<LlmGenerationResult<T>>;
}

export interface EmbeddingService {
  embedTexts(texts: string[]): Promise<{ vectors: number[][]; usage: LlmTokenUsage }>;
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
