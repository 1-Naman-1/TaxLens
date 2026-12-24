import { AlertTriangle, MessageSquarePlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MissingMaterialFact } from '../types/research';

interface ClarificationCardProps {
  questions: MissingMaterialFact[];
  isSubmitting: boolean;
  onSubmitClarification: (answers: string) => void;
  onProceedWithAssumptions: (answers: string) => void;
}

export function ClarificationCard({
  questions,
  isSubmitting,
  onSubmitClarification,
  onProceedWithAssumptions,
}: ClarificationCardProps) {
  const [answerText, setAnswerText] = useState('');

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!answerText.trim()) return;
    onSubmitClarification(answerText.trim());
    setAnswerText('');
  };

  return (
    <section
      aria-labelledby="clarification-card-heading"
      className="rounded-lg border border-[#EAB308]/40 bg-[#FEFCE8] p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAB308]/30 pb-3">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-4 w-4 text-[#854D0E]" aria-hidden="true" />
          <h2 id="clarification-card-heading" className="text-sm font-semibold text-[#854D0E]">
            Missing-Fact Clarification Required
          </h2>
        </div>
        <span className="rounded border border-[#EAB308]/40 bg-[#FFFFFF] px-2 py-0.5 font-mono text-[11px] text-[#854D0E]">
          AWAITING_CLARIFICATION
        </span>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-[#854D0E]">
        TaxLens identified material gaps that could change which Act, version, or provision applies.
        Supply the missing details below (or edit facts/dates directly above) rather than relying on
        hidden assumptions.
      </p>

      <ol className="mt-3 space-y-2.5">
        {questions.map((q, idx) => (
          <li
            key={q.key}
            className="rounded-md border border-[#EAB308]/30 bg-[#FFFFFF] p-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#09090B]">
                {idx + 1}. {q.question}
              </span>
              <span
                className={[
                  'rounded border px-1.5 py-0.5 font-mono text-[10px]',
                  q.priority === 'CRITICAL'
                    ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                    : 'border-[#EAB308]/35 bg-[#FEFCE8] text-[#854D0E]',
                ].join(' ')}
              >
                {q.priority}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[#52525B]">
              <span className="font-medium text-[#09090B]">Why it matters:</span> {q.whyItMatters}
            </p>
          </li>
        ))}
      </ol>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <label htmlFor="clarification-answer-input" className="sr-only">
          Answer clarification questions
        </label>
        <textarea
          id="clarification-answer-input"
          rows={3}
          value={answerText}
          onChange={(e) => setAnswerText(e.target.value)}
          placeholder="Provide the missing dates, FY/AY/Tax Year, residential status, amounts, or DTAA/TRC details..."
          className="block w-full resize-y rounded-md border border-[#D4D4D8] bg-[#FFFFFF] px-3 py-2 text-xs leading-relaxed text-[#09090B] placeholder:text-[#71717A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onProceedWithAssumptions(answerText.trim())}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#854D0E]/40 bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#854D0E] hover:bg-[#FAFAFA] disabled:opacity-60"
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Continue with Explicit Assumptions</span>
          </button>

          <button
            type="submit"
            disabled={isSubmitting || !answerText.trim()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#18181B] px-3.5 py-1.5 text-xs font-medium text-[#FFFFFF] hover:bg-[#27272A] disabled:opacity-60"
          >
            <span>{isSubmitting ? 'Updating...' : 'Submit Clarification'}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
