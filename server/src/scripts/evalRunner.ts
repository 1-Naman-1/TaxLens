import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { connectToDatabase, disconnectFromDatabase } from '../db/mongo.js';
import { getSourceTierForDocumentType } from '../models/LegalDocument.js';
import type { RetrievedEvidenceItem, StructuredResearchAnswer } from '../models/ResearchResult.js';
import {
  evalDatasetSchema,
  type EvalCase,
  type EvalCaseReport,
  type EvalCorpusDoc,
  type EvalDataset,
  type EvalMetricsSummary,
  type EvalRunReport,
} from '../services/evaluation/evalSchema.js';
import { MockDeterministicLlmService } from '../services/llm/mockLlmService.js';
import {
  buildResearchQueryPlan,
  analyzeQueryWithLlm,
  extractGeneratedClaims,
  synthesizeGroundedAnswer,
  type StructuredQueryRepresentation,
} from '../services/research/index.js';
import { resolveTemporalApplicability } from '../services/temporal/temporalResolver.js';
import {
  verifyResearchResult,
  type RegistrySnapshot,
} from '../services/verification/index.js';

export interface RunEvalOptions {
  mode: 'offline' | 'live';
  datasetPath: string;
  writeReport?: boolean;
  reportsDir?: string;
}

function normalizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:section|sec\.?|s\.|rule|r\.)\s*/i, '')
    .replace(/\s+/g, '')
    .trim();
}

function meanOrZero(values: Array<number | null>): number {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return 0;
  return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(4));
}

function buildOfflineRegistryAndEvidence(fixtures: EvalCorpusDoc[]): {
  snapshot: RegistrySnapshot;
  evidencePool: RetrievedEvidenceItem[];
} {
  const legalDocuments = new Map();
  const provisions = new Map();
  const provisionVersions = new Map();
  const evidencePool: RetrievedEvidenceItem[] = [];

  fixtures.forEach((doc, idx) => {
    const docId = new mongoose.Types.ObjectId().toString();
    const provId = new mongoose.Types.ObjectId().toString();
    const verId = new mongoose.Types.ObjectId().toString();
    const tier = getSourceTierForDocumentType(doc.documentType);
    const pubDate = doc.publicationDate ? new Date(`${doc.publicationDate}T00:00:00.000Z`) : null;
    const validFrom = doc.validFrom ? new Date(`${doc.validFrom}T00:00:00.000Z`) : null;
    const validUntil = doc.validUntil ? new Date(`${doc.validUntil}T00:00:00.000Z`) : null;

    legalDocuments.set(docId, {
      id: docId,
      title: doc.title,
      documentType: doc.documentType,
      sourceTier: tier,
      officialUrl: doc.officialUrl,
      publicationDate: pubDate,
      effectiveFrom: validFrom,
      effectiveUntil: validUntil,
    });

    provisions.set(provId, {
      id: provId,
      legalDocumentId: docId,
      identifier: doc.identifier,
      documentType: doc.documentType,
      sourceTier: tier,
    });

    provisionVersions.set(verId, {
      id: verId,
      provisionId: provId,
      versionIdentifier: doc.versionIdentifier,
      validFrom,
      validUntil,
    });

    evidencePool.push({
      evidenceKey: `E${idx + 1}`,
      chunkId: `chunk-${doc.docKey}`,
      legalDocumentId: docId,
      documentTitle: doc.title,
      documentType: doc.documentType,
      sourceTier: tier,
      issuingAuthority: doc.issuingAuthority,
      provisionId: provId,
      provisionVersionId: verId,
      identifier: doc.identifier,
      hierarchyPath: doc.hierarchyPath,
      versionIdentifier: doc.versionIdentifier,
      validFrom,
      validUntil,
      publicationDate: pubDate,
      officialUrl: doc.officialUrl,
      retrievedAt: new Date(),
      lastVerifiedAt: null,
      verificationStatus: 'UNVERIFIED',
      excerptText: doc.excerptText,
      expandedContext: [],
      scores: {
        vectorScore: null,
        vectorRank: null,
        bm25Score: 1,
        bm25Rank: idx + 1,
        rrfScore: 0.02,
        sourceTierBoost: 1 + (6 - tier) * 0.05,
        rerankScore: 1,
        finalScore: 0.03,
        matchSources: ['bm25'],
        reasons: ['offline-eval-fixture'],
      },
    });
  });

  return {
    snapshot: { legalDocuments, provisions, provisionVersions },
    evidencePool,
  };
}

function selectOfflineEvidence(
  evalCase: EvalCase,
  sq: StructuredQueryRepresentation,
  targetDateIso: string | null,
  pool: RetrievedEvidenceItem[]
): RetrievedEvidenceItem[] {
  if (evalCase.category === 'INSUFFICIENT_EVIDENCE_ABSTENTION') {
    return [];
  }

  const queryLower = `${evalCase.originalQuestion} ${sq.searchTerms.join(' ')}`.toLowerCase();

  const scored = pool.map((ev) => {
    let score = 0;
    const evIdNorm = ev.identifier ? normalizeId(ev.identifier) : '';

    if (evIdNorm && queryLower.includes(evIdNorm)) score += 50;
    if (evalCase.category === 'ACT_1961_VS_2025' && ev.documentTitle.includes('2025')) score += 60;
    if (evalCase.category === 'CONFLICTING_OR_INCOMPLETE_SOURCES' && evIdNorm === '194j') {
      score += 40;
    }

    // Word overlap
    const words = queryLower.split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
    const hay = `${ev.documentTitle} ${ev.excerptText}`.toLowerCase();
    for (const w of words) {
      if (hay.includes(w)) score += 2;
    }

    // Temporal match check
    if (targetDateIso) {
      const targetTs = new Date(`${targetDateIso}T00:00:00.000Z`).getTime();
      const fromTs = ev.validFrom ? new Date(ev.validFrom).getTime() : null;
      const untilTs = ev.validUntil ? new Date(ev.validUntil).getTime() : null;
      const inRange = (fromTs === null || targetTs >= fromTs) && (untilTs === null || targetTs <= untilTs);
      if (inRange) score += 25;
      else if (fromTs !== null || untilTs !== null) score -= 20;
    }

    // Prefer higher authority tier (T1 > T5), except conflict test keeps FAQ too
    if (evalCase.category !== 'CONFLICTING_OR_INCOMPLETE_SOURCES') {
      score += (6 - ev.sourceTier) * 3;
    }

    return { ev, score };
  });

  const top = scored
    .filter((s) => s.score > 10)
    .sort((a, b) => b.score - a.score)
    .slice(0, evalCase.category === 'CONFLICTING_OR_INCOMPLETE_SOURCES' ? 3 : 2)
    .map((s, idx) => ({
      ...s.ev,
      evidenceKey: `E${idx + 1}`,
    }));

  return top;
}

function injectSyntheticFaults(
  evalCase: EvalCase,
  answer: StructuredResearchAnswer,
  evidence: RetrievedEvidenceItem[]
): StructuredResearchAnswer {
  const fi = evalCase.syntheticFaultInjection;
  if (!fi) return answer;

  const updated: StructuredResearchAnswer = structuredClone(answer);

  if (fi.fakeEvidenceKey) {
    updated.supportingOfficialSources.push({
      evidenceKey: fi.fakeEvidenceKey,
      title: 'Injected Hallucinated Source',
      documentType: 'STATUTE',
      sourceTier: 1,
      identifier: '999Z',
      officialUrl: fi.fakeOfficialUrl ?? 'https://fake.example.invalid/',
      relevanceNote: 'Synthetic fault injection test',
    });
    if (updated.reasoning[0]) {
      updated.reasoning[0].evidenceKeys.push(fi.fakeEvidenceKey);
    }
  }

  if (fi.fakeOfficialUrl && updated.supportingOfficialSources[0]) {
    updated.supportingOfficialSources[0].officialUrl = fi.fakeOfficialUrl;
  }

  if (fi.fabricatedQuote && updated.reasoning[0]) {
    updated.reasoning[0].explanation = `${updated.reasoning[0].explanation} "${fi.fabricatedQuote}"`;
  }

  if (fi.misclassifiedFaqAsStatute) {
    const faq = evidence.find((e) => e.sourceTier >= 3);
    if (faq) {
      updated.reasoning.push({
        point: 'Misclassified FAQ synthetic fault test',
        explanation: faq.excerptText.slice(0, 180),
        evidenceKeys: [faq.evidenceKey],
        basisType: 'STATUTORY_TEXT',
      });
    }
  }

  return updated;
}

async function evaluateSingleCaseOffline(
  evalCase: EvalCase,
  llm: MockDeterministicLlmService,
  offlineSnapshot: RegistrySnapshot,
  evidencePool: RetrievedEvidenceItem[]
): Promise<EvalCaseReport> {
  const started = Date.now();
  const notes: string[] = [];

  const extraction = await analyzeQueryWithLlm(evalCase.originalQuestion, llm);
  const sq = extraction.structuredQuery;
  const hasCriticalMissing = sq.missingMaterialFacts.some((m) => m.priority === 'CRITICAL');

  // Clarification gate
  if (hasCriticalMissing) {
    const clarificationMatched = evalCase.expectedClarification;
    if (!clarificationMatched) {
      notes.push('Unexpectedly paused for clarification.');
    } else {
      notes.push(
        `Correctly halted at AWAITING_CLARIFICATION with ${sq.missingMaterialFacts.length} targeted question(s).`
      );
    }

    return {
      id: evalCase.id,
      category: evalCase.category,
      passed: clarificationMatched,
      durationMs: Date.now() - started,
      status: 'AWAITING_CLARIFICATION',
      overallVerificationStatus: null,
      retrievalRecall: null,
      topPassagePrecision: null,
      provisionIdentified: null,
      historicalVersionMatched: null,
      citationValidityRate: null,
      claimSupportRate: null,
      unsupportedClaimRate: null,
      abstentionMatched: null,
      clarificationMatched,
      notes,
    };
  }

  const temporal = resolveTemporalApplicability({
    dates: sq.dates,
    researchContext: sq.researchContext,
    queryText: sq.originalQuery,
  });

  // Build query plan to verify planning path runs cleanly
  buildResearchQueryPlan(sq, temporal);

  const selectedEvidence = selectOfflineEvidence(
    evalCase,
    sq,
    temporal.resolvedTargetDateIso,
    evidencePool
  );

  const synthesis = await synthesizeGroundedAnswer(
    {
      structuredQuery: sq,
      temporalResolution: temporal,
      retrievedEvidence: selectedEvidence,
    },
    llm
  );

  const draftedAnswer = injectSyntheticFaults(evalCase, synthesis.structuredAnswer, selectedEvidence);
  const draftedClaims = extractGeneratedClaims(draftedAnswer);

  const verified = await verifyResearchResult({
    resultStatus: synthesis.status,
    answer: draftedAnswer,
    claims: draftedClaims,
    retrievedEvidence: selectedEvidence,
    structuredQuery: sq,
    temporalResolution: temporal,
    llmService: llm,
    registrySnapshot: offlineSnapshot,
  });

  const retrievedIds = verified.verifiedEvidence.map((e) => normalizeId(e.identifier ?? ''));
  const expectedIds = evalCase.expectedProvisions.map(normalizeId).filter(Boolean);

  let retrievalRecall: number | null = null;
  let topPassagePrecision: number | null = null;
  let provisionIdentified: boolean | null = null;

  if (expectedIds.length > 0) {
    const matchedExpected = expectedIds.filter((id) => retrievedIds.includes(id));
    retrievalRecall = matchedExpected.length / expectedIds.length;
    topPassagePrecision =
      verified.verifiedEvidence.length > 0
        ? retrievedIds.filter((id) => expectedIds.includes(id)).length /
          verified.verifiedEvidence.length
        : 0;
    provisionIdentified = matchedExpected.length === expectedIds.length;
    if (!provisionIdentified) {
      notes.push(`Expected provision(s) [${evalCase.expectedProvisions.join(', ')}] not all matched.`);
    }
  }

  if (evalCase.irrelevantProvisionsToReject.length > 0 && verified.verifiedEvidence[0]?.identifier) {
    const topNorm = normalizeId(verified.verifiedEvidence[0].identifier);
    const rejected = evalCase.irrelevantProvisionsToReject.map(normalizeId);
    if (rejected.includes(topNorm)) {
      provisionIdentified = false;
      notes.push(`Top retrieved passage was irrelevant provision ${verified.verifiedEvidence[0].identifier}.`);
    }
  }

  let historicalVersionMatched: boolean | null = null;
  if (evalCase.expectedVersionIdentifier) {
    historicalVersionMatched =
      verified.verifiedEvidence[0]?.versionIdentifier === evalCase.expectedVersionIdentifier ||
      verified.verifiedEvidence.some((e) => e.versionIdentifier === evalCase.expectedVersionIdentifier);
    if (!historicalVersionMatched) {
      notes.push(
        `Expected version ${evalCase.expectedVersionIdentifier} not found in retrieved evidence.`
      );
    }
  }

  const metrics = verified.verificationResults.metrics;
  const totalAudited = metrics?.totalClaims ?? 0;
  const supported = (metrics?.supportedCount ?? 0) + (metrics?.partiallySupportedCount ?? 0);
  const unsupported = metrics?.unsupportedCount ?? 0;
  const stripped = metrics?.strippedInvalidCitations ?? 0;
  const validCitations = verified.cleanedAnswer.supportingOfficialSources.length;

  const citationValidityRate =
    validCitations + stripped > 0 ? validCitations / (validCitations + stripped) : evalCase.expectedAbstention ? 1 : null;
  const claimSupportRate = totalAudited > 0 ? supported / totalAudited : null;
  const unsupportedClaimRate = totalAudited > 0 ? unsupported / totalAudited : null;

  const abstentionMatched = evalCase.expectedAbstention
    ? verified.finalStatus === 'INSUFFICIENT_EVIDENCE'
    : null;
  const clarificationMatched = evalCase.expectedClarification ? false : null;

  // Fault injection check: verify the verification engine caught the injected fault!
  let faultInjectionCaught = true;
  if (evalCase.syntheticFaultInjection?.fakeEvidenceKey) {
    const strippedFake = (verified.verificationResults.strippedCitations ?? []).some(
      (s) => s.originalValue === evalCase.syntheticFaultInjection?.fakeEvidenceKey
    );
    if (!strippedFake) {
      faultInjectionCaught = false;
      notes.push('Fault check FAILED: fakeEvidenceKey was not stripped.');
    } else {
      notes.push('Fault check PASSED: fakeEvidenceKey stripped.');
    }
  }
  if (evalCase.syntheticFaultInjection?.fakeOfficialUrl) {
    const strippedUrl = (verified.verificationResults.strippedCitations ?? []).some(
      (s) => s.kind === 'OFFICIAL_URL'
    );
    if (!strippedUrl) {
      faultInjectionCaught = false;
      notes.push('Fault check FAILED: fakeOfficialUrl was not stripped.');
    } else {
      notes.push('Fault check PASSED: fakeOfficialUrl stripped.');
    }
  }
  if (evalCase.syntheticFaultInjection?.fabricatedQuote) {
    const flaggedQuote = (verified.verificationResults.claimAudits ?? []).some((a) =>
      a.issues.includes('QUOTE_NOT_IN_SOURCE')
    );
    if (!flaggedQuote) {
      faultInjectionCaught = false;
      notes.push('Fault check FAILED: fabricatedQuote was not flagged.');
    } else {
      notes.push('Fault check PASSED: fabricatedQuote flagged QUOTE_NOT_IN_SOURCE.');
    }
  }
  if (evalCase.syntheticFaultInjection?.misclassifiedFaqAsStatute) {
    const caughtTierMismatch = (verified.verificationResults.claimAudits ?? []).some((a) =>
      a.issues.includes('SOURCE_TIER_MISMATCH')
    );
    if (!caughtTierMismatch) {
      faultInjectionCaught = false;
      notes.push('Fault check FAILED: misclassified FAQ was not flagged SOURCE_TIER_MISMATCH.');
    } else {
      notes.push('Fault check PASSED: FAQ reclassified to DEPARTMENTAL_GUIDANCE.');
    }
  }

  let conflictCheckPassed = true;
  if (evalCase.expectedConflictCaveat) {
    conflictCheckPassed = (metrics?.conflictsDetected ?? 0) > 0;
    if (!conflictCheckPassed) {
      notes.push('Expected CONFLICTING_SOURCES caveat was not emitted.');
    } else {
      notes.push(`Detected ${metrics?.conflictsDetected} source conflict(s).`);
    }
  }

  const passed =
    faultInjectionCaught &&
    conflictCheckPassed &&
    (abstentionMatched === null || abstentionMatched) &&
    (clarificationMatched === null || clarificationMatched) &&
    (provisionIdentified === null || provisionIdentified) &&
    (historicalVersionMatched === null || historicalVersionMatched);

  return {
    id: evalCase.id,
    category: evalCase.category,
    passed,
    durationMs: Date.now() - started,
    status: verified.finalStatus,
    overallVerificationStatus: verified.verificationResults.overallStatus ?? null,
    retrievalRecall: retrievalRecall !== null ? Number(retrievalRecall.toFixed(4)) : null,
    topPassagePrecision:
      topPassagePrecision !== null ? Number(topPassagePrecision.toFixed(4)) : null,
    provisionIdentified,
    historicalVersionMatched,
    citationValidityRate:
      citationValidityRate !== null ? Number(citationValidityRate.toFixed(4)) : null,
    claimSupportRate: claimSupportRate !== null ? Number(claimSupportRate.toFixed(4)) : null,
    unsupportedClaimRate:
      unsupportedClaimRate !== null ? Number(unsupportedClaimRate.toFixed(4)) : null,
    abstentionMatched,
    clarificationMatched,
    notes,
  };
}

function computeAggregateMetrics(caseReports: EvalCaseReport[]): EvalMetricsSummary {
  const boolRate = (vals: Array<boolean | null>): number => {
    const valid = vals.filter((v): v is boolean => v !== null);
    if (valid.length === 0) return 0;
    return Number((valid.filter(Boolean).length / valid.length).toFixed(4));
  };

  return {
    retrievalRecall: meanOrZero(caseReports.map((c) => c.retrievalRecall)),
    topPassagePrecision: meanOrZero(caseReports.map((c) => c.topPassagePrecision)),
    provisionIdentificationAccuracy: boolRate(caseReports.map((c) => c.provisionIdentified)),
    historicalVersionSelectionAccuracy: boolRate(caseReports.map((c) => c.historicalVersionMatched)),
    citationValidityRate: meanOrZero(caseReports.map((c) => c.citationValidityRate)),
    claimToEvidenceSupportRate: meanOrZero(caseReports.map((c) => c.claimSupportRate)),
    unsupportedClaimRate: meanOrZero(caseReports.map((c) => c.unsupportedClaimRate)),
    correctAbstentionRate: boolRate(caseReports.map((c) => c.abstentionMatched)),
    clarificationQualityRate: boolRate(caseReports.map((c) => c.clarificationMatched)),
    averageCompletionTimeMs: meanOrZero(caseReports.map((c) => c.durationMs)),
  };
}

export async function runEvaluationSuite(options: RunEvalOptions): Promise<EvalRunReport> {
  const raw = await fs.readFile(options.datasetPath, 'utf-8');
  const parsedJson: unknown = JSON.parse(raw);
  const dataset: EvalDataset = evalDatasetSchema.parse(parsedJson);

  const runId = `eval_${crypto.randomUUID().slice(0, 10)}`;
  const caseReports: EvalCaseReport[] = [];

  if (options.mode === 'offline') {
    const llm = new MockDeterministicLlmService();
    const { snapshot, evidencePool } = buildOfflineRegistryAndEvidence(
      dataset.offlineCorpusFixtures
    );
    for (const evalCase of dataset.cases) {
      caseReports.push(
        await evaluateSingleCaseOffline(evalCase, llm, snapshot, evidencePool)
      );
    }
  } else {
    // Live mode executes against real MongoDB/Qdrant/Gemini corpus
    const { executeResearchWorkflow } = await import('../services/workflow/researchGraph.js');
    await connectToDatabase();
    try {
      const dummyUserId = new mongoose.Types.ObjectId().toString();
      for (const evalCase of dataset.cases) {
        const started = Date.now();
        const output = await executeResearchWorkflow({
          userId: dummyUserId,
          rawQuery: evalCase.originalQuestion,
          proceedWithAssumptions: !evalCase.expectedClarification,
        });

        const metrics = output.result?.verificationResults.metrics;
        const totalClaims = metrics?.totalClaims ?? 0;
        const supported = (metrics?.supportedCount ?? 0) + (metrics?.partiallySupportedCount ?? 0);
        const unsupported = metrics?.unsupportedCount ?? 0;
        const stripped = metrics?.strippedInvalidCitations ?? 0;
        const validSources = output.result?.structuredAnswer.supportingOfficialSources.length ?? 0;

        const retrievedIds = (output.result?.retrievedEvidence ?? []).map((e) =>
          normalizeId(e.identifier ?? '')
        );
        const expectedIds = evalCase.expectedProvisions.map(normalizeId).filter(Boolean);
        const retrievalRecall =
          expectedIds.length > 0
            ? expectedIds.filter((id) => retrievedIds.includes(id)).length / expectedIds.length
            : null;
        const topPassagePrecision =
          expectedIds.length > 0 && retrievedIds.length > 0
            ? retrievedIds.filter((id) => expectedIds.includes(id)).length / retrievedIds.length
            : null;
        const provisionIdentified =
          expectedIds.length > 0
            ? expectedIds.every((id) => retrievedIds.includes(id))
            : null;
        const historicalVersionMatched = evalCase.expectedVersionIdentifier
          ? (output.result?.retrievedEvidence ?? []).some(
              (e) => e.versionIdentifier === evalCase.expectedVersionIdentifier
            )
          : null;
        const abstentionMatched = evalCase.expectedAbstention
          ? output.result?.status === 'INSUFFICIENT_EVIDENCE'
          : null;
        const clarificationMatched = evalCase.expectedClarification
          ? output.haltedForClarification
          : null;

        const passed =
          (abstentionMatched === null || abstentionMatched) &&
          (clarificationMatched === null || clarificationMatched) &&
          (provisionIdentified === null || provisionIdentified) &&
          (historicalVersionMatched === null || historicalVersionMatched);

        caseReports.push({
          id: evalCase.id,
          category: evalCase.category,
          passed,
          durationMs: Date.now() - started,
          status: output.haltedForClarification
            ? 'AWAITING_CLARIFICATION'
            : output.result?.status ?? output.sessionStatus,
          overallVerificationStatus: output.result?.verificationResults.overallStatus ?? null,
          retrievalRecall,
          topPassagePrecision,
          provisionIdentified,
          historicalVersionMatched,
          citationValidityRate:
            validSources + stripped > 0 ? validSources / (validSources + stripped) : null,
          claimSupportRate: totalClaims > 0 ? supported / totalClaims : null,
          unsupportedClaimRate: totalClaims > 0 ? unsupported / totalClaims : null,
          abstentionMatched,
          clarificationMatched,
          notes: output.providerError ? [output.providerError.message] : [],
        });
      }
    } finally {
      await disconnectFromDatabase();
    }
  }

  const categoriesCovered = Array.from(new Set(dataset.cases.map((c) => c.category)));
  const metrics = computeAggregateMetrics(caseReports);
  const disclaimer = dataset.isSynthetic
    ? 'SYNTHETIC PLUMBING DATA ONLY — DO NOT TREAT OR MARKET THESE SCORES AS CA-REVIEWED LEGAL ACCURACY (PRD Section 15.4).'
    : dataset.reviewerStatus === 'CA_REVIEWED'
      ? 'Evaluated on a CA-reviewed anonymised dataset. Verify sample size and corpus coverage before citing metrics.'
      : 'Dataset is pending CA review; scores are preliminary internal diagnostics only.';

  const report: EvalRunReport = {
    schemaVersion: '1.0',
    runId,
    generatedAt: new Date().toISOString(),
    mode: options.mode,
    datasetName: dataset.datasetName,
    isSynthetic: dataset.isSynthetic,
    reviewerStatus: dataset.reviewerStatus,
    disclaimer,
    categoriesCovered,
    totalCases: caseReports.length,
    passedCases: caseReports.filter((c) => c.passed).length,
    metrics,
    caseReports,
  };

  if (options.writeReport !== false) {
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const reportsDir = options.reportsDir ?? path.join(serverRoot, 'eval', 'reports');
    await fs.mkdir(reportsDir, { recursive: true });
    const outPath = path.join(
      reportsDir,
      `${new Date().toISOString().replace(/[:.]/g, '-')}-${options.mode}-${runId}.json`
    );
    await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf-8');
    console.log(`[TaxLens eval] Wrote JSON report to ${outPath}`);
  }

  return report;
}

function parseCliArgs(argv: string[]): { mode: 'offline' | 'live'; datasetPath: string } {
  const modeIdx = argv.indexOf('--mode');
  const rawMode = modeIdx !== -1 ? argv[modeIdx + 1] : 'offline';
  const mode: 'offline' | 'live' = rawMode === 'live' ? 'live' : 'offline';

  const datasetIdx = argv.indexOf('--dataset');
  const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const defaultDataset =
    mode === 'offline'
      ? path.join(serverRoot, 'eval', 'dataset.smoke.json')
      : path.join(serverRoot, 'eval', 'dataset.example.json');
  const datasetPath =
    datasetIdx !== -1 && argv[datasetIdx + 1]
      ? path.resolve(process.cwd(), argv[datasetIdx + 1]!)
      : defaultDataset;

  return { mode, datasetPath };
}

const isMainModule =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const { mode, datasetPath } = parseCliArgs(process.argv.slice(2));
  runEvaluationSuite({ mode, datasetPath, writeReport: true })
    .then((report) => {
      if (report.isSynthetic) {
        console.log('\n====================================================================');
        console.log('WARNING: SYNTHETIC PLUMBING FIXTURE — NOT CA-VERIFIED ACCURACY');
        console.log('Do NOT treat or market these smoke scores as legal accuracy.');
        console.log('====================================================================\n');
      }
      console.log(
        JSON.stringify(
          {
            runId: report.runId,
            mode: report.mode,
            datasetName: report.datasetName,
            isSynthetic: report.isSynthetic,
            reviewerStatus: report.reviewerStatus,
            categoriesCovered: report.categoriesCovered,
            passedCases: `${report.passedCases}/${report.totalCases}`,
            metrics: report.metrics,
          },
          null,
          2
        )
      );
      if (report.passedCases < report.totalCases) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error('[TaxLens eval] Evaluation runner failed:', err);
      process.exit(1);
    });
}
