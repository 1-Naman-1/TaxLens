import crypto from 'node:crypto';
import type { ApplicablePeriods, LegalDocumentType, SourceTier, VerificationStatus } from '../../models/LegalDocument.js';
import type { PageRange } from '../../models/ProvisionVersion.js';

export interface LegalChunkerConfig {
  targetChars?: number;
  overlapChars?: number;
}

export interface ChunkingInput {
  legalDocumentId: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  headingPath: string[];
  heading: string | null;
  exactText: string;
  pageRange: PageRange | null;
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
}

export interface GeneratedChunk {
  legalDocumentId: string;
  provisionId: string | null;
  provisionVersionId: string | null;
  chunkIndex: number;
  chunkText: string;
  contextualizedText: string;
  contentHash: string;
  pageRange: PageRange | null;
  headingPath: string[];
  metadata: ChunkingInput['metadata'];
  tokenCountEstimate: number;
}

export const DEFAULT_CHUNK_TARGET_CHARS = 1500;
export const DEFAULT_CHUNK_OVERLAP_CHARS = 180;

export function estimateTokenCount(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function computeChunkContentHash(contextualizedText: string): string {
  return crypto.createHash('sha256').update(contextualizedText, 'utf8').digest('hex');
}

function formatDateIso(date: Date | null | undefined): string | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Builds the deterministic hierarchy breadcrumb prefix so statutory context
 * (Act, Chapter, Section/Rule, heading, version, validity dates) is never lost
 * when embedding or keyword-indexing a chunk.
 */
export function buildContextHeader(input: ChunkingInput): string {
  const pathParts = input.headingPath.map((p) => p.trim()).filter(Boolean);

  if (pathParts.length === 0) {
    if (input.metadata.actOrRulesName) {
      pathParts.push(input.metadata.actOrRulesName);
    }
    if (input.metadata.identifier) {
      pathParts.push(
        input.metadata.provisionType
          ? `${input.metadata.provisionType} ${input.metadata.identifier}`
          : input.metadata.identifier
      );
    }
  } else if (
    input.metadata.actOrRulesName &&
    !pathParts[0]!.toLowerCase().includes(input.metadata.actOrRulesName.toLowerCase())
  ) {
    pathParts.unshift(input.metadata.actOrRulesName);
  }

  if (input.heading && input.heading.trim().length > 0) {
    const last = pathParts[pathParts.length - 1] ?? '';
    if (!last.toLowerCase().includes(input.heading.trim().toLowerCase())) {
      pathParts.push(input.heading.trim());
    }
  }

  const versionTag =
    input.metadata.versionIdentifier ||
    (input.metadata.versionNumber !== null ? `v${input.metadata.versionNumber}` : null);

  const metaParts: string[] = [];
  if (versionTag) metaParts.push(`Version: ${versionTag}`);

  const fromStr = formatDateIso(input.metadata.validFrom);
  const untilStr = formatDateIso(input.metadata.validUntil);
  if (fromStr || untilStr) {
    metaParts.push(`Valid: ${fromStr ?? 'unknown'} to ${untilStr ?? 'present/unknown'}`);
  }

  const breadcrumb = pathParts.join(' > ') || 'Official Tax Document';
  const suffix = metaParts.length > 0 ? ` | ${metaParts.join(' | ')}` : '';
  return `[${breadcrumb}${suffix}]`;
}

/**
 * Splits a long statutory provision at logical legal boundaries:
 * provisos -> explanations -> numbered clauses -> paragraph breaks -> line breaks -> sentences -> words.
 */
function splitIntoStatutoryUnits(text: string, targetChars: number): string[] {
  const splitPatterns: RegExp[] = [
    /\n(?=\s*Provided\s+(?:also\s+|further\s+)?that\b)/i,
    /\n(?=\s*Explanation(?:\s+\d+)?[\s.—:-])/i,
    /\n(?=\s*\([a-z0-9]{1,4}\)\s+)/i,
    /\n{2,}/,
    /\n/,
    /(?<=[.;:])\s+/,
  ];

  const recursiveSplit = (segment: string, patternIndex: number): string[] => {
    const trimmed = segment.trim();
    if (!trimmed) return [];
    if (trimmed.length <= targetChars) {
      return [trimmed];
    }

    if (patternIndex >= splitPatterns.length) {
      // Hard whitespace fallback so chunks never exceed targetChars wildly
      const parts: string[] = [];
      let cursor = 0;
      while (cursor < trimmed.length) {
        let end = Math.min(cursor + targetChars, trimmed.length);
        if (end < trimmed.length) {
          const lastSpace = trimmed.lastIndexOf(' ', end);
          if (lastSpace > cursor + Math.floor(targetChars * 0.5)) {
            end = lastSpace;
          }
        }
        const slice = trimmed.slice(cursor, end).trim();
        if (slice) parts.push(slice);
        cursor = end;
      }
      return parts;
    }

    const pattern = splitPatterns[patternIndex]!;
    const pieces = trimmed
      .split(pattern)
      .map((s) => s.trim())
      .filter(Boolean);

    if (pieces.length <= 1) {
      return recursiveSplit(trimmed, patternIndex + 1);
    }

    const output: string[] = [];
    for (const piece of pieces) {
      if (piece.length <= targetChars) {
        output.push(piece);
      } else {
        output.push(...recursiveSplit(piece, patternIndex + 1));
      }
    }
    return output;
  };

  return recursiveSplit(text, 0);
}

/**
 * Extracts a clean trailing overlap ending at a word boundary without slicing mid-identifier.
 */
function takeTrailingOverlap(text: string, maxOverlapChars: number): string {
  if (maxOverlapChars <= 0 || text.length === 0) return '';
  if (text.length <= maxOverlapChars) return text.trim();

  const tail = text.slice(text.length - maxOverlapChars);
  const firstSpace = tail.indexOf(' ');
  const clean = firstSpace > 0 && firstSpace < tail.length - 10 ? tail.slice(firstSpace + 1) : tail;
  return clean.trim();
}

/**
 * Deterministic, structure-aware legal chunker operating strictly on a single
 * ProvisionVersion (or standalone document excerpt) without paraphrasing.
 */
export function chunkProvisionVersion(
  input: ChunkingInput,
  config?: LegalChunkerConfig
): GeneratedChunk[] {
  const targetChars = Math.max(300, config?.targetChars ?? DEFAULT_CHUNK_TARGET_CHARS);
  const overlapChars = Math.max(
    0,
    Math.min(config?.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS, Math.floor(targetChars * 0.3))
  );

  const verbatimBody = input.exactText.replace(/\r\n/g, '\n').trim();
  if (!verbatimBody) {
    return [];
  }

  const header = buildContextHeader(input);
  const normalizedHeadingPath = [...input.headingPath];
  if (
    input.metadata.actOrRulesName &&
    (normalizedHeadingPath.length === 0 ||
      !normalizedHeadingPath[0]!.toLowerCase().includes(input.metadata.actOrRulesName.toLowerCase()))
  ) {
    normalizedHeadingPath.unshift(input.metadata.actOrRulesName);
  }

  let chunkTexts: string[];
  if (verbatimBody.length <= targetChars) {
    chunkTexts = [verbatimBody];
  } else {
    const units = splitIntoStatutoryUnits(verbatimBody, targetChars);
    chunkTexts = [];
    let current = '';

    for (const unit of units) {
      if (!current) {
        current = unit;
        continue;
      }

      const candidate = `${current}\n${unit}`;
      if (candidate.length <= targetChars) {
        current = candidate;
      } else {
        chunkTexts.push(current);
        const overlap = takeTrailingOverlap(current, overlapChars);
        if (overlap && overlap.length + 1 + unit.length <= targetChars * 1.15) {
          current = `${overlap}\n${unit}`;
        } else {
          current = unit;
        }
      }
    }

    if (current.trim()) {
      chunkTexts.push(current.trim());
    }
  }

  return chunkTexts.map((chunkText, chunkIndex) => {
    const totalSuffix = chunkTexts.length > 1 ? ` [Part ${chunkIndex + 1}/${chunkTexts.length}]` : '';
    const contextualizedText = `${header}${totalSuffix}\n${chunkText}`;
    const contentHash = computeChunkContentHash(contextualizedText);

    return {
      legalDocumentId: input.legalDocumentId,
      provisionId: input.provisionId,
      provisionVersionId: input.provisionVersionId,
      chunkIndex,
      chunkText,
      contextualizedText,
      contentHash,
      pageRange: input.pageRange ? { ...input.pageRange } : null,
      headingPath: normalizedHeadingPath,
      metadata: {
        ...input.metadata,
        applicablePeriods: {
          financialYears: [...(input.metadata.applicablePeriods?.financialYears ?? [])],
          assessmentYears: [...(input.metadata.applicablePeriods?.assessmentYears ?? [])],
          taxYears: [...(input.metadata.applicablePeriods?.taxYears ?? [])],
        },
      },
      tokenCountEstimate: estimateTokenCount(contextualizedText),
    };
  });
}
