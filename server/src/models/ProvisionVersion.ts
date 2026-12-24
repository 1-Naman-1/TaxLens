import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  VERIFICATION_STATUSES,
  type ApplicablePeriods,
  type VerificationStatus,
} from './LegalDocument.js';

export const PARSER_CONFIDENCE_LEVELS = ['HIGH', 'MEDIUM', 'LOW'] as const;
export type ParserConfidence = (typeof PARSER_CONFIDENCE_LEVELS)[number];

export interface AmendmentSourceRef {
  amendmentActOrNotification?: string | null;
  officialUrl?: string | null;
  sourceDocumentId?: mongoose.Types.ObjectId | null;
  effectiveDateNote?: string | null;
}

export interface AmendmentSourceRefDTO {
  amendmentActOrNotification: string | null;
  officialUrl: string | null;
  sourceDocumentId: string | null;
  effectiveDateNote: string | null;
}

export interface PageRange {
  startPage?: number;
  endPage?: number;
}

export interface ParserMetadata {
  parserVersion: string;
  confidence: ParserConfidence;
  warnings: string[];
  manuallyEdited: boolean;
}

export interface ProvisionVersionAttributes {
  provisionId: mongoose.Types.ObjectId;
  versionNumber: number;
  versionIdentifier: string;
  exactText: string;
  contentHash: string;
  validFrom: Date | null;
  validUntil: Date | null;
  applicablePeriods: ApplicablePeriods;
  amendmentSourceRef: AmendmentSourceRef | null;
  sourceDocumentId: mongoose.Types.ObjectId;
  pageRange: PageRange | null;
  verificationStatus: VerificationStatus;
  parserMetadata: ParserMetadata;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProvisionVersionDoc extends Document, ProvisionVersionAttributes {
  id: string;
}

export interface ProvisionVersionDTO {
  id: string;
  provisionId: string;
  versionNumber: number;
  versionIdentifier: string;
  exactText: string;
  contentHash: string;
  validFrom: Date | null;
  validUntil: Date | null;
  applicablePeriods: ApplicablePeriods;
  amendmentSourceRef: AmendmentSourceRefDTO | null;
  sourceDocumentId: string;
  pageRange: PageRange | null;
  verificationStatus: VerificationStatus;
  parserMetadata: ParserMetadata;
  createdAt: Date;
  updatedAt: Date;
}

const amendmentSourceRefSchema = new Schema<AmendmentSourceRef>(
  {
    amendmentActOrNotification: { type: String, default: null, trim: true },
    officialUrl: {
      type: String,
      default: null,
      trim: true,
      validate: {
        validator(val: string | null | undefined): boolean {
          if (val === null || val === undefined || val === '') return true;
          try {
            const parsed = new URL(val);
            return parsed.protocol === 'http:' || parsed.protocol === 'https:';
          } catch {
            return false;
          }
        },
        message: 'amendmentSourceRef.officialUrl must be a valid http(s) URL or null.',
      },
    },
    sourceDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'LegalDocument',
      default: null,
    },
    effectiveDateNote: { type: String, default: null, trim: true },
  },
  { _id: false }
);

const provisionVersionSchema = new Schema<ProvisionVersionDoc>(
  {
    provisionId: {
      type: Schema.Types.ObjectId,
      ref: 'Provision',
      required: true,
      index: true,
    },
    versionNumber: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: Number.isInteger,
        message: 'versionNumber must be a positive integer.',
      },
    },
    versionIdentifier: {
      type: String,
      required: true,
      trim: true,
    },
    exactText: {
      type: String,
      required: true,
    },
    contentHash: {
      type: String,
      required: true,
      index: true,
    },
    validFrom: {
      type: Date,
      default: null,
    },
    validUntil: {
      type: Date,
      default: null,
    },
    applicablePeriods: {
      type: {
        financialYears: { type: [String], default: [] },
        assessmentYears: { type: [String], default: [] },
        taxYears: { type: [String], default: [] },
      },
      _id: false,
      default: () => ({ financialYears: [], assessmentYears: [], taxYears: [] }),
    },
    amendmentSourceRef: {
      type: amendmentSourceRefSchema,
      default: null,
    },
    sourceDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'LegalDocument',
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
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      required: true,
      default: 'UNVERIFIED',
    },
    parserMetadata: {
      type: {
        parserVersion: { type: String, required: true },
        confidence: {
          type: String,
          enum: PARSER_CONFIDENCE_LEVELS,
          required: true,
        },
        warnings: { type: [String], default: [] },
        manuallyEdited: { type: Boolean, required: true, default: false },
      },
      _id: false,
      required: true,
    },
  },
  {
    collection: 'provision_versions',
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

provisionVersionSchema.index({ provisionId: 1, versionNumber: 1 }, { unique: true });
provisionVersionSchema.index({ provisionId: 1, validFrom: 1, validUntil: 1 });
provisionVersionSchema.index({ provisionId: 1, contentHash: 1 });

export function toProvisionVersionDTO(doc: ProvisionVersionDoc): ProvisionVersionDTO {
  return {
    id: doc.id ?? String(doc._id),
    provisionId: String(doc.provisionId),
    versionNumber: doc.versionNumber,
    versionIdentifier: doc.versionIdentifier,
    exactText: doc.exactText,
    contentHash: doc.contentHash,
    validFrom: doc.validFrom ?? null,
    validUntil: doc.validUntil ?? null,
    applicablePeriods: {
      financialYears: [...(doc.applicablePeriods?.financialYears ?? [])],
      assessmentYears: [...(doc.applicablePeriods?.assessmentYears ?? [])],
      taxYears: [...(doc.applicablePeriods?.taxYears ?? [])],
    },
    amendmentSourceRef: doc.amendmentSourceRef
      ? {
          amendmentActOrNotification: doc.amendmentSourceRef.amendmentActOrNotification ?? null,
          officialUrl: doc.amendmentSourceRef.officialUrl ?? null,
          sourceDocumentId: doc.amendmentSourceRef.sourceDocumentId
            ? String(doc.amendmentSourceRef.sourceDocumentId)
            : null,
          effectiveDateNote: doc.amendmentSourceRef.effectiveDateNote ?? null,
        }
      : null,
    sourceDocumentId: String(doc.sourceDocumentId),
    pageRange: doc.pageRange
      ? {
          startPage: doc.pageRange.startPage,
          endPage: doc.pageRange.endPage,
        }
      : null,
    verificationStatus: doc.verificationStatus,
    parserMetadata: {
      parserVersion: doc.parserMetadata.parserVersion,
      confidence: doc.parserMetadata.confidence,
      warnings: [...(doc.parserMetadata.warnings ?? [])],
      manuallyEdited: Boolean(doc.parserMetadata.manuallyEdited),
    },
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const ProvisionVersion: Model<ProvisionVersionDoc> =
  (mongoose.models.ProvisionVersion as Model<ProvisionVersionDoc> | undefined) ??
  mongoose.model<ProvisionVersionDoc>('ProvisionVersion', provisionVersionSchema);
