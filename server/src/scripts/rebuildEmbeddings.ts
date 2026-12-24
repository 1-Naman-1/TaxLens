import { connectToDatabase, disconnectFromDatabase } from '../db/mongo.js';
import { rebuildCorpusEmbeddings } from '../services/retrieval/index.js';
import { log } from '../utils/logger.js';

async function main() {
  const args = new Set(process.argv.slice(2));
  const forceReembed = args.has('--force');

  console.log(
    `[TaxLens] Starting corpus embedding rebuild (forceReembed=${forceReembed})...`
  );

  await connectToDatabase();
  try {
    const summary = await rebuildCorpusEmbeddings({ forceReembed });
    console.log(JSON.stringify(summary, null, 2));

    if (summary.documentsFailed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await disconnectFromDatabase();
  }
}

main().catch((err) => {
  log('error', 'index:rebuild CLI failed', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
