import { ArrowRight, BookOpen, Database, History, Info } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchSources } from '../api/sources';
import { EmptyState } from '../components/EmptyState';
import type { CorpusStats } from '../types/sources';

export function DashboardPage() {
  const [draftQuery, setDraftQuery] = useState('');
  const [corpusStats, setCorpusStats] = useState<CorpusStats | null>(null);
  const [corpusError, setCorpusError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    fetchSources()
      .then((res) => {
        if (active) {
          setCorpusStats(res.stats);
          setCorpusError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setCorpusError(err instanceof Error ? err.message : 'Unable to fetch corpus status.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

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
            Phase 5 · Query Planner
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

      {/* Two-Column Summary Panels */}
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
              Manage corpus
            </Link>
          </div>
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
            <div className="flex items-start justify-between gap-3 border-b border-[#E4E4E7] pb-4">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                <span className="text-sm font-semibold text-[#09090B]">
                  {corpusStats
                    ? corpusStats.totalDocuments === 0
                      ? 'No documents ingested yet'
                      : `${corpusStats.totalDocuments} official source document${
                          corpusStats.totalDocuments === 1 ? '' : 's'
                        }`
                    : 'Loading corpus status...'}
                </span>
              </div>
              <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
                {corpusStats ? `${corpusStats.extractedCount} extracted` : '—'}
              </span>
            </div>

            {corpusError ? (
              <p className="mt-3 text-xs text-[#991B1B]">{corpusError}</p>
            ) : corpusStats ? (
              <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                  <dt className="text-[11px] text-[#71717A]">Total Docs</dt>
                  <dd className="mt-1 font-mono text-base font-semibold text-[#09090B]">
                    {corpusStats.totalDocuments}
                  </dd>
                </div>
                <div className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-2.5">
                  <dt className="text-[11px] text-[#71717A]">Extracted</dt>
                  <dd className="mt-1 font-mono text-base font-semibold text-[#09090B]">
                    {corpusStats.extractedCount}
                  </dd>
                </div>
                <div className="rounded border border-[#E4E4E7] bg-[#FEFCE8] p-2.5">
                  <dt className="text-[11px] text-[#854D0E]">Needs Review</dt>
                  <dd className="mt-1 font-mono text-base font-semibold text-[#854D0E]">
                    {corpusStats.needsReviewCount}
                  </dd>
                </div>
                <div className="rounded border border-[#FCA5A5] bg-[#FEF2F2] p-2.5">
                  <dt className="text-[11px] text-[#991B1B]">Failed Jobs</dt>
                  <dd className="mt-1 font-mono text-base font-semibold text-[#991B1B]">
                    {corpusStats.failedJobsCount}
                  </dd>
                </div>
              </dl>
            ) : null}

            <div className="mt-4 flex items-center justify-between text-xs text-[#71717A]">
              <span className="inline-flex items-center gap-1 font-mono">
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                incometaxindia.gov.in · indiacode.nic.in
              </span>
              <Link
                to="/sources"
                className="font-medium text-[#09090B] hover:underline"
              >
                Open Corpus →
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
