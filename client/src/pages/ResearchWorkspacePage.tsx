import {
  AlertTriangle,
  BookOpen,
  CalendarClock,
  FileSearch,
  Info,
  ListChecks,
  PanelRightClose,
  PanelRightOpen,
  Send,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';

export function ResearchWorkspacePage() {
  const location = useLocation();
  const initialQuery =
    (location.state as { initialQuery?: string } | null)?.initialQuery ?? '';

  const [query, setQuery] = useState(initialQuery);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [phaseNotice, setPhaseNotice] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!query.trim()) {
      setPhaseNotice('Enter a tax question or scenario before submitting.');
      return;
    }
    setPhaseNotice(
      'Query captured in the Phase 1 workspace shell. Live fact extraction, temporal law resolution, official corpus retrieval, and AI synthesis will be connected in Phases 2–6.'
    );
  };

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* Main Research Pane */}
      <div className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
                Research Workspace
              </h1>
              <p className="mt-1 text-[13px] text-[#52525B]">
                Structured Indian income-tax analysis with source-backed evidence tracking.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen((prev) => !prev)}
              aria-expanded={drawerOpen}
              aria-controls="source-evidence-drawer"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#09090B] hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              {drawerOpen ? (
                <>
                  <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Hide Evidence Drawer</span>
                </>
              ) : (
                <>
                  <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Show Evidence Drawer</span>
                </>
              )}
            </button>
          </header>

          {/* Natural-Language Query Input */}
          <section aria-labelledby="query-input-heading" className="mt-6">
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
              <div className="mb-2 flex items-center justify-between">
                <label
                  id="query-input-heading"
                  htmlFor="research-query-textarea"
                  className="text-xs font-semibold uppercase tracking-wider text-[#52525B]"
                >
                  Tax Research Query
                </label>
                <span className="font-mono text-[11px] text-[#71717A]">
                  1961 Act / 2025 Act
                </span>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <textarea
                  id="research-query-textarea"
                  rows={4}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (phaseNotice) setPhaseNotice(null);
                  }}
                  placeholder="Describe the taxpayer status, transaction, payment/credit date, financial or assessment year, amounts, and question..."
                  className="block w-full resize-y rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2.5 text-sm leading-relaxed text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1"
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="flex items-start gap-1.5 text-xs text-[#71717A]">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Privacy reminder: avoid entering identifiable client data (such as PAN,
                      Aadhaar, or client names) unless necessary.
                    </span>
                  </p>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Submit Query</span>
                  </button>
                </div>
              </form>

              {phaseNotice && (
                <div
                  role="status"
                  className="mt-3 rounded-md border border-[#E4E4E7] bg-[#F4F4F5] px-3 py-2.5 text-xs leading-relaxed text-[#52525B]"
                >
                  {phaseNotice}
                </div>
              )}
            </div>
          </section>

          {/* Structured Placeholder Sections */}
          <div className="mt-6 space-y-4">
            <section
              aria-labelledby="extracted-facts-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="flex items-center gap-2">
                  <ListChecks className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                  <h2 id="extracted-facts-heading" className="text-sm font-semibold text-[#09090B]">
                    Extracted Facts
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#71717A]">FR-03 · Pending</span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.65] text-[#52525B]">
                No query analysed yet. Supplied facts, inferred details, and missing-fact
                clarification prompts will appear separately here so assumptions are never silently
                treated as confirmed facts.
              </p>
            </section>

            <section
              aria-labelledby="applicable-law-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                  <h2 id="applicable-law-heading" className="text-sm font-semibold text-[#09090B]">
                    Applicable Law &amp; Period
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#71717A]">FR-04 · Pending</span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.65] text-[#52525B]">
                Temporal framework selection (Income-tax Act, 1961 vs. Income-tax Act, 2025, Rules,
                amendment commencement dates, and transitional provisions) will appear here once
                Phase 5 is implemented.
              </p>
            </section>

            <section
              aria-labelledby="research-analysis-heading"
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
            >
              <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <div className="flex items-center gap-2">
                  <FileSearch className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
                  <h2
                    id="research-analysis-heading"
                    className="text-sm font-semibold text-[#09090B]"
                  >
                    Research Analysis
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#71717A]">FR-09 · Pending</span>
              </div>
              <div className="mt-3">
                <EmptyState
                  title="Awaiting source-grounded analysis"
                  description="Structured conclusion, relevant section/rule breakdown, and reasoning linked directly to indexed official passages will render in this section."
                />
              </div>
            </section>

            <section
              aria-labelledby="caveats-heading"
              className="rounded-lg border border-[#EAB308]/35 bg-[#FEFCE8] p-5"
            >
              <div className="flex items-center justify-between border-b border-[#EAB308]/25 pb-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-[#854D0E]" aria-hidden="true" />
                  <h2 id="caveats-heading" className="text-sm font-semibold text-[#854D0E]">
                    Caveats &amp; Verification Checks
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#854D0E]">FR-08 / Sec 13</span>
              </div>
              <p className="mt-3 text-[13px] leading-[1.65] text-[#854D0E]">
                Unresolved applicability questions, missing facts, corpus coverage limits, and
                specific points requiring Chartered Accountant review will be surfaced here.
              </p>
            </section>
          </div>
        </div>
      </div>

      {/* Right Collapsible Source Evidence Drawer */}
      {drawerOpen && (
        <aside
          id="source-evidence-drawer"
          aria-label="Source evidence drawer"
          className="w-full shrink-0 border-t border-[#E4E4E7] bg-[#FFFFFF] p-5 lg:w-80 lg:border-l lg:border-t-0 xl:w-96"
        >
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#09090B]">Source Evidence</h2>
            </div>
            <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
              0 citations
            </span>
          </div>

          <div className="mt-4 space-y-4">
            <EmptyState
              title="No source citations loaded"
              description="Cited official provisions, verbatim statutory excerpts, effective-date metadata, and direct official source links will appear in this drawer once Phases 2–6 (ingestion, hybrid retrieval, and citation verification) are connected."
            />

            <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#52525B]">
              <p className="font-medium text-[#09090B]">Evidence Integrity Rule</p>
              <p className="mt-1">
                In accordance with PRD Section 11.3, TaxLens never displays a citation as verified
                merely because a URL exists. Verification badges reflect claim-to-source checks
                against the indexed official corpus.
              </p>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
