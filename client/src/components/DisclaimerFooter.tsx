import { Scale } from 'lucide-react';

export function DisclaimerFooter() {
  return (
    <footer
      role="contentinfo"
      className="border-t border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2.5 text-xs text-[#52525B]"
    >
      <div className="mx-auto flex max-w-6xl items-start gap-2 sm:items-center">
        <Scale className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#71717A] sm:mt-0" aria-hidden="true" />
        <p className="leading-relaxed">
          <span className="font-medium text-[#09090B]">Professional verification required:</span>{' '}
          TaxLens India is an AI-assisted Indian income-tax research tool. Outputs do not
          constitute professional advice and require independent verification against official
          sources by a qualified Chartered Accountant before reliance.
        </p>
      </div>
    </footer>
  );
}
