import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Calendar,
  ChevronRight,
  Edit3,
  ExternalLink,
  GitCompare,
  Layers,
  Plus,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import {
  createManualProvisionVersion,
  fetchProvisionDetail,
  resolveProvisionAtDate,
  updateProvisionVersion,
} from '../api/provisions';
import { SourceTierBadge, VerificationStatusBadge } from '../components/StatusBadge';
import {
  PROVISION_TYPE_LABELS,
  type ProvisionDetailResponse,
  type ProvisionVersionWithSource,
  type TemporalResolutionResponse,
} from '../types/provisions';
import type { VerificationStatus } from '../types/sources';

function formatDateOrUnknown(iso: string | null): string {
  if (!iso) return 'Unknown (null)';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown (null)';
  return d.toISOString().slice(0, 10);
}

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export function ProvisionDetailPage() {
  const { id } = useParams<{ id: string }>();

  const [detail, setDetail] = useState<ProvisionDetailResponse | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Point-in-time date checker
  const [checkDate, setCheckDate] = useState('');
  const [checkingDate, setCheckingDate] = useState(false);
  const [dateResolution, setDateResolution] = useState<TemporalResolutionResponse | null>(null);
  const [dateError, setDateError] = useState<string | null>(null);

  // Edit / Verify Metadata drawer
  const [editOpen, setEditOpen] = useState(false);
  const [editExactText, setEditExactText] = useState('');
  const [editVersionIdentifier, setEditVersionIdentifier] = useState('');
  const [editValidFrom, setEditValidFrom] = useState('');
  const [editValidUntil, setEditValidUntil] = useState('');
  const [editAmendmentAct, setEditAmendmentAct] = useState('');
  const [editOfficialUrl, setEditOfficialUrl] = useState('');
  const [editDateNote, setEditDateNote] = useState('');
  const [editVerificationStatus, setEditVerificationStatus] =
    useState<VerificationStatus>('UNVERIFIED');
  const [savingEdit, setSavingEdit] = useState(false);
  const [actionBanner, setActionBanner] = useState<string | null>(null);

  // Append-only new version drawer
  const [addVersionOpen, setAddVersionOpen] = useState(false);
  const [newExactText, setNewExactText] = useState('');
  const [newVersionIdentifier, setNewVersionIdentifier] = useState('');
  const [newValidFrom, setNewValidFrom] = useState('');
  const [newValidUntil, setNewValidUntil] = useState('');
  const [newAmendmentAct, setNewAmendmentAct] = useState('');
  const [newOfficialUrl, setNewOfficialUrl] = useState('');
  const [newDateNote, setNewDateNote] = useState('');
  const [newClosePrior, setNewClosePrior] = useState(false);
  const [creatingVersion, setCreatingVersion] = useState(false);

  const loadDetail = useCallback(async (provisionId: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchProvisionDetail(provisionId);
      setDetail(data);
      setSelectedVersionId((prev) => {
        if (prev && data.versions.some((v) => v.id === prev)) return prev;
        return data.versions[0]?.id ?? '';
      });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load provision detail.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (id) {
      setDateResolution(null);
      setActionBanner(null);
      void loadDetail(id);
    }
  }, [id, loadDetail]);

  const activeVersion: ProvisionVersionWithSource | null = useMemo(() => {
    if (!detail || detail.versions.length === 0) return null;
    return (
      detail.versions.find((v) => v.id === selectedVersionId) ?? detail.versions[0] ?? null
    );
  }, [detail, selectedVersionId]);

  const openEditModal = () => {
    if (!activeVersion) return;
    setEditExactText(activeVersion.exactText);
    setEditVersionIdentifier(activeVersion.versionIdentifier);
    setEditValidFrom(toDateInputValue(activeVersion.validFrom));
    setEditValidUntil(toDateInputValue(activeVersion.validUntil));
    setEditAmendmentAct(activeVersion.amendmentSourceRef?.amendmentActOrNotification ?? '');
    setEditOfficialUrl(activeVersion.amendmentSourceRef?.officialUrl ?? '');
    setEditDateNote(activeVersion.amendmentSourceRef?.effectiveDateNote ?? '');
    setEditVerificationStatus(activeVersion.verificationStatus);
    setEditOpen(true);
  };

  const openAddVersionModal = () => {
    if (!activeVersion) return;
    setNewExactText(activeVersion.exactText);
    setNewVersionIdentifier('');
    setNewValidFrom('');
    setNewValidUntil('');
    setNewAmendmentAct('');
    setNewOfficialUrl(activeVersion.sourceDocument?.officialUrl ?? '');
    setNewDateNote('');
    setNewClosePrior(false);
    setAddVersionOpen(true);
  };

  const handleDateCheck = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!id || !checkDate) return;
    setCheckingDate(true);
    setDateError(null);
    setDateResolution(null);
    try {
      const res = await resolveProvisionAtDate(id, checkDate);
      setDateResolution(res);
      if (res.resolution.status === 'RESOLVED' && res.resolution.resolvedVersion) {
        setSelectedVersionId(res.resolution.resolvedVersion.id);
      }
    } catch (err) {
      setDateError(
        err instanceof ApiClientError ? err.message : 'Unable to resolve version for date.'
      );
    } finally {
      setCheckingDate(false);
    }
  };

  const handleSaveEdit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!id || !activeVersion) return;
    setSavingEdit(true);
    setError(null);
    setActionBanner(null);
    try {
      await updateProvisionVersion(id, activeVersion.id, {
        exactText: editExactText,
        versionIdentifier: editVersionIdentifier.trim(),
        validFrom: editValidFrom || null,
        validUntil: editValidUntil || null,
        verificationStatus: editVerificationStatus,
        amendmentSourceRef: {
          amendmentActOrNotification: editAmendmentAct.trim() || null,
          officialUrl: editOfficialUrl.trim() || null,
          sourceDocumentId:
            activeVersion.amendmentSourceRef?.sourceDocumentId ?? activeVersion.sourceDocumentId,
          effectiveDateNote: editDateNote.trim() || null,
        },
      });
      setEditOpen(false);
      setActionBanner(
        `Updated metadata for ${activeVersion.versionIdentifier} (marked manuallyEdited: true while preserving sourceDocumentId provenance).`
      );
      await loadDetail(id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update version metadata.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCreateManualVersion = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!id || !detail || !activeVersion) return;
    setCreatingVersion(true);
    setError(null);
    setActionBanner(null);
    try {
      const created = await createManualProvisionVersion(id, {
        exactText: newExactText,
        sourceDocumentId: activeVersion.sourceDocumentId,
        versionIdentifier: newVersionIdentifier.trim() || null,
        validFrom: newValidFrom || null,
        validUntil: newValidUntil || null,
        closePriorVersion: newClosePrior,
        amendmentSourceRef: {
          amendmentActOrNotification: newAmendmentAct.trim() || null,
          officialUrl: newOfficialUrl.trim() || null,
          sourceDocumentId: activeVersion.sourceDocumentId,
          effectiveDateNote: newDateNote.trim() || null,
        },
      });
      setAddVersionOpen(false);
      setSelectedVersionId(created.version.id);
      setActionBanner(
        `Appended historical version v${created.version.versionNumber} (${created.version.versionIdentifier}). Prior versions remain intact.`
      );
      await loadDetail(id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create new version.');
    } finally {
      setCreatingVersion(false);
    }
  };

  if (loading && !detail) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 font-mono text-xs text-[#52525B]">
          Loading provision details and version history...
        </div>
      </div>
    );
  }

  if (error && !detail) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      </div>
    );
  }

  if (!detail) return null;

  const { provision, parentProvision, childProvisions, versions } = detail;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Breadcrumb & Header */}
      <div className="border-b border-[#E4E4E7] pb-4">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#52525B]">
          <Link
            to="/provisions"
            className="inline-flex items-center gap-1 font-medium text-[#09090B] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Provisions</span>
          </Link>
          {provision.hierarchyPath.map((segment, idx) => (
            <span key={idx} className="inline-flex items-center gap-1.5">
              <ChevronRight className="h-3 w-3 text-[#71717A]" aria-hidden="true" />
              <span
                className={
                  idx === provision.hierarchyPath.length - 1
                    ? 'font-medium text-[#09090B]'
                    : 'text-[#52525B]'
                }
              >
                {segment}
              </span>
            </span>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <SourceTierBadge tier={provision.sourceTier} documentType={provision.documentType} />
              <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
                {PROVISION_TYPE_LABELS[provision.provisionType]}
              </span>
              <span className="font-mono text-[11px] text-[#71717A]">
                {provision.provisionKey}
              </span>
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-[#09090B]">
              {provision.identifier}
              {provision.heading ? ` — ${provision.heading}` : ''}
            </h1>
            <p className="mt-0.5 text-[13px] text-[#52525B]">{provision.actOrRulesName}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {parentProvision && (
              <Link
                to={`/provisions/${parentProvision.id}`}
                className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Parent: {parentProvision.identifier}</span>
              </Link>
            )}
            <Link
              to={`/provisions/${provision.id}/compare`}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A]"
            >
              <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Compare Versions ({versions.length})</span>
            </Link>
          </div>
        </div>
      </div>

      {actionBanner && (
        <div className="mt-4 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 font-mono text-xs text-[#09090B]">
          {actionBanner}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Main Grid: Verbatim Statutory Text (left) + Temporal & Metadata Panel (right) */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Version Switcher & Verbatim Text */}
        <div className="space-y-5 lg:col-span-2">
          {/* Version Switcher Bar */}
          <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label
                  htmlFor="version-switcher"
                  className="text-xs font-semibold text-[#09090B]"
                >
                  Preserved Version
                </label>
                <select
                  id="version-switcher"
                  value={activeVersion?.id ?? ''}
                  onChange={(e) => setSelectedVersionId(e.target.value)}
                  className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                >
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.versionIdentifier} (from:{' '}
                      {formatDateOrUnknown(v.validFrom)})
                    </option>
                  ))}
                </select>
                {activeVersion && (
                  <VerificationStatusBadge status={activeVersion.verificationStatus} />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeVersion && (
                  <button
                    type="button"
                    onClick={openEditModal}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                  >
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit / Verify Metadata</span>
                  </button>
                )}
                {activeVersion && (
                  <button
                    type="button"
                    onClick={openAddVersionModal}
                    className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-2.5 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#E4E4E7]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Amended Version</span>
                  </button>
                )}
              </div>
            </div>

            {activeVersion && (
              <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[#E4E4E7] pt-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[11px] text-[#71717A]">Valid From</span>
                  <span className="font-mono text-[#09090B]">
                    {formatDateOrUnknown(activeVersion.validFrom)}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-[#71717A]">Valid Until</span>
                  <span className="font-mono text-[#09090B]">
                    {formatDateOrUnknown(activeVersion.validUntil)}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-[#71717A]">Parser Confidence</span>
                  <span className="font-mono text-[#09090B]">
                    {activeVersion.parserMetadata.confidence}
                    {activeVersion.parserMetadata.manuallyEdited ? ' (Edited)' : ''}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-[#71717A]">Text SHA-256</span>
                  <span className="font-mono text-[#52525B]">
                    {activeVersion.contentHash.slice(0, 12)}
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* Parser / Unknown-Date Warnings */}
          {activeVersion &&
            (activeVersion.parserMetadata.warnings.length > 0 ||
              activeVersion.validFrom === null) && (
              <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] px-4 py-3 text-xs text-[#854D0E]">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Verification &amp; Temporal Notices</span>
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-5">
                  {activeVersion.validFrom === null && (
                    <li>
                      Effective-from date (<code>validFrom</code>) is currently{' '}
                      <code>Unknown (null)</code>. Do not assume applicability for a historical
                      period until verified against the official Gazette / Finance Act.
                    </li>
                  )}
                  {activeVersion.parserMetadata.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

          {/* Verbatim Statutory Text */}
          <section
            aria-labelledby="verbatim-text-heading"
            className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
              <h2
                id="verbatim-text-heading"
                className="text-xs font-semibold uppercase tracking-wider text-[#71717A]"
              >
                Exact Verbatim Source Text
              </h2>
              {activeVersion?.pageRange?.startPage && (
                <span className="font-mono text-[11px] text-[#71717A]">
                  Pages {activeVersion.pageRange.startPage}
                  {activeVersion.pageRange.endPage &&
                  activeVersion.pageRange.endPage !== activeVersion.pageRange.startPage
                    ? `–${activeVersion.pageRange.endPage}`
                    : ''}
                </span>
              )}
            </div>

            {activeVersion ? (
              <div className="mt-4 max-w-[68ch] whitespace-pre-wrap text-[14px] leading-[1.68] text-[#09090B]">
                {activeVersion.exactText}
              </div>
            ) : (
              <p className="mt-4 text-xs text-[#71717A]">No version text recorded.</p>
            )}
          </section>

          {/* Child Provisions */}
          {childProvisions.length > 0 && (
            <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                Child Provisions ({childProvisions.length})
              </h2>
              <ul className="mt-3 divide-y divide-[#E4E4E7] rounded-md border border-[#E4E4E7]">
                {childProvisions.map((child) => (
                  <li key={child.id} className="hover:bg-[#FAFAFA]">
                    <Link
                      to={`/provisions/${child.id}`}
                      className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                          {PROVISION_TYPE_LABELS[child.provisionType]}
                        </span>
                        <span className="font-mono font-semibold text-[#09090B]">
                          {child.identifier}
                        </span>
                        {child.heading && (
                          <span className="truncate text-[#52525B]">— {child.heading}</span>
                        )}
                      </div>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#71717A]" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Right Column: Point-in-Time Checker, Provenance, Related Refs */}
        <aside className="space-y-5">
          {/* Point-in-Time Date Checker */}
          <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
            <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-2.5">
              <Calendar className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                Check Version On Date
              </h2>
            </div>

            <form onSubmit={(e) => void handleDateCheck(e)} className="mt-3 space-y-2.5">
              <label htmlFor="point-in-time-date" className="block text-xs text-[#52525B]">
                Resolve historical version for a specific transaction or assessment date:
              </label>
              <div className="flex gap-2">
                <input
                  id="point-in-time-date"
                  type="date"
                  required
                  value={checkDate}
                  onChange={(e) => setCheckDate(e.target.value)}
                  className="block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                />
                <button
                  type="submit"
                  disabled={checkingDate}
                  className="shrink-0 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                >
                  {checkingDate ? 'Checking...' : 'Check'}
                </button>
              </div>
            </form>

            {dateError && (
              <div className="mt-3 rounded border border-[#FCA5A5] bg-[#FEF2F2] p-2.5 text-xs text-[#991B1B]">
                {dateError}
              </div>
            )}

            {dateResolution && (
              <div
                className={[
                  'mt-3 rounded-md border p-3 text-xs',
                  dateResolution.resolution.status === 'RESOLVED'
                    ? 'border-[#D4D4D8] bg-[#FAFAFA] text-[#09090B]'
                    : 'border-[#EAB308]/35 bg-[#FEFCE8] text-[#854D0E]',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold">
                    {dateResolution.resolution.status}
                  </span>
                  <span className="font-mono text-[11px]">
                    {dateResolution.resolution.targetDate}
                  </span>
                </div>
                <p className="mt-1.5 leading-relaxed">{dateResolution.resolution.reason}</p>
                {dateResolution.resolution.resolvedVersion && (
                  <p className="mt-2 font-mono text-[11px] font-medium text-[#09090B]">
                    Selected: v{dateResolution.resolution.resolvedVersion.versionNumber} ·{' '}
                    {dateResolution.resolution.resolvedVersion.versionIdentifier}
                  </p>
                )}
                {dateResolution.resolution.warnings.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11px]">
                    {dateResolution.resolution.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* Source & Amendment Provenance */}
          {activeVersion && (
            <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4 space-y-3">
              <h2 className="border-b border-[#E4E4E7] pb-2.5 text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                Provenance &amp; Official Source
              </h2>
              <dl className="space-y-2.5 text-xs">
                <div>
                  <dt className="text-[11px] text-[#71717A]">Source Document</dt>
                  <dd className="mt-0.5 font-medium text-[#09090B]">
                    {activeVersion.sourceDocument?.title ?? activeVersion.sourceDocumentId}
                  </dd>
                </div>
                {activeVersion.sourceDocument && (
                  <div>
                    <dt className="text-[11px] text-[#71717A]">Issuing Authority</dt>
                    <dd className="mt-0.5 text-[#09090B]">
                      {activeVersion.sourceDocument.issuingAuthority}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] text-[#71717A]">Amendment Source</dt>
                  <dd className="mt-0.5 text-[#09090B]">
                    {activeVersion.amendmentSourceRef?.amendmentActOrNotification ??
                      activeVersion.sourceDocument?.amendmentInfo ??
                      'Not specified'}
                  </dd>
                </div>
                {activeVersion.amendmentSourceRef?.effectiveDateNote && (
                  <div>
                    <dt className="text-[11px] text-[#71717A]">Effective Date Note</dt>
                    <dd className="mt-0.5 text-[#52525B]">
                      {activeVersion.amendmentSourceRef.effectiveDateNote}
                    </dd>
                  </div>
                )}
                {(activeVersion.amendmentSourceRef?.officialUrl ||
                  activeVersion.sourceDocument?.officialUrl) && (
                  <div>
                    <dt className="text-[11px] text-[#71717A]">Official Source URL</dt>
                    <dd className="mt-1">
                      <a
                        href={
                          activeVersion.amendmentSourceRef?.officialUrl ??
                          activeVersion.sourceDocument?.officialUrl ??
                          '#'
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 break-all font-mono text-[11px] text-[#09090B] underline"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>
                          {activeVersion.amendmentSourceRef?.officialUrl ??
                            activeVersion.sourceDocument?.officialUrl}
                        </span>
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          )}

          {/* All Preserved Versions Timeline */}
          <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
            <h2 className="border-b border-[#E4E4E7] pb-2.5 text-xs font-semibold uppercase tracking-wider text-[#71717A]">
              Version History ({versions.length})
            </h2>
            <ul className="mt-3 space-y-2">
              {versions.map((v) => {
                const isSelected = activeVersion?.id === v.id;
                return (
                  <li key={v.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedVersionId(v.id)}
                      className={[
                        'w-full rounded-md border p-2.5 text-left text-xs transition-colors',
                        isSelected
                          ? 'border-[#18181B] bg-[#F4F4F5]'
                          : 'border-[#E4E4E7] bg-[#FFFFFF] hover:bg-[#FAFAFA]',
                      ].join(' ')}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#09090B]">
                          v{v.versionNumber} · {v.versionIdentifier}
                        </span>
                        <VerificationStatusBadge status={v.verificationStatus} />
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-[#52525B]">
                        {formatDateOrUnknown(v.validFrom)} → {formatDateOrUnknown(v.validUntil)}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Related Provision References */}
          <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
            <h2 className="border-b border-[#E4E4E7] pb-2.5 text-xs font-semibold uppercase tracking-wider text-[#71717A]">
              Cross-References ({provision.relatedProvisionRefs.length})
            </h2>
            {provision.relatedProvisionRefs.length === 0 ? (
              <p className="mt-3 text-xs text-[#71717A]">
                No statutory cross-references extracted from this provision text.
              </p>
            ) : (
              <ul className="mt-3 space-y-2 text-xs">
                {provision.relatedProvisionRefs.map((ref, idx) => (
                  <li
                    key={`${ref.relationType}-${ref.targetIdentifier}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      {ref.targetProvisionId ? (
                        <Link
                          to={`/provisions/${ref.targetProvisionId}`}
                          className="font-mono font-medium text-[#09090B] underline"
                        >
                          {ref.targetIdentifier}
                        </Link>
                      ) : (
                        <span className="font-mono font-medium text-[#09090B]">
                          {ref.targetIdentifier}
                        </span>
                      )}
                      <span className="ml-2 text-[11px] text-[#71717A]">
                        {ref.relationType}
                      </span>
                    </div>
                    <span className="shrink-0 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                      {ref.verified ? 'VERIFIED' : 'UNVERIFIED'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {/* Edit / Verify Metadata Modal */}
      {editOpen && activeVersion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-version-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
            <h2
              id="edit-version-modal-title"
              className="text-base font-semibold text-[#09090B]"
            >
              Edit / Verify Version Metadata (v{activeVersion.versionNumber})
            </h2>
            <p className="mt-1 text-xs text-[#52525B]">
              Use this controlled review form to correct PDF extraction typos, confirm verified
              effective dates, or update verification status. Original sourceDocumentId provenance is
              preserved.
            </p>

            <form onSubmit={(e) => void handleSaveEdit(e)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Version Identifier
                  </label>
                  <input
                    type="text"
                    required
                    value={editVersionIdentifier}
                    onChange={(e) => setEditVersionIdentifier(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Verification Status
                  </label>
                  <select
                    value={editVerificationStatus}
                    onChange={(e) =>
                      setEditVerificationStatus(e.target.value as VerificationStatus)
                    }
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  >
                    <option value="UNVERIFIED">UNVERIFIED</option>
                    <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                    <option value="VERIFIED">VERIFIED</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Valid From (blank = null)
                  </label>
                  <input
                    type="date"
                    value={editValidFrom}
                    onChange={(e) => setEditValidFrom(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Valid Until (blank = null)
                  </label>
                  <input
                    type="date"
                    value={editValidUntil}
                    onChange={(e) => setEditValidUntil(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Amendment Act / Notification
                  </label>
                  <input
                    type="text"
                    value={editAmendmentAct}
                    onChange={(e) => setEditAmendmentAct(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Official Amendment URL
                  </label>
                  <input
                    type="url"
                    value={editOfficialUrl}
                    onChange={(e) => setEditOfficialUrl(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#09090B]">
                  Effective Date Note
                </label>
                <input
                  type="text"
                  value={editDateNote}
                  onChange={(e) => setEditDateNote(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#09090B]">
                  Exact Verbatim Text
                </label>
                <textarea
                  rows={8}
                  required
                  value={editExactText}
                  onChange={(e) => setEditExactText(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-[#D4D4D8] p-2.5 font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-[#E4E4E7] pt-3">
                <button
                  type="button"
                  onClick={() => setEditOpen(false)}
                  className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-md bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Metadata'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Append-Only New Historical Version Modal */}
      {addVersionOpen && activeVersion && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-version-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
            <h2
              id="add-version-modal-title"
              className="text-base font-semibold text-[#09090B]"
            >
              Add Amended / Historical Version (Append-Only)
            </h2>
            <p className="mt-1 text-xs text-[#52525B]">
              Creates a new <code>ProvisionVersion</code> without overwriting any existing
              historical snapshot.
            </p>

            <form
              onSubmit={(e) => void handleCreateManualVersion(e)}
              className="mt-4 space-y-3.5"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Version Identifier (optional)
                  </label>
                  <input
                    type="text"
                    value={newVersionIdentifier}
                    onChange={(e) => setNewVersionIdentifier(e.target.value)}
                    placeholder="e.g. FA-2023-w.e.f-2023-04-01"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Amendment Source Act / Notification
                  </label>
                  <input
                    type="text"
                    value={newAmendmentAct}
                    onChange={(e) => setNewAmendmentAct(e.target.value)}
                    placeholder="e.g. Finance Act, 2023"
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Valid From (blank = null)
                  </label>
                  <input
                    type="date"
                    value={newValidFrom}
                    onChange={(e) => setNewValidFrom(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Valid Until (blank = null)
                  </label>
                  <input
                    type="date"
                    value={newValidUntil}
                    onChange={(e) => setNewValidUntil(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Official Amendment URL
                  </label>
                  <input
                    type="url"
                    value={newOfficialUrl}
                    onChange={(e) => setNewOfficialUrl(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#09090B]">
                    Effective Date Note
                  </label>
                  <input
                    type="text"
                    value={newDateNote}
                    onChange={(e) => setNewDateNote(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-[#D4D4D8] px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#52525B]">
                <input
                  type="checkbox"
                  checked={newClosePrior}
                  onChange={(e) => setNewClosePrior(e.target.checked)}
                />
                <span>
                  Set prior version&apos;s validUntil to 1 day before this version&apos;s validFrom
                </span>
              </label>

              <div>
                <label className="block text-xs font-medium text-[#09090B]">
                  Exact Verbatim Amended Text *
                </label>
                <textarea
                  rows={8}
                  required
                  value={newExactText}
                  onChange={(e) => setNewExactText(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-[#D4D4D8] p-2.5 font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-[#E4E4E7] pt-3">
                <button
                  type="button"
                  onClick={() => setAddVersionOpen(false)}
                  className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingVersion}
                  className="rounded-md bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
                >
                  {creatingVersion ? 'Appending...' : 'Append Version'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
