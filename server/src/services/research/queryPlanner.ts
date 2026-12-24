import type { LegalDocumentType } from '../../models/LegalDocument.js';
import {
  HybridLegalRetriever,
  type RetrievedCandidateProvenance,
} from '../retrieval/hybridRetriever.js';
import type {
  PlannedRetrievalSubQuery,
  ResearchQueryPlan,
  StructuredQueryRepresentation,
  TemporalResolution,
} from './schemas.js';

function pickPrimaryAct(temporal: TemporalResolution): string | null {
  const primary = temporal.candidateLegislation.find((c) => c.role === 'PRIMARY_CANDIDATE');
  return primary?.actOrRulesName ?? null;
}

function pickTransitionalAct(temporal: TemporalResolution): string | null {
  const secondary = temporal.candidateLegislation.find((c) => c.role === 'SECONDARY_TRANSITIONAL');
  return secondary?.actOrRulesName ?? null;
}

function extractPrimarySectionIdentifier(refs: string[]): string | null {
  const sectionRef = refs.find((r) => !/^rule\s+/i.test(r));
  if (!sectionRef) return null;
  return sectionRef.replace(/^(?:section|sec\.?|s\.)\s+/i, '').trim() || null;
}

function extractPrimaryRuleIdentifier(refs: string[]): string | null {
  const ruleRef = refs.find((r) => /^rule\s+/i.test(r));
  if (!ruleRef) return null;
  return ruleRef.replace(/^rule\s+/i, '').trim() || null;
}

function needsRulesOrCircularFollowup(structured: StructuredQueryRepresentation): boolean {
  if (structured.explicitStatutoryRefs.some((r) => /^rule\s+/i.test(r))) {
    return true;
  }
  return [
    'TDS / Withholding',
    'Foreign Remittance',
    'Return Compliance',
    'Penalty/Notice',
    'Exemption/Deduction',
  ].includes(structured.transactionCategory);
}

/**
 * Deterministically converts StructuredQueryRepresentation + TemporalResolution
 * into 1–3 executable HybridRetriever sub-queries for Phase 6 LangGraph orchestration.
 */
export function buildResearchQueryPlan(
  structured: StructuredQueryRepresentation,
  temporal: TemporalResolution
): ResearchQueryPlan {
  const subQueries: PlannedRetrievalSubQuery[] = [];
  const notes: string[] = [];

  const primaryAct = pickPrimaryAct(temporal);
  const transitionalAct = pickTransitionalAct(temporal);
  const sectionId = extractPrimarySectionIdentifier(structured.explicitStatutoryRefs);
  const ruleId = extractPrimaryRuleIdentifier(structured.explicitStatutoryRefs);
  const targetDate = temporal.resolvedTargetDateIso;

  // 1. Primary substantive provision query
  const primaryTerms = Array.from(
    new Set([
      ...structured.explicitStatutoryRefs.filter((r) => !/^rule\s+/i.test(r)),
      ...structured.candidateLegalConcepts,
      ...structured.searchTerms.slice(0, 4),
    ])
  ).join(' ');

  const primaryQueryText =
    primaryTerms.trim().length >= 3 ? primaryTerms.trim() : structured.issueDescription;

  const primaryDocTypes: LegalDocumentType[] = ['STATUTE', 'RULES'];

  subQueries.push({
    id: 'sq-primary',
    purpose: 'PRIMARY_SUBSTANTIVE',
    label: primaryAct ? `Primary Statutory Search (${primaryAct})` : 'Primary Statutory Search',
    query: primaryQueryText,
    filters: {
      actOrRulesName: primaryAct,
      documentTypes: primaryDocTypes,
      maxSourceTier: 2,
      identifier: sectionId,
      targetDate,
      includeUnknownDates: true,
    },
    topK: 6,
    rationale: primaryAct
      ? `Targets Tier 1–2 enacted law and rules under ${primaryAct}${targetDate ? ` as of ${targetDate}` : ''}${sectionId ? ` focusing on identifier ${sectionId}` : ''}.`
      : 'Candidate Act is unresolved; searches across indexed statutes and rules without locking into a single Act.',
  });

  if (!targetDate) {
    notes.push(
      'No targetDate is resolved yet — primary retrieval will surface candidate versions with unknown-date flags until the user supplies the period.'
    );
  }

  // 2. Secondary transitional / savings / amendment query when boundary or proceeding caveat exists
  const requiresTransitionalCheck =
    temporal.crossBoundaryTransition ||
    Boolean(transitionalAct) ||
    temporal.transitionalOrSavingsChecks.length > 0;

  if (requiresTransitionalCheck) {
    subQueries.push({
      id: 'sq-transitional',
      purpose: 'TRANSITIONAL_SAVINGS',
      label: 'Transitional, Savings & Commencement Check',
      query: `repeal savings transitional commencement provisions ${transitionalAct ?? 'Income-tax Act, 2025'} ${structured.explicitStatutoryRefs.join(' ')}`.trim(),
      filters: {
        actOrRulesName: transitionalAct ?? null,
        documentTypes: ['STATUTE', 'NOTIFICATION_CIRCULAR'],
        maxSourceTier: 3,
        identifier: null,
        targetDate: null,
        includeUnknownDates: true,
      },
      topK: 4,
      rationale:
        temporal.researchContext === 'ASSESSMENT_PROCEEDING' ||
        temporal.researchContext === 'APPEAL_LITIGATION'
          ? 'Proceeding/notice date interacts with the 1961-to-2025 Act transition. Retrieves savings, transitional, and commencement provisions.'
          : 'Transaction/period straddles or touches the 1 April 2026 transition boundary between the 1961 and 2025 Acts.',
    });
  }

  // 3. Optional rules / CBDT circular / notification follow-up query
  if (needsRulesOrCircularFollowup(structured) && subQueries.length < 3) {
    const rulesActName =
      primaryAct === 'Income-tax Act, 2025'
        ? 'Income-tax Rules, 2026'
        : primaryAct === 'Income-tax Act, 1961'
          ? 'Income-tax Rules, 1962'
          : null;

    const followupQuery = [
      ruleId ? `Rule ${ruleId}` : '',
      structured.transactionCategory !== 'Other' ? structured.transactionCategory : '',
      'CBDT circular notification rules compliance',
      ...structured.candidateLegalConcepts.slice(0, 2),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    subQueries.push({
      id: 'sq-rules-circular',
      purpose: 'RULES_CIRCULAR_FOLLOWUP',
      label: rulesActName
        ? `Rules, Circulars & Notifications (${rulesActName})`
        : 'Rules, Circulars & Notifications Follow-up',
      query: followupQuery,
      filters: {
        actOrRulesName: null,
        documentTypes: ['RULES', 'NOTIFICATION_CIRCULAR'],
        maxSourceTier: 3,
        identifier: ruleId,
        targetDate,
        includeUnknownDates: true,
      },
      topK: 4,
      rationale:
        'Retrieves delegated Rules, CBDT circulars, and notifications explaining procedural thresholds, documentation, or administrative relief.',
    });
  }

  notes.push(
    'Phase 5 produces this deterministic retrieval plan only; end-to-end LangGraph orchestration and grounded answer generation connect in Phase 6.'
  );

  return {
    generatedAt: new Date().toISOString(),
    totalSubQueries: subQueries.length,
    requiresTransitionalCheck,
    subQueries,
    notes,
  };
}

export interface QueryPlanPreviewResult {
  candidates: RetrievedCandidateProvenance[];
  degraded: boolean;
  degradedReasons: string[];
}

/**
 * Optional dry-run preview of top matching corpus candidates for the PRIMARY_SUBSTANTIVE
 * planned sub-query. Never generates an LLM legal answer.
 */
export async function previewQueryPlanCandidates(
  plan: ResearchQueryPlan,
  retriever?: HybridLegalRetriever
): Promise<QueryPlanPreviewResult> {
  const primary = plan.subQueries[0];
  if (!primary) {
    return { candidates: [], degraded: false, degradedReasons: [] };
  }

  const activeRetriever = retriever ?? new HybridLegalRetriever();
  try {
    const res = await activeRetriever.search({
      query: primary.query,
      filters: {
        actOrRulesName: primary.filters.actOrRulesName ?? undefined,
        documentTypes: primary.filters.documentTypes,
        maxSourceTier: primary.filters.maxSourceTier,
        identifier: primary.filters.identifier ?? undefined,
        targetDate: primary.filters.targetDate ?? undefined,
        includeUnknownDates: primary.filters.includeUnknownDates,
      },
      topK: 4,
      expandParentContext: false,
    });

    return {
      candidates: res.candidates,
      degraded: res.degraded,
      degradedReasons: res.degradedReasons,
    };
  } catch (err) {
    return {
      candidates: [],
      degraded: true,
      degradedReasons: [err instanceof Error ? err.message : String(err)],
    };
  }
}
