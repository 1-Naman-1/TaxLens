import { getEnv } from '../../config/env.js';
import {
  DocumentChunk,
  toDocumentChunkDTO,
  type DocumentChunkDTO,
} from '../../models/DocumentChunk.js';
import type {
  KeywordSearchHit,
  KeywordSearchService,
  RetrievalFilters,
} from '../interfaces/index.js';
import {
  dateToUtcEndTs,
  dateToUtcStartTs,
  matchesTemporalFilter,
  parseTargetDateWindow,
} from '../vector/temporalFilter.js';
import {
  doesIdentifierMatch,
  extractExplicitQueryIdentifiers,
  tokenizeLegalText,
} from './tokenizer.js';
import { AppError } from '../../utils/errors.js';

export interface Bm25Config {
  k1?: number;
  b?: number;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildMongoChunkFilter(filters?: RetrievalFilters): Record<string, unknown> {
  const mongoFilter: Record<string, unknown> = {};
  if (!filters) return mongoFilter;

  if (filters.actOrRulesName && filters.actOrRulesName.trim().length > 0) {
    mongoFilter['metadata.actOrRulesName'] = filters.actOrRulesName.trim();
  }
  if (filters.documentTypes && filters.documentTypes.length > 0) {
    mongoFilter['metadata.documentType'] = { $in: filters.documentTypes };
  }
  if (typeof filters.maxSourceTier === 'number') {
    mongoFilter['metadata.sourceTier'] = { $lte: filters.maxSourceTier };
  }
  if (filters.identifier && filters.identifier.trim().length > 0) {
    mongoFilter['metadata.identifier'] = new RegExp(
      `^${escapeRegex(filters.identifier.trim())}$`,
      'i'
    );
  }
  return mongoFilter;
}

/**
 * Computes Okapi BM25 scores over an in-memory array of DocumentChunkDTO candidates.
 * Exported directly so both the MongoDB-backed adapter and unit tests share exact math.
 */
export function scoreChunksWithBm25(
  query: string,
  chunks: DocumentChunkDTO[],
  config?: Bm25Config
): KeywordSearchHit[] {
  const k1 = config?.k1 ?? 1.5;
  const b = config?.b ?? 0.75;
  const queryTokens = tokenizeLegalText(query);
  const uniqueQueryTerms = Array.from(new Set(queryTokens));
  const queryIdentifiers = extractExplicitQueryIdentifiers(query);

  if (chunks.length === 0 || (uniqueQueryTerms.length === 0 && queryIdentifiers.length === 0)) {
    return [];
  }

  // Tokenize each document (contextualizedText + identifier metadata)
  const docTokenCounts: Array<{
    chunk: DocumentChunkDTO;
    length: number;
    tf: Map<string, number>;
  }> = [];

  const df = new Map<string, number>();
  let totalLength = 0;

  for (const chunk of chunks) {
    const combinedText = [
      chunk.contextualizedText,
      chunk.metadata.identifier ?? '',
      chunk.metadata.actOrRulesName ?? '',
    ].join(' ');
    const tokens = tokenizeLegalText(combinedText);
    const tf = new Map<string, number>();
    for (const token of tokens) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    for (const uniqueToken of tf.keys()) {
      df.set(uniqueToken, (df.get(uniqueToken) ?? 0) + 1);
    }
    totalLength += tokens.length;
    docTokenCounts.push({ chunk, length: tokens.length, tf });
  }

  const N = chunks.length;
  const avgDocLength = Math.max(1, totalLength / N);

  const hits: KeywordSearchHit[] = [];
  for (const doc of docTokenCounts) {
    let score = 0;
    const matchedTerms: string[] = [];

    for (const term of uniqueQueryTerms) {
      const freq = doc.tf.get(term) ?? 0;
      if (freq === 0) continue;
      matchedTerms.push(term);

      const docFreq = df.get(term) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const numerator = freq * (k1 + 1);
      const denominator = freq + k1 * (1 - b + (b * doc.length) / avgDocLength);
      score += idf * (numerator / denominator);
    }

    const idMatch = doesIdentifierMatch(doc.chunk.metadata.identifier, queryIdentifiers);
    if (idMatch.exact) {
      // Strong deterministic signal for exact section/rule identifier match
      score += 4.5;
    } else if (idMatch.baseMatch) {
      score += 2.0;
    }

    if (score > 0 || idMatch.exact || idMatch.baseMatch) {
      hits.push({
        chunkId: doc.chunk.id,
        chunk: doc.chunk,
        score,
        matchedTerms,
        exactIdentifierMatch: idMatch.exact,
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/**
 * Free-tier-reliable local BM25 keyword search operating over metadata-filtered
 * MongoDB DocumentChunk records without requiring a manually created Atlas Search index.
 */
export class LocalBm25KeywordSearchService implements KeywordSearchService {
  readonly provider = 'bm25_local' as const;
  private readonly config: Bm25Config;

  constructor(config?: Bm25Config) {
    this.config = config ?? {};
  }

  async search(
    query: string,
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<KeywordSearchHit[]> {
    const mongoFilter = buildMongoChunkFilter(filters);
    const docs = await DocumentChunk.find(mongoFilter);

    const filteredDtos = docs
      .map(toDocumentChunkDTO)
      .filter((dto) => {
        const temporal = matchesTemporalFilter(
          dateToUtcStartTs(dto.metadata.validFrom),
          dateToUtcEndTs(dto.metadata.validUntil),
          filters
        );
        return temporal.matches;
      });

    const hits = scoreChunksWithBm25(query, filteredDtos, this.config);
    return hits.slice(0, Math.max(1, limit));
  }
}

/**
 * Optional MongoDB Atlas Search ($search) adapter selectable via
 * KEYWORD_SEARCH_PROVIDER=atlas_search. Fails cleanly if the index is not configured.
 */
export class AtlasKeywordSearchService implements KeywordSearchService {
  readonly provider = 'atlas_search' as const;
  private readonly indexName: string;

  constructor(indexName: string) {
    this.indexName = indexName;
  }

  async search(
    query: string,
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<KeywordSearchHit[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const compoundFilter: Record<string, unknown>[] = [];
    if (filters?.actOrRulesName) {
      compoundFilter.push({
        equals: { path: 'metadata.actOrRulesName', value: filters.actOrRulesName.trim() },
      });
    }
    if (filters?.documentTypes && filters.documentTypes.length > 0) {
      compoundFilter.push({
        in: { path: 'metadata.documentType', value: filters.documentTypes },
      });
    }
    if (typeof filters?.maxSourceTier === 'number') {
      compoundFilter.push({
        range: { path: 'metadata.sourceTier', lte: filters.maxSourceTier },
      });
    }

    try {
      const pipeline: Record<string, unknown>[] = [
        {
          $search: {
            index: this.indexName,
            compound: {
              must: [
                {
                  text: {
                    query: trimmed,
                    path: ['contextualizedText', 'chunkText', 'metadata.identifier'],
                  },
                },
              ],
              ...(compoundFilter.length > 0 ? { filter: compoundFilter } : {}),
            },
          },
        },
        { $addFields: { searchScore: { $meta: 'searchScore' } } },
        { $limit: Math.max(1, limit * 2) },
      ];

      const rawDocs = await DocumentChunk.aggregate(pipeline as never[]);
      const queryIdentifiers = extractExplicitQueryIdentifiers(trimmed);
      const targetWindow = parseTargetDateWindow(filters?.targetDate);

      const hits: KeywordSearchHit[] = [];
      for (const raw of rawDocs) {
        const dto: DocumentChunkDTO = {
          id: String(raw._id),
          legalDocumentId: String(raw.legalDocumentId),
          provisionId: raw.provisionId ? String(raw.provisionId) : null,
          provisionVersionId: raw.provisionVersionId ? String(raw.provisionVersionId) : null,
          chunkIndex: raw.chunkIndex,
          chunkText: raw.chunkText,
          contextualizedText: raw.contextualizedText,
          contentHash: raw.contentHash,
          pageRange: raw.pageRange ?? null,
          headingPath: raw.headingPath ?? [],
          metadata: raw.metadata,
          embeddingStatus: raw.embeddingStatus,
          embeddingModel: raw.embeddingModel ?? null,
          embeddingDimensions: raw.embeddingDimensions ?? null,
          qdrantPointId: raw.qdrantPointId,
          tokenCountEstimate: raw.tokenCountEstimate,
          createdAt: raw.createdAt,
          updatedAt: raw.updatedAt,
        };

        if (targetWindow) {
          const temporal = matchesTemporalFilter(
            dateToUtcStartTs(dto.metadata.validFrom),
            dateToUtcEndTs(dto.metadata.validUntil),
            filters
          );
          if (!temporal.matches) continue;
        }

        const idMatch = doesIdentifierMatch(dto.metadata.identifier, queryIdentifiers);
        hits.push({
          chunkId: dto.id,
          chunk: dto,
          score: typeof raw.searchScore === 'number' ? raw.searchScore : 0,
          matchedTerms: [],
          exactIdentifierMatch: idMatch.exact,
        });
      }

      return hits.slice(0, Math.max(1, limit));
    } catch (err) {
      throw new AppError(
        503,
        'ATLAS_SEARCH_ERROR',
        `Atlas Search query failed on index "${this.indexName}". Verify index setup or use KEYWORD_SEARCH_PROVIDER=bm25_local.`,
        { error: err instanceof Error ? err.message : String(err) }
      );
    }
  }
}

export function createKeywordSearchService(
  overrideProvider?: 'bm25_local' | 'atlas_search'
): KeywordSearchService {
  const env = getEnv();
  const provider = overrideProvider ?? env.KEYWORD_SEARCH_PROVIDER;

  if (provider === 'atlas_search') {
    return new AtlasKeywordSearchService(env.ATLAS_SEARCH_INDEX_NAME);
  }
  return new LocalBm25KeywordSearchService();
}
