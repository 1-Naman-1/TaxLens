import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { downloadResearchReportPdf } from '../api/research';
import type {
  ClaimAuditItem,
  ReasoningBasisType,
  ResearchResultDTO,
  RetrievedEvidenceItem,
  VerificationOverallStatus,
} from '../types/research';

interface ResearchAnswerViewProps {
  result: ResearchResultDTO;
  sessionId?: string;
  selectedEvidenceKey: string | null;
  onSelectEvidenceKey: (evidenceKey: string) => void;
}

const BASIS_LABELS: Record<ReasoningBasisType, string> = {
  STATUTORY_TEXT: 'Statutory Source Text',
  DEPARTMENTAL_GUIDANCE: 'Departmental Guidance (Non-Statutory)',
  AI_INTERPRETATION: 'AI Interpretation',
  USER_FACT_ASSUMPTION: 'Assumption / Unresolved Question',
  UNRESOLVED_QUESTION: 'Assumption / Unresolved Question',
};

const OVERALL_STATUS_CONFIG: Record<
  VerificationOverallStatus,
  { label: string; containerClass: string; badgeClass: string; textClass: string }
> = {
  EVIDENCE_CHECKS_PASSED: {
    label: 'Evidence Checks Passed',
    containerClass: 'border-[#18181B]/25 bg-[#FFFFFF]',
    badgeClass: 'border-[#18181B] bg-[#18181B] text-[#FFFFFF]',
    textClass: 'text-[#09090B]',
  },
  PASSED_WITH_CAVEATS: {
    label: 'Passed with Caveats',
    containerClass: 'border-[#EAB308]/40 bg-[#FEFCE8]',
    badgeClass: 'border-[#EAB308]/50 bg-[#FFFFFF] text-[#854D0E]',
    textClass: 'text-[#854D0E]',
  },
  INSUFFICIENT_EVIDENCE: {
    label: 'Insufficient Evidence — Abstained',
    containerClass: 'border-[#EAB308]/40 bg-[#FEFCE8]',
    badgeClass: 'border-[#EAB308]/50 bg-[#FFFFFF] text-[#854D0E]',
    textClass: 'text-[#854D0E]',
  },
  FAILED_VERIFICATION: {
    label: 'Verification Failed',
    containerClass: 'border-[#FCA5A5] bg-[#FEF2F2]',
    badgeClass: 'border-[#FCA5A5] bg-[#FFFFFF] text-[#991B1B]',
    textClass: 'text-[#991B1B]',
  },
};

function getReasoningContainerClass(basisType: ReasoningBasisType): string {
  switch (basisType) {
    case 'STATUTORY_TEXT':
      return 'border-[#E4E4E7] border-l-[3px] border-l-[#18181B] bg-[#FFFFFF]';
    case 'DEPARTMENTAL_GUIDANCE':
      return 'border-[#D4D4D8] border-l-[3px] border-l-[#52525B] bg-[#F4F4F5]';
    case 'AI_INTERPRETATION':
      return 'border-[#EAB308]/35 border-l-[3px] border-l-[#EAB308] bg-[#FEFCE8]/60';
    case 'USER_FACT_ASSUMPTION':
    case 'UNRESOLVED_QUESTION':
      return 'border-dashed border-[#D4D4D8] border-l-[3px] border-l-[#71717A] bg-[#FAFAFA]';
  }
}

function BasisBadge({ basisType }: { basisType: ReasoningBasisType }) {
  const classes =
    basisType === 'STATUTORY_TEXT'
      ? 'border-[#18181B]/30 bg-[#18181B] text-[#FFFFFF]'
      : basisType === 'DEPARTMENTAL_GUIDANCE'
        ? 'border-[#D4D4D8] bg-[#FFFFFF] text-[#09090B]'
        : basisType === 'AI_INTERPRETATION'
          ? 'border-[#EAB308]/45 bg-[#FEFCE8] text-[#854D0E]'
          : 'border-dashed border-[#A1A1AA] bg-[#FAFAFA] text-[#52525B]';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] ${classes}`}>
      {BASIS_LABELS[basisType]}
    </span>
  );
}

function AuditStatusBadge({ status }: { status: ClaimAuditItem['supportStatus'] }) {
  const cls =
    status === 'SUPPORTED'
      ? 'border-[#18181B]/30 bg-[#FFFFFF] text-[#09090B]'
      : status === 'PARTIALLY_SUPPORTED'
        ? 'border-[#EAB308]/45 bg-[#FEFCE8] text-[#854D0E]'
        : 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] ${cls}`}>
      {status}
    </span>
  );
}

function EvidenceChip({
  evidenceKey,
  active,
  onClick,
}: {
  evidenceKey: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
        active
          ? 'border-[#18181B] bg-[#18181B] text-[#FFFFFF]'
          : 'border-[#D4D4D8] bg-[#F4F4F5] text-[#09090B] hover:border-[#18181B]',
      ].join(' ')}
    >
      [{evidenceKey}]
    </button>
  );
}

function TierBadge({ tier, documentType }: { tier: number; documentType: string }) {
  const isPrimary = tier <= 2;
  const label =
    tier === 1
      ? 'Statute'
      : tier === 2
        ? 'Rules'
        : tier === 3
          ? 'Circular / Notification'
          : tier === 4
            ? 'Forms / Guidance'
            : tier === 5
              ? 'FAQ / Explanatory'
              : documentType;

  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px]',
        isPrimary
          ? 'border-[#18181B]/25 bg-[#18181B] text-[#FFFFFF]'
          : 'border-[#E4E4E7] bg-[#F4F4F5] text-[#52525B]',
      ].join(' ')}
    >
      <span>T{tier}</span>
      <span className={isPrimary ? 'text-zinc-300' : 'text-[#71717A]'}>·</span>
      <span className="font-sans">{label}</span>
    </span>
  );
}

function renderShortAnswerWithCitations(
  text: string,
  validKeys: Set<string>,
  selectedKey: string | null,
  onSelect: (key: string) => void
) {
  const parts = text.split(/(\[E\d+\])/g);
  return parts.map((part, idx) => {
    const match = /^\[(E\d+)\]$/.exec(part);
    if (match && match[1] && validKeys.has(match[1])) {
      const key = match[1];
      return (
        <span key={`${key}-${idx}`} className="mx-0.5 inline-block align-baseline">
          <EvidenceChip
            evidenceKey={key}
            active={selectedKey === key}
            onClick={() => onSelect(key)}
          />
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function ResearchAnswerView({
  result,
  sessionId,
  selectedEvidenceKey,
  onSelectEvidenceKey,
}: ResearchAnswerViewProps) {
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const handleExportPdf = async () => {
    const targetSessionId = sessionId ?? result.sessionId;
    if (!targetSessionId) return;
    setExportingPdf(true);
    setExportError(null);
    try {
      await downloadResearchReportPdf(targetSessionId, result.id);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setExportingPdf(false);
    }
  };

  const ans = result.structuredAnswer;
  const evidenceByKey = new Map<string, RetrievedEvidenceItem>(
    result.retrievedEvidence.map((e) => [e.evidenceKey, e])
  );
  const validKeys = new Set(evidenceByKey.keys());
  const isInsufficient = result.status === 'INSUFFICIENT_EVIDENCE';
  const isFailed = result.status === 'FAILED';

  const vr = result.verificationResults;
  const overallStatus: VerificationOverallStatus =
    vr.overallStatus ??
    (isFailed
      ? 'FAILED_VERIFICATION'
      : isInsufficient
        ? 'INSUFFICIENT_EVIDENCE'
        : 'PASSED_WITH_CAVEATS');
  const statusUi = OVERALL_STATUS_CONFIG[overallStatus];
  const metrics = vr.metrics;
  const strippedCitations = vr.strippedCitations ?? [];
  const claimAudits = vr.claimAudits ?? [];
  const checksPerformed = vr.checksPerformed ?? [];

  return (
    <div className="space-y-4">
      {/* Run metadata strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-3.5 py-2 text-[11px] text-[#52525B]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono font-semibold text-[#09090B]">
            Run #{result.runNumber}
          </span>
          <span
            className={[
              'rounded border px-1.5 py-0.5 font-mono text-[10px]',
              isFailed
                ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                : isInsufficient
                  ? 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]'
                  : 'border-[#D4D4D8] bg-[#FFFFFF] text-[#09090B]',
            ].join(' ')}
          >
            {result.status}
          </span>
          <span className="font-mono text-[#71717A]">
            {result.retrievedEvidence.length} evidence · {result.executionMeta.retrievalAttempts} retrieval attempt
            {result.executionMeta.retrievalAttempts === 1 ? '' : 's'} · {result.executionMeta.durationMs}ms
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-[#71717A]">
            {vr.stage}
          </span>
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={exportingPdf}
            className="inline-flex items-center gap-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 disabled:opacity-60"
          >
            {exportingPdf ? (
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="h-3 w-3" aria-hidden="true" />
            )}
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
        >
          {exportError}
        </div>
      )}

      {/* Honest Verification Status Banner & Expandable Audit (NO misleading green verified badge) */}
      <section
        aria-label="Verification status and audit"
        className={`rounded-lg border p-4 ${statusUi.containerClass}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            {overallStatus === 'EVIDENCE_CHECKS_PASSED' ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#09090B]" aria-hidden="true" />
            ) : (
              <ShieldAlert className={`mt-0.5 h-4 w-4 shrink-0 ${statusUi.textClass}`} aria-hidden="true" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${statusUi.badgeClass}`}>
                  {statusUi.label}
                </span>
                {metrics && (
                  <span className="font-mono text-[11px] text-[#52525B]">
                    {metrics.supportedCount} supported · {metrics.partiallySupportedCount} partial ·{' '}
                    {metrics.removedCount} removed · {metrics.strippedInvalidCitations} citation
                    {metrics.strippedInvalidCitations === 1 ? '' : 's'} stripped ·{' '}
                    {metrics.conflictsDetected} conflict
                    {metrics.conflictsDetected === 1 ? '' : 's'}
                  </span>
                )}
              </div>
              <p className={`mt-1 text-[11px] leading-snug ${statusUi.textClass}`}>
                Reflects automated registry, hierarchy, quote, date, certainty, and claim-support checks — not legal certification. Always inspect the official source before relying on any conclusion.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAuditExpanded((prev) => !prev)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            {auditExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Verification Audit</span>
          </button>
        </div>

        {strippedCitations.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#E4E4E7]/80 pt-2.5 text-[11px]">
            <span className="font-semibold text-[#991B1B]">Removed invalid citations:</span>
            {strippedCitations.slice(0, 6).map((sc, i) => (
              <span
                key={`${sc.originalValue}-${i}`}
                title={sc.reason}
                className="inline-flex cursor-not-allowed items-center rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[10px] text-[#991B1B] line-through"
              >
                {sc.originalValue}
              </span>
            ))}
            {strippedCitations.length > 6 && (
              <span className="font-mono text-[10px] text-[#71717A]">
                +{strippedCitations.length - 6} more in audit
              </span>
            )}
          </div>
        )}

        {auditExpanded && (
          <div className="mt-3 space-y-3 border-t border-[#E4E4E7] pt-3 text-xs">
            {checksPerformed.length > 0 && (
              <div>
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#52525B]">
                  Checks Performed ({checksPerformed.length})
                </h3>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {checksPerformed.map((chk) => (
                    <span
                      key={chk}
                      className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]"
                    >
                      {chk}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {strippedCitations.length > 0 && (
              <div>
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#991B1B]">
                  Stripped / Invalidated Citations ({strippedCitations.length})
                </h3>
                <ul className="mt-1.5 space-y-1.5">
                  {strippedCitations.map((sc, idx) => (
                    <li
                      key={`${sc.location}-${idx}`}
                      className="rounded border border-[#FCA5A5]/70 bg-[#FFFFFF] px-2.5 py-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[10px] text-[#991B1B] line-through">
                          {sc.originalValue}
                        </span>
                        <span className="font-mono text-[10px] text-[#71717A]">
                          {sc.kind} · {sc.location}
                        </span>
                      </div>
                      <p className="mt-1 text-[#52525B]">{sc.reason}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {claimAudits.length > 0 && (
              <div>
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#52525B]">
                  Claim-by-Claim Audit ({claimAudits.length})
                </h3>
                <ul className="mt-1.5 space-y-2">
                  {claimAudits.map((audit) => (
                    <li
                      key={audit.claimId}
                      className={[
                        'rounded border p-2.5 text-[11px]',
                        audit.actionTaken === 'REMOVED'
                          ? 'border-[#FCA5A5]/80 bg-[#FEF2F2]/60'
                          : 'border-[#E4E4E7] bg-[#FFFFFF]',
                      ].join(' ')}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#09090B]">
                            {audit.claimId}
                          </span>
                          <AuditStatusBadge status={audit.supportStatus} />
                          <span className="rounded border border-[#D4D4D8] bg-[#FAFAFA] px-1.5 py-0.5 font-mono text-[9px] text-[#52525B]">
                            {audit.claimCategory}
                          </span>
                        </div>
                        <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[9px] font-medium text-[#09090B]">
                          {audit.actionTaken}
                        </span>
                      </div>
                      <p
                        className={[
                          'mt-1.5 text-[#09090B]',
                          audit.actionTaken === 'REMOVED' ? 'line-through opacity-80' : '',
                        ].join(' ')}
                      >
                        {audit.claimText}
                      </p>
                      {audit.issues.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {audit.issues.map((iss) => (
                            <span
                              key={iss}
                              className="rounded border border-[#EAB308]/40 bg-[#FEFCE8] px-1.5 py-0.5 font-mono text-[9px] text-[#854D0E]"
                            >
                              {iss}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="mt-1 text-[#52525B]">{audit.rationale}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {vr.notes.length > 0 && (
              <div>
                <h3 className="text-[10px] font-semibold uppercase tracking-wider text-[#52525B]">
                  Audit Notes
                </h3>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-[#52525B]">
                  {vr.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 1. Conclusion (Short Answer) */}
      <section
        aria-labelledby="answer-conclusion-heading"
        className={[
          'rounded-lg border p-5',
          isFailed
            ? 'border-[#FCA5A5] bg-[#FEF2F2]'
            : isInsufficient
              ? 'border-[#EAB308]/40 bg-[#FEFCE8]'
              : 'border-[#E4E4E7] bg-[#FFFFFF]',
        ].join(' ')}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7]/80 pb-2.5">
          <div className="flex items-center gap-2">
            {isInsufficient || isFailed ? (
              <AlertTriangle
                className={`h-4 w-4 ${isFailed ? 'text-[#991B1B]' : 'text-[#854D0E]'}`}
                aria-hidden="true"
              />
            ) : (
              <FileText className="h-4 w-4 text-[#52525B]" aria-hidden="true" />
            )}
            <h2
              id="answer-conclusion-heading"
              className={[
                'text-sm font-semibold',
                isFailed
                  ? 'text-[#991B1B]'
                  : isInsufficient
                    ? 'text-[#854D0E]'
                    : 'text-[#09090B]',
              ].join(' ')}
            >
              {isInsufficient
                ? 'Insufficient Evidence — Abstention'
                : isFailed
                  ? 'Workflow Error'
                  : 'Conclusion (Short Answer)'}
            </h2>
          </div>
          <span className="font-mono text-[10px] text-[#71717A]">FR-09 · §1</span>
        </div>

        <p
          className={[
            'mt-3 max-w-[70ch] text-[14px] leading-[1.65]',
            isFailed
              ? 'text-[#991B1B]'
              : isInsufficient
                ? 'text-[#854D0E]'
                : 'text-[#09090B]',
          ].join(' ')}
        >
          {renderShortAnswerWithCitations(
            ans.shortAnswer,
            validKeys,
            selectedEvidenceKey,
            onSelectEvidenceKey
          )}
        </p>

        {result.executionMeta.degradedWarnings.length > 0 && (
          <div className="mt-3 rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-3 py-2 text-[11px] text-[#854D0E]">
            <p className="font-semibold">Retrieval / Execution Notes</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {result.executionMeta.degradedWarnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 2. Applicable Law & Period */}
      <section
        aria-labelledby="answer-law-heading"
        className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7] pb-2.5">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-[#52525B]" aria-hidden="true" />
            <h2 id="answer-law-heading" className="text-sm font-semibold text-[#09090B]">
              Applicable Law &amp; Period
            </h2>
          </div>
          <span className="font-mono text-[10px] text-[#71717A]">FR-09 · §§4, 5, 7, 8</span>
        </div>

        {ans.potentiallyApplicableLegislation.length > 0 && (
          <div className="mt-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
              Candidate Acts &amp; Rules
            </h3>
            <ul className="mt-2 space-y-2">
              {ans.potentiallyApplicableLegislation.map((item, idx) => (
                <li
                  key={`${item.actOrRulesName}-${idx}`}
                  className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#09090B]">{item.actOrRulesName}</span>
                    <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                      {item.role}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed text-[#52525B]">{item.rationale}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {ans.relevantProvisions.length > 0 && (
          <div className="mt-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
              Relevant Provisions
            </h3>
            <ul className="mt-2 divide-y divide-[#E4E4E7] rounded-md border border-[#E4E4E7]">
              {ans.relevantProvisions.map((prov, idx) => (
                <li
                  key={`${prov.identifier}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[#09090B]">{prov.identifier}</span>
                    {prov.heading && <span className="ml-1.5 text-[#52525B]">— {prov.heading}</span>}
                    <p className="text-[11px] text-[#71717A]">{prov.actOrRulesName}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TierBadge tier={prov.sourceTier} documentType="STATUTE" />
                    {prov.evidenceKeys.map((k) => (
                      <EvidenceChip
                        key={k}
                        evidenceKey={k}
                        active={selectedEvidenceKey === k}
                        onClick={() => onSelectEvidenceKey(k)}
                      />
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Applicable Period &amp; Version</span>
            </div>
            <p className="mt-1.5 leading-relaxed text-[#09090B]">
              {ans.applicablePeriodAndVersion.periodSummary}
            </p>
            <p className="mt-1 leading-relaxed text-[#52525B]">
              {ans.applicablePeriodAndVersion.versionSummary}
            </p>
            {ans.applicablePeriodAndVersion.dateCaveats.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-[#854D0E]">
                {ans.applicablePeriodAndVersion.dateCaveats.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
              Amendment &amp; Effective-Date Analysis
            </h3>
            <p className="mt-1.5 leading-relaxed text-[#09090B]">
              {ans.amendmentAndEffectiveDateAnalysis.summary}
            </p>
            {ans.amendmentAndEffectiveDateAnalysis.amendmentItems.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {ans.amendmentAndEffectiveDateAnalysis.amendmentItems.map((item, idx) => (
                  <li key={idx} className="text-[11px] text-[#52525B]">
                    <span className="font-mono text-[#09090B]">
                      [{item.effectiveDate ?? 'Unknown date'}]
                    </span>{' '}
                    <span>{item.description}</span>{' '}
                    {item.evidenceKeys.map((k) => (
                      <span key={k} className="ml-1 inline-block">
                        <EvidenceChip
                          evidenceKey={k}
                          active={selectedEvidenceKey === k}
                          onClick={() => onSelectEvidenceKey(k)}
                        />
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {ans.amendmentAndEffectiveDateAnalysis.unknownDateWarnings.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-[#854D0E]">
                {ans.amendmentAndEffectiveDateAnalysis.unknownDateWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* 3. Reasoning with 4-Way Epistemic Separation (FR-08) */}
      {ans.reasoning.length > 0 && (
        <section
          aria-labelledby="answer-reasoning-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-2.5">
            <h2 id="answer-reasoning-heading" className="text-sm font-semibold text-[#09090B]">
              Reasoning &amp; Epistemic Breakdown
            </h2>
            <span className="font-mono text-[10px] text-[#71717A]">FR-08 · FR-09 §6</span>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <BasisBadge basisType="STATUTORY_TEXT" />
            <BasisBadge basisType="DEPARTMENTAL_GUIDANCE" />
            <BasisBadge basisType="AI_INTERPRETATION" />
            <BasisBadge basisType="USER_FACT_ASSUMPTION" />
          </div>

          <ol className="mt-3 space-y-3">
            {ans.reasoning.map((step, idx) => (
              <li
                key={idx}
                className={`rounded-md border p-3.5 text-xs ${getReasoningContainerClass(step.basisType)}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#09090B]">
                    {idx + 1}. {step.point}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <BasisBadge basisType={step.basisType} />
                    {step.evidenceKeys.map((k) => (
                      <EvidenceChip
                        key={k}
                        evidenceKey={k}
                        active={selectedEvidenceKey === k}
                        onClick={() => onSelectEvidenceKey(k)}
                      />
                    ))}
                  </div>
                </div>
                <p className="mt-2 max-w-[70ch] text-[13px] leading-[1.65] text-[#09090B]">
                  {step.explanation}
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* 4. Evidence Summary */}
      <section
        aria-labelledby="answer-evidence-heading"
        className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7] pb-2.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#52525B]" aria-hidden="true" />
            <h2 id="answer-evidence-heading" className="text-sm font-semibold text-[#09090B]">
              Evidence Summary ({ans.supportingOfficialSources.length})
            </h2>
          </div>
          <span className="font-mono text-[10px] text-[#71717A]">FR-09 · §9</span>
        </div>

        {ans.supportingOfficialSources.length === 0 ? (
          <p className="mt-3 text-xs text-[#71717A]">
            No supporting official sources were cited for this run.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {ans.supportingOfficialSources.map((src) => {
              const ev = evidenceByKey.get(src.evidenceKey);
              const isSelected = selectedEvidenceKey === src.evidenceKey;
              return (
                <li
                  key={src.evidenceKey}
                  className={[
                    'rounded-md border p-3 text-xs transition-colors',
                    isSelected
                      ? 'border-[#18181B] bg-[#F4F4F5]'
                      : 'border-[#E4E4E7] bg-[#FAFAFA] hover:border-[#D4D4D8]',
                  ].join(' ')}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <EvidenceChip
                        evidenceKey={src.evidenceKey}
                        active={isSelected}
                        onClick={() => onSelectEvidenceKey(src.evidenceKey)}
                      />
                      <button
                        type="button"
                        onClick={() => onSelectEvidenceKey(src.evidenceKey)}
                        className="text-left font-semibold text-[#09090B] hover:underline"
                      >
                        {src.title}
                        {src.identifier ? ` · ${src.identifier}` : ''}
                      </button>
                    </div>
                    <TierBadge tier={src.sourceTier} documentType={src.documentType} />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#52525B]">
                    {src.relevanceNote}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#71717A]">
                    <span className="font-mono">
                      Status: {ev?.verificationStatus ?? 'UNVERIFIED'}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => onSelectEvidenceKey(src.evidenceKey)}
                        className="font-medium text-[#09090B] hover:underline"
                      >
                        Inspect Excerpt →
                      </button>
                      {src.officialUrl && (
                        <a
                          href={src.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-[#09090B] hover:underline"
                        >
                          Official Source <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 5. Caveats & Verification Points */}
      <section
        aria-labelledby="answer-caveats-heading"
        className="rounded-lg border border-[#EAB308]/35 bg-[#FEFCE8] p-5"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#EAB308]/25 pb-2.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-[#854D0E]" aria-hidden="true" />
            <h2 id="answer-caveats-heading" className="text-sm font-semibold text-[#854D0E]">
              Caveats &amp; Verification Points
            </h2>
          </div>
          <span className="font-mono text-[10px] text-[#854D0E]">FR-09 · §§2, 3, 10</span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-md border border-[#EAB308]/25 bg-[#FFFFFF] p-3 text-xs">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
              Facts Considered ({ans.factsConsidered.length})
            </h3>
            {ans.factsConsidered.length === 0 ? (
              <p className="mt-1.5 text-[#71717A]">No structured facts recorded.</p>
            ) : (
              <ul className="mt-1.5 space-y-1">
                {ans.factsConsidered.map((f, idx) => (
                  <li key={idx} className="flex items-start justify-between gap-2">
                    <span className="text-[#52525B]">
                      {f.label}: <span className="font-medium text-[#09090B]">{f.value}</span>
                    </span>
                    <span className="shrink-0 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-1 py-0.5 font-mono text-[9px] text-[#52525B]">
                      {f.source}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-md border border-[#EAB308]/25 bg-[#FFFFFF] p-3 text-xs">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#854D0E]">
              Missing Facts &amp; Assumptions ({ans.missingFactsAndAssumptions.length})
            </h3>
            {ans.missingFactsAndAssumptions.length === 0 ? (
              <p className="mt-1.5 text-[#71717A]">None recorded.</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5">
                {ans.missingFactsAndAssumptions.map((m, idx) => (
                  <li key={idx} className="text-[#52525B]">
                    <span className="mr-1 rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1 py-0.5 font-mono text-[9px] text-[#854D0E]">
                      {m.type}
                    </span>
                    <span className="font-medium text-[#09090B]">{m.item}</span>
                    <p className="mt-0.5 text-[11px] text-[#71717A]">{m.impact}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {ans.uncertaintiesAndVerificationPoints.length > 0 && (
          <ul className="mt-3 list-disc space-y-1 pl-5 text-xs leading-relaxed text-[#854D0E]">
            {ans.uncertaintiesAndVerificationPoints.map((pt, i) => (
              <li key={i}>{pt}</li>
            ))}
          </ul>
        )}

        <p className="mt-3 border-t border-[#EAB308]/25 pt-2.5 text-[11px] leading-snug text-[#854D0E]">
          <strong>Professional Review Disclaimer:</strong> This AI-assisted research note is for
          evidence navigation only and does not constitute tax or legal advice. Verify every
          provision, amendment, and judicial precedent against official sources before filing or
          advising.
        </p>
      </section>
    </div>
  );
}
