import mongoose, { Schema, type Document, type Model } from 'mongoose';
import type { StorageProvider, StorageRef } from '../services/interfaces/index.js';

export const DOCUMENT_TYPES = [
  'STATUTE',
  'RULES',
  'NOTIFICATION_CIRCULAR',
  'FORMS_GUIDANCE',
  'FAQ_EXPLANATORY',
] as const;
export type LegalDocumentType = (typeof DOCUMENT_TYPES)[number];

export type SourceTier = 1 | 2 | 3 | 4 | 5;

export const SOURCE_TIER_BY_DOCUMENT_TYPE: Record<LegalDocumentType, SourceTier> = {
  STATUTE: 1,
  RULES: 2,
  NOTIFICATION_CIRCULAR: 3,
  FORMS_GUIDANCE: 4,
  FAQ_EXPLANATORY: 5,
};

export function getSourceTierForDocumentType(documentType: LegalDocumentType): SourceTier {
  return SOURCE_TIER_BY_DOCUMENT_TYPE[documentType];
}

export const SUPPORTED_MIME_TYPES = ['application/pdf', 'text/html'] as const;
export type SupportedMimeType = (typeof SUPPORTED_MIME_TYPES)[number];

export const EXTRACTION_STATUSES = [
  'PENDING',
  'PROCESSING',
  'EXTRACTED',
  'NEEDS_REVIEW',
  'FAILED',
] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];

export const VERIFICATION_STATUSES = ['UNVERIFIED', 'NEEDS_REVIEW', 'VERIFIED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export interface ApplicablePeriods {
  financialYears?: string[];
  assessmentYears?: string[];
  taxYears?: string[];
}

export interface ExtractedTextPageItem {
  pageNumber?: number;
  text: string;
}

export interface ExtractionSummary {
  pageCount?: number;
  charCount: number;
  extractorVersion: string;
  warnings: string[];
}

export interface LegalDocumentAttributes {
  title: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  legalStatusNote: string | null;
  issuingAuthority: string;
  actOrRulesName: string | null;
  officialUrl: string | null;
  publicationDate: Date | null;
  commencementDate: Date | null;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
  applicablePeriods: ApplicablePeriods;
  amendmentInfo: string | null;
  mimeType: SupportedMimeType;
  originalFileName: string;
  fileSizeBytes: number;
  contentHash: string;
  storageRef: StorageRef;
  extractedText: ExtractedTextPageItem[];
  extractionSummary: ExtractionSummary;
  extractionStatus: ExtractionStatus;
  verificationStatus: VerificationStatus;
  retrievedAt: Date;
  lastVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LegalDocumentDoc extends Document, LegalDocumentAttributes {
  id: string;
}

export interface LegalDocumentSummaryDTO {
  id: string;
  title: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  legalStatusNote: string | null;
  issuingAuthority: string;
  actOrRulesName: string | null;
  officialUrl: string | null;
  publicationDate: Date | null;
  commencementDate: Date | null;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
  applicablePeriods: ApplicablePeriods;
  amendmentInfo: string | null;
  mimeType: SupportedMimeType;
  originalFileName: string;
  fileSizeBytes: number;
  contentHash: string;
  storageRef: {
    provider: StorageProvider;
    bucketOrPath: string;
    key: string;
  };
  extractionSummary: ExtractionSummary;
  extractionStatus: ExtractionStatus;
  verificationStatus: VerificationStatus;
  retrievedAt: Date;
  lastVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const extractedTextPageSchema = new Schema<ExtractedTextPageItem>(
  {
    pageNumber: { type: Number },
    text: { type: String, required: true },
  },
  { _id: false }
);

const legalDocumentSchema = new Schema<LegalDocumentDoc>(
  {
    title: { type: String, required: true, trim: true },
    documentType: {
      type: String,
      enum: DOCUMENT_TYPES,
      required: true,
    },
    sourceTier: {
      type: Number,
      enum: [1, 2, 3, 4, 5],
      required: true,
    },
    legalStatusNote: { type: String, default: null, trim: true },
    issuingAuthority: { type: String, required: true, trim: true },
    actOrRulesName: { type: String, default: null, trim: true },
    officialUrl: {
      type: String,
      default: null,
      trim: true,
      validate: {
        validator(val: string | null): boolean {
          if (val === null || val === undefined || val === '') return true;
          try {
            const parsed = new URL(val);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'officialUrl must be a valid http(s) URL or null.',
      },
    },
    publicationDate: { type: Date, default: null },
    commencementDate: { type: Date, default: null },
    effectiveFrom: { type: Date, default: null },
    effectiveUntil: { type: Date, default: null },
    applicablePeriods: {
      type: {
        financialYears: { type: [String], default: [] },
        assessmentYears: { type: [String], default: [] },
        taxYears: { type: [String], default: [] },
      },
      _id: false,
      default: () => ({ financialYears: [], assessmentYears: [], taxYears: [] }),
    },
    amendmentInfo: { type: String, default: null, trim: true },
    mimeType: {
      type: String,
      enum: SUPPORTED_MIME_TYPES,
      required: true,
    },
    originalFileName: { type: String, required: true, trim: true },
    fileSizeBytes: { type: Number, required: true, min: 0 },
    contentHash: { type: String, required: true, index: true },
    storageRef: {
      type: {
        provider: { type: String, enum: ['local', 'supabase', 'r2'], required: true },
        bucketOrPath: { type: String, required: true },
        key: { type: String, required: true },
      },
      _id: false,
      required: true,
    },
    extractedText: {
      type: [extractedTextPageSchema],
      default: [],
    },
    extractionSummary: {
      type: {
        pageCount: { type: Number },
        charCount: { type: Number, required: true, default: 0 },
        extractorVersion: { type: String, required: true },
        warnings: { type: [String], default: [] },
      },
      _id: false,
      required: true,
    },
    extractionStatus: {
      type: String,
      enum: EXTRACTION_STATUSES,
      required: true,
      default: 'PENDING',
    },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      required: true,
      default: 'UNVERIFIED',
    },
    retrievedAt: { type: Date, required: true, default: () => new Date() },
    lastVerifiedAt: { type: Date, default: null },
  },
  {
    collection: 'legal_documents',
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

legalDocumentSchema.index({ officialUrl: 1 });
legalDocumentSchema.index({ documentType: 1, actOrRulesName: 1 });
legalDocumentSchema.index({ extractionStatus: 1, verificationStatus: 1 });

// Always derive sourceTier deterministically from documentType
legalDocumentSchema.pre('validate', function (next) {
  if (this.documentType) {
    this.sourceTier = getSourceTierForDocumentType(this.documentType);
  }
  next();
});

export function toLegalDocumentSummaryDTO(doc: LegalDocumentDoc): LegalDocumentSummaryDTO {
  return {
    id: doc.id ?? String(doc._id),
    title: doc.title,
    documentType: doc.documentType,
    sourceTier: doc.sourceTier,
    legalStatusNote: doc.legalStatusNote ?? null,
    issuingAuthority: doc.issuingAuthority,
    actOrRulesName: doc.actOrRulesName ?? null,
    officialUrl: doc.officialUrl ?? null,
    publicationDate: doc.publicationDate ?? null,
    commencementDate: doc.commencementDate ?? null,
    effectiveFrom: doc.effectiveFrom ?? null,
    effectiveUntil: doc.effectiveUntil ?? null,
    applicablePeriods: {
      financialYears: doc.applicablePeriods?.financialYears ?? [],
      assessmentYears: doc.applicablePeriods?.assessmentYears ?? [],
      taxYears: doc.applicablePeriods?.taxYears ?? [],
    },
    amendmentInfo: doc.amendmentInfo ?? null,
    mimeType: doc.mimeType,
    originalFileName: doc.originalFileName,
    fileSizeBytes: doc.fileSizeBytes,
    contentHash: doc.contentHash,
    storageRef: {
      provider: doc.storageRef.provider,
      bucketOrPath: doc.storageRef.bucketOrPath,
      key: doc.storageRef.key,
    },
    extractionSummary: {
      pageCount: doc.extractionSummary?.pageCount,
      charCount: doc.extractionSummary?.charCount ?? 0,
      extractorVersion: doc.extractionSummary?.extractorVersion ?? 'unknown',
      warnings: doc.extractionSummary?.warnings ?? [],
    },
    extractionStatus: doc.extractionStatus,
    verificationStatus: doc.verificationStatus,
    retrievedAt: doc.retrievedAt,
    lastVerifiedAt: doc.lastVerifiedAt ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const LegalDocument: Model<LegalDocumentDoc> =
  (mongoose.models.LegalDocument as Model<LegalDocumentDoc> | undefined) ??
  mongoose.model<LegalDocumentDoc>('LegalDocument', legalDocumentSchema);
