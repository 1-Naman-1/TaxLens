import mongoose, { Schema, type Document, type Model } from 'mongoose';

export const SOURCE_INPUT_TYPES = [
  'FILE_UPLOAD',
  'URL_FETCH',
  'BATCH_CLI',
  'REINGEST',
] as const;
export type SourceInputType = (typeof SOURCE_INPUT_TYPES)[number];

export const INGESTION_JOB_STATUSES = [
  'QUEUED',
  'RUNNING',
  'SUCCEEDED',
  'SKIPPED_UNCHANGED',
  'NEEDS_REVIEW',
  'FAILED',
] as const;
export type IngestionJobStatus = (typeof INGESTION_JOB_STATUSES)[number];

export const PROCESSING_VERSION = 'phase2-extractor-v1';

export interface IngestionErrorDetails {
  code?: string;
  message: string;
  details?: string;
}

export interface IngestionJobAttributes {
  legalDocumentId: mongoose.Types.ObjectId | null;
  sourceInputType: SourceInputType;
  sourceUrlOrFile: string;
  status: IngestionJobStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  contentHash: string | null;
  previousContentHash: string | null;
  processingVersion: string;
  errorDetails: IngestionErrorDetails | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IngestionJobDoc extends Document, IngestionJobAttributes {
  id: string;
}

export interface IngestionJobDTO {
  id: string;
  legalDocumentId: string | null;
  sourceInputType: SourceInputType;
  sourceUrlOrFile: string;
  status: IngestionJobStatus;
  startedAt: Date | null;
  completedAt: Date | null;
  contentHash: string | null;
  previousContentHash: string | null;
  processingVersion: string;
  errorDetails: IngestionErrorDetails | null;
  createdAt: Date;
  updatedAt: Date;
}

const ingestionJobSchema = new Schema<IngestionJobDoc>(
  {
    legalDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'LegalDocument',
      default: null,
      index: true,
    },
    sourceInputType: {
      type: String,
      enum: SOURCE_INPUT_TYPES,
      required: true,
    },
    sourceUrlOrFile: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: INGESTION_JOB_STATUSES,
      required: true,
      default: 'QUEUED',
    },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    contentHash: { type: String, default: null, index: true },
    previousContentHash: { type: String, default: null },
    processingVersion: {
      type: String,
      required: true,
      default: PROCESSING_VERSION,
    },
    errorDetails: {
      type: {
        code: { type: String },
        message: { type: String, required: true },
        details: { type: String },
      },
      _id: false,
      default: null,
    },
  },
  {
    collection: 'ingestion_jobs',
    timestamps: true,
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

ingestionJobSchema.index({ status: 1, createdAt: -1 });
ingestionJobSchema.index({ legalDocumentId: 1, createdAt: -1 });

export function toIngestionJobDTO(job: IngestionJobDoc): IngestionJobDTO {
  return {
    id: job.id ?? String(job._id),
    legalDocumentId: job.legalDocumentId ? String(job.legalDocumentId) : null,
    sourceInputType: job.sourceInputType,
    sourceUrlOrFile: job.sourceUrlOrFile,
    status: job.status,
    startedAt: job.startedAt ?? null,
    completedAt: job.completedAt ?? null,
    contentHash: job.contentHash ?? null,
    previousContentHash: job.previousContentHash ?? null,
    processingVersion: job.processingVersion,
    errorDetails: job.errorDetails
      ? {
          code: job.errorDetails.code,
          message: job.errorDetails.message,
          details: job.errorDetails.details,
        }
      : null,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export const IngestionJob: Model<IngestionJobDoc> =
  (mongoose.models.IngestionJob as Model<IngestionJobDoc> | undefined) ??
  mongoose.model<IngestionJobDoc>('IngestionJob', ingestionJobSchema);
