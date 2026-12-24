import { ChevronDown, ChevronRight, Layers } from 'lucide-react';
import { useState } from 'react';
import type { ResearchQueryPlan } from '../types/research';

export function QueryPlanPreviewPanel({ plan }: { plan: ResearchQueryPlan }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section
      aria-labelledby="query-plan-heading"
      className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[#FAFAFA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
      >
        <div className="flex items-center gap-2">
          {expanded ? (
            <ChevronDown className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          )}
          <Layers className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          <h2 id="query-plan-heading" className="text-sm font-semibold text-[#09090B]">
            Hybrid Retrieval Query Plan Preview
          </h2>
        </div>
        <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-2 py-0.5 font-mono text-[11px] text-[#52525B]">
          {plan.totalSubQueries} planned sub-quer{plan.totalSubQueries === 1 ? 'y' : 'ies'}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#E4E4E7] px-5 py-4">
          <p className="text-xs leading-relaxed text-[#52525B]">
            Exact Phase 4 hybrid retrieval queries and metadata filters prepared for Phase 6
            LangGraph execution. End-to-end grounded answer generation connects in Phase 6.
          </p>

          <div className="mt-3 space-y-3">
            {plan.subQueries.map((sq, idx) => (
              <div
                key={sq.id}
                className="rounded-md border border-[#E4E4E7] bg-[#FAFAFA] p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#09090B]">
                    {idx + 1}. {sq.label}
                  </span>
                  <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
                    {sq.purpose} · topK={sq.topK}
                  </span>
                </div>

                <div className="mt-2 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-[11px] text-[#09090B]">
                  {sq.query}
                </div>

                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-[#52525B]">
                  <span>act: {sq.filters.actOrRulesName ?? 'any'}</span>
                  <span>targetDate: {sq.filters.targetDate ?? 'null'}</span>
                  <span>identifier: {sq.filters.identifier ?? 'any'}</span>
                  <span>maxTier: T{sq.filters.maxSourceTier ?? 5}</span>
                  <span>
                    types: {sq.filters.documentTypes?.join(', ') ?? 'all'}
                  </span>
                </div>

                <p className="mt-2 text-[11px] leading-snug text-[#52525B]">{sq.rationale}</p>
              </div>
            ))}
          </div>

          {plan.notes.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 pl-4 text-[11px] text-[#71717A]">
              {plan.notes.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
