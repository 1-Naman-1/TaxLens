import path from 'node:path';
import { getEnv, type EnvConfig } from '../../config/env.js';
import type { ObjectStorageService, StorageProvider } from '../interfaces/index.js';
import { DEFAULT_LOCAL_STORAGE_DIR, LocalStorageAdapter } from './localStorageAdapter.js';
import { R2StorageAdapter } from './r2StorageAdapter.js';
import { SupabaseStorageAdapter } from './supabaseStorageAdapter.js';

export { LocalStorageAdapter, DEFAULT_LOCAL_STORAGE_DIR } from './localStorageAdapter.js';
export { R2StorageAdapter } from './r2StorageAdapter.js';
export { SupabaseStorageAdapter } from './supabaseStorageAdapter.js';

/**
 * Generates an immutable, content-addressed storage key so re-ingesting
 * modified source bytes never overwrites prior raw original files.
 */
export function buildImmutableStorageKey(sha256: string, originalFileName: string): string {
  const baseName = path.basename(originalFileName || 'document.bin');
  const sanitized = baseName
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 120) || 'document.bin';
  return `originals/${sha256}/${sanitized}`;
}

/**
 * Instantiates the configured ObjectStorageService based on STORAGE_PROVIDER or an explicit provider override.
 */
export function createStorageService(
  envOverride?: EnvConfig,
  providerOverride?: StorageProvider
): ObjectStorageService {
  const env = envOverride ?? getEnv();
  const provider = providerOverride ?? env.STORAGE_PROVIDER;

  switch (provider) {
    case 'local': {
      return new LocalStorageAdapter(env.STORAGE_LOCAL_DIR || DEFAULT_LOCAL_STORAGE_DIR);
    }
    case 'r2': {
      if (
        !env.R2_ACCESS_KEY_ID ||
        !env.R2_SECRET_ACCESS_KEY ||
        !env.R2_BUCKET ||
        (!env.R2_ACCOUNT_ID && !env.R2_ENDPOINT)
      ) {
        throw new Error(
          'STORAGE_PROVIDER=r2 requires R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_ACCOUNT_ID (or R2_ENDPOINT).'
        );
      }
      return new R2StorageAdapter({
        accountId: env.R2_ACCOUNT_ID,
        endpoint: env.R2_ENDPOINT,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_BUCKET,
      });
    }
    case 'supabase': {
      if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_STORAGE_BUCKET) {
        throw new Error(
          'STORAGE_PROVIDER=supabase requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_STORAGE_BUCKET.'
        );
      }
      return new SupabaseStorageAdapter({
        url: env.SUPABASE_URL,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
        bucket: env.SUPABASE_STORAGE_BUCKET,
      });
    }
  }
}
