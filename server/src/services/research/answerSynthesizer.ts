import {
  llmAnswerSynthesisSchema,
  type GeneratedClaimItem,
  type LlmAnswerSynthesisPayload,
  type RetrievedEvidenceItem,
  type StructuredResearchAnswer,
} from '../../models/ResearchResult.js';
import type { LlmService, LlmTokenUsage } from '../interfaces/index.js';
import { createLlmService } from '../llm/index.js';
import type { StructuredQueryRepresentation, TemporalResolution } from './schemas.js';

export interface AnswerSynthesisInput {
  structuredQuery: StructuredQueryRepresentation;
  temporalResolution: TemporalResolution;
  retrievedEvidence: RetrievedEvidenceItem[];
}

export interface AnswerSynthesisOutput {
  status: 'COMPLETED' | 'INSUFFICIENT_EVIDENCE';
  structuredAnswer: StructuredResearchAnswer;
  generatedClaims: GeneratedClaimItem[];
  usage: LlmTokenUsage | null;
}

const SYNTHESIS_SYSTEM_INSTRUCTION = `You are the source-grounded legal research synthesis module of TaxLens India (Indian Income-tax law).

STRICT GROUNDING & ABSTENTION RULES (MANDATORY):
1. Return ONLY a single valid JSON object matching the required schema.
2. You MUST rely EXCLUSIVELY on the provided <RETRIEVED_EVIDENCE> pack (tagged E1, E2, ...), the <CONFIRMED_AND_SUPPLIED_FACTS>, explicit <ASSUMPTIONS>, and <TEMPORAL_RESOLUTION>.
3. NEVER answer from pretrained memory. If <RETRIEVED_EVIDENCE> is empty OR none of the provided excerpts materially address the taxpayer's specific legal issue (for example, the query asks about GST/FEMA/Companies Act or missing Income-tax Act provisions not indexed yet), set:
   - "status": "INSUFFICIENT_EVIDENCE"
   - Explain clearly in "shortAnswer" and "insufficientEvidenceReason" which official sources are missing.
   - Do NOT invent section numbers, URLs, effective dates, or conclusions.
4. Reference supporting official sources STRICTLY by their provided evidenceKey (e.g., "E1", "E2"). NEVER invent an evidenceKey, URL, section identifier, amendment date, or document title not present in <RETRIEVED_EVIDENCE>.
5. Respect the 5-tier source hierarchy:
   - Tier 1 (STATUTE) and Tier 2 (RULES) → basisType "STATUTORY_TEXT"
   - Tier 3 (NOTIFICATION_CIRCULAR), Tier 4 (FORMS_GUIDANCE), Tier 5 (FAQ_EXPLANATORY) → basisType "DEPARTMENTAL_GUIDANCE" (NEVER portray an FAQ or circular as enacted statutory text)
   - Any synthesis/application connecting text to the user's facts → basisType "AI_INTERPRETATION"
6. If any retrieved item has validFrom=null or validUntil=null, explicitly flag it in "applicablePeriodAndVersion.dateCaveats" and "amendmentAndEffectiveDateAnalysis.unknownDateWarnings". NEVER fabricate effective dates from publication dates.
7. Always keep confirmed facts, supplied facts, missing facts, and explicit assumptions strictly separated.
8. Include a clear professional-review reminder in "uncertaintiesAndVerificationPoints".`;

function formatDateOrUnknown(val: Date | string | null | undefined): string {
  if (!val) return 'UNKNOWN';
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return 'UNKNOWN';
  return d.toISOString().slice(0, 10);
}

function buildEvidencePackText(evidence: RetrievedEvidenceItem[]): string {
  if (evidence.length === 0) {
    return '[NO OFFICIAL EVIDENCE RETRIEVED FROM THE INDEXED CORPUS]';
  }

  return evidence
    .map((item) => {
      const parentCtx =
        item.expandedContext.length > 0
          ? `\n  Expanded Context:\n${item.expandedContext
              .map(
                (ctx) =>
                  `    - [${ctx.relation}] ${ctx.identifier}${ctx.heading ? ` (${ctx.heading})` : ''}: ${ctx.text.slice(0, 400)}`
              )
              .join('\n')}`
          : '';

      return `[${item.evidenceKey}]
  Title: ${item.documentTitle}
  Type: ${item.documentType} (Source Tier ${item.sourceTier})
  Issuing Authority: ${item.issuingAuthority}
  Identifier: ${item.identifier ?? 'N/A'}
  Hierarchy: ${item.hierarchyPath.length > 0 ? item.hierarchyPath.join(' > ') : 'N/A'}
  Version: ${item.versionIdentifier ?? 'N/A'}
  validFrom: ${formatDateOrUnknown(item.validFrom)} | validUntil: ${formatDateOrUnknown(item.validUntil)} | publicationDate: ${formatDateOrUnknown(item.publicationDate)}
  Official URL: ${item.officialUrl ?? 'NONE'}
  Verification Status: ${item.verificationStatus}
  Excerpt:
${item.excerptText}${parentCtx}`;
    })
    .join('\n\n---\n\n');
}

function buildSynthesisPrompt(input: AnswerSynthesisInput): string {
  const { structuredQuery, temporalResolution, retrievedEvidence } = input;

  const factsSummary = {
    confirmedFacts: structuredQuery.confirmedFacts.map((f) => ({
      label: f.label,
      value: f.value,
      source: 'CONFIRMED',
    })),
    suppliedFacts: structuredQuery.suppliedFacts.map((f) => ({
      label: f.label,
      value: f.value,
      source: 'SUPPLIED',
    })),
  };

  const missingAndAssumptions = {
    missingMaterialFacts: structuredQuery.missingMaterialFacts,
    assumptions: structuredQuery.assumptions,
    dates: structuredQuery.dates,
  };

  return `Produce a structured FR-09 Indian income-tax research answer grounded ONLY in the evidence pack below.

<USER_QUERY>
${structuredQuery.originalQuery}
</USER_QUERY>

<CONFIRMED_AND_SUPPLIED_FACTS>
${JSON.stringify(factsSummary, null, 2)}
</CONFIRMED_AND_SUPPLIED_FACTS>

<ASSUMPTIONS_AND_GAPS>
${JSON.stringify(missingAndAssumptions, null, 2)}
</ASSUMPTIONS_AND_GAPS>

<TEMPORAL_RESOLUTION>
${JSON.stringify(
  {
    resolvedTargetDateIso: temporalResolution.resolvedTargetDateIso,
    researchContext: temporalResolution.researchContext,
    crossBoundaryTransition: temporalResolution.crossBoundaryTransition,
    evidenceStatus: temporalResolution.evidenceStatus,
    explanation: temporalResolution.explanation,
    candidateLegislation: temporalResolution.candidateLegislation,
    inferredPeriods: temporalResolution.inferredPeriods,
    relevantAmendmentDatesFound: temporalResolution.relevantAmendmentDatesFound,
    missingFacts: temporalResolution.missingFacts,
  },
  null,
  2
)}
</TEMPORAL_RESOLUTION>

<RETRIEVED_EVIDENCE count="${retrievedEvidence.length}">
${buildEvidencePackText(retrievedEvidence)}
</RETRIEVED_EVIDENCE>

Return JSON with this exact shape:
{
  "status": "COMPLETED" | "INSUFFICIENT_EVIDENCE",
  "insufficientEvidenceReason": "string or null",
  "structuredAnswer": {
    "shortAnswer": "Direct, cautious summary referencing [E1], etc., or clear abstention statement",
    "factsConsidered": [{ "label": "...", "value": "...", "source": "CONFIRMED" | "SUPPLIED" }],
    "missingFactsAndAssumptions": [{ "item": "...", "type": "MISSING_FACT" | "ASSUMPTION", "impact": "..." }],
    "potentiallyApplicableLegislation": [{ "actOrRulesName": "...", "role": "...", "rationale": "..." }],
    "relevantProvisions": [{ "actOrRulesName": "...", "identifier": "...", "heading": null, "sourceTier": 1, "evidenceKeys": ["E1"] }],
    "reasoning": [{ "point": "...", "explanation": "...", "evidenceKeys": ["E1"], "basisType": "STATUTORY_TEXT" | "DEPARTMENTAL_GUIDANCE" | "AI_INTERPRETATION" }],
    "applicablePeriodAndVersion": { "periodSummary": "...", "versionSummary": "...", "dateCaveats": ["..."] },
    "amendmentAndEffectiveDateAnalysis": { "summary": "...", "amendmentItems": [{ "description": "...", "effectiveDate": null, "evidenceKeys": ["E1"] }], "unknownDateWarnings": ["..."] },
    "supportingOfficialSources": [{ "evidenceKey": "E1", "title": "...", "documentType": "STATUTE", "sourceTier": 1, "identifier": "...", "officialUrl": null, "relevanceNote": "..." }],
    "uncertaintiesAndVerificationPoints": ["..."]
  }
}`;
}

/**
 * Deterministic abstention payload emitted directly when retrievedEvidence is empty
 * (no need to risk an LLM fabricating an answer from memory).
 */
export function buildInsufficientEvidenceResult(
  input: AnswerSynthesisInput,
  reason: string
): AnswerSynthesisOutput {
  const { structuredQuery, temporalResolution } = input;

  const factsConsidered: StructuredResearchAnswer['factsConsidered'] = [
    ...structuredQuery.confirmedFacts.map((f) => ({
      label: f.label,
      value: f.value,
      source: 'CONFIRMED' as const,
    })),
    ...structuredQuery.suppliedFacts.map((f) => ({
      label: f.label,
      value: f.value,
      source: 'SUPPLIED' as const,
    })),
  ];

  const missingFactsAndAssumptions: StructuredResearchAnswer['missingFactsAndAssumptions'] = [
    ...structuredQuery.missingMaterialFacts.map((m) => ({
      item: m.question,
      type: 'MISSING_FACT' as const,
      impact: m.whyItMatters,
    })),
    ...structuredQuery.assumptions.map((a) => ({
      item: a,
      type: 'ASSUMPTION' as const,
      impact: 'Proceeded with explicit assumption; verify before relying on any conclusion.',
    })),
  ];

  const dateCaveats: string[] = [];
  if (!temporalResolution.resolvedTargetDateIso) {
    dateCaveats.push(
      'No definitive transaction/period target date was resolved; provision version cannot be verified.'
    );
  }
  if (temporalResolution.crossBoundaryTransition) {
    dateCaveats.push(
      'Query interacts with the 1 April 2026 transition boundary between the Income-tax Act, 1961 and Income-tax Act, 2025.'
    );
  }

  const structuredAnswer: StructuredResearchAnswer = {
    shortAnswer: `Insufficient evidence in the indexed official corpus to answer this question reliably. ${reason}`,
    factsConsidered,
    missingFactsAndAssumptions,
    potentiallyApplicableLegislation: temporalResolution.candidateLegislation.map((c) => ({
      actOrRulesName: c.actOrRulesName,
      role: c.role,
      rationale: c.reason,
    })),
    relevantProvisions: [],
    reasoning: [],
    applicablePeriodAndVersion: {
      periodSummary: temporalResolution.resolvedTargetDateIso
        ? `Anchor date resolved to ${temporalResolution.resolvedTargetDateIso}.`
        : 'No definitive fiscal period or anchor date resolved.',
      versionSummary:
        'No matching official provision version was retrieved from the indexed corpus.',
      dateCaveats,
    },
    amendmentAndEffectiveDateAnalysis: {
      summary:
        'No indexed official statutory provisions, Finance Acts, or commencement notifications were retrieved for this query.',
      amendmentItems: [],
      unknownDateWarnings: [
        'Because no matching source documents were retrieved, applicable commencement and amendment dates could not be verified.',
      ],
    },
    supportingOfficialSources: [],
    uncertaintiesAndVerificationPoints: [
      reason,
      'Ingest the relevant official Act/Rules/CBDT circulars from incometaxindia.gov.in and rebuild the retrieval index, then re-run this research session.',
      'TaxLens abstains rather than answering from pretrained memory. All conclusions require independent verification by a qualified Chartered Accountant.',
    ],
  };

  return {
    status: 'INSUFFICIENT_EVIDENCE',
    structuredAnswer,
    generatedClaims: [],
    usage: null,
  };
}

/**
 * Extracts normalized claim objects from the synthesized reasoning & amendment points
 * so Phase 7's Claim-to-Evidence Verification Engine plugs in seamlessly.
 */
export function extractGeneratedClaims(
  answer: StructuredResearchAnswer
): GeneratedClaimItem[] {
  const claims: GeneratedClaimItem[] = [];

  answer.reasoning.forEach((item, index) => {
    claims.push({
      claimId: `C${index + 1}`,
      text: `${item.point}: ${item.explanation}`,
      citedEvidenceKeys: [...item.evidenceKeys],
      basisType: item.basisType,
    });
  });

  answer.amendmentAndEffectiveDateAnalysis.amendmentItems.forEach((item, index) => {
    claims.push({
      claimId: `A${index + 1}`,
      text: item.effectiveDate
        ? `${item.description} (effective: ${item.effectiveDate})`
        : item.description,
      citedEvidenceKeys: [...item.evidenceKeys],
      basisType: 'STATUTORY_TEXT',
    });
  });

  return claims;
}

/**
 * Calls the configured LlmService to generate a strict Zod-validated FR-09 answer
 * grounded strictly in the retrieved official evidence pack.
 */
export async function synthesizeGroundedAnswer(
  input: AnswerSynthesisInput,
  llmService?: LlmService
): Promise<AnswerSynthesisOutput> {
  if (input.retrievedEvidence.length === 0) {
    return buildInsufficientEvidenceResult(
      input,
      'Zero matching passages were retrieved from the indexed official Income-tax corpus for this query.'
    );
  }

  const llm = llmService ?? createLlmService();
  const prompt = buildSynthesisPrompt(input);

  const generation = await llm.generateStructured<LlmAnswerSynthesisPayload>({
    prompt,
    schemaName: 'StructuredResearchAnswer',
    schema: llmAnswerSynthesisSchema,
    systemInstruction: SYNTHESIS_SYSTEM_INSTRUCTION,
    temperature: 0.1,
  });

  const payload = generation.data;
  const generatedClaims =
    payload.status === 'COMPLETED' ? extractGeneratedClaims(payload.structuredAnswer) : [];

  return {
    status: payload.status,
    structuredAnswer: payload.structuredAnswer,
    generatedClaims,
    usage: generation.usage,
  };
}
