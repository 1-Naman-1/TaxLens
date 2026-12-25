export {
  DEFAULT_CHUNK_OVERLAP_CHARS,
  DEFAULT_CHUNK_TARGET_CHARS,
  buildContextHeader,
  chunkProvisionVersion,
  computeChunkContentHash,
  estimateTokenCount,
  type ChunkingInput,
  type GeneratedChunk,
  type LegalChunkerConfig,
} from './chunker.js';
export {
  doesIdentifierMatch,
  extractBaseIdentifier,
  extractExplicitQueryIdentifiers,
  normalizeIdentifier,
  tokenizeLegalText,
} from './tokenizer.js';
export {
  AtlasKeywordSearchService,
  LocalBm25KeywordSearchService,
  createKeywordSearchService,
  scoreChunksWithBm25,
  type Bm25Config,
} from './bm25.js';
export { DeterministicLegalReranker } from './reranker.js';
export {
  HybridLegalRetriever,
  SOURCE_TIER_WEIGHTS,
  computeRrfScore,
  type ExpandedContextItem,
  type HybridRetrievalResult,
  type HybridRetrieverDeps,
  type HybridSearchRequest,
  type RetrievedCandidateProvenance,
} from './hybridRetriever.js';
export {
  indexLegalDocument,
  rebuildCorpusEmbeddings,
  type CorpusRebuildSummary,
  type DocumentIndexingSummary,
  type IndexDocumentOptions,
} from './indexer.js';
export {
  DEFAULT_RETRIEVAL_CACHE_MAX_ENTRIES,
  DEFAULT_RETRIEVAL_CACHE_TTL_MS,
  RetrievalLruCache,
  buildRetrievalCacheKey,
  computeCorpusVersionSignature,
  getRetrievalCacheStats,
  globalRetrievalCache,
  invalidateRetrievalCache,
  type RetrievalCacheStats,
} from './retrievalCache.js';
