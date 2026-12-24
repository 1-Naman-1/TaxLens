import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ObjectStorageService, StoredObjectMetadata } from '../interfaces/index.js';
import { AppError } from '../../utils/errors.js';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LOCAL_STORAGE_DIR = path.resolve(MODULE_DIR, '../../../storage/originals');

/**
 * Validates and resolves a relative object key inside baseDir, preventing path traversal.
 */
function resolveSafeStoragePath(baseDir: string, key: string): { normalizedKey: string; fullPath: string } {
  const normalizedKey = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedKey || normalizedKey.includes('..') || path.isAbsolute(normalizedKey)) {
    throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage key contains invalid path segments.');
  }

  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, normalizedKey);
  if (fullPath !== resolvedBase && !fullPath.startsWith(`${resolvedBase}${path.sep}`)) {
    throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage key escapes base directory.');
  }

  return { normalizedKey, fullPath };
}

/**
 * Zero-config local filesystem adapter storing raw official source files immutably
 * under server/storage/originals/ (gitignored).
 */
export class LocalStorageAdapter implements ObjectStorageService {
  public readonly provider = 'local' as const;
  private readonly baseDir: string;

  constructor(baseDir: string = DEFAULT_LOCAL_STORAGE_DIR) {
    this.baseDir = path.resolve(baseDir);
  }

  public getBaseDir(): string {
    return this.baseDir;
  }

  public async putObject(
    key: string,
    body: Buffer,
    contentType: string
  ): Promise<StoredObjectMetadata> {
    const { normalizedKey, fullPath } = resolveSafeStoragePath(this.baseDir, key);
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');

    await fs.mkdir(path.dirname(fullPath), { recursive: true });

    // Write immutably: if this exact content-addressed key already exists, preserve it.
    try {
      await fs.access(fullPath);
    } catch {
      await fs.writeFile(fullPath, body, { flag: 'wx' });
    }

    return {
      provider: this.provider,
      bucketOrPath: this.baseDir,
      key: normalizedKey,
      storageRef: {
        provider: this.provider,
        bucketOrPath: this.baseDir,
        key: normalizedKey,
      },
      contentType,
      sizeBytes: body.byteLength,
      sha256,
    };
  }

  public async getObject(key: string): Promise<Buffer> {
    const { fullPath } = resolveSafeStoragePath(this.baseDir, key);
    try {
      return await fs.readFile(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new AppError(404, 'STORAGE_OBJECT_NOT_FOUND', 'Original source file not found in local storage.');
      }
      throw err;
    }
  }

  public async exists(key: string): Promise<boolean> {
    const { fullPath } = resolveSafeStoragePath(this.baseDir, key);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  public async deleteObject(key: string): Promise<void> {
    const { fullPath } = resolveSafeStoragePath(this.baseDir, key);
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }
}
