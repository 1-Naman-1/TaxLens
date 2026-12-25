import bcrypt from 'bcryptjs';
import { QdrantClient } from '@qdrant/js-client-rest';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { getDatabaseStatus } from '../db/mongo.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { validateBody } from '../middleware/validateRequest.js';
import { DocumentChunk } from '../models/DocumentChunk.js';
import { LegalDocument } from '../models/LegalDocument.js';
import { Provision } from '../models/Provision.js';
import { ProvisionVersion } from '../models/ProvisionVersion.js';
import { UsageRecord, toUsageRecordDTO } from '../models/UsageRecord.js';
import { User } from '../models/User.js';
import { getRetrievalCacheStats } from '../services/retrieval/index.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { AUTH_COOKIE_NAME, getAuthCookieOptions } from '../utils/jwt.js';

export const settingsRouter = Router();

settingsRouter.use(requireAuth);

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required.').max(256),
    newPassword: z
      .string()
      .min(10, 'New password must be at least 10 characters long.')
      .max(256, 'New password must not exceed 256 characters.'),
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'New password must be different from your current password.',
    path: ['newPassword'],
  });

/**
 * POST /api/settings/change-password
 * Verifies current password against bcrypt hash, updates passwordHash,
 * and clears the session cookie so the user re-authenticates cleanly.
 */
settingsRouter.post(
  '/change-password',
  validateBody(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const body = req.body as z.infer<typeof changePasswordSchema>;
    const user = await User.findById(req.user!.id).select('+passwordHash');
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'Account not found.');
    }

    const matches = await bcrypt.compare(body.currentPassword, user.passwordHash);
    if (!matches) {
      throw new AppError(401, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
    }

    user.passwordHash = await bcrypt.hash(body.newPassword, 12);
    await user.save();

    res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions(true));
    res.status(200).json({
      message: 'Password updated successfully. Please sign in again with your new password.',
    });
  })
);

interface UsageBucketSummary {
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

function aggregateUsageRecords(
  records: Array<{
    operationType: string;
    model: string;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    requestStatus: string;
  }>
): UsageBucketSummary {
  const bucket: UsageBucketSummary = {
    totalRequests: records.length,
    successCount: 0,
    errorCount: 0,
    rateLimitedOrQuotaCount: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    byOperationType: {},
    byModel: {},
  };

  for (const r of records) {
    const inTok = typeof r.inputTokens === 'number' ? r.inputTokens : 0;
    const outTok = typeof r.outputTokens === 'number' ? r.outputTokens : 0;
    const totTok =
      typeof r.totalTokens === 'number' ? r.totalTokens : inTok + outTok;

    bucket.totalInputTokens += inTok;
    bucket.totalOutputTokens += outTok;
    bucket.totalTokens += totTok;

    if (r.requestStatus === 'SUCCESS') {
      bucket.successCount += 1;
    } else {
      bucket.errorCount += 1;
      if (r.requestStatus === 'RATE_LIMITED' || r.requestStatus === 'QUOTA_EXHAUSTED') {
        bucket.rateLimitedOrQuotaCount += 1;
      }
    }

    const opEntry =
      bucket.byOperationType[r.operationType] ??
      (bucket.byOperationType[r.operationType] = {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
    opEntry.requests += 1;
    opEntry.inputTokens += inTok;
    opEntry.outputTokens += outTok;

    const modelEntry =
      bucket.byModel[r.model] ??
      (bucket.byModel[r.model] = {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
      });
    modelEntry.requests += 1;
    modelEntry.inputTokens += inTok;
    modelEntry.outputTokens += outTok;
  }

  return bucket;
}

/**
 * GET /api/settings/usage
 * Aggregates UsageRecord metrics across 24h, 7d, and 30d windows plus recent 20 logs.
 */
settingsRouter.get(
  '/usage',
  asyncHandler(async (req, res) => {
    const userId = new mongoose.Types.ObjectId(req.user!.id);
    const now = Date.now();
    const cutoff24h = new Date(now - 24 * 60 * 60 * 1000);
    const cutoff7d = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const cutoff30d = new Date(now - 30 * 24 * 60 * 60 * 1000);

    const [records30d, recentLogs] = await Promise.all([
      UsageRecord.find({ userId, createdAt: { $gte: cutoff30d } }).sort({ createdAt: -1 }),
      UsageRecord.find({ userId }).sort({ createdAt: -1 }).limit(20),
    ]);

    const records7d = records30d.filter((r) => r.createdAt >= cutoff7d);
    const records24h = records30d.filter((r) => r.createdAt >= cutoff24h);

    const dto24h = records24h.map(toUsageRecordDTO);
    const dto7d = records7d.map(toUsageRecordDTO);
    const dto30d = records30d.map(toUsageRecordDTO);

    res.status(200).json({
      windows: {
        last24h: aggregateUsageRecords(dto24h),
        last7d: aggregateUsageRecords(dto7d),
        last30d: aggregateUsageRecords(dto30d),
      },
      cache: getRetrievalCacheStats(),
      recentLogs: recentLogs.map(toUsageRecordDTO),
      notice:
        'External AI and hosting providers enforce free-tier rate limits and daily quotas. TaxLens does not promise unlimited free usage.',
    });
  })
);

/**
 * GET /api/settings/provider-status
 * Live non-destructive health & configuration summary for MongoDB, Vector Store,
 * Document Storage, LLM/Embedding providers, and Corpus stats.
 * NEVER exposes raw API keys, URIs, passwords, or secrets.
 */
settingsRouter.get(
  '/provider-status',
  asyncHandler(async (req, res) => {
    const env = getEnv();
    const userId = new mongoose.Types.ObjectId(req.user!.id);

    // 1. MongoDB status + ping latency
    const dbStatus = getDatabaseStatus();
    let mongoLatencyMs: number | null = null;
    if (dbStatus.connected && mongoose.connection.db) {
      const start = Date.now();
      try {
        await mongoose.connection.db.admin().ping();
        mongoLatencyMs = Date.now() - start;
      } catch {
        mongoLatencyMs = null;
      }
    }

    // 2. Corpus counts & indexed chunk count
    const [
      totalDocuments,
      totalProvisions,
      totalProvisionVersions,
      indexedChunks,
      totalChunks,
      lastVerifiedDoc,
      lastErrorRecord,
    ] = await Promise.all([
      LegalDocument.countDocuments({}).catch(() => 0),
      Provision.countDocuments({}).catch(() => 0),
      ProvisionVersion.countDocuments({}).catch(() => 0),
      DocumentChunk.countDocuments({ embeddingStatus: 'INDEXED' }).catch(() => 0),
      DocumentChunk.countDocuments({}).catch(() => 0),
      LegalDocument.findOne({ verificationStatus: 'VERIFIED', lastVerifiedAt: { $ne: null } })
        .sort({ lastVerifiedAt: -1 })
        .select('lastVerifiedAt')
        .catch(() => null),
      UsageRecord.findOne({
        userId,
        requestStatus: { $in: ['RATE_LIMITED', 'QUOTA_EXHAUSTED', 'TIMEOUT', 'ERROR'] },
      })
        .sort({ createdAt: -1 })
        .select('requestStatus errorCode createdAt')
        .catch(() => null),
    ]);

    // 3. Vector Store non-destructive health probe
    let vectorStatus: {
      provider: 'qdrant' | 'memory';
      configured: boolean;
      connected: boolean;
      collection: string;
      pointCount: number | null;
      message: string;
    };

    if (env.VECTOR_STORE_PROVIDER === 'memory') {
      vectorStatus = {
        provider: 'memory',
        configured: true,
        connected: true,
        collection: 'in-memory',
        pointCount: indexedChunks,
        message: 'Offline in-memory vector store active (non-persistent).',
      };
    } else if (!env.QDRANT_URL) {
      vectorStatus = {
        provider: 'qdrant',
        configured: false,
        connected: false,
        collection: env.QDRANT_COLLECTION,
        pointCount: null,
        message: 'Qdrant URL is not configured.',
      };
    } else {
      try {
        const client = new QdrantClient({
          url: env.QDRANT_URL,
          apiKey: env.QDRANT_API_KEY || undefined,
          timeout: Math.min(5000, env.QDRANT_TIMEOUT_MS),
        });
        const info = await client.getCollection(env.QDRANT_COLLECTION);
        vectorStatus = {
          provider: 'qdrant',
          configured: true,
          connected: true,
          collection: env.QDRANT_COLLECTION,
          pointCount: typeof info.points_count === 'number' ? info.points_count : null,
          message: 'Qdrant collection reachable.',
        };
      } catch {
        vectorStatus = {
          provider: 'qdrant',
          configured: true,
          connected: false,
          collection: env.QDRANT_COLLECTION,
          pointCount: null,
          message: 'Qdrant collection unreachable or not initialized yet.',
        };
      }
    }

    // 4. Document Storage config check (never return bucket secrets/keys)
    let storageConfigured = false;
    if (env.STORAGE_PROVIDER === 'local') {
      storageConfigured = true;
    } else if (env.STORAGE_PROVIDER === 'supabase') {
      storageConfigured = Boolean(
        env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_STORAGE_BUCKET
      );
    } else if (env.STORAGE_PROVIDER === 'r2') {
      storageConfigured = Boolean(
        (env.R2_ACCOUNT_ID || env.R2_ENDPOINT) &&
          env.R2_ACCESS_KEY_ID &&
          env.R2_SECRET_ACCESS_KEY &&
          env.R2_BUCKET
      );
    }

    // 5. LLM & Embedding config check
    const llmConfigured =
      env.LLM_PROVIDER === 'mock' || Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim());
    const embeddingConfigured =
      env.EMBEDDING_PROVIDER === 'mock' || Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim());

    res.status(200).json({
      checkedAt: new Date().toISOString(),
      mongodb: {
        connected: dbStatus.connected,
        state: dbStatus.state,
        latencyMs: mongoLatencyMs,
      },
      vectorStore: vectorStatus,
      storage: {
        provider: env.STORAGE_PROVIDER,
        configured: storageConfigured,
      },
      llm: {
        provider: env.LLM_PROVIDER,
        model: env.LLM_PROVIDER === 'mock' ? 'mock-deterministic-v1' : env.GEMINI_MODEL,
        configured: llmConfigured,
        lastErrorAt: lastErrorRecord?.createdAt ?? null,
        lastErrorStatus: lastErrorRecord?.requestStatus ?? null,
        lastErrorCode: lastErrorRecord?.errorCode ?? null,
      },
      embeddings: {
        provider: env.EMBEDDING_PROVIDER,
        model:
          env.EMBEDDING_PROVIDER === 'mock'
            ? 'mock-deterministic-v1'
            : env.GEMINI_EMBEDDING_MODEL,
        dimensions: env.GEMINI_EMBEDDING_DIMENSIONS,
        configured: embeddingConfigured,
      },
      corpus: {
        totalDocuments,
        totalProvisions,
        totalProvisionVersions,
        totalChunks,
        indexedChunks,
        lastVerifiedAt: lastVerifiedDoc?.lastVerifiedAt ?? null,
      },
    });
  })
);
