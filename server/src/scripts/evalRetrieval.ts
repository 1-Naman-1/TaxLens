import { connectToDatabase, disconnectFromDatabase } from '../db/mongo.js';
import { HybridLegalRetriever } from '../services/retrieval/index.js';
import type { RetrievalFilters } from '../services/interfaces/index.js';
import { log } from '../utils/logger.js';

export interface EvalQueryCase {
  id: string;
  query: string;
  filters?: RetrievalFilters;
  expectedIdentifiers: string[];
  expectedVersionIdentifier?: string;
}

/**
 * Sample evaluation suite template covering exact identifiers, substantive phrases,
 * and historical date filters. Customize expectedIdentifiers to match your ingested
 * official corpus before running live evaluation against MongoDB + Qdrant.
 */
const DEFAULT_EVAL_CASES: EvalQueryCase[] = [
  {
    id: 'exact-section-194j',
    query: 'Section 194J TDS fees for professional or technical services',
    expectedIdentifiers: ['194J', '194J(1)'],
  },
  {
    id: 'exact-rule-115',
    query: 'Rule 115 rate of exchange for conversion into rupees',
    expectedIdentifiers: ['Rule 115', '115'],
  },
  {
    id: 'historical-194j-2022',
    query: 'Section 194J fees for technical services threshold',
    filters: {
      targetDate: '2022-06-15',
      includeUnknownDates: false,
    },
    expectedIdentifiers: ['194J', '194J(1)'],
  },
];

function computeRecallAndPrecision(
  retrievedIds: string[],
  expectedIds: string[],
  k: number
): { recallAtK: number; precisionAtK: number; hit: boolean } {
  const topK = retrievedIds.slice(0, k).map((id) => id.toLowerCase().trim());
  const expectedSet = new Set(expectedIds.map((id) => id.toLowerCase().trim()));
  if (expectedSet.size === 0) {
    return { recallAtK: 0, precisionAtK: 0, hit: false };
  }

  let hits = 0;
  for (const id of topK) {
    if (expectedSet.has(id)) {
      hits++;
    }
  }
  const uniqueExpectedMatched = new Set(topK.filter((id) => expectedSet.has(id))).size;
  return {
    recallAtK: uniqueExpectedMatched / expectedSet.size,
    precisionAtK: topK.length > 0 ? hits / topK.length : 0,
    hit: uniqueExpectedMatched > 0,
  };
}

async function main() {
  const kArgIdx = process.argv.indexOf('--k');
  const k = kArgIdx !== -1 && process.argv[kArgIdx + 1] ? Number(process.argv[kArgIdx + 1]) : 5;
  const topK = Number.isInteger(k) && k > 0 ? k : 5;

  console.log(`[TaxLens] Running retrieval evaluation (K=${topK}) against indexed corpus...`);
  await connectToDatabase();

  try {
    const retriever = new HybridLegalRetriever();
    let totalRecall = 0;
    let totalPrecision = 0;
    let totalHits = 0;
    const caseResults = [];

    for (const testCase of DEFAULT_EVAL_CASES) {
      const result = await retriever.search({
        query: testCase.query,
        filters: testCase.filters,
        topK,
        expandParentContext: false,
      });

      const retrievedIds = result.candidates.map((c) => c.identifier ?? 'UNIDENTIFIED');
      const metrics = computeRecallAndPrecision(retrievedIds, testCase.expectedIdentifiers, topK);

      totalRecall += metrics.recallAtK;
      totalPrecision += metrics.precisionAtK;
      if (metrics.hit) totalHits++;

      caseResults.push({
        id: testCase.id,
        query: testCase.query,
        expectedIdentifiers: testCase.expectedIdentifiers,
        retrievedIdentifiers: retrievedIds,
        recallAtK: Number(metrics.recallAtK.toFixed(3)),
        precisionAtK: Number(metrics.precisionAtK.toFixed(3)),
        hit: metrics.hit,
        degraded: result.degraded,
        durationMs: result.durationMs,
      });
    }

    const count = Math.max(1, DEFAULT_EVAL_CASES.length);
    console.log(
      JSON.stringify(
        {
          k: topK,
          casesEvaluated: DEFAULT_EVAL_CASES.length,
          meanRecallAtK: Number((totalRecall / count).toFixed(3)),
          meanPrecisionAtK: Number((totalPrecision / count).toFixed(3)),
          hitRateAtK: Number((totalHits / count).toFixed(3)),
          results: caseResults,
        },
        null,
        2
      )
    );
  } finally {
    await disconnectFromDatabase();
  }
}

main().catch((err) => {
  log('error', 'eval:retrieval CLI failed', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
