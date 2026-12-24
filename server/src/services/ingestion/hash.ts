import crypto from 'node:crypto';

/**
 * Computes the SHA-256 hex digest of raw source file bytes.
 */
export function computeSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}
