import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  GitCompare,
  Info,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import {
  compareProvisionVersionsApi,
  fetchProvisionDetail,
} from '../api/provisions';
import { EmptyState } from '../components/EmptyState';
import { SourceTierBadge, VerificationStatusBadge } from '../components/StatusBadge';
import type {
  ProvisionComparisonResponse,
  ProvisionDetailResponse,
} from '../types/provisions';

function formatDateOrUnknown(iso: string | null): string {
  if (!iso) return 'Unknown (null)';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown (null)';
  return d.toISOString().slice(0, 10);
}

type DiffLayout = 'unified' | 'split';

export function ProvisionComparePage() {
  const { id } = useParams<{ id: string }>();

  const [detail, setDetail] = useState<ProvisionDetailResponse | null>(null);
  const [v1Id, setV1Id] = useState('');
  const [v2Id, setV2Id] = useState('');
  const [layout, setLayout] = useState<DiffLayout>('unified');
  const [comparison, setComparison] = useState<ProvisionComparisonResponse['comparison'] | null>(
    null
  );

  const [loadingDetail, setLoadingDetail] = useState(true);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;
    setLoadingDetail(true);
    setError(null);

    fetchProvisionDetail(id)
      .then((res) => {
        if (!active) return;
        setDetail(res);
        // versions come newest-to-oldest: default base = older (second newest), target = newest
        if (res.versions.length >= 2) {
          setV1Id(res.versions[1]!.id);
          setV2Id(res.versions[0]!.id);
        } else if (res.versions.length === 1) {
          setV1Id(res.versions[0]!.id);
          setV2Id(res.versions[0]!.id);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiClientError ? err.message : 'Unable to load provision versions.'
        );
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
    };
  }, [id]);

  const runComparison = useCallback(async () => {
    if (!id || !v1Id || !v2Id || !detail || detail.versions.length < 2) {
      setComparison(null);
      return;
    }
    setLoadingDiff(true);
    setError(null);
    try {
      const res = await compareProvisionVersionsApi(id, v1Id, v2Id);
      setComparison(res.comparison);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to compute diff.');
    } finally {
      setLoadingDiff(false);
    }
  }, [id, v1Id, v2Id, detail]);

  useEffect(() => {
    void runComparison();
  }, [runComparison]);

  if (loadingDetail) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 font-mono text-xs text-[#52525B]">
          Loading provision comparison...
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
  const { provision, versions } = detail;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="border-b border-[#E4E4E7] pb-4">
        <div className="flex items-center gap-2 text-xs text-[#52525B]">
          <Link
            to={`/provisions/${provision.id}`}
            className="inline-flex items-center gap-1 font-medium text-[#09090B] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to {provision.identifier}</span>
          </Link>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <SourceTierBadge tier={provision.sourceTier} documentType={provision.documentType} />
              <span className="font-mono text-[11px] text-[#71717A]">
                {provision.provisionKey}
              </span>
            </div>
            <h1 className="mt-2 text-xl font-semibold tracking-tight text-[#09090B]">
              Amendment Comparison — {provision.identifier}
              {provision.heading ? ` (${provision.heading})` : ''}
            </h1>
            <p className="mt-0.5 text-[13px] text-[#52525B]">{provision.actOrRulesName}</p>
          </div>

          {versions.length >= 2 && (
            <div className="inline-flex rounded-md border border-[#E4E4E7] bg-[#F4F4F5] p-0.5">
              <button
                type="button"
                onClick={() => setLayout('unified')}
                className={[
                  'rounded px-2.5 py-1 text-xs font-medium',
                  layout === 'unified'
                    ? 'bg-[#FFFFFF] text-[#09090B]'
                    : 'text-[#52525B] hover:text-[#09090B]',
                ].join(' ')}
              >
                Unified Diff
              </button>
              <button
                type="button"
                onClick={() => setLayout('split')}
                className={[
                  'rounded px-2.5 py-1 text-xs font-medium',
                  layout === 'split'
                    ? 'bg-[#FFFFFF] text-[#09090B]'
                    : 'text-[#52525B] hover:text-[#09090B]',
                ].join(' ')}
              >
                Side-by-Side
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="mt-6 space-y-5">
        {versions.length < 2 ? (
          <EmptyState
            icon={<GitCompare className="h-4 w-4" aria-hidden="true" />}
            title="Only one version recorded for this provision"
            badge={`${versions.length} version`}
            description="No historical amendment comparison is available yet. When an amended Act, Rules update, or Finance Act version of this provision is ingested or appended, historical versions are preserved side-by-side for comparison."
            action={
              <Link
                to={`/provisions/${provision.id}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                Return to Provision Detail
              </Link>
            }
          />
        ) : (
          <>
            {/* Version Selectors */}
            <section className="grid grid-cols-1 gap-4 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="compare-v1"
                  className="block text-xs font-semibold text-[#09090B]"
                >
                  Version A (Base / Prior)
                </label>
                <select
                  id="compare-v1"
                  value={v1Id}
                  onChange={(e) => setV1Id(e.target.value)}
                  className="mt-1.5 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                >
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.versionIdentifier} (from:{' '}
                      {formatDateOrUnknown(v.validFrom)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="compare-v2"
                  className="block text-xs font-semibold text-[#09090B]"
                >
                  Version B (Target / Amended)
                </label>
                <select
                  id="compare-v2"
                  value={v2Id}
                  onChange={(e) => setV2Id(e.target.value)}
                  className="mt-1.5 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
                >
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>
                      v{v.versionNumber} · {v.versionIdentifier} (from:{' '}
                      {formatDateOrUnknown(v.validFrom)})
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
              >
                {error}
              </div>
            )}

            {loadingDiff && (
              <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4 font-mono text-xs text-[#52525B]">
                Computing word-level statutory diff...
              </div>
            )}

            {comparison && (
              <>
                {/* Explicit Legal Applicability Caveat */}
                <div className="rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-4 py-3 text-xs text-[#09090B]">
                  <div className="flex items-center gap-2 font-semibold">
                    <Info className="h-4 w-4 shrink-0 text-[#52525B]" aria-hidden="true" />
                    <span>Textual Diff vs. Legal Applicability</span>
                  </div>
                  <p className="mt-1 leading-relaxed text-[#52525B]">
                    {comparison.legalApplicabilityCaveat}
                  </p>
                </div>

                {/* Completeness / Unverified Date Warning */}
                {comparison.completenessWarnings.length > 0 && (
                  <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] px-4 py-3 text-xs text-[#854D0E]">
                    <div className="flex items-center gap-2 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Incomplete or Unverified Historical Metadata</span>
                    </div>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5">
                      {comparison.completenessWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Provenance Cards for Version A & Version B */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {[
                    { label: 'Version A (Base)', item: comparison.baseVersion },
                    { label: 'Version B (Target)', item: comparison.targetVersion },
                  ].map(({ label, item }) => (
                    <div
                      key={label}
                      className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-2">
                        <span className="font-semibold text-[#09090B]">
                          {label}: v{item.version.versionNumber} · {item.version.versionIdentifier}
                        </span>
                        <VerificationStatusBadge status={item.version.verificationStatus} />
                      </div>
                      <dl className="mt-2.5 space-y-1.5">
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#71717A]">Valid From</dt>
                          <dd className="font-mono text-[#09090B]">
                            {formatDateOrUnknown(item.version.validFrom)}
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-[#71717A]">Valid Until</dt>
                          <dd className="font-mono text-[#09090B]">
                            {formatDateOrUnknown(item.version.validUntil)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-[#71717A]">Amendment Source</dt>
                          <dd className="mt-0.5 text-[#09090B]">
                            {item.version.amendmentSourceRef?.amendmentActOrNotification ??
                              item.sourceDocument?.amendmentInfo ??
                              'Not specified'}
                          </dd>
                        </div>
                        {(item.version.amendmentSourceRef?.officialUrl ||
                          item.sourceDocument?.officialUrl) && (
                          <div>
                            <a
                              href={
                                item.version.amendmentSourceRef?.officialUrl ??
                                item.sourceDocument?.officialUrl ??
                                '#'
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#09090B] underline"
                            >
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                              <span>Official Source Document</span>
                            </a>
                          </div>
                        )}
                      </dl>
                    </div>
                  ))}
                </div>

                {/* Diff Render */}
                <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-[#71717A]">
                      {layout === 'unified'
                        ? 'Unified Word-Level Comparison'
                        : 'Side-by-Side Comparison'}
                    </h2>
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      <span className="rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 text-[#991B1B]">
                        −{comparison.stats.removedParts} removed
                      </span>
                      <span className="rounded border border-[#86EFAC] bg-[#F0FDF4] px-1.5 py-0.5 text-[#166534]">
                        +{comparison.stats.addedParts} added
                      </span>
                    </div>
                  </div>

                  {!comparison.stats.hasTextChanges && (
                    <p className="mt-3 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 text-xs text-[#52525B]">
                      The two selected versions have identical wording.
                    </p>
                  )}

                  {layout === 'unified' ? (
                    <div className="mt-4 max-w-[72ch] whitespace-pre-wrap text-[14px] leading-[1.75] text-[#09090B]">
                      {comparison.wordDiff.map((hunk, idx) => {
                        if (hunk.type === 'added') {
                          return (
                            <ins
                              key={idx}
                              className="rounded-sm border-b border-[#86EFAC] bg-[#F0FDF4] px-0.5 text-[#166534] no-underline"
                            >
                              {hunk.value}
                            </ins>
                          );
                        }
                        if (hunk.type === 'removed') {
                          return (
                            <del
                              key={idx}
                              className="rounded-sm border-b border-[#FCA5A5] bg-[#FEF2F2] px-0.5 text-[#991B1B] line-through"
                            >
                              {hunk.value}
                            </del>
                          );
                        }
                        return <span key={idx}>{hunk.value}</span>;
                      })}
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
                      <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4">
                        <div className="mb-2 border-b border-[#E4E4E7] pb-1.5 font-mono text-[11px] font-semibold text-[#52525B]">
                          Version A · v{comparison.baseVersion.version.versionNumber}
                        </div>
                        <div className="whitespace-pre-wrap text-[13.5px] leading-[1.68] text-[#09090B]">
                          {comparison.wordDiff
                            .filter((h) => h.type !== 'added')
                            .map((hunk, idx) =>
                              hunk.type === 'removed' ? (
                                <del
                                  key={idx}
                                  className="rounded-sm border-b border-[#FCA5A5] bg-[#FEF2F2] px-0.5 text-[#991B1B] line-through"
                                >
                                  {hunk.value}
                                </del>
                              ) : (
                                <span key={idx}>{hunk.value}</span>
                              )
                            )}
                        </div>
                      </div>

                      <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-4">
                        <div className="mb-2 border-b border-[#E4E4E7] pb-1.5 font-mono text-[11px] font-semibold text-[#52525B]">
                          Version B · v{comparison.targetVersion.version.versionNumber}
                        </div>
                        <div className="whitespace-pre-wrap text-[13.5px] leading-[1.68] text-[#09090B]">
                          {comparison.wordDiff
                            .filter((h) => h.type !== 'removed')
                            .map((hunk, idx) =>
                              hunk.type === 'added' ? (
                                <ins
                                  key={idx}
                                  className="rounded-sm border-b border-[#86EFAC] bg-[#F0FDF4] px-0.5 text-[#166534] no-underline"
                                >
                                  {hunk.value}
                                </ins>
                              ) : (
                                <span key={idx}>{hunk.value}</span>
                              )
                            )}
                        </div>
                      </div>
                    </div>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
