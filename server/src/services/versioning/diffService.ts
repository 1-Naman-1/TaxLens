import { diffLines, diffWordsWithSpace } from 'diff';
import type { LegalDocumentSummaryDTO } from '../../models/LegalDocument.js';
import type { ProvisionDTO } from '../../models/Provision.js';
import type { ProvisionVersionDTO } from '../../models/ProvisionVersion.js';

export interface DiffHunk {
  type: 'added' | 'removed' | 'unchanged';
  value: string;
}

export interface VersionCompareMetadata {
  version: ProvisionVersionDTO;
  sourceDocument: Pick<
    LegalDocumentSummaryDTO,
    'id' | 'title' | 'documentType' | 'sourceTier' | 'issuingAuthority' | 'officialUrl' | 'amendmentInfo'
  > | null;
}

export interface ProvisionVersionDiffResult {
  provision: ProvisionDTO;
  baseVersion: VersionCompareMetadata;
  targetVersion: VersionCompareMetadata;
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
}

export const LEGAL_APPLICABILITY_CAVEAT =
  'Textual comparison only: differences in wording between two versions do not by themselves determine legal applicability for a specific transaction date, assessment year, or proceeding. Always verify commencement notifications, Finance Act savings clauses, and transitional rules in the official source documents.';

function mapChangeParts(
  parts: Array<{ added?: boolean; removed?: boolean; value: string }>
): DiffHunk[] {
  return parts.map((part) => ({
    type: part.added ? 'added' : part.removed ? 'removed' : 'unchanged',
    value: part.value,
  }));
}

export function compareProvisionVersions(input: {
  provision: ProvisionDTO;
  v1: ProvisionVersionDTO;
  v2: ProvisionVersionDTO;
  v1SourceDoc: VersionCompareMetadata['sourceDocument'];
  v2SourceDoc: VersionCompareMetadata['sourceDocument'];
}): ProvisionVersionDiffResult {
  const { provision, v1, v2, v1SourceDoc, v2SourceDoc } = input;

  const wordDiff = mapChangeParts(diffWordsWithSpace(v1.exactText, v2.exactText));
  const lineDiff = mapChangeParts(diffLines(v1.exactText, v2.exactText));

  const addedParts = wordDiff.filter((h) => h.type === 'added').length;
  const removedParts = wordDiff.filter((h) => h.type === 'removed').length;
  const unchangedParts = wordDiff.filter((h) => h.type === 'unchanged').length;
  const hasTextChanges = addedParts > 0 || removedParts > 0;

  const completenessWarnings: string[] = [];
  if (v1.validFrom === null) {
    completenessWarnings.push(
      `Base version (${v1.versionIdentifier}) has an unknown validFrom date (null).`
    );
  }
  if (v2.validFrom === null) {
    completenessWarnings.push(
      `Target version (${v2.versionIdentifier}) has an unknown validFrom date (null).`
    );
  }
  if (v1.validUntil === null && v2.validUntil === null) {
    completenessWarnings.push(
      'Both compared versions have validUntil: null — verify which version superseded the other and confirm exact cut-off dates.'
    );
  }
  if (v1.verificationStatus !== 'VERIFIED') {
    completenessWarnings.push(
      `Base version (${v1.versionIdentifier}) verification status is ${v1.verificationStatus}.`
    );
  }
  if (v2.verificationStatus !== 'VERIFIED') {
    completenessWarnings.push(
      `Target version (${v2.versionIdentifier}) verification status is ${v2.verificationStatus}.`
    );
  }
  if (v1.parserMetadata.confidence === 'LOW' || v2.parserMetadata.confidence === 'LOW') {
    completenessWarnings.push(
      'At least one compared version has LOW parser confidence — inspect the original PDF/HTML source directly.'
    );
  }
  for (const w of v1.parserMetadata.warnings) {
    completenessWarnings.push(`v${v1.versionNumber}: ${w}`);
  }
  for (const w of v2.parserMetadata.warnings) {
    completenessWarnings.push(`v${v2.versionNumber}: ${w}`);
  }

  return {
    provision,
    baseVersion: {
      version: v1,
      sourceDocument: v1SourceDoc,
    },
    targetVersion: {
      version: v2,
      sourceDocument: v2SourceDoc,
    },
    wordDiff,
    lineDiff,
    stats: {
      addedParts,
      removedParts,
      unchangedParts,
      hasTextChanges,
    },
    completenessWarnings: Array.from(new Set(completenessWarnings)),
    legalApplicabilityCaveat: LEGAL_APPLICABILITY_CAVEAT,
  };
}
