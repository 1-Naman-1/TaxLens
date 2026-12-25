import mongoose from 'mongoose';
import {
  LegalDocument,
  getSourceTierForDocumentType,
  type LegalDocumentType,
  type SourceTier,
} from '../../models/LegalDocument.js';
import { Provision } from '../../models/Provision.js';
import { ProvisionVersion } from '../../models/ProvisionVersion.js';
import type {
  GeneratedClaimItem,
  RetrievedEvidenceItem,
  StrippedCitationItem,
  StructuredResearchAnswer,
  VerificationIssueFlag,
} from '../../models/ResearchResult.js';
import type { TemporalResolution } from '../research/schemas.js';

export interface IndexedLegalDocRecord {
  id: string;
  title: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
  officialUrl: string | null;
  publicationDate: Date | null;
  effectiveFrom: Date | null;
  effectiveUntil: Date | null;
}

export interface IndexedProvisionRecord {
  id: string;
  legalDocumentId?: string | null;
  identifier: string;
  documentType: LegalDocumentType;
  sourceTier: SourceTier;
}

export interface IndexedProvisionVersionRecord {
  id: string;
  provisionId: string;
  versionIdentifier: string;
  validFrom: Date | null;
  validUntil: Date | null;
}

export interface RegistrySnapshot {
  legalDocuments: Map<string, IndexedLegalDocRecord>;
  provisions: Map<string, IndexedProvisionRecord>;
  provisionVersions: Map<string, IndexedProvisionVersionRecord>;
}

export type RegistryLoader = (evidence: RetrievedEvidenceItem[]) => Promise<RegistrySnapshot>;

export interface RegistryValidationFinding {
  targetType: 'REASONING' | 'CLAIM' | 'PROVISION' | 'SOURCE' | 'AMENDMENT';
  targetId: string;
  evidenceKeys: string[];
  issues: VerificationIssueFlag[];
  reclassifiedToGuidance: boolean;
  details: string[];
}

export interface RegistryValidationInput {
  answer: StructuredResearchAnswer;
  claims: GeneratedClaimItem[];
  retrievedEvidence: RetrievedEvidenceItem[];
  temporalResolution: TemporalResolution | null;
  registryLoader?: RegistryLoader;
  /** Skip MongoDB lookups when running pure unit tests with pre-supplied snapshot */
  registrySnapshot?: RegistrySnapshot;
}

export interface RegistryValidationResult {
  cleanedAnswer: StructuredResearchAnswer;
  cleanedClaims: GeneratedClaimItem[];
  verifiedEvidence: RetrievedEvidenceItem[];
  validEvidenceKeys: Set<string>;
  strippedCitations: StrippedCitationItem[];
  findings: RegistryValidationFinding[];
  findingsByClaimId: Map<string, RegistryValidationFinding>;
  findingsByReasoningIdx: Map<number, RegistryValidationFinding>;
  checksPerformed: string[];
  notes: string[];
  unknownDateEvidenceKeys: Set<string>;
  temporalMismatchKeys: Set<string>;
  reclassifiedCount: number;
  criticalMissingEvidence: boolean;
  criticalMissingReasons: string[];
}

const NON_STATUTORY_DOC_TYPES = new Set<LegalDocumentType>([
  'NOTIFICATION_CIRCULAR',
  'FORMS_GUIDANCE',
  'FAQ_EXPLANATORY',
]);

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeIdentifier(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:section|sec\.?|s\.|rule|r\.|clause|cl\.|paragraph|para\.?)\s*/i, '')
    .replace(/\s+/g, '')
    .replace(/[.,;:]+$/, '')
    .trim();
}

function toIsoDateOnly(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(val);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function extractVerbatimQuotes(text: string): string[] {
  const quotes: string[] = [];
  const patterns = [/"([^"\n]{10,500})"/g, /\u201C([^\u201D\n]{10,500})\u201D/g];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const inner = m[1]?.trim();
      if (inner && inner.split(/\s+/).length >= 3) {
        quotes.push(inner);
      }
    }
  }
  return quotes;
}

export function extractReferencedIdentifiers(text: string): string[] {
  const refs = new Set<string>();
  const secRe = /\b(?:section|sec\.?|s\.)\s*(\d+[A-Z]{0,4}(?:\(\d+[a-z]*\))*)/gi;
  let m: RegExpExecArray | null;
  while ((m = secRe.exec(text)) !== null) {
    if (m[1]) refs.add(m[1].toUpperCase());
  }
  const ruleRe = /\brule\s*(\d+[A-Z]{0,4}(?:\(\d+[a-z]*\))*)/gi;
  while ((m = ruleRe.exec(text)) !== null) {
    if (m[1]) refs.add(`Rule ${m[1].toUpperCase()}`);
  }
  return Array.from(refs);
}

function normalizeUrlForComparison(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function buildSearchableEvidenceText(item: RetrievedEvidenceItem): string {
  const parts: string[] = [item.excerptText];
  if (item.identifier) parts.push(item.identifier);
  if (item.documentTitle) parts.push(item.documentTitle);
  if (item.hierarchyPath.length > 0) parts.push(item.hierarchyPath.join(' '));
  for (const ctx of item.expandedContext) {
    parts.push(`${ctx.identifier} ${ctx.heading ?? ''} ${ctx.text}`);
  }
  return normalizeWhitespace(parts.join(' \n '));
}

function identifierPresentInText(ref: string, evidence: RetrievedEvidenceItem, normalizedText: string): boolean {
  const normRef = normalizeIdentifier(ref);
  if (!normRef) return true;

  if (evidence.identifier) {
    const evNorm = normalizeIdentifier(evidence.identifier);
    if (evNorm === normRef || evNorm.startsWith(normRef) || normRef.startsWith(evNorm)) {
      return true;
    }
    // Check base section/rule number (e.g. claim mentions "194J(1)" vs evidence "194J")
    const baseEv = evNorm.replace(/\(.*$/, '');
    const baseRef = normRef.replace(/\(.*$/, '');
    if (baseEv && baseRef && baseEv === baseRef && !normRef.includes('(')) {
      return true;
    }
  }

  const refLower = normRef.toLowerCase();
  const escaped = refLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
  return pattern.test(normalizedText);
}

function checkTemporalConflict(
  targetIso: string | null,
  validFrom: Date | string | null | undefined,
  validUntil: Date | string | null | undefined
): { conflict: boolean; reason: string | null } {
  if (!targetIso) return { conflict: false, reason: null };
  const target = new Date(`${targetIso}T00:00:00.000Z`);
  if (Number.isNaN(target.getTime())) return { conflict: false, reason: null };

  const fromIso = toIsoDateOnly(validFrom);
  const untilIso = toIsoDateOnly(validUntil);

  if (fromIso) {
    const fromDate = new Date(`${fromIso}T00:00:00.000Z`);
    if (target.getTime() < fromDate.getTime()) {
      return {
        conflict: true,
        reason: `Cited version is valid from ${fromIso}, which is after the resolved target date ${targetIso}.`,
      };
    }
  }

  if (untilIso) {
    const untilDate = new Date(`${untilIso}T23:59:59.999Z`);
    if (target.getTime() > untilDate.getTime()) {
      return {
        conflict: true,
        reason: `Cited version expired on ${untilIso}, which is before the resolved target date ${targetIso}.`,
      };
    }
  }

  return { conflict: false, reason: null };
}

function isNonStatutoryEvidence(ev: RetrievedEvidenceItem): boolean {
  return ev.sourceTier >= 3 || NON_STATUTORY_DOC_TYPES.has(ev.documentType);
}

function isValidObjectId(val: string | null | undefined): val is string {
  return Boolean(val && mongoose.Types.ObjectId.isValid(val));
}

/**
 * Default MongoDB registry loader. Queries LegalDocument, Provision, and ProvisionVersion
 * for every ID referenced in the current run's retrievedEvidence.
 */
export async function loadRegistrySnapshotFromMongo(
  evidence: RetrievedEvidenceItem[]
): Promise<RegistrySnapshot> {
  const docIds = Array.from(
    new Set(evidence.map((e) => e.legalDocumentId).filter((id) => isValidObjectId(id)))
  );
  const provIds = Array.from(
    new Set(evidence.map((e) => e.provisionId).filter((id): id is string => isValidObjectId(id)))
  );
  const verIds = Array.from(
    new Set(
      evidence.map((e) => e.provisionVersionId).filter((id): id is string => isValidObjectId(id))
    )
  );

  const [docs, provs, vers] = await Promise.all([
    docIds.length > 0
      ? LegalDocument.find({ _id: { $in: docIds } }).select(
          'title documentType sourceTier officialUrl publicationDate effectiveFrom effectiveUntil'
        )
      : Promise.resolve([]),
    provIds.length > 0
      ? Provision.find({ _id: { $in: provIds } }).select(
          'latestDocumentId identifier documentType sourceTier'
        )
      : Promise.resolve([]),
    verIds.length > 0
      ? ProvisionVersion.find({ _id: { $in: verIds } }).select(
          'provisionId versionIdentifier validFrom validUntil'
        )
      : Promise.resolve([]),
  ]);

  const legalDocuments = new Map<string, IndexedLegalDocRecord>();
  for (const d of docs) {
    const id = d.id ?? String(d._id);
    legalDocuments.set(id, {
      id,
      title: d.title,
      documentType: d.documentType,
      sourceTier: d.sourceTier ?? getSourceTierForDocumentType(d.documentType),
      officialUrl: d.officialUrl ?? null,
      publicationDate: d.publicationDate ?? null,
      effectiveFrom: d.effectiveFrom ?? null,
      effectiveUntil: d.effectiveUntil ?? null,
    });
  }

  const provisions = new Map<string, IndexedProvisionRecord>();
  for (const p of provs) {
    const id = p.id ?? String(p._id);
    provisions.set(id, {
      id,
      legalDocumentId: p.latestDocumentId ? String(p.latestDocumentId) : null,
      identifier: p.identifier,
      documentType: p.documentType,
      sourceTier: p.sourceTier ?? getSourceTierForDocumentType(p.documentType),
    });
  }

  const provisionVersions = new Map<string, IndexedProvisionVersionRecord>();
  for (const v of vers) {
    const id = v.id ?? String(v._id);
    provisionVersions.set(id, {
      id,
      provisionId: String(v.provisionId),
      versionIdentifier: v.versionIdentifier,
      validFrom: v.validFrom ?? null,
      validUntil: v.validUntil ?? null,
    });
  }

  return { legalDocuments, provisions, provisionVersions };
}

function addIssue(list: VerificationIssueFlag[], issue: VerificationIssueFlag): void {
  if (!list.includes(issue)) {
    list.push(issue);
  }
}

/**
 * Pure, LLM-free deterministic validator implementing FR-08 checks:
 * 1. Source Registry Verification (IDs exist in MongoDB + run retrievedEvidence, exact officialUrl)
 * 2. Source Hierarchy & Misclassification Check (Tier 3-5 cannot be STATUTORY_TEXT)
 * 3. Quote & Identifier Grounding Check (quotes & section/rule refs must appear in cited excerpts)
 * 4. Date & Version Consistency Check (no invented dates; TEMPORAL_MISMATCH detection)
 */
export async function validateCitationsAgainstRegistry(
  input: RegistryValidationInput
): Promise<RegistryValidationResult> {
  const { answer, claims, retrievedEvidence, temporalResolution } = input;
  const checksPerformed: string[] = [
    'SOURCE_REGISTRY_EXISTENCE',
    'OFFICIAL_URL_EXACT_MATCH',
    'SOURCE_HIERARCHY_CLASSIFICATION',
    'QUOTE_AND_IDENTIFIER_GROUNDING',
    'DATE_AND_VERSION_CONSISTENCY',
  ];

  const strippedCitations: StrippedCitationItem[] = [];
  const findings: RegistryValidationFinding[] = [];
  const findingsByClaimId = new Map<string, RegistryValidationFinding>();
  const findingsByReasoningIdx = new Map<number, RegistryValidationFinding>();
  const notes: string[] = [];
  const unknownDateEvidenceKeys = new Set<string>();
  const temporalMismatchKeys = new Set<string>();
  const criticalMissingReasons: string[] = [];
  let reclassifiedCount = 0;

  // Load registry snapshot from provided snapshot, loader, or MongoDB
  let snapshot: RegistrySnapshot;
  if (input.registrySnapshot) {
    snapshot = input.registrySnapshot;
  } else if (input.registryLoader) {
    snapshot = await input.registryLoader(retrievedEvidence);
  } else {
    try {
      snapshot = await loadRegistrySnapshotFromMongo(retrievedEvidence);
    } catch (err) {
      snapshot = {
        legalDocuments: new Map(),
        provisions: new Map(),
        provisionVersions: new Map(),
      };
      notes.push(
        `Registry MongoDB lookup degraded: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // 1. Validate each item in retrievedEvidence against the indexed registry
  const verifiedEvidence: RetrievedEvidenceItem[] = [];
  const evidenceByKey = new Map<string, RetrievedEvidenceItem>();
  const searchableByKey = new Map<string, string>();
  const registryMatchedKeys = new Set<string>();

  for (const ev of retrievedEvidence) {
    const dbDoc = snapshot.legalDocuments.get(ev.legalDocumentId);
    const dbProv = ev.provisionId ? snapshot.provisions.get(ev.provisionId) : undefined;
    const dbVer = ev.provisionVersionId
      ? snapshot.provisionVersions.get(ev.provisionVersionId)
      : undefined;

    const missingInDb: string[] = [];
    if (!dbDoc) missingInDb.push(`legalDocumentId=${ev.legalDocumentId}`);
    if (ev.provisionId && snapshot.provisions.size > 0 && !dbProv) {
      missingInDb.push(`provisionId=${ev.provisionId}`);
    }
    if (ev.provisionVersionId && snapshot.provisionVersions.size > 0 && !dbVer) {
      missingInDb.push(`provisionVersionId=${ev.provisionVersionId}`);
    }

    if (missingInDb.length > 0) {
      // Evidence ID not present in MongoDB registry — strip from verified set
      strippedCitations.push({
        location: `retrievedEvidence[${ev.evidenceKey}]`,
        kind: 'EVIDENCE_KEY',
        originalValue: `${ev.evidenceKey} (${missingInDb.join(', ')})`,
        reason: `Referenced record not found in indexed MongoDB registry: ${missingInDb.join(', ')}.`,
      });
      notes.push(
        `Rejected evidence ${ev.evidenceKey}: missing from MongoDB registry (${missingInDb.join(', ')}).`
      );
      continue;
    }

    // Reconcile canonical documentType, sourceTier, identifier, officialUrl & dates from DB
    const canonicalDocType = dbProv?.documentType ?? dbDoc!.documentType;
    const canonicalTier = getSourceTierForDocumentType(canonicalDocType);
    const canonicalUrl = dbDoc!.officialUrl ?? null;

    if (
      ev.officialUrl &&
      normalizeUrlForComparison(ev.officialUrl) !== normalizeUrlForComparison(canonicalUrl)
    ) {
      strippedCitations.push({
        location: `retrievedEvidence[${ev.evidenceKey}].officialUrl`,
        kind: 'OFFICIAL_URL',
        originalValue: ev.officialUrl,
        reason: canonicalUrl
          ? `URL did not match indexed LegalDocument.officialUrl (${canonicalUrl}); replaced with indexed URL.`
          : 'Indexed LegalDocument has no officialUrl; stripped unverified URL.',
      });
    }

    if (ev.documentType !== canonicalDocType || ev.sourceTier !== canonicalTier) {
      notes.push(
        `Reconciled ${ev.evidenceKey} metadata from indexed registry (${canonicalDocType}, Tier ${canonicalTier}).`
      );
    }

    const effectiveValidFrom = dbVer?.validFrom ?? dbDoc!.effectiveFrom ?? ev.validFrom ?? null;
    const effectiveValidUntil = dbVer?.validUntil ?? dbDoc!.effectiveUntil ?? ev.validUntil ?? null;
    const effectivePubDate = dbDoc!.publicationDate ?? ev.publicationDate ?? null;

    if (!effectiveValidFrom && !effectiveValidUntil && !effectivePubDate) {
      unknownDateEvidenceKeys.add(ev.evidenceKey);
    }

    const reconciled: RetrievedEvidenceItem = {
      ...ev,
      documentTitle: dbDoc!.title,
      documentType: canonicalDocType,
      sourceTier: canonicalTier,
      identifier: dbProv?.identifier ?? ev.identifier,
      versionIdentifier: dbVer?.versionIdentifier ?? ev.versionIdentifier,
      validFrom: effectiveValidFrom,
      validUntil: effectiveValidUntil,
      publicationDate: effectivePubDate,
      officialUrl: canonicalUrl,
    };

    verifiedEvidence.push(reconciled);
    evidenceByKey.set(reconciled.evidenceKey, reconciled);
    searchableByKey.set(reconciled.evidenceKey, buildSearchableEvidenceText(reconciled));
    registryMatchedKeys.add(reconciled.evidenceKey);

    // Check temporal consistency against resolved target date
    const temporalCheck = checkTemporalConflict(
      temporalResolution?.resolvedTargetDateIso ?? null,
      reconciled.validFrom,
      reconciled.validUntil
    );
    if (temporalCheck.conflict) {
      temporalMismatchKeys.add(reconciled.evidenceKey);
      notes.push(`TEMPORAL_MISMATCH on ${reconciled.evidenceKey}: ${temporalCheck.reason}`);
    }
  }

  const validEvidenceKeys = registryMatchedKeys;

  const filterKeysWithAudit = (keys: string[], location: string): { kept: string[]; stripped: string[] } => {
    const kept: string[] = [];
    const stripped: string[] = [];
    for (const k of keys) {
      if (validEvidenceKeys.has(k)) {
        if (!kept.includes(k)) kept.push(k);
      } else {
        stripped.push(k);
        strippedCitations.push({
          location,
          kind: 'EVIDENCE_KEY',
          originalValue: k,
          reason: `Unknown or unindexed evidenceKey "${k}" (not present in verified run registry).`,
        });
      }
    }
    return { kept, stripped };
  };

  // Helper to run quote, identifier, hierarchy, and temporal checks on a claim/reasoning text
  const auditTextAgainstEvidence = (
    text: string,
    originalKeys: string[],
    keptKeys: string[],
    strippedKeys: string[],
    basisType: string
  ): {
    issues: VerificationIssueFlag[];
    details: string[];
    reclassifiedToGuidance: boolean;
  } => {
    const issues: VerificationIssueFlag[] = [];
    const details: string[] = [];
    let reclassifiedToGuidance = false;

    if (strippedKeys.length > 0) {
      addIssue(issues, 'HALLUCINATED_REFERENCE');
      details.push(`Stripped unrecognized evidenceKey reference(s): ${strippedKeys.join(', ')}.`);
    }

    if (keptKeys.length === 0) {
      if (originalKeys.length === 0 && basisType !== 'USER_FACT_ASSUMPTION' && basisType !== 'UNRESOLVED_QUESTION') {
        addIssue(issues, 'MISSING_CITATION');
        details.push('Material legal claim carries no citation to any indexed official source.');
      }
    }

    const citedItems = keptKeys
      .map((k) => evidenceByKey.get(k))
      .filter((item): item is RetrievedEvidenceItem => Boolean(item));

    // Source Hierarchy Check (Tier 3-5 cannot be STATUTORY_TEXT)
    if (
      basisType === 'STATUTORY_TEXT' &&
      citedItems.length > 0 &&
      citedItems.every((item) => isNonStatutoryEvidence(item))
    ) {
      addIssue(issues, 'SOURCE_TIER_MISMATCH');
      reclassifiedToGuidance = true;
      const types = Array.from(new Set(citedItems.map((i) => `${i.documentType} (T${i.sourceTier})`))).join(', ');
      details.push(
        `Non-statutory source(s) [${types}] were labeled STATUTORY_TEXT; reclassified to DEPARTMENTAL_GUIDANCE.`
      );
    } else if (
      basisType === 'STATUTORY_TEXT' &&
      citedItems.some((item) => isNonStatutoryEvidence(item))
    ) {
      addIssue(issues, 'SOURCE_TIER_MISMATCH');
      details.push(
        'Claim mixes Tier 1–2 statutory sources with Tier 3–5 guidance/FAQ under STATUTORY_TEXT.'
      );
    }

    // Combined normalized text across cited evidence
    const combinedNormText = citedItems.map((i) => searchableByKey.get(i.evidenceKey) ?? '').join(' \n ');

    // Verbatim quote grounding check
    const quotes = extractVerbatimQuotes(text);
    for (const q of quotes) {
      const normQ = normalizeWhitespace(q);
      if (citedItems.length === 0 || !combinedNormText.includes(normQ)) {
        addIssue(issues, 'QUOTE_NOT_IN_SOURCE');
        details.push(`Verbatim quote not found in cited evidence excerpt(s): "${q.slice(0, 80)}${q.length > 80 ? '...' : ''}".`);
      }
    }

    // Referenced section/rule identifier grounding check
    const refs = extractReferencedIdentifiers(text);
    for (const ref of refs) {
      if (citedItems.length === 0) {
        addIssue(issues, 'HALLUCINATED_REFERENCE');
        details.push(`Referenced identifier "${ref}" without any verified supporting evidence.`);
        continue;
      }
      const foundInCited = citedItems.some((item) =>
        identifierPresentInText(ref, item, searchableByKey.get(item.evidenceKey) ?? '')
      );
      if (!foundInCited) {
        addIssue(issues, 'HALLUCINATED_REFERENCE');
        details.push(
          `Identifier "${ref}" was not found in the cited evidence (${keptKeys.join(', ')}).`
        );
      }
    }

    // Temporal mismatch check
    const mismatchedCited = keptKeys.filter((k) => temporalMismatchKeys.has(k));
    if (mismatchedCited.length > 0) {
      addIssue(issues, 'TEMPORAL_MISMATCH');
      details.push(
        `Cited version date range conflicts with resolved target date (${temporalResolution?.resolvedTargetDateIso}): ${mismatchedCited.join(', ')}.`
      );
    }

    return { issues, details, reclassifiedToGuidance };
  };

  // 2. Validate relevantProvisions
  const cleanedProvisions = answer.relevantProvisions
    .map((prov, idx) => {
      const { kept, stripped } = filterKeysWithAudit(
        prov.evidenceKeys,
        `relevantProvisions[${idx}](${prov.identifier})`
      );
      const citedItems = kept
        .map((k) => evidenceByKey.get(k))
        .filter((e): e is RetrievedEvidenceItem => Boolean(e));

      const issues: VerificationIssueFlag[] = [];
      const details: string[] = [];

      if (stripped.length > 0) {
        addIssue(issues, 'HALLUCINATED_REFERENCE');
        details.push(`Stripped unrecognized evidenceKey(s): ${stripped.join(', ')}.`);
      }

      // Check identifier match against indexed records
      let canonicalTier = prov.sourceTier;
      if (citedItems.length > 0) {
        canonicalTier = Math.max(...citedItems.map((c) => c.sourceTier));
        const idMatches = citedItems.some((item) =>
          identifierPresentInText(prov.identifier, item, searchableByKey.get(item.evidenceKey) ?? '')
        );
        if (!idMatches) {
          addIssue(issues, 'HALLUCINATED_REFERENCE');
          strippedCitations.push({
            location: `relevantProvisions[${idx}]`,
            kind: 'PROVISION_IDENTIFIER',
            originalValue: prov.identifier,
            reason: `Provision identifier "${prov.identifier}" does not match indexed record(s) ${kept.join(', ')}.`,
          });
          details.push(
            `Identifier "${prov.identifier}" does not match indexed record(s) ${kept.join(', ')}.`
          );
        }
        if (prov.sourceTier <= 2 && citedItems.every((c) => isNonStatutoryEvidence(c))) {
          addIssue(issues, 'SOURCE_TIER_MISMATCH');
          details.push(
            `Provision "${prov.identifier}" declared Tier ${prov.sourceTier} but indexed source is Tier ${canonicalTier}.`
          );
        }
      } else if (prov.evidenceKeys.length > 0) {
        // Every cited evidenceKey was invalid -> drop this hallucinated provision entry
        strippedCitations.push({
          location: `relevantProvisions[${idx}]`,
          kind: 'PROVISION_IDENTIFIER',
          originalValue: prov.identifier,
          reason: `Dropped provision "${prov.identifier}" because none of its cited evidenceKeys exist in the verified registry.`,
        });
        criticalMissingReasons.push(`Provision "${prov.identifier}" lost all valid citations.`);
        return null;
      }

      if (issues.length > 0) {
        findings.push({
          targetType: 'PROVISION',
          targetId: prov.identifier,
          evidenceKeys: kept,
          issues,
          reclassifiedToGuidance: false,
          details,
        });
      }

      return {
        ...prov,
        sourceTier: canonicalTier,
        evidenceKeys: kept,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  // 3. Validate supportingOfficialSources (exact URL & metadata enforcement)
  const cleanedSources = answer.supportingOfficialSources
    .map((src, idx) => {
      const real = evidenceByKey.get(src.evidenceKey);
      if (!real) {
        strippedCitations.push({
          location: `supportingOfficialSources[${idx}]`,
          kind: 'EVIDENCE_KEY',
          originalValue: src.evidenceKey,
          reason: `Removed supporting source with unrecognized evidenceKey "${src.evidenceKey}".`,
        });
        if (src.officialUrl) {
          strippedCitations.push({
            location: `supportingOfficialSources[${idx}].officialUrl`,
            kind: 'OFFICIAL_URL',
            originalValue: src.officialUrl,
            reason: `Stripped URL belonging to unindexed source "${src.evidenceKey}".`,
          });
        }
        return null;
      }

      // Check URL exact match
      const llmUrlNorm = normalizeUrlForComparison(src.officialUrl);
      const dbUrlNorm = normalizeUrlForComparison(real.officialUrl);
      if (src.officialUrl && llmUrlNorm !== dbUrlNorm) {
        strippedCitations.push({
          location: `supportingOfficialSources[${src.evidenceKey}].officialUrl`,
          kind: 'OFFICIAL_URL',
          originalValue: src.officialUrl,
          reason: real.officialUrl
            ? `LLM URL did not match indexed LegalDocument.officialUrl; stripped fabricated/altered URL.`
            : 'Indexed LegalDocument has no officialUrl; stripped LLM-invented URL.',
        });
      }

      // Check identifier mismatch on source card
      if (
        src.identifier &&
        real.identifier &&
        normalizeIdentifier(src.identifier) !== normalizeIdentifier(real.identifier)
      ) {
        notes.push(
          `Replaced mismatched identifier "${src.identifier}" with indexed identifier "${real.identifier}" on ${src.evidenceKey}.`
        );
      }

      return {
        ...src,
        title: real.documentTitle,
        documentType: real.documentType,
        sourceTier: real.sourceTier,
        identifier: real.identifier,
        officialUrl: real.officialUrl, // Strictly DB-sourced or null
      };
    })
    .filter((s): s is NonNullable<typeof s> => s !== null);

  // 4. Validate reasoning items (hierarchy reclassification, quotes, identifiers, dates)
  const cleanedReasoning = answer.reasoning.map((item, idx) => {
    const { kept, stripped } = filterKeysWithAudit(item.evidenceKeys, `reasoning[${idx}]`);
    const audit = auditTextAgainstEvidence(
      `${item.point}: ${item.explanation}`,
      item.evidenceKeys,
      kept,
      stripped,
      item.basisType
    );

    let nextBasisType = item.basisType;
    if (audit.reclassifiedToGuidance) {
      nextBasisType = 'DEPARTMENTAL_GUIDANCE';
      reclassifiedCount += 1;
    }

    if (audit.issues.length > 0) {
      const finding: RegistryValidationFinding = {
        targetType: 'REASONING',
        targetId: `R${idx + 1}`,
        evidenceKeys: kept,
        issues: audit.issues,
        reclassifiedToGuidance: audit.reclassifiedToGuidance,
        details: audit.details,
      };
      findings.push(finding);
      findingsByReasoningIdx.set(idx, finding);
    }

    return {
      ...item,
      evidenceKeys: kept,
      basisType: nextBasisType,
    };
  });

  // 5. Validate amendmentItems (never let LLM invent effective dates)
  const unknownDateWarnings = [...answer.amendmentAndEffectiveDateAnalysis.unknownDateWarnings];
  const cleanedAmendments = answer.amendmentAndEffectiveDateAnalysis.amendmentItems.map(
    (item, idx) => {
      const { kept, stripped } = filterKeysWithAudit(item.evidenceKeys, `amendmentItems[${idx}]`);
      const citedItems = kept
        .map((k) => evidenceByKey.get(k))
        .filter((e): e is RetrievedEvidenceItem => Boolean(e));

      let verifiedEffectiveDate = item.effectiveDate;
      const issues: VerificationIssueFlag[] = [];
      const details: string[] = [];

      if (stripped.length > 0) {
        addIssue(issues, 'HALLUCINATED_REFERENCE');
        details.push(`Stripped unrecognized evidenceKey(s): ${stripped.join(', ')}.`);
      }

      if (item.effectiveDate) {
        const claimedDateNorm = item.effectiveDate.trim();
        const matchesMeta = citedItems.some((e) => {
          const vf = toIsoDateOnly(e.validFrom);
          const vu = toIsoDateOnly(e.validUntil);
          const pub = toIsoDateOnly(e.publicationDate);
          return vf === claimedDateNorm || vu === claimedDateNorm || pub === claimedDateNorm;
        });
        const matchesExcerpt = citedItems.some((e) =>
          (searchableByKey.get(e.evidenceKey) ?? '').includes(normalizeWhitespace(claimedDateNorm))
        );

        if (!matchesMeta && !matchesExcerpt) {
          strippedCitations.push({
            location: `amendmentItems[${idx}].effectiveDate`,
            kind: 'EFFECTIVE_DATE',
            originalValue: item.effectiveDate,
            reason:
              'Claimed effective date was not found in indexed metadata (validFrom/validUntil/publicationDate) or cited source text; reset to Unknown.',
          });
          verifiedEffectiveDate = null;
          addIssue(issues, 'TEMPORAL_MISMATCH');
          details.push(
            `Removed unverified effectiveDate "${item.effectiveDate}" (not present in source metadata or excerpt).`
          );
          const warning = `Effective date "${item.effectiveDate}" for "${item.description}" could not be verified from indexed metadata and was reset to Unknown.`;
          if (!unknownDateWarnings.includes(warning)) {
            unknownDateWarnings.push(warning);
          }
        }
      }

      if (issues.length > 0) {
        findings.push({
          targetType: 'AMENDMENT',
          targetId: `A${idx + 1}`,
          evidenceKeys: kept,
          issues,
          reclassifiedToGuidance: false,
          details,
        });
      }

      return {
        ...item,
        effectiveDate: verifiedEffectiveDate,
        evidenceKeys: kept,
      };
    }
  );

  // Ensure every unknown-date cited source is explicitly flagged as Unknown
  const dateCaveats = [...answer.applicablePeriodAndVersion.dateCaveats];
  for (const key of unknownDateEvidenceKeys) {
    const ev = evidenceByKey.get(key);
    const label = ev ? `${key} (${ev.identifier ?? ev.documentTitle})` : key;
    const msg = `${label}: validFrom/validUntil/publicationDate are Unknown in the indexed registry.`;
    if (!unknownDateWarnings.some((w) => w.includes(key) && /unknown/i.test(w))) {
      unknownDateWarnings.push(msg);
    }
    if (!dateCaveats.some((c) => c.includes(key) && /unknown/i.test(c))) {
      dateCaveats.push(msg);
    }
  }

  // 6. Validate generatedClaims
  const cleanedClaims = claims.map((claim) => {
    const { kept, stripped } = filterKeysWithAudit(
      claim.citedEvidenceKeys,
      `generatedClaims[${claim.claimId}]`
    );
    const audit = auditTextAgainstEvidence(
      claim.text,
      claim.citedEvidenceKeys,
      kept,
      stripped,
      claim.basisType
    );

    let nextBasisType = claim.basisType;
    if (audit.reclassifiedToGuidance) {
      nextBasisType = 'DEPARTMENTAL_GUIDANCE';
    }

    if (audit.issues.length > 0) {
      const finding: RegistryValidationFinding = {
        targetType: 'CLAIM',
        targetId: claim.claimId,
        evidenceKeys: kept,
        issues: audit.issues,
        reclassifiedToGuidance: audit.reclassifiedToGuidance,
        details: audit.details,
      };
      findings.push(finding);
      findingsByClaimId.set(claim.claimId, finding);

      if (audit.issues.includes('MISSING_CITATION') || (kept.length === 0 && stripped.length > 0)) {
        criticalMissingReasons.push(`Claim ${claim.claimId} lacks valid indexed evidence.`);
      }
    }

    return {
      ...claim,
      citedEvidenceKeys: kept,
      basisType: nextBasisType,
    };
  });

  if (retrievedEvidence.length > 0 && verifiedEvidence.length === 0) {
    criticalMissingReasons.push(
      'None of the retrieved evidence records could be confirmed in the MongoDB source registry.'
    );
  }

  if (strippedCitations.length > 0) {
    notes.push(
      `Registry validator stripped ${strippedCitations.length} invalid/unverified citation artifact(s).`
    );
  }
  if (reclassifiedCount > 0) {
    notes.push(
      `Reclassified ${reclassifiedCount} non-statutory reasoning item(s) from STATUTORY_TEXT to DEPARTMENTAL_GUIDANCE.`
    );
  }
  if (temporalMismatchKeys.size > 0) {
    notes.push(
      `Detected TEMPORAL_MISMATCH on ${Array.from(temporalMismatchKeys).sort().join(', ')}.`
    );
  }
  if (unknownDateEvidenceKeys.size > 0) {
    notes.push(
      `${unknownDateEvidenceKeys.size} cited source(s) have Unknown validity/publication dates; explicitly disclosed.`
    );
  }

  notes.push(
    `Deterministic registry validation checked ${verifiedEvidence.length}/${retrievedEvidence.length} evidence item(s) and ${cleanedClaims.length} claim(s).`
  );

  // Strip invalid [E99] inline bracket tags from shortAnswer
  const cleanedShortAnswer = answer.shortAnswer.replace(/\[(E\d+)\]/g, (full, key: string) => {
    if (validEvidenceKeys.has(key)) return full;
    strippedCitations.push({
      location: 'shortAnswer',
      kind: 'EVIDENCE_KEY',
      originalValue: key,
      reason: `Removed unrecognized inline citation [${key}] from short answer.`,
    });
    return '[citation removed]';
  });

  return {
    cleanedAnswer: {
      ...answer,
      shortAnswer: cleanedShortAnswer,
      relevantProvisions: cleanedProvisions,
      reasoning: cleanedReasoning,
      applicablePeriodAndVersion: {
        ...answer.applicablePeriodAndVersion,
        dateCaveats,
      },
      amendmentAndEffectiveDateAnalysis: {
        ...answer.amendmentAndEffectiveDateAnalysis,
        amendmentItems: cleanedAmendments,
        unknownDateWarnings,
      },
      supportingOfficialSources: cleanedSources,
    },
    cleanedClaims,
    verifiedEvidence,
    validEvidenceKeys,
    strippedCitations,
    findings,
    findingsByClaimId,
    findingsByReasoningIdx,
    checksPerformed,
    notes,
    unknownDateEvidenceKeys,
    temporalMismatchKeys,
    reclassifiedCount,
    criticalMissingEvidence: criticalMissingReasons.length > 0,
    criticalMissingReasons,
  };
}
