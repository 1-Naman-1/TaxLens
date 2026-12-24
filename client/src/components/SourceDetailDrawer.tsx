import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileDown,
  GitBranch,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { parseSourceDocument } from '../api/provisions';
import {
  fetchSourceDetail,
  getOriginalSourceUrl,
  reingestSource,
  reviewSource,
} from '../api/sources';
import type { ParseDocumentSummary } from '../types/provisions';
import type {
  SourceDetailResponse,
  VerificationStatus,
} from '../types/sources';
import {
  ExtractionStatusBadge,
  JobStatusBadge,
  SourceTierBadge,
  VerificationStatusBadge,
} from './StatusBadge';

interface SourceDetailDrawerProps {
  sourceId: string | null;
  onClose: () => void;
  onUpdated: () => void;
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function formatDateDisplay(iso: string | null): string {
  if (!iso) return 'Unknown (null)';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown (null)';
  return date.toISOString().slice(0, 10);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SourceDetailDrawer({ sourceId, onClose, onUpdated }: SourceDetailDrawerProps) {
  const [detail, setDetail] = useState<SourceDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  // Review & metadata edit state
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatus>('UNVERIFIED');
  const [actOrRulesName, setActOrRulesName] = useState('');
  const [legalStatusNote, setLegalStatusNote] = useState('');
  const [officialUrl, setOfficialUrl] = useState('');
  const [publicationDate, setPublicationDate] = useState('');
  const [commencementDate, setCommencementDate] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [amendmentInfo, setAmendmentInfo] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewMessage, setReviewMessage] = useState<string | null>(null);

  // Reingest state
  const [reingesting, setReingesting] = useState(false);
  const [reingestNote, setReingestNote] = useState<string | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);

  // Parse Provisions state
  const [parsePanelOpen, setParsePanelOpen] = useState(false);
  const [parseValidFrom, setParseValidFrom] = useState('');
  const [parseValidUntil, setParseValidUntil] = useState('');
  const [parseVersionId, setParseVersionId] = useState('');
  const [parseAmendmentAct, setParseAmendmentAct] = useState('');
  const [parseClosePrior, setParseClosePrior] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseSummary, setParseSummary] = useState<ParseDocumentSummary | null>(null);

  const loadDetail = useCallback(async (id: string, targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchSourceDetail(id, targetPage, 5);
      setDetail(data);
      const doc = data.document;
      setVerificationStatus(doc.verificationStatus);
      setActOrRulesName(doc.actOrRulesName ?? '');
      setLegalStatusNote(doc.legalStatusNote ?? '');
      setOfficialUrl(doc.officialUrl ?? '');
      setPublicationDate(toDateInputValue(doc.publicationDate));
      setCommencementDate(toDateInputValue(doc.commencementDate));
      setEffectiveFrom(toDateInputValue(doc.effectiveFrom));
      setEffectiveUntil(toDateInputValue(doc.effectiveUntil));
      setAmendmentInfo(doc.amendmentInfo ?? '');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Unable to load source document details.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!sourceId) {
      setDetail(null);
      return;
    }
    setPage(1);
    setReviewMessage(null);
    setReingestNote(null);
    setParseSummary(null);
    setParsePanelOpen(false);
    void loadDetail(sourceId, 1);
  }, [sourceId, loadDetail]);

  if (!sourceId) return null;

  const handlePageChange = (nextPage: number) => {
    if (!sourceId || nextPage < 1) return;
    setPage(nextPage);
    void loadDetail(sourceId, nextPage);
  };

  const handleSaveReview = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sourceId) return;
    setSavingReview(true);
    setReviewMessage(null);
    setError(null);
    try {
      await reviewSource(sourceId, {
        verificationStatus,
        actOrRulesName: actOrRulesName.trim() || null,
        legalStatusNote: legalStatusNote.trim() || null,
        officialUrl: officialUrl.trim() || null,
        publicationDate: publicationDate || null,
        commencementDate: commencementDate || null,
        effectiveFrom: effectiveFrom || null,
        effectiveUntil: effectiveUntil || null,
        amendmentInfo: amendmentInfo.trim() || null,
      });
      setReviewMessage('Verification status and provenance metadata saved.');
      await loadDetail(sourceId, page);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to save review metadata.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleReingest = async (replacementFile?: File) => {
    if (!sourceId) return;
    setReingesting(true);
    setReingestNote(null);
    setError(null);
    try {
      const result = await reingestSource(sourceId, replacementFile);
      setReingestNote(`Re-ingestion finished with outcome: ${result.outcome}`);
      await loadDetail(sourceId, 1);
      setPage(1);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Re-ingestion failed.');
    } finally {
      setReingesting(false);
      if (replaceInputRef.current) {
        replaceInputRef.current.value = '';
      }
    }
  };

  const handleParseProvisions = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sourceId) return;
    setParsing(true);
    setError(null);
    setParseSummary(null);
    try {
      const res = await parseSourceDocument(sourceId, {
        validFrom: parseValidFrom || null,
        validUntil: parseValidUntil || null,
        versionIdentifier: parseVersionId.trim() || null,
        closePriorVersion: parseClosePrior,
        amendmentSourceRef: parseAmendmentAct.trim()
          ? {
              amendmentActOrNotification: parseAmendmentAct.trim(),
              officialUrl: doc?.officialUrl ?? null,
              sourceDocumentId: sourceId,
            }
          : undefined,
      });
      setParseSummary(res.summary);
      onUpdated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Provision parsing failed.');
    } finally {
      setParsing(false);
    }
  };

  const doc = detail?.document;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-drawer-title"
    >
      <div
        className="fixed inset-0 bg-zinc-950/25"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 flex h-full w-full max-w-3xl flex-col border-l border-[#E4E4E7] bg-[#FFFFFF]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] px-6 py-4">
          <div className="min-w-0">
            <h2
              id="source-drawer-title"
              className="truncate text-base font-semibold tracking-tight text-[#09090B]"
            >
              {doc ? doc.title : 'Inspecting Source Document'}
            </h2>
            {doc && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <SourceTierBadge tier={doc.sourceTier} documentType={doc.documentType} />
                <ExtractionStatusBadge status={doc.extractionStatus} />
                <VerificationStatusBadge status={doc.verificationStatus} />
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close source inspection drawer"
            className="rounded-md border border-[#E4E4E7] p-1.5 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {loading && !detail && (
            <div className="rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-4 py-3 font-mono text-xs text-[#52525B]">
              Loading source provenance and extracted pages...
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
            >
              {error}
            </div>
          )}

          {reingestNote && (
            <div className="rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-3.5 py-2.5 font-mono text-xs text-[#09090B]">
              {reingestNote}
            </div>
          )}

          {doc && detail && (
            <>
              {/* Extraction warnings (e.g. scanned PDF alert) */}
              {doc.extractionSummary.warnings.length > 0 && (
                <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] px-4 py-3 text-xs text-[#854D0E]">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Extraction Warnings</span>
                  </div>
                  <ul className="mt-1.5 list-disc space-y-1 pl-5">
                    {doc.extractionSummary.warnings.map((warning, i) => (
                      <li key={i}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Actions bar */}
              <div className="flex flex-wrap items-center gap-2.5 border-b border-[#E4E4E7] pb-4">
                <a
                  href={getOriginalSourceUrl(doc.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Stored Original ({doc.mimeType === 'application/pdf' ? 'PDF' : 'HTML'})</span>
                </a>

                {doc.officialUrl && (
                  <a
                    href={doc.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Official Source Link</span>
                  </a>
                )}

                <button
                  type="button"
                  disabled={reingesting}
                  onClick={() => void handleReingest()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${reingesting ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{doc.officialUrl ? 'Re-fetch & Re-ingest' : 'Re-extract Stored File'}</span>
                </button>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload Replacement File</span>
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept=".pdf,.html,.htm"
                    className="sr-only"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) {
                        void handleReingest(file);
                      }
                    }}
                  />
                </label>

                {(doc.extractionStatus === 'EXTRACTED' ||
                  doc.extractionStatus === 'NEEDS_REVIEW') && (
                  <button
                    type="button"
                    onClick={() => setParsePanelOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#18181B]/25 bg-[#F4F4F5] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#E4E4E7] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                  >
                    <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{parsePanelOpen ? 'Hide Parse Options' : 'Parse Provisions'}</span>
                  </button>
                )}

                <Link
                  to={`/provisions?documentId=${encodeURIComponent(doc.id)}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                >
                  <span>Inspect Parsed Provisions</span>
                </Link>
              </div>

              {parsePanelOpen && (
                <form
                  onSubmit={(e) => void handleParseProvisions(e)}
                  className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#09090B]">
                      Deterministic Provision Parsing Options
                    </h3>
                    <span className="font-mono text-[11px] text-[#71717A]">
                      Leave dates blank if unknown (null)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Effective From (validFrom)
                      </label>
                      <input
                        type="date"
                        value={parseValidFrom}
                        onChange={(e) => setParseValidFrom(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Effective Until (validUntil)
                      </label>
                      <input
                        type="date"
                        value={parseValidUntil}
                        onChange={(e) => setParseValidUntil(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Version Identifier (optional)
                      </label>
                      <input
                        type="text"
                        value={parseVersionId}
                        onChange={(e) => setParseVersionId(e.target.value)}
                        placeholder="e.g. FA-2023-w.e.f-2023-04-01"
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Amendment Source Reference (optional)
                      </label>
                      <input
                        type="text"
                        value={parseAmendmentAct}
                        onChange={(e) => setParseAmendmentAct(e.target.value)}
                        placeholder="e.g. Finance Act, 2023"
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[#52525B]">
                    <input
                      type="checkbox"
                      checked={parseClosePrior}
                      onChange={(e) => setParseClosePrior(e.target.checked)}
                      className="rounded border-[#D4D4D8]"
                    />
                    <span>
                      Close prior unclosed version&apos;s validUntil to 1 day before verified validFrom
                      (requires validFrom above)
                    </span>
                  </label>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={parsing}
                      className="rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                    >
                      {parsing ? 'Parsing Document...' : 'Run Deterministic Parser'}
                    </button>
                  </div>
                </form>
              )}

              {parseSummary && (
                <div className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#09090B]">
                      Parsed {parseSummary.provisionsCreated + parseSummary.provisionsMatched}{' '}
                      provisions
                    </span>
                    <Link
                      to={`/provisions?documentId=${encodeURIComponent(doc.id)}`}
                      className="font-mono text-[11px] font-medium text-[#09090B] underline"
                    >
                      Open in Provision Explorer →
                    </Link>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-[#52525B]">
                    created={parseSummary.provisionsCreated} · matched=
                    {parseSummary.provisionsMatched} · newVersions={parseSummary.versionsCreated} ·
                    unchangedSkipped={parseSummary.unchangedSkipped} · confidence=
                    {parseSummary.overallConfidence}
                  </p>
                  {parseSummary.warnings.length > 0 && (
                    <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px] text-[#854D0E]">
                      {parseSummary.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* Provenance Metadata */}
              <section aria-labelledby="provenance-meta-heading">
                <h3
                  id="provenance-meta-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-[#71717A]"
                >
                  Provenance &amp; Temporal Metadata
                </h3>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="font-medium text-[#71717A]">Issuing Authority</dt>
                    <dd className="mt-0.5 text-[#09090B]">{doc.issuingAuthority}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Act / Rules Name</dt>
                    <dd className="mt-0.5 text-[#09090B]">{doc.actOrRulesName ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Publication Date</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {formatDateDisplay(doc.publicationDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Commencement Date</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {formatDateDisplay(doc.commencementDate)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Effective From</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {formatDateDisplay(doc.effectiveFrom)}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Effective Until</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {formatDateDisplay(doc.effectiveUntil)}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="font-medium text-[#71717A]">SHA-256 Content Hash</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-[#09090B]">
                      {doc.contentHash}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="font-medium text-[#71717A]">Immutable Storage Reference</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-[#52525B]">
                      {doc.storageRef.provider}://{doc.storageRef.key} ({formatBytes(doc.fileSizeBytes)})
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Retrieved At</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {new Date(doc.retrievedAt).toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-medium text-[#71717A]">Last Verified At</dt>
                    <dd className="mt-0.5 font-mono text-[#09090B]">
                      {doc.lastVerifiedAt ? new Date(doc.lastVerifiedAt).toLocaleString() : 'Not verified'}
                    </dd>
                  </div>
                  {doc.legalStatusNote && (
                    <div className="sm:col-span-2">
                      <dt className="font-medium text-[#71717A]">Legal Status Note</dt>
                      <dd className="mt-0.5 text-[#09090B]">{doc.legalStatusNote}</dd>
                    </div>
                  )}
                  {doc.amendmentInfo && (
                    <div className="sm:col-span-2">
                      <dt className="font-medium text-[#71717A]">Amendment Info</dt>
                      <dd className="mt-0.5 text-[#09090B]">{doc.amendmentInfo}</dd>
                    </div>
                  )}
                </dl>
              </section>

              {/* Manual Review / Verification Controls */}
              <section aria-labelledby="manual-review-heading">
                <h3
                  id="manual-review-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-[#71717A]"
                >
                  Manual Verification &amp; Metadata Review
                </h3>
                <form
                  onSubmit={(e) => void handleSaveReview(e)}
                  className="mt-3 space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4"
                >
                  {reviewMessage && (
                    <div className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-3 py-2 text-xs text-[#09090B]">
                      {reviewMessage}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Verification Status
                      </label>
                      <select
                        value={verificationStatus}
                        onChange={(e) => setVerificationStatus(e.target.value as VerificationStatus)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      >
                        <option value="UNVERIFIED">UNVERIFIED</option>
                        <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                        <option value="VERIFIED">VERIFIED</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Act / Rules Name
                      </label>
                      <input
                        type="text"
                        value={actOrRulesName}
                        onChange={(e) => setActOrRulesName(e.target.value)}
                        placeholder="e.g. Income-tax Act, 1961"
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Publication Date <span className="text-[#71717A]">(blank if unknown)</span>
                      </label>
                      <input
                        type="date"
                        value={publicationDate}
                        onChange={(e) => setPublicationDate(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Commencement Date <span className="text-[#71717A]">(blank if unknown)</span>
                      </label>
                      <input
                        type="date"
                        value={commencementDate}
                        onChange={(e) => setCommencementDate(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Effective From <span className="text-[#71717A]">(blank if unknown)</span>
                      </label>
                      <input
                        type="date"
                        value={effectiveFrom}
                        onChange={(e) => setEffectiveFrom(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Effective Until <span className="text-[#71717A]">(blank if unknown)</span>
                      </label>
                      <input
                        type="date"
                        value={effectiveUntil}
                        onChange={(e) => setEffectiveUntil(e.target.value)}
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#09090B]">
                      Official URL
                    </label>
                    <input
                      type="url"
                      value={officialUrl}
                      onChange={(e) => setOfficialUrl(e.target.value)}
                      placeholder="https://incometaxindia.gov.in/..."
                      className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Legal Status Note
                      </label>
                      <input
                        type="text"
                        value={legalStatusNote}
                        onChange={(e) => setLegalStatusNote(e.target.value)}
                        placeholder="Scope/binding nature note"
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#09090B]">
                        Amendment Info
                      </label>
                      <input
                        type="text"
                        value={amendmentInfo}
                        onChange={(e) => setAmendmentInfo(e.target.value)}
                        placeholder="e.g. As amended by Finance Act, 2025"
                        className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingReview}
                      className="rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                    >
                      {savingReview ? 'Saving...' : 'Save Review Metadata'}
                    </button>
                  </div>
                </form>
              </section>

              {/* Extracted Text Preview */}
              <section aria-labelledby="extracted-text-heading">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    id="extracted-text-heading"
                    className="text-xs font-semibold uppercase tracking-wider text-[#71717A]"
                  >
                    Extracted Text Preview ({doc.extractionSummary.charCount.toLocaleString()} chars ·{' '}
                    {detail.extractedPreview.totalPages} page
                    {detail.extractedPreview.totalPages === 1 ? '' : 's'})
                  </h3>

                  {detail.extractedPreview.totalPages > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={page <= 1 || loading}
                        onClick={() => handlePageChange(page - 1)}
                        className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
                      >
                        <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                        Prev
                      </button>
                      <span className="font-mono text-[11px] text-[#52525B]">
                        Batch {detail.extractedPreview.page}
                      </span>
                      <button
                        type="button"
                        disabled={!detail.extractedPreview.hasNextPage || loading}
                        onClick={() => handlePageChange(page + 1)}
                        className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
                      >
                        Next
                        <ChevronRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>

                {detail.extractedPreview.pages.length === 0 ? (
                  <div className="mt-3 rounded-md border border-dashed border-[#D4D4D8] bg-[#FAFAFA] p-4 text-xs text-[#71717A]">
                    No extractable text available for preview. Inspect the stored original file
                    directly.
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    {detail.extractedPreview.pages.map((p) => (
                      <div
                        key={p.pageNumber}
                        className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4"
                      >
                        <div className="mb-2 border-b border-[#E4E4E7] pb-1 font-mono text-[11px] text-[#71717A]">
                          Page {p.pageNumber}
                        </div>
                        <pre className="max-w-[70ch] whitespace-pre-wrap font-mono text-[12.5px] leading-relaxed text-[#09090B]">
                          {p.text || '[Empty page]'}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Ingestion Job History */}
              <section aria-labelledby="job-history-heading">
                <h3
                  id="job-history-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-[#71717A]"
                >
                  Ingestion Job History
                </h3>
                <div className="mt-3 overflow-hidden rounded-lg border border-[#E4E4E7]">
                  <table className="min-w-full divide-y divide-[#E4E4E7] text-left text-xs">
                    <thead className="bg-[#F4F4F5] text-[11px] font-medium text-[#52525B]">
                      <tr>
                        <th className="px-3 py-2">Timestamp</th>
                        <th className="px-3 py-2">Input</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Hash</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7] bg-[#FFFFFF]">
                      {detail.jobs.map((job) => (
                        <tr key={job.id}>
                          <td className="px-3 py-2 font-mono text-[11px] text-[#52525B]">
                            {new Date(job.createdAt).toLocaleString()}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-[#09090B]">
                            {job.sourceInputType}
                          </td>
                          <td className="px-3 py-2">
                            <JobStatusBadge status={job.status} />
                            {job.errorDetails && (
                              <p className="mt-1 text-[11px] text-[#991B1B]">
                                {job.errorDetails.message}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-[#52525B]">
                            {job.contentHash ? job.contentHash.slice(0, 10) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
