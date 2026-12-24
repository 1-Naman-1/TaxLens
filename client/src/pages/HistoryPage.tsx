import { History, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';

export function HistoryPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
            Research History
          </h1>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Saved Indian income-tax research threads, source references, and PDF exports.
          </p>
        </div>
        <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#52525B]">
          FR-12 · Phase 6–8
        </span>
      </header>

      <div className="mt-6">
        <div className="mb-4 flex items-center gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs text-[#71717A]">
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <input
            type="search"
            disabled
            aria-label="Filter saved research history (available in Phase 8)"
            placeholder="Search saved research by title, section, or assessment year (available in Phase 8)..."
            className="w-full bg-transparent text-xs text-[#09090B] placeholder:text-[#71717A] disabled:cursor-not-allowed"
          />
        </div>

        <EmptyState
          icon={<History className="h-4 w-4" aria-hidden="true" />}
          title="No saved research history yet"
          badge="0 threads"
          description="Research session persistence, reopening previous threads, deletion controls, and PDF report export are scheduled for Phases 6–8."
          action={
            <Link
              to="/research"
              className="inline-flex items-center rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              Go to Research Workspace
            </Link>
          }
        />
      </div>
    </div>
  );
}
