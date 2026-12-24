export type LegalDocumentType =
  | 'STATUTE'
  | 'RULES'
  | 'NOTIFICATION_CIRCULAR'
  | 'FORMS_GUIDANCE'
  | 'FAQ_EXPLANATORY';

export type SourceTier = 1 | 2 | 3 | 4 | 5;

export type ExtractionStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'EXTRACTED'
  | 'NEEDS_REVIEW'
  | 'FAILED';

export type VerificationStatus = 'UNVERIFIED' | 'NEEDS_REVIEW' | 'VERIFIED';

export type IngestionJobStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'SKIPPED_UNCHANGED'
  | 'NEEDS_REVIEW'
  | 'FAILED';

export type SourceInputType = 'FILE_UPLOAD' | 'URL_FETCH' | 'BATCH_CLI' | 'REINGEST';

export interface ApplicablePeriods {
  financialYears?: string[];
  assessmentYears?: string[];
  taxYears?: string[];
}

export interface ExtractionSummary {
  pageCount?: number;
  charCount: number;
  extractorVersion: string;
  warnings: string[];
}

export interface StorageRefDTO {
  provider: 'local' | 'supabase' | 'r2';
  bucketOrPath: string;
  key: string;
}

export interface LegalDocumentSummary {
  id: string;
  title: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  legalStatusNote: string | null;
  issuingAuthority: string;
  actOrRulesName: string | null;
  officialUrl: string | null;
  publicationDate: string | null;
  commencementDate: string | null;
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  applicablePeriods: ApplicablePeriods;
  amendmentInfo: string | null;
  mimeType: 'application/pdf' | 'text/html';
  originalFileName: string;
  fileSizeBytes: number;
  contentHash: string;
  storageRef: StorageRefDTO;
  extractionSummary: ExtractionSummary;
  extractionStatus: ExtractionStatus;
  verificationStatus: VerificationStatus;
  retrievedAt: string;
  lastVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CorpusStats {
  totalDocuments: number;
  extractedCount: number;
  needsReviewCount: number;
  failedExtractionCount: number;
  verifiedCount: number;
  failedJobsCount: number;
}

export interface IngestionJobDTO {
  id: string;
  legalDocumentId: string | null;
  sourceInputType: SourceInputType;
  sourceUrlOrFile: string;
  status: IngestionJobStatus;
  startedAt: string | null;
  completedAt: string | null;
  contentHash: string | null;
  previousContentHash: string | null;
  processingVersion: string;
  errorDetails: {
    code?: string;
    message: string;
    details?: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedPreviewPage {
  pageNumber: number;
  text: string;
}

export interface SourceDetailResponse {
  document: LegalDocumentSummary;
  extractedPreview: {
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    pages: ExtractedPreviewPage[];
  };
  jobs: IngestionJobDTO[];
}

export interface IngestionMutationResponse {
  outcome:
    | 'CREATED'
    | 'UPDATED_NEW_HASH'
    | 'REEXTRACTED'
    | 'SKIPPED_UNCHANGED'
    | 'NEEDS_REVIEW'
    | 'FAILED';
  document: LegalDocumentSummary;
  job: IngestionJobDTO;
}

export const DOCUMENT_TYPE_LABELS: Record<LegalDocumentType, string> = {
  STATUTE: 'Tier 1 · Statute / Act',
  RULES: 'Tier 2 · Rules',
  NOTIFICATION_CIRCULAR: 'Tier 3 · Notification / Circular',
  FORMS_GUIDANCE: 'Tier 4 · Forms & Guidance',
  FAQ_EXPLANATORY: 'Tier 5 · FAQ / Explanatory',
};
