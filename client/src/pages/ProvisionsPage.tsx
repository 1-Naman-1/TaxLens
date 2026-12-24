import {
  AlertCircle,
  ChevronRight,
  GitBranch,
  Scale,
  Search,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { fetchProvisions } from '../api/provisions';
import { EmptyState } from '../components/EmptyState';
import { SourceTierBadge, VerificationStatusBadge } from '../components/StatusBadge';
import {
  PROVISION_TYPE_LABELS,
  type ProvisionListItem,
  type ProvisionType,
} from '../types/provisions';
import { DOCUMENT_TYPE_LABELS, type LegalDocumentType } from '../types/sources';

function formatDateOrUnknown(iso: string | null): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toISOString().slice(0, 10);
}

function getHierarchyDepth(hierarchyPath: string[]): number {
  // hierarchyPath[0] is Act/Rules name; depth 0 for top-level under Act
  return Math.max(0, hierarchyPath.length - 2);
}

export function ProvisionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const documentIdParam = searchParams.get('documentId') ?? '';

  const [provisions, setProvisions] = useState<ProvisionListItem[]>([]);
  const [actsOrRules, setActsOrRules] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAct, setSelectedAct] = useState('');
  const [selectedDocType, setSelectedDocType] = useState<LegalDocumentType | ''>('');
  const [selectedProvisionType, setSelectedProvisionType] = useState<ProvisionType | ''>('');

  const loadProvisions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchProvisions({
        actOrRulesName: selectedAct || undefined,
        documentType: selectedDocType || undefined,
        provisionType: selectedProvisionType || undefined,
        search: searchTerm || undefined,
        documentId: documentIdParam || undefined,
        limit: 150,
      });
      setProvisions(res.provisions);
      setTotal(res.pagination.total);
      setActsOrRules(res.facets.actsOrRules);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to load provisions.');
    } finally {
      setLoading(false);
    }
  }, [selectedAct, selectedDocType, selectedProvisionType, searchTerm, documentIdParam]);

  useEffect(() => {
    void loadProvisions();
  }, [loadProvisions]);

  const groupedByAct = useMemo(() => {
    const groups = new Map<string, ProvisionListItem[]>();
    for (const item of provisions) {
      const key = item.actOrRulesName || 'Uncategorized';
      const list = groups.get(key) ?? [];
      list.push(item);
      groups.set(key, list);
    }
    return Array.from(groups.entries());
  }, [provisions]);

  const clearDocumentFilter = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('documentId');
    setSearchParams(next);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
            Provisions &amp; Statutory Hierarchy
          </h1>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Structured provisions parsed from official corpus documents with immutable version
            history.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 font-mono text-[11px] text-[#52525B]">
            {total} provision{total === 1 ? '' : 's'}
          </span>
          <Link
            to="/sources"
            className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
          >
            Parse from Sources
          </Link>
        </div>
      </header>

      <div className="mt-6 space-y-5">
        {documentIdParam && (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs">
            <span className="font-mono text-[#09090B]">
              Filtered by Source Document ID: <span className="text-[#52525B]">{documentIdParam}</span>
            </span>
            <button
              type="button"
              onClick={clearDocumentFilter}
              className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 text-[11px] font-medium text-[#09090B] hover:bg-[#E4E4E7]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              <span>Clear filter</span>
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {/* Filters */}
        <section
          aria-label="Provision filters"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-3.5"
        >
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#71717A]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search section/rule identifier, heading, or provisionKey..."
              className="block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] py-1.5 pl-8 pr-3 text-xs text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            />
          </div>

          <select
            aria-label="Filter by Act or Rules"
            value={selectedAct}
            onChange={(e) => setSelectedAct(e.target.value)}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Acts / Rules / Sources</option>
            {actsOrRules.map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by source tier"
            value={selectedDocType}
            onChange={(e) => setSelectedDocType(e.target.value as LegalDocumentType | '')}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Source Tiers</option>
            {Object.entries(DOCUMENT_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by provision type"
            value={selectedProvisionType}
            onChange={(e) => setSelectedProvisionType(e.target.value as ProvisionType | '')}
            className="rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
          >
            <option value="">All Structural Levels</option>
            {Object.entries(PROVISION_TYPE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </section>

        {/* Results */}
        {loading ? (
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 font-mono text-xs text-[#52525B]">
            Loading structured provisions...
          </div>
        ) : provisions.length === 0 ? (
          <EmptyState
            icon={<Scale className="h-4 w-4" aria-hidden="true" />}
            title="No parsed provisions found"
            badge="0 provisions"
            description="Ingest an official Income-tax Act, Rules, or Circular document on the Sources page and click Parse Provisions to build the structured provision tree."
            action={
              <Link
                to="/sources"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Go to Sources &amp; Parse</span>
              </Link>
            }
          />
        ) : (
          <div className="space-y-6">
            {groupedByAct.map(([actName, items]) => {
              const first = items[0]!;
              return (
                <section
                  key={actName}
                  className="overflow-hidden rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] bg-[#F4F4F5] px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-sm font-semibold text-[#09090B]">{actName}</h2>
                      <SourceTierBadge
                        tier={first.sourceTier}
                        documentType={first.documentType}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-[#52525B]">
                      {items.length} node{items.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <ul className="divide-y divide-[#E4E4E7]">
                    {items.map((prov) => {
                      const depth = getHierarchyDepth(prov.hierarchyPath);
                      const paddingLeftPx = 16 + Math.min(depth, 4) * 20;
                      const latest = prov.latestVersion;

                      return (
                        <li key={prov.id} className="hover:bg-[#FAFAFA]">
                          <Link
                            to={`/provisions/${prov.id}`}
                            style={{ paddingLeft: `${paddingLeftPx}px` }}
                            className="flex flex-wrap items-center justify-between gap-3 py-3 pr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#52525B]">
                                  {PROVISION_TYPE_LABELS[prov.provisionType]}
                                </span>
                                <span className="font-mono text-xs font-semibold text-[#09090B]">
                                  {prov.identifier}
                                </span>
                                {prov.heading && (
                                  <span className="truncate text-[13px] text-[#09090B]">
                                    — {prov.heading}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#71717A]">
                                <span className="font-mono">{prov.provisionKey}</span>
                                <span>·</span>
                                <span>
                                  {prov.versionCount} version{prov.versionCount === 1 ? '' : 's'}
                                </span>
                                {latest && (
                                  <>
                                    <span>·</span>
                                    <span className="font-mono">
                                      validFrom: {formatDateOrUnknown(latest.validFrom)} · validUntil:{' '}
                                      {formatDateOrUnknown(latest.validUntil)}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5">
                              {latest && (
                                <VerificationStatusBadge status={latest.verificationStatus} />
                              )}
                              <ChevronRight
                                className="h-4 w-4 shrink-0 text-[#71717A]"
                                aria-hidden="true"
                              />
                            </div>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
