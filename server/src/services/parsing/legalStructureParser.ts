import type {
  ExtractedTextPageItem,
  LegalDocumentType,
  SourceTier,
} from '../../models/LegalDocument.js';
import type { ProvisionType } from '../../models/Provision.js';
import type { PageRange, ParserConfidence } from '../../models/ProvisionVersion.js';
import { extractCrossReferences } from './crossReferences.js';
import { buildProvisionKey, resolveCanonicalCorpusPrefix } from './provisionKey.js';
import { PARSER_VERSION, type DocumentParseOutput, type ParsedProvisionNode } from './types.js';

export interface ParseableDocumentInput {
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  title: string;
  actOrRulesName: string | null;
  contentHash: string;
  extractedText: ExtractedTextPageItem[];
}

interface IndexedLine {
  lineIndex: number;
  pageNumber: number;
  raw: string;
  clean: string;
}

interface DraftNode {
  provisionKey: string;
  provisionType: ProvisionType;
  identifier: string;
  heading: string | null;
  hierarchyPath: string[];
  parentProvisionKey: string | null;
  startLine: number;
  endLine: number;
  confidence: ParserConfidence;
  warnings: string[];
  explicitText?: string;
}

function stripMarkdownHeadingPrefix(line: string): string {
  return line.replace(/^#{1,6}\s+/, '').trim();
}

function buildIndexedLines(pages: ExtractedTextPageItem[]): IndexedLine[] {
  const result: IndexedLine[] = [];
  let lineIndex = 0;

  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const page = pages[pIdx];
    if (!page) continue;
    const pageNumber = page.pageNumber ?? pIdx + 1;
    const lines = (page.text ?? '').replace(/\r\n/g, '\n').split('\n');
    for (const rawLine of lines) {
      const trimmed = rawLine.trimEnd();
      result.push({
        lineIndex,
        pageNumber,
        raw: trimmed,
        clean: stripMarkdownHeadingPrefix(trimmed.trim()),
      });
      lineIndex += 1;
    }
  }
  return result;
}

function sliceExactTextAndPages(
  lines: IndexedLine[],
  startLine: number,
  endLine: number
): { exactText: string; pageRange: PageRange | null } {
  const boundedStart = Math.max(0, startLine);
  const boundedEnd = Math.min(lines.length - 1, endLine);
  if (boundedEnd < boundedStart || lines.length === 0) {
    return { exactText: '', pageRange: null };
  }

  const slice = lines.slice(boundedStart, boundedEnd + 1);
  let firstNonEmpty = 0;
  while (firstNonEmpty < slice.length && !(slice[firstNonEmpty]?.raw.trim())) {
    firstNonEmpty += 1;
  }
  let lastNonEmpty = slice.length - 1;
  while (lastNonEmpty >= firstNonEmpty && !(slice[lastNonEmpty]?.raw.trim())) {
    lastNonEmpty -= 1;
  }

  if (firstNonEmpty > lastNonEmpty) {
    return { exactText: '', pageRange: null };
  }

  const contentSlice = slice.slice(firstNonEmpty, lastNonEmpty + 1);
  const firstLine = contentSlice[0];
  const lastLine = contentSlice[contentSlice.length - 1];
  if (!firstLine || !lastLine) {
    return { exactText: '', pageRange: null };
  }

  const exactText = contentSlice.map((l) => l.raw).join('\n');
  return {
    exactText,
    pageRange: { startPage: firstLine.pageNumber, endPage: lastLine.pageNumber },
  };
}

function splitSectionHeadingAndBody(rest: string): {
  heading: string | null;
  inlineBody: string | null;
} {
  const dashMatch = rest.match(/^(.+?)\s*(?:\.—|—|\.-|–|-)\s*(.+)$/);
  if (dashMatch?.[1] && dashMatch[2]) {
    const candidateHeading = dashMatch[1].trim().replace(/\.$/, '');
    const body = dashMatch[2].trim();
    return {
      heading: candidateHeading || null,
      inlineBody: body || null,
    };
  }

  if (/^\(\d+[A-Z]?\)\s*/.test(rest)) {
    return {
      heading: null,
      inlineBody: rest.trim(),
    };
  }

  return {
    heading: rest.trim().replace(/\.$/, '') || null,
    inlineBody: null,
  };
}

function isRomanNumeralLabel(label: string): boolean {
  return /^(?:i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/i.test(label);
}

function isLikelyStatuteSectionHeader(
  clean: string,
  prevClean: string,
  insideBody: boolean
): { identifier: string; rest: string } | null {
  const explicitMatch = clean.match(
    /^(?:Section|Sec\.?)\s+(\d{1,3}[A-Z]{0,4})\.?\s*(.*)$/i
  );
  if (explicitMatch?.[1]) {
    return {
      identifier: explicitMatch[1].toUpperCase(),
      rest: (explicitMatch[2] ?? '').trim(),
    };
  }

  const numberedMatch = clean.match(/^(\d{1,3}[A-Z]{0,4})\.\s+(.+)$/);
  if (!numberedMatch?.[1] || !numberedMatch[2]) return null;

  const identifier = numberedMatch[1];
  const rest = numberedMatch[2];

  if (/^(19\d{2}|20\d{2})$/.test(identifier)) {
    return null;
  }

  const hasAlphaSuffix = /[A-Z]{1,4}$/.test(identifier);
  const hasMarginalDash = /(?:\.—|—|\.-)/.test(rest);
  const startsWithSubsection = /^\(\d+[A-Z]?\)/.test(rest);
  const afterBlankOrBoundary = !prevClean || /^(?:CHAPTER|PART|SCHEDULE)\b/i.test(prevClean);

  if (hasAlphaSuffix || hasMarginalDash || startsWithSubsection) {
    return { identifier, rest };
  }

  if (!insideBody && afterBlankOrBoundary && /^[A-Z]/.test(rest)) {
    return { identifier, rest };
  }

  return null;
}

function isLikelyRuleHeader(
  clean: string,
  prevClean: string,
  insideBody: boolean
): { identifier: string; rest: string } | null {
  const explicitMatch = clean.match(/^Rule\s+(\d{1,3}[A-Z]{0,4})\.?\s*(.*)$/i);
  if (explicitMatch?.[1]) {
    return {
      identifier: explicitMatch[1].toUpperCase(),
      rest: (explicitMatch[2] ?? '').trim(),
    };
  }

  const numberedMatch = clean.match(/^(\d{1,3}[A-Z]{0,4})\.\s+(.+)$/);
  if (!numberedMatch?.[1] || !numberedMatch[2]) return null;

  const identifier = numberedMatch[1];
  const rest = numberedMatch[2];
  if (/^(19\d{2}|20\d{2})$/.test(identifier)) return null;

  const hasAlphaSuffix = /[A-Z]{1,4}$/.test(identifier);
  const hasMarginalDash = /(?:\.—|—|\.-)/.test(rest);
  const startsWithSubrule = /^\(\d+[A-Z]?\)/.test(rest);
  const afterBlankOrBoundary = !prevClean || /^(?:CHAPTER|PART|APPENDIX|FORM)\b/i.test(prevClean);

  if (
    hasAlphaSuffix ||
    hasMarginalDash ||
    startsWithSubrule ||
    (!insideBody && afterBlankOrBoundary && /^[A-Z]/.test(rest))
  ) {
    return { identifier, rest };
  }

  return null;
}

/**
 * Parses STATUTE and RULES documents into hierarchical Provision nodes.
 */
function parseStatutoryOrRulesDocument(
  input: ParseableDocumentInput,
  lines: IndexedLine[],
  actOrRulesName: string,
  corpusPrefix: string
): DocumentParseOutput {
  const isRules = input.documentType === 'RULES';
  const primaryType: ProvisionType = isRules ? 'RULE' : 'SECTION';
  const subType: ProvisionType = isRules ? 'SUBRULE' : 'SUBSECTION';
  const primarySegment = isRules ? 'RULE' : 'SEC';
  const subSegment = isRules ? 'SUBRULE' : 'SUBSEC';

  const usedKeys = new Set<string>();
  const drafts: DraftNode[] = [];
  const docWarnings: string[] = [];

  let activeChapter: DraftNode | null = null;
  let activeChapterFirstChildStarted = false;
  let activePrimary: DraftNode | null = null;
  let activeSub: DraftNode | null = null;
  let activeClause: DraftNode | null = null;
  let activeSpecial: DraftNode | null = null;

  let provisoCounter = 0;
  let explanationCounter = 0;

  const closeSpecial = (endLine: number) => {
    if (activeSpecial && activeSpecial.endLine < 0) {
      activeSpecial.endLine = endLine;
    }
    activeSpecial = null;
  };

  const closeClause = (endLine: number) => {
    closeSpecial(endLine);
    if (activeClause && activeClause.endLine < 0) {
      activeClause.endLine = endLine;
    }
    activeClause = null;
  };

  const closeSub = (endLine: number) => {
    closeClause(endLine);
    if (activeSub && activeSub.endLine < 0) {
      activeSub.endLine = endLine;
    }
    activeSub = null;
  };

  const closePrimary = (endLine: number) => {
    closeSub(endLine);
    if (activePrimary && activePrimary.endLine < 0) {
      activePrimary.endLine = endLine;
    }
    activePrimary = null;
  };

  const closeChapter = (endLine: number) => {
    closePrimary(endLine);
    if (activeChapter && activeChapter.endLine < 0) {
      activeChapter.endLine = endLine;
    }
    activeChapter = null;
    activeChapterFirstChildStarted = false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const clean = line.clean;
    const prevClean = i > 0 ? (lines[i - 1]?.clean ?? '') : '';

    if (!clean) {
      continue;
    }

    // 1. CHAPTER or PART
    const chapterMatch = clean.match(
      /^(CHAPTER|PART)\s+([IVXLCDM]+(?:-[A-Z0-9]+)?|\d+[A-Z]?)\b(?:\s*[-—:.]?\s*(.*))?$/i
    );
    if (chapterMatch?.[1] && chapterMatch[2]) {
      closeChapter(i - 1);
      const kindWord = chapterMatch[1].toUpperCase() === 'PART' ? 'Part' : 'Chapter';
      const chapterNum = chapterMatch[2].toUpperCase();
      let chapterHeading = chapterMatch[3]?.trim() || null;

      if (!chapterHeading && i + 1 < lines.length) {
        const nextClean = lines[i + 1]?.clean ?? '';
        if (
          nextClean &&
          !/^(?:CHAPTER|PART|SCHEDULE|\d+[A-Z]?\.|\()/i.test(nextClean) &&
          nextClean.length <= 120
        ) {
          chapterHeading = nextClean;
        }
      }

      const label = `${kindWord} ${chapterNum}`;
      const key = buildProvisionKey(
        corpusPrefix,
        kindWord === 'Part' ? 'PART' : 'CH',
        chapterNum,
        usedKeys
      );
      activeChapter = {
        provisionKey: key,
        provisionType: 'CHAPTER',
        identifier: label,
        heading: chapterHeading,
        hierarchyPath: [actOrRulesName, chapterHeading ? `${label} — ${chapterHeading}` : label],
        parentProvisionKey: null,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      activeChapterFirstChildStarted = false;
      drafts.push(activeChapter);
      continue;
    }

    // 2. SCHEDULE
    const scheduleMatch = clean.match(
      /^(?:THE\s+)?(FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|ELEVENTH|TWELFTH|THIRTEENTH|FOURTEENTH|FIFTEENTH|\d+[A-Z]?|[IVXLCDM]+)\s+SCHEDULE\b(?:\s*[-—:.]?\s*(.*))?$|^SCHEDULE\s+([IVXLCDM]+|\d+[A-Z]?)\b(?:\s*[-—:.]?\s*(.*))?$/i
    );
    if (scheduleMatch && clean === clean.toUpperCase()) {
      closeChapter(i - 1);
      const schedNum = (scheduleMatch[1] || scheduleMatch[3] || 'I').toUpperCase();
      const schedHeading = (scheduleMatch[2] || scheduleMatch[4] || '').trim() || null;
      const label = `Schedule ${schedNum}`;
      const key = buildProvisionKey(corpusPrefix, 'SCH', schedNum, usedKeys);
      activeChapter = {
        provisionKey: key,
        provisionType: 'SCHEDULE',
        identifier: label,
        heading: schedHeading,
        hierarchyPath: [actOrRulesName, schedHeading ? `${label} — ${schedHeading}` : label],
        parentProvisionKey: null,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      activeChapterFirstChildStarted = false;
      drafts.push(activeChapter);
      continue;
    }

    // 3. SECTION (for STATUTE) or RULE (for RULES)
    const insideBody = Boolean(activeSub || activeClause || activeSpecial);
    const primaryHeader: { identifier: string; rest: string } | null = isRules
      ? isLikelyRuleHeader(clean, prevClean, insideBody)
      : isLikelyStatuteSectionHeader(clean, prevClean, insideBody);

    if (primaryHeader) {
      closePrimary(i - 1);
      if (activeChapter && !activeChapterFirstChildStarted) {
        activeChapter.endLine = i - 1;
        activeChapterFirstChildStarted = true;
      }

      provisoCounter = 0;
      explanationCounter = 0;

      const { heading, inlineBody } = splitSectionHeadingAndBody(primaryHeader.rest);
      const primaryKey = buildProvisionKey(
        corpusPrefix,
        primarySegment,
        primaryHeader.identifier,
        usedKeys
      );
      const primaryLabel = `${isRules ? 'Rule' : 'Section'} ${primaryHeader.identifier}`;
      const parentPath = activeChapter ? activeChapter.hierarchyPath : [actOrRulesName];

      const createdPrimary: DraftNode = {
        provisionKey: primaryKey,
        provisionType: primaryType,
        identifier: isRules ? `Rule ${primaryHeader.identifier}` : primaryHeader.identifier,
        heading,
        hierarchyPath: [...parentPath, primaryLabel],
        parentProvisionKey: activeChapter ? activeChapter.provisionKey : null,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      activePrimary = createdPrimary;
      drafts.push(createdPrimary);

      if (inlineBody) {
        const inlineSubMatch = inlineBody.match(/^\((\d+[A-Z]?)\)\s*(.*)$/);
        if (inlineSubMatch?.[1]) {
          const subNum = inlineSubMatch[1];
          const inlineSubId: string = isRules
            ? `Rule ${primaryHeader.identifier}(${subNum})`
            : `${primaryHeader.identifier}(${subNum})`;
          const subKey = buildProvisionKey(primaryKey, subSegment, subNum, usedKeys);
          const subLabel = `${isRules ? 'Sub-rule' : 'Sub-section'} (${subNum})`;
          const createdSub: DraftNode = {
            provisionKey: subKey,
            provisionType: subType,
            identifier: inlineSubId,
            heading: null,
            hierarchyPath: [...createdPrimary.hierarchyPath, subLabel],
            parentProvisionKey: primaryKey,
            startLine: i,
            endLine: -1,
            confidence: 'HIGH',
            warnings: [],
            explicitText: inlineBody,
          };
          activeSub = createdSub;
          drafts.push(createdSub);
        }
      }

      continue;
    }

    // 4. SUB-SECTION / SUB-RULE: "(1) ...", "(1A) ..."
    const subMatch = clean.match(/^\((\d+[A-Z]{0,2})\)\s+(.+)$/);
    if (subMatch?.[1] && activePrimary) {
      const currentPrimary: DraftNode = activePrimary;
      closeSub(i - 1);
      provisoCounter = 0;
      explanationCounter = 0;

      const subNum = subMatch[1];
      const nextSubId = `${currentPrimary.identifier}(${subNum})`;
      const subKey = buildProvisionKey(currentPrimary.provisionKey, subSegment, subNum, usedKeys);
      const subLabel = `${isRules ? 'Sub-rule' : 'Sub-section'} (${subNum})`;

      const createdSub: DraftNode = {
        provisionKey: subKey,
        provisionType: subType,
        identifier: nextSubId,
        heading: null,
        hierarchyPath: [...currentPrimary.hierarchyPath, subLabel],
        parentProvisionKey: currentPrimary.provisionKey,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      activeSub = createdSub;
      drafts.push(createdSub);
      continue;
    }

    // 5. PROVISO: "Provided that ...", "Provided further that ...", "Provided also that ..."
    if (/^Provided\s+(?:further\s+|also\s+)?that\b/i.test(clean) && (activeSub || activePrimary)) {
      closeSpecial(i - 1);
      closeClause(i - 1);
      provisoCounter += 1;
      const parent = activeSub ?? activePrimary;
      if (!parent) continue;
      const provisoLabel = `Proviso ${provisoCounter}`;
      const provisoKey = buildProvisionKey(
        parent.provisionKey,
        'PROVISO',
        String(provisoCounter),
        usedKeys
      );

      activeSpecial = {
        provisionKey: provisoKey,
        provisionType: 'PROVISO',
        identifier: provisoLabel,
        heading: null,
        hierarchyPath: [...parent.hierarchyPath, provisoLabel],
        parentProvisionKey: parent.provisionKey,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      drafts.push(activeSpecial);
      continue;
    }

    // 6. EXPLANATION: "Explanation.—...", "Explanation 1.—..."
    const explMatch = clean.match(
      /^Explanations?(?:\s+(\d+|[A-Z]))?\s*(?:\.—|—|\.-|:-|–|-|\.)\s*(.*)$/i
    );
    if (explMatch && (activeSub || activePrimary)) {
      closeSpecial(i - 1);
      closeClause(i - 1);
      explanationCounter += 1;
      const explicitNum = explMatch[1];
      const explLabel = explicitNum
        ? `Explanation ${explicitNum}`
        : explanationCounter > 1
          ? `Explanation ${explanationCounter}`
          : 'Explanation';
      const parent = activeSub ?? activePrimary;
      if (!parent) continue;
      const explKey = buildProvisionKey(
        parent.provisionKey,
        'EXPL',
        explicitNum || String(explanationCounter),
        usedKeys
      );

      activeSpecial = {
        provisionKey: explKey,
        provisionType: 'EXPLANATION',
        identifier: explLabel,
        heading: null,
        hierarchyPath: [...parent.hierarchyPath, explLabel],
        parentProvisionKey: parent.provisionKey,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      drafts.push(activeSpecial);
      continue;
    }

    // 7. CLAUSE: "(a) ...", "(i) ...", "(A) ..."
    const clauseMatch = clean.match(/^\(([a-z]{1,4}|[A-Z]{1,2})\)\s+(.+)$/);
    if (clauseMatch?.[1] && (activeSpecial || activeSub || activePrimary)) {
      const label = clauseMatch[1];
      const isRoman = isRomanNumeralLabel(label) && (label !== 'i' || activeClause !== null);
      const baseContainer = activeSpecial ?? activeSub ?? activePrimary;
      if (!baseContainer) continue;

      const structuralParent =
        isRoman &&
        activeClause &&
        !isRomanNumeralLabel(activeClause.identifier.replace(/[()]/g, ''))
          ? activeClause
          : baseContainer;

      if (!isRoman || structuralParent === baseContainer) {
        if (activeClause && activeClause.endLine < 0) {
          activeClause.endLine = i - 1;
        }
        activeClause = null;
      }

      const clauseKey = buildProvisionKey(
        structuralParent.provisionKey,
        'CLAUSE',
        label,
        usedKeys
      );
      const clauseIdentifier = `(${label})`;
      const node: DraftNode = {
        provisionKey: clauseKey,
        provisionType: 'CLAUSE',
        identifier: clauseIdentifier,
        heading: null,
        hierarchyPath: [...structuralParent.hierarchyPath, `Clause ${clauseIdentifier}`],
        parentProvisionKey: structuralParent.provisionKey,
        startLine: i,
        endLine: -1,
        confidence: 'HIGH',
        warnings: [],
      };
      if (!isRoman) {
        activeClause = node;
      }
      drafts.push(node);
      continue;
    }
  }

  closeChapter(lines.length - 1);

  for (let idx = 0; idx < drafts.length; idx += 1) {
    const d = drafts[idx];
    if (!d) continue;
    if (d.endLine < 0) {
      let computedEnd = lines.length - 1;
      for (let j = idx + 1; j < drafts.length; j += 1) {
        const nextDraft = drafts[j];
        if (nextDraft && nextDraft.startLine > d.startLine) {
          computedEnd = nextDraft.startLine - 1;
          break;
        }
      }
      d.endLine = computedEnd;
    }
  }

  const provisions: ParsedProvisionNode[] = [];
  for (const draft of drafts) {
    const sliced = sliceExactTextAndPages(lines, draft.startLine, draft.endLine);
    let exactText = sliced.exactText;
    if (draft.explicitText) {
      const restSlice = sliceExactTextAndPages(lines, draft.startLine + 1, draft.endLine);
      exactText = restSlice.exactText
        ? `${draft.explicitText}\n${restSlice.exactText}`
        : draft.explicitText;
    }

    if (!exactText.trim()) continue;

    provisions.push({
      provisionKey: draft.provisionKey,
      actOrRulesName,
      documentType: input.documentType,
      sourceTier: input.sourceTier,
      provisionType: draft.provisionType,
      identifier: draft.identifier,
      heading: draft.heading,
      hierarchyPath: draft.hierarchyPath,
      parentProvisionKey: draft.parentProvisionKey,
      exactText,
      pageRange: sliced.pageRange,
      relatedProvisionRefs: extractCrossReferences(exactText, draft.identifier),
      confidence: draft.confidence,
      warnings: draft.warnings,
    });
  }

  if (provisions.length === 0) {
    return buildFallbackParagraphOrDocumentNodes(
      input,
      lines,
      actOrRulesName,
      corpusPrefix,
      'No statutory chapters, sections, or rules were detected; created fallback document/paragraph structure requiring review.'
    );
  }

  const hasSectionOrRule = provisions.some(
    (p) => p.provisionType === 'SECTION' || p.provisionType === 'RULE'
  );
  if (!hasSectionOrRule) {
    docWarnings.push(
      'Document parsed without explicit Section/Rule boundaries; verify hierarchical structure manually.'
    );
  }

  return {
    parserVersion: PARSER_VERSION,
    actOrRulesName,
    provisions,
    warnings: docWarnings,
    overallConfidence: hasSectionOrRule ? 'HIGH' : 'MEDIUM',
  };
}

/**
 * Parses Tier 3–5 documents (Circulars, Notifications, Forms/Guidance, FAQs) into numbered items/paragraphs
 * while preserving their lower sourceTier.
 */
function parseCircularGuidanceOrFaqDocument(
  input: ParseableDocumentInput,
  lines: IndexedLine[],
  actOrRulesName: string,
  corpusPrefix: string
): DocumentParseOutput {
  const usedKeys = new Set<string>();
  const drafts: DraftNode[] = [];

  const isFaq = input.documentType === 'FAQ_EXPLANATORY';
  const isCircular = input.documentType === 'NOTIFICATION_CIRCULAR';
  const itemType: ProvisionType = isFaq
    ? 'FAQ_ITEM'
    : isCircular
      ? 'CIRCULAR_ITEM'
      : 'PARAGRAPH';

  let activeItem: DraftNode | null = null;
  let itemIndex = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const clean = line.clean;
    if (!clean) continue;

    if (isFaq) {
      const faqMatch = clean.match(/^(?:Q(?:uestion)?\.?\s*(\d+)|(\d+)\.\s*(?=.*\?))[:.\s-]*(.*)$/i);
      if (faqMatch) {
        if (activeItem) activeItem.endLine = i - 1;
        const num = faqMatch[1] || faqMatch[2] || String(++itemIndex);
        const label = `FAQ ${num}`;
        const key = buildProvisionKey(corpusPrefix, 'FAQ', num, usedKeys);
        activeItem = {
          provisionKey: key,
          provisionType: 'FAQ_ITEM',
          identifier: label,
          heading: faqMatch[3]?.trim() || null,
          hierarchyPath: [actOrRulesName, label],
          parentProvisionKey: null,
          startLine: i,
          endLine: -1,
          confidence: 'MEDIUM',
          warnings: [],
        };
        drafts.push(activeItem);
        continue;
      }
    } else {
      const paraMatch = clean.match(/^(?:Para(?:graph)?\s+)?(\d{1,3}(?:\.\d+)?)\.\s+(.+)$/i);
      if (paraMatch?.[1] && !/^(19\d{2}|20\d{2})$/.test(paraMatch[1])) {
        if (activeItem) activeItem.endLine = i - 1;
        const num = paraMatch[1];
        const label = `Para ${num}`;
        const key = buildProvisionKey(corpusPrefix, 'PARA', num, usedKeys);
        activeItem = {
          provisionKey: key,
          provisionType: itemType,
          identifier: label,
          heading: null,
          hierarchyPath: [actOrRulesName, label],
          parentProvisionKey: null,
          startLine: i,
          endLine: -1,
          confidence: 'MEDIUM',
          warnings: [],
        };
        drafts.push(activeItem);
        continue;
      }
    }
  }

  if (activeItem) {
    activeItem.endLine = lines.length - 1;
  }

  if (drafts.length === 0) {
    return buildFallbackParagraphOrDocumentNodes(
      input,
      lines,
      actOrRulesName,
      corpusPrefix,
      'No numbered paragraphs or Q&A blocks detected; stored as fallback document/paragraph segments for review.'
    );
  }

  const provisions: ParsedProvisionNode[] = [];
  for (const d of drafts) {
    const sliced = sliceExactTextAndPages(lines, d.startLine, d.endLine);
    if (!sliced.exactText.trim()) continue;
    provisions.push({
      provisionKey: d.provisionKey,
      actOrRulesName,
      documentType: input.documentType,
      sourceTier: input.sourceTier,
      provisionType: d.provisionType,
      identifier: d.identifier,
      heading: d.heading,
      hierarchyPath: d.hierarchyPath,
      parentProvisionKey: null,
      exactText: sliced.exactText,
      pageRange: sliced.pageRange,
      relatedProvisionRefs: extractCrossReferences(sliced.exactText, d.identifier),
      confidence: d.confidence,
      warnings: d.warnings,
    });
  }

  if (provisions.length === 0) {
    return buildFallbackParagraphOrDocumentNodes(
      input,
      lines,
      actOrRulesName,
      corpusPrefix,
      'Empty numbered items; stored as fallback document structure.'
    );
  }

  return {
    parserVersion: PARSER_VERSION,
    actOrRulesName,
    provisions,
    warnings: [],
    overallConfidence: 'MEDIUM',
  };
}

/**
 * Graceful degradation fallback when clean statutory or paragraph boundaries cannot be identified.
 */
function buildFallbackParagraphOrDocumentNodes(
  input: ParseableDocumentInput,
  lines: IndexedLine[],
  actOrRulesName: string,
  corpusPrefix: string,
  reason: string
): DocumentParseOutput {
  const usedKeys = new Set<string>();
  const fullSlice = sliceExactTextAndPages(lines, 0, lines.length - 1);

  if (!fullSlice.exactText.trim()) {
    return {
      parserVersion: PARSER_VERSION,
      actOrRulesName,
      provisions: [],
      warnings: ['Document contains no extracted text to parse into provisions.'],
      overallConfidence: 'LOW',
    };
  }

  const blocks: Array<{ startLine: number; endLine: number }> = [];
  let blockStart: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const hasText = Boolean(line?.raw.trim());
    if (hasText && blockStart === null) {
      blockStart = i;
    } else if (!hasText && blockStart !== null) {
      blocks.push({ startLine: blockStart, endLine: i - 1 });
      blockStart = null;
    }
  }
  if (blockStart !== null) {
    blocks.push({ startLine: blockStart, endLine: lines.length - 1 });
  }

  const provisions: ParsedProvisionNode[] = [];
  if (blocks.length > 1 && blocks.length <= 25) {
    blocks.forEach((b, idx) => {
      const sliced = sliceExactTextAndPages(lines, b.startLine, b.endLine);
      if (!sliced.exactText.trim()) return;
      const paraNum = idx + 1;
      const label = `Paragraph ${paraNum}`;
      provisions.push({
        provisionKey: buildProvisionKey(corpusPrefix, 'FALLBACK_PARA', String(paraNum), usedKeys),
        actOrRulesName,
        documentType: input.documentType,
        sourceTier: input.sourceTier,
        provisionType: 'PARAGRAPH',
        identifier: label,
        heading: null,
        hierarchyPath: [actOrRulesName, label],
        parentProvisionKey: null,
        exactText: sliced.exactText,
        pageRange: sliced.pageRange,
        relatedProvisionRefs: extractCrossReferences(sliced.exactText, label),
        confidence: 'LOW',
        warnings: [reason],
      });
    });
  } else {
    provisions.push({
      provisionKey: buildProvisionKey(corpusPrefix, 'DOC', 'FULL', usedKeys),
      actOrRulesName,
      documentType: input.documentType,
      sourceTier: input.sourceTier,
      provisionType: 'OTHER',
      identifier: 'Document Text',
      heading: input.title,
      hierarchyPath: [actOrRulesName, 'Document Text'],
      parentProvisionKey: null,
      exactText: fullSlice.exactText,
      pageRange: fullSlice.pageRange,
      relatedProvisionRefs: extractCrossReferences(fullSlice.exactText),
      confidence: 'LOW',
      warnings: [reason],
    });
  }

  return {
    parserVersion: PARSER_VERSION,
    actOrRulesName,
    provisions,
    warnings: [reason],
    overallConfidence: 'LOW',
  };
}

/**
 * Deterministically parses an extracted LegalDocument into structured Provisions and hierarchy links.
 * Never uses an LLM and never fabricates missing text or dates.
 */
export function parseLegalDocumentStructure(
  input: ParseableDocumentInput
): DocumentParseOutput {
  const actOrRulesName = (input.actOrRulesName || input.title).trim();
  const corpusPrefix = resolveCanonicalCorpusPrefix({
    documentType: input.documentType,
    actOrRulesName: input.actOrRulesName,
    title: input.title,
    contentHash: input.contentHash,
  });
  const lines = buildIndexedLines(input.extractedText ?? []);

  if (lines.length === 0) {
    return {
      parserVersion: PARSER_VERSION,
      actOrRulesName,
      provisions: [],
      warnings: ['Document has no extracted text pages. Run text extraction first.'],
      overallConfidence: 'LOW',
    };
  }

  if (input.documentType === 'STATUTE' || input.documentType === 'RULES') {
    return parseStatutoryOrRulesDocument(input, lines, actOrRulesName, corpusPrefix);
  }

  return parseCircularGuidanceOrFaqDocument(input, lines, actOrRulesName, corpusPrefix);
}
