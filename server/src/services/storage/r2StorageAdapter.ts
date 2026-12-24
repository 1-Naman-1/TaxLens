import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { ObjectStorageService, StoredObjectMetadata } from '../interfaces/index.js';
import { AppError } from '../../utils/errors.js';

export interface R2StorageConfig {
  accountId?: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

function normalizeKey(key: string): string {
  const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..')) {
    throw new AppError(400, 'INVALID_STORAGE_KEY', 'Storage key contains invalid path segments.');
  }
  return cleaned;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

/**
 * Cloudflare R2 object storage adapter via S3-compatible @aws-sdk/client-s3.
 */
export class R2StorageAdapter implements ObjectStorageService {
  public readonly provider = 'r2' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: R2StorageConfig, clientOverride?: S3Client) {
    const endpoint =
      config.endpoint?.trim() ||
      (config.accountId?.trim()
        ? `https://${config.accountId.trim()}.r2.cloudflarestorage.com`
        : undefined);

    if (!endpoint) {
      throw new Error('R2StorageAdapter requires R2_ENDPOINT or R2_ACCOUNT_ID.');
    }

    this.bucket = config.bucket;
    this.client =
      clientOverride ??
      new S3Client({
        region: 'auto',
        endpoint,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
  }

  public async putObject(
    key: string,
    body: Buffer,
    contentType: string
  ): Promise<StoredObjectMetadata> {
    const normalizedKey = normalizeKey(key);
    const sha256 = crypto.createHash('sha256').update(body).digest('hex');

    // Preserve immutability: skip re-upload if exact content-addressed key already exists.
    const alreadyExists = await this.exists(normalizedKey);
    if (!alreadyExists) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: normalizedKey,
          Body: body,
          ContentType: contentType,
          Metadata: { sha256 },
        })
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
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: normalizedKey,
        })
      );

      if (!response.Body) {
        throw new AppError(404, 'STORAGE_OBJECT_NOT_FOUND', 'Stored object returned an empty body.');
      }

      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err) {
      if (isNotFoundError(err)) {
        throw new AppError(404, 'STORAGE_OBJECT_NOT_FOUND', 'Original source file not found in R2 storage.');
      }
      throw err;
    }
  }

  public async exists(key: string): Promise<boolean> {
    const normalizedKey = normalizeKey(key);
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: normalizedKey,
        })
      );
      return true;
    } catch (err) {
      if (isNotFoundError(err)) {
        return false;
      }
      throw err;
    }
  }

  public async deleteObject(key: string): Promise<void> {
    const normalizedKey = normalizeKey(key);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: normalizedKey,
      })
    );
  }
}
