import type { RelatedProvisionRelationType } from '../../models/Provision.js';
import type { ParsedCrossReference } from './types.js';

const MAX_REFS_PER_PROVISION = 25;

/**
 * Deterministically extracts statutory cross-references from verbatim legal text.
 * All extracted references start with `verified: false` until confirmed by human review.
 */
export function extractCrossReferences(
  text: string,
  selfIdentifier?: string
): ParsedCrossReference[] {
  const refs = new Map<string, ParsedCrossReference>();

  const addRef = (
    targetIdentifier: string,
    relationType: RelatedProvisionRelationType,
    note?: string
  ) => {
    const cleanTarget = targetIdentifier.trim();
    if (!cleanTarget) return;
    if (
      selfIdentifier &&
      cleanTarget.toLowerCase() === selfIdentifier.toLowerCase()
    ) {
      return;
    }
    const dedupeKey = `${relationType}::${cleanTarget.toLowerCase()}`;
    if (!refs.has(dedupeKey) && refs.size < MAX_REFS_PER_PROVISION) {
      refs.set(dedupeKey, {
        targetIdentifier: cleanTarget,
        relationType,
        verified: false,
        ...(note ? { note } : {}),
      });
    }
  };

  // Explicit amendment language
  const amendSectionRegex =
    /\b(?:amend(?:ed|s|ing)?|substitut(?:ed|es|ing)?|omit(?:ted|s|ting)?|insert(?:ed|s|ing)?)\s+(?:in\s+)?section\s+(\d{1,3}[A-Z]{0,4}(?:\(\d+[A-Z]?\))?)/gi;
  for (const match of text.matchAll(amendSectionRegex)) {
    addRef(`Section ${match[1]}`, 'AMENDS');
  }

  // General section references: "section 194C", "sections 194C and 194J"
  const sectionRegex =
    /\bsections?\s+(\d{1,3}[A-Z]{0,4}(?:\(\d+[A-Z]?\))?(?:\([a-z]+\))?)/gi;
  for (const match of text.matchAll(sectionRegex)) {
    addRef(`Section ${match[1]}`, 'CROSS_REFERENCE');
  }

  // Sub-section references: "sub-section (1)", "sub-section (2A)"
  const subSectionRegex = /\bsub-sections?\s+\((\d+[A-Z]?)\)/gi;
  for (const match of text.matchAll(subSectionRegex)) {
    addRef(`Sub-section (${match[1]})`, 'CROSS_REFERENCE');
  }

  // Rule references: "rule 37BB", "rule 11UA(2)"
  const ruleRegex =
    /\brules?\s+(\d{1,3}[A-Z]{0,4}(?:\(\d+[A-Z]?\))?(?:\([a-z]+\))?)/gi;
  for (const match of text.matchAll(ruleRegex)) {
    addRef(`Rule ${match[1]}`, 'CROSS_REFERENCE');
  }

  // Defined-in references: "assigned to it in clause (24) of section 2" / "meaning assigned in section ..."
  const definedInRegex =
    /\bmeaning\s+(?:respectively\s+)?assigned\s+to\s+(?:it|them)\s+in\s+(?:clause\s+\([^)]+\)\s+of\s+)?(section\s+\d{1,3}[A-Z]{0,4}|rule\s+\d{1,3}[A-Z]{0,4})/gi;
  for (const match of text.matchAll(definedInRegex)) {
    const rawTarget = match[1];
    if (rawTarget) {
      addRef(rawTarget.replace(/^s/i, 'S').replace(/^r/i, 'R'), 'DEFINED_IN');
    }
  }

  // Transitional / correspondence markers (e.g., 1961 vs 2025 Act)
  if (/\b(?:repeal(?:ed)?\s+and\s+savings|transitional|corresponding\s+provision)\b/i.test(text)) {
    const actMatches = text.matchAll(/\bIncome-tax\s+Act,\s*(1961|2025)\b/gi);
    for (const m of actMatches) {
      addRef(`Income-tax Act, ${m[1]}`, 'TRANSITIONAL_CORRESPONDENCE');
    }
  }

  return Array.from(refs.values());
}
