import mongoose from 'mongoose';
import type { ApplicablePeriods, LegalDocumentDoc, VerificationStatus } from '../../models/LegalDocument.js';
import {
  Provision,
  toProvisionDTO,
  type ProvisionDTO,
  type ProvisionDoc,
  type RelatedProvisionRef,
} from '../../models/Provision.js';
import {
  ProvisionVersion,
  toProvisionVersionDTO,
  type AmendmentSourceRef,
  type ProvisionVersionDTO,
  type ProvisionVersionDoc,
} from '../../models/ProvisionVersion.js';
import { AppError } from '../../utils/errors.js';
import { computeSha256 } from '../ingestion/hash.js';
import type { DocumentParseOutput, ParsedProvisionNode } from '../parsing/types.js';
import { toUtcDateOnly } from './temporalResolver.js';

export interface ParseAndPersistOptions {
  validFrom?: Date | null;
  validUntil?: Date | null;
  versionIdentifier?: string | null;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
  closePriorVersion?: boolean;
}

export interface PersistProvisionsSummary {
  documentId: string;
  parserVersion: string;
  overallConfidence: string;
  provisionsCreated: number;
  provisionsMatched: number;
  versionsCreated: number;
  unchangedSkipped: number;
  warnings: string[];
  provisions: ProvisionDTO[];
}

export function normalizeExactTextForHash(exactText: string): string {
  return exactText.replace(/\r\n/g, '\n').trim();
}

export function computeVersionContentHash(exactText: string): string {
  return computeSha256(Buffer.from(normalizeExactTextForHash(exactText), 'utf8'));
}

function subtractOneUtcDay(date: Date): Date {
  const dateStr = toUtcDateOnly(date);
  const utcMidnight = new Date(`${dateStr}T00:00:00.000Z`);
  return new Date(utcMidnight.getTime() - 24 * 60 * 60 * 1000);
}

function normalizeNullableDate(val?: Date | null): Date | null {
  if (!val) return null;
  if (!(val instanceof Date) || Number.isNaN(val.getTime())) return null;
  return val;
}

function normalizeAmendmentRef(
  doc: LegalDocumentDoc,
  override?: ParseAndPersistOptions['amendmentSourceRef']
): AmendmentSourceRef | null {
  if (override) {
    const hasAny =
      override.amendmentActOrNotification ||
      override.officialUrl ||
      override.sourceDocumentId ||
      override.effectiveDateNote;
    if (!hasAny) return null;
    return {
      amendmentActOrNotification: override.amendmentActOrNotification?.trim() || null,
      officialUrl: override.officialUrl?.trim() || doc.officialUrl || null,
      sourceDocumentId: override.sourceDocumentId
        ? new mongoose.Types.ObjectId(override.sourceDocumentId)
        : (doc._id as mongoose.Types.ObjectId),
      effectiveDateNote: override.effectiveDateNote?.trim() || null,
    };
  }

  if (doc.amendmentInfo || doc.officialUrl) {
    return {
      amendmentActOrNotification: doc.amendmentInfo ?? null,
      officialUrl: doc.officialUrl ?? null,
      sourceDocumentId: doc._id as mongoose.Types.ObjectId,
      effectiveDateNote: null,
    };
  }

  return null;
}

function mergeRelatedRefs(
  existing: RelatedProvisionRef[],
  incoming: ParsedProvisionNode['relatedProvisionRefs']
): RelatedProvisionRef[] {
  const merged = new Map<string, RelatedProvisionRef>();
  for (const ref of existing) {
    merged.set(`${ref.relationType}::${ref.targetIdentifier.toLowerCase()}`, ref);
  }
  for (const ref of incoming) {
    const key = `${ref.relationType}::${ref.targetIdentifier.toLowerCase()}`;
    if (!merged.has(key)) {
      merged.set(key, {
        targetProvisionId: null,
        targetIdentifier: ref.targetIdentifier,
        relationType: ref.relationType,
        verified: false,
        note: ref.note ?? null,
      });
    }
  }
  return Array.from(merged.values());
}

function buildVersionIdentifier(
  versionNumber: number,
  validFrom: Date | null,
  explicitLabel?: string | null,
  existingIdentifiers: Set<string> = new Set()
): string {
  let base: string;
  if (explicitLabel && explicitLabel.trim()) {
    base = explicitLabel.trim();
  } else if (validFrom) {
    base = `v${versionNumber}-wef-${toUtcDateOnly(validFrom)}`;
  } else if (versionNumber > 1) {
    base = `v${versionNumber}-unverified-date`;
  } else {
    base = 'v1';
  }

  if (!existingIdentifiers.has(base)) {
    return base;
  }
  let candidate = `${base}-v${versionNumber}`;
  let suffix = 2;
  while (existingIdentifiers.has(candidate)) {
    candidate = `${base}-v${versionNumber}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Persists parsed Provision trees and strictly append-only ProvisionVersion records.
 * NEVER overwrites existing ProvisionVersion records and NEVER invents validFrom/validUntil dates.
 */
export async function persistParsedDocumentProvisions(
  doc: LegalDocumentDoc,
  parseOutput: DocumentParseOutput,
  options: ParseAndPersistOptions = {}
): Promise<PersistProvisionsSummary> {
  // Never infer validFrom from doc.publicationDate!
  const effectiveValidFrom =
    options.validFrom !== undefined
      ? normalizeNullableDate(options.validFrom)
      : normalizeNullableDate(doc.effectiveFrom ?? doc.commencementDate ?? null);
  const effectiveValidUntil =
    options.validUntil !== undefined
      ? normalizeNullableDate(options.validUntil)
      : normalizeNullableDate(doc.effectiveUntil ?? null);

  const amendmentSourceRef = normalizeAmendmentRef(doc, options.amendmentSourceRef);

  const keyToProvision = new Map<string, ProvisionDoc>();
  const touchedProvisions: ProvisionDoc[] = [];
  const allWarnings = [...parseOutput.warnings];

  let provisionsCreated = 0;
  let provisionsMatched = 0;
  let versionsCreated = 0;
  let unchangedSkipped = 0;

  // Pass 1: Upsert Provision identity nodes in parent-first order
  for (const node of parseOutput.provisions) {
    const parentProvision = node.parentProvisionKey
      ? keyToProvision.get(node.parentProvisionKey) ??
        (await Provision.findOne({ provisionKey: node.parentProvisionKey }))
      : null;

    let provision = await Provision.findOne({ provisionKey: node.provisionKey });
    if (!provision) {
      provision = new Provision({
        provisionKey: node.provisionKey,
        actOrRulesName: node.actOrRulesName,
        documentType: node.documentType,
        sourceTier: node.sourceTier,
        provisionType: node.provisionType,
        identifier: node.identifier,
        heading: node.heading,
        hierarchyPath: node.hierarchyPath,
        parentProvisionId: parentProvision ? parentProvision._id : null,
        childProvisionIds: [],
        relatedProvisionRefs: node.relatedProvisionRefs.map((r) => ({
          targetProvisionId: null,
          targetIdentifier: r.targetIdentifier,
          relationType: r.relationType,
          verified: false,
          note: r.note ?? null,
        })),
        latestDocumentId: doc._id,
      });
      await provision.save();
      provisionsCreated += 1;
    } else {
      provisionsMatched += 1;
      provision.latestDocumentId = doc._id as mongoose.Types.ObjectId;
      if (!provision.parentProvisionId && parentProvision) {
        provision.parentProvisionId = parentProvision._id as mongoose.Types.ObjectId;
      }
      if (!provision.heading && node.heading) {
        provision.heading = node.heading;
      }
      if (provision.hierarchyPath.length === 0 && node.hierarchyPath.length > 0) {
        provision.hierarchyPath = node.hierarchyPath;
      }
      provision.relatedProvisionRefs = mergeRelatedRefs(
        provision.relatedProvisionRefs ?? [],
        node.relatedProvisionRefs
      );
      await provision.save();
    }

    if (parentProvision) {
      const alreadyChild = (parentProvision.childProvisionIds ?? []).some(
        (cid) => String(cid) === String(provision._id)
      );
      if (!alreadyChild) {
        parentProvision.childProvisionIds.push(provision._id as mongoose.Types.ObjectId);
        await parentProvision.save();
      }
    }

    keyToProvision.set(node.provisionKey, provision);
    touchedProvisions.push(provision);
  }

  // Pass 2: Link in-corpus cross-reference targetProvisionIds (keeping verified: false)
  const identifierLookup = new Map<string, mongoose.Types.ObjectId>();
  for (const prov of touchedProvisions) {
    if (prov.provisionType === 'SECTION') {
      identifierLookup.set(`section ${prov.identifier.toLowerCase()}`, prov._id as mongoose.Types.ObjectId);
    } else if (prov.provisionType === 'RULE') {
      identifierLookup.set(prov.identifier.toLowerCase(), prov._id as mongoose.Types.ObjectId);
    }
  }
  for (const prov of touchedProvisions) {
    let changed = false;
    for (const ref of prov.relatedProvisionRefs ?? []) {
      if (!ref.targetProvisionId) {
        const foundId = identifierLookup.get(ref.targetIdentifier.toLowerCase());
        if (foundId && String(foundId) !== String(prov._id)) {
          ref.targetProvisionId = foundId;
          changed = true;
        }
      }
    }
    if (changed) {
      await prov.save();
    }
  }

  // Pass 3: Strictly append-only ProvisionVersion creation
  for (const node of parseOutput.provisions) {
    const provision = keyToProvision.get(node.provisionKey);
    if (!provision) continue;

    const existingVersions = await ProvisionVersion.find({
      provisionId: provision._id,
    }).sort({ versionNumber: 1 });

    const contentHash = computeVersionContentHash(node.exactText);

    // Idempotency check 1: identical contentHash already recorded from the same sourceDocumentId
    const exactSameDocMatch = existingVersions.find(
      (v) =>
        v.contentHash === contentHash &&
        String(v.sourceDocumentId) === String(doc._id)
    );
    if (exactSameDocMatch) {
      unchangedSkipped += 1;
      continue;
    }

    // Idempotency check 2: latest version already has identical text (provision text did not change)
    const priorLatest =
      existingVersions.length > 0 ? existingVersions[existingVersions.length - 1] : null;
    if (priorLatest && priorLatest.contentHash === contentHash) {
      unchangedSkipped += 1;
      continue;
    }

    const nextVersionNumber = priorLatest ? priorLatest.versionNumber + 1 : 1;
    const existingIds = new Set(existingVersions.map((v) => v.versionIdentifier));
    const versionIdentifier = buildVersionIdentifier(
      nextVersionNumber,
      effectiveValidFrom,
      options.versionIdentifier,
      existingIds
    );

    const versionWarnings = [...node.warnings];
    let verificationStatus: VerificationStatus =
      node.confidence === 'LOW' || doc.extractionStatus === 'NEEDS_REVIEW'
        ? 'NEEDS_REVIEW'
        : 'UNVERIFIED';

    if (priorLatest && priorLatest.validUntil === null) {
      if (options.closePriorVersion === true && effectiveValidFrom !== null) {
        const priorFromStr = priorLatest.validFrom ? toUtcDateOnly(priorLatest.validFrom) : null;
        const newFromStr = toUtcDateOnly(effectiveValidFrom);
        if (!priorFromStr || priorFromStr < newFromStr) {
          priorLatest.validUntil = subtractOneUtcDay(effectiveValidFrom);
          await priorLatest.save();
        } else {
          versionWarnings.push(
            'New version validFrom is not after prior version validFrom; prior validUntil left untouched and requires manual review.'
          );
          verificationStatus = 'NEEDS_REVIEW';
        }
      } else {
        versionWarnings.push(
          'Prior version validUntil remains null (unclosed) because an explicit verified supersession boundary was not confirmed.'
        );
        verificationStatus = 'NEEDS_REVIEW';
      }
    }

    if (nextVersionNumber > 1 && effectiveValidFrom === null) {
      versionWarnings.push(
        'Amended/subsequent version created with validFrom: null. Point-in-time resolution will remain UNRESOLVED until verified.'
      );
      verificationStatus = 'NEEDS_REVIEW';
    }

    const version = new ProvisionVersion({
      provisionId: provision._id,
      versionNumber: nextVersionNumber,
      versionIdentifier,
      exactText: node.exactText,
      contentHash,
      validFrom: effectiveValidFrom,
      validUntil: effectiveValidUntil,
      applicablePeriods: {
        financialYears: [...(doc.applicablePeriods?.financialYears ?? [])],
        assessmentYears: [...(doc.applicablePeriods?.assessmentYears ?? [])],
        taxYears: [...(doc.applicablePeriods?.taxYears ?? [])],
      },
      amendmentSourceRef,
      sourceDocumentId: doc._id,
      pageRange: node.pageRange,
      verificationStatus,
      parserMetadata: {
        parserVersion: parseOutput.parserVersion,
        confidence: node.confidence,
        warnings: versionWarnings,
        manuallyEdited: false,
      },
    });
    await version.save();
    versionsCreated += 1;
  }

  return {
    documentId: doc.id ?? String(doc._id),
    parserVersion: parseOutput.parserVersion,
    overallConfidence: parseOutput.overallConfidence,
    provisionsCreated,
    provisionsMatched,
    versionsCreated,
    unchangedSkipped,
    warnings: Array.from(new Set(allWarnings)),
    provisions: touchedProvisions.map(toProvisionDTO),
  };
}

export interface CreateManualVersionInput {
  exactText: string;
  sourceDocumentId: string;
  versionIdentifier?: string | null;
  validFrom?: Date | null;
  validUntil?: Date | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
  closePriorVersion?: boolean;
  verificationStatus?: VerificationStatus;
}

/**
 * Append-only creation of a new historical/amended ProvisionVersion.
 * Never overwrites prior versions.
 */
export async function createManualProvisionVersion(
  provision: ProvisionDoc,
  sourceDoc: LegalDocumentDoc,
  input: CreateManualVersionInput
): Promise<ProvisionVersionDTO> {
  const existingVersions = await ProvisionVersion.find({
    provisionId: provision._id,
  }).sort({ versionNumber: 1 });

  const contentHash = computeVersionContentHash(input.exactText);
  const nextVersionNumber =
    existingVersions.length > 0
      ? Math.max(...existingVersions.map((v) => v.versionNumber)) + 1
      : 1;

  const validFrom = normalizeNullableDate(input.validFrom ?? null);
  const validUntil = normalizeNullableDate(input.validUntil ?? null);

  const duplicate = existingVersions.find(
    (v) =>
      v.contentHash === contentHash &&
      String(v.sourceDocumentId) === String(sourceDoc._id)
  );
  if (duplicate) {
    throw new AppError(
      409,
      'DUPLICATE_VERSION',
      'An identical version with the same content hash and source document already exists.'
    );
  }

  const priorLatest =
    existingVersions.length > 0 ? existingVersions[existingVersions.length - 1] : null;
  const warnings: string[] = [];
  let verificationStatus: VerificationStatus = input.verificationStatus ?? 'UNVERIFIED';

  if (priorLatest && priorLatest.validUntil === null) {
    if (input.closePriorVersion === true && validFrom !== null) {
      const priorFromStr = priorLatest.validFrom ? toUtcDateOnly(priorLatest.validFrom) : null;
      const newFromStr = toUtcDateOnly(validFrom);
      if (!priorFromStr || priorFromStr < newFromStr) {
        priorLatest.validUntil = subtractOneUtcDay(validFrom);
        await priorLatest.save();
      } else {
        warnings.push(
          'New validFrom is not after prior version validFrom; prior validUntil left untouched.'
        );
        verificationStatus = 'NEEDS_REVIEW';
      }
    } else {
      warnings.push(
        'Prior version validUntil remains null; verify historical validity boundary.'
      );
      if (verificationStatus === 'UNVERIFIED') {
        verificationStatus = 'NEEDS_REVIEW';
      }
    }
  }

  const existingIds = new Set(existingVersions.map((v) => v.versionIdentifier));
  const versionIdentifier = buildVersionIdentifier(
    nextVersionNumber,
    validFrom,
    input.versionIdentifier,
    existingIds
  );

  const version = new ProvisionVersion({
    provisionId: provision._id,
    versionNumber: nextVersionNumber,
    versionIdentifier,
    exactText: input.exactText,
    contentHash,
    validFrom,
    validUntil,
    applicablePeriods: {
      financialYears: [...(input.applicablePeriods?.financialYears ?? [])],
      assessmentYears: [...(input.applicablePeriods?.assessmentYears ?? [])],
      taxYears: [...(input.applicablePeriods?.taxYears ?? [])],
    },
    amendmentSourceRef: normalizeAmendmentRef(sourceDoc, input.amendmentSourceRef),
    sourceDocumentId: sourceDoc._id,
    pageRange: null,
    verificationStatus,
    parserMetadata: {
      parserVersion: 'manual-entry',
      confidence: 'HIGH',
      warnings,
      manuallyEdited: true,
    },
  });

  await version.save();
  provision.latestDocumentId = sourceDoc._id as mongoose.Types.ObjectId;
  await provision.save();

  return toProvisionVersionDTO(version);
}

export interface UpdateVersionMetadataInput {
  exactText?: string;
  versionIdentifier?: string;
  validFrom?: Date | null;
  validUntil?: Date | null;
  applicablePeriods?: ApplicablePeriods;
  amendmentSourceRef?: {
    amendmentActOrNotification?: string | null;
    officialUrl?: string | null;
    sourceDocumentId?: string | null;
    effectiveDateNote?: string | null;
  } | null;
  verificationStatus?: VerificationStatus;
  warnings?: string[];
}

/**
 * Controlled correction of extraction typos, validity dates, or verification status on an existing ProvisionVersion.
 * Marks parserMetadata.manuallyEdited = true while preserving sourceDocumentId provenance.
 */
export async function updateProvisionVersionMetadata(
  version: ProvisionVersionDoc,
  input: UpdateVersionMetadataInput
): Promise<ProvisionVersionDTO> {
  if (input.exactText !== undefined) {
    version.exactText = input.exactText;
    version.contentHash = computeVersionContentHash(input.exactText);
  }
  if (input.versionIdentifier !== undefined) {
    version.versionIdentifier = input.versionIdentifier.trim();
  }
  if (input.validFrom !== undefined) {
    version.validFrom = normalizeNullableDate(input.validFrom);
  }
  if (input.validUntil !== undefined) {
    version.validUntil = normalizeNullableDate(input.validUntil);
  }
  if (input.applicablePeriods !== undefined) {
    version.applicablePeriods = {
      financialYears: [...(input.applicablePeriods.financialYears ?? [])],
      assessmentYears: [...(input.applicablePeriods.assessmentYears ?? [])],
      taxYears: [...(input.applicablePeriods.taxYears ?? [])],
    };
  }
  if (input.amendmentSourceRef !== undefined) {
    if (input.amendmentSourceRef === null) {
      version.amendmentSourceRef = null;
    } else {
      version.amendmentSourceRef = {
        amendmentActOrNotification:
          input.amendmentSourceRef.amendmentActOrNotification?.trim() || null,
        officialUrl: input.amendmentSourceRef.officialUrl?.trim() || null,
        sourceDocumentId: input.amendmentSourceRef.sourceDocumentId
          ? new mongoose.Types.ObjectId(input.amendmentSourceRef.sourceDocumentId)
          : (version.amendmentSourceRef?.sourceDocumentId ?? null),
        effectiveDateNote: input.amendmentSourceRef.effectiveDateNote?.trim() || null,
      };
    }
  }
  if (input.verificationStatus !== undefined) {
    version.verificationStatus = input.verificationStatus;
  }
  if (input.warnings !== undefined) {
    version.parserMetadata.warnings = input.warnings;
  }

  version.parserMetadata.manuallyEdited = true;
  await version.save();
  return toProvisionVersionDTO(version);
}
