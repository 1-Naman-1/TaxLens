import { Check, Edit3, ListChecks, X } from 'lucide-react';
import { useState } from 'react';
import type {
  ConfirmedFact,
  ExtractedDates,
  InferredFact,
  StructuredQueryRepresentation,
  SuppliedFact,
} from '../types/research';

interface ExtractedFactsPanelProps {
  structuredQuery: StructuredQueryRepresentation;
  isUpdating: boolean;
  onConfirmFact: (key: string) => void;
  onEditFact: (key: string, value: string) => void;
  onUpdateDate: (field: keyof ExtractedDates, value: string) => void;
}

const DATE_FIELDS: Array<{ field: keyof ExtractedDates; label: string; placeholder: string }> = [
  { field: 'transactionDate', label: 'Transaction Date', placeholder: 'YYYY-MM-DD' },
  { field: 'paymentOrCreditDate', label: 'Payment / Credit Date', placeholder: 'YYYY-MM-DD' },
  { field: 'financialYear', label: 'Financial Year (FY)', placeholder: 'e.g. 2024-25' },
  { field: 'previousYear', label: 'Previous Year (PY)', placeholder: 'e.g. 2024-25' },
  { field: 'assessmentYear', label: 'Assessment Year (AY)', placeholder: 'e.g. 2025-26' },
  { field: 'taxYear', label: 'Tax Year (TY · 2025 Act)', placeholder: 'e.g. 2026-27' },
  { field: 'proceedingOrNoticeDate', label: 'Proceeding / Notice Date', placeholder: 'YYYY-MM-DD' },
];

export function ExtractedFactsPanel({
  structuredQuery,
  isUpdating,
  onConfirmFact,
  onEditFact,
  onUpdateDate,
}: ExtractedFactsPanelProps) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');
  const [editingDateField, setEditingDateField] = useState<keyof ExtractedDates | null>(null);
  const [draftDateValue, setDraftDateValue] = useState('');

  const confirmedKeys = new Set(structuredQuery.confirmedFacts.map((f) => f.key));

  const startEdit = (key: string, currentValue: string) => {
    setEditingKey(key);
    setDraftValue(currentValue);
  };

  const saveEdit = (key: string) => {
    const trimmed = draftValue.trim();
    if (!trimmed) return;
    onEditFact(key, trimmed);
    setEditingKey(null);
    setDraftValue('');
  };

  const startDateEdit = (field: keyof ExtractedDates, currentVal: string | null) => {
    setEditingDateField(field);
    setDraftDateValue(currentVal ?? '');
  };

  const saveDateEdit = (field: keyof ExtractedDates) => {
    onUpdateDate(field, draftDateValue.trim());
    setEditingDateField(null);
    setDraftDateValue('');
  };

  const renderConfirmedRow = (fact: ConfirmedFact) => (
    <li
      key={`confirmed-${fact.key}`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#18181B]/25 bg-[#F4F4F5] px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-medium text-[#09090B]">{fact.label}</span>
          <span className="rounded border border-[#18181B]/25 bg-[#18181B] px-1.5 py-0.5 font-mono text-[10px] text-[#FFFFFF]">
            CONFIRMED
          </span>
        </div>
        {editingKey === fact.key ? (
          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              type="text"
              value={draftValue}
              onChange={(e) => setDraftValue(e.target.value)}
              className="min-w-0 flex-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
            />
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => saveEdit(fact.key)}
              className="rounded bg-[#18181B] px-2 py-1 text-[11px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setEditingKey(null)}
              className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5]"
              aria-label="Cancel edit"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <p className="mt-0.5 break-words text-xs text-[#09090B]">{fact.value}</p>
        )}
      </div>
      {editingKey !== fact.key && (
        <button
          type="button"
          disabled={isUpdating}
          onClick={() => startEdit(fact.key, fact.value)}
          className="inline-flex items-center gap-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#52525B] hover:text-[#09090B]"
        >
          <Edit3 className="h-3 w-3" aria-hidden="true" />
          Edit
        </button>
      )}
    </li>
  );

  const renderSuppliedRow = (fact: SuppliedFact) => {
    const isConfirmed = confirmedKeys.has(fact.key);
    return (
      <li
        key={`supplied-${fact.key}`}
        className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-[#09090B]">{fact.label}</span>
            <span className="rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#52525B]">
              SUPPLIED
            </span>
          </div>
          {editingKey === fact.key ? (
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                type="text"
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                className="min-w-0 flex-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              />
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => saveEdit(fact.key)}
                className="rounded bg-[#18181B] px-2 py-1 text-[11px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5]"
                aria-label="Cancel edit"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <p className="mt-0.5 break-words text-xs text-[#52525B]">{fact.value}</p>
          )}
        </div>
        {editingKey !== fact.key && (
          <div className="flex shrink-0 items-center gap-1">
            {!isConfirmed && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => onConfirmFact(fact.key)}
                className="inline-flex items-center gap-1 rounded border border-[#18181B]/25 bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#09090B] hover:bg-[#F4F4F5]"
              >
                <Check className="h-3 w-3" aria-hidden="true" />
                Confirm
              </button>
            )}
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => startEdit(fact.key, fact.value)}
              className="inline-flex items-center gap-1 rounded border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#52525B] hover:text-[#09090B]"
            >
              <Edit3 className="h-3 w-3" aria-hidden="true" />
              Edit
            </button>
          </div>
        )}
      </li>
    );
  };

  const renderInferredRow = (fact: InferredFact) => {
    const isConfirmed = confirmedKeys.has(fact.key);
    return (
      <li
        key={`inferred-${fact.key}`}
        className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] px-3 py-2"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-medium text-[#854D0E]">{fact.label}</span>
            <span className="rounded border border-[#EAB308]/40 bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[10px] text-[#854D0E]">
              INFERRED · UNCONFIRMED
            </span>
          </div>
          {editingKey === fact.key ? (
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                type="text"
                value={draftValue}
                onChange={(e) => setDraftValue(e.target.value)}
                className="min-w-0 flex-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-2 py-1 text-xs text-[#09090B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
              />
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => saveEdit(fact.key)}
                className="rounded bg-[#18181B] px-2 py-1 text-[11px] font-medium text-[#FFFFFF] hover:bg-[#27272A]"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="rounded border border-[#E4E4E7] bg-[#FFFFFF] p-1 text-[#52525B] hover:bg-[#F4F4F5]"
                aria-label="Cancel edit"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <>
              <p className="mt-0.5 break-words text-xs font-medium text-[#854D0E]">{fact.value}</p>
              <p className="mt-0.5 text-[11px] leading-snug text-[#854D0E]/90">
                Reason: {fact.reason}
              </p>
            </>
          )}
        </div>
        {editingKey !== fact.key && (
          <div className="flex shrink-0 items-center gap-1">
            {!isConfirmed && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => onConfirmFact(fact.key)}
                className="inline-flex items-center gap-1 rounded border border-[#854D0E]/30 bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#854D0E] hover:bg-[#FAFAFA]"
              >
                <Check className="h-3 w-3" aria-hidden="true" />
                Confirm
              </button>
            )}
            <button
              type="button"
              disabled={isUpdating}
              onClick={() => startEdit(fact.key, fact.value)}
              className="inline-flex items-center gap-1 rounded border border-[#854D0E]/30 bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#854D0E] hover:bg-[#FAFAFA]"
            >
              <Edit3 className="h-3 w-3" aria-hidden="true" />
              Edit
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <section
      aria-labelledby="extracted-facts-heading"
      className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E4E7] pb-3">
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-[#71717A]" aria-hidden="true" />
          <h2 id="extracted-facts-heading" className="text-sm font-semibold text-[#09090B]">
            Extracted Facts &amp; Provenance
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#52525B]">
          <span>{structuredQuery.transactionCategory}</span>
          <span className="text-[#D4D4D8]">·</span>
          <span>{structuredQuery.researchContext}</span>
        </div>
      </div>

      {/* Explicit Date Lanes (never conflated) */}
      <div className="mt-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
          Date &amp; Period Fields (Kept Separate)
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {DATE_FIELDS.map(({ field, label, placeholder }) => {
            const val = structuredQuery.dates[field];
            const isEditing = editingDateField === field;
            return (
              <div
                key={field}
                className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-2"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] text-[#71717A]">{label}</span>
                  {!isEditing && (
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => startDateEdit(field, val)}
                      className="text-[10px] font-medium text-[#52525B] hover:text-[#09090B]"
                    >
                      {val ? 'Edit' : '+ Set'}
                    </button>
                  )}
                </div>
                {isEditing ? (
                  <div className="mt-1 flex items-center gap-1">
                    <input
                      type="text"
                      value={draftDateValue}
                      onChange={(e) => setDraftDateValue(e.target.value)}
                      placeholder={placeholder}
                      className="min-w-0 flex-1 rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#09090B]"
                    />
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => saveDateEdit(field)}
                      className="rounded bg-[#18181B] px-1.5 py-0.5 text-[10px] text-[#FFFFFF]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingDateField(null)}
                      className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-1 py-0.5 text-[10px] text-[#52525B]"
                    >
                      ×
                    </button>
                  </div>
                ) : (
                  <p className="mt-0.5 font-mono text-xs text-[#09090B]">
                    {val ?? <span className="text-[#71717A]">Not supplied</span>}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Confirmed Facts */}
      {structuredQuery.confirmedFacts.length > 0 && (
        <div className="mt-5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#09090B]">
            Confirmed Facts ({structuredQuery.confirmedFacts.length})
          </h3>
          <ul className="mt-2 space-y-2">{structuredQuery.confirmedFacts.map(renderConfirmedRow)}</ul>
        </div>
      )}

      {/* Supplied Facts */}
      <div className="mt-5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#52525B]">
          Supplied Facts ({structuredQuery.suppliedFacts.length})
        </h3>
        {structuredQuery.suppliedFacts.length === 0 ? (
          <p className="mt-1.5 text-xs text-[#71717A]">No explicit facts extracted yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">{structuredQuery.suppliedFacts.map(renderSuppliedRow)}</ul>
        )}
      </div>

      {/* Inferred Facts */}
      {structuredQuery.inferredFacts.length > 0 && (
        <div className="mt-5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#854D0E]">
            Inferred Facts — Unconfirmed ({structuredQuery.inferredFacts.length})
          </h3>
          <ul className="mt-2 space-y-2">{structuredQuery.inferredFacts.map(renderInferredRow)}</ul>
        </div>
      )}

      {/* Logged Explicit Assumptions */}
      {structuredQuery.assumptions.length > 0 && (
        <div className="mt-5 rounded-md border border-[#EAB308]/35 bg-[#FEFCE8] p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#854D0E]">
            Explicit Unresolved Assumptions Logged ({structuredQuery.assumptions.length})
          </h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#854D0E]">
            {structuredQuery.assumptions.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Explicit Statutory Refs & Candidate Concepts */}
      {(structuredQuery.explicitStatutoryRefs.length > 0 ||
        structuredQuery.candidateLegalConcepts.length > 0) && (
        <div className="mt-5 flex flex-wrap gap-4 border-t border-[#E4E4E7] pt-3 text-xs">
          {structuredQuery.explicitStatutoryRefs.length > 0 && (
            <div>
              <span className="text-[11px] font-medium text-[#71717A]">Explicit Refs: </span>
              <span className="font-mono text-[#09090B]">
                {structuredQuery.explicitStatutoryRefs.join(', ')}
              </span>
            </div>
          )}
          {structuredQuery.candidateLegalConcepts.length > 0 && (
            <div>
              <span className="text-[11px] font-medium text-[#71717A]">Candidate Concepts: </span>
              <span className="text-[#52525B]">
                {structuredQuery.candidateLegalConcepts.join(' · ')}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
