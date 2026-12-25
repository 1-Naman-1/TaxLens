import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { DocumentChunk } from '../../models/DocumentChunk.js';
import { LegalDocument } from '../../models/LegalDocument.js';
import type { RetrievalFilters } from '../interfaces/index.js';
import type { HybridRetrievalResult } from './hybridRetriever.js';

export const DEFAULT_RETRIEVAL_CACHE_MAX_ENTRIES = 100;
export const DEFAULT_RETRIEVAL_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

interface CacheEntry {
  value: HybridRetrievalResult;
  expiresAt: number;
  corpusEpoch: number;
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

function normalizeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeFiltersForKey(filters?: RetrievalFilters): Record<string, unknown> {
  if (!filters) return {};
  const targetDateIso =
    filters.targetDate instanceof Date
      ? filters.targetDate.toISOString().slice(0, 10)
      : typeof filters.targetDate === 'string' && filters.targetDate.trim()
        ? filters.targetDate.trim()
        : null;

  return {
    actOrRulesName: filters.actOrRulesName?.trim() || null,
    documentTypes: filters.documentTypes ? [...filters.documentTypes].sort() : null,
    maxSourceTier: filters.maxSourceTier ?? null,
    identifier: filters.identifier?.trim().toLowerCase() || null,
    targetDate: targetDateIso,
    includeUnknownDates: Boolean(filters.includeUnknownDates),
  };
}

/**
 * Computes a deterministic cache key from normalized query, filters, budget params, and corpus version.
 */
export function buildRetrievalCacheKey(params: {
  query: string;
  filters?: RetrievalFilters;
  topK: number;
  expandParentContext: boolean;
  maxContextChars: number;
  corpusVersion: string;
}): string {
  const canonical = JSON.stringify({
    q: normalizeQuery(params.query),
    f: normalizeFiltersForKey(params.filters),
    topK: params.topK,
    expand: params.expandParentContext,
    maxChars: params.maxContextChars,
    v: params.corpusVersion,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Bounded LRU + TTL cache for stable hybrid retrieval responses (FR-15).
 * Automatically invalidates whenever any LegalDocument or DocumentChunk is indexed/rebuilt.
 */
export class RetrievalLruCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private corpusEpoch = 1;
  private hits = 0;
  private misses = 0;
  private invalidations = 0;

  constructor(
    options: { maxEntries?: number; ttlMs?: number } = {}
  ) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_RETRIEVAL_CACHE_MAX_ENTRIES);
    this.ttlMs = Math.max(1000, options.ttlMs ?? DEFAULT_RETRIEVAL_CACHE_TTL_MS);
  }

  getEpoch(): number {
    return this.corpusEpoch;
  }

  get(key: string): HybridRetrievalResult | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }

    if (entry.corpusEpoch !== this.corpusEpoch || entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }

    // Refresh recency for LRU ordering
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: HybridRetrievalResult): void {
    if (value.degraded) {
      // Never cache degraded/partial outage responses
      return;
    }

    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + this.ttlMs,
      corpusEpoch: this.corpusEpoch,
    });
  }

  invalidateAll(): void {
    this.corpusEpoch += 1;
    this.invalidations += 1;
    this.store.clear();
  }

  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.invalidations = 0;
  }

  getStats(): RetrievalCacheStats {
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      ttlMs: this.ttlMs,
      hits: this.hits,
      misses: this.misses,
      invalidations: this.invalidations,
      corpusEpoch: this.corpusEpoch,
    };
  }
}

export const globalRetrievalCache = new RetrievalLruCache();

/**
 * Invalidates cached retrieval results whenever corpus documents or chunks change.
 */
export function invalidateRetrievalCache(): void {
  globalRetrievalCache.invalidateAll();
}

export function getRetrievalCacheStats(): RetrievalCacheStats {
  return globalRetrievalCache.getStats();
}

/**
 * Derives a lightweight corpus version string using the in-memory epoch plus
 * latest LegalDocument/DocumentChunk updatedAt and counts when available.
 * Safe in unit tests with partial Mongoose mocks.
 */
export async function computeCorpusVersionSignature(
  cache: RetrievalLruCache = globalRetrievalCache
): Promise<string> {
  const epoch = cache.getEpoch();
  if (mongoose.connection.readyState !== 1) {
    // Avoid Mongoose query buffering hangs when disconnected (e.g., offline unit tests)
    return `e${epoch}:disconnected`;
  }
  try {
    const [docCount, chunkCount, latestDoc, latestChunk] = await Promise.all([
      typeof LegalDocument.countDocuments === 'function'
        ? LegalDocument.countDocuments({}).catch(() => -1)
        : -1,
      typeof DocumentChunk.countDocuments === 'function'
        ? DocumentChunk.countDocuments({}).catch(() => -1)
        : -1,
      typeof LegalDocument.findOne === 'function'
        ? Promise.resolve(LegalDocument.findOne({}, { updatedAt: 1 }).sort?.({ updatedAt: -1 })).catch(
            () => null
          )
        : null,
      typeof DocumentChunk.findOne === 'function'
        ? Promise.resolve(DocumentChunk.findOne({}, { updatedAt: 1 }).sort?.({ updatedAt: -1 })).catch(
            () => null
          )
        : null,
    ]);

    const docTs =
      latestDoc && 'updatedAt' in latestDoc && latestDoc.updatedAt instanceof Date
        ? latestDoc.updatedAt.getTime()
        : 0;
    const chunkTs =
      latestChunk && 'updatedAt' in latestChunk && latestChunk.updatedAt instanceof Date
        ? latestChunk.updatedAt.getTime()
        : 0;

    return `e${epoch}:d${docCount}:${docTs}:c${chunkCount}:${chunkTs}`;
  } catch {
    return `e${epoch}`;
  }
}
