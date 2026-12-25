import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileDown,
  FileSearch,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getOriginalSourceUrl } from '../api/sources';
import type { RetrievedEvidenceItem } from '../types/research';
import type { RetrievedCandidateProvenance } from '../types/retrieval';
import { EmptyState } from './EmptyState';

interface EvidenceViewerDrawerProps {
  evidence: RetrievedEvidenceItem[];
  previewCandidates: RetrievedCandidateProvenance[];
  previewDegradedReasons: string[];
  selectedEvidenceKey: string | null;
  onSelectEvidenceKey: (key: string) => void;
}

function formatDateOrUnknown(iso: string | null | undefined): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toISOString().slice(0, 10);
}

function getTierDescription(tier: number, documentType: string): { label: string; isNonStatutory: boolean } {
  if (tier === 1) return { label: 'T1 · Statute (Enacted Law)', isNonStatutory: false };
  if (tier === 2) return { label: 'T2 · Rules (Delegated Legislation)', isNonStatutory: false };
  if (tier === 3) return { label: 'T3 · Notification / Circular (Non-Statutory)', isNonStatutory: true };
  if (tier === 4) return { label: 'T4 · Forms / Guidance (Departmental)', isNonStatutory: true };
  if (tier === 5) return { label: 'T5 · FAQ / Explanatory (Non-Binding)', isNonStatutory: true };
  return { label: `T${tier} · ${documentType}`, isNonStatutory: tier > 2 };
}

export function EvidenceViewerDrawer({
  evidence,
  previewCandidates,
  previewDegradedReasons,
  selectedEvidenceKey,
  onSelectEvidenceKey,
}: EvidenceViewerDrawerProps) {
  const [expandedOpen, setExpandedOpen] = useState(false);

  const hasResultEvidence = evidence.length > 0;
  const activeItem =
    (selectedEvidenceKey ? evidence.find((e) => e.evidenceKey === selectedEvidenceKey) : null) ??
    evidence[0] ??
    null;

  return (
    <aside
      id="source-evidence-drawer"
      aria-label="Source evidence drawer"
      className="w-full shrink-0 border-t border-[#E4E4E7] bg-[#FFFFFF] p-5 lg:w-[22rem] lg:border-l lg:border-t-0 xl:w-[26rem]"
    >
      <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#09090B]">
            {hasResultEvidence ? 'Source Evidence Viewer' : 'Corpus Preview'}
          </h2>
        </div>
        <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
          {hasResultEvidence
            ? `${evidence.length} source${evidence.length === 1 ? '' : 's'}`
            : `${previewCandidates.length} preview${previewCandidates.length === 1 ? '' : 's'}`}
        </span>
      </div>

      {hasResultEvidence ? (
        <div className="mt-4 space-y-4">
          {/* Selector chips for E1..En */}
          <div className="flex flex-wrap gap-1.5">
            {evidence.map((item) => {
              const isSelected = activeItem?.evidenceKey === item.evidenceKey;
              return (
                <button
                  key={item.evidenceKey}
                  type="button"
                  onClick={() => {
                    onSelectEvidenceKey(item.evidenceKey);
                    setExpandedOpen(false);
                  }}
                  className={[
                    'rounded border px-2 py-1 font-mono text-[11px] font-medium transition-colors',
                    isSelected
                      ? 'border-[#18181B] bg-[#18181B] text-[#FFFFFF]'
                      : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#09090B] hover:border-[#18181B]',
                  ].join(' ')}
                >
                  {item.evidenceKey}
                  {item.identifier ? ` · ${item.identifier}` : ''}
                </button>
              );
            })}
          </div>

          {activeItem && (() => {
            const tierMeta = getTierDescription(activeItem.sourceTier, activeItem.documentType);
            return (
              <div className="space-y-4 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 text-xs">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded border border-[#18181B] bg-[#18181B] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#FFFFFF]">
                      {activeItem.evidenceKey}
                    </span>
                    <span
                      className={[
                        'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                        tierMeta.isNonStatutory
                          ? 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]'
                          : 'border-[#D4D4D8] bg-[#FFFFFF] text-[#09090B]',
                      ].join(' ')}
                    >
                      {tierMeta.label}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-[#09090B]">
                    {activeItem.documentTitle}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#52525B]">
                    Issuing Authority: {activeItem.issuingAuthority}
                  </p>
                </div>

                {tierMeta.isNonStatutory && (
                  <div className="flex items-start gap-2 rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-2.5 py-2 text-[11px] text-[#854D0E]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Non-statutory source ({activeItem.documentType}). Do not treat guidance,
                      circulars, or FAQs as equivalent to enacted statutory text.
                    </span>
                  </div>
                )}

                {/* Identifier & hierarchyPath breadcrumb */}
                <div className="space-y-1 border-t border-[#E4E4E7] pt-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#71717A]">
                    Provision Identifier &amp; Hierarchy
                  </p>
                  <p className="font-mono text-xs font-semibold text-[#09090B]">
                    {activeItem.identifier ?? 'Document-level excerpt'}
                  </p>
                  {activeItem.hierarchyPath.length > 0 && (
                    <p className="text-[11px] leading-snug text-[#52525B]">
                      {activeItem.hierarchyPath.join(' › ')}
                    </p>
                  )}
                </div>

                {/* Exact verbatim supporting text */}
                <div className="border-t border-[#E4E4E7] pt-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#71717A]">
                    Exact Supporting Excerpt
                  </p>
                  <blockquote className="mt-1.5 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border border-[#E4E4E7] bg-[#FFFFFF] p-3 font-sans text-[13px] leading-[1.6] text-[#09090B]">
                    {activeItem.excerptText}
                  </blockquote>
                </div>

                {/* Collapsible Parent Provision / Defined-In Expanded Context */}
                {activeItem.expandedContext.length > 0 && (
                  <div className="border-t border-[#E4E4E7] pt-3">
                    <button
                      type="button"
                      onClick={() => setExpandedOpen((prev) => !prev)}
                      className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-[#09090B]"
                    >
                      <span>
                        Parent / Defined Context ({activeItem.expandedContext.length})
                      </span>
                      {expandedOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 text-[#71717A]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-[#71717A]" />
                      )}
                    </button>
                    {expandedOpen && (
                      <div className="mt-2 space-y-2">
                        {activeItem.expandedContext.map((ctx, idx) => (
                          <div
                            key={`${ctx.provisionId}-${idx}`}
                            className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-2.5 text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[#09090B]">
                                {ctx.identifier}
                              </span>
                              <span className="font-mono text-[9px] text-[#71717A]">
                                {ctx.relation}
                              </span>
                            </div>
                            {ctx.heading && (
                              <p className="mt-0.5 text-[#52525B]">{ctx.heading}</p>
                            )}
                            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#52525B]">
                              {ctx.text}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Dates, retrieval timestamp, and actual Verification Status (NO fake green check) */}
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-t border-[#E4E4E7] pt-3 text-[11px]">
                  <div>
                    <dt className="text-[#71717A]">Publication Date</dt>
                    <dd className="font-mono text-[#09090B]">
                      {formatDateOrUnknown(activeItem.publicationDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Version ID</dt>
                    <dd className="truncate font-mono text-[#09090B]">
                      {activeItem.versionIdentifier ?? 'Unknown'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Valid From</dt>
                    <dd
                      className={`font-mono ${
                        activeItem.validFrom ? 'text-[#09090B]' : 'text-[#854D0E]'
                      }`}
                    >
                      {formatDateOrUnknown(activeItem.validFrom)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Valid Until</dt>
                    <dd
                      className={`font-mono ${
                        activeItem.validUntil ? 'text-[#09090B]' : 'text-[#854D0E]'
                      }`}
                    >
                      {formatDateOrUnknown(activeItem.validUntil)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Retrieved</dt>
                    <dd className="font-mono text-[#52525B]">
                      {formatDateOrUnknown(activeItem.retrievedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#71717A]">Verification Status</dt>
                    <dd className="inline-block rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                      {activeItem.verificationStatus}
                    </dd>
                  </div>
                </dl>

                {/* Action buttons */}
                <div className="flex flex-col gap-2 border-t border-[#E4E4E7] pt-3">
                  {activeItem.officialUrl && (
                    <a
                      href={activeItem.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Open Official Source</span>
                    </a>
                  )}
                  <a
                    href={getOriginalSourceUrl(activeItem.legalDocumentId)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                  >
                    <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Stored Original</span>
                  </a>
                  {activeItem.provisionId && (
                    <Link
                      to={`/provisions/${activeItem.provisionId}`}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                    >
                      <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Inspect Provision Detail</span>
                    </Link>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-[11px] leading-relaxed text-[#52525B]">
            <p className="font-medium text-[#09090B]">Verification Notice</p>
            <p className="mt-0.5">
              Source URLs, document types, tiers, and excerpts are reconciled directly against the
              indexed registry during Phase 7 verification. Status badges reflect stored verification
              state only — never an automated green legal guarantee.
            </p>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {previewDegradedReasons.length > 0 && (
            <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] p-3 text-[11px] leading-snug text-[#854D0E]">
              <p className="font-semibold">Corpus preview limited</p>
              <p className="mt-0.5">{previewDegradedReasons[0]}</p>
            </div>
          )}

          {previewCandidates.length === 0 ? (
            <EmptyState
              title="No corpus evidence selected"
              description="Run research to retrieve cited official sources [E1], [E2], ... and inspect their exact wording, dates, and provenance links here."
            />
          ) : (
            previewCandidates.map((cand) => (
              <article
                key={cand.chunkId}
                className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-mono text-[11px] font-medium text-[#09090B]">
                    {cand.identifier ?? cand.documentType}
                  </span>
                  <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                    T{cand.sourceTier} · {cand.dateMatchStatus}
                  </span>
                </div>
                <p className="mt-1 font-medium text-[#09090B]">{cand.documentTitle}</p>
                <p className="mt-1.5 line-clamp-4 leading-relaxed text-[#52525B]">
                  {cand.matchedText}
                </p>
                <div className="mt-2 flex items-center justify-between text-[11px] text-[#71717A]">
                  <span className="font-mono">{cand.verificationStatus}</span>
                  {cand.officialUrl && (
                    <a
                      href={cand.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-[#09090B] hover:underline"
                    >
                      Source <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      )}
    </aside>
  );
}
