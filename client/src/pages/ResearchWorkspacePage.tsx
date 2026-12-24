import {
  AlertTriangle,
  BookOpen,
  ExternalLink,
  FileSearch,
  Info,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Send,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  analyzeResearchQuery,
  fetchResearchSession,
  submitResearchClarification,
} from '../api/research';
import { ClarificationCard } from '../components/ClarificationCard';
import { EmptyState } from '../components/EmptyState';
import { ExtractedFactsPanel } from '../components/ExtractedFactsPanel';
import { QueryPlanPreviewPanel } from '../components/QueryPlanPreviewPanel';
import { TemporalApplicabilityCard } from '../components/TemporalApplicabilityCard';
import type {
  ExtractedDates,
  MissingMaterialFact,
  ResearchMessageDTO,
  ResearchQueryPlan,
  ResearchSessionStatus,
  StructuredQueryRepresentation,
  TemporalResolution,
} from '../types/research';
import type { RetrievedCandidateProvenance } from '../types/retrieval';

export function ResearchWorkspacePage() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery =
    (location.state as { initialQuery?: string } | null)?.initialQuery ?? '';
  const urlSessionId = searchParams.get('sessionId');

  const [query, setQuery] = useState(initialQuery);
  const [drawerOpen, setDrawerOpen] = useState(true);

  const [sessionId, setSessionId] = useState<string | null>(urlSessionId);
  const [sessionTitle, setSessionTitle] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<ResearchSessionStatus | null>(null);
  const [structuredQuery, setStructuredQuery] = useState<StructuredQueryRepresentation | null>(
    null
  );
  const [clarificationQuestions, setClarificationQuestions] = useState<MissingMaterialFact[]>([]);
  const [temporalResolution, setTemporalResolution] = useState<TemporalResolution | null>(null);
  const [queryPlan, setQueryPlan] = useState<ResearchQueryPlan | null>(null);
  const [previewCandidates, setPreviewCandidates] = useState<RetrievedCandidateProvenance[]>([]);
  const [previewDegradedReasons, setPreviewDegradedReasons] = useState<string[]>([]);
  const [messages, setMessages] = useState<ResearchMessageDTO[]>([]);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isHydrating, setIsHydrating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Hydrate saved session when ?sessionId=... is present
  useEffect(() => {
    if (!urlSessionId) return;
    if (sessionId === urlSessionId && structuredQuery) return;

    let active = true;
    setIsHydrating(true);
    setErrorMessage(null);

    fetchResearchSession(urlSessionId)
      .then((res) => {
        if (!active) return;
        setSessionId(res.session.id);
        setSessionTitle(res.session.title);
        setSessionStatus(res.session.status);
        setQuery(res.session.originalQuery);
        setStructuredQuery(res.session.activeStructuredQuery);
        setTemporalResolution(res.session.activeTemporalResolution);
        setQueryPlan(res.session.activeQueryPlan);
        setClarificationQuestions(res.session.activeStructuredQuery?.missingMaterialFacts ?? []);
        setMessages(res.messages);
      })
      .catch((err) => {
        if (!active) return;
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load the saved research session.'
        );
      })
      .finally(() => {
        if (active) setIsHydrating(false);
      });

    return () => {
      active = false;
    };
  }, [urlSessionId, sessionId, structuredQuery]);

  const applyResponse = (res: {
    sessionId: string;
    title: string;
    status: ResearchSessionStatus;
    structuredQuery: StructuredQueryRepresentation;
    clarificationQuestions: MissingMaterialFact[];
    temporalResolution: TemporalResolution;
    queryPlan: ResearchQueryPlan;
    previewCandidates: RetrievedCandidateProvenance[];
    previewDegradedReasons: string[];
  }) => {
    setSessionId(res.sessionId);
    setSessionTitle(res.title);
    setSessionStatus(res.status);
    setStructuredQuery(res.structuredQuery);
    setClarificationQuestions(res.clarificationQuestions);
    setTemporalResolution(res.temporalResolution);
    setQueryPlan(res.queryPlan);
    setPreviewCandidates(res.previewCandidates ?? []);
    setPreviewDegradedReasons(res.previewDegradedReasons ?? []);
    setSearchParams({ sessionId: res.sessionId }, { replace: true });
  };

  const handleAnalyzeSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length < 5) {
      setErrorMessage('Enter a tax question of at least 5 characters before analyzing.');
      return;
    }

    setIsAnalyzing(true);
    setErrorMessage(null);
    try {
      const res = await analyzeResearchQuery({
        query: trimmed,
        includePreview: true,
      });
      applyResponse(res);
      setMessages([]);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Failed to analyze the research query. Please verify your API configuration.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleClarify = async (payload: {
    answers?: string;
    updatedFacts?: Record<string, string>;
    confirmedFactKeys?: string[];
    updatedDates?: Partial<ExtractedDates>;
    proceedWithAssumptions?: boolean;
  }) => {
    if (!sessionId) return;
    setIsUpdating(true);
    setErrorMessage(null);
    try {
      const res = await submitResearchClarification(sessionId, {
        ...payload,
        includePreview: true,
      });
      applyResponse(res);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to apply clarification update.'
      );
    } finally {
      setIsUpdating(false);
    }
  };

  const handleResetWorkspace = () => {
    setSessionId(null);
    setSessionTitle(null);
    setSessionStatus(null);
    setStructuredQuery(null);
    setClarificationQuestions([]);
    setTemporalResolution(null);
    setQueryPlan(null);
    setPreviewCandidates([]);
    setPreviewDegradedReasons([]);
    setMessages([]);
    setErrorMessage(null);
    setQuery('');
    setSearchParams({}, { replace: true });
  };

  return (
    <div className="flex h-full flex-col lg:flex-row">
      {/* Main Research Pane */}
      <div className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
                  Research Workspace
                </h1>
                {sessionStatus && (
                  <span
                    className={[
                      'rounded border px-2 py-0.5 font-mono text-[10px]',
                      sessionStatus === 'AWAITING_CLARIFICATION'
                        ? 'border-[#EAB308]/40 bg-[#FEFCE8] text-[#854D0E]'
                        : 'border-[#18181B]/25 bg-[#F4F4F5] text-[#09090B]',
                    ].join(' ')}
                  >
                    {sessionStatus}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-[13px] text-[#52525B]">
                {sessionTitle ??
                  'Phase 5: Query understanding, fact confirmation, temporal law resolution & retrieval planning.'}
              </p>
            </div>

            <div className="flex items-center gap-2">
              {sessionId && (
                <button
                  type="button"
                  onClick={handleResetWorkspace}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>New Query</span>
                </button>
              )}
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
                    <span>Hide Evidence</span>
                  </>
                ) : (
                  <>
                    <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Show Evidence</span>
                  </>
                )}
              </button>
            </div>
          </header>

          {/* Natural-Language Query Composer */}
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

              <form onSubmit={handleAnalyzeSubmit} className="space-y-3">
                <textarea
                  id="research-query-textarea"
                  rows={4}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder="Describe the taxpayer status, transaction, invoice/payment/credit date, FY/AY/Tax Year, notice date (if any), amounts, and question..."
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
                    disabled={isAnalyzing || isHydrating}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 disabled:opacity-60"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Analyzing Query...</span>
                      </>
                    ) : (
                      <>
                        <Send className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Analyze Query</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-3 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-relaxed text-[#991B1B]"
                >
                  {errorMessage}
                </div>
              )}
            </div>
          </section>

          {isHydrating && (
            <div className="mt-6 flex items-center gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 text-xs text-[#52525B]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Loading saved research session...</span>
            </div>
          )}

          {/* Phase 5 Results Stack */}
          {structuredQuery && temporalResolution && queryPlan ? (
            <div className="mt-6 space-y-4">
              {/* Missing-Fact Clarification Card */}
              {sessionStatus === 'AWAITING_CLARIFICATION' &&
                clarificationQuestions.length > 0 && (
                  <ClarificationCard
                    questions={clarificationQuestions}
                    isSubmitting={isUpdating}
                    onSubmitClarification={(answers) => handleClarify({ answers })}
                    onProceedWithAssumptions={(answers) =>
                      handleClarify({
                        answers: answers || undefined,
                        proceedWithAssumptions: true,
                      })
                    }
                  />
                )}

              {/* Ready banner when all critical facts are confirmed or explicitly assumed */}
              {sessionStatus === 'READY_FOR_RESEARCH' && (
                <div
                  role="status"
                  className="rounded-md border border-[#18181B]/20 bg-[#F4F4F5] px-4 py-3 text-xs leading-relaxed text-[#09090B]"
                >
                  <span className="font-semibold">Ready for Phase 6 Research Workflow.</span>{' '}
                  Facts, period analysis, and hybrid retrieval queries are prepared below.
                  End-to-end LangGraph orchestration and grounded legal answer synthesis connect in
                  Phase 6.
                </div>
              )}

              {/* Extracted Facts Panel (FR-03) */}
              <ExtractedFactsPanel
                structuredQuery={structuredQuery}
                isUpdating={isUpdating}
                onConfirmFact={(key) => handleClarify({ confirmedFactKeys: [key] })}
                onEditFact={(key, value) => handleClarify({ updatedFacts: { [key]: value } })}
                onUpdateDate={(field, value) =>
                  handleClarify({ updatedDates: { [field]: value || null } })
                }
              />

              {/* Temporal Applicability & Law Identification Card (FR-04) */}
              <TemporalApplicabilityCard temporal={temporalResolution} />

              {/* Collapsible Query Plan Preview Panel */}
              <QueryPlanPreviewPanel plan={queryPlan} />

              {/* Phase 6 placeholder */}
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
                  <span className="font-mono text-[11px] text-[#71717A]">Phase 6</span>
                </div>
                <p className="mt-3 text-[13px] leading-[1.65] text-[#52525B]">
                  No final legal answer is generated in Phase 5. The structured facts, temporal
                  applicability resolution, and retrieval plan above will feed directly into Phase
                  6&apos;s LangGraph workflow and Phase 7&apos;s claim-to-evidence verifier.
                </p>
              </section>

              {/* Lightweight Session Thread History when reloaded */}
              {messages.length > 0 && (
                <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
                  <h2 className="border-b border-[#E4E4E7] pb-2 text-xs font-semibold uppercase tracking-wider text-[#52525B]">
                    Session Thread ({messages.length})
                  </h2>
                  <ul className="mt-3 space-y-2 text-xs">
                    {messages.map((msg) => (
                      <li
                        key={msg.id}
                        className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-semibold text-[#52525B]">
                            {msg.role}
                          </span>
                          <span className="font-mono text-[10px] text-[#71717A]">
                            {new Date(msg.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-[#09090B]">{msg.content}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            !isHydrating && (
              <div className="mt-6 space-y-4">
                <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
                  <EmptyState
                    title="Submit a tax query to begin Phase 5 analysis"
                    description="TaxLens will extract supplied vs. inferred facts, flag missing material information, resolve the applicable fiscal period and candidate Act (1961 vs 2025 + Rules), and generate a deterministic retrieval query plan."
                  />
                </section>

                <section
                  aria-labelledby="caveats-heading"
                  className="rounded-lg border border-[#EAB308]/35 bg-[#FEFCE8] p-5"
                >
                  <div className="flex items-center justify-between border-b border-[#EAB308]/25 pb-3">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-[#854D0E]" aria-hidden="true" />
                      <h2 id="caveats-heading" className="text-sm font-semibold text-[#854D0E]">
                        Responsible Research Safeguards
                      </h2>
                    </div>
                    <span className="font-mono text-[11px] text-[#854D0E]">FR-03 / FR-04</span>
                  </div>
                  <p className="mt-3 text-[13px] leading-[1.65] text-[#854D0E]">
                    Inferred facts are never promoted silently to confirmed facts, and the temporal
                    resolver never assumes the Income-tax Act, 2025 applies merely because a notice
                    or proceeding date is after 1 April 2026.
                  </p>
                </section>
              </div>
            )
          )}
        </div>
      </div>

      {/* Right Collapsible Source Evidence Drawer (Preview Candidates) */}
      {drawerOpen && (
        <aside
          id="source-evidence-drawer"
          aria-label="Source evidence drawer"
          className="w-full shrink-0 border-t border-[#E4E4E7] bg-[#FFFFFF] p-5 lg:w-80 lg:border-l lg:border-t-0 xl:w-96"
        >
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#09090B]">Corpus Preview</h2>
            </div>
            <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
              {previewCandidates.length} preview{previewCandidates.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {previewDegradedReasons.length > 0 && (
              <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] p-3 text-[11px] leading-snug text-[#854D0E]">
                <p className="font-semibold">Corpus preview limited</p>
                <p className="mt-0.5">{previewDegradedReasons[0]}</p>
              </div>
            )}

            {previewCandidates.length === 0 ? (
              <EmptyState
                title="No corpus preview candidates"
                description="Dry-run matches from Phase 4's hybrid retriever will appear here once a query is analyzed and official documents are indexed in the corpus."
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
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#09090B] hover:underline"
                      >
                        Source <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </article>
              ))
            )}

            <div className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 text-xs leading-relaxed text-[#52525B]">
              <p className="font-medium text-[#09090B]">Evidence Integrity Rule</p>
              <p className="mt-1">
                Items listed above are unverified dry-run retrieval previews only — not verified
                citations in a final answer. Claim-to-evidence verification connects in Phase 7.
              </p>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}
