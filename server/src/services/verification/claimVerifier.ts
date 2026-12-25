import { z } from 'zod';
import {
  CLAIM_CATEGORIES,
  CLAIM_SUPPORT_STATUSES,
  VERIFICATION_ACTIONS_TAKEN,
  VERIFICATION_ISSUE_FLAGS,
  type ClaimAuditItem,
  type ClaimCategory,
  type ClaimSupportStatus,
  type GeneratedClaimItem,
  type ReasoningBasisType,
  type ResearchResultStatus,
  type RetrievedEvidenceItem,
  type StructuredResearchAnswer,
  type VerificationActionTaken,
  type VerificationIssueFlag,
  type VerificationMetrics,
  type VerificationOverallStatus,
  type VerificationResults,
} from '../../models/ResearchResult.js';
import type { LlmService, LlmTokenUsage } from '../interfaces/index.js';
import { createLlmService } from '../llm/index.js';
import type { StructuredQueryRepresentation, TemporalResolution } from '../research/schemas.js';
import {
  normalizeIdentifier,
  normalizeWhitespace,
  validateCitationsAgainstRegistry,
  type RegistryLoader,
  type RegistrySnapshot,
} from './registryValidator.js';

// ---------------------------------------------------------------------------
// Zod Schema for Claim Verification Audit (behind LlmService)
// ---------------------------------------------------------------------------

export const claimAuditEntrySchema = z.object({
  claimId: z.string().trim().min(1),
  supportStatus: z.enum(CLAIM_SUPPORT_STATUSES),
  claimCategory: z.enum(CLAIM_CATEGORIES),
  issues: z.array(z.enum(VERIFICATION_ISSUE_FLAGS)).default([]),
  rationale: z.string().trim().min(1),
  actionTaken: z.enum(VERIFICATION_ACTIONS_TAKEN),
});

export const llmClaimVerificationSchema = z.object({
  audits: z.array(claimAuditEntrySchema).default([]),
  detectedConflicts: z.array(z.string().trim().min(1)).default([]),
  overallNotes: z.array(z.string().trim().min(1)).default([]),
});

export type LlmClaimVerificationPayload = z.infer<typeof llmClaimVerificationSchema>;

export interface ConflictDetectionResult {
  evidenceKeys: string[];
  description: string;
}

export interface VerifyResearchResultInput {
  resultStatus: ResearchResultStatus;
  answer: StructuredResearchAnswer;
  claims: GeneratedClaimItem[];
  retrievedEvidence: RetrievedEvidenceItem[];
  structuredQuery: StructuredQueryRepresentation;
  temporalResolution: TemporalResolution | null;
  llmService?: LlmService;
  registryLoader?: RegistryLoader;
  registrySnapshot?: RegistrySnapshot;
}

export interface VerifyResearchResultOutput {
  finalStatus: ResearchResultStatus;
  cleanedAnswer: StructuredResearchAnswer;
  cleanedClaims: GeneratedClaimItem[];
  verifiedEvidence: RetrievedEvidenceItem[];
  verificationResults: VerificationResults;
  shouldRetryRetrieval: boolean;
  retryReasons: string[];
  usage: LlmTokenUsage | null;
}

const ABSOLUTE_CERTAINTY_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bguaranteed\b/gi, label: 'guaranteed' },
  { re: /\bdefinitely applies\b/gi, label: 'definitely applies' },
  { re: /\bdefinitely exempt\b/gi, label: 'definitely exempt' },
  { re: /\bdefinitely deductible\b/gi, label: 'definitely deductible' },
  { re: /\b100%\s*(?:exempt|deductible|taxable|compliant|safe|certain)\b/gi, label: '100% certainty claim' },
  { re: /\bcertainly applies\b/gi, label: 'certainly applies' },
  { re: /\bunquestionably\b/gi, label: 'unquestionably' },
  { re: /\bwithout a doubt\b/gi, label: 'without a doubt' },
  { re: /\bundoubtedly\b/gi, label: 'undoubtedly' },
  { re: /\bcompletely exempt\b/gi, label: 'completely exempt' },
  { re: /\balways exempt\b/gi, label: 'always exempt' },
  { re: /\balways deductible\b/gi, label: 'always deductible' },
  { re: /\bconclusively\b/gi, label: 'conclusively' },
  { re: /\babsolutely no tax\b/gi, label: 'absolutely no tax' },
];

const UNSUPPLIED_FACT_ASSERTION_PATTERNS: Array<{ re: RegExp; factLabel: string; tokenCheck: RegExp }> = [
  {
    re: /\bholds? a valid (?:trc|tax residency certificate)\b/i,
    factLabel: 'Tax Residency Certificate (TRC) possession',
    tokenCheck: /\btrc|tax residency certificate\b/i,
  },
  {
    re: /\bhas no permanent establishment\b|\bno pe in india\b/i,
    factLabel: 'absence of Permanent Establishment (PE) in India',
    tokenCheck: /\bpe\b|permanent establishment/i,
  },
  {
    re: /\bfiled form 10f\b|\bsubmitted form 10f\b/i,
    factLabel: 'Form 10F filing',
    tokenCheck: /\bform 10f\b/i,
  },
  {
    re: /\bpan (?:is|has been) (?:furnished|provided|verified)\b/i,
    factLabel: 'PAN availability',
    tokenCheck: /\bpan\b/i,
  },
  {
    re: /\bturnover (?:is|was) below\b|\bturnover exceeds\b/i,
    factLabel: 'taxpayer turnover figure',
    tokenCheck: /\bturnover\b/i,
  },
  {
    re: /\bbeneficial owner\b/i,
    factLabel: 'beneficial ownership status',
    tokenCheck: /\bbeneficial owner\b/i,
  },
];

function addUniqueIssue(target: VerificationIssueFlag[], issue: VerificationIssueFlag): void {
  if (!target.includes(issue)) target.push(issue);
}

function qualifyCertaintyWording(text: string): string {
  let updated = text;
  updated = updated.replace(/\bguaranteed\b/gi, 'likely (subject to verification)');
  updated = updated.replace(/\bdefinitely applies\b/gi, 'may apply (subject to verification)');
  updated = updated.replace(/\bdefinitely exempt\b/gi, 'may qualify for exemption (subject to verification)');
  updated = updated.replace(/\bdefinitely deductible\b/gi, 'may be deductible (subject to verification)');
  updated = updated.replace(
    /\b100%\s*(exempt|deductible|taxable|compliant|safe|certain)\b/gi,
    'potentially $1 (pending fact and source verification)'
  );
  updated = updated.replace(/\bcertainly applies\b/gi, 'may apply');
  updated = updated.replace(/\bunquestionably\b/gi, 'subject to statutory conditions,');
  updated = updated.replace(/\bwithout a doubt\b/gi, 'based on available evidence,');
  updated = updated.replace(/\bundoubtedly\b/gi, 'potentially');
  updated = updated.replace(/\bcompletely exempt\b/gi, 'potentially exempt (subject to conditions)');
  updated = updated.replace(/\balways exempt\b/gi, 'generally exempt where conditions are met');
  updated = updated.replace(/\balways deductible\b/gi, 'generally deductible where conditions are met');
  updated = updated.replace(/\bconclusively\b/gi, 'preliminarily');
  updated = updated.replace(/\babsolutely no tax\b/gi, 'no tax may apply if conditions are met');
  return updated;
}

export function detectOverstatedCertainty(text: string): string[] {
  const hits: string[] = [];
  for (const { re, label } of ABSOLUTE_CERTAINTY_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text)) {
      hits.push(label);
    }
  }
  return hits;
}

export function detectUnsuppliedFactAssertions(
  text: string,
  structuredQuery: StructuredQueryRepresentation,
  answer: StructuredResearchAnswer
): string[] {
  const knownText = normalizeWhitespace(
    [
      structuredQuery.originalQuery,
      ...structuredQuery.suppliedFacts.map((f) => `${f.label} ${f.value}`),
      ...structuredQuery.confirmedFacts.map((f) => `${f.label} ${f.value}`),
      ...structuredQuery.assumptions,
      ...answer.missingFactsAndAssumptions.map((m) => m.item),
    ].join(' ')
  );

  const violations: string[] = [];
  for (const rule of UNSUPPLIED_FACT_ASSERTION_PATTERNS) {
    if (rule.re.test(text) && !rule.tokenCheck.test(knownText)) {
      violations.push(rule.factLabel);
    }
  }
  return violations;
}

function extractPercentages(text: string): string[] {
  const matches = text.match(/\b\d+(?:\.\d+)?\s*%/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/\s+/g, ''))));
}

function extractRupeeThresholds(text: string): string[] {
  const matches = text.match(/(?:rs\.?|inr|₹)\s*[\d,]+(?:\.\d+)?/gi) ?? [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase().replace(/[^0-9.]/g, '')).filter(Boolean)));
}

function hasPolarityConflict(textA: string, textB: string): boolean {
  const aNeg = /\b(?:not exempt|not applicable|no deduction|not eligible|not required|disallowed)\b/i.test(textA);
  const aPos = /\b(?:is exempt|exempt from|shall deduct|is applicable|eligible for deduction|is required|allowed)\b/i.test(textA);
  const bNeg = /\b(?:not exempt|not applicable|no deduction|not eligible|not required|disallowed)\b/i.test(textB);
  const bPos = /\b(?:is exempt|exempt from|shall deduct|is applicable|eligible for deduction|is required|allowed)\b/i.test(textB);
  return (aPos && !aNeg && bNeg && !bPos) || (bPos && !bNeg && aNeg && !aPos);
}

/**
 * Deterministic conflicting source detector covering:
 * - Multiple versions of the same provision with diverging rates, thresholds, or text
 * - Tier 3-5 FAQ/Circular/Guidance tension against Tier 1-2 Statute/Rules
 */
export function detectConflictingSources(
  evidence: RetrievedEvidenceItem[]
): ConflictDetectionResult[] {
  const conflicts: ConflictDetectionResult[] = [];
  const seenPairs = new Set<string>();

  for (let i = 0; i < evidence.length; i++) {
    for (let j = i + 1; j < evidence.length; j++) {
      const a = evidence[i]!;
      const b = evidence[j]!;
      const pairKey = [a.evidenceKey, b.evidenceKey].sort().join('|');
      if (seenPairs.has(pairKey)) continue;

      const sameId =
        Boolean(a.identifier && b.identifier) &&
        normalizeIdentifier(a.identifier!) === normalizeIdentifier(b.identifier!);

      const aIsStatute = a.sourceTier <= 2;
      const bIsStatute = b.sourceTier <= 2;
      const statuteVsGuidance = aIsStatute !== bIsStatute;

      const pctA = extractPercentages(a.excerptText);
      const pctB = extractPercentages(b.excerptText);
      const rsA = extractRupeeThresholds(a.excerptText);
      const rsB = extractRupeeThresholds(b.excerptText);

      const differingPct =
        pctA.length > 0 &&
        pctB.length > 0 &&
        pctA.some((p) => !pctB.includes(p)) &&
        pctB.some((p) => !pctA.includes(p));

      const differingRs =
        rsA.length > 0 &&
        rsB.length > 0 &&
        rsA.some((r) => !rsB.includes(r)) &&
        rsB.some((r) => !rsA.includes(r));

      const polarityConflict = hasPolarityConflict(a.excerptText, b.excerptText);

      if (sameId && (a.versionIdentifier !== b.versionIdentifier || differingPct || differingRs || polarityConflict)) {
        if (
          normalizeWhitespace(a.excerptText) !== normalizeWhitespace(b.excerptText)
        ) {
          seenPairs.add(pairKey);
          const reasons: string[] = [];
          if (statuteVsGuidance) {
            reasons.push(
              `statutory source ${aIsStatute ? a.evidenceKey : b.evidenceKey} vs non-statutory ${aIsStatute ? b.evidenceKey : a.evidenceKey}`
            );
          } else if (a.versionIdentifier !== b.versionIdentifier) {
            reasons.push(
              `differing versions (${a.versionIdentifier ?? 'unknown'} vs ${b.versionIdentifier ?? 'unknown'})`
            );
          }
          if (differingPct) {
            reasons.push(`differing rates (${pctA.join('/')} vs ${pctB.join('/')})`);
          }
          if (differingRs) {
            reasons.push(`differing thresholds (${rsA.join('/')} vs ${rsB.join('/')})`);
          }
          if (polarityConflict) {
            reasons.push('opposing applicability/exemption statements');
          }
          conflicts.push({
            evidenceKeys: [a.evidenceKey, b.evidenceKey],
            description: `Conflicting retrieved sources on ${a.identifier} (${a.evidenceKey} vs ${b.evidenceKey}): ${reasons.join(', ')}. Do not merge them silently; verify the applicable version and statutory supremacy.`,
          });
        }
      } else if (statuteVsGuidance && (polarityConflict || differingPct || differingRs)) {
        seenPairs.add(pairKey);
        const statItem = aIsStatute ? a : b;
        const guidItem = aIsStatute ? b : a;
        conflicts.push({
          evidenceKeys: [a.evidenceKey, b.evidenceKey],
          description: `Potential tension between ${statItem.documentType} (${statItem.evidenceKey}, Tier ${statItem.sourceTier}) and non-statutory ${guidItem.documentType} (${guidItem.evidenceKey}, Tier ${guidItem.sourceTier}). Statutory text prevails over departmental guidance/FAQs.`,
        });
      }
    }
  }

  return conflicts;
}

function mapBasisToClaimCategory(
  basisType: string,
  citedItems: RetrievedEvidenceItem[]
): ClaimCategory {
  if (basisType === 'USER_FACT_ASSUMPTION') return 'USER_FACT_ASSUMPTION';
  if (basisType === 'UNRESOLVED_QUESTION') return 'UNRESOLVED_QUESTION';
  if (basisType === 'AI_INTERPRETATION') return 'AI_INTERPRETATION';
  if (basisType === 'DEPARTMENTAL_GUIDANCE') return 'DEPARTMENTAL_GUIDANCE';
  if (citedItems.length > 0 && citedItems.every((e) => e.sourceTier >= 3)) {
    return 'DEPARTMENTAL_GUIDANCE';
  }
  return 'STATUTORY_SOURCE_TEXT';
}

function mapCategoryToReasoningBasis(category: ClaimCategory): ReasoningBasisType {
  if (category === 'STATUTORY_SOURCE_TEXT') return 'STATUTORY_TEXT';
  if (category === 'DEPARTMENTAL_GUIDANCE') return 'DEPARTMENTAL_GUIDANCE';
  if (category === 'USER_FACT_ASSUMPTION') return 'USER_FACT_ASSUMPTION';
  if (category === 'UNRESOLVED_QUESTION') return 'UNRESOLVED_QUESTION';
  return 'AI_INTERPRETATION';
}

function buildClaimAuditPrompt(
  claims: GeneratedClaimItem[],
  verifiedEvidence: RetrievedEvidenceItem[],
  structuredQuery: StructuredQueryRepresentation,
  answer: StructuredResearchAnswer
): string {
  const evidenceText =
    verifiedEvidence.length === 0
      ? '[NO VERIFIED EVIDENCE]'
      : verifiedEvidence
          .map(
            (e) =>
              `[${e.evidenceKey}] ${e.documentTitle} | ${e.documentType} (T${e.sourceTier}) | id=${e.identifier ?? 'N/A'} | validFrom=${e.validFrom ? new Date(e.validFrom).toISOString().slice(0, 10) : 'UNKNOWN'} | validUntil=${e.validUntil ? new Date(e.validUntil).toISOString().slice(0, 10) : 'UNKNOWN'}\n${e.excerptText}`
          )
          .join('\n\n---\n\n');

  const claimsJson = JSON.stringify(
    claims.map((c) => ({
      claimId: c.claimId,
      text: c.text,
      citedEvidenceKeys: c.citedEvidenceKeys,
      basisType: c.basisType,
    })),
    null,
    2
  );

  const factsJson = JSON.stringify(
    {
      suppliedFacts: structuredQuery.suppliedFacts,
      confirmedFacts: structuredQuery.confirmedFacts,
      assumptions: structuredQuery.assumptions,
      missingFactsAndAssumptions: answer.missingFactsAndAssumptions,
    },
    null,
    2
  );

  return `Audit each material claim below strictly against its cited evidence and supplied/confirmed facts.
Citation existence does NOT prove claim support — verify substantive entailment.

<FACTS_AND_ASSUMPTIONS>
${factsJson}
</FACTS_AND_ASSUMPTIONS>

<VERIFIED_EVIDENCE>
${evidenceText}
</VERIFIED_EVIDENCE>

<CLAIMS_TO_AUDIT>
${claimsJson}
</CLAIMS_TO_AUDIT>

Return ONLY a JSON object with this shape:
{
  "audits": [
    {
      "claimId": "C1",
      "supportStatus": "SUPPORTED" | "PARTIALLY_SUPPORTED" | "UNSUPPORTED" | "CONTRADICTED",
      "claimCategory": "STATUTORY_SOURCE_TEXT" | "DEPARTMENTAL_GUIDANCE" | "AI_INTERPRETATION" | "USER_FACT_ASSUMPTION" | "UNRESOLVED_QUESTION",
      "issues": ["MISSING_CITATION" | "HALLUCINATED_REFERENCE" | "QUOTE_NOT_IN_SOURCE" | "SOURCE_TIER_MISMATCH" | "TEMPORAL_MISMATCH" | "OVERSTATED_CERTAINTY" | "UNSUPPLIED_FACT_INTRODUCED" | "CONFLICTING_SOURCES"],
      "rationale": "concise evidence-backed reason",
      "actionTaken": "KEPT" | "DOWNGRADED_TO_QUALIFIED" | "RECLASSIFIED_GUIDANCE" | "REMOVED"
    }
  ],
  "detectedConflicts": ["optional concise conflict caveats"],
  "overallNotes": ["optional audit summary notes"]
}`;
}

const VERIFIER_SYSTEM_INSTRUCTION = `You are the strict Claim-to-Evidence Verification Auditor for TaxLens India.
Rules:
1. Check every claim for actual textual support in its cited excerpts — NOT merely whether an evidenceKey exists.
2. Mark supportStatus="UNSUPPORTED" if the excerpt does not establish the claim or if no valid evidence is cited for a legal claim.
3. Mark supportStatus="CONTRADICTED" if the claim directly contradicts the cited official text.
4. Mark supportStatus="PARTIALLY_SUPPORTED" if the claim is directionally consistent but omits conditions, caveats, thresholds, or uses overstated certainty.
5. Never allow Tier 3-5 sources (circulars, guidance, FAQs) to be categorized as STATUTORY_SOURCE_TEXT — classify them as DEPARTMENTAL_GUIDANCE.
6. Flag OVERSTATED_CERTAINTY if absolute wording is used where facts are missing, dates are unknown, or sources are non-statutory.
7. Flag UNSUPPLIED_FACT_INTRODUCED if a claim assumes a taxpayer fact absent from suppliedFacts/confirmedFacts and undeclared in assumptions/missingFactsAndAssumptions.
8. Return valid JSON only.`;

function computeSupportScoreFromOverlap(claimText: string, evidenceText: string): number {
  const stop = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'under', 'are', 'was',
    'were', 'has', 'have', 'had', 'not', 'but', 'any', 'all', 'may', 'can', 'will',
    'shall', 'must', 'should', 'would', 'could', 'about', 'than', 'then', 'when',
    'where', 'which', 'what', 'who', 'how', 'its', 'their', 'also', 'such', 'being',
    'been', 'per', 'section', 'rule', 'act', 'india', 'indian', 'tax', 'income',
    'official', 'source', 'retrieved', 'evidence', 'check', 'review', 'note',
  ]);

  const tokenize = (s: string) =>
    normalizeWhitespace(s)
      .split(/[^a-z0-9%]+/)
      .filter((t) => t.length >= 3 && !stop.has(t));

  const claimTokens = Array.from(new Set(tokenize(claimText)));
  if (claimTokens.length === 0) return 0.5;
  const evSet = new Set(tokenize(evidenceText));

  let matched = 0;
  for (const t of claimTokens) {
    if (evSet.has(t)) matched += 1;
  }
  return matched / claimTokens.length;
}

/**
 * Deterministic offline claim auditor used by MockDeterministicLlmService so
 * LLM_PROVIDER=mock exercises genuine support/contradiction/certainty logic offline.
 */
export function runDeterministicClaimAudit(prompt: string): LlmClaimVerificationPayload {
  const claimsMatch = /<CLAIMS_TO_AUDIT>\s*([\s\S]*?)\s*<\/CLAIMS_TO_AUDIT>/i.exec(prompt);
  const evidenceMatch = /<VERIFIED_EVIDENCE>\s*([\s\S]*?)\s*<\/VERIFIED_EVIDENCE>/i.exec(prompt);

  let claims: Array<{ claimId: string; text: string; citedEvidenceKeys: string[]; basisType: string }> = [];
  try {
    if (claimsMatch?.[1]) {
      claims = JSON.parse(claimsMatch[1]);
    }
  } catch {
    claims = [];
  }

  const evMap = new Map<string, { tier: number; docType: string; text: string }>();
  const evBlock = evidenceMatch?.[1]?.trim() ?? '';
  if (evBlock && !evBlock.includes('[NO VERIFIED EVIDENCE]')) {
    for (const raw of evBlock.split(/\n\s*---\s*\n/)) {
      const m = /^\[(E\d+)\]\s+[^|]+\|\s*(\S+)\s*\(T(\d)\)/m.exec(raw.trim());
      if (!m || !m[1]) continue;
      const bodyStart = raw.indexOf('\n');
      evMap.set(m[1], {
        docType: m[2] ?? 'STATUTE',
        tier: Number(m[3] ?? 1),
        text: bodyStart >= 0 ? raw.slice(bodyStart + 1) : raw,
      });
    }
  }

  const audits = claims.map((claim) => {
    const citedEntries = claim.citedEvidenceKeys
      .map((k) => evMap.get(k))
      .filter((e): e is { tier: number; docType: string; text: string } => Boolean(e));

    const issues: VerificationIssueFlag[] = [];
    let supportStatus: ClaimSupportStatus = 'SUPPORTED';
    let actionTaken: VerificationActionTaken = 'KEPT';

    const claimCategory: ClaimCategory =
      claim.basisType === 'USER_FACT_ASSUMPTION'
        ? 'USER_FACT_ASSUMPTION'
        : claim.basisType === 'UNRESOLVED_QUESTION'
          ? 'UNRESOLVED_QUESTION'
          : claim.basisType === 'AI_INTERPRETATION'
            ? 'AI_INTERPRETATION'
            : claim.basisType === 'DEPARTMENTAL_GUIDANCE' ||
                (citedEntries.length > 0 && citedEntries.every((e) => e.tier >= 3))
              ? 'DEPARTMENTAL_GUIDANCE'
              : 'STATUTORY_SOURCE_TEXT';

    if (citedEntries.length === 0 && claimCategory !== 'USER_FACT_ASSUMPTION' && claimCategory !== 'UNRESOLVED_QUESTION') {
      issues.push('MISSING_CITATION');
      return {
        claimId: claim.claimId,
        supportStatus: 'UNSUPPORTED' as const,
        claimCategory,
        issues,
        rationale: 'No verified indexed evidence is attached to substantiate this claim.',
        actionTaken: 'REMOVED' as const,
      };
    }

    const combinedText = citedEntries.map((e) => e.text).join('\n');
    const overlap = computeSupportScoreFromOverlap(claim.text, combinedText);
    const hasNegConflict = hasPolarityConflict(claim.text, combinedText);

    if (hasNegConflict) {
      issues.push('CONFLICTING_SOURCES');
      supportStatus = 'CONTRADICTED';
      actionTaken = 'REMOVED';
    } else if (claimCategory === 'AI_INTERPRETATION' && citedEntries.length > 0) {
      supportStatus = 'PARTIALLY_SUPPORTED';
      actionTaken = 'KEPT';
    } else if (citedEntries.length > 0 && overlap < 0.12) {
      supportStatus = 'UNSUPPORTED';
      actionTaken = 'REMOVED';
    } else if (citedEntries.length > 0 && overlap < 0.3) {
      supportStatus = 'PARTIALLY_SUPPORTED';
      actionTaken = 'DOWNGRADED_TO_QUALIFIED';
    }

    const certHits = detectOverstatedCertainty(claim.text);
    if (certHits.length > 0) {
      addUniqueIssue(issues, 'OVERSTATED_CERTAINTY');
      if (supportStatus === 'SUPPORTED') supportStatus = 'PARTIALLY_SUPPORTED';
      if (actionTaken === 'KEPT') actionTaken = 'DOWNGRADED_TO_QUALIFIED';
    }

    if (claim.basisType === 'STATUTORY_TEXT' && claimCategory === 'DEPARTMENTAL_GUIDANCE') {
      addUniqueIssue(issues, 'SOURCE_TIER_MISMATCH');
      if (actionTaken === 'KEPT') actionTaken = 'RECLASSIFIED_GUIDANCE';
    }

    const rationale =
      supportStatus === 'CONTRADICTED'
        ? 'Claim assertion conflicts directly with polarity of cited official text.'
        : supportStatus === 'UNSUPPORTED'
          ? 'Cited evidence does not contain sufficient textual support for this claim.'
          : supportStatus === 'PARTIALLY_SUPPORTED'
            ? claimCategory === 'AI_INTERPRETATION'
              ? 'Interpretive synthesis grounded in cited evidence; requires professional judgment.'
              : 'Partially supported by cited excerpt; qualified to reflect caveats or incomplete overlap.'
            : 'Claim aligns with cited indexed evidence excerpt.';

    return {
      claimId: claim.claimId,
      supportStatus,
      claimCategory,
      issues,
      rationale,
      actionTaken,
    };
  });

  return {
    audits,
    detectedConflicts: [],
    overallNotes: ['Deterministic offline claim-to-evidence audit completed.'],
  };
}

/**
 * Full Phase 7 Verification Pipeline combining:
 *  Step 1: Deterministic Registry, Hierarchy, Quote, Identifier, URL & Date Validator
 *  Step 2: Claim-to-Evidence Support, Certainty, Unsupplied-Fact & Conflict Verifier
 *  Step 3: Deterministic Remediation (strip bad URLs/refs, remove unsupported claims, compute overallStatus)
 */
export async function verifyResearchResult(
  input: VerifyResearchResultInput
): Promise<VerifyResearchResultOutput> {
  const { resultStatus, answer, claims, retrievedEvidence, structuredQuery, temporalResolution } = input;

  // Step 1: Deterministic Registry & Citation Validation
  const registry = await validateCitationsAgainstRegistry({
    answer,
    claims,
    retrievedEvidence,
    temporalResolution,
    registryLoader: input.registryLoader,
    registrySnapshot: input.registrySnapshot,
  });

  const checksPerformed: string[] = [
    ...registry.checksPerformed,
    'CLAIM_TO_EVIDENCE_SUPPORT',
    'OVERSTATED_CERTAINTY_GUARD',
    'UNSUPPLIED_FACT_GUARD',
    'CONFLICTING_SOURCE_DETECTION',
  ];

  const notes: string[] = [...registry.notes];
  const retryReasons: string[] = [];

  // Early abstention path when status is already INSUFFICIENT_EVIDENCE and no claims exist
  if (
    (resultStatus === 'INSUFFICIENT_EVIDENCE' || registry.verifiedEvidence.length === 0) &&
    registry.cleanedClaims.length === 0 &&
    registry.cleanedAnswer.reasoning.length === 0
  ) {
    const conflicts = detectConflictingSources(registry.verifiedEvidence);
    const hasHardFailure =
      resultStatus !== 'INSUFFICIENT_EVIDENCE' &&
      retrievedEvidence.length > 0 &&
      registry.verifiedEvidence.length === 0;

    return {
      finalStatus: 'INSUFFICIENT_EVIDENCE',
      cleanedAnswer: registry.cleanedAnswer,
      cleanedClaims: [],
      verifiedEvidence: registry.verifiedEvidence,
      verificationResults: {
        stage: 'PHASE_7_VERIFIED',
        overallStatus: hasHardFailure ? 'FAILED_VERIFICATION' : 'INSUFFICIENT_EVIDENCE',
        checkedAt: new Date(),
        checksPerformed,
        metrics: {
          totalClaims: 0,
          supportedCount: 0,
          partiallySupportedCount: 0,
          unsupportedCount: 0,
          removedCount: 0,
          strippedInvalidCitations: registry.strippedCitations.length,
          conflictsDetected: conflicts.length,
        },
        claimAudits: [],
        strippedCitations: registry.strippedCitations,
        notes: [
          ...notes,
          'No substantiated claims present; abstained cleanly with INSUFFICIENT_EVIDENCE.',
        ],
      },
      shouldRetryRetrieval: hasHardFailure,
      retryReasons: hasHardFailure
        ? ['Retrieved evidence failed MongoDB registry verification; bounded retry requested.']
        : [],
      usage: null,
    };
  }

  // Step 2: Conflicting Source Detection
  const conflicts = detectConflictingSources(registry.verifiedEvidence);
  const conflictingEvidenceKeySet = new Set<string>();
  for (const c of conflicts) {
    c.evidenceKeys.forEach((k) => conflictingEvidenceKeySet.add(k));
    notes.push(c.description);
  }

  // Ensure every reasoning item has a matching claim for auditing
  const evidenceByKey = new Map(registry.verifiedEvidence.map((e) => [e.evidenceKey, e]));
  const workingClaims = registry.cleanedClaims.map((c) => ({ ...c }));
  let usage: LlmTokenUsage | null = null;

  // Step 3: Call Claim Verification Auditor behind LlmService
  let llmAuditMap = new Map<string, z.infer<typeof claimAuditEntrySchema>>();
  if (workingClaims.length > 0) {
    const llm = input.llmService ?? createLlmService();
    const prompt = buildClaimAuditPrompt(
      workingClaims,
      registry.verifiedEvidence,
      structuredQuery,
      registry.cleanedAnswer
    );
    try {
      const generation = await llm.generateStructured<LlmClaimVerificationPayload>({
        prompt,
        schemaName: 'ClaimVerificationAudit',
        schema: llmClaimVerificationSchema,
        systemInstruction: VERIFIER_SYSTEM_INSTRUCTION,
        temperature: 0,
      });
      usage = generation.usage;
      for (const a of generation.data.audits) {
        llmAuditMap.set(a.claimId, a);
      }
      for (const note of generation.data.overallNotes) {
        if (!notes.includes(note)) notes.push(note);
      }
      for (const cNote of generation.data.detectedConflicts) {
        if (!conflicts.some((c) => c.description === cNote)) {
          conflicts.push({ evidenceKeys: [], description: cNote });
        }
      }
    } catch (err) {
      notes.push(
        `LLM claim-audit pass unavailable (${err instanceof Error ? err.message : String(err)}); applied deterministic audit fallback.`
      );
      const fallback = runDeterministicClaimAudit(prompt);
      for (const a of fallback.audits) {
        llmAuditMap.set(a.claimId, a);
      }
    }
  }

  // Determine whether uncertainty conditions exist (for certainty guard)
  const hasUncertaintyConditions =
    registry.unknownDateEvidenceKeys.size > 0 ||
    registry.temporalMismatchKeys.size > 0 ||
    conflicts.length > 0 ||
    structuredQuery.missingMaterialFacts.length > 0 ||
    structuredQuery.assumptions.length > 0 ||
    registry.cleanedAnswer.missingFactsAndAssumptions.length > 0 ||
    registry.verifiedEvidence.some((e) => e.sourceTier >= 3);

  // Merge deterministic registry findings + certainty guard + unsupplied fact guard + LLM audits
  const claimAudits: ClaimAuditItem[] = [];
  const auditByClaimId = new Map<string, ClaimAuditItem>();
  let supportedCount = 0;
  let partiallySupportedCount = 0;
  let unsupportedCount = 0;
  let removedCount = 0;
  let contradictedCount = 0;
  let criticalUnsupportedDueToMissing = false;

  for (const claim of workingClaims) {
    const regFinding = registry.findingsByClaimId.get(claim.claimId);
    const llmAudit = llmAuditMap.get(claim.claimId);
    const citedItems = claim.citedEvidenceKeys
      .map((k) => evidenceByKey.get(k))
      .filter((e): e is RetrievedEvidenceItem => Boolean(e));

    const issues: VerificationIssueFlag[] = [];
    const rationaleParts: string[] = [];

    if (regFinding) {
      for (const iss of regFinding.issues) addUniqueIssue(issues, iss);
      rationaleParts.push(...regFinding.details);
    }
    if (llmAudit) {
      for (const iss of llmAudit.issues) addUniqueIssue(issues, iss);
      if (llmAudit.rationale) rationaleParts.push(llmAudit.rationale);
    }

    let claimCategory = mapBasisToClaimCategory(claim.basisType, citedItems);
    if (
      llmAudit?.claimCategory &&
      !(claimCategory === 'DEPARTMENTAL_GUIDANCE' && llmAudit.claimCategory === 'STATUTORY_SOURCE_TEXT')
    ) {
      claimCategory = llmAudit.claimCategory;
    }

    // Overstated certainty guard
    const certaintyHits = detectOverstatedCertainty(claim.text);
    const citesNonStatutory = citedItems.some((e) => e.sourceTier >= 3);
    if (certaintyHits.length > 0 && (hasUncertaintyConditions || citesNonStatutory)) {
      addUniqueIssue(issues, 'OVERSTATED_CERTAINTY');
      rationaleParts.push(
        `Absolute wording detected (${certaintyHits.join(', ')}) despite caveats, missing facts, unknown dates, or non-statutory sources.`
      );
    }

    // Unsupplied fact guard
    const unsuppliedFacts = detectUnsuppliedFactAssertions(
      claim.text,
      structuredQuery,
      registry.cleanedAnswer
    );
    if (unsuppliedFacts.length > 0) {
      addUniqueIssue(issues, 'UNSUPPLIED_FACT_INTRODUCED');
      rationaleParts.push(
        `Introduced factual assumption(s) absent from supplied/confirmed facts: ${unsuppliedFacts.join(', ')}.`
      );
    }

    // Conflicting sources tag
    if (claim.citedEvidenceKeys.some((k) => conflictingEvidenceKeySet.has(k))) {
      addUniqueIssue(issues, 'CONFLICTING_SOURCES');
      rationaleParts.push('Cited source participates in a detected source conflict/tension.');
    }

    // Determine final supportStatus
    let supportStatus: ClaimSupportStatus = llmAudit?.supportStatus ?? 'SUPPORTED';

    if (issues.includes('MISSING_CITATION') && claim.citedEvidenceKeys.length === 0) {
      supportStatus = 'UNSUPPORTED';
      criticalUnsupportedDueToMissing = true;
      retryReasons.push(`Claim ${claim.claimId} has no valid supporting citation.`);
    } else if (issues.includes('HALLUCINATED_REFERENCE') && claim.citedEvidenceKeys.length === 0) {
      supportStatus = 'UNSUPPORTED';
      criticalUnsupportedDueToMissing = true;
      retryReasons.push(`Claim ${claim.claimId} referenced invalid/unindexed sources only.`);
    } else if (issues.includes('QUOTE_NOT_IN_SOURCE')) {
      if (supportStatus === 'SUPPORTED') supportStatus = 'PARTIALLY_SUPPORTED';
    } else if (
      issues.includes('OVERSTATED_CERTAINTY') ||
      issues.includes('UNSUPPLIED_FACT_INTRODUCED') ||
      issues.includes('TEMPORAL_MISMATCH') ||
      issues.includes('CONFLICTING_SOURCES')
    ) {
      if (supportStatus === 'SUPPORTED') supportStatus = 'PARTIALLY_SUPPORTED';
    }

    // Determine deterministic actionTaken
    let actionTaken: VerificationActionTaken = 'KEPT';
    if (supportStatus === 'UNSUPPORTED' || supportStatus === 'CONTRADICTED') {
      actionTaken = 'REMOVED';
    } else if (regFinding?.reclassifiedToGuidance || issues.includes('SOURCE_TIER_MISMATCH')) {
      actionTaken = 'RECLASSIFIED_GUIDANCE';
    } else if (
      issues.includes('OVERSTATED_CERTAINTY') ||
      issues.includes('UNSUPPLIED_FACT_INTRODUCED') ||
      issues.includes('QUOTE_NOT_IN_SOURCE') ||
      issues.includes('TEMPORAL_MISMATCH') ||
      issues.includes('CONFLICTING_SOURCES') ||
      llmAudit?.actionTaken === 'DOWNGRADED_TO_QUALIFIED'
    ) {
      actionTaken = 'DOWNGRADED_TO_QUALIFIED';
    }

    if (supportStatus === 'SUPPORTED') supportedCount += 1;
    else if (supportStatus === 'PARTIALLY_SUPPORTED') partiallySupportedCount += 1;
    else if (supportStatus === 'CONTRADICTED') {
      contradictedCount += 1;
      unsupportedCount += 1;
    } else {
      unsupportedCount += 1;
    }

    if (actionTaken === 'REMOVED') removedCount += 1;

    const audit: ClaimAuditItem = {
      claimId: claim.claimId,
      claimText: claim.text,
      citedEvidenceKeys: [...claim.citedEvidenceKeys],
      supportStatus,
      claimCategory,
      issues,
      rationale:
        Array.from(new Set(rationaleParts)).join(' ') ||
        'Supported by verified indexed evidence.',
      actionTaken,
    };

    claimAudits.push(audit);
    auditByClaimId.set(claim.claimId, audit);
  }

  // Step 4: Deterministic Remediation on Answer & Claims
  const keptReasoning = registry.cleanedAnswer.reasoning
    .map((item, idx) => {
      const claimId = `C${idx + 1}`;
      const audit = auditByClaimId.get(claimId);
      if (audit?.actionTaken === 'REMOVED') {
        return null;
      }

      let explanation = item.explanation;
      let basisType: ReasoningBasisType = item.basisType;

      if (audit) {
        if (audit.actionTaken === 'RECLASSIFIED_GUIDANCE') {
          basisType = 'DEPARTMENTAL_GUIDANCE';
        } else if (
          audit.claimCategory === 'USER_FACT_ASSUMPTION' ||
          audit.claimCategory === 'UNRESOLVED_QUESTION'
        ) {
          basisType = mapCategoryToReasoningBasis(audit.claimCategory);
        }

        if (audit.issues.includes('OVERSTATED_CERTAINTY')) {
          explanation = qualifyCertaintyWording(explanation);
        }
        if (audit.issues.includes('TEMPORAL_MISMATCH')) {
          explanation = `[Temporal caveat: verify applicable version] ${explanation}`;
        }
        if (audit.issues.includes('UNSUPPLIED_FACT_INTRODUCED')) {
          explanation = `[Assumption alert: verify unsupplied taxpayer fact] ${explanation}`;
        }
      }

      return {
        ...item,
        explanation,
        basisType,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  // Also qualify shortAnswer if it uses absolute certainty wording amid caveats
  let remediatedShortAnswer = registry.cleanedAnswer.shortAnswer;
  const shortCertaintyHits = detectOverstatedCertainty(remediatedShortAnswer);
  if (shortCertaintyHits.length > 0 && hasUncertaintyConditions) {
    remediatedShortAnswer = qualifyCertaintyWording(remediatedShortAnswer);
    notes.push(
      `Qualified overstated certainty wording in shortAnswer (${shortCertaintyHits.join(', ')}).`
    );
  }

  // Append explicit conflicting source caveats & audit caveats to uncertaintiesAndVerificationPoints
  const updatedUncertainties = [...registry.cleanedAnswer.uncertaintiesAndVerificationPoints];
  for (const c of conflicts) {
    const caveat = `CONFLICTING_SOURCES: ${c.description}`;
    if (!updatedUncertainties.includes(caveat)) {
      updatedUncertainties.unshift(caveat);
    }
  }
  if (removedCount > 0) {
    updatedUncertainties.unshift(
      `Verification removed ${removedCount} unsupported or contradicted claim(s) from the active reasoning. Inspect the Verification Audit panel for full details.`
    );
  }
  if (registry.strippedCitations.length > 0) {
    updatedUncertainties.unshift(
      `Verification stripped ${registry.strippedCitations.length} invalid or unverified citation artifact(s) (references/URLs/dates not grounded in the indexed registry).`
    );
  }

  const keptClaims = workingClaims.filter((c) => {
    const audit = auditByClaimId.get(c.claimId);
    return audit?.actionTaken !== 'REMOVED';
  });

  // Compute final Status & Verification overallStatus
  const allClaimsRemoved = workingClaims.length > 0 && keptClaims.length === 0;
  let overallStatus: VerificationOverallStatus;
  let finalStatus: ResearchResultStatus = resultStatus;

  if (contradictedCount > 0 && keptClaims.length === 0) {
    overallStatus = 'FAILED_VERIFICATION';
    finalStatus = 'INSUFFICIENT_EVIDENCE';
  } else if (
    resultStatus === 'INSUFFICIENT_EVIDENCE' ||
    allClaimsRemoved ||
    registry.verifiedEvidence.length === 0
  ) {
    overallStatus = 'INSUFFICIENT_EVIDENCE';
    finalStatus = 'INSUFFICIENT_EVIDENCE';
  } else if (
    partiallySupportedCount > 0 ||
    removedCount > 0 ||
    registry.strippedCitations.length > 0 ||
    conflicts.length > 0 ||
    registry.reclassifiedCount > 0 ||
    registry.temporalMismatchKeys.size > 0 ||
    registry.unknownDateEvidenceKeys.size > 0 ||
    claimAudits.some((a) => a.issues.length > 0)
  ) {
    overallStatus = 'PASSED_WITH_CAVEATS';
  } else {
    overallStatus = 'EVIDENCE_CHECKS_PASSED';
  }

  const shouldRetryRetrieval =
    criticalUnsupportedDueToMissing ||
    registry.criticalMissingEvidence ||
    allClaimsRemoved;

  if (allClaimsRemoved && retryReasons.length === 0) {
    retryReasons.push('All drafted claims failed evidence verification and were removed.');
  }

  return {
    finalStatus,
    cleanedAnswer: {
      ...registry.cleanedAnswer,
      shortAnswer: remediatedShortAnswer,
      reasoning: keptReasoning,
      uncertaintiesAndVerificationPoints: updatedUncertainties,
    },
    cleanedClaims: keptClaims,
    verifiedEvidence: registry.verifiedEvidence,
    verificationResults: {
      stage: 'PHASE_7_VERIFIED',
      overallStatus,
      checkedAt: new Date(),
      checksPerformed,
      metrics: {
        totalClaims: workingClaims.length,
        supportedCount,
        partiallySupportedCount,
        unsupportedCount,
        removedCount,
        strippedInvalidCitations: registry.strippedCitations.length,
        conflictsDetected: conflicts.length,
      },
      claimAudits,
      strippedCitations: registry.strippedCitations,
      notes,
    },
    shouldRetryRetrieval,
    retryReasons: Array.from(new Set(retryReasons)),
    usage,
  };
}
