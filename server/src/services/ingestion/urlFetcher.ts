import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { getEnv } from '../../config/env.js';
import type { SupportedMimeType } from '../../models/LegalDocument.js';
import { AppError } from '../../utils/errors.js';

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

export interface FetchedOfficialSource {
  finalUrl: string;
  buffer: Buffer;
  mimeType: SupportedMimeType;
  fileName: string;
  contentTypeHeader: string;
}

export interface FetchOfficialSourceOptions {
  allowedDomains?: string[];
  maxBytes?: number;
  timeoutMs?: number;
  dnsLookup?: (hostname: string) => Promise<string[]>;
  fetchImpl?: typeof fetch;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0] ?? '';
  if (!normalized) return true;
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // Link-local fe80::/10
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedIpv4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedIpv4)) {
      return isPrivateOrReservedIpv4(mappedIpv4);
    }
  }
  return false;
}

export function isBlockedIpAddress(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateOrReservedIpv4(ip);
  if (version === 6) return isPrivateOrReservedIpv6(ip);
  return true;
}

function matchesAllowedDomain(hostname: string, allowedDomains: string[]): boolean {
  const lower = hostname.toLowerCase().replace(/\.+$/, '');
  return allowedDomains.some((domain) => {
    const cleanDomain = domain.toLowerCase().replace(/^\.+|\.+$/g, '');
    return lower === cleanDomain || lower.endsWith(`.${cleanDomain}`);
  });
}

/**
 * Validates that a source URL uses HTTP(S), has no embedded credentials,
 * is not a literal private/loopback IP or local host, and belongs to the configured official domain allowlist.
 */
export function validateOfficialUrl(rawUrl: string, allowedDomains?: string[]): URL {
  const domains = allowedDomains ?? getEnv().ALLOWED_SOURCE_DOMAINS;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'INVALID_SOURCE_URL', 'The provided official URL is not a valid URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new AppError(
      400,
      'UNSUPPORTED_URL_SCHEME',
      'Only http:// and https:// URLs are permitted for official source fetching.'
    );
  }

  if (parsed.username || parsed.password) {
    throw new AppError(400, 'INVALID_SOURCE_URL', 'Embedded credentials in URLs are not permitted.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AppError(
      403,
      'SSRF_BLOCKED',
      'Localhost and private hostnames are blocked by SSRF protection.'
    );
  }

  if (net.isIP(hostname) !== 0) {
    throw new AppError(
      403,
      'SSRF_BLOCKED',
      'Direct IP address URLs are not allowed; use an allowlisted official government domain.'
    );
  }

  if (!matchesAllowedDomain(hostname, domains)) {
    throw new AppError(
      403,
      'DOMAIN_NOT_ALLOWLISTED',
      `Domain "${hostname}" is not on the permitted official Indian government source allowlist (${domains.join(', ')}). Download the official PDF manually and upload it instead.`
    );
  }

  return parsed;
}

async function defaultDnsLookup(hostname: string): Promise<string[]> {
  const records = await dns.lookup(hostname, { all: true });
  return records.map((record) => record.address);
}

function detectSupportedMimeType(
  contentTypeHeader: string,
  urlPath: string,
  buffer: Buffer
): SupportedMimeType | null {
  const baseType = (contentTypeHeader.split(';')[0] ?? '').trim().toLowerCase();
  if (baseType === 'application/pdf') return 'application/pdf';
  if (baseType === 'text/html' || baseType === 'application/xhtml+xml') return 'text/html';

  // Some portals serve PDFs as application/octet-stream — inspect magic bytes & extension
  const isPdfMagic = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  if ((baseType === 'application/octet-stream' || !baseType) && (isPdfMagic || urlPath.toLowerCase().endsWith('.pdf'))) {
    return 'application/pdf';
  }
  return null;
}

function looksLikeBotChallengeHtml(htmlText: string): boolean {
  const lower = htmlText.toLowerCase();
  const markers = [
    'cf-browser-verification',
    'just a moment...',
    'enable javascript and cookies to continue',
    'verify you are human',
    'attention required! | cloudflare',
    'access denied | ',
    'incapsula incident',
  ];
  return markers.some((marker) => lower.includes(marker));
}

function deriveFileName(urlObj: URL, mimeType: SupportedMimeType, contentDisposition?: string | null): string {
  if (contentDisposition) {
    const match = /filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i.exec(contentDisposition);
    if (match?.[1]) {
      return path.basename(match[1].trim());
    }
  }

  const fromPath = path.basename(urlObj.pathname);
  if (fromPath && fromPath !== '/' && fromPath.includes('.')) {
    return fromPath;
  }

  const ext = mimeType === 'application/pdf' ? '.pdf' : '.html';
  const hostSlug = urlObj.hostname.replace(/[^a-zA-Z0-9]+/g, '-');
  return `${hostSlug}-source${ext}`;
}

async function readResponseWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new AppError(
        413,
        'SOURCE_TOO_LARGE',
        `Remote document exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.`
      );
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new AppError(
        413,
        'SOURCE_TOO_LARGE',
        `Remote document exceeded the ${Math.round(maxBytes / (1024 * 1024))} MB limit during download.`
      );
    }
    chunks.push(value);
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
}

/**
 * Fetches an official Indian tax source URL with strict domain allowlisting,
 * DNS-resolved SSRF blocking, manual redirect validation, timeout, and size limits.
 */
export async function fetchOfficialSource(
  rawUrl: string,
  options: FetchOfficialSourceOptions = {}
): Promise<FetchedOfficialSource> {
  const env = getEnv();
  const allowedDomains = options.allowedDomains ?? env.ALLOWED_SOURCE_DOMAINS;
  const maxBytes = options.maxBytes ?? env.MAX_INGEST_FILE_SIZE_MB * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const fetchImpl = options.fetchImpl ?? fetch;

  let currentUrl = validateOfficialUrl(rawUrl, allowedDomains);

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    // Verify DNS resolution does not point to any private/loopback IP
    let resolvedIps: string[];
    try {
      resolvedIps = await dnsLookup(currentUrl.hostname);
    } catch {
      throw new AppError(
        502,
        'SOURCE_DNS_FAILED',
        `Unable to resolve hostname "${currentUrl.hostname}". If the portal is temporarily unreachable, download the file manually and use File Upload.`
      );
    }

    if (resolvedIps.length === 0 || resolvedIps.some((ip) => isBlockedIpAddress(ip))) {
      throw new AppError(
        403,
        'SSRF_BLOCKED',
        `Resolved IP address for "${currentUrl.hostname}" is private or reserved and was blocked.`
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'TaxLens-India-Research-Bot/1.0 (+private-ca-research)',
          Accept: 'application/pdf,text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        },
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        throw new AppError(
          504,
          'SOURCE_FETCH_TIMEOUT',
          `Official portal "${currentUrl.hostname}" timed out after ${Math.round(timeoutMs / 1000)}s. Download the file manually and use File Upload instead.`
        );
      }
      throw new AppError(
        502,
        'SOURCE_FETCH_FAILED',
        `Could not connect to "${currentUrl.hostname}". Download the official document manually and use File Upload instead.`,
        err instanceof Error ? err.message : undefined
      );
    } finally {
      clearTimeout(timer);
    }

    // Handle redirects manually so we never follow into non-allowlisted or internal hosts
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new AppError(502, 'SOURCE_REDIRECT_INVALID', 'Remote server returned a redirect without a Location header.');
      }
      if (redirectCount === MAX_REDIRECTS) {
        throw new AppError(502, 'SOURCE_TOO_MANY_REDIRECTS', 'Too many redirects while fetching official source.');
      }
      const nextRawUrl = new URL(location, currentUrl).toString();
      currentUrl = validateOfficialUrl(nextRawUrl, allowedDomains);
      continue;
    }

    if (response.status === 403 || response.status === 429 || response.status === 503) {
      throw new AppError(
        502,
        'PORTAL_REQUEST_BLOCKED',
        `Official portal "${currentUrl.hostname}" rejected or rate-limited the automated request (HTTP ${response.status}). Please download the official PDF/HTML in your browser and upload it manually.`
      );
    }

    if (!response.ok) {
      throw new AppError(
        502,
        'SOURCE_HTTP_ERROR',
        `Official portal returned HTTP ${response.status} for ${currentUrl.toString()}.`
      );
    }

    const buffer = await readResponseWithLimit(response, maxBytes);
    const contentTypeHeader = response.headers.get('content-type') ?? '';
    const mimeType = detectSupportedMimeType(contentTypeHeader, currentUrl.pathname, buffer);

    if (!mimeType) {
      throw new AppError(
        415,
        'UNSUPPORTED_SOURCE_CONTENT_TYPE',
        `Unsupported Content-Type "${contentTypeHeader || 'unknown'}". Only PDF (application/pdf) and HTML (text/html) official documents are supported.`
      );
    }

    if (mimeType === 'text/html' && looksLikeBotChallengeHtml(buffer.toString('utf8', 0, 16_384))) {
      throw new AppError(
        502,
        'PORTAL_CHALLENGE_DETECTED',
        `Official portal "${currentUrl.hostname}" returned an anti-bot or JavaScript verification challenge page instead of the legal document. Please download the document manually and use File Upload.`
      );
    }

    const fileName = deriveFileName(
      currentUrl,
      mimeType,
      response.headers.get('content-disposition')
    );

    return {
      finalUrl: currentUrl.toString(),
      buffer,
      mimeType,
      fileName,
      contentTypeHeader,
    };
  }

  throw new AppError(502, 'SOURCE_TOO_MANY_REDIRECTS', 'Too many redirects while fetching official source.');
}
