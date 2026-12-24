import type {
  LegalDocumentType,
  SourceTier,
} from '../../models/LegalDocument.js';
import type {
  ProvisionType,
  RelatedProvisionRelationType,
} from '../../models/Provision.js';
import type { PageRange, ParserConfidence } from '../../models/ProvisionVersion.js';

export const PARSER_VERSION = 'phase3-deterministic-v1';

export interface ParsedCrossReference {
  targetIdentifier: string;
  relationType: RelatedProvisionRelationType;
  verified: false;
  note?: string;
}

export interface ParsedProvisionNode {
  provisionKey: string;
  actOrRulesName: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  provisionType: ProvisionType;
  identifier: string;
  heading: string | null;
  hierarchyPath: string[];
  parentProvisionKey: string | null;
  exactText: string;
  pageRange: PageRange | null;
  relatedProvisionRefs: ParsedCrossReference[];
  confidence: ParserConfidence;
  warnings: string[];
}

export interface DocumentParseOutput {
  parserVersion: string;
  actOrRulesName: string;
  provisions: ParsedProvisionNode[];
  warnings: string[];
  overallConfidence: ParserConfidence;
}
