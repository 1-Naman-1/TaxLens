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
