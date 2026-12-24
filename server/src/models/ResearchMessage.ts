import mongoose, { Schema, type Document, type Model } from 'mongoose';

export const RESEARCH_MESSAGE_ROLES = [
  'USER',
  'SYSTEM_CLARIFICATION',
  'ASSISTANT',
] as const;

export type ResearchMessageRole = (typeof RESEARCH_MESSAGE_ROLES)[number];

export interface ResearchMessageAttributes {
  sessionId: mongoose.Types.ObjectId;
  role: ResearchMessageRole;
  content: string;
  extractedFacts: unknown;
  confirmedFacts: unknown;
  assumptions: string[];
  clarificationQuestions: unknown[];
  createdAt: Date;
}

export interface ResearchMessageDoc extends Document, ResearchMessageAttributes {
  id: string;
}

export interface ResearchMessageDTO {
  id: string;
  sessionId: string;
  role: ResearchMessageRole;
  content: string;
  extractedFacts: unknown;
  confirmedFacts: unknown;
  assumptions: string[];
  clarificationQuestions: unknown[];
  createdAt: Date;
}

const researchMessageSchema = new Schema<ResearchMessageDoc>(
  {
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'ResearchSession',
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: RESEARCH_MESSAGE_ROLES,
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    extractedFacts: {
      type: Schema.Types.Mixed,
      default: () => [],
    },
    confirmedFacts: {
      type: Schema.Types.Mixed,
      default: () => [],
    },
    assumptions: {
      type: [String],
      default: [],
    },
    clarificationQuestions: {
      type: [Schema.Types.Mixed],
      default: [],
    },
  },
  {
    collection: 'research_messages',
    timestamps: { createdAt: true, updatedAt: false },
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

researchMessageSchema.index({ sessionId: 1, createdAt: 1 });

export function toResearchMessageDTO(doc: ResearchMessageDoc): ResearchMessageDTO {
  return {
    id: doc.id ?? String(doc._id),
    sessionId: String(doc.sessionId),
    role: doc.role,
    content: doc.content,
    extractedFacts: doc.extractedFacts ?? [],
    confirmedFacts: doc.confirmedFacts ?? [],
    assumptions: [...(doc.assumptions ?? [])],
    clarificationQuestions: Array.isArray(doc.clarificationQuestions)
      ? [...doc.clarificationQuestions]
      : [],
    createdAt: doc.createdAt,
  };
}

export const ResearchMessage: Model<ResearchMessageDoc> =
  (mongoose.models.ResearchMessage as Model<ResearchMessageDoc> | undefined) ??
  mongoose.model<ResearchMessageDoc>('ResearchMessage', researchMessageSchema);
