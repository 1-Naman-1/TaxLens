import type { LegalDocumentType, SourceTier, VerificationStatus } from './sources';

export type EmbeddingStatus = 'PENDING' | 'INDEXED' | 'FAILED';

export interface DocumentChunkStats {
  totalChunks: number;
  indexedChunks: number;
  pendingChunks: number;
  failedChunks: number;
  embeddingModel: string | null;
  lastIndexedAt: string | null;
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

export interface ExpandedContextItem {
  relation: 'PARENT_PROVISION' | 'DEFINED_IN';
  provisionId: string;
  identifier: string;
  heading: string | null;
  provisionType: string;
  versionIdentifier: string | null;
  text: string;
}

export interface RetrievedCandidateProvenance {
  chunkId: string;
  legalDocumentId: string;
  documentTitle: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  issuingAuthority: string;
  officialUrl: string | null;
  provisionId: string | null;
  provisionVersionId: string | null;
  identifier: string | null;
  hierarchyPath: string[];
  versionNumber: number | null;
  versionIdentifier: string | null;
  validFrom: string | null;
  validUntil: string | null;
  verificationStatus: VerificationStatus;
  dateMatchStatus: 'EXACT_WINDOW' | 'OPEN_ENDED_MATCH' | 'UNKNOWN_DATE' | 'NO_DATE_FILTER';
  matchedText: string;
  expandedContext: ExpandedContextItem[];
  scores: {
    vectorScore: number | null;
    vectorRank: number | null;
    bm25Score: number | null;
    bm25Rank: number | null;
    rrfScore: number;
    sourceTierBoost: number;
    rerankScore: number;
    finalScore: number;
    matchSources: Array<'vector' | 'bm25' | 'identifier'>;
    reasons: string[];
  };
}

export interface HybridRetrievalFilters {
  actOrRulesName?: string | null;
  documentTypes?: LegalDocumentType[];
  maxSourceTier?: SourceTier;
  identifier?: string | null;
  targetDate?: string | null;
  includeUnknownDates?: boolean;
}

export interface HybridRetrievalResult {
  query: string;
  detectedIdentifiers: string[];
  filters: HybridRetrievalFilters;
  candidates: RetrievedCandidateProvenance[];
  totalMergedCandidates: number;
  contextCharsUsed: number;
  maxContextChars: number;
  degraded: boolean;
  degradedReasons: string[];
  providers: {
    embeddingModel: string | null;
    vectorStore: string;
    keywordSearch: string;
    reranker: string;
  };
  durationMs: number;
}
