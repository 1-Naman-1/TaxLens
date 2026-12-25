import {
  Check,
  Download,
  ExternalLink,
  History,
  Loader2,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  deleteResearchSession,
  downloadResearchReportPdf,
  fetchResearchHistory,
  renameResearchSession,
} from '../api/research';
import { EmptyState } from '../components/EmptyState';
import type { ResearchHistoryItem, ResearchSessionStatus } from '../types/research';

const STATUS_FILTERS: Array<{ label: string; value: ResearchSessionStatus | '' }> = [
  { label: 'All', value: '' },
  { label: 'Completed', value: 'COMPLETED' },
  { label: 'Awaiting Clarification', value: 'AWAITING_CLARIFICATION' },
  { label: 'Ready', value: 'READY_FOR_RESEARCH' },
  { label: 'Failed', value: 'FAILED' },
];

function SessionStatusBadge({ status }: { status: ResearchSessionStatus }) {
  const cls =
    status === 'FAILED'
      ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
      : status === 'AWAITING_CLARIFICATION'
        ? 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]'
        : status === 'COMPLETED'
          ? 'border-[#18181B]/25 bg-[#F4F4F5] text-[#09090B]'
          : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#52525B]';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] ${cls}`}>
      {status}
    </span>
  );
}

function VerificationSummaryBadge({ status }: { status: string | null }) {
  if (!status) {
    return <span className="font-mono text-[11px] text-[#71717A]">—</span>;
  }
  const cls =
    status === 'EVIDENCE_CHECKS_PASSED'
      ? 'border-[#18181B]/30 bg-[#FFFFFF] text-[#09090B]'
      : status === 'FAILED_VERIFICATION' || status === 'FAILED'
        ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
        : 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] ${cls}`}>
      {status}
    </span>
  );
}

export function HistoryPage() {
  const [items, setItems] = useState<ResearchHistoryItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ResearchSessionStatus | ''>('');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ResearchHistoryItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetchResearchHistory({
        search: activeSearch || undefined,
        status: statusFilter || undefined,
        page,
        limit: 20,
      });
      setItems(res.items);
      setTotalPages(res.pagination.totalPages);
      setTotal(res.pagination.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load research history.');
    } finally {
      setIsLoading(false);
    }
  }, [activeSearch, statusFilter, page]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleSearchSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setActiveSearch(searchInput.trim());
  };

  const handleStatusChange = (val: ResearchSessionStatus | '') => {
    setPage(1);
    setStatusFilter(val);
  };

  const beginRename = (item: ResearchHistoryItem) => {
    setActionError(null);
    setEditingId(item.id);
    setEditTitle(item.title);
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditTitle('');
  };

  const submitRename = async (sessionId: string) => {
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setActionError('Title cannot be empty.');
      return;
    }
    setSavingId(sessionId);
    setActionError(null);
    try {
      await renameResearchSession(sessionId, trimmed);
      setItems((prev) =>
        prev.map((it) => (it.id === sessionId ? { ...it, title: trimmed } : it))
      );
      setEditingId(null);
      setEditTitle('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to rename session.');
    } finally {
      setSavingId(null);
    }
  };

  const handleExportPdf = async (item: ResearchHistoryItem) => {
    setExportingId(item.id);
    setActionError(null);
    try {
      await downloadResearchReportPdf(item.id);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'PDF export failed for this session.'
      );
    } finally {
      setExportingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteItem) return;
    setDeletingId(confirmDeleteItem.id);
    setActionError(null);
    try {
      await deleteResearchSession(confirmDeleteItem.id);
      setConfirmDeleteItem(null);
      await loadHistory();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete session.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
            Research History
          </h1>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Reopen saved income-tax research notes, rename sessions, export PDFs, or delete records.
          </p>
        </div>
        <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#52525B]">
          {total} saved session{total === 1 ? '' : 's'}
        </span>
      </header>

      {/* Search & Status Filters */}
      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <form onSubmit={handleSearchSubmit} className="flex flex-1 items-center gap-2 max-w-md">
          <div className="flex flex-1 items-center gap-2 rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#71717A]" aria-hidden="true" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (e.target.value === '' && activeSearch !== '') {
                  setPage(1);
                  setActiveSearch('');
                }
              }}
              aria-label="Search saved research history"
              placeholder="Search by title or query text..."
              className="w-full bg-transparent text-xs text-[#09090B] placeholder:text-[#71717A] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.label}
                type="button"
                onClick={() => handleStatusChange(f.value)}
                className={[
                  'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900',
                  active
                    ? 'border-[#18181B] bg-[#18181B] text-[#FFFFFF]'
                    : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]',
                ].join(' ')}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {actionError && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
        >
          {actionError}
        </div>
      )}

      {/* List / Table */}
      <div className="mt-5">
        {isLoading ? (
          <div className="flex items-center gap-2 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-8 text-xs text-[#52525B] justify-center">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading saved research sessions...</span>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-lg border border-[#FCA5A5] bg-[#FEF2F2] p-5 text-xs text-[#991B1B]"
          >
            <p className="font-semibold">Unable to load research history</p>
            <p className="mt-1">{error}</p>
            <button
              type="button"
              onClick={() => void loadHistory()}
              className="mt-3 rounded-md border border-[#FCA5A5] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
            >
              Retry
            </button>
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<History className="h-4 w-4" aria-hidden="true" />}
            title={
              activeSearch || statusFilter
                ? 'No matching research sessions'
                : 'No saved research history yet'
            }
            badge="0 threads"
            description={
              activeSearch || statusFilter
                ? 'Try clearing your search term or status filter to view all saved research sessions.'
                : 'Submit a tax question in the Research Workspace to create your first saved session.'
            }
            action={
              activeSearch || statusFilter ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveSearch('');
                    setStatusFilter('');
                    setPage(1);
                  }}
                  className="inline-flex items-center rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                >
                  Clear filters
                </button>
              ) : (
                <Link
                  to="/research"
                  className="inline-flex items-center rounded-md bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A]"
                >
                  Start New Research
                </Link>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
            <table className="min-w-full divide-y divide-[#E4E4E7] text-left text-xs">
              <thead className="bg-[#FAFAFA] text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
                <tr>
                  <th className="px-4 py-3">Research Session</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">Candidate Act</th>
                  <th className="px-3 py-3">Verification</th>
                  <th className="px-3 py-3 text-right">Sources</th>
                  <th className="px-3 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E4E7]">
                {items.map((item) => {
                  const isEditing = editingId === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-[#FAFAFA]/80">
                      <td className="max-w-xs px-4 py-3 align-top">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              maxLength={200}
                              autoFocus
                              aria-label="New session title"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  void submitRename(item.id);
                                } else if (e.key === 'Escape') {
                                  cancelRename();
                                }
                              }}
                              className="w-full rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                            />
                            <button
                              type="button"
                              disabled={savingId === item.id}
                              onClick={() => void submitRename(item.id)}
                              aria-label="Save title"
                              className="rounded border border-[#18181B] bg-[#18181B] p-1 text-[#FFFFFF] hover:bg-[#27272A]"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={cancelRename}
                              aria-label="Cancel rename"
                              className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5]"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <Link
                              to={`/research/${item.id}`}
                              className="font-semibold text-[#09090B] hover:underline"
                            >
                              {item.title}
                            </Link>
                            <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#71717A]">
                              {item.originalQuery}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <SessionStatusBadge status={item.status} />
                      </td>
                      <td className="px-3 py-3 align-top text-[11px] text-[#52525B]">
                        {item.candidateActs.length > 0 ? (
                          <div className="space-y-0.5">
                            {item.candidateActs.slice(0, 2).map((act) => (
                              <span key={act} className="block truncate max-w-[160px]" title={act}>
                                {act}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="font-mono text-[#71717A]">—</span>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <VerificationSummaryBadge status={item.latestVerificationStatus} />
                      </td>
                      <td className="px-3 py-3 align-top text-right font-mono text-[#09090B]">
                        {item.sourceCount}
                      </td>
                      <td className="px-3 py-3 align-top whitespace-nowrap font-mono text-[11px] text-[#71717A]">
                        {new Date(item.updatedAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to={`/research/${item.id}`}
                            title="Reopen session"
                            className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5]"
                          >
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            <span>Reopen</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => beginRename(item)}
                            title="Rename session"
                            aria-label={`Rename ${item.title}`}
                            className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={exportingId === item.id || item.latestVerificationStatus === null}
                            onClick={() => void handleExportPdf(item)}
                            title={
                              item.latestVerificationStatus === null
                                ? 'Run research before exporting PDF'
                                : 'Export PDF report'
                            }
                            aria-label={`Export PDF for ${item.title}`}
                            className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {exportingId === item.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActionError(null);
                              setConfirmDeleteItem(item);
                            }}
                            title="Delete session"
                            aria-label={`Delete ${item.title}`}
                            className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:border-[#FCA5A5] hover:bg-[#FEF2F2] hover:text-[#991B1B]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between text-xs text-[#52525B]">
            <span className="font-mono">
              Page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1 font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1 font-medium text-[#09090B] hover:bg-[#F4F4F5] disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {confirmDeleteItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-session-title"
        >
          <div className="w-full max-w-md rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
            <h2 id="delete-session-title" className="text-sm font-semibold text-[#09090B]">
              Delete Research Session?
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#52525B]">
              This will permanently delete{' '}
              <span className="font-semibold text-[#09090B]">{confirmDeleteItem.title}</span> along
              with all associated messages and saved research results. This action cannot be undone.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingId !== null}
                onClick={() => setConfirmDeleteItem(null)}
                className="rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingId !== null}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#991B1B] px-3 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#7F1D1D] disabled:opacity-60"
              >
                {deletingId && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>Delete permanently</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
