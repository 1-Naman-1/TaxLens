import type { LegalDocumentType } from '../../models/LegalDocument.js';

function sanitizeSlugSegment(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ITEM';
}

/**
 * Resolves a deterministic canonical prefix for provisionKey generation.
 * Matches e.g. ITA_1961, ITA_2025, ITR_1962, ITR_2026, or CIRCULAR::<hashPrefix>.
 */
export function resolveCanonicalCorpusPrefix(input: {
  documentType: LegalDocumentType;
  actOrRulesName: string | null;
  title: string;
  contentHash: string;
}): string {
  const name = (input.actOrRulesName || input.title || '').trim();
  const hashPrefix = input.contentHash.slice(0, 10).toUpperCase();

  if (input.documentType === 'NOTIFICATION_CIRCULAR') {
    const isCircular = /circular/i.test(name);
    const kind = isCircular ? 'CIRCULAR' : 'NOTIFICATION';
    return `${kind}::${hashPrefix}`;
  }
  if (input.documentType === 'FORMS_GUIDANCE') {
    return `GUIDANCE::${hashPrefix}`;
  }
  if (input.documentType === 'FAQ_EXPLANATORY') {
    return `FAQ::${hashPrefix}`;
  }

  if (/income[- ]?tax\s+act[,\s]*1961/i.test(name)) return 'ITA_1961';
  if (/income[- ]?tax\s+act[,\s]*2025/i.test(name)) return 'ITA_2025';
  if (/income[- ]?tax\s+rules[,\s]*1962/i.test(name)) return 'ITR_1962';
  if (/income[- ]?tax\s+rules[,\s]*2026/i.test(name)) return 'ITR_2026';

  const financeActMatch = name.match(/finance\s+(?:\([^)]+\)\s+)?act[,\s]*(\d{4})/i);
  if (financeActMatch) {
    return `FA_${financeActMatch[1]}`;
  }

  return sanitizeSlugSegment(name).slice(0, 32);
}

/**
 * Generates a unique, deterministic provisionKey within the document parse tree.
 */
export function buildProvisionKey(
  parentOrRootKey: string,
  segmentPrefix: string,
  label: string,
  usedKeys: Set<string>
): string {
  const cleanLabel = label.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'ITEM';
  const base = `${parentOrRootKey}::${segmentPrefix}_${cleanLabel}`;
  if (!usedKeys.has(base)) {
    usedKeys.add(base);
    return base;
  }

  let suffix = 2;
  while (usedKeys.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  const uniqueKey = `${base}_${suffix}`;
  usedKeys.add(uniqueKey);
  return uniqueKey;
}
