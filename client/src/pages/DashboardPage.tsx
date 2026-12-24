import { ArrowRight, BookOpen, Database, History, Info } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';

export function DashboardPage() {
  const [draftQuery, setDraftQuery] = useState('');
  const navigate = useNavigate();

  const handleStartResearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    navigate('/research', {
      state: { initialQuery: draftQuery.trim() },
    });
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="border-b border-[#E4E4E7] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
              Research Dashboard
            </h1>
            <p className="mt-1 text-[13px] text-[#52525B]">
              Indian income-tax research workspace — Income-tax Act, 1961 &amp; Income-tax Act,
              2025.
            </p>
          </div>
          <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#52525B]">
            Phase 1 · Shell
          </span>
        </div>
      </header>

      {/* Quick Start New Research Entry Box */}
      <section aria-labelledby="quick-research-heading" className="mt-6">
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 id="quick-research-heading" className="text-sm font-semibold text-[#09090B]">
              Start New Research
            </h2>
            <span className="font-mono text-[11px] text-[#71717A]">Natural-language intake</span>
          </div>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Describe the transaction, relevant dates (transaction date, FY/AY/Tax Year), parties,
            and compliance question.
          </p>

          <form onSubmit={handleStartResearch} className="mt-4 space-y-3">
            <label htmlFor="dashboard-query-input" className="sr-only">
              Tax research question
            </label>
            <textarea
              id="dashboard-query-input"
              rows={3}
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
              placeholder="Example: A resident individual sold unlisted shares in November 2025. Which Act, holding period, and tax rate rules apply?"
              className="block w-full resize-y rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2.5 text-sm leading-relaxed text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-1.5 text-xs text-[#71717A]">
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Avoid entering identifiable client details (PAN, full names) unless necessary.
                </span>
              </p>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
              >
                <span>Open in Workspace</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* Two-Column Empty-State Panels */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="recent-research-heading" className="flex flex-col">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 id="recent-research-heading" className="text-sm font-semibold text-[#09090B]">
              Recent Research
            </h2>
            <Link
              to="/history"
              className="text-xs font-medium text-[#52525B] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              View history
            </Link>
          </div>
          <EmptyState
            icon={<History className="h-4 w-4" aria-hidden="true" />}
            title="No saved research sessions"
            badge="0 sessions"
            description="Your saved research threads, extracted facts, and source-grounded notes will appear here once the research workflow and history persistence are connected in Phases 6–8."
            action={
              <Link
                to="/research"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              >
                Open Research Workspace
              </Link>
            }
          />
        </section>

        <section aria-labelledby="corpus-status-heading" className="flex flex-col">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 id="corpus-status-heading" className="text-sm font-semibold text-[#09090B]">
              Source Corpus Status
            </h2>
            <Link
              to="/sources"
              className="text-xs font-medium text-[#52525B] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              Inspect corpus
            </Link>
          </div>
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] pb-4">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                <span className="text-sm font-semibold text-[#09090B]">
                  No documents ingested yet
                </span>
              </div>
              <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
                0 indexed
              </span>
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-[#52525B]">
              The official corpus is empty in Phase 1. No synthetic or hardcoded legal provisions
              are loaded. Official Income Tax Department materials (Acts, Rules, Finance Acts,
              CBDT circulars, and notifications) will be ingested with provenance hashes in Phases
              2–4.
            </p>
            <div className="mt-4 flex items-center gap-3 text-xs text-[#71717A]">
              <span className="inline-flex items-center gap-1 font-mono">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                incometaxindia.gov.in (planned)
              </span>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
