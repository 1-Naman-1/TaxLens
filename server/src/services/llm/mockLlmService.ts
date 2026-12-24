import type {
  LlmGenerationResult,
  LlmService,
  LlmStructuredRequest,
} from '../interfaces/index.js';
import type {
  ExtractedDates,
  ExtractedParty,
  InferredFact,
  LlmQueryExtractionPayload,
  MissingMaterialFact,
  ResearchContext,
  SuppliedFact,
} from '../research/schemas.js';

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function normalizeDateToken(raw: string): string | null {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(raw);
  if (iso && iso[1] && iso[2] && iso[3]) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }

  const dmyText = /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+),?\s+(\d{4})\b/i.exec(raw);
  if (dmyText && dmyText[1] && dmyText[2] && dmyText[3]) {
    const mm = MONTH_MAP[dmyText[2].toLowerCase()];
    if (mm) {
      return `${dmyText[3]}-${mm}-${dmyText[1].padStart(2, '0')}`;
    }
  }

  const mdyText = /\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i.exec(raw);
  if (mdyText && mdyText[1] && mdyText[2] && mdyText[3]) {
    const mm = MONTH_MAP[mdyText[1].toLowerCase()];
    if (mm) {
      return `${mdyText[3]}-${mm}-${mdyText[2].padStart(2, '0')}`;
    }
  }

  const dmySlash = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(raw);
  if (dmySlash && dmySlash[1] && dmySlash[2] && dmySlash[3]) {
    return `${dmySlash[3]}-${dmySlash[2].padStart(2, '0')}-${dmySlash[1].padStart(2, '0')}`;
  }

  return null;
}

function extractLabeledDate(text: string, labelPattern: RegExp): string | null {
  const match = labelPattern.exec(text);
  if (!match || !match[1]) return null;
  return normalizeDateToken(match[1]);
}

function normalizeFiscalSpan(rawStartYear: string, rawEndYear?: string): string {
  const start = Number(rawStartYear);
  if (rawEndYear) {
    const endShort = rawEndYear.length === 4 ? rawEndYear.slice(2) : rawEndYear.padStart(2, '0');
    return `${start}-${endShort}`;
  }
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

function extractOriginalQueryFromPrompt(prompt: string): string {
  const marker = /<USER_QUERY>\s*([\s\S]*?)\s*<\/USER_QUERY>/i.exec(prompt);
  if (marker && marker[1]) {
    return marker[1].trim();
  }
  return prompt.trim();
}

function extractFiscalDates(text: string): ExtractedDates {
  const dates: ExtractedDates = {
    transactionDate: null,
    paymentOrCreditDate: null,
    previousYear: null,
    financialYear: null,
    assessmentYear: null,
    taxYear: null,
    returnOrCompliancePeriod: null,
    proceedingOrNoticeDate: null,
    amendmentReferenceDate: null,
  };

  const fyMatch = /\b(?:FY|F\.Y\.|Financial\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(text);
  if (fyMatch && fyMatch[1]) {
    dates.financialYear = normalizeFiscalSpan(fyMatch[1], fyMatch[2]);
  }

  const pyMatch = /\b(?:PY|P\.Y\.|Previous\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(text);
  if (pyMatch && pyMatch[1]) {
    dates.previousYear = normalizeFiscalSpan(pyMatch[1], pyMatch[2]);
  }

  const ayMatch = /\b(?:AY|A\.Y\.|Assessment\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(text);
  if (ayMatch && ayMatch[1]) {
    dates.assessmentYear = normalizeFiscalSpan(ayMatch[1], ayMatch[2]);
  }

  const tyMatch = /\b(?:TY|T\.Y\.|Tax\s+Year)\s*[:.-]?\s*(\d{4})\s*[-–/]\s*(\d{2,4})\b/i.exec(text);
  if (tyMatch && tyMatch[1]) {
    dates.taxYear = normalizeFiscalSpan(tyMatch[1], tyMatch[2]);
  }

  dates.proceedingOrNoticeDate = extractLabeledDate(
    text,
    /(?:notice|assessment\s+order|scrutiny\s+notice|order|appeal|hearing)\s+(?:dated|issued\s+on|on|date[:\s]+)\s*([A-Za-z0-9,./\-\s]{6,22})/i
  );

  dates.paymentOrCreditDate = extractLabeledDate(
    text,
    /(?:paid|payment|credited|remitted)\s+(?:on|date[:\s]+)\s*([A-Za-z0-9,./\-\s]{6,22})/i
  );

  dates.transactionDate = extractLabeledDate(
    text,
    /(?:invoice|invoiced|transaction|sold|sale|executed|incurred|acquired|agreement|rendered|services?\s+on)\s+(?:dated|on|in|date[:\s]+)?\s*([A-Za-z0-9,./\-\s]{6,22})/i
  );

  if (
    !dates.transactionDate &&
    !dates.paymentOrCreditDate &&
    !dates.proceedingOrNoticeDate
  ) {
    const anyDate = normalizeDateToken(text);
    if (anyDate) {
      if (/\b(notice|assessment|appeal|scrutiny|order)\b/i.test(text)) {
        dates.proceedingOrNoticeDate = anyDate;
      } else if (/\b(paid|payment|credit|credited|remitted|tds)\b/i.test(text)) {
        dates.paymentOrCreditDate = anyDate;
      } else {
        dates.transactionDate = anyDate;
      }
    }
  }

  return dates;
}

function detectContext(text: string): ResearchContext {
  if (/\b(appeal|cit\(a\)|itat|high court|supreme court|litigation|stay of demand)\b/i.test(text)) {
    return 'APPEAL_LITIGATION';
  }
  if (
    /\b(notice|scrutiny|reassessment|148|143\(2\)|143\(3\)|assessment proceeding|penalty notice|show cause)\b/i.test(
      text
    )
  ) {
    return 'ASSESSMENT_PROCEEDING';
  }
  if (
    /\b(paid|payment|sold|sale|remitted|invoice|tds|deduct|withhold|expense|expenditure|return|claim|deduction|exemption)\b/i.test(
      text
    )
  ) {
    return 'TRANSACTION_COMPLIANCE';
  }
  if (/\b(what is|meaning of|define|explain|interpretation)\b/i.test(text)) {
    return 'GENERAL_INTERPRETATION';
  }
  return 'UNCLEAR';
}

function detectCategory(text: string): string {
  if (/\b(tds|withholding|194[a-z]*|195|deduct tax)\b/i.test(text)) return 'TDS / Withholding';
  if (/\b(foreign|remittance|non[- ]resident|dtaa|overseas|usa|uk|singapore|usd|eur|gbp)\b/i.test(text)) {
    return 'Foreign Remittance';
  }
  if (/\b(capital gain|shares|property|unlisted|ltcg|stcg|sale of|sold)\b/i.test(text)) {
    return 'Capital Gains';
  }
  if (/\b(expenditure|expense|deductible|disallowance|40\(a\)|37\(1\)|43b)\b/i.test(text)) {
    return 'Business Expenditure';
  }
  if (/\b(notice|penalty|scrutiny|reassessment|148|143\(2\)|270a)\b/i.test(text)) {
    return 'Penalty/Notice';
  }
  if (/\b(exemption|deduction|80c|80d|54|54f|10\(10d\))\b/i.test(text)) {
    return 'Exemption/Deduction';
  }
  if (/\b(return|itr|filing|due date|belated|revised return|44ab|audit)\b/i.test(text)) {
    return 'Return Compliance';
  }
  return 'Other';
}

function extractAmount(text: string): LlmQueryExtractionPayload['amount'] {
  const inrCrore = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(crore|cr)/i.exec(text);
  if (inrCrore && inrCrore[1]) {
    const val = Number(inrCrore[1].replace(/,/g, '')) * 10_000_000;
    return { value: val, currency: 'INR', rawText: inrCrore[0].trim(), source: 'SUPPLIED' };
  }

  const inrLakh = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)\s*(lakh|lakhs|lac|lacs)/i.exec(text);
  if (inrLakh && inrLakh[1]) {
    const val = Number(inrLakh[1].replace(/,/g, '')) * 100_000;
    return { value: val, currency: 'INR', rawText: inrLakh[0].trim(), source: 'SUPPLIED' };
  }

  const inrPlain = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d+)?)/i.exec(text);
  if (inrPlain && inrPlain[1]) {
    const val = Number(inrPlain[1].replace(/,/g, ''));
    return { value: val, currency: 'INR', rawText: inrPlain[0].trim(), source: 'SUPPLIED' };
  }

  const usdMatch = /(?:usd|\$)\s*([\d,]+(?:\.\d+)?)/i.exec(text);
  if (usdMatch && usdMatch[1]) {
    const val = Number(usdMatch[1].replace(/,/g, ''));
    return { value: val, currency: 'USD', rawText: usdMatch[0].trim(), source: 'SUPPLIED' };
  }

  return null;
}

function extractStatutoryRefs(text: string): string[] {
  const refs = new Set<string>();
  const secRegex = /\b(?:section|sec\.?|s\.)\s*(\d+[A-Z]*(?:\(\d+[a-z]*\))*)/gi;
  let m: RegExpExecArray | null;
  while ((m = secRegex.exec(text)) !== null) {
    if (m[1]) refs.add(`Section ${m[1]}`);
  }
  const ruleRegex = /\brule\s*(\d+[A-Z]*(?:\(\d+[a-z]*\))*)/gi;
  while ((m = ruleRegex.exec(text)) !== null) {
    if (m[1]) refs.add(`Rule ${m[1]}`);
  }
  return Array.from(refs);
}

/**
 * Deterministic rule-based LLM stand-in used ONLY in automated tests or explicit
 * LLM_PROVIDER=mock local development so offline suites execute zero external calls.
 */
export class MockDeterministicLlmService implements LlmService {
  readonly provider = 'mock' as const;
  readonly model = 'mock-deterministic-v1';

  async generateStructured<T>(
    request: LlmStructuredRequest<T>
  ): Promise<LlmGenerationResult<T>> {
    const query = extractOriginalQueryFromPrompt(request.prompt);
    const dates = extractFiscalDates(query);
    const researchContext = detectContext(query);
    const transactionCategory = detectCategory(query);
    const amount = extractAmount(query);
    const explicitStatutoryRefs = extractStatutoryRefs(query);

    const parties: ExtractedParty[] = [];
    const suppliedFacts: SuppliedFact[] = [];
    const inferredFacts: InferredFact[] = [];
    const missingMaterialFacts: MissingMaterialFact[] = [];
    const candidateLegalConcepts: string[] = [];

    const hasCompany = /\b(company|pvt\.?\s*ltd|private limited|llp|firm|indian company)\b/i.test(query);
    const hasIndividual = /\b(individual|salaried|person|assessee)\b/i.test(query);
    const isNonResident = /\b(non[- ]resident|foreign company|foreign consultant|us company|uk vendor|singapore|overseas)\b/i.test(query);
    const isResident = /\b(resident\s+(?:individual|company|entity|firm|indian|consultant)|indian\s+(?:company|resident))\b/i.test(query);
    const isRnor = /\brnor\b|resident but not ordinarily resident/i.test(query);

    if (hasCompany || isResident) {
      parties.push({
        role: 'Payer / Taxpayer',
        entityType: hasCompany ? 'Company' : hasIndividual ? 'Individual' : null,
        residentialStatus: isRnor ? 'RNOR' : isResident ? 'RESIDENT' : 'UNKNOWN',
        source: isResident || hasCompany ? 'SUPPLIED' : 'INFERRED',
      });
    } else if (hasIndividual) {
      parties.push({
        role: 'Taxpayer',
        entityType: 'Individual',
        residentialStatus: isRnor ? 'RNOR' : isResident ? 'RESIDENT' : 'UNKNOWN',
        source: 'SUPPLIED',
      });
    }

    if (isNonResident) {
      parties.push({
        role: 'Payee / Counterparty',
        entityType: /\bforeign company|us company|uk vendor\b/i.test(query) ? 'Foreign Company' : null,
        residentialStatus: 'NON_RESIDENT',
        source: 'SUPPLIED',
      });
    }

    if (researchContext !== 'UNCLEAR') {
      suppliedFacts.push({
        key: 'researchContext',
        label: 'Research context',
        value: researchContext,
        source: 'SUPPLIED',
      });
    }
    if (amount?.rawText) {
      suppliedFacts.push({
        key: 'amount',
        label: 'Amount',
        value: amount.rawText,
        source: 'SUPPLIED',
      });
    }
    if (dates.transactionDate) {
      suppliedFacts.push({
        key: 'transactionDate',
        label: 'Transaction / invoice date',
        value: dates.transactionDate,
        source: 'SUPPLIED',
      });
    }
    if (dates.paymentOrCreditDate) {
      suppliedFacts.push({
        key: 'paymentOrCreditDate',
        label: 'Payment / credit date',
        value: dates.paymentOrCreditDate,
        source: 'SUPPLIED',
      });
    }
    if (dates.financialYear) {
      suppliedFacts.push({
        key: 'financialYear',
        label: 'Financial Year (FY)',
        value: dates.financialYear,
        source: 'SUPPLIED',
      });
    }
    if (dates.previousYear) {
      suppliedFacts.push({
        key: 'previousYear',
        label: 'Previous Year (PY)',
        value: dates.previousYear,
        source: 'SUPPLIED',
      });
    }
    if (dates.assessmentYear) {
      suppliedFacts.push({
        key: 'assessmentYear',
        label: 'Assessment Year (AY)',
        value: dates.assessmentYear,
        source: 'SUPPLIED',
      });
    }
    if (dates.taxYear) {
      suppliedFacts.push({
        key: 'taxYear',
        label: 'Tax Year (TY)',
        value: dates.taxYear,
        source: 'SUPPLIED',
      });
    }
    if (dates.proceedingOrNoticeDate) {
      suppliedFacts.push({
        key: 'proceedingOrNoticeDate',
        label: 'Proceeding / notice date',
        value: dates.proceedingOrNoticeDate,
        source: 'SUPPLIED',
      });
    }
    if (isResident) {
      suppliedFacts.push({
        key: 'residentialStatus',
        label: 'Taxpayer residential status',
        value: isRnor ? 'RNOR' : 'RESIDENT',
        source: 'SUPPLIED',
      });
    }
    if (isNonResident) {
      suppliedFacts.push({
        key: 'payeeResidentialStatus',
        label: 'Payee residential status',
        value: 'NON_RESIDENT',
        source: 'SUPPLIED',
      });
    }
    if (/\b(technical service|technical consultancy|software|saas|royalty|professional fee)\b/i.test(query)) {
      suppliedFacts.push({
        key: 'natureOfPayment',
        label: 'Nature of payment',
        value: 'Technical / professional / royalty service',
        source: 'SUPPLIED',
      });
    }

    if (transactionCategory === 'TDS / Withholding') {
      candidateLegalConcepts.push('TDS / withholding tax applicability');
    }
    if (/\b(technical service|consultancy)\b/i.test(query)) {
      candidateLegalConcepts.push('Fees for technical services (FTS)');
    }
    if (isNonResident) {
      candidateLegalConcepts.push('DTAA / non-resident withholding');
      inferredFacts.push({
        key: 'possibleTreatyCheck',
        label: 'DTAA applicability check',
        value: 'May require treaty benefit & TRC check',
        reason: 'Query involves a non-resident or overseas counterparty; DTAA status was not explicitly stated.',
        source: 'INFERRED',
      });
    }
    if (transactionCategory === 'Capital Gains') {
      candidateLegalConcepts.push('Capital gains taxability and holding period');
    }
    if (transactionCategory === 'Penalty/Notice') {
      candidateLegalConcepts.push('Assessment / notice procedure and limitation');
    }

    const hasAnyPeriod = Boolean(
      dates.transactionDate ||
        dates.paymentOrCreditDate ||
        dates.financialYear ||
        dates.previousYear ||
        dates.assessmentYear ||
        dates.taxYear ||
        dates.proceedingOrNoticeDate
    );

    if (!hasAnyPeriod) {
      missingMaterialFacts.push({
        key: 'applicableDateOrPeriod',
        question:
          'What is the exact transaction/payment date or relevant Financial Year / Assessment Year / Tax Year?',
        whyItMatters:
          'Determines whether the Income-tax Act, 1961 or Income-tax Act, 2025 (effective 1 April 2026) and which historical provision version applies.',
        priority: 'CRITICAL',
      });
    }

    if (
      (transactionCategory === 'TDS / Withholding' || transactionCategory === 'Foreign Remittance') &&
      !isNonResident &&
      !isResident
    ) {
      missingMaterialFacts.push({
        key: 'residentialStatus',
        question: 'What is the residential status of both payer and payee (Resident, Non-Resident, or RNOR)?',
        whyItMatters:
          'Withholding provisions differ fundamentally between domestic payments and payments to non-residents.',
        priority: 'CRITICAL',
      });
    }

    if (transactionCategory === 'Foreign Remittance' || (isNonResident && !/\b(dtaa|trc|pe|permanent establishment)\b/i.test(query))) {
      missingMaterialFacts.push({
        key: 'dtaaAndPeStatus',
        question: 'Does the non-resident hold a valid TRC/Form 10F and have any Permanent Establishment (PE) in India?',
        whyItMatters:
          'Affects whether DTAA rates override domestic Act rates and whether business income is taxable in India.',
        priority: 'IMPORTANT',
      });
    }

    if (
      (transactionCategory === 'TDS / Withholding' || transactionCategory === 'Business Expenditure') &&
      !amount
    ) {
      missingMaterialFacts.push({
        key: 'transactionAmount',
        question: 'What is the gross payment amount (and currency, if foreign)?',
        whyItMatters: 'Determines threshold exemptions and withholding obligation.',
        priority: 'IMPORTANT',
      });
    }

    const searchTerms = Array.from(
      new Set(
        [
          ...explicitStatutoryRefs,
          ...candidateLegalConcepts,
          transactionCategory !== 'Other' ? transactionCategory : '',
        ].filter(Boolean)
      )
    );

    const payload: LlmQueryExtractionPayload = {
      suggestedTitle:
        query.length > 68 ? `${query.slice(0, 65).trim()}...` : query || 'Tax Research Query',
      issueDescription: query,
      researchContext,
      transactionCategory,
      parties,
      amount,
      dates,
      suppliedFacts,
      inferredFacts,
      missingMaterialFacts: missingMaterialFacts.slice(0, 4),
      candidateLegalConcepts,
      explicitStatutoryRefs,
      searchTerms,
    };

    const validated = request.schema.parse(payload);
    return {
      data: validated,
      usage: {
        inputTokens: Math.max(1, Math.ceil(request.prompt.length / 4)),
        outputTokens: Math.max(1, Math.ceil(JSON.stringify(validated).length / 4)),
        model: this.model,
      },
    };
  }
}
