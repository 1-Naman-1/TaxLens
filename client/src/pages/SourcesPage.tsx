import { BookOpen, Database } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';

const PLANNED_HIERARCHY = [
  {
    tier: 'Tier 1',
    label: 'Enacted Legislation & Statutory Text',
    examples: 'Income-tax Act, 1961; Income-tax Act, 2025; Finance Acts & Schedules',
  },
  {
    tier: 'Tier 2',
    label: 'Rules & Delegated Legislation',
    examples: 'Income-tax Rules, 1962; Income-tax Rules, 2026',
  },
  {
    tier: 'Tier 3',
    label: 'Official Notifications & Circulars',
    examples: 'CBDT Circulars and Notifications (with legal scope labelled)',
  },
  {
    tier: 'Tier 4',
    label: 'Official Forms, Instructions & Guidance',
    examples: 'Statutory return forms and departmental instructions',
  },
  {
    tier: 'Tier 5',
    label: 'Official FAQs & Explanatory Material',
    examples: 'Explanatory notes — never treated as statutory provisions',
  },
];

export function SourcesPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E4E7] pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-[#09090B]">
            Sources &amp; Official Corpus
          </h1>
          <p className="mt-1 text-[13px] text-[#52525B]">
            Traceable official Income Tax Department corpus with provenance hashes and version
            history.
          </p>
        </div>
        <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 font-mono text-[11px] text-[#52525B]">
          0 documents indexed
        </span>
      </header>

      <div className="mt-6 space-y-6">
        <EmptyState
          icon={<Database className="h-4 w-4" aria-hidden="true" />}
          title="No official documents ingested yet"
          badge="Phase 2–4"
          description="TaxLens does not fabricate or pre-populate sample legal provisions. Controlled ingestion from official Income Tax Department sources (incometaxindia.gov.in), PDF/HTML extraction, SHA-256 hashing, and versioned provision parsing begin in Milestone 2."
        />

        <section
          aria-labelledby="source-hierarchy-heading"
          className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
        >
          <div className="flex items-center gap-2 border-b border-[#E4E4E7] pb-3">
            <BookOpen className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
            <h2 id="source-hierarchy-heading" className="text-sm font-semibold text-[#09090B]">
              Configured Source Authority Hierarchy (PRD Section 4.2)
            </h2>
          </div>

          <ul className="divide-y divide-[#E4E4E7]">
            {PLANNED_HIERARCHY.map((item) => (
              <li
                key={item.tier}
                className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2.5">
                  <span className="rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
                    {item.tier}
                  </span>
                  <span className="text-[13px] font-medium text-[#09090B]">{item.label}</span>
                </div>
                <span className="text-xs text-[#71717A]">{item.examples}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
