export interface UsageBucketSummary {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  rateLimitedOrQuotaCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  byOperationType: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
  byModel: Record<string, { requests: number; inputTokens: number; outputTokens: number }>;
}

export interface UsageRecordDTO {
  id: string;
  userId: string;
  sessionId: string | null;
  provider: 'gemini' | 'mock' | 'qdrant' | 'other';
  model: string;
  operationType:
    | 'QUERY_UNDERSTANDING'
    | 'ANSWER_SYNTHESIS'
    | 'CLAIM_VERIFICATION'
    | 'EMBEDDING_DOCUMENT'
    | 'EMBEDDING_QUERY'
    | 'OTHER';
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  requestStatus: 'SUCCESS' | 'RATE_LIMITED' | 'QUOTA_EXHAUSTED' | 'TIMEOUT' | 'ERROR';
  estimatedCostInr: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
  errorCode: string | null;
  createdAt: string;
}

export interface RetrievalCacheStats {
  size: number;
  maxEntries: number;
  ttlMs: number;
  hits: number;
  misses: number;
  invalidations: number;
  corpusEpoch: number;
}

export interface UsageMetricsResponse {
  windows: {
    last24h: UsageBucketSummary;
    last7d: UsageBucketSummary;
    last30d: UsageBucketSummary;
  };
  cache: RetrievalCacheStats;
  recentLogs: UsageRecordDTO[];
  notice: string;
}

export interface ProviderStatusResponse {
  checkedAt: string;
  mongodb: {
    connected: boolean;
    state: string;
    latencyMs: number | null;
  };
  vectorStore: {
    provider: 'qdrant' | 'memory';
    configured: boolean;
    connected: boolean;
    collection: string;
    pointCount: number | null;
    message: string;
  };
  storage: {
    provider: 'local' | 'supabase' | 'r2';
    configured: boolean;
  };
  llm: {
    provider: 'gemini' | 'mock';
    model: string;
    configured: boolean;
    lastErrorAt: string | null;
    lastErrorStatus: string | null;
    lastErrorCode: string | null;
  };
  embeddings: {
    provider: 'gemini' | 'mock';
    model: string;
    dimensions: number;
    configured: boolean;
  };
  corpus: {
    totalDocuments: number;
    totalProvisions: number;
    totalProvisionVersions: number;
    totalChunks: number;
    indexedChunks: number;
    lastVerifiedAt: string | null;
  };
}
