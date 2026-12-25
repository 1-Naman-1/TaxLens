import {
  AlertTriangle,
  Info,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Play,
  RotateCcw,
  Send,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  analyzeResearchQuery,
  fetchResearchSession,
  runResearchWorkflowStream,
  submitResearchClarification,
} from '../api/research';
import { ClarificationCard } from '../components/ClarificationCard';
import { EmptyState } from '../components/EmptyState';
import { EvidenceViewerDrawer } from '../components/EvidenceViewerDrawer';
import { ExtractedFactsPanel } from '../components/ExtractedFactsPanel';
import { QueryPlanPreviewPanel } from '../components/QueryPlanPreviewPanel';
import { ResearchAnswerView } from '../components/ResearchAnswerView';
import { ResearchProgressBar } from '../components/ResearchProgressBar';
import { TemporalApplicabilityCard } from '../components/TemporalApplicabilityCard';
import type {
  ExtractedDates,
  MissingMaterialFact,
  ResearchMessageDTO,
  ResearchQueryPlan,
  ResearchResultDTO,
  ResearchSessionStatus,
  StructuredQueryRepresentation,
  TemporalResolution,
  WorkflowStageEvent,
} from '../types/research';
import type { RetrievedCandidateProvenance } from '../types/retrieval';

export function ResearchWorkspacePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useParams<{ sessionId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery =
    (location.state as { initialQuery?: string } | null)?.initialQuery ?? '';
  const urlSessionId = params.sessionId ?? searchParams.get('sessionId');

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

  // Phase 6 workflow & answer state
  const [latestResult, setLatestResult] = useState<ResearchResultDTO | null>(null);
  const [selectedEvidenceKey, setSelectedEvidenceKey] = useState<string | null>(null);
  const [workflowEvents, setWorkflowEvents] = useState<WorkflowStageEvent[]>([]);
  const [isRunningWorkflow, setIsRunningWorkflow] = useState(false);
  const [providerError, setProviderError] = useState<{ code: string; message: string } | null>(
    null
  );

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isHydrating, setIsHydrating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Hydrate saved session when /research/:sessionId or ?sessionId=... is present
  useEffect(() => {
    if (!urlSessionId) return;
    if (sessionId === urlSessionId && (structuredQuery || latestResult)) return;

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
        if (res.latestResult) {
          setLatestResult(res.latestResult);
          setSelectedEvidenceKey(res.latestResult.retrievedEvidence[0]?.evidenceKey ?? null);
          setProviderError(res.latestResult.executionMeta.providerError ?? null);
        }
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
  }, [urlSessionId, sessionId, structuredQuery, latestResult]);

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
    setProviderError(null);
    setWorkflowEvents([]);
    setLatestResult(null);
    setSelectedEvidenceKey(null);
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

  const handleRunWorkflow = async (proceedWithAssumptions = false) => {
    if (!sessionId) return;
    setIsRunningWorkflow(true);
    setErrorMessage(null);
    setProviderError(null);
    setWorkflowEvents([]);

    try {
      const output = await runResearchWorkflowStream(
        sessionId,
        { proceedWithAssumptions },
        {
          onStageEvent: (event) => {
            setWorkflowEvents((prev) => [...prev, event]);
          },
        }
      );

      if (output.sessionStatus) {
        setSessionStatus(output.sessionStatus);
      }
      if (output.structuredQuery) {
        setStructuredQuery(output.structuredQuery);
        setClarificationQuestions(output.clarificationQuestions);
      }
      if (output.temporalResolution) {
        setTemporalResolution(output.temporalResolution);
      }
      if (output.queryPlan) {
        setQueryPlan(output.queryPlan);
      }
      if (output.providerError) {
        setProviderError(output.providerError);
      }
      if (output.result) {
        setLatestResult(output.result);
        setSelectedEvidenceKey(output.result.retrievedEvidence[0]?.evidenceKey ?? null);
        setDrawerOpen(true);
      }
      if (output.sessionId && !params.sessionId) {
        setSearchParams({ sessionId: output.sessionId }, { replace: true });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Research workflow execution failed.';
      setProviderError({ code: 'WORKFLOW_REQUEST_FAILED', message });
      setErrorMessage(message);
    } finally {
      setIsRunningWorkflow(false);
    }
  };

  const handleSelectEvidenceKey = (evidenceKey: string) => {
    setSelectedEvidenceKey(evidenceKey);
    setDrawerOpen(true);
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
    setLatestResult(null);
    setSelectedEvidenceKey(null);
    setWorkflowEvents([]);
    setProviderError(null);
    setErrorMessage(null);
    setQuery('');
    if (params.sessionId) {
      navigate('/research', { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const canRunResearch =
    Boolean(sessionId && structuredQuery) &&
    sessionStatus !== 'AWAITING_CLARIFICATION' &&
    !isRunningWorkflow;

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
                        : sessionStatus === 'FAILED'
                          ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                          : 'border-[#18181B]/25 bg-[#F4F4F5] text-[#09090B]',
                    ].join(' ')}
                  >
                    {sessionStatus}
                  </span>
                )}
              </div>
              <p className="mt-1 truncate text-[13px] text-[#52525B]">
                {sessionTitle ??
                  'End-to-end Indian income-tax research: fact confirmation, temporal resolution, hybrid retrieval & source-grounded note generation.'}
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
                      Privacy notice: in live mode, query text is sent to Google Gemini API for
                      analysis and embeddings. Do not enter identifiable client data (PAN, Aadhaar,
                      or client names) unless necessary.
                    </span>
                  </p>
                  <button
                    type="submit"
                    disabled={isAnalyzing || isHydrating || isRunningWorkflow}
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

          {/* Phase 5 + Phase 6 Workspace Stack */}
          {structuredQuery ? (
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

              {/* Run Research CTA bar when ready or re-running */}
              {(sessionStatus === 'READY_FOR_RESEARCH' ||
                sessionStatus === 'COMPLETED' ||
                sessionStatus === 'FAILED') && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#18181B]/20 bg-[#F4F4F5] px-4 py-3 text-xs text-[#09090B]"
                >
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {sessionStatus === 'COMPLETED'
                        ? 'Research note complete.'
                        : sessionStatus === 'FAILED'
                          ? 'Previous workflow run encountered an error.'
                          : 'Facts & period ready for research workflow.'}
                    </p>
                    <p className="mt-0.5 text-[#52525B]">
                      {sessionStatus === 'COMPLETED'
                        ? 'Re-run anytime after editing facts or ingesting additional official documents.'
                        : 'Executes the stateful LangGraph pipeline with bounded retrieval retry and strict source grounding.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canRunResearch}
                    onClick={() => void handleRunWorkflow(false)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FFFFFF] transition-colors hover:bg-[#27272A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 disabled:opacity-60"
                  >
                    {isRunningWorkflow ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Running Research...</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{latestResult ? 'Re-run Research' : 'Run Research'}</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Multi-Stage Live SSE Progress Bar */}
              <ResearchProgressBar
                events={workflowEvents}
                isRunning={isRunningWorkflow}
                providerError={providerError}
                onRetry={() => void handleRunWorkflow(false)}
              />

              {/* Structured FR-09 Research Answer View */}
              {latestResult && (
                <ResearchAnswerView
                  result={latestResult}
                  sessionId={sessionId ?? undefined}
                  selectedEvidenceKey={selectedEvidenceKey}
                  onSelectEvidenceKey={handleSelectEvidenceKey}
                />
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
              {temporalResolution && (
                <TemporalApplicabilityCard temporal={temporalResolution} />
              )}

              {/* Collapsible Query Plan Preview Panel */}
              {queryPlan && <QueryPlanPreviewPanel plan={queryPlan} />}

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
                    title="Submit a tax query to begin research"
                    description="TaxLens will extract supplied vs. inferred facts, flag missing material information, resolve the applicable fiscal period and candidate Act (1961 vs 2025 + Rules), run hybrid corpus retrieval, and draft a source-grounded research note."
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
                    <span className="font-mono text-[11px] text-[#854D0E]">FR-03 / FR-04 / FR-09</span>
                  </div>
                  <p className="mt-3 text-[13px] leading-[1.65] text-[#854D0E]">
                    TaxLens never answers from pretrained memory when official corpus evidence is
                    missing, never promotes inferred facts silently to confirmed facts, and always
                    exposes exact excerpts and dates for professional review.
                  </p>
                </section>
              </div>
            )
          )}
        </div>
      </div>

      {/* Right Collapsible Source Evidence Drawer (FR-10) */}
      {drawerOpen && (
        <EvidenceViewerDrawer
          evidence={latestResult?.retrievedEvidence ?? []}
          previewCandidates={previewCandidates}
          previewDegradedReasons={previewDegradedReasons}
          selectedEvidenceKey={selectedEvidenceKey}
          onSelectEvidenceKey={handleSelectEvidenceKey}
        />
      )}
    </div>
  );
}
