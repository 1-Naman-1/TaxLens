import type { ProvisionVersionDTO } from '../../models/ProvisionVersion.js';

export type TemporalResolutionStatus = 'RESOLVED' | 'UNRESOLVED' | 'AMBIGUOUS';

export interface TemporalResolutionResult {
  status: TemporalResolutionStatus;
  targetDate: string;
  resolvedVersion: ProvisionVersionDTO | null;
  candidateVersions: ProvisionVersionDTO[];
  reason: string;
  warnings: string[];
}

export function toUtcDateOnly(input: Date | string): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid target date.');
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Pure, deterministic point-in-time resolver for ProvisionVersion records.
 * Never guesses or falls back to the latest version when effective dates are null,
 * overlapping, or missing for the target date.
 */
export function resolveProvisionVersionForDate(
  versions: ProvisionVersionDTO[],
  targetDateInput: Date | string
): TemporalResolutionResult {
  const targetDate = toUtcDateOnly(targetDateInput);
  const warnings: string[] = [];

  if (versions.length === 0) {
    return {
      status: 'UNRESOLVED',
      targetDate,
      resolvedVersion: null,
      candidateVersions: [],
      reason: 'No historical versions are recorded for this provision.',
      warnings,
    };
  }

  const ordered = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
  const undatedVersions = ordered.filter((v) => v.validFrom === null);
  const datedMatches = ordered.filter((v) => {
    if (v.validFrom === null) return false;
    const fromStr = toUtcDateOnly(v.validFrom);
    if (targetDate < fromStr) return false;
    if (v.validUntil !== null) {
      const untilStr = toUtcDateOnly(v.validUntil);
      if (targetDate > untilStr) return false;
    }
    return true;
  });

  if (datedMatches.length > 1) {
    return {
      status: 'AMBIGUOUS',
      targetDate,
      resolvedVersion: null,
      candidateVersions: datedMatches,
      reason:
        'Multiple provision versions have overlapping [validFrom, validUntil] windows covering the requested date.',
      warnings: [
        'Inspect candidate versions and verify exact effective-from / effective-until boundaries before relying on any version.',
      ],
    };
  }

  if (datedMatches.length === 1) {
    const matched = datedMatches[0]!;

    // If the matching version is open-ended (validUntil === null) and there are other versions
    // with unknown validFrom dates, we cannot safely assume the open-ended version still applied.
    if (matched.validUntil === null && undatedVersions.length > 0) {
      return {
        status: 'UNRESOLVED',
        targetDate,
        resolvedVersion: null,
        candidateVersions: [matched, ...undatedVersions],
        reason:
          'A version matches validFrom with open validUntil (null), but sibling version(s) have unknown validFrom dates (null). Cannot determine supersession without guessing.',
        warnings: [
          'Verify effective dates on unverified version(s) or set an explicit validUntil on the earlier version.',
        ],
      };
    }

    if (matched.verificationStatus !== 'VERIFIED') {
      warnings.push(
        `Matched version ${matched.versionIdentifier} has verificationStatus "${matched.verificationStatus}" and requires CA review.`
      );
    }
    if (matched.validUntil === null) {
      warnings.push(
        `Matched version ${matched.versionIdentifier} has validUntil: null (open-ended or end date not yet recorded).`
      );
    }

    return {
      status: 'RESOLVED',
      targetDate,
      resolvedVersion: matched,
      candidateVersions: [matched],
      reason: `Matched version ${matched.versionIdentifier} (v${matched.versionNumber}) whose validity window covers ${targetDate}.`,
      warnings,
    };
  }

  if (undatedVersions.length > 0) {
    return {
      status: 'UNRESOLVED',
      targetDate,
      resolvedVersion: null,
      candidateVersions: undatedVersions,
      reason:
        'Available provision version(s) have unknown effective-from dates (validFrom is null). Point-in-time applicability cannot be established without guessing.',
      warnings: [
        'Record verified validFrom/validUntil dates from official Gazette/Finance Act commencement notifications.',
      ],
    };
  }

  return {
    status: 'UNRESOLVED',
    targetDate,
    resolvedVersion: null,
    candidateVersions: ordered,
    reason: `No ingested provision version has a validity window covering ${targetDate}. Earlier or transitional versions may not be ingested yet.`,
    warnings: [
      'Check if an earlier pre-amendment version or transitional rule needs to be ingested.',
    ],
  };
}
