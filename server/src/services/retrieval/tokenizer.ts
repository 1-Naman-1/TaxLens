/**
 * Indian income-tax-aware legal tokenizer and statutory identifier extractor.
 *
 * Unlike naive whitespace/punctuation splitters that break "194J(1)(b)" into
 * meaningless fragments, this tokenizer preserves full statutory identifiers
 * AND emits ancestor/base identifiers (e.g. "194j(1)" and "194j") for high-recall BM25.
 */

const LEGAL_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'for',
  'from',
  'has',
  'have',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'that',
  'the',
  'this',
  'to',
  'was',
  'were',
  'will',
  'with',
  'what',
  'which',
  'who',
  'how',
  'does',
  'do',
  'can',
  'about',
  'under',
]);

// Matches complex section/rule numbers like: 194J, 194J(1)(b), 115BAC, 80CCD(1B), 10(10D), 37BB, 44AB, 2(24)
const STATUTORY_ID_TOKEN_REGEX =
  /\b\d{1,4}[A-Z]{0,4}(?:\([a-zA-Z0-9]{1,5}\))*\b/g;

// Matches explicit legal identifier references inside natural-language queries
const QUERY_IDENTIFIER_PATTERNS: RegExp[] = [
  /\b(?:sections?|sec\.?|s\.|u\/s)\s*(\d{1,4}[A-Za-z]{0,4}(?:\([a-zA-Z0-9]{1,5}\))*)/gi,
  /\b(?:rules?|r\.)\s*(\d{1,4}[A-Za-z]{0,4}(?:\([a-zA-Z0-9]{1,5}\))*)/gi,
  /\b(?:schedules?|sch\.)\s*([IVXLC]+|\d{1,2}[A-Za-z]?)\b/gi,
  /\b(?:circular|notification)\s*(?:no\.?\s*)?(\d{1,4}\/\d{4})/gi,
];

// Standalone distinctive alphanumeric Indian tax section identifiers (e.g. 194J, 115BAC, 80C, 44AB)
const STANDALONE_TAX_CODE_REGEX = /\b(\d{1,3}[A-Z]{1,4}(?:\([a-zA-Z0-9]{1,4}\))*)\b/g;

export function normalizeIdentifier(identifier: string): string {
  return identifier
    .toLowerCase()
    .replace(/\b(?:sections?|sec\.?|s\.|u\/s|rules?|r\.)\s*/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * Extracts normalized base identifier (e.g. "194j(1)(b)" -> "194j").
 */
export function extractBaseIdentifier(identifier: string): string {
  const normalized = normalizeIdentifier(identifier);
  const idx = normalized.indexOf('(');
  return idx > 0 ? normalized.slice(0, idx) : normalized;
}

/**
 * Expands a compound identifier token like "194j(1)(b)" into
 * ["194j(1)(b)", "194j(1)", "194j"].
 */
function expandCompoundIdentifier(raw: string): string[] {
  const lower = raw.toLowerCase();
  const variants = new Set<string>([lower]);

  let current = lower;
  while (current.endsWith(')')) {
    const openIdx = current.lastIndexOf('(');
    if (openIdx <= 0) break;
    current = current.slice(0, openIdx);
    if (current.length > 0) {
      variants.add(current);
    }
  }
  return Array.from(variants);
}

/**
 * Tokenizes legal text or queries while preserving statutory identifiers and hyphens
 * (e.g. "income-tax", "194j(1)(b)", "115bac", "proviso", "explanation").
 */
export function tokenizeLegalText(text: string): string[] {
  if (!text) return [];
  const tokens: string[] = [];

  // 1. Capture statutory alphanumeric identifiers intact (with ancestor expansion)
  const idMatches = text.match(STATUTORY_ID_TOKEN_REGEX) ?? [];
  for (const match of idMatches) {
    // Skip plain 4-digit years like 2024 or 1961 unless kept as normal words below
    if (/^(19|20)\d{2}$/.test(match)) {
      continue;
    }
    for (const variant of expandCompoundIdentifier(match)) {
      tokens.push(variant);
    }
  }

  // 2. Capture standard words and hyphenated terms (preserving e.g. "non-resident", "tds", "2024")
  const rawWords = text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
  for (const word of rawWords) {
    if (word.length === 0) continue;
    if (LEGAL_STOPWORDS.has(word)) continue;
    tokens.push(word);
  }

  return tokens;
}

/**
 * Detects explicit section/rule/schedule/circular identifiers in a user query
 * so retrieval can safely boost exact statutory identifier matches.
 */
export function extractExplicitQueryIdentifiers(query: string): string[] {
  if (!query) return [];
  const found = new Set<string>();

  for (const pattern of QUERY_IDENTIFIER_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(query)) !== null) {
      const id = match[1]?.trim();
      if (id) {
        found.add(normalizeIdentifier(id));
      }
    }
  }

  // Also capture standalone alphanumeric tax codes like "194J", "115BAC", "80C", "44AB"
  STANDALONE_TAX_CODE_REGEX.lastIndex = 0;
  let codeMatch: RegExpExecArray | null;
  while ((codeMatch = STANDALONE_TAX_CODE_REGEX.exec(query)) !== null) {
    const code = codeMatch[1]?.trim();
    if (code && !/^\d{4}$/.test(code) && !/^\d+(?:st|nd|rd|th)$/i.test(code)) {
      found.add(normalizeIdentifier(code));
    }
  }

  return Array.from(found);
}

/**
 * Checks whether a chunk's metadata.identifier matches any extracted query identifier.
 */
export function doesIdentifierMatch(
  chunkIdentifier: string | null | undefined,
  queryIdentifiers: string[]
): { exact: boolean; baseMatch: boolean } {
  if (!chunkIdentifier || queryIdentifiers.length === 0) {
    return { exact: false, baseMatch: false };
  }

  const chunkNorm = normalizeIdentifier(chunkIdentifier);
  const chunkBase = extractBaseIdentifier(chunkIdentifier);

  for (const qId of queryIdentifiers) {
    const qBase = extractBaseIdentifier(qId);
    if (chunkNorm === qId) {
      return { exact: true, baseMatch: true };
    }
    if (chunkBase === qBase && chunkBase.length > 0) {
      return { exact: false, baseMatch: true };
    }
    if (chunkNorm.startsWith(`${qId}(`)) {
      return { exact: false, baseMatch: true };
    }
  }

  return { exact: false, baseMatch: false };
}
