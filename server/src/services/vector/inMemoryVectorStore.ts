import type {
  RetrievalFilters,
  VectorPointRecord,
  VectorSearchHit,
  VectorStoreService,
} from '../interfaces/index.js';
import { VectorStoreError } from './errors.js';
import { matchesTemporalFilter } from './temporalFilter.js';

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * In-memory Cosine-similarity vector store strictly for offline Vitest suites
 * and explicit VECTOR_STORE_PROVIDER=memory development mode.
 */
export class InMemoryVectorStore implements VectorStoreService {
  readonly provider = 'memory' as const;
  private readonly points = new Map<string, VectorPointRecord>();
  private vectorSize: number | null = null;

  async ensureCollection(vectorSize: number): Promise<void> {
    if (this.vectorSize !== null && this.vectorSize !== vectorSize) {
      throw new VectorStoreError(
        409,
        'VECTOR_STORE_ERROR',
        `InMemoryVectorStore initialized with vectorSize=${this.vectorSize}, got ${vectorSize}.`
      );
    }
    this.vectorSize = vectorSize;
  }

  async upsertPoints(points: VectorPointRecord[]): Promise<void> {
    for (const point of points) {
      if (this.vectorSize !== null && point.vector.length !== this.vectorSize) {
        throw new VectorStoreError(
          400,
          'VECTOR_STORE_ERROR',
          `Vector dimension mismatch: expected ${this.vectorSize}, got ${point.vector.length}.`
        );
      }
      this.points.set(point.id, {
        id: point.id,
        vector: [...point.vector],
        payload: { ...point.payload },
      });
    }
  }

  async deleteByPointIds(pointIds: string[]): Promise<void> {
    for (const id of pointIds) {
      this.points.delete(id);
    }
  }

  async deleteByDocumentId(legalDocumentId: string): Promise<void> {
    for (const [id, record] of this.points.entries()) {
      if (record.payload.legalDocumentId === legalDocumentId) {
        this.points.delete(id);
      }
    }
  }

  async search(
    queryVector: number[],
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<VectorSearchHit[]> {
    const matches: VectorSearchHit[] = [];

    for (const record of this.points.values()) {
      const p = record.payload;
      if (filters?.actOrRulesName && p.actOrRulesName !== filters.actOrRulesName.trim()) {
        continue;
      }
      if (
        filters?.documentTypes &&
        filters.documentTypes.length > 0 &&
        !filters.documentTypes.includes(p.documentType)
      ) {
        continue;
      }
      if (typeof filters?.maxSourceTier === 'number' && p.sourceTier > filters.maxSourceTier) {
        continue;
      }
      if (filters?.identifier && p.identifier !== filters.identifier.trim()) {
        continue;
      }
      const temporal = matchesTemporalFilter(p.validFromTs, p.validUntilTs, filters);
      if (!temporal.matches) {
        continue;
      }

      matches.push({
        pointId: record.id,
        chunkId: p.chunkId,
        score: cosineSimilarity(queryVector, record.vector),
        payload: { ...p },
      });
    }

    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, Math.max(1, limit));
  }

  size(): number {
    return this.points.size;
  }

  clear(): void {
    this.points.clear();
  }
}
