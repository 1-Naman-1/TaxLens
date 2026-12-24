import { apiRequest } from './client';
import type {
  CorpusRebuildSummary,
  DocumentChunkStats,
  DocumentIndexingSummary,
  HybridRetrievalFilters,
  HybridRetrievalResult,
} from '../types/retrieval';

export function fetchChunkStats(): Promise<{
  statsByDocumentId: Record<string, DocumentChunkStats>;
}> {
  return apiRequest<{ statsByDocumentId: Record<string, DocumentChunkStats> }>(
    '/api/sources/chunk-stats',
    { method: 'GET' }
  );
}

export function indexSourceDocument(
  id: string,
  options?: { forceReembed?: boolean }
): Promise<{ summary: DocumentIndexingSummary }> {
  return apiRequest<{ summary: DocumentIndexingSummary }>(
    `/api/sources/${encodeURIComponent(id)}/index`,
    {
      method: 'POST',
      body: JSON.stringify({ forceReembed: Boolean(options?.forceReembed) }),
    }
  );
}

export function rebuildAllEmbeddings(options?: {
  forceReembed?: boolean;
}): Promise<{ summary: CorpusRebuildSummary }> {
  return apiRequest<{ summary: CorpusRebuildSummary }>('/api/sources/rebuild-embeddings', {
    method: 'POST',
    body: JSON.stringify({ forceReembed: Boolean(options?.forceReembed) }),
  });
}

export function searchHybridRetrieval(payload: {
  query: string;
  filters?: HybridRetrievalFilters;
  topK?: number;
  expandParentContext?: boolean;
}): Promise<HybridRetrievalResult> {
  return apiRequest<HybridRetrievalResult>('/api/retrieval/search', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
