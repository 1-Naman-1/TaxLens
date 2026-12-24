import type {
  ApplicablePeriods,
  LegalDocumentType,
  SourceTier,
  VerificationStatus,
} from './sources';

export type ProvisionType =
  | 'CHAPTER'
  | 'SECTION'
  | 'SUBSECTION'
  | 'CLAUSE'
  | 'PROVISO'
  | 'EXPLANATION'
  | 'RULE'
  | 'SUBRULE'
  | 'SCHEDULE'
  | 'PARAGRAPH'
  | 'CIRCULAR_ITEM'
  | 'FAQ_ITEM'
  | 'OTHER';

export type RelatedProvisionRelationType =
  | 'CROSS_REFERENCE'
  | 'AMENDS'
  | 'TRANSITIONAL_CORRESPONDENCE'
  | 'DEFINED_IN'
  | 'SEE_ALSO';

export type ParserConfidence = 'HIGH' | 'MEDIUM' | 'LOW';

export interface RelatedProvisionRefDTO {
  targetProvisionId: string | null;
  targetIdentifier: string;
  relationType: RelatedProvisionRelationType;
  verified: boolean;
  note: string | null;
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
  createdAt: string;
  updatedAt: string;
}

export interface ProvisionListItem extends ProvisionDTO {
  versionCount: number;
  latestVersion: {
    id: string;
    versionNumber: number;
    versionIdentifier: string;
    validFrom: string | null;
    validUntil: string | null;
    verificationStatus: VerificationStatus;
    confidence: ParserConfidence;
  } | null;
}

export interface AmendmentSourceRefDTO {
  amendmentActOrNotification: string | null;
  officialUrl: string | null;
  sourceDocumentId: string | null;
  effectiveDateNote: string | null;
}

export interface ProvisionVersionDTO {
  id: string;
  provisionId: string;
  versionNumber: number;
  versionIdentifier: string;
  exactText: string;
  contentHash: string;
  validFrom: string | null;
  validUntil: string | null;
  applicablePeriods: ApplicablePeriods;
  amendmentSourceRef: AmendmentSourceRefDTO | null;
  sourceDocumentId: string;
  pageRange: { startPage?: number; endPage?: number } | null;
  verificationStatus: VerificationStatus;
  parserMetadata: {
    parserVersion: string;
    confidence: ParserConfidence;
    warnings: string[];
    manuallyEdited: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface SourceProvenanceSummary {
  id: string;
  title: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  issuingAuthority: string;
  officialUrl: string | null;
  amendmentInfo: string | null;
  retrievedAt: string;
}

export interface ProvisionVersionWithSource extends ProvisionVersionDTO {
  sourceDocument: SourceProvenanceSummary | null;
}

export interface ProvisionDetailResponse {
  provision: ProvisionDTO;
  parentProvision: ProvisionDTO | null;
  childProvisions: ProvisionDTO[];
  versions: ProvisionVersionWithSource[];
}

export interface TemporalResolutionResponse {
  provision: ProvisionDTO;
  resolution: {
    status: 'RESOLVED' | 'UNRESOLVED' | 'AMBIGUOUS';
    targetDate: string;
    resolvedVersion: ProvisionVersionDTO | null;
    candidateVersions: ProvisionVersionDTO[];
    reason: string;
    warnings: string[];
  };
  resolvedSourceDocument: SourceProvenanceSummary | null;
}

export interface DiffHunk {
  type: 'added' | 'removed' | 'unchanged';
  value: string;
}

export interface ProvisionComparisonResponse {
  comparison: {
    provision: ProvisionDTO;
    baseVersion: {
      version: ProvisionVersionDTO;
      sourceDocument: SourceProvenanceSummary | null;
    };
    targetVersion: {
      version: ProvisionVersionDTO;
      sourceDocument: SourceProvenanceSummary | null;
    };
    wordDiff: DiffHunk[];
    lineDiff: DiffHunk[];
    stats: {
      addedParts: number;
      removedParts: number;
      unchangedParts: number;
      hasTextChanges: boolean;
    };
    completenessWarnings: string[];
    legalApplicabilityCaveat: string;
  };
}

export interface ParseDocumentSummary {
  documentId: string;
  parserVersion: string;
  overallConfidence: ParserConfidence;
  provisionsCreated: number;
  provisionsMatched: number;
  versionsCreated: number;
  unchangedSkipped: number;
  warnings: string[];
  provisions: ProvisionDTO[];
}

export const PROVISION_TYPE_LABELS: Record<ProvisionType, string> = {
  CHAPTER: 'Chapter',
  SECTION: 'Section',
  SUBSECTION: 'Sub-section',
  CLAUSE: 'Clause',
  PROVISO: 'Proviso',
  EXPLANATION: 'Explanation',
  RULE: 'Rule',
  SUBRULE: 'Sub-rule',
  SCHEDULE: 'Schedule',
  PARAGRAPH: 'Paragraph',
  CIRCULAR_ITEM: 'Circular Item',
  FAQ_ITEM: 'FAQ Item',
  OTHER: 'Other',
};
