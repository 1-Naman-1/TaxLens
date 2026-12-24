import type {
  ExtractionStatus,
  IngestionJobStatus,
  LegalDocumentType,
  SourceTier,
  VerificationStatus,
} from '../types/sources';

const TIER_SHORT_LABELS: Record<LegalDocumentType, string> = {
  STATUTE: 'Statute',
  RULES: 'Rules',
  NOTIFICATION_CIRCULAR: 'Notification / Circular',
  FORMS_GUIDANCE: 'Forms / Guidance',
  FAQ_EXPLANATORY: 'FAQ / Explanatory',
};

export function SourceTierBadge({
  tier,
  documentType,
}: {
  tier: SourceTier;
  documentType: LegalDocumentType;
}) {
  const isPrimaryLaw = tier <= 2;
  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px]',
        isPrimaryLaw
          ? 'border-[#18181B]/25 bg-[#18181B] text-[#FFFFFF]'
          : 'border-[#E4E4E7] bg-[#F4F4F5] text-[#52525B]',
      ].join(' ')}
    >
      <span>T{tier}</span>
      <span className={isPrimaryLaw ? 'text-zinc-300' : 'text-[#71717A]'}>·</span>
      <span className="font-sans">{TIER_SHORT_LABELS[documentType]}</span>
    </span>
  );
}

export function ExtractionStatusBadge({ status }: { status: ExtractionStatus }) {
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[11px] text-[#991B1B]">
        FAILED
      </span>
    );
  }
  if (status === 'NEEDS_REVIEW') {
    return (
      <span className="inline-flex items-center rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1.5 py-0.5 font-mono text-[11px] text-[#854D0E]">
        NEEDS_REVIEW
      </span>
    );
  }
  if (status === 'EXTRACTED') {
    return (
      <span className="inline-flex items-center rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#09090B]">
        EXTRACTED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
      {status}
    </span>
  );
}

export function VerificationStatusBadge({ status }: { status: VerificationStatus }) {
  if (status === 'VERIFIED') {
    return (
      <span className="inline-flex items-center rounded border border-[#18181B]/30 bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#09090B]">
        REVIEWED · VERIFIED
      </span>
    );
  }
  if (status === 'NEEDS_REVIEW') {
    return (
      <span className="inline-flex items-center rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1.5 py-0.5 font-mono text-[11px] text-[#854D0E]">
        NEEDS_REVIEW
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#E4E4E7] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#71717A]">
      UNVERIFIED
    </span>
  );
}

export function JobStatusBadge({ status }: { status: IngestionJobStatus }) {
  if (status === 'FAILED') {
    return (
      <span className="inline-flex items-center rounded border border-[#FCA5A5] bg-[#FEF2F2] px-1.5 py-0.5 font-mono text-[11px] text-[#991B1B]">
        FAILED
      </span>
    );
  }
  if (status === 'NEEDS_REVIEW') {
    return (
      <span className="inline-flex items-center rounded border border-[#EAB308]/35 bg-[#FEFCE8] px-1.5 py-0.5 font-mono text-[11px] text-[#854D0E]">
        NEEDS_REVIEW
      </span>
    );
  }
  if (status === 'SUCCEEDED') {
    return (
      <span className="inline-flex items-center rounded border border-[#D4D4D8] bg-[#FFFFFF] px-1.5 py-0.5 font-mono text-[11px] text-[#09090B]">
        SUCCEEDED
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[#E4E4E7] bg-[#F4F4F5] px-1.5 py-0.5 font-mono text-[11px] text-[#52525B]">
      {status}
    </span>
  );
}
