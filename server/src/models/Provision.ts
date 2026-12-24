import mongoose, { Schema, type Document, type Model } from 'mongoose';
import {
  DOCUMENT_TYPES,
  getSourceTierForDocumentType,
  type LegalDocumentType,
  type SourceTier,
} from './LegalDocument.js';

export const PROVISION_TYPES = [
  'CHAPTER',
  'SECTION',
  'SUBSECTION',
  'CLAUSE',
  'PROVISO',
  'EXPLANATION',
  'RULE',
  'SUBRULE',
  'SCHEDULE',
  'PARAGRAPH',
  'CIRCULAR_ITEM',
  'FAQ_ITEM',
  'OTHER',
] as const;
export type ProvisionType = (typeof PROVISION_TYPES)[number];

export const RELATED_PROVISION_RELATION_TYPES = [
  'CROSS_REFERENCE',
  'AMENDS',
  'TRANSITIONAL_CORRESPONDENCE',
  'DEFINED_IN',
  'SEE_ALSO',
] as const;
export type RelatedProvisionRelationType = (typeof RELATED_PROVISION_RELATION_TYPES)[number];

export interface RelatedProvisionRef {
  targetProvisionId?: mongoose.Types.ObjectId | null;
  targetIdentifier: string;
  relationType: RelatedProvisionRelationType;
  verified: boolean;
  note?: string | null;
}

export interface RelatedProvisionRefDTO {
  targetProvisionId: string | null;
  targetIdentifier: string;
  relationType: RelatedProvisionRelationType;
  verified: boolean;
  note: string | null;
}

export interface ProvisionAttributes {
  provisionKey: string;
  actOrRulesName: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  provisionType: ProvisionType;
  identifier: string;
  heading: string | null;
  hierarchyPath: string[];
  parentProvisionId: mongoose.Types.ObjectId | null;
  childProvisionIds: mongoose.Types.ObjectId[];
  relatedProvisionRefs: RelatedProvisionRef[];
  latestDocumentId: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProvisionDoc extends Document, ProvisionAttributes {
  id: string;
}

export interface ProvisionDTO {
  id: string;
  provisionKey: string;
  actOrRulesName: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  provisionType: ProvisionType;
  identifier: string;
  heading: string | null;
  hierarchyPath: string[];
  parentProvisionId: string | null;
  childProvisionIds: string[];
  relatedProvisionRefs: RelatedProvisionRefDTO[];
  latestDocumentId: string;
  createdAt: Date;
  updatedAt: Date;
}

const relatedProvisionRefSchema = new Schema<RelatedProvisionRef>(
  {
    targetProvisionId: {
      type: Schema.Types.ObjectId,
      ref: 'Provision',
      default: null,
    },
    targetIdentifier: {
      type: String,
      required: true,
      trim: true,
    },
    relationType: {
      type: String,
      enum: RELATED_PROVISION_RELATION_TYPES,
      required: true,
    },
    verified: {
      type: Boolean,
      required: true,
      default: false,
    },
    note: {
      type: String,
      default: null,
      trim: true,
    },
  },
  { _id: false }
);

const provisionSchema = new Schema<ProvisionDoc>(
  {
    provisionKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    actOrRulesName: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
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
    provisionType: {
      type: String,
      enum: PROVISION_TYPES,
      required: true,
    },
    identifier: {
      type: String,
      required: true,
      trim: true,
    },
    heading: {
      type: String,
      default: null,
      trim: true,
    },
    hierarchyPath: {
      type: [String],
      default: [],
    },
    parentProvisionId: {
      type: Schema.Types.ObjectId,
      ref: 'Provision',
      default: null,
      index: true,
    },
    childProvisionIds: {
      type: [Schema.Types.ObjectId],
      ref: 'Provision',
      default: [],
    },
    relatedProvisionRefs: {
      type: [relatedProvisionRefSchema],
      default: [],
    },
    latestDocumentId: {
      type: Schema.Types.ObjectId,
      ref: 'LegalDocument',
      required: true,
      index: true,
    },
  },
  {
    collection: 'provisions',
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

provisionSchema.index({ actOrRulesName: 1, provisionType: 1, identifier: 1 });
provisionSchema.index({ documentType: 1, sourceTier: 1 });

provisionSchema.pre('validate', function (next) {
  if (this.documentType) {
    this.sourceTier = getSourceTierForDocumentType(this.documentType);
  }
  next();
});

export function toProvisionDTO(doc: ProvisionDoc): ProvisionDTO {
  return {
    id: doc.id ?? String(doc._id),
    provisionKey: doc.provisionKey,
    actOrRulesName: doc.actOrRulesName,
    documentType: doc.documentType,
    sourceTier: doc.sourceTier,
    provisionType: doc.provisionType,
    identifier: doc.identifier,
    heading: doc.heading ?? null,
    hierarchyPath: [...(doc.hierarchyPath ?? [])],
    parentProvisionId: doc.parentProvisionId ? String(doc.parentProvisionId) : null,
    childProvisionIds: (doc.childProvisionIds ?? []).map((id) => String(id)),
    relatedProvisionRefs: (doc.relatedProvisionRefs ?? []).map((ref) => ({
      targetProvisionId: ref.targetProvisionId ? String(ref.targetProvisionId) : null,
      targetIdentifier: ref.targetIdentifier,
      relationType: ref.relationType,
      verified: Boolean(ref.verified),
      note: ref.note ?? null,
    })),
    latestDocumentId: String(doc.latestDocumentId),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const Provision: Model<ProvisionDoc> =
  (mongoose.models.Provision as Model<ProvisionDoc> | undefined) ??
  mongoose.model<ProvisionDoc>('Provision', provisionSchema);
