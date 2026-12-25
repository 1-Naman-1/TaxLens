import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  ExternalLink,
  FileText,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import type {
  ReasoningBasisType,
  ResearchResultDTO,
  RetrievedEvidenceItem,
} from '../types/research';

interface ResearchAnswerViewProps {
  result: ResearchResultDTO;
  selectedEvidenceKey: string | null;
  onSelectEvidenceKey: (evidenceKey: string) => void;
}

const BASIS_LABELS: Record<ReasoningBasisType, string> = {
  STATUTORY_TEXT: 'Statutory Text',
  DEPARTMENTAL_GUIDANCE: 'Departmental Guidance',
  AI_INTERPRETATION: 'AI Interpretation',
};

function BasisBadge({ basisType }: { basisType: ReasoningBasisType }) {
  const classes =
    basisType === 'STATUTORY_TEXT'
      ? 'border-[#18181B]/30 bg-[#18181B] text-[#FFFFFF]'
      : basisType === 'DEPARTMENTAL_GUIDANCE'
        ? 'border-[#D4D4D8] bg-[#F4F4F5] text-[#09090B]'
        : 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] ${classes}`}>
      {BASIS_LABELS[basisType]}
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
  selectedEvidenceKey,
  onSelectEvidenceKey,
}: ResearchAnswerViewProps) {
  const ans = result.structuredAnswer;
  const evidenceByKey = new Map<string, RetrievedEvidenceItem>(
    result.retrievedEvidence.map((e) => [e.evidenceKey, e])
  );
  const validKeys = new Set(evidenceByKey.keys());
  const isInsufficient = result.status === 'INSUFFICIENT_EVIDENCE';
  const isFailed = result.status === 'FAILED';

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
        <span className="font-mono text-[10px] text-[#71717A]">
          {result.verificationResults.stage} (Phase 7 verification pending)
        </span>
      </div>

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

      {/* 3. Reasoning */}
      {ans.reasoning.length > 0 && (
        <section
          aria-labelledby="answer-reasoning-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7] pb-2.5">
            <h2 id="answer-reasoning-heading" className="text-sm font-semibold text-[#09090B]">
              Reasoning
            </h2>
            <span className="font-mono text-[10px] text-[#71717A]">FR-09 · §6</span>
          </div>
          <ol className="mt-3 space-y-3">
            {ans.reasoning.map((step, idx) => (
              <li
                key={idx}
                className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 text-xs"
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
