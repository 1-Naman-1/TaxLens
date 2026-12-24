import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  badge?: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, badge, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-start justify-center rounded-lg border border-dashed border-[#D4D4D8] bg-[#FAFAFA] p-6 text-left">
      <div className="flex items-center gap-2">
        {icon && <span className="text-[#71717A]">{icon}</span>}
        <h3 className="text-sm font-semibold text-[#09090B]">{title}</h3>
        {badge && (
          <span className="rounded border border-[#E4E4E7] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-[#52525B]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
