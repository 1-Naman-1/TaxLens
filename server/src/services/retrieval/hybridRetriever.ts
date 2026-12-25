import mongoose from 'mongoose';
import { getEnv } from '../../config/env.js';
import {
  DocumentChunk,
  toDocumentChunkDTO,
  type DocumentChunkDTO,
} from '../../models/DocumentChunk.js';
import {
  LegalDocument,
  type LegalDocumentDoc,
  type LegalDocumentType,
  type SourceTier,
  type VerificationStatus,
} from '../../models/LegalDocument.js';
import { Provision, type ProvisionDoc } from '../../models/Provision.js';
import { ProvisionVersion, type ProvisionVersionDoc } from '../../models/ProvisionVersion.js';
import { log } from '../../utils/logger.js';
import { createEmbeddingService } from '../embeddings/index.js';
import type {
  EmbeddingService,
  KeywordSearchService,
  RerankCandidateInput,
  RerankerService,
  RetrievalFilters,
  VectorStoreService,
} from '../interfaces/index.js';
import {
  createVectorStoreService,
  dateToUtcEndTs,
  dateToUtcStartTs,
  matchesTemporalFilter,
} from '../vector/index.js';
import { createKeywordSearchService } from './bm25.js';
import { DeterministicLegalReranker } from './reranker.js';
import {
  buildRetrievalCacheKey,
  computeCorpusVersionSignature,
  globalRetrievalCache,
  type RetrievalLruCache,
} from './retrievalCache.js';
import { doesIdentifierMatch, extractExplicitQueryIdentifiers } from './tokenizer.js';

/**
 * Transparent 5-tier source hierarchy multipliers applied after RRF merging
 * so explanatory FAQs never outrank equally relevant enacted legislation.
 */
export const SOURCE_TIER_WEIGHTS: Record<SourceTier, number> = {
  1: 1.15, // STATUTE
  2: 1.08, // RULES
  3: 1.0, // NOTIFICATION_CIRCULAR
  4: 0.9, // FORMS_GUIDANCE
  5: 0.8, // FAQ_EXPLANATORY
};

const CHILD_PROVISION_TYPES = new Set([
  'SUBSECTION',
  'CLAUSE',
  'PROVISO',
  'EXPLANATION',
  'SUBRULE',
  'PARAGRAPH',
]);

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
  validFrom: Date | null;
  validUntil: Date | null;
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

export interface HybridRetrievalResult {
  query: string;
  detectedIdentifiers: string[];
  filters: RetrievalFilters;
  candidates: RetrievedCandidateProvenance[];
  totalMergedCandidates: number;
  contextCharsUsed: number;
  maxContextChars: number;
  degraded: boolean;
  degradedReasons: string[];
  cacheHit?: boolean;
  providers: {
    embeddingModel: string | null;
    vectorStore: string;
    keywordSearch: string;
    reranker: string;
  };
  durationMs: number;
}

export interface HybridRetrieverDeps {
  embeddingService?: EmbeddingService;
  vectorStore?: VectorStoreService;
  keywordSearch?: KeywordSearchService;
  reranker?: RerankerService;
  rrfK?: number;
  vectorWeight?: number;
  bm25Weight?: number;
  defaultTopK?: number;
  maxTopK?: number;
  maxContextChars?: number;
  /** Optional cache instance or false to bypass caching. Defaults to globalRetrievalCache. */
  cache?: RetrievalLruCache | false;
}

export interface HybridSearchRequest {
  query: string;
  filters?: RetrievalFilters;
  topK?: number;
  expandParentContext?: boolean;
  maxContextChars?: number;
}

/**
 * Computes Reciprocal Rank Fusion score:
 *   rrfScore = w_vec / (k + rank_vec) + w_bm25 / (k + rank_bm25)
 */
export function computeRrfScore(
  vectorRank: number | null,
  bm25Rank: number | null,
  rrfK = 60,
  vectorWeight = 1.0,
  bm25Weight = 1.2
): number {
  let score = 0;
  if (vectorRank !== null && vectorRank > 0) {
    score += vectorWeight / (rrfK + vectorRank);
  }
  if (bm25Rank !== null && bm25Rank > 0) {
    score += bm25Weight / (rrfK + bm25Rank);
  }
  return score;
}

/**
 * Hybrid legal retrieval pipeline implementing PRD Section 8.4 and FR-07:
 * 1. Dual-path Vector (Qdrant) + Keyword (BM25) search with identical metadata filters
 * 2. Reciprocal Rank Fusion (RRF) candidate merging & deduplication
 * 3. Transparent 5-tier Source Authority adjustment
 * 4. Deterministic multi-feature reranking (behind RerankerService interface)
 * 5. Parent-provision + verified DEFINED_IN context expansion
 * 6. Bounded topK & maxContextChars budget with full source provenance
 */
export class HybridLegalRetriever {
  private readonly deps: HybridRetrieverDeps;

  constructor(deps?: HybridRetrieverDeps) {
    this.deps = deps ?? {};
  }

  async search(request: HybridSearchRequest): Promise<HybridRetrievalResult> {
    const startedAt = Date.now();
    const env = getEnv();

    const rrfK = this.deps.rrfK ?? env.RETRIEVAL_RRF_K;
    const vectorWeight = this.deps.vectorWeight ?? env.RETRIEVAL_VECTOR_WEIGHT;
    const bm25Weight = this.deps.bm25Weight ?? env.RETRIEVAL_BM25_WEIGHT;
    const maxTopK = this.deps.maxTopK ?? env.RETRIEVAL_MAX_TOP_K;
    const topK = Math.min(maxTopK, Math.max(1, request.topK ?? this.deps.defaultTopK ?? env.RETRIEVAL_DEFAULT_TOP_K));
    const maxContextChars = Math.min(
      100_000,
      Math.max(500, request.maxContextChars ?? this.deps.maxContextChars ?? env.RETRIEVAL_MAX_CONTEXT_CHARS)
    );
    const expandParentContext = request.expandParentContext !== false;
    const filters: RetrievalFilters = request.filters ?? {};
    const detectedIdentifiers = extractExplicitQueryIdentifiers(request.query);
    const candidatePoolLimit = Math.max(topK * 3, 24);

    // Safe LRU + TTL retrieval cache (FR-15), automatically invalidated on corpus changes.
    // Enabled globally when connected to MongoDB, or whenever an explicit cache instance is injected.
    const cache =
      this.deps.cache === false
        ? null
        : this.deps.cache !== undefined
          ? this.deps.cache
          : mongoose.connection.readyState === 1
            ? globalRetrievalCache
            : null;
    let cacheKey: string | null = null;
    if (cache) {
      const corpusVersion = await computeCorpusVersionSignature(cache);
      cacheKey = buildRetrievalCacheKey({
        query: request.query,
        filters,
        topK,
        expandParentContext,
        maxContextChars,
        corpusVersion,
      });
      const cached = cache.get(cacheKey);
      if (cached) {
        return {
          ...cached,
          cacheHit: true,
          durationMs: Date.now() - startedAt,
        };
      }
    }

    const degradedReasons: string[] = [];
    let embeddingModel: string | null = null;

    const keywordSearch = this.deps.keywordSearch ?? createKeywordSearchService();
    const reranker = this.deps.reranker ?? new DeterministicLegalReranker();

    let vectorStore: VectorStoreService | null = this.deps.vectorStore ?? null;
    if (!vectorStore) {
      try {
        vectorStore = createVectorStoreService();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        degradedReasons.push(`Vector store unavailable: ${msg}`);
        log('warn', 'Hybrid retrieval degraded: vector store initialization failed', { error: msg });
      }
    }

    let embeddingService: EmbeddingService | null = this.deps.embeddingService ?? null;
    if (!embeddingService && vectorStore) {
      try {
        embeddingService = createEmbeddingService();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        degradedReasons.push(`Embedding service unavailable: ${msg}`);
        log('warn', 'Hybrid retrieval degraded: embedding service initialization failed', { error: msg });
      }
    }

    // 1. Run Vector Search + BM25 Keyword Search in parallel with identical filters
    const vectorPromise = (async () => {
      if (!vectorStore || !embeddingService) return [];
      try {
        const queryEmb = await embeddingService.embedQuery(request.query);
        embeddingModel = queryEmb.model;
        return await vectorStore.search(queryEmb.vector, filters, candidatePoolLimit);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        degradedReasons.push(`Vector search degraded: ${msg}`);
        log('warn', 'Hybrid retrieval degraded during vector search', { error: msg });
        return [];
      }
    })();

    const bm25Promise = (async () => {
      try {
        return await keywordSearch.search(request.query, filters, candidatePoolLimit);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        degradedReasons.push(`Keyword search degraded: ${msg}`);
        log('warn', 'Hybrid retrieval degraded during keyword search', { error: msg });
        return [];
      }
    })();

    const [vectorHits, bm25Hits] = await Promise.all([vectorPromise, bm25Promise]);

    // 2. Merge & deduplicate by chunkId
    const mergedMap = new Map<
      string,
      {
        chunkId: string;
        chunk: DocumentChunkDTO | null;
        vectorScore: number | null;
        vectorRank: number | null;
        bm25Score: number | null;
        bm25Rank: number | null;
        exactIdentifierMatch: boolean;
      }
    >();

    vectorHits.forEach((hit, index) => {
      mergedMap.set(hit.chunkId, {
        chunkId: hit.chunkId,
        chunk: null,
        vectorScore: hit.score,
        vectorRank: index + 1,
        bm25Score: null,
        bm25Rank: null,
        exactIdentifierMatch: false,
      });
    });

    bm25Hits.forEach((hit, index) => {
      const existing = mergedMap.get(hit.chunkId);
      if (existing) {
        existing.chunk = hit.chunk;
        existing.bm25Score = hit.score;
        existing.bm25Rank = index + 1;
        existing.exactIdentifierMatch = existing.exactIdentifierMatch || hit.exactIdentifierMatch;
      } else {
        mergedMap.set(hit.chunkId, {
          chunkId: hit.chunkId,
          chunk: hit.chunk,
          vectorScore: null,
          vectorRank: null,
          bm25Score: hit.score,
          bm25Rank: index + 1,
          exactIdentifierMatch: hit.exactIdentifierMatch,
        });
      }
    });

    // Hydrate any vector-only hits missing DocumentChunkDTO
    const missingChunkIds = Array.from(mergedMap.values())
      .filter((entry) => entry.chunk === null)
      .map((entry) => entry.chunkId);

    if (missingChunkIds.length > 0) {
      const chunkDocs = await DocumentChunk.find({ _id: { $in: missingChunkIds } });
      for (const doc of chunkDocs) {
        const dto = toDocumentChunkDTO(doc);
        const entry = mergedMap.get(dto.id);
        if (entry) {
          entry.chunk = dto;
        }
      }
    }

    // Build reranker inputs for all valid hydrated candidates
    const rerankInputs: RerankCandidateInput[] = [];
    const mergedById = new Map<
      string,
      {
        chunk: DocumentChunkDTO;
        vectorScore: number | null;
        vectorRank: number | null;
        bm25Score: number | null;
        bm25Rank: number | null;
        rrfScore: number;
        sourceTierBoost: number;
        matchSources: Array<'vector' | 'bm25' | 'identifier'>;
      }
    >();

    for (const entry of mergedMap.values()) {
      if (!entry.chunk) continue;

      const idCheck = doesIdentifierMatch(entry.chunk.metadata.identifier, detectedIdentifiers);
      const exactIdMatch = entry.exactIdentifierMatch || idCheck.exact;
      const matchSources: Array<'vector' | 'bm25' | 'identifier'> = [];
      if (entry.vectorRank !== null) matchSources.push('vector');
      if (entry.bm25Rank !== null) matchSources.push('bm25');
      if (exactIdMatch) matchSources.push('identifier');

      const rrfScore = computeRrfScore(
        entry.vectorRank,
        entry.bm25Rank,
        rrfK,
        vectorWeight,
        bm25Weight
      );
      const sourceTierBoost = SOURCE_TIER_WEIGHTS[entry.chunk.metadata.sourceTier] ?? 1.0;

      rerankInputs.push({
        chunk: entry.chunk,
        vectorScore: entry.vectorScore,
        bm25Score: entry.bm25Score,
        rrfScore,
        sourceTierBoost,
        exactIdentifierMatch: exactIdMatch,
        matchSources,
      });

      mergedById.set(entry.chunk.id, {
        chunk: entry.chunk,
        vectorScore: entry.vectorScore,
        vectorRank: entry.vectorRank,
        bm25Score: entry.bm25Score,
        bm25Rank: entry.bm25Rank,
        rrfScore,
        sourceTierBoost,
        matchSources,
      });
    }

    // 3. Deterministic reranking
    const rerankScores = await reranker.rerank(request.query, rerankInputs, filters);

    const rankedEntries = Array.from(mergedById.values())
      .map((item) => {
        const rerank = rerankScores.get(item.chunk.id) ?? {
          rerankScore: 0,
          finalScore: item.rrfScore * item.sourceTierBoost,
          reasons: [],
        };
        return { item, rerank };
      })
      .sort((a, b) => b.rerank.finalScore - a.rerank.finalScore)
      .slice(0, topK);

    // 4. Hydrate LegalDocument provenance for topK
    const docIds = Array.from(new Set(rankedEntries.map((r) => r.item.chunk.legalDocumentId)));
    const legalDocs =
      docIds.length > 0
        ? await LegalDocument.find({ _id: { $in: docIds } }).select('-extractedText')
        : [];
    const docsById = new Map<string, LegalDocumentDoc>(
      legalDocs.map((d) => [d.id ?? String(d._id), d])
    );

    // 5. Optional parent-provision & verified DEFINED_IN context expansion
    const expandedByChunkId = expandParentContext
      ? await this.loadExpandedContext(
          rankedEntries.map((r) => r.item.chunk),
          filters
        )
      : new Map<string, ExpandedContextItem[]>();

    // 6. Enforce bounded maxContextChars budget (always keep at least rank #1 so empty isn't silent)
    const finalCandidates: RetrievedCandidateProvenance[] = [];
    let contextCharsUsed = 0;

    for (const { item, rerank } of rankedEntries) {
      const chunk = item.chunk;
      const expandedContext = expandedByChunkId.get(chunk.id) ?? [];
      const expandedChars = expandedContext.reduce((s, e) => s + e.text.length, 0);
      const itemChars = chunk.chunkText.length + expandedChars;

      if (finalCandidates.length > 0 && contextCharsUsed + itemChars > maxContextChars) {
        // Still allow chunk without expansion if the base chunk alone fits
        if (contextCharsUsed + chunk.chunkText.length <= maxContextChars) {
          contextCharsUsed += chunk.chunkText.length;
          finalCandidates.push(
            this.buildProvenance(chunk, docsById.get(chunk.legalDocumentId), item, rerank, [], filters)
          );
        } else {
          break;
        }
        continue;
      }

      contextCharsUsed += itemChars;
      finalCandidates.push(
        this.buildProvenance(
          chunk,
          docsById.get(chunk.legalDocumentId),
          item,
          rerank,
          expandedContext,
          filters
        )
      );
    }

    const result: HybridRetrievalResult = {
      query: request.query,
      detectedIdentifiers,
      filters,
      candidates: finalCandidates,
      totalMergedCandidates: mergedById.size,
      contextCharsUsed,
      maxContextChars,
      degraded: degradedReasons.length > 0,
      degradedReasons,
      cacheHit: false,
      providers: {
        embeddingModel,
        vectorStore: vectorStore?.provider ?? 'unavailable',
        keywordSearch: keywordSearch.provider,
        reranker: reranker.name,
      },
      durationMs: Date.now() - startedAt,
    };

    if (cache && cacheKey && !result.degraded) {
      cache.set(cacheKey, result);
    }

    return result;
  }

  private buildProvenance(
    chunk: DocumentChunkDTO,
    legalDoc: LegalDocumentDoc | undefined,
    item: {
      vectorScore: number | null;
      vectorRank: number | null;
      bm25Score: number | null;
      bm25Rank: number | null;
      rrfScore: number;
      sourceTierBoost: number;
      matchSources: Array<'vector' | 'bm25' | 'identifier'>;
    },
    rerank: { rerankScore: number; finalScore: number; reasons: string[] },
    expandedContext: ExpandedContextItem[],
    filters: RetrievalFilters
  ): RetrievedCandidateProvenance {
    const temporal = matchesTemporalFilter(
      dateToUtcStartTs(chunk.metadata.validFrom),
      dateToUtcEndTs(chunk.metadata.validUntil),
      filters
    );

    return {
      chunkId: chunk.id,
      legalDocumentId: chunk.legalDocumentId,
      documentTitle: legalDoc?.title ?? chunk.metadata.actOrRulesName ?? 'Official Legal Document',
      documentType: chunk.metadata.documentType,
      sourceTier: chunk.metadata.sourceTier,
      issuingAuthority: legalDoc?.issuingAuthority ?? 'Unknown Authority',
      officialUrl: chunk.metadata.officialUrl ?? legalDoc?.officialUrl ?? null,
      provisionId: chunk.provisionId,
      provisionVersionId: chunk.provisionVersionId,
      identifier: chunk.metadata.identifier,
      hierarchyPath: [...chunk.headingPath],
      versionNumber: chunk.metadata.versionNumber,
      versionIdentifier: chunk.metadata.versionIdentifier,
      validFrom: chunk.metadata.validFrom,
      validUntil: chunk.metadata.validUntil,
      verificationStatus: chunk.metadata.verificationStatus,
      dateMatchStatus: temporal.dateMatchStatus,
      matchedText: chunk.chunkText,
      expandedContext,
      scores: {
        vectorScore: item.vectorScore !== null ? Number(item.vectorScore.toFixed(6)) : null,
        vectorRank: item.vectorRank,
        bm25Score: item.bm25Score !== null ? Number(item.bm25Score.toFixed(6)) : null,
        bm25Rank: item.bm25Rank,
        rrfScore: Number(item.rrfScore.toFixed(6)),
        sourceTierBoost: item.sourceTierBoost,
        rerankScore: rerank.rerankScore,
        finalScore: rerank.finalScore,
        matchSources: item.matchSources,
        reasons: rerank.reasons,
      },
    };
  }

  private async loadExpandedContext(
    topChunks: DocumentChunkDTO[],
    filters?: RetrievalFilters
  ): Promise<Map<string, ExpandedContextItem[]>> {
    const result = new Map<string, ExpandedContextItem[]>();
    const provisionIds = Array.from(
      new Set(
        topChunks
          .map((c) => c.provisionId)
          .filter((id): id is string => Boolean(id))
      )
    );

    if (provisionIds.length === 0) {
      return result;
    }

    const provisions = await Provision.find({ _id: { $in: provisionIds } });
    const provisionsById = new Map<string, ProvisionDoc>(
      provisions.map((p) => [p.id ?? String(p._id), p])
    );

    const parentIds = new Set<string>();
    const definedInIds = new Set<string>();

    for (const chunk of topChunks) {
      if (!chunk.provisionId) continue;
      const prov = provisionsById.get(chunk.provisionId);
      if (!prov) continue;

      if (
        prov.parentProvisionId &&
        (CHILD_PROVISION_TYPES.has(prov.provisionType) || prov.provisionType !== 'CHAPTER')
      ) {
        parentIds.add(String(prov.parentProvisionId));
      }

      for (const ref of prov.relatedProvisionRefs ?? []) {
        if (ref.verified && ref.relationType === 'DEFINED_IN' && ref.targetProvisionId) {
          definedInIds.add(String(ref.targetProvisionId));
        }
      }
    }

    const relatedIds = Array.from(new Set([...parentIds, ...definedInIds]));
    if (relatedIds.length === 0) {
      return result;
    }

    const [relatedProvisions, relatedVersions] = await Promise.all([
      Provision.find({ _id: { $in: relatedIds } }),
      ProvisionVersion.find({ provisionId: { $in: relatedIds } }).sort({ versionNumber: -1 }),
    ]);

    const relatedProvMap = new Map<string, ProvisionDoc>(
      relatedProvisions.map((p) => [p.id ?? String(p._id), p])
    );

    const versionsByProv = new Map<string, ProvisionVersionDoc[]>();
    for (const ver of relatedVersions) {
      const pId = String(ver.provisionId);
      const list = versionsByProv.get(pId) ?? [];
      list.push(ver);
      versionsByProv.set(pId, list);
    }

    const pickContextualVersion = (provId: string): ProvisionVersionDoc | undefined => {
      const versions = versionsByProv.get(provId);
      if (!versions || versions.length === 0) return undefined;
      if (filters?.targetDate) {
        const temporalMatch = versions.find((v) => {
          const check = matchesTemporalFilter(
            dateToUtcStartTs(v.validFrom),
            dateToUtcEndTs(v.validUntil),
            { targetDate: filters.targetDate, includeUnknownDates: false }
          );
          return check.matches;
        });
        if (temporalMatch) return temporalMatch;
      }
      return versions[0];
    };

    for (const chunk of topChunks) {
      if (!chunk.provisionId) continue;
      const prov = provisionsById.get(chunk.provisionId);
      if (!prov) continue;

      const items: ExpandedContextItem[] = [];

      if (prov.parentProvisionId) {
        const parentId = String(prov.parentProvisionId);
        const parentProv = relatedProvMap.get(parentId);
        if (parentProv) {
          const parentVer = pickContextualVersion(parentId);
          const snippet = parentVer?.exactText
            ? parentVer.exactText.length > 600
              ? `${parentVer.exactText.slice(0, 600).trim()}...`
              : parentVer.exactText
            : parentProv.heading ?? '';
          items.push({
            relation: 'PARENT_PROVISION',
            provisionId: parentId,
            identifier: parentProv.identifier,
            heading: parentProv.heading ?? null,
            provisionType: parentProv.provisionType,
            versionIdentifier: parentVer?.versionIdentifier ?? null,
            text: snippet,
          });
        }
      }

      for (const ref of prov.relatedProvisionRefs ?? []) {
        if (ref.verified && ref.relationType === 'DEFINED_IN' && ref.targetProvisionId) {
          const defId = String(ref.targetProvisionId);
          const defProv = relatedProvMap.get(defId);
          if (!defProv) continue;
          const defVer = pickContextualVersion(defId);
          const snippet = defVer?.exactText
            ? defVer.exactText.length > 500
              ? `${defVer.exactText.slice(0, 500).trim()}...`
              : defVer.exactText
            : defProv.heading ?? '';
          items.push({
            relation: 'DEFINED_IN',
            provisionId: defId,
            identifier: defProv.identifier,
            heading: defProv.heading ?? null,
            provisionType: defProv.provisionType,
            versionIdentifier: defVer?.versionIdentifier ?? null,
            text: snippet,
          });
        }
      }

      if (items.length > 0) {
        result.set(chunk.id, items);
      }
    }

    return result;
  }
}
