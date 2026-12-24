import { AlertTriangle, CalendarClock, Scale } from 'lucide-react';
import type { TemporalEvidenceStatus, TemporalResolution } from '../types/research';

function EvidenceStatusBadge({ status }: { status: TemporalEvidenceStatus }) {
  if (status === 'UNRESOLVED') {
    return (
      <span className="inline-flex items-center rounded border border-[#FCA5A5] bg-[#FEF2F2] px-2 py-0.5 font-mono text-[11px] text-[#991B1B]">
        Unresolved
      </span>
    );
  }
  if (status === 'RESOLVED_FROM_CORPUS') {
    return (
      <span className="inline-flex items-center rounded border border-[#18181B]/30 bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] font-medium text-[#09090B]">
        Corpus-Matched
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#EAB308]/40 bg-[#FEFCE8] px-2 py-0.5 font-mono text-[11px] text-[#854D0E]">
      Candidate with Caveats
    </span>
  );
}

export function TemporalApplicabilityCard({
  temporal,
}: {
  temporal: TemporalResolution;
}) {
  return (
    <section
      aria-labelledby="applicable-law-heading"
      className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          <h2 id="applicable-law-heading" className="text-sm font-semibold text-[#09090B]">
            Temporal Applicability &amp; Law Identification
          </h2>
        </div>
        <EvidenceStatusBadge status={temporal.evidenceStatus} />
      </div>

      {/* Plain-language reasoning */}
      <p className="mt-3 text-[13px] leading-[1.65] text-[#09090B]">{temporal.explanation}</p>

      {/* Supplied vs Inferred Periods */}
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
            Supplied Dates / Periods
          </h3>
          {temporal.suppliedDatesAndPeriods.length === 0 ? (
            <p className="mt-1.5 text-xs text-[#71717A]">None supplied.</p>
          ) : (
            <ul className="mt-1.5 space-y-1 text-xs">
              {temporal.suppliedDatesAndPeriods.map((entry) => (
                <li key={entry.field} className="flex items-center justify-between gap-2">
                  <span className="text-[#52525B]">{entry.label}</span>
                  <span className="font-mono text-[#09090B]">{entry.value}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#854D0E]">
            Inferred Periods (Tagged)
          </h3>
          {temporal.inferredPeriods.length === 0 ? (
            <p className="mt-1.5 text-xs text-[#854D0E]/80">No periods inferred.</p>
          ) : (
            <ul className="mt-1.5 space-y-1 text-xs text-[#854D0E]">
              {temporal.inferredPeriods.map((entry) => (
                <li key={`${entry.field}-${entry.value}`} className="flex flex-wrap items-baseline justify-between gap-1">
                  <span className="font-mono font-medium">
                    {entry.field}: {entry.value}
                  </span>
                  <span className="text-[11px] opacity-90">from {entry.inferredFrom}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Candidate Legislation */}
      {temporal.candidateLegislation.length > 0 && (
        <div className="mt-4">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
            <Scale className="h-3.5 w-3.5" aria-hidden="true" />
            Candidate Legislation (1961 Act vs 2025 Act &amp; Rules)
          </h3>
          <ul className="mt-2 space-y-2">
            {temporal.candidateLegislation.map((leg, idx) => (
              <li
                key={`${leg.actOrRulesName}-${idx}`}
                className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#09090B]">{leg.actOrRulesName}</span>
                  <span
                    className={[
                      'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                      leg.role === 'PRIMARY_CANDIDATE'
                        ? 'border-[#18181B]/25 bg-[#18181B] text-[#FFFFFF]'
                        : leg.role === 'SECONDARY_TRANSITIONAL'
                          ? 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]'
                          : 'border-[#E4E4E7] bg-[#F4F4F5] text-[#52525B]',
                    ].join(' ')}
                  >
                    {leg.role}
                  </span>
                </div>
                <p className="mt-1 leading-relaxed text-[#52525B]">{leg.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Transitional / Savings Checks */}
      {temporal.transitionalOrSavingsChecks.length > 0 && (
        <div className="mt-4 rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] p-3.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#854D0E]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Transitional &amp; Savings Provision Checks</span>
          </div>
          <ul className="mt-2 space-y-2 text-xs text-[#854D0E]">
            {temporal.transitionalOrSavingsChecks.map((check, idx) => (
              <li key={idx}>
                <p className="font-medium">{check.topic}</p>
                <p className="mt-0.5 leading-snug opacity-90">{check.reason}</p>
                <p className="mt-0.5 font-mono text-[11px] opacity-80">
                  Corpus matches: {check.corpusMatches.length}
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Matched Corpus Provision Versions */}
      {temporal.candidateProvisionVersions.length > 0 && (
        <div className="mt-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
            Corpus Provision Versions Checked
          </h3>
          <ul className="mt-2 space-y-1.5 text-xs">
            {temporal.candidateProvisionVersions.map((ver) => (
              <li
                key={ver.provisionKey}
                className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-medium text-[#09090B]">
                    {ver.actOrRulesName} · {ver.identifier}
                  </span>
                  <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                    {ver.resolutionStatus}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#52525B]">{ver.reason}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Amendment / Commencement Notes */}
      {temporal.relevantAmendmentDatesFound.length > 0 && (
        <div className="mt-4 border-t border-[#E4E4E7] pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
            Commencement &amp; Amendment Notes
          </h3>
          <ul className="mt-1.5 space-y-1 text-xs text-[#52525B]">
            {temporal.relevantAmendmentDatesFound.map((note, idx) => (
              <li key={idx}>
                {note.effectiveDate && (
                  <span className="mr-1.5 font-mono text-[#09090B]">[{note.effectiveDate}]</span>
                )}
                {note.amendmentSource && (
                  <span className="mr-1.5 font-medium text-[#09090B]">{note.amendmentSource}:</span>
                )}
                <span>{note.note}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
