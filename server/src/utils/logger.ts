export type LogLevel = 'info' | 'warn' | 'error';

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'cookie',
  'set-cookie',
  'authorization',
  'token',
  'jwt_secret',
  'secret',
  'apikey',
  'api_key',
  'gemini_api_key',
  'qdrant_api_key',
  'r2_secret_access_key',
  'r2_access_key_id',
  'supabase_service_role_key',
  'mongodb_uri',
  'query',
  'rawquery',
  'originalquery',
  'answers',
  'updatedfacts',
  'confirmedfacts',
  'suppliedfacts',
  'extractedfacts',
  'body',
]);

function sanitizeValue(key: string, value: unknown, depth: number): unknown {
  if (REDACTED_KEYS.has(key.toLowerCase())) {
    return '[REDACTED]';
  }
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (depth >= 3 || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue('', item, depth + 1));
  }
  const clean: Record<string, unknown> = {};
  for (const [childKey, childVal] of Object.entries(value as Record<string, unknown>)) {
    clean[childKey] = sanitizeValue(childKey, childVal, depth + 1);
  }
  return clean;
}

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    clean[key] = sanitizeValue(key, value, 0);
  }
  return clean;
}

/**
 * Emits single-line structured JSON logs without ever printing credentials,
 * API keys, cookies, tokens, or raw user tax query bodies / client facts.
 */
export function log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(meta ? { meta: sanitizeMeta(meta) } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}
