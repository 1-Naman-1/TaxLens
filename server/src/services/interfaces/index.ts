/**
 * Phase 2–6 service contracts (interfaces only in Phase 1).
 * Concrete providers (Cloudflare R2, Qdrant, Gemini, PDF/HTML parsers) are wired in later milestones.
 */

export interface StoredObjectMetadata {
  key: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
}

export interface ObjectStorageService {
  putObject(key: string, body: Buffer, contentType: string): Promise<StoredObjectMetadata>;
  getObject(key: string): Promise<Buffer>;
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

export interface ExtractedDocumentContent {
  plainText: string;
  sections: Array<{ number: string; heading: string; text: string }>;
  warnings: string[];
}

export interface DocumentParserService {
  extract(buffer: Buffer, mimeType: string): Promise<ExtractedDocumentContent>;
}
