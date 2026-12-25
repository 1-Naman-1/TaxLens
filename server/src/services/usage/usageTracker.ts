import { AsyncLocalStorage } from 'node:async_hooks';
import mongoose from 'mongoose';
import {
  UsageRecord,
  type UsageOperationType,
  type UsageProvider,
  type UsageRequestStatus,
} from '../../models/UsageRecord.js';
import { log } from '../../utils/logger.js';

export interface UsageContext {
  userId?: string;
  sessionId?: string | null;
  operationType?: UsageOperationType;
}

const usageStorage = new AsyncLocalStorage<UsageContext>();

/**
 * Runs an async callback inside an attributed UsageRecord context.
 * Nested calls inherit parent fields unless explicitly overridden.
 */
export function runWithUsageContext<T>(ctx: UsageContext, fn: () => T): T {
  const parent = usageStorage.getStore();
  const merged: UsageContext = {
    userId: ctx.userId ?? parent?.userId,
    sessionId: ctx.sessionId !== undefined ? ctx.sessionId : parent?.sessionId,
    operationType: ctx.operationType ?? parent?.operationType,
  };
  return usageStorage.run(merged, fn);
}

/**
 * Updates the mutable sessionId on the current usage context (e.g., after creating a new session).
 */
export function setCurrentUsageSessionId(sessionId: string | null): void {
  const store = usageStorage.getStore();
  if (store) {
    store.sessionId = sessionId;
  }
}

export function getCurrentUsageContext(): UsageContext | undefined {
  return usageStorage.getStore();
}

export function mapSchemaNameToOperationType(schemaName: string): UsageOperationType {
  switch (schemaName) {
    case 'StructuredQueryExtraction':
      return 'QUERY_UNDERSTANDING';
    case 'StructuredResearchAnswer':
      return 'ANSWER_SYNTHESIS';
    case 'ClaimVerificationAudit':
      return 'CLAIM_VERIFICATION';
    default:
      return getCurrentUsageContext()?.operationType ?? 'OTHER';
  }
}

export function classifyErrorToUsageStatus(
  code?: string | null,
  err?: unknown
): { requestStatus: UsageRequestStatus; errorCode: string | null } {
  const normalizedCode = (code ?? '').toUpperCase();
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err ?? '').toLowerCase();

  if (
    normalizedCode.includes('QUOTA_EXHAUSTED') ||
    msg.includes('quota') ||
    msg.includes('resource_exhausted')
  ) {
    return { requestStatus: 'QUOTA_EXHAUSTED', errorCode: code ?? 'QUOTA_EXHAUSTED' };
  }
  if (
    normalizedCode.includes('RATE_LIMITED') ||
    msg.includes('rate limit') ||
    msg.includes('429')
  ) {
    return { requestStatus: 'RATE_LIMITED', errorCode: code ?? 'RATE_LIMITED' };
  }
  if (
    normalizedCode.includes('TIMEOUT') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('etimedout')
  ) {
    return { requestStatus: 'TIMEOUT', errorCode: code ?? 'TIMEOUT' };
  }
  return { requestStatus: 'ERROR', errorCode: code ?? 'PROVIDER_ERROR' };
}

export interface LogUsageInput {
  userId?: string;
  sessionId?: string | null;
  provider: UsageProvider;
  model: string;
  operationType: UsageOperationType;
  inputTokens?: number | null;
  outputTokens?: number | null;
  requestStatus: UsageRequestStatus;
  durationMs: number;
  errorCode?: string | null;
  /** Keep null unless verified pricing and token counts are explicitly provided. */
  estimatedCostInr?: number | null;
  estimatedCostUsd?: number | null;
}

/**
 * Persists a UsageRecord safely without ever crashing the caller if logging fails
 * or if no valid userId is present (e.g., offline CLI scripts).
 */
export async function recordUsage(input: LogUsageInput): Promise<void> {
  try {
    const ctx = usageStorage.getStore();
    const rawUserId = input.userId ?? ctx?.userId;
    if (!rawUserId || !mongoose.isValidObjectId(rawUserId)) {
      return;
    }

    const rawSessionId = input.sessionId !== undefined ? input.sessionId : ctx?.sessionId;
    const sessionObjId =
      rawSessionId && mongoose.isValidObjectId(rawSessionId)
        ? new mongoose.Types.ObjectId(rawSessionId)
        : null;

    const inputTokens =
      typeof input.inputTokens === 'number' && Number.isFinite(input.inputTokens)
        ? Math.max(0, Math.round(input.inputTokens))
        : null;
    const outputTokens =
      typeof input.outputTokens === 'number' && Number.isFinite(input.outputTokens)
        ? Math.max(0, Math.round(input.outputTokens))
        : null;
    const totalTokens =
      inputTokens !== null || outputTokens !== null
        ? (inputTokens ?? 0) + (outputTokens ?? 0)
        : null;

    const doc = new UsageRecord({
      userId: new mongoose.Types.ObjectId(rawUserId),
      sessionId: sessionObjId,
      provider: input.provider,
      model: input.model,
      operationType: input.operationType,
      inputTokens,
      outputTokens,
      totalTokens,
      requestStatus: input.requestStatus,
      estimatedCostInr: input.estimatedCostInr ?? null,
      estimatedCostUsd: input.estimatedCostUsd ?? null,
      durationMs: Math.max(0, Math.round(input.durationMs)),
      errorCode: input.errorCode ?? null,
    });

    await doc.save();
  } catch (err) {
    log('warn', 'usage_record_write_failed', {
      operationType: input.operationType,
      provider: input.provider,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
