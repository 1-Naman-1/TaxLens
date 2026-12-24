import { describe, expect, it } from 'vitest';
import type { ExtractedDates } from '../src/services/research/schemas.js';
import {
  formatFiscalSpan,
  getFiscalYearStartFromDate,
  parseFiscalYearStart,
  parseIsoDateOnly,
  resolveTemporalApplicability,
} from '../src/services/temporal/index.js';

function emptyDates(overrides: Partial<ExtractedDates> = {}): ExtractedDates {
  return {
    transactionDate: null,
    paymentOrCreditDate: null,
    previousYear: null,
    financialYear: null,
    assessmentYear: null,
    taxYear: null,
    returnOrCompliancePeriod: null,
    proceedingOrNoticeDate: null,
    amendmentReferenceDate: null,
    ...overrides,
  };
}

describe('Deterministic Temporal Law Resolver (pure offline, zero LLM)', () => {
  it('parses Indian fiscal years and calendar dates accurately', () => {
    expect(parseIsoDateOnly('2024-08-15')).toBe('2024-08-15');
    expect(parseIsoDateOnly('2026-02-31')).toBeNull();
    expect(parseFiscalYearStart('2024-25')).toBe(2024);
    expect(parseFiscalYearStart('2024-2025')).toBe(2024);
    expect(parseFiscalYearStart('2024-27')).toBeNull();
    expect(formatFiscalSpan(2024)).toBe('2024-25');
    expect(getFiscalYearStartFromDate('2025-03-31')).toBe(2024);
    expect(getFiscalYearStartFromDate('2025-04-01')).toBe(2025);
    expect(getFiscalYearStartFromDate('2026-04-01')).toBe(2026);
  });

  it('selects Income-tax Act, 1961 for pre-April 2026 transaction and tags inferred AY explicitly', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        paymentOrCreditDate: '2024-08-15',
        financialYear: '2024-25',
      }),
      researchContext: 'TRANSACTION_COMPLIANCE',
    });

    expect(res.evidenceStatus).toBe('CANDIDATE_WITH_CAVEATS');
    expect(res.crossBoundaryTransition).toBe(false);
    expect(res.resolvedTargetDateIso).toBe('2024-08-15');

    const primary = res.candidateLegislation.find((c) => c.role === 'PRIMARY_CANDIDATE');
    expect(primary?.actOrRulesName).toBe('Income-tax Act, 1961');
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Rules, 1962')).toBe(
      true
    );
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Act, 2025')).toBe(
      false
    );

    const inferredAy = res.inferredPeriods.find((p) => p.field === 'assessmentYear');
    expect(inferredAy).toBeDefined();
    expect(inferredAy?.value).toBe('2025-26');
    expect(inferredAy?.isInferred).toBe(true);

    const inferredPy = res.inferredPeriods.find((p) => p.field === 'previousYear');
    expect(inferredPy?.value).toBe('2024-25');
    expect(inferredPy?.isInferred).toBe(true);
  });

  it('selects Income-tax Act, 2025 and Rules, 2026 for post-April 2026 transaction / TY 2026-27', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        transactionDate: '2026-07-10',
        paymentOrCreditDate: '2026-07-10',
        taxYear: '2026-27',
      }),
      researchContext: 'TRANSACTION_COMPLIANCE',
    });

    expect(res.evidenceStatus).toBe('CANDIDATE_WITH_CAVEATS');
    expect(res.resolvedTargetDateIso).toBe('2026-07-10');

    const primary = res.candidateLegislation.find((c) => c.role === 'PRIMARY_CANDIDATE');
    expect(primary?.actOrRulesName).toBe('Income-tax Act, 2025');
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Rules, 2026')).toBe(
      true
    );
  });

  it('does NOT naively select 2025 Act for a post-April 2026 notice relating to FY 2023-24', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        financialYear: '2023-24',
        proceedingOrNoticeDate: '2026-11-20',
      }),
      researchContext: 'ASSESSMENT_PROCEEDING',
      queryText: 'Scrutiny notice dated 20 Nov 2026 for FY 2023-24',
    });

    expect(res.crossBoundaryTransition).toBe(true);
    expect(res.evidenceStatus).toBe('CANDIDATE_WITH_CAVEATS');
    // Anchor date must stay substantive period start (2023-04-01), NOT notice date (2026-11-20)
    expect(res.resolvedTargetDateIso).toBe('2023-04-01');

    const primary = res.candidateLegislation.find((c) => c.role === 'PRIMARY_CANDIDATE');
    expect(primary?.actOrRulesName).toBe('Income-tax Act, 1961');

    const secondary = res.candidateLegislation.find((c) => c.role === 'SECONDARY_TRANSITIONAL');
    expect(secondary?.actOrRulesName).toBe('Income-tax Act, 2025');

    expect(res.transitionalOrSavingsChecks.length).toBeGreaterThan(0);
    expect(res.transitionalOrSavingsChecks[0]?.topic.toLowerCase()).toContain('savings');
  });

  it('flags cross-boundary split (Mar 2026 transaction, Apr 2026 payment) as CANDIDATE_WITH_CAVEATS with both Acts', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        transactionDate: '2026-03-25',
        paymentOrCreditDate: '2026-04-10',
      }),
      researchContext: 'TRANSACTION_COMPLIANCE',
    });

    expect(res.crossBoundaryTransition).toBe(true);
    expect(res.evidenceStatus).toBe('CANDIDATE_WITH_CAVEATS');
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Act, 1961')).toBe(
      true
    );
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Act, 2025')).toBe(
      true
    );
    expect(res.transitionalOrSavingsChecks.length).toBeGreaterThan(0);
    expect(res.missingFacts.length).toBeGreaterThan(0);
  });

  it('returns UNRESOLVED and refuses to pick a single Act when no dates or periods are supplied', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates(),
      researchContext: 'TRANSACTION_COMPLIANCE',
    });

    expect(res.evidenceStatus).toBe('UNRESOLVED');
    expect(res.resolvedTargetDate).toBeNull();
    expect(res.candidateLegislation).toHaveLength(0);
    expect(res.missingFacts.length).toBeGreaterThan(0);
  });

  it('returns UNRESOLVED when only proceedingOrNoticeDate is supplied without underlying FY/PY', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        proceedingOrNoticeDate: '2026-11-20',
      }),
      researchContext: 'ASSESSMENT_PROCEEDING',
    });

    expect(res.evidenceStatus).toBe('UNRESOLVED');
    expect(res.crossBoundaryTransition).toBe(true);
    expect(res.missingFacts.length).toBeGreaterThan(0);
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Act, 1961')).toBe(
      true
    );
    expect(res.candidateLegislation.some((c) => c.actOrRulesName === 'Income-tax Act, 2025')).toBe(
      true
    );
  });

  it('keeps transactionDate, paymentOrCreditDate, and proceedingOrNoticeDate strictly distinct', () => {
    const res = resolveTemporalApplicability({
      dates: emptyDates({
        transactionDate: '2025-02-10',
        paymentOrCreditDate: '2025-03-05',
        proceedingOrNoticeDate: '2026-09-15',
      }),
      researchContext: 'ASSESSMENT_PROCEEDING',
    });

    const fields = res.suppliedDatesAndPeriods.map((e) => e.field);
    expect(fields).toContain('transactionDate');
    expect(fields).toContain('paymentOrCreditDate');
    expect(fields).toContain('proceedingOrNoticeDate');

    const byField = Object.fromEntries(res.suppliedDatesAndPeriods.map((e) => [e.field, e.value]));
    expect(byField.transactionDate).toBe('2025-02-10');
    expect(byField.paymentOrCreditDate).toBe('2025-03-05');
    expect(byField.proceedingOrNoticeDate).toBe('2026-09-15');
  });
});
