import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Search,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiClientError } from '../api/client';
import { searchHybridRetrieval } from '../api/retrieval';
import type { HybridRetrievalResult, RetrievedCandidateProvenance } from '../types/retrieval';
import {
  DOCUMENT_TYPE_LABELS,
  type LegalDocumentType,
  type SourceTier,
} from '../types/sources';
import { SourceTierBadge, VerificationStatusBadge } from './StatusBadge';

function formatDate(iso: string | null): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toISOString().slice(0, 10);
}

function CandidateCard({
  rank,
  candidate,
}: {
  rank: number;
  candidate: RetrievedCandidateProvenance;
}) {
  const [showExpanded, setShowExpanded] = useState(true);

  return (
    <article className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E4E4E7] pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-[#18181B] bg-[#18181B] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#FFFFFF]">
              #{rank}
            </span>
            <SourceTierBadge tier={candidate.sourceTier} documentType={candidate.documentType} />
            {candidate.identifier && (
              <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#09090B]">
                {candidate.identifier}
              </span>
            )}
            <VerificationStatusBadge status={candidate.verificationStatus} />
            {candidate.dateMatchStatus === 'UNKNOWN_DATE' && (
              <span className="rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1.5 py-0.5 font-mono text-[11px] text-[#854D0E]">
                UNVERIFIED DATE
              </span>
            )}
            {candidate.dateMatchStatus === 'EXACT_WINDOW' && (
              <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#09090B]">
                DATE WINDOW MATCH
              </span>
            )}
          </div>
          <h3 className="text-[13px] font-semibold text-[#09090B]">{candidate.documentTitle}</h3>
          <p className="font-mono text-[11px] text-[#52525B]">
            {candidate.hierarchyPath.length > 0
              ? candidate.hierarchyPath.join(' › ')
              : candidate.issuingAuthority}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {candidate.provisionId && (
            <Link
              to={`/provisions/${encodeURIComponent(candidate.provisionId)}`}
              className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#E4E4E7]"
            >
              Open Provision
            </Link>
          )}
          {candidate.officialUrl && (
            <a
              href={candidate.officialUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5]"
            >
              <span>Official URL</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      {/* Score Breakdown Strip */}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded border border-[#E4E4E7] bg-[#FAFAFA] px-3 py-2 font-mono text-[11px] text-[#52525B]">
        <span>
          Final: <strong className="text-[#09090B]">{candidate.scores.finalScore.toFixed(5)}</strong>
        </span>
        <span>RRF: {candidate.scores.rrfScore.toFixed(5)}</span>
        <span>
          Vec:{' '}
          {candidate.scores.vectorScore !== null
            ? `${candidate.scores.vectorScore.toFixed(4)} (#${candidate.scores.vectorRank})`
            : '—'}
        </span>
        <span>
          BM25:{' '}
          {candidate.scores.bm25Score !== null
            ? `${candidate.scores.bm25Score.toFixed(3)} (#${candidate.scores.bm25Rank})`
            : '—'}
        </span>
        <span>Tier×{candidate.scores.sourceTierBoost.toFixed(2)}</span>
        <span>Rerank: {candidate.scores.rerankScore >= 0 ? '+' : ''}{candidate.scores.rerankScore.toFixed(4)}</span>
        <span className="ml-auto flex items-center gap-1">
          {candidate.scores.matchSources.map((src) => (
            <span
              key={src}
              className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] uppercase text-[#09090B]"
            >
              {src}
            </span>
          ))}
        </span>
      </div>

      {/* Version & Validity Metadata */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#52525B]">
        <span>
          Version:{' '}
          <span className="font-mono text-[#09090B]">
            {candidate.versionIdentifier ??
              (candidate.versionNumber !== null ? `v${candidate.versionNumber}` : 'Unversioned')}
          </span>
        </span>
        <span>
          Valid From:{' '}
          <span className="font-mono text-[#09090B]">{formatDate(candidate.validFrom)}</span>
        </span>
        <span>
          Valid Until:{' '}
          <span className="font-mono text-[#09090B]">
            {candidate.validUntil ? formatDate(candidate.validUntil) : 'Present / Unknown'}
          </span>
        </span>
        {candidate.scores.reasons.length > 0 && (
          <span className="text-[#71717A]">Signals: {candidate.scores.reasons.join(' · ')}</span>
        )}
      </div>

      {/* Verbatim Matched Statutory Text */}
      <blockquote className="mt-3 max-w-3xl whitespace-pre-wrap rounded border border-[#E4E4E7] bg-[#F4F4F5]/60 p-3 text-[13.5px] leading-[1.65] text-[#09090B]">
        {candidate.matchedText}
      </blockquote>

      {/* Parent-Provision / DEFINED_IN Expanded Context */}
      {candidate.expandedContext.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52525B] hover:text-[#09090B]"
          >
            {showExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              Expanded Parent / Definition Context ({candidate.expandedContext.length})
            </span>
          </button>

          {showExpanded && (
            <div className="mt-2 space-y-2">
              {candidate.expandedContext.map((ctx, idx) => (
                <div
                  key={`${ctx.provisionId}-${idx}`}
                  className="rounded border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#52525B]">
                    <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] text-[#09090B]">
                      {ctx.relation}
                    </span>
                    <span className="font-medium text-[#09090B]">
                      {ctx.provisionType} {ctx.identifier}
                    </span>
                    {ctx.heading && <span>— {ctx.heading}</span>}
                    {ctx.versionIdentifier && <span>({ctx.versionIdentifier})</span>}
                  </div>
                  {ctx.text && (
                    <p className="mt-1.5 max-w-3xl whitespace-pre-wrap text-[12.5px] leading-relaxed text-[#52525B]">
                      {ctx.text}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export function RetrievalInspector() {
  const [query, setQuery] = useState('');
  const [actOrRulesName, setActOrRulesName] = useState('');
  const [documentType, setDocumentType] = useState<LegalDocumentType | ''>('');
  const [maxSourceTier, setMaxSourceTier] = useState<string>('');
  const [identifier, setIdentifier] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [includeUnknownDates, setIncludeUnknownDates] = useState(true);
  const [expandParentContext, setExpandParentContext] = useState(true);
  const [topK, setTopK] = useState(8);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<HybridRetrievalResult | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (query.trim().length < 2) {
      setError('Enter at least 2 characters to test hybrid retrieval.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await searchHybridRetrieval({
        query: query.trim(),
        topK,
        expandParentContext,
        filters: {
          actOrRulesName: actOrRulesName.trim() || null,
          documentTypes: documentType ? [documentType] : undefined,
          maxSourceTier: maxSourceTier ? (Number(maxSourceTier) as SourceTier) : undefined,
          identifier: identifier.trim() || null,
          targetDate: targetDate || null,
          includeUnknownDates,
        },
      });
      setResult(response);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Hybrid retrieval search failed. Check embedding/vector provider settings.'
      );
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5">
        <div className="border-b border-[#E4E4E7] pb-3">
          <h2 className="text-sm font-semibold text-[#09090B]">
            Internal Hybrid Retrieval Inspector
          </h2>
          <p className="mt-1 text-xs text-[#52525B]">
            Test Qdrant vector search, Indian-tax-aware BM25 keyword retrieval, RRF merging,
            source-tier weighting, historical date filtering, and parent-provision expansion before
            Phase 5–6 LLM orchestration.
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#71717A]"
                aria-hidden="true"
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g. Section 194J TDS fees for technical services or Rule 115 exchange rate"
                className="block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] py-2 pl-9 pr-3 text-xs text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="rounded-md bg-[#18181B] px-4 py-2 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            >
              {loading ? 'Searching...' : 'Run Hybrid Search'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="block text-[11px] font-medium text-[#52525B]">
                Act / Rules Name
              </label>
              <input
                type="text"
                value={actOrRulesName}
                onChange={(e) => setActOrRulesName(e.target.value)}
                placeholder="Income-tax Act, 1961"
                className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#52525B]">
                Document Type
              </label>
              <select
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value as LegalDocumentType | '')}
                className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
              >
                <option value="">All Types</option>
                {Object.entries(DOCUMENT_TYPE_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#52525B]">
                Max Source Tier
              </label>
              <select
                value={maxSourceTier}
                onChange={(e) => setMaxSourceTier(e.target.value)}
                className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#09090B]"
              >
                <option value="">All Tiers (1–5)</option>
                <option value="1">Tier 1 Only (Statute)</option>
                <option value="2">Up to Tier 2 (Rules)</option>
                <option value="3">Up to Tier 3 (Circulars)</option>
                <option value="4">Up to Tier 4 (Forms)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#52525B]">
                Exact Identifier
              </label>
              <input
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="e.g. 194J(1)"
                className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#52525B]">
                Target Historical Date
              </label>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="mt-1 block w-full rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#09090B]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-[#52525B]">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={includeUnknownDates}
                onChange={(e) => setIncludeUnknownDates(e.target.checked)}
                className="rounded border-[#D4D4D8]"
              />
              <span>Include unknown-date chunks (flagged)</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={expandParentContext}
                onChange={(e) => setExpandParentContext(e.target.checked)}
                className="rounded border-[#D4D4D8]"
              />
              <span>Expand parent provision &amp; definitions</span>
            </label>
            <label className="inline-flex items-center gap-2">
              <span>Top K</span>
              <input
                type="number"
                min={1}
                max={20}
                value={topK}
                onChange={(e) => setTopK(Math.min(20, Math.max(1, Number(e.target.value) || 8)))}
                className="w-16 rounded border border-[#D4D4D8] px-2 py-1 font-mono text-xs text-[#09090B]"
              />
            </label>
          </div>
        </form>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {result.degraded && (
            <div className="rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] px-4 py-3 text-xs text-[#854D0E]">
              <strong className="font-semibold">Degraded Retrieval Mode:</strong>{' '}
              {result.degradedReasons.join(' | ')}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2.5 font-mono text-[11px] text-[#52525B]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Returned: <strong className="text-[#09090B]">{result.candidates.length}</strong> /{' '}
                {result.totalMergedCandidates} merged
              </span>
              <span>
                Context budget: {result.contextCharsUsed.toLocaleString()} /{' '}
                {result.maxContextChars.toLocaleString()} chars
              </span>
              <span>{result.durationMs}ms</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>Vec: {result.providers.vectorStore}</span>
              <span>KW: {result.providers.keywordSearch}</span>
              <span>Model: {result.providers.embeddingModel ?? 'none'}</span>
              {result.detectedIdentifiers.length > 0 && (
                <span className="text-[#09090B]">
                  IDs: {result.detectedIdentifiers.join(', ')}
                </span>
              )}
            </div>
          </div>

          {result.candidates.length === 0 ? (
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 text-center text-xs text-[#52525B]">
              No matching chunks found for this query and filter combination. Confirm documents are
              indexed for retrieval or relax the date/tier filters.
            </div>
          ) : (
            <div className="space-y-3">
              {result.candidates.map((candidate, idx) => (
                <CandidateCard key={candidate.chunkId} rank={idx + 1} candidate={candidate} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
