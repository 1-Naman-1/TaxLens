import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  DOCUMENT_TYPES,
  VERIFICATION_STATUSES,
  getSourceTierForDocumentType,
  type ApplicablePeriods,
  type LegalDocumentType,
  type SourceTier,
  type VerificationStatus,
} from './LegalDocument.js';
import type { PageRange } from './ProvisionVersion.js';

export const EMBEDDING_STATUSES = ['PENDING', 'INDEXED', 'FAILED'] as const;
export type EmbeddingStatus = (typeof EMBEDDING_STATUSES)[number];

export interface DocumentChunkMetadata {
  actOrRulesName: string | null;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  provisionType: string | null;
  identifier: string | null;
  versionNumber: number | null;
  versionIdentifier: string | null;
  validFrom: Date | null;
  validUntil: Date | null;
  applicablePeriods: ApplicablePeriods;
  officialUrl: string | null;
  verificationStatus: VerificationStatus;
}

export interface DocumentChunkAttributes {
  legalDocumentId: mongoose.Types.ObjectId;
  provisionId: mongoose.Types.ObjectId | null;
  provisionVersionId: mongoose.Types.ObjectId | null;
  chunkIndex: number;
  chunkText: string;
  contextualizedText: string;
  contentHash: string;
  pageRange: PageRange | null;
  headingPath: string[];
  metadata: DocumentChunkMetadata;
  embeddingStatus: EmbeddingStatus;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  qdrantPointId: string;
  tokenCountEstimate: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface DocumentChunkDoc extends Document, DocumentChunkAttributes {
  id: string;
}

export interface DocumentChunkDTO {
  id: string;
  legalDocumentId: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  chunkIndex: number;
  chunkText: string;
  contextualizedText: string;
  contentHash: string;
  pageRange: PageRange | null;
  headingPath: string[];
  metadata: {
    actOrRulesName: string | null;
    documentType: LegalDocumentType;
    sourceTier: SourceTier;
    provisionType: string | null;
    identifier: string | null;
    versionNumber: number | null;
    versionIdentifier: string | null;
    validFrom: Date | null;
    validUntil: Date | null;
    applicablePeriods: ApplicablePeriods;
    officialUrl: string | null;
    verificationStatus: VerificationStatus;
  };
  embeddingStatus: EmbeddingStatus;
  embeddingModel: string | null;
  embeddingDimensions: number | null;
  qdrantPointId: string;
  tokenCountEstimate: number;
  createdAt: Date;
  updatedAt: Date;
}

const documentChunkMetadataSchema = new Schema<DocumentChunkMetadata>(
  {
    actOrRulesName: { type: String, default: null, trim: true },
    documentType: { type: String, enum: DOCUMENT_TYPES, required: true },
    sourceTier: { type: Number, enum: [1, 2, 3, 4, 5], required: true },
    provisionType: { type: String, default: null, trim: true },
    identifier: { type: String, default: null, trim: true },
    versionNumber: { type: Number, default: null },
    versionIdentifier: { type: String, default: null, trim: true },
    validFrom: { type: Date, default: null },
    validUntil: { type: Date, default: null },
    applicablePeriods: {
      type: {
        financialYears: { type: [String], default: [] },
        assessmentYears: { type: [String], default: [] },
        taxYears: { type: [String], default: [] },
      },
      _id: false,
      default: () => ({ financialYears: [], assessmentYears: [], taxYears: [] }),
    },
    officialUrl: { type: String, default: null, trim: true },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      required: true,
      default: 'UNVERIFIED',
    },
  },
  { _id: false }
);

const documentChunkSchema = new Schema<DocumentChunkDoc>(
  {
    legalDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'LegalDocument',
      required: true,
      index: true,
    },
    provisionId: {
      type: Schema.Types.ObjectId,
      ref: 'Provision',
      default: null,
      index: true,
    },
    provisionVersionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProvisionVersion',
      default: null,
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: Number.isInteger,
        message: 'chunkIndex must be a non-negative integer.',
      },
    },
    chunkText: {
      type: String,
      required: true,
    },
    contextualizedText: {
      type: String,
      required: true,
    },
    contentHash: {
      type: String,
      required: true,
      index: true,
    },
    pageRange: {
      type: {
        startPage: { type: Number },
        endPage: { type: Number },
      },
      _id: false,
      default: null,
    },
    headingPath: {
      type: [String],
      default: [],
    },
    metadata: {
      type: documentChunkMetadataSchema,
      required: true,
    },
    embeddingStatus: {
      type: String,
      enum: EMBEDDING_STATUSES,
      required: true,
      default: 'PENDING',
    },
    embeddingModel: {
      type: String,
      default: null,
      trim: true,
    },
    embeddingDimensions: {
      type: Number,
      default: null,
    },
    qdrantPointId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    tokenCountEstimate: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  {
    collection: 'document_chunks',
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

documentChunkSchema.index({ legalDocumentId: 1, chunkIndex: 1 });
documentChunkSchema.index({ provisionVersionId: 1, chunkIndex: 1 });
documentChunkSchema.index({ 'metadata.identifier': 1 });
documentChunkSchema.index({ 'metadata.actOrRulesName': 1 });
documentChunkSchema.index({ 'metadata.documentType': 1 });
documentChunkSchema.index({ 'metadata.validFrom': 1, 'metadata.validUntil': 1 });
documentChunkSchema.index({ embeddingStatus: 1 });

documentChunkSchema.pre('validate', function (next) {
  if (this.metadata?.documentType) {
    this.metadata.sourceTier = getSourceTierForDocumentType(this.metadata.documentType);
  }
  next();
});

export function toDocumentChunkDTO(doc: DocumentChunkDoc): DocumentChunkDTO {
  return {
    id: doc.id ?? String(doc._id),
    legalDocumentId: String(doc.legalDocumentId),
    provisionId: doc.provisionId ? String(doc.provisionId) : null,
    provisionVersionId: doc.provisionVersionId ? String(doc.provisionVersionId) : null,
    chunkIndex: doc.chunkIndex,
    chunkText: doc.chunkText,
    contextualizedText: doc.contextualizedText,
    contentHash: doc.contentHash,
    pageRange: doc.pageRange
      ? {
          startPage: doc.pageRange.startPage,
          endPage: doc.pageRange.endPage,
        }
      : null,
    headingPath: [...(doc.headingPath ?? [])],
    metadata: {
      actOrRulesName: doc.metadata.actOrRulesName ?? null,
      documentType: doc.metadata.documentType,
      sourceTier: doc.metadata.sourceTier,
      provisionType: doc.metadata.provisionType ?? null,
      identifier: doc.metadata.identifier ?? null,
      versionNumber: doc.metadata.versionNumber ?? null,
      versionIdentifier: doc.metadata.versionIdentifier ?? null,
      validFrom: doc.metadata.validFrom ?? null,
      validUntil: doc.metadata.validUntil ?? null,
      applicablePeriods: {
        financialYears: [...(doc.metadata.applicablePeriods?.financialYears ?? [])],
        assessmentYears: [...(doc.metadata.applicablePeriods?.assessmentYears ?? [])],
        taxYears: [...(doc.metadata.applicablePeriods?.taxYears ?? [])],
      },
      officialUrl: doc.metadata.officialUrl ?? null,
      verificationStatus: doc.metadata.verificationStatus,
    },
    embeddingStatus: doc.embeddingStatus,
    embeddingModel: doc.embeddingModel ?? null,
    embeddingDimensions: doc.embeddingDimensions ?? null,
    qdrantPointId: doc.qdrantPointId,
    tokenCountEstimate: doc.tokenCountEstimate,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const DocumentChunk: Model<DocumentChunkDoc> =
  (mongoose.models.DocumentChunk as Model<DocumentChunkDoc> | undefined) ??
  mongoose.model<DocumentChunkDoc>('DocumentChunk', documentChunkSchema);
