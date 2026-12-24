import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { connectToDatabase, disconnectFromDatabase } from '../db/mongo.js';
import { DOCUMENT_TYPES, type SupportedMimeType } from '../models/LegalDocument.js';
import { IngestionPipeline } from '../services/ingestion/index.js';
import { log } from '../utils/logger.js';

const optionalDateSchema = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((val, ctx) => {
    if (val === null || val === undefined || val === '') return null;
    const d = new Date(val.trim());
    if (Number.isNaN(d.getTime())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Invalid ISO date: ${val}` });
      return z.NEVER;
    }
    return d;
  });

const manifestEntrySchema = z.object({
  filePath: z.string().trim().min(1),
  title: z.string().trim().min(1),
  documentType: z.enum(DOCUMENT_TYPES),
  legalStatusNote: z.string().trim().nullable().optional(),
  issuingAuthority: z.string().trim().min(1),
  actOrRulesName: z.string().trim().nullable().optional(),
  officialUrl: z.string().trim().url().nullable().optional(),
  publicationDate: optionalDateSchema.optional(),
  commencementDate: optionalDateSchema.optional(),
  effectiveFrom: optionalDateSchema.optional(),
  effectiveUntil: optionalDateSchema.optional(),
  applicablePeriods: z
    .object({
      financialYears: z.array(z.string().trim()).optional(),
      assessmentYears: z.array(z.string().trim()).optional(),
      taxYears: z.array(z.string().trim()).optional(),
    })
    .optional(),
  amendmentInfo: z.string().trim().nullable().optional(),
});

const manifestSchema = z.object({
  sources: z.array(manifestEntrySchema).min(1, 'Manifest must contain at least one source entry.'),
});

function parseManifestArg(argv: string[]): string {
  const index = argv.indexOf('--manifest');
  if (index === -1 || !argv[index + 1]) {
    throw new Error('Usage: npm run ingest:batch -- --manifest <path-to-manifest.json>');
  }
  return path.resolve(argv[index + 1] as string);
}

function detectLocalMimeType(filePath: string, buffer: Buffer): SupportedMimeType {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new Error(`File "${filePath}" does not begin with a valid %PDF- signature.`);
    }
    return 'application/pdf';
  }
  if (ext === '.html' || ext === '.htm') {
    return 'text/html';
  }
  throw new Error(`Unsupported file extension "${ext}" for "${filePath}". Expected .pdf, .html, or .htm.`);
}

async function runBatchIngest(): Promise<void> {
  const manifestPath = parseManifestArg(process.argv.slice(2));
  const rawJson = await fs.readFile(manifestPath, 'utf8');
  const parsedManifest = manifestSchema.parse(JSON.parse(rawJson));
  const manifestDir = path.dirname(manifestPath);

  const env = getEnv();
  const maxBytes = env.MAX_INGEST_FILE_SIZE_MB * 1024 * 1024;
  await connectToDatabase(env.MONGODB_URI);

  const pipeline = new IngestionPipeline();
  const summary = {
    created: 0,
    updated: 0,
    reextracted: 0,
    skippedUnchanged: 0,
    needsReview: 0,
    failed: 0,
  };

  try {
    console.log(`\nTaxLens Batch Ingestion — ${parsedManifest.sources.length} manifest item(s)\n`);

    for (const entry of parsedManifest.sources) {
      const resolvedFile = path.isAbsolute(entry.filePath)
        ? entry.filePath
        : path.resolve(manifestDir, entry.filePath);

      try {
        const buffer = await fs.readFile(resolvedFile);
        if (buffer.byteLength > maxBytes) {
          throw new Error(
            `File exceeds MAX_INGEST_FILE_SIZE_MB (${env.MAX_INGEST_FILE_SIZE_MB} MB).`
          );
        }

        const mimeType = detectLocalMimeType(resolvedFile, buffer);
        const result = await pipeline.ingestFromBuffer({
          buffer,
          mimeType,
          originalFileName: path.basename(resolvedFile),
          provenance: {
            title: entry.title,
            documentType: entry.documentType,
            legalStatusNote: entry.legalStatusNote ?? null,
            issuingAuthority: entry.issuingAuthority,
            actOrRulesName: entry.actOrRulesName ?? null,
            officialUrl: entry.officialUrl ?? null,
            publicationDate: entry.publicationDate ?? null,
            commencementDate: entry.commencementDate ?? null,
            effectiveFrom: entry.effectiveFrom ?? null,
            effectiveUntil: entry.effectiveUntil ?? null,
            applicablePeriods: entry.applicablePeriods,
            amendmentInfo: entry.amendmentInfo ?? null,
          },
          sourceInputType: 'BATCH_CLI',
          sourceUrlOrFile: resolvedFile,
        });

        switch (result.outcome) {
          case 'CREATED':
            summary.created += 1;
            break;
          case 'UPDATED_NEW_HASH':
            summary.updated += 1;
            break;
          case 'REEXTRACTED':
            summary.reextracted += 1;
            break;
          case 'SKIPPED_UNCHANGED':
            summary.skippedUnchanged += 1;
            break;
          case 'NEEDS_REVIEW':
            summary.needsReview += 1;
            break;
          case 'FAILED':
            summary.failed += 1;
            break;
        }

        const shortHash = result.document.contentHash.slice(0, 12);
        console.log(
          `[${result.outcome.padEnd(17)}] ${entry.title} (hash=${shortHash}, chars=${result.document.extractionSummary.charCount})`
        );
      } catch (err) {
        summary.failed += 1;
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[FAILED           ] ${entry.title} — ${message}`);
        log('error', 'batch_ingest_item_failed', {
          filePath: resolvedFile,
          title: entry.title,
          error: err instanceof Error ? err : new Error(message),
        });
      }
    }

    console.log('\nBatch Ingestion Summary');
    console.table([
      {
        Ingested: summary.created,
        Updated: summary.updated,
        Reextracted: summary.reextracted,
        SkippedUnchanged: summary.skippedUnchanged,
        NeedsReview: summary.needsReview,
        Failed: summary.failed,
      },
    ]);
  } finally {
    await disconnectFromDatabase();
  }
}

runBatchIngest().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
