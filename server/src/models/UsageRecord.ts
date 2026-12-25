import mongoose, { Schema, type Document, type Model } from 'mongoose';

export const USAGE_PROVIDERS = ['gemini', 'mock', 'qdrant', 'other'] as const;
export type UsageProvider = (typeof USAGE_PROVIDERS)[number];

export const USAGE_OPERATION_TYPES = [
  'QUERY_UNDERSTANDING',
  'ANSWER_SYNTHESIS',
  'CLAIM_VERIFICATION',
  'EMBEDDING_DOCUMENT',
  'EMBEDDING_QUERY',
  'OTHER',
] as const;
export type UsageOperationType = (typeof USAGE_OPERATION_TYPES)[number];

export const USAGE_REQUEST_STATUSES = [
  'SUCCESS',
  'RATE_LIMITED',
  'QUOTA_EXHAUSTED',
  'TIMEOUT',
  'ERROR',
] as const;
export type UsageRequestStatus = (typeof USAGE_REQUEST_STATUSES)[number];

export interface UsageRecordAttributes {
  userId: mongoose.Types.ObjectId;
  sessionId: mongoose.Types.ObjectId | null;
  provider: UsageProvider;
  model: string;
  operationType: UsageOperationType;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  requestStatus: UsageRequestStatus;
  estimatedCostInr: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
  errorCode: string | null;
  createdAt: Date;
}

export interface UsageRecordDoc extends Omit<Document, 'model'>, UsageRecordAttributes {
  id: string;
}

export interface UsageRecordDTO {
  id: string;
  userId: string;
  sessionId: string | null;
  provider: UsageProvider;
  model: string;
  operationType: UsageOperationType;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  requestStatus: UsageRequestStatus;
  estimatedCostInr: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
  errorCode: string | null;
  createdAt: Date;
}

const usageRecordSchema = new Schema(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ResearchSession',
      default: null,
    },
    provider: {
      type: String,
      enum: USAGE_PROVIDERS,
      required: true,
    },
    model: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    operationType: {
      type: String,
      enum: USAGE_OPERATION_TYPES,
      required: true,
    },
    inputTokens: {
      type: Number,
      default: null,
      min: 0,
    },
    outputTokens: {
      type: Number,
      default: null,
      min: 0,
    },
    totalTokens: {
      type: Number,
      default: null,
      min: 0,
    },
    requestStatus: {
      type: String,
      enum: USAGE_REQUEST_STATUSES,
      required: true,
    },
    estimatedCostInr: {
      type: Number,
      default: null,
      min: 0,
    },
    estimatedCostUsd: {
      type: Number,
      default: null,
      min: 0,
    },
    durationMs: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    errorCode: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
  },
  {
    collection: 'usage_records',
    timestamps: { createdAt: true, updatedAt: false },
    suppressReservedKeysWarning: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  }
);

usageRecordSchema.index({ userId: 1, createdAt: -1 });
usageRecordSchema.index({ createdAt: -1 });
usageRecordSchema.index({ sessionId: 1 });

export function toUsageRecordDTO(doc: UsageRecordDoc): UsageRecordDTO {
  const rawModel =
    typeof doc.get === 'function' ? (doc.get('model') as string | undefined) : doc.model;
  return {
    id: doc.id ?? String(doc._id),
    userId: String(doc.userId),
    sessionId: doc.sessionId ? String(doc.sessionId) : null,
    provider: doc.provider,
    model: typeof rawModel === 'string' ? rawModel : String(doc.model),
    operationType: doc.operationType,
    inputTokens: doc.inputTokens ?? null,
    outputTokens: doc.outputTokens ?? null,
    totalTokens: doc.totalTokens ?? null,
    requestStatus: doc.requestStatus,
    estimatedCostInr: doc.estimatedCostInr ?? null,
    estimatedCostUsd: doc.estimatedCostUsd ?? null,
    durationMs: doc.durationMs,
    errorCode: doc.errorCode ?? null,
    createdAt: doc.createdAt,
  };
}

export const UsageRecord: Model<UsageRecordDoc> =
  (mongoose.models.UsageRecord as Model<UsageRecordDoc> | undefined) ??
  mongoose.model<UsageRecordDoc>('UsageRecord', usageRecordSchema);
