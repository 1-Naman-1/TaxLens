import crypto from 'node:crypto';
import type { ObjectStorageService, StoredObjectMetadata } from '../interfaces/index.js';
import { AppError } from '../../utils/errors.js';

export interface SupabaseStorageConfig {
  url: string;
  serviceRoleKey: string;
  bucket: string;
}

function normalizeKey(key: string): string {
  const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) {
    throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage key contains invalid path segments.');
  }
  return cleaned;
}

function encodeObjectPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Supabase Storage REST adapter (no-card free-tier alternative to Cloudflare R2).
 */
export class SupabaseStorageAdapter implements ObjectStorageService {
  public readonly provider = 'supabase' as const;
  private readonly baseUrl: string;
  private readonly serviceRoleKey: string;
  private readonly bucket: string;

  constructor(config: SupabaseStorageConfig) {
    this.baseUrl = config.url.replace(/\/+$/, '');
    this.serviceRoleKey = config.serviceRoleKey;
    this.bucket = config.bucket;
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceRoleKey}`,
      apikey: this.serviceRoleKey,
      ...extra,
    };
  }

  public async putObject(
    key: string,
    body: Buffer,
    contentType: string
  ): Promise<StoredObjectMetadata> {
    const normalizedKey = normalizeKey(key);
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');

    const objectUrl = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodeObjectPath(normalizedKey)}`;
    const response = await fetch(objectUrl, {
      method: 'POST',
      headers: this.authHeaders({
        'Content-Type': contentType,
        'x-upsert': 'false',
      }),
      body: new Uint8Array(body),
    });

    // 409 / Duplicate means the immutable content-addressed object already exists
    if (!response.ok && response.status !== 409) {
      const errorText = await response.text().catch(() => '');
      throw new AppError(
        502,
        'STORAGE_UPLOAD_FAILED',
        `Supabase Storage upload failed with HTTP ${response.status}.`,
        errorText.slice(0, 300)
      );
    }

    return {
      provider: this.provider,
      bucketOrPath: this.bucket,
      key: normalizedKey,
      storageRef: {
        provider: this.provider,
        bucketOrPath: this.bucket,
        key: normalizedKey,
      },
      contentType,
      sizeBytes: body.byteLength,
      sha256,
    };
  }

  public async getObject(key: string): Promise<Buffer> {
    const normalizedKey = normalizeKey(key);
    const objectUrl = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${encodeObjectPath(normalizedKey)}`;
    const response = await fetch(objectUrl, {
      method: 'GET',
      headers: this.authHeaders(),
    });

    if (response.status === 404 || response.status === 400) {
      throw new AppError(404, 'STORAGE_OBJECT_NOT_FOUND', 'Original source file not found in Supabase storage.');
    }
    if (!response.ok) {
      throw new AppError(
        502,
        'STORAGE_READ_FAILED',
        `Supabase Storage fetch failed with HTTP ${response.status}.`
      );
    }

    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  public async exists(key: string): Promise<boolean> {
    const normalizedKey = normalizeKey(key);
    const infoUrl = `${this.baseUrl}/storage/v1/object/info/${encodeURIComponent(this.bucket)}/${encodeObjectPath(normalizedKey)}`;
    const response = await fetch(infoUrl, {
      method: 'GET',
      headers: this.authHeaders(),
    });

    if (response.status === 404 || response.status === 400) {
      return false;
    }
    if (!response.ok) {
      throw new AppError(
        502,
        'STORAGE_HEAD_FAILED',
        `Supabase Storage metadata check failed with HTTP ${response.status}.`
      );
    }
    return true;
  }

  public async deleteObject(key: string): Promise<void> {
    const normalizedKey = normalizeKey(key);
    const deleteUrl = `${this.baseUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}`;
    const response = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: this.authHeaders({
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify({ prefixes: [normalizedKey] }),
    });

    if (!response.ok && response.status !== 404) {
      throw new AppError(
        502,
        'STORAGE_DELETE_FAILED',
        `Supabase Storage delete failed with HTTP ${response.status}.`
      );
    }
  }
}
