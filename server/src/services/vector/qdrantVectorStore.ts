import { QdrantClient } from '@qdrant/js-client-rest';
import type {
  RetrievalFilters,
  VectorPointPayload,
  VectorPointRecord,
  VectorSearchHit,
  VectorStoreService,
} from '../interfaces/index.js';
import { VectorStoreError } from './errors.js';
import { parseTargetDateWindow } from './temporalFilter.js';

export interface QdrantVectorStoreOptions {
  url: string;
  apiKey?: string;
  collectionName: string;
  timeoutMs?: number;
}

const PAYLOAD_INDEX_SPECS: Array<{
  field_name: string;
  field_schema: 'keyword' | 'integer' | 'bool';
}> = [
  { field_name: 'actOrRulesName', field_schema: 'keyword' },
  { field_name: 'documentType', field_schema: 'keyword' },
  { field_name: 'sourceTier', field_schema: 'integer' },
  { field_name: 'identifier', field_schema: 'keyword' },
  { field_name: 'legalDocumentId', field_schema: 'keyword' },
  { field_name: 'provisionId', field_schema: 'keyword' },
  { field_name: 'provisionVersionId', field_schema: 'keyword' },
  { field_name: 'validFromTs', field_schema: 'integer' },
  { field_name: 'validUntilTs', field_schema: 'integer' },
  { field_name: 'hasKnownValidityDates', field_schema: 'bool' },
];

type QdrantCondition = Record<string, unknown>;

function buildQdrantFilter(filters?: RetrievalFilters): Record<string, unknown> | undefined {
  if (!filters) return undefined;
  const must: QdrantCondition[] = [];

  if (filters.actOrRulesName && filters.actOrRulesName.trim().length > 0) {
    must.push({
      key: 'actOrRulesName',
      match: { value: filters.actOrRulesName.trim() },
    });
  }

  if (filters.documentTypes && filters.documentTypes.length > 0) {
    must.push({
      key: 'documentType',
      match: { any: filters.documentTypes },
    });
  }

  if (typeof filters.maxSourceTier === 'number') {
    must.push({
      key: 'sourceTier',
      range: { lte: filters.maxSourceTier },
    });
  }

  if (filters.identifier && filters.identifier.trim().length > 0) {
    must.push({
      key: 'identifier',
      match: { value: filters.identifier.trim() },
    });
  }

  const targetWindow = parseTargetDateWindow(filters.targetDate);
  if (targetWindow) {
    // A chunk with known validity dates matches when:
    //   (validFromTs <= endTs OR validFromTs is null)
    //   AND (validUntilTs >= startTs OR validUntilTs is null)
    //   AND hasKnownValidityDates == true
    const knownDateMatch: QdrantCondition = {
      must: [
        { key: 'hasKnownValidityDates', match: { value: true } },
        {
          should: [
            { key: 'validFromTs', range: { lte: targetWindow.endTs } },
            { is_null: { key: 'validFromTs' } },
          ],
        },
        {
          should: [
            { key: 'validUntilTs', range: { gte: targetWindow.startTs } },
            { is_null: { key: 'validUntilTs' } },
          ],
        },
      ],
    };

    if (filters.includeUnknownDates) {
      must.push({
        should: [
          knownDateMatch,
          { key: 'hasKnownValidityDates', match: { value: false } },
        ],
      });
    } else {
      must.push(knownDateMatch);
    }
  }

  return must.length > 0 ? { must } : undefined;
}

/**
 * Qdrant Cloud / self-hosted REST vector store implementation.
 */
export class QdrantVectorStore implements VectorStoreService {
  readonly provider = 'qdrant' as const;
  private readonly client: QdrantClient;
  private readonly collectionName: string;
  private ensuredVectorSize: number | null = null;

  constructor(options: QdrantVectorStoreOptions) {
    if (!options.url || options.url.trim().length === 0) {
      throw new VectorStoreError(
        503,
        'VECTOR_STORE_CONFIG_MISSING',
        'QDRANT_URL is not configured. Set QDRANT_URL and QDRANT_API_KEY in server/.env or switch VECTOR_STORE_PROVIDER=memory for offline tests.'
      );
    }

    this.collectionName = options.collectionName;
    this.client = new QdrantClient({
      url: options.url.trim(),
      apiKey: options.apiKey?.trim() || undefined,
      timeout: options.timeoutMs ?? 15000,
    });
  }

  private wrapError(operation: string, err: unknown): VectorStoreError {
    if (err instanceof VectorStoreError) return err;
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    const unavailable =
      lower.includes('econnrefused') ||
      lower.includes('enotfound') ||
      lower.includes('fetch failed') ||
      lower.includes('timeout') ||
      lower.includes('503') ||
      lower.includes('502');
    return new VectorStoreError(
      unavailable ? 503 : 502,
      unavailable ? 'VECTOR_STORE_UNAVAILABLE' : 'VECTOR_STORE_ERROR',
      `Qdrant ${operation} failed: ${msg}`
    );
  }

  async ensureCollection(vectorSize: number): Promise<void> {
    if (this.ensuredVectorSize === vectorSize) {
      return;
    }

    try {
      const collectionsRes = await this.client.getCollections();
      const exists = (collectionsRes.collections ?? []).some(
        (c) => c.name === this.collectionName
      );

      if (!exists) {
        await this.client.createCollection(this.collectionName, {
          vectors: {
            size: vectorSize,
            distance: 'Cosine',
          },
        });
      } else {
        const info = await this.client.getCollection(this.collectionName);
        const vectorsConfig = info.config?.params?.vectors;
        const existingSize =
          vectorsConfig && typeof vectorsConfig === 'object' && 'size' in vectorsConfig
            ? (vectorsConfig as { size: number }).size
            : null;
        if (existingSize !== null && existingSize !== vectorSize) {
          throw new VectorStoreError(
            409,
            'VECTOR_STORE_ERROR',
            `Qdrant collection "${this.collectionName}" has vector size ${existingSize}, but embedding model produces ${vectorSize}. Recreate collection or match GEMINI_EMBEDDING_DIMENSIONS.`
          );
        }
      }

      // Ensure payload indexes idempotently
      for (const spec of PAYLOAD_INDEX_SPECS) {
        try {
          await this.client.createPayloadIndex(this.collectionName, {
            field_name: spec.field_name,
            field_schema: spec.field_schema,
            wait: true,
          });
        } catch (idxErr) {
          const msg = idxErr instanceof Error ? idxErr.message.toLowerCase() : '';
          if (!msg.includes('already exists')) {
            throw idxErr;
          }
        }
      }

      this.ensuredVectorSize = vectorSize;
    } catch (err) {
      throw this.wrapError('ensureCollection', err);
    }
  }

  async upsertPoints(points: VectorPointRecord[]): Promise<void> {
    if (points.length === 0) return;
    try {
      await this.client.upsert(this.collectionName, {
        wait: true,
        points: points.map((p) => ({
          id: p.id,
          vector: p.vector,
          payload: p.payload,
        })),
      });
    } catch (err) {
      throw this.wrapError('upsertPoints', err);
    }
  }

  async deleteByPointIds(pointIds: string[]): Promise<void> {
    if (pointIds.length === 0) return;
    try {
      await this.client.delete(this.collectionName, {
        wait: true,
        points: pointIds,
      });
    } catch (err) {
      throw this.wrapError('deleteByPointIds', err);
    }
  }

  async deleteByDocumentId(legalDocumentId: string): Promise<void> {
    try {
      await this.client.delete(this.collectionName, {
        wait: true,
        filter: {
          must: [
            {
              key: 'legalDocumentId',
              match: { value: legalDocumentId },
            },
          ],
        },
      });
    } catch (err) {
      throw this.wrapError('deleteByDocumentId', err);
    }
  }

  async search(
    queryVector: number[],
    filters: RetrievalFilters | undefined,
    limit: number
  ): Promise<VectorSearchHit[]> {
    try {
      const qdrantFilter = buildQdrantFilter(filters);
      const response = await this.client.query(this.collectionName, {
        query: queryVector,
        limit: Math.max(1, limit),
        with_payload: true,
        ...(qdrantFilter ? { filter: qdrantFilter } : {}),
      });

      return (response.points ?? []).map((hit) => {
        const payload = (hit.payload ?? {}) as VectorPointPayload;
        return {
          pointId: String(hit.id),
          chunkId: String(payload.chunkId ?? hit.id),
          score: typeof hit.score === 'number' ? hit.score : 0,
          payload,
        };
      });
    } catch (err) {
      throw this.wrapError('search', err);
    }
  }
}
