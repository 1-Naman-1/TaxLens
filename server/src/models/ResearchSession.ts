import mongoose, { Schema, type Document, type Model } from 'mongoose';

export const RESEARCH_SESSION_STATUSES = [
  'DRAFT',
  'AWAITING_CLARIFICATION',
  'READY_FOR_RESEARCH',
  'IN_PROGRESS',
  'COMPLETED',
  'FAILED',
] as const;

export type ResearchSessionStatus = (typeof RESEARCH_SESSION_STATUSES)[number];

export interface ResearchSessionAttributes {
  userId: mongoose.Types.ObjectId;
  title: string;
  originalQuery: string;
  status: ResearchSessionStatus;
  activeStructuredQuery: Record<string, unknown> | null;
  activeTemporalResolution: Record<string, unknown> | null;
  activeQueryPlan: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResearchSessionDoc extends Document, ResearchSessionAttributes {
  id: string;
}

export interface ResearchSessionDTO {
  id: string;
  userId: string;
  title: string;
  originalQuery: string;
  status: ResearchSessionStatus;
  activeStructuredQuery: Record<string, unknown> | null;
  activeTemporalResolution: Record<string, unknown> | null;
  activeQueryPlan: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

const researchSessionSchema = new Schema<ResearchSessionDoc>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    originalQuery: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: RESEARCH_SESSION_STATUSES,
      required: true,
      default: 'DRAFT',
    },
    activeStructuredQuery: {
      type: Schema.Types.Mixed,
      default: null,
    },
    activeTemporalResolution: {
      type: Schema.Types.Mixed,
      default: null,
    },
    activeQueryPlan: {
      type: Schema.Types.Mixed,
      default: null,
    },
  },
  {
    collection: 'research_sessions',
    timestamps: true,
    minimize: false,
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

researchSessionSchema.index({ userId: 1, updatedAt: -1 });

export function toResearchSessionDTO(doc: ResearchSessionDoc): ResearchSessionDTO {
  return {
    id: doc.id ?? String(doc._id),
    userId: String(doc.userId),
    title: doc.title,
    originalQuery: doc.originalQuery,
    status: doc.status,
    activeStructuredQuery: (doc.activeStructuredQuery as Record<string, unknown> | null) ?? null,
    activeTemporalResolution:
      (doc.activeTemporalResolution as Record<string, unknown> | null) ?? null,
    activeQueryPlan: (doc.activeQueryPlan as Record<string, unknown> | null) ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const ResearchSession: Model<ResearchSessionDoc> =
  (mongoose.models.ResearchSession as Model<ResearchSessionDoc> | undefined) ??
  mongoose.model<ResearchSessionDoc>('ResearchSession', researchSessionSchema);
