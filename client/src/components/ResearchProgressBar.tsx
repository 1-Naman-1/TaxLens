import { AlertTriangle, Check, Loader2, RefreshCw, XCircle } from 'lucide-react';
import type { WorkflowStage, WorkflowStageEvent } from '../types/research';

const STEP_CONFIG: Array<{
  key: string;
  label: string;
  stages: WorkflowStage[];
}> = [
  { key: 'facts', label: 'Extracting facts', stages: ['QUERY_UNDERSTANDING'] },
  { key: 'law', label: 'Resolving applicable law', stages: ['TEMPORAL_RESOLUTION', 'QUERY_PLANNING'] },
  { key: 'corpus', label: 'Searching official corpus', stages: ['HYBRID_RETRIEVAL'] },
  { key: 'draft', label: 'Drafting research note', stages: ['ANSWER_SYNTHESIS'] },
  { key: 'verify', label: 'Verifying citations & claim support', stages: ['CLAIM_VERIFICATION', 'FINALIZING'] },
];

type StepUiStatus = 'pending' | 'active' | 'retrying' | 'done' | 'failed';

function resolveStepStatus(
  stepStages: WorkflowStage[],
  events: WorkflowStageEvent[],
  isRunning: boolean
): StepUiStatus {
  const matching = events.filter((e) => stepStages.includes(e.stage));
  if (matching.length === 0) return 'pending';

  const latest = matching[matching.length - 1]!;
  if (latest.status === 'FAILED') return 'failed';
  if (latest.status === 'RETRYING') return 'retrying';
  if (latest.status === 'STARTED') return isRunning ? 'active' : 'failed';

  // Ensure the final stage inside multi-stage steps completed/skipped
  const finalStage = stepStages[stepStages.length - 1]!;
  const hasFinalDone = matching.some(
    (e) => e.stage === finalStage && (e.status === 'COMPLETED' || e.status === 'SKIPPED')
  );
  if (hasFinalDone) return 'done';

  return isRunning ? 'active' : 'done';
}

interface ResearchProgressBarProps {
  events: WorkflowStageEvent[];
  isRunning: boolean;
  providerError?: { code: string; message: string } | null;
  onRetry?: () => void;
}

export function ResearchProgressBar({
  events,
  isRunning,
  providerError,
  onRetry,
}: ResearchProgressBarProps) {
  if (!isRunning && events.length === 0 && !providerError) {
    return null;
  }

  const latestMessage = events[events.length - 1]?.message ?? null;

  return (
    <section
      aria-label="Research workflow progress"
      className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-4"
    >
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {STEP_CONFIG.map((step, idx) => {
          const status = resolveStepStatus(step.stages, events, isRunning);
          return (
            <div
              key={step.key}
              className={[
                'flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs',
                status === 'active'
                  ? 'border-[#18181B] bg-[#F4F4F5] font-medium text-[#09090B]'
                  : status === 'retrying'
                    ? 'border-[#EAB308]/40 bg-[#FEFCE8] font-medium text-[#854D0E]'
                    : status === 'done'
                      ? 'border-[#D4D4D8] bg-[#FFFFFF] text-[#09090B]'
                      : status === 'failed'
                        ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#991B1B]'
                        : 'border-[#E4E4E7] bg-[#FAFAFA] text-[#71717A]',
              ].join(' ')}
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                {status === 'active' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#09090B]" aria-hidden="true" />
                )}
                {status === 'retrying' && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#854D0E]" aria-hidden="true" />
                )}
                {status === 'done' && (
                  <Check className="h-3.5 w-3.5 text-[#09090B]" aria-hidden="true" />
                )}
                {status === 'failed' && (
                  <XCircle className="h-3.5 w-3.5 text-[#991B1B]" aria-hidden="true" />
                )}
                {status === 'pending' && (
                  <span className="font-mono text-[10px] text-[#71717A]">{idx + 1}</span>
                )}
              </span>
              <span className="truncate">{step.label}</span>
            </div>
          );
        })}
      </div>

      {latestMessage && !providerError && (
        <p className="mt-2.5 font-mono text-[11px] text-[#52525B]">{latestMessage}</p>
      )}

      {providerError && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#FCA5A5] bg-[#FEF2F2] px-3 py-2.5 text-xs text-[#991B1B]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-mono text-[11px] font-semibold">{providerError.code}</p>
              <p className="mt-0.5 leading-snug">{providerError.message}</p>
            </div>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="shrink-0 rounded-md border border-[#FCA5A5] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
            >
              Retry Run
            </button>
          )}
        </div>
      )}
    </section>
  );
}
