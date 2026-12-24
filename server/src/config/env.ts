import 'dotenv/config';
import { z } from 'zod';

const DEFAULT_ALLOWED_SOURCE_DOMAINS = [
  'incometaxindia.gov.in',
  'indiacode.nic.in',
  'egazette.gov.in',
  'cbdt.gov.in',
  'finmin.nic.in',
  'incometax.gov.in',
].join(',');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters long'),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('7d'),
  CLIENT_ORIGIN: z
    .string()
    .trim()
    .min(1)
    .default('http://localhost:5173')
    .transform((val) =>
      val
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    ),
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((val) => val === 'true'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),

  // Phase 2: Pluggable document storage & ingestion settings
  STORAGE_PROVIDER: z.enum(['local', 'supabase', 'r2']).default('local'),
  STORAGE_LOCAL_DIR: z.string().trim().optional(),

  // Cloudflare R2 (S3-compatible)
  R2_ACCOUNT_ID: z.string().trim().optional(),
  R2_ENDPOINT: z.string().trim().optional(),
  R2_ACCESS_KEY_ID: z.string().trim().optional(),
  R2_SECRET_ACCESS_KEY: z.string().trim().optional(),
  R2_BUCKET: z.string().trim().optional(),

  // Supabase Storage (no-card free-tier alternative)
  SUPABASE_URL: z.string().trim().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().trim().optional(),

  // Ingestion limits & domain allowlist
  MAX_INGEST_FILE_SIZE_MB: z.coerce.number().int().positive().max(100).default(25),
  ALLOWED_SOURCE_DOMAINS: z
    .string()
    .trim()
    .default(DEFAULT_ALLOWED_SOURCE_DOMAINS)
    .transform((val) =>
      val
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean)
    ),

  // Phase 4: Embeddings, Qdrant vector store, keyword search & retrieval tuning
  EMBEDDING_PROVIDER: z.enum(['gemini', 'mock']).default('gemini'),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_EMBEDDING_MODEL: z.string().trim().min(1).default('gemini-embedding-001'),
  GEMINI_EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().max(3072).default(768),
  GEMINI_EMBEDDING_BATCH_SIZE: z.coerce.number().int().positive().max(100).default(16),
  GEMINI_EMBEDDING_BATCH_DELAY_MS: z.coerce.number().int().nonnegative().max(30000).default(250),
  GEMINI_EMBEDDING_MAX_RETRIES: z.coerce.number().int().nonnegative().max(10).default(3),
  GEMINI_EMBEDDING_TIMEOUT_MS: z.coerce.number().int().positive().max(120000).default(30000),

  // Phase 5: Pluggable LLM configuration
  LLM_PROVIDER: z.enum(['gemini', 'mock']).default('gemini'),
  GEMINI_MODEL: z.string().trim().min(1).default('gemini-2.5-flash'),
  GEMINI_LLM_TIMEOUT_MS: z.coerce.number().int().positive().max(120000).default(30000),
  GEMINI_LLM_MAX_RETRIES: z.coerce.number().int().nonnegative().max(5).default(2),

  VECTOR_STORE_PROVIDER: z.enum(['qdrant', 'memory']).default('qdrant'),
  QDRANT_URL: z.string().trim().optional(),
  QDRANT_API_KEY: z.string().trim().optional(),
  QDRANT_COLLECTION: z.string().trim().min(1).default('taxlens_chunks'),
  QDRANT_TIMEOUT_MS: z.coerce.number().int().positive().max(60000).default(15000),

  KEYWORD_SEARCH_PROVIDER: z.enum(['bm25_local', 'atlas_search']).default('bm25_local'),
  ATLAS_SEARCH_INDEX_NAME: z.string().trim().min(1).default('document_chunks_search'),

  CHUNK_TARGET_CHARS: z.coerce.number().int().min(300).max(6000).default(1500),
  CHUNK_OVERLAP_CHARS: z.coerce.number().int().min(0).max(1000).default(180),

  RETRIEVAL_RRF_K: z.coerce.number().int().positive().max(200).default(60),
  RETRIEVAL_VECTOR_WEIGHT: z.coerce.number().positive().max(5).default(1.0),
  RETRIEVAL_BM25_WEIGHT: z.coerce.number().positive().max(5).default(1.2),
  RETRIEVAL_DEFAULT_TOP_K: z.coerce.number().int().positive().max(20).default(8),
  RETRIEVAL_MAX_TOP_K: z.coerce.number().int().positive().max(50).default(20),
  RETRIEVAL_MAX_CONTEXT_CHARS: z.coerce.number().int().min(1000).max(100000).default(16000),
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

/**
 * Parses and validates runtime environment variables once at startup.
 */
export function getEnv(): EnvConfig {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid server environment configuration: ${formatted}`);
  }

  if (parsed.data.COOKIE_SAME_SITE === 'none' && !parsed.data.COOKIE_SECURE) {
    throw new Error('COOKIE_SECURE must be true when COOKIE_SAME_SITE is set to "none".');
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

/**
 * Clears cached env (used in automated tests that override process.env).
 */
export function resetEnvCache(): void {
  cachedEnv = null;
}

/**
 * Converts compact duration strings like "7d", "12h", "30m", "60s" to milliseconds.
 */
export function parseDurationToMs(duration: string): number {
  const match = /^(\d+)([smhd])$/i.exec(duration.trim());
  if (!match || !match[1] || !match[2]) {
    return 7 * 24 * 60 * 60 * 1000;
  }

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };

  return value * (multipliers[unit] ?? 1000);
}
