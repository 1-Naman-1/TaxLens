import { Provision } from '../../models/Provision.js';
import { ProvisionVersion, toProvisionVersionDTO } from '../../models/ProvisionVersion.js';
import {
  HybridLegalRetriever,
  type RetrievedCandidateProvenance,
} from '../retrieval/hybridRetriever.js';
import { resolveProvisionVersionForDate } from '../versioning/temporalResolver.js';
import type {
  CandidateLegislation,
  CandidateProvisionVersionSummary,
  CorpusMatchSummary,
  ExtractedDates,
  InferredPeriodEntry,
  RelevantAmendment,
  ResearchContext,
  StructuredQueryRepresentation,
  SuppliedDateEntry,
  TemporalEvidenceStatus,
  TemporalResolution,
  TransitionalCheck,
} from '../research/schemas.js';

/** Commencement date of the Income-tax Act, 2025 (1 April 2026). */
export const ITA_2025_COMMENCEMENT_DATE = '2026-04-01';

const ACT_1961 = 'Income-tax Act, 1961';
const RULES_1962 = 'Income-tax Rules, 1962';
const ACT_2025 = 'Income-tax Act, 2025';
const RULES_2026 = 'Income-tax Rules, 2026';

export interface TemporalEngineInput {
  dates: ExtractedDates;
  researchContext: ResearchContext;
  queryText?: string;
}

const DATE_LABELS: Record<keyof ExtractedDates, string> = {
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
 * Parses a valid ISO date string (YYYY-MM-DD or full ISO timestamp) to UTC YYYY-MM-DD.
 * Returns null if invalid.
 */
export function parseIsoDateOnly(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (ymd && ymd[1] && ymd[2] && ymd[3]) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      d.getUTCFullYear() === year &&
      d.getUTCMonth() === month - 1 &&
      d.getUTCDate() === day
    ) {
      return trimmed;
    }
    return null;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/**
 * Parses an Indian fiscal year label like "2024-25" or "2024-2025" into startYear (2024).
 */
export function parseFiscalYearStart(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const match = /\b(\d{4})\s*[-–/]\s*(\d{2,4})\b/.exec(raw.trim());
  if (!match || !match[1]) return null;
  const start = Number(match[1]);
  if (start < 1961 || start > 2100) return null;
  if (match[2]) {
    const endRaw = Number(match[2]);
    const expectedEnd = (start + 1) % 100;
    const normalizedEnd = match[2].length === 4 ? endRaw % 100 : endRaw;
    if (normalizedEnd !== expectedEnd) {
      return null;
    }
  }
  return start;
}

export function formatFiscalSpan(startYear: number): string {
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/**
 * Derives the Indian Financial Year start year from a calendar date.
 * 1 April YYYY through 31 March (YYYY+1) belongs to FY YYYY-(YY+1).
 */
export function getFiscalYearStartFromDate(isoDate: string): number {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return month >= 4 ? year : year - 1;
}

export function getFiscalYearStartDate(startYear: number): string {
  return `${startYear}-04-01`;
}

export function getFiscalYearEndDate(startYear: number): string {
  return `${startYear + 1}-03-31`;
}

function isOnOrAfter2025Act(isoDate: string): boolean {
  return isoDate >= ITA_2025_COMMENCEMENT_DATE;
}

function hasTransitionalTopicCue(queryText: string | undefined): boolean {
  if (!queryText) return false;
  return /\b(carry[- ]?forward|brought[- ]?forward|mat credit|amt credit|prior election|section 115ba|old regime|repeal|saving|transitional|continuing|credit)\b/i.test(
    queryText
  );
}

/**
 * Pure, deterministic Indian income-tax Temporal Law Resolver.
 * Requires ZERO LLM or database access so all 1961 vs 2025 transitional logic
 * can be rigorously unit tested offline.
 */
export function resolveTemporalApplicability(input: TemporalEngineInput): TemporalResolution {
  const { dates, researchContext, queryText } = input;
  const suppliedDatesAndPeriods: SuppliedDateEntry[] = [];
  const inferredPeriods: InferredPeriodEntry[] = [];
  const candidateLegislation: CandidateLegislation[] = [];
  const transitionalOrSavingsChecks: TransitionalCheck[] = [];
  const missingFacts: string[] = [];

  // 1. Collect all user-supplied date/period entries without conflating them
  for (const field of Object.keys(DATE_LABELS) as Array<keyof ExtractedDates>) {
    const rawVal = dates[field];
    if (!rawVal || rawVal.trim().length === 0) continue;
    suppliedDatesAndPeriods.push({
      field,
      label: DATE_LABELS[field],
      value: rawVal.trim(),
      normalizedIsoDate:
        field === 'transactionDate' ||
        field === 'paymentOrCreditDate' ||
        field === 'proceedingOrNoticeDate' ||
        field === 'amendmentReferenceDate'
          ? parseIsoDateOnly(rawVal)
          : null,
    });
  }

  // 2. Parse each date/period strictly in its own lane
  const txDate = parseIsoDateOnly(dates.transactionDate);
  const payDate = parseIsoDateOnly(dates.paymentOrCreditDate);
  const procDate = parseIsoDateOnly(dates.proceedingOrNoticeDate);

  const suppliedFyStart = parseFiscalYearStart(dates.financialYear);
  const suppliedPyStart = parseFiscalYearStart(dates.previousYear);
  const suppliedAyStart = parseFiscalYearStart(dates.assessmentYear);
  const suppliedTyStart = parseFiscalYearStart(dates.taxYear);

  // Check if user supplied an unparseable period/date string
  if (dates.financialYear && suppliedFyStart === null) {
    missingFacts.push(`Could not parse Financial Year "${dates.financialYear}". Expected format like "2024-25".`);
  }
  if (dates.previousYear && suppliedPyStart === null) {
    missingFacts.push(`Could not parse Previous Year "${dates.previousYear}". Expected format like "2024-25".`);
  }
  if (dates.assessmentYear && suppliedAyStart === null) {
    missingFacts.push(`Could not parse Assessment Year "${dates.assessmentYear}". Expected format like "2025-26".`);
  }
  if (dates.taxYear && suppliedTyStart === null) {
    missingFacts.push(`Could not parse Tax Year "${dates.taxYear}". Expected format like "2026-27".`);
  }

  // 3. Determine substantive fiscal period (distinct from proceeding date!)
  let substantiveFyStart: number | null = null;
  let substantiveFySource: string | null = null;

  if (suppliedTyStart !== null) {
    substantiveFyStart = suppliedTyStart;
    substantiveFySource = `Tax Year ${formatFiscalSpan(suppliedTyStart)}`;
  } else if (suppliedPyStart !== null) {
    substantiveFyStart = suppliedPyStart;
    substantiveFySource = `Previous Year ${formatFiscalSpan(suppliedPyStart)}`;
  } else if (suppliedFyStart !== null) {
    substantiveFyStart = suppliedFyStart;
    substantiveFySource = `Financial Year ${formatFiscalSpan(suppliedFyStart)}`;
  } else if (suppliedAyStart !== null) {
    substantiveFyStart = suppliedAyStart - 1;
    substantiveFySource = `Assessment Year ${formatFiscalSpan(suppliedAyStart)}`;
  } else if (txDate !== null) {
    substantiveFyStart = getFiscalYearStartFromDate(txDate);
    substantiveFySource = `transactionDate ${txDate}`;
  } else if (payDate !== null) {
    substantiveFyStart = getFiscalYearStartFromDate(payDate);
    substantiveFySource = `paymentOrCreditDate ${payDate}`;
  }

  // 4. Record inferred periods explicitly tagged isInferred: true (never silent!)
  if (substantiveFyStart !== null && substantiveFySource !== null) {
    const fyLabel = formatFiscalSpan(substantiveFyStart);
    const ayLabel = formatFiscalSpan(substantiveFyStart + 1);

    if (substantiveFyStart >= 2026) {
      if (suppliedTyStart === null) {
        inferredPeriods.push({
          field: 'taxYear',
          value: fyLabel,
          inferredFrom: substantiveFySource,
          isInferred: true,
        });
      }
    } else {
      if (suppliedFyStart === null) {
        inferredPeriods.push({
          field: 'financialYear',
          value: fyLabel,
          inferredFrom: substantiveFySource,
          isInferred: true,
        });
      }
      if (suppliedPyStart === null) {
        inferredPeriods.push({
          field: 'previousYear',
          value: fyLabel,
          inferredFrom: substantiveFySource,
          isInferred: true,
        });
      }
      if (suppliedAyStart === null) {
        inferredPeriods.push({
          field: 'assessmentYear',
          value: ayLabel,
          inferredFrom: substantiveFySource,
          isInferred: true,
        });
      }
    }
  }

  // 5. Handle completely absent date/period case -> UNRESOLVED
  const hasAnySubstantiveTiming =
    txDate !== null ||
    payDate !== null ||
    suppliedFyStart !== null ||
    suppliedPyStart !== null ||
    suppliedAyStart !== null ||
    suppliedTyStart !== null;

  if (!hasAnySubstantiveTiming && procDate === null) {
    missingFacts.push(
      'Exact transaction date, payment/credit date, Financial Year / Previous Year / Assessment Year, or Tax Year is required to determine applicable law.'
    );
    return {
      suppliedDatesAndPeriods,
      inferredPeriods,
      resolvedTargetDate: null,
      resolvedTargetDateIso: null,
      researchContext,
      crossBoundaryTransition: false,
      candidateLegislation: [],
      candidateProvisionVersions: [],
      relevantAmendmentDatesFound: [],
      transitionalOrSavingsChecks: [],
      missingFacts,
      evidenceStatus: 'UNRESOLVED',
      explanation:
        'No transaction date, payment/credit date, fiscal period, or proceeding date was supplied. Because the Income-tax Act, 2025 commences on 1 April 2026 alongside the existing Income-tax Act, 1961 framework, TaxLens refuses to select a single Act without period information.',
    };
  }

  // 6. Proceeding / notice date supplied WITHOUT an underlying substantive FY/PY/transaction period
  if (!hasAnySubstantiveTiming && procDate !== null) {
    missingFacts.push(
      'The underlying Financial Year / Previous Year / Assessment Year / Tax Year to which the notice or proceeding relates is missing.'
    );
    candidateLegislation.push(
      {
        actOrRulesName: ACT_1961,
        role: 'PRIMARY_CANDIDATE',
        reason:
          'Notices or assessment proceedings issued after 1 April 2026 frequently relate to earlier periods governed substantively by the Income-tax Act, 1961.',
      },
      {
        actOrRulesName: ACT_2025,
        role: 'SECONDARY_TRANSITIONAL',
        reason:
          'Proceeding date falls on/after 1 April 2026; transitional, savings, or procedural provisions of the Income-tax Act, 2025 must be inspected once the underlying period is confirmed.',
      }
    );
    transitionalOrSavingsChecks.push({
      topic: 'Savings & transitional provisions for post-1 April 2026 proceedings',
      reason: `Proceeding/notice date is ${procDate}, but the substantive period under review is unspecified. Verify whether the proceeding pertains to a pre-2026-04-01 period.`,
      corpusMatches: [],
    });

    return {
      suppliedDatesAndPeriods,
      inferredPeriods,
      resolvedTargetDate: new Date(`${procDate}T00:00:00.000Z`),
      resolvedTargetDateIso: procDate,
      researchContext,
      crossBoundaryTransition: true,
      candidateLegislation,
      candidateProvisionVersions: [],
      relevantAmendmentDatesFound: [],
      transitionalOrSavingsChecks,
      missingFacts,
      evidenceStatus: 'UNRESOLVED',
      explanation: `Only the proceeding/notice date (${procDate}) was supplied without the underlying FY/PY/AY/Tax Year. Under PRD Section 5.1, TaxLens does not assume the 2025 Act governs solely from the proceeding date; both Acts remain candidates until the substantive period is provided.`,
    };
  }

  // 7. Detect cross-boundary transactionDate vs paymentOrCreditDate split across 2026-04-01
  const txPost = txDate !== null ? isOnOrAfter2025Act(txDate) : null;
  const payPost = payDate !== null ? isOnOrAfter2025Act(payDate) : null;
  const periodPost = substantiveFyStart !== null ? substantiveFyStart >= 2026 : null;

  const isCrossBoundaryTxPay =
    txPost !== null && payPost !== null && txPost !== payPost;

  const isProceedingPostForPre2026Period =
    (researchContext === 'ASSESSMENT_PROCEEDING' ||
      researchContext === 'APPEAL_LITIGATION' ||
      procDate !== null) &&
    procDate !== null &&
    isOnOrAfter2025Act(procDate) &&
    periodPost === false;

  const isExplicitlyBothRegimes =
    periodPost === true &&
    (suppliedFyStart !== null && suppliedFyStart < 2026 ||
      suppliedPyStart !== null && suppliedPyStart < 2026 ||
      (txPost === false || payPost === false));

  // Determine the anchor targetDate (always prefer earliest substantive event date when known,
  // never conflating proceedingOrNoticeDate with substantive transaction date).
  const resolvedTargetDateIso =
    txDate ??
    payDate ??
    (substantiveFyStart !== null ? getFiscalYearStartDate(substantiveFyStart) : null);
  const resolvedTargetDate = resolvedTargetDateIso
    ? new Date(`${resolvedTargetDateIso}T00:00:00.000Z`)
    : null;

  let crossBoundaryTransition = false;
  let evidenceStatus: TemporalEvidenceStatus = 'CANDIDATE_WITH_CAVEATS';
  let explanation = '';

  // Case A: Cross-boundary split between transaction/invoice date and payment/credit date
  if (isCrossBoundaryTxPay || isExplicitlyBothRegimes) {
    crossBoundaryTransition = true;
    evidenceStatus = 'CANDIDATE_WITH_CAVEATS';
    candidateLegislation.push(
      {
        actOrRulesName: ACT_1961,
        role: 'PRIMARY_CANDIDATE',
        reason: `Substantive event or period straddles the 1 April 2026 transition (${txDate ? `transactionDate=${txDate}` : ''}${txDate && payDate ? ', ' : ''}${payDate ? `paymentOrCreditDate=${payDate}` : ''}). Pre-April 2026 component falls under the 1961 Act.`,
      },
      {
        actOrRulesName: RULES_1962,
        role: 'PROCEDURAL_CHECK',
        reason: 'Check Income-tax Rules, 1962 for pre-1 April 2026 compliance, credit, or invoice rules.',
      },
      {
        actOrRulesName: ACT_2025,
        role: 'SECONDARY_TRANSITIONAL',
        reason:
          'Post-1 April 2026 payment/period component falls within the Income-tax Act, 2025 transition window. Inspect savings and transitional provisions carefully.',
      },
      {
        actOrRulesName: RULES_2026,
        role: 'PROCEDURAL_CHECK',
        reason: 'Check Income-tax Rules, 2026 for post-1 April 2026 payment or reporting rules.',
      }
    );
    transitionalOrSavingsChecks.push({
      topic: 'Cross-boundary transition (March 2026 / April 2026 split)',
      reason:
        'Invoice/transaction and payment/credit fall on opposite sides of the 1 April 2026 commencement date. Whether credit occurred earlier than payment (or accrual vs cash basis applies) determines which Act governs.',
      corpusMatches: [],
    });
    missingFacts.push(
      'Confirm the exact date of credit in books of account vs actual payment date, and verify the applicable accounting/accrual event under transitional provisions.'
    );
    explanation =
      'Transaction and payment/credit dates cross the 1 April 2026 transition boundary between the Income-tax Act, 1961 and the Income-tax Act, 2025. Both Acts and corresponding Rules are retained as candidates pending transitional-provision verification.';
  }
  // Case B: Post-1 April 2026 assessment/notice/appeal relating to a pre-1 April 2026 period
  else if (isProceedingPostForPre2026Period && substantiveFyStart !== null) {
    crossBoundaryTransition = true;
    evidenceStatus = 'CANDIDATE_WITH_CAVEATS';
    const fyLabel = formatFiscalSpan(substantiveFyStart);
    candidateLegislation.push(
      {
        actOrRulesName: ACT_1961,
        role: 'PRIMARY_CANDIDATE',
        reason: `Substantive period under review (FY/PY ${fyLabel}) precedes 1 April 2026. Substantive taxability and prior-period obligations are analysed under the Income-tax Act, 1961.`,
      },
      {
        actOrRulesName: RULES_1962,
        role: 'PROCEDURAL_CHECK',
        reason: `Delegates compliance and valuation standards corresponding to FY/PY ${fyLabel}.`,
      },
      {
        actOrRulesName: ACT_2025,
        role: 'SECONDARY_TRANSITIONAL',
        reason: `Notice/proceeding date (${procDate}) is on or after 1 April 2026. Savings and transitional provisions of the Income-tax Act, 2025 MUST be inspected before concluding procedural applicability.`,
      },
      {
        actOrRulesName: RULES_2026,
        role: 'PROCEDURAL_CHECK',
        reason:
          'Verify whether any post-1 April 2026 procedural forms or transitional rules affect ongoing proceedings.',
      }
    );
    transitionalOrSavingsChecks.push({
      topic: 'Savings & transitional provisions for prior-period proceedings',
      reason: `Proceeding/notice dated ${procDate} relates to FY/PY ${fyLabel} (pre-1 April 2026). Do not apply Income-tax Act, 2025 substantive rules solely because the notice date is after 1 April 2026.`,
      corpusMatches: [],
    });
    explanation = `The notice/proceeding date (${procDate}) is after 1 April 2026, while the substantive period (FY/PY ${fyLabel}) precedes 1 April 2026. Income-tax Act, 1961 is the primary substantive candidate, and mandatory savings/transitional checks under the Income-tax Act, 2025 are flagged.`;
  }
  // Case C: Pre-1 April 2026 substantive period / transaction
  else if (periodPost === false) {
    const fyLabel = substantiveFyStart !== null ? formatFiscalSpan(substantiveFyStart) : 'pre-2026';
    evidenceStatus = 'CANDIDATE_WITH_CAVEATS';
    candidateLegislation.push(
      {
        actOrRulesName: ACT_1961,
        role: 'PRIMARY_CANDIDATE',
        reason: `Resolved period (FY/PY ${fyLabel}, anchor date ${resolvedTargetDateIso}) precedes the 1 April 2026 commencement of the Income-tax Act, 2025.`,
      },
      {
        actOrRulesName: RULES_1962,
        role: 'PROCEDURAL_CHECK',
        reason: `Delegated rules accompanying the Income-tax Act, 1961 for FY/PY ${fyLabel}.`,
      }
    );

    if (hasTransitionalTopicCue(queryText)) {
      crossBoundaryTransition = true;
      transitionalOrSavingsChecks.push({
        topic: 'Cross-period carry-forward / transitional linkage',
        reason:
          'Query mentions carry-forwards, credits, or prior elections that may affect subsequent Tax Years starting 1 April 2026.',
        corpusMatches: [],
      });
    }

    explanation = `The transaction/period (FY/PY ${fyLabel}, anchor date ${resolvedTargetDateIso}) falls before 1 April 2026. The Income-tax Act, 1961 and Income-tax Rules, 1962 are identified as the candidate framework; verify applicable Finance Act amendments effective for this period against the official corpus.`;
  }
  // Case D: On or after 1 April 2026 transaction / Tax Year
  else {
    const tyLabel = substantiveFyStart !== null ? formatFiscalSpan(substantiveFyStart) : '2026-27+';
    evidenceStatus = 'CANDIDATE_WITH_CAVEATS';
    candidateLegislation.push(
      {
        actOrRulesName: ACT_2025,
        role: 'PRIMARY_CANDIDATE',
        reason: `Resolved Tax Year / transaction date (TY ${tyLabel}, anchor date ${resolvedTargetDateIso}) falls on or after the 1 April 2026 commencement date of the Income-tax Act, 2025.`,
      },
      {
        actOrRulesName: RULES_2026,
        role: 'PROCEDURAL_CHECK',
        reason: `Delegated rules accompanying the Income-tax Act, 2025 for TY ${tyLabel}.`,
      }
    );

    const needsSavingsCheck = hasTransitionalTopicCue(queryText);
    if (needsSavingsCheck) {
      crossBoundaryTransition = true;
      candidateLegislation.push({
        actOrRulesName: ACT_1961,
        role: 'SECONDARY_TRANSITIONAL',
        reason:
          'Query references prior-period credits, carry-forwards, or elections that may originate under the Income-tax Act, 1961.',
      });
      transitionalOrSavingsChecks.push({
        topic: 'Transitional & savings provisions (1961 Act → 2025 Act)',
        reason:
          'Verify whether prior-period losses, MAT/AMT credits, or earlier elections carry over under the savings and transitional provisions of the Income-tax Act, 2025.',
        corpusMatches: [],
      });
    } else {
      transitionalOrSavingsChecks.push({
        topic: 'General transitional/savings check',
        reason:
          'Confirm no cross-period carry-forwards, prior elections, or unadjusted credits from pre-1 April 2026 years affect this Tax Year.',
        corpusMatches: [],
      });
    }

    explanation = `The transaction/period (TY ${tyLabel}, anchor date ${resolvedTargetDateIso}) falls on or after 1 April 2026. The Income-tax Act, 2025 and Income-tax Rules, 2026 are the primary candidate framework, subject to transitional/savings checks if prior-period attributes apply.`;
  }

  return {
    suppliedDatesAndPeriods,
    inferredPeriods,
    resolvedTargetDate,
    resolvedTargetDateIso,
    researchContext,
    crossBoundaryTransition,
    candidateLegislation,
    candidateProvisionVersions: [],
    relevantAmendmentDatesFound: [],
    transitionalOrSavingsChecks,
    missingFacts,
    evidenceStatus,
    explanation,
  };
}

function normalizeRefIdentifier(raw: string): string {
  return raw
    .replace(/^(?:section|sec\.?|s\.|rule)\s+/i, '')
    .trim();
}

function toCorpusMatchSummary(c: RetrievedCandidateProvenance): CorpusMatchSummary {
  return {
    chunkId: c.chunkId,
    legalDocumentId: c.legalDocumentId,
    documentTitle: c.documentTitle,
    documentType: c.documentType,
    sourceTier: c.sourceTier,
    actOrRulesName: null,
    identifier: c.identifier,
    versionIdentifier: c.versionIdentifier,
    validFrom: c.validFrom ? c.validFrom.toISOString().slice(0, 10) : null,
    validUntil: c.validUntil ? c.validUntil.toISOString().slice(0, 10) : null,
    verificationStatus: c.verificationStatus,
    officialUrl: c.officialUrl,
    excerpt: c.matchedText.length > 360 ? `${c.matchedText.slice(0, 360).trim()}...` : c.matchedText,
  };
}

export interface TemporalEnrichmentDeps {
  retriever?: HybridLegalRetriever;
}

/**
 * Layer 2: Enriches the pure deterministic TemporalResolution with indexed corpus evidence:
 * - Resolves explicit statutory references against Provision / ProvisionVersion using
 *   resolveProvisionVersionForDate (Phase 3).
 * - Searches the Phase 4 HybridRetriever for commencement, amendment, and transitional/savings
 *   provisions. Never fabricates references when the corpus has none indexed yet.
 */
export async function enrichTemporalResolutionWithCorpus(
  baseResolution: TemporalResolution,
  structuredQuery: StructuredQueryRepresentation,
  deps?: TemporalEnrichmentDeps
): Promise<TemporalResolution> {
  const candidateProvisionVersions: CandidateProvisionVersionSummary[] = [];
  const relevantAmendmentDatesFound: RelevantAmendment[] = [];
  const transitionalChecks = baseResolution.transitionalOrSavingsChecks.map((t) => ({
    ...t,
    corpusMatches: [...t.corpusMatches],
  }));

  const targetDateIso = baseResolution.resolvedTargetDateIso;

  // 1. Lookup explicit statutory references against Phase 3 Provision / ProvisionVersion models
  if (structuredQuery.explicitStatutoryRefs.length > 0 && targetDateIso) {
    for (const ref of structuredQuery.explicitStatutoryRefs.slice(0, 5)) {
      const normalizedId = normalizeRefIdentifier(ref);
      const escaped = normalizedId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try {
        const provisions = await Provision.find({
          identifier: { $regex: new RegExp(`^(?:section|rule)?\\s*${escaped}$`, 'i') },
        }).limit(5);

        for (const prov of provisions) {
          const versions = await ProvisionVersion.find({ provisionId: prov._id }).sort({
            versionNumber: 1,
          });
          const versionDTOs = versions.map(toProvisionVersionDTO);
          const resolved = resolveProvisionVersionForDate(versionDTOs, targetDateIso);

          const matchedVer = resolved.resolvedVersion;
          candidateProvisionVersions.push({
            provisionId: prov.id ?? String(prov._id),
            provisionKey: prov.provisionKey,
            actOrRulesName: prov.actOrRulesName,
            identifier: prov.identifier,
            heading: prov.heading ?? null,
            versionId: matchedVer?.id ?? null,
            versionIdentifier: matchedVer?.versionIdentifier ?? null,
            validFrom: matchedVer?.validFrom
              ? new Date(matchedVer.validFrom).toISOString().slice(0, 10)
              : null,
            validUntil: matchedVer?.validUntil
              ? new Date(matchedVer.validUntil).toISOString().slice(0, 10)
              : null,
            verificationStatus: matchedVer?.verificationStatus ?? 'UNVERIFIED',
            resolutionStatus: resolved.status,
            reason: resolved.reason,
          });

          if (matchedVer?.amendmentSourceRef?.amendmentActOrNotification) {
            relevantAmendmentDatesFound.push({
              provisionIdentifier: prov.identifier,
              amendmentSource: matchedVer.amendmentSourceRef.amendmentActOrNotification,
              effectiveDate: matchedVer.validFrom
                ? new Date(matchedVer.validFrom).toISOString().slice(0, 10)
                : null,
              note:
                matchedVer.amendmentSourceRef.effectiveDateNote ??
                `Version ${matchedVer.versionIdentifier} recorded in corpus.`,
            });
          }
        }
      } catch {
        // Corpus lookup failure must not crash temporal resolution
      }
    }
  }

  // 2. Query Phase 4 HybridRetriever for commencement / transitional / savings provisions
  const needsCorpusTransitionLookup =
    baseResolution.crossBoundaryTransition || transitionalChecks.length > 0;

  if (needsCorpusTransitionLookup) {
    const retriever = deps?.retriever ?? new HybridLegalRetriever();
    let foundMatches: CorpusMatchSummary[] = [];

    try {
      const searchResult = await retriever.search({
        query:
          'commencement repeal savings transitional provisions Income-tax Act 2025 Income-tax Act 1961',
        filters: {
          maxSourceTier: 3,
          includeUnknownDates: true,
        },
        topK: 4,
        expandParentContext: false,
      });

      foundMatches = searchResult.candidates
        .filter((c) =>
          /commence|repeal|saving|transitional|2025|2026/i.test(c.matchedText)
        )
        .map(toCorpusMatchSummary);
    } catch {
      foundMatches = [];
    }

    if (transitionalChecks.length > 0) {
      transitionalChecks[0] = {
        ...transitionalChecks[0]!,
        corpusMatches: foundMatches,
      };
    }

    if (foundMatches.length === 0) {
      relevantAmendmentDatesFound.push({
        effectiveDate: null,
        note: 'No official commencement/transitional provisions indexed in corpus for this query — manual verification required',
      });
    }
  } else if (relevantAmendmentDatesFound.length === 0 && targetDateIso) {
    relevantAmendmentDatesFound.push({
      effectiveDate: null,
      note: 'No official commencement/transitional provisions indexed in corpus for this query — manual verification required',
    });
  }

  // 3. Determine final evidenceStatus honestly (never overstating certainty)
  let evidenceStatus: TemporalEvidenceStatus = baseResolution.evidenceStatus;
  const hasResolvedCorpusVersion = candidateProvisionVersions.some(
    (v) => v.resolutionStatus === 'RESOLVED'
  );
  const hasAmbiguousCorpusVersion = candidateProvisionVersions.some(
    (v) => v.resolutionStatus === 'AMBIGUOUS'
  );

  if (
    baseResolution.evidenceStatus !== 'UNRESOLVED' &&
    !baseResolution.crossBoundaryTransition &&
    !hasAmbiguousCorpusVersion &&
    hasResolvedCorpusVersion &&
    baseResolution.missingFacts.length === 0
  ) {
    evidenceStatus = 'RESOLVED_FROM_CORPUS';
  } else if (hasAmbiguousCorpusVersion && evidenceStatus === 'RESOLVED_FROM_CORPUS') {
    evidenceStatus = 'CANDIDATE_WITH_CAVEATS';
  }

  return {
    ...baseResolution,
    candidateProvisionVersions,
    relevantAmendmentDatesFound,
    transitionalOrSavingsChecks: transitionalChecks,
    evidenceStatus,
  };
}
