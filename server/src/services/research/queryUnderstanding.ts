import type { z } from 'zod';
import type { LlmService, LlmTokenUsage } from '../interfaces/index.js';
import { createLlmService } from '../llm/index.js';
import {
  llmQueryExtractionSchema,
  type ConfirmedFact,
  type ExtractedDates,
  type InferredFact,
  type MissingMaterialFact,
  type StructuredQueryRepresentation,
  type SuppliedFact,
} from './schemas.js';

export const MAX_CLARIFICATION_QUESTIONS = 4;

const SYSTEM_INSTRUCTION = `You are a structured fact-extraction module for TaxLens India (Indian Income-tax law research).

CRITICAL RULES:
1. Return ONLY a single valid JSON object matching the required schema.
2. NEVER decide final legal applicability or cite provisions from pretrained memory.
3. Extract ONLY explicit statutory references (e.g. "194J", "Rule 115") if the user actually wrote them in the query.
4. Strictly separate SUPPLIED facts (explicitly stated by the user) from INFERRED facts (reasonable inferences that MUST include a "reason").
5. Keep ALL date fields strictly separate — NEVER copy a transaction date into paymentOrCreditDate or proceedingOrNoticeDate, and NEVER collapse Financial Year, Previous Year, Assessment Year, and Tax Year into one field.
   - Use YYYY-MM-DD for exact dates when determinable, otherwise null.
   - Use "YYYY-YY" (e.g. "2024-25", "2025-26", "2026-27") for FY/PY/AY/Tax Year.
6. Set missingMaterialFacts to at most 4 targeted, high-impact questions ordered by materiality (CRITICAL first, then IMPORTANT). Always flag missing dates/periods as CRITICAL.
7. Never invent amounts, parties, residential statuses, or dates that are absent from the query.`;

function buildExtractionPrompt(query: string): string {
  return `Extract structured Indian income-tax research facts from the user query below.

<USER_QUERY>
${query}
</USER_QUERY>

Return JSON with this exact shape:
{
  "suggestedTitle": "concise 4-8 word title",
  "issueDescription": "concise neutral statement of the tax question",
  "researchContext": "TRANSACTION_COMPLIANCE" | "ASSESSMENT_PROCEEDING" | "APPEAL_LITIGATION" | "GENERAL_INTERPRETATION" | "UNCLEAR",
  "transactionCategory": "TDS / Withholding" | "Capital Gains" | "Business Expenditure" | "Foreign Remittance" | "Exemption/Deduction" | "Return Compliance" | "Penalty/Notice" | "Other",
  "parties": [
    {
      "role": "e.g. Payer / Taxpayer / Payee",
      "entityType": "string or null",
      "residentialStatus": "RESIDENT" | "NON_RESIDENT" | "RNOR" | "UNKNOWN",
      "source": "SUPPLIED" | "INFERRED"
    }
  ],
  "amount": {
    "value": 0,
    "currency": "INR",
    "rawText": "original text",
    "source": "SUPPLIED" | "INFERRED"
  } | null,
  "dates": {
    "transactionDate": "YYYY-MM-DD or null",
    "paymentOrCreditDate": "YYYY-MM-DD or null",
    "previousYear": "YYYY-YY or null",
    "financialYear": "YYYY-YY or null",
    "assessmentYear": "YYYY-YY or null",
    "taxYear": "YYYY-YY or null",
    "returnOrCompliancePeriod": "string or null",
    "proceedingOrNoticeDate": "YYYY-MM-DD or null",
    "amendmentReferenceDate": "YYYY-MM-DD or null"
  },
  "suppliedFacts": [
    { "key": "camelCaseKey", "label": "Human label", "value": "fact value", "source": "SUPPLIED" }
  ],
  "inferredFacts": [
    { "key": "camelCaseKey", "label": "Human label", "value": "inferred value", "reason": "why inferred", "source": "INFERRED" }
  ],
  "missingMaterialFacts": [
    { "key": "camelCaseKey", "question": "Targeted follow-up question", "whyItMatters": "Legal impact", "priority": "CRITICAL" | "IMPORTANT" }
  ],
  "candidateLegalConcepts": ["concept phrase"],
  "explicitStatutoryRefs": ["ONLY if explicitly mentioned by user"],
  "searchTerms": ["retrieval keyword phrase"]
}`;
}

export function buildConciseSessionTitle(originalQuery: string, suggestedTitle?: string): string {
  const candidate = (suggestedTitle ?? originalQuery).replace(/\s+/g, ' ').trim();
  if (!candidate) return 'Untitled Tax Research';
  if (candidate.length <= 72) return candidate;
  return `${candidate.slice(0, 69).trim()}...`;
}

/**
 * Sorts missing facts by priority (CRITICAL before IMPORTANT) and caps per-turn questions at 4.
 */
export function prioritizeClarificationQuestions(
  missing: MissingMaterialFact[]
): MissingMaterialFact[] {
  const rank = { CRITICAL: 0, IMPORTANT: 1 } as const;
  const deduped = new Map<string, MissingMaterialFact>();
  for (const item of missing) {
    const key = item.key.trim().toLowerCase();
    const existing = deduped.get(key);
    if (!existing || rank[item.priority] < rank[existing.priority]) {
      deduped.set(key, item);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => rank[a.priority] - rank[b.priority])
    .slice(0, MAX_CLARIFICATION_QUESTIONS);
}

function hasAnyPeriodOrDate(dates: ExtractedDates): boolean {
  return Boolean(
    dates.transactionDate ||
      dates.paymentOrCreditDate ||
      dates.previousYear ||
      dates.financialYear ||
      dates.assessmentYear ||
      dates.taxYear ||
      dates.proceedingOrNoticeDate ||
      dates.returnOrCompliancePeriod
  );
}

function normalizeLabelFromKey(key: string): string {
  const spaced = key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export interface AnalyzeQueryResult {
  title: string;
  structuredQuery: StructuredQueryRepresentation;
  clarificationQuestions: MissingMaterialFact[];
  usage: LlmTokenUsage;
}

/**
 * Converts a natural-language Indian income-tax query into a strict, Zod-validated
 * StructuredQueryRepresentation preserving supplied vs inferred provenance.
 */
export async function analyzeQueryWithLlm(
  rawQuery: string,
  llmService?: LlmService
): Promise<AnalyzeQueryResult> {
  const originalQuery = rawQuery.trim();
  const llm = llmService ?? createLlmService();

  const generation = await llm.generateStructured<z.infer<typeof llmQueryExtractionSchema>>({
    prompt: buildExtractionPrompt(originalQuery),
    schemaName: 'StructuredQueryExtraction',
    schema: llmQueryExtractionSchema,
    systemInstruction: SYSTEM_INSTRUCTION,
    temperature: 0.1,
  });

  const payload = generation.data;

  // Deterministic safeguard: ensure missing date/period is always flagged CRITICAL if absent.
  const missingList = [...payload.missingMaterialFacts];
  if (!hasAnyPeriodOrDate(payload.dates)) {
    const alreadyFlagged = missingList.some((m) =>
      /date|period|year|fy|ay|ty/i.test(m.key)
    );
    if (!alreadyFlagged) {
      missingList.unshift({
        key: 'applicableDateOrPeriod',
        question:
          'What is the exact transaction/payment date or relevant Financial Year / Assessment Year / Tax Year?',
        whyItMatters:
          'Determines whether the Income-tax Act, 1961 or Income-tax Act, 2025 (effective 1 April 2026) and which historical provision version applies.',
        priority: 'CRITICAL',
      });
    }
  }

  // Deterministic safeguard: ensure every suppliedFact strictly retains source="SUPPLIED"
  // and every inferredFact strictly retains source="INFERRED" (never auto-promoted).
  const suppliedFacts: SuppliedFact[] = payload.suppliedFacts.map((f) => ({
    key: f.key,
    label: f.label,
    value: f.value,
    source: 'SUPPLIED' as const,
  }));

  const inferredFacts: InferredFact[] = payload.inferredFacts.map((f) => ({
    key: f.key,
    label: f.label,
    value: f.value,
    reason: f.reason,
    source: 'INFERRED' as const,
  }));

  const prioritizedMissing = prioritizeClarificationQuestions(missingList);

  const structuredQuery: StructuredQueryRepresentation = {
    originalQuery,
    issueDescription: payload.issueDescription,
    researchContext: payload.researchContext,
    transactionCategory: payload.transactionCategory,
    parties: payload.parties,
    amount: payload.amount,
    dates: payload.dates,
    suppliedFacts,
    inferredFacts,
    confirmedFacts: [], // Only explicit user confirmation/edits may populate this
    assumptions: [],
    missingMaterialFacts: prioritizedMissing,
    candidateLegalConcepts: payload.candidateLegalConcepts,
    explicitStatutoryRefs: payload.explicitStatutoryRefs,
    searchTerms: payload.searchTerms,
  };

  return {
    title: buildConciseSessionTitle(originalQuery, payload.suggestedTitle),
    structuredQuery,
    clarificationQuestions: prioritizedMissing,
    usage: generation.usage,
  };
}

export interface ClarificationMergeInput {
  answers?: string;
  updatedFacts?: Record<string, string>;
  confirmedFactKeys?: string[];
  updatedDates?: Partial<ExtractedDates>;
  proceedWithAssumptions?: boolean;
}

const DATE_FIELD_LABELS: Record<keyof ExtractedDates, string> = {
  transactionDate: 'Transaction / invoice date',
  paymentOrCreditDate: 'Payment / credit date',
  previousYear: 'Previous Year (PY)',
  financialYear: 'Financial Year (FY)',
  assessmentYear: 'Assessment Year (AY)',
  taxYear: 'Tax Year (TY)',
  returnOrCompliancePeriod: 'Return / compliance period',
  proceedingOrNoticeDate: 'Proceeding / notice date',
  amendmentReferenceDate: 'Amendment reference date',
};

/**
 * Deterministically merges user clarifications, inline fact edits, confirmations, and date updates
 * into the existing StructuredQueryRepresentation.
 *
 * CRITICAL INVARIANT:
 * - Original `suppliedFacts` and `inferredFacts` arrays keep their provenance tags intact.
 * - Explicitly confirmed/edited facts go into `confirmedFacts` with `confirmedByUser: true`.
 * - Unresolved gaps remain visible in `missingMaterialFacts` (or logged in `assumptions` when
 *   the user explicitly chooses `proceedWithAssumptions`).
 */
export function mergeClarificationIntoStructuredQuery(
  existing: StructuredQueryRepresentation,
  input: ClarificationMergeInput
): StructuredQueryRepresentation {
  const confirmedMap = new Map<string, ConfirmedFact>();
  for (const item of existing.confirmedFacts ?? []) {
    confirmedMap.set(item.key, { ...item, confirmedByUser: true });
  }

  const dates: ExtractedDates = { ...existing.dates };
  const resolvedKeys = new Set<string>();
  const assumptions = new Set<string>(existing.assumptions ?? []);

  // 1. Apply explicit date updates (never conflating date concepts)
  if (input.updatedDates) {
    for (const field of Object.keys(DATE_FIELD_LABELS) as Array<keyof ExtractedDates>) {
      const incoming = input.updatedDates[field];
      if (incoming === undefined) continue;
      const normalized = incoming && incoming.trim().length > 0 ? incoming.trim() : null;
      dates[field] = normalized;
      if (normalized) {
        confirmedMap.set(field, {
          key: field,
          label: DATE_FIELD_LABELS[field],
          value: normalized,
          confirmedByUser: true,
        });
        resolvedKeys.add(field.toLowerCase());
        resolvedKeys.add('applicabledateorperiod');
      }
    }
  }

  // 2. Apply explicit confirmations of previously supplied/inferred facts by key
  if (input.confirmedFactKeys && input.confirmedFactKeys.length > 0) {
    for (const key of input.confirmedFactKeys) {
      const suppliedMatch = existing.suppliedFacts.find((f) => f.key === key);
      if (suppliedMatch) {
        confirmedMap.set(key, {
          key: suppliedMatch.key,
          label: suppliedMatch.label,
          value: suppliedMatch.value,
          confirmedByUser: true,
        });
        resolvedKeys.add(key.toLowerCase());
        continue;
      }
      const inferredMatch = existing.inferredFacts.find((f) => f.key === key);
      if (inferredMatch) {
        confirmedMap.set(key, {
          key: inferredMatch.key,
          label: inferredMatch.label,
          value: inferredMatch.value,
          confirmedByUser: true,
        });
        resolvedKeys.add(key.toLowerCase());
      }
    }
  }

  // 3. Apply inline fact edits/additions supplied by the user
  if (input.updatedFacts) {
    for (const [key, rawValue] of Object.entries(input.updatedFacts)) {
      const trimmedVal = rawValue.trim();
      if (!trimmedVal) continue;

      const existingSupplied = existing.suppliedFacts.find((f) => f.key === key);
      const existingInferred = existing.inferredFacts.find((f) => f.key === key);
      const existingMissing = existing.missingMaterialFacts.find((f) => f.key === key);
      const label =
        existingSupplied?.label ??
        existingInferred?.label ??
        (existingMissing ? normalizeLabelFromKey(existingMissing.key) : normalizeLabelFromKey(key));

      confirmedMap.set(key, {
        key,
        label,
        value: trimmedVal,
        confirmedByUser: true,
      });
      resolvedKeys.add(key.toLowerCase());

      // Sync well-known date keys if passed through updatedFacts
      if (key in DATE_FIELD_LABELS) {
        dates[key as keyof ExtractedDates] = trimmedVal;
        resolvedKeys.add('applicabledateorperiod');
      }
    }
  }

  // 4. Record free-text clarification reply as a user-confirmed clarification note
  // (also conservatively parse any explicit FY/AY/TY/date only if not already set)
  if (input.answers && input.answers.trim().length > 0) {
    const answerText = input.answers.trim();
    const replyIndex =
      Array.from(confirmedMap.keys()).filter((k) => k.startsWith('clarificationReply')).length + 1;
    confirmedMap.set(`clarificationReply${replyIndex}`, {
      key: `clarificationReply${replyIndex}`,
      label: 'User clarification reply',
      value: answerText,
      confirmedByUser: true,
    });

    // Detect if user supplied an explicit fiscal period/date in free text reply
    const fyMatch = /\b(?:FY|F\.Y\.|Financial\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(
      answerText
    );
    if (fyMatch && fyMatch[1] && !dates.financialYear) {
      const endShort = fyMatch[2]
        ? fyMatch[2].length === 4
          ? fyMatch[2].slice(2)
          : fyMatch[2].padStart(2, '0')
        : String((Number(fyMatch[1]) + 1) % 100).padStart(2, '0');
      dates.financialYear = `${fyMatch[1]}-${endShort}`;
      resolvedKeys.add('applicabledateorperiod');
    }

    const tyMatch = /\b(?:TY|T\.Y\.|Tax\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(
      answerText
    );
    if (tyMatch && tyMatch[1] && !dates.taxYear) {
      const endShort = tyMatch[2]
        ? tyMatch[2].length === 4
          ? tyMatch[2].slice(2)
          : tyMatch[2].padStart(2, '0')
        : String((Number(tyMatch[1]) + 1) % 100).padStart(2, '0');
      dates.taxYear = `${tyMatch[1]}-${endShort}`;
      resolvedKeys.add('applicabledateorperiod');
    }

    const ayMatch = /\b(?:AY|A\.Y\.|Assessment\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(
      answerText
    );
    if (ayMatch && ayMatch[1] && !dates.assessmentYear) {
      const endShort = ayMatch[2]
        ? ayMatch[2].length === 4
          ? ayMatch[2].slice(2)
          : ayMatch[2].padStart(2, '0')
        : String((Number(ayMatch[1]) + 1) % 100).padStart(2, '0');
      dates.assessmentYear = `${ayMatch[1]}-${endShort}`;
      resolvedKeys.add('applicabledateorperiod');
    }

    const isoDateMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(answerText);
    if (
      isoDateMatch &&
      isoDateMatch[1] &&
      !dates.transactionDate &&
      !dates.paymentOrCreditDate &&
      !dates.proceedingOrNoticeDate
    ) {
      dates.transactionDate = isoDateMatch[1];
      resolvedKeys.add('applicabledateorperiod');
    }

    // Mark residential status resolved if user answered it explicitly
    if (/\b(resident|non[- ]resident|rnor)\b/i.test(answerText)) {
      resolvedKeys.add('residentialstatus');
    }
    if (/\b(trc|form\s*10f|dtaa|permanent establishment|\bpe\b)\b/i.test(answerText)) {
      resolvedKeys.add('dtaaandpestatus');
    }
    if (/(?:rs\.?|inr|₹|usd|\$)\s*[\d,]+/i.test(answerText)) {
      resolvedKeys.add('transactionamount');
    }
  }

  if (hasAnyPeriodOrDate(dates)) {
    resolvedKeys.add('applicabledateorperiod');
  }

  // 5. Filter out resolved missing facts; keep unresolved ones visible
  const remainingMissing = existing.missingMaterialFacts.filter(
    (m) => !resolvedKeys.has(m.key.toLowerCase())
  );

  // 6. If user explicitly elects to proceed with assumptions, record unresolved gaps transparently
  if (input.proceedWithAssumptions && remainingMissing.length > 0) {
    for (const gap of remainingMissing) {
      assumptions.add(`Proceeding with unresolved gap (${gap.priority}): ${gap.question}`);
    }
  }

  return {
    ...existing,
    dates,
    // Preserve suppliedFacts and inferredFacts completely untouched so provenance is never erased!
    suppliedFacts: [...existing.suppliedFacts],
    inferredFacts: [...existing.inferredFacts],
    confirmedFacts: Array.from(confirmedMap.values()),
    assumptions: Array.from(assumptions),
    missingMaterialFacts: prioritizeClarificationQuestions(remainingMissing),
  };
}
