// Shared helpers for the F3 media scripts (backfill, check-images, preflight,
// reconcile).
//
// These are plain ESM modules on purpose: the scripts run under plain Node
// (`node scripts/...`), outside the Next.js/TypeScript toolchain. Every
// exported pure function is imported directly by the unit and integration
// suites, so the scripts are testable without spawning a child process.
//
// Rules honoured here:
//   - secrets are read from the environment and never printed;
//   - storage keys are always server-generated (`media/<uuid>/original.<ext>`);
//   - image sanitization mirrors `lib/media-validation.ts` (orientation, no
//     EXIF/XMP/IPTC/GPS, sRGB, re-encode) so the backfill and the upload path
//     produce the same kind of bytes.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import sharp from 'sharp';

/** Repository root, derived from this file (`<root>/scripts/lib/...`). */
export const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class MediaScriptError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MediaScriptError';
    this.code = code;
  }
}

export class StorageError extends MediaScriptError {
  constructor(code, message) {
    super(code, message);
    this.name = 'StorageError';
  }
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Fixed UUIDv5 namespace for the deterministic backfill ids. The URL namespace
 * is used so the same logical asset always maps to the same `Media.id` in every
 * environment (dev, staging, prod) without a database lookup.
 */
export const BACKFILL_NAMESPACE_UUID = '6ba7b811-9dad-11d1-80b4-00c04fd430c8';

export const MEDIA_LIMITS = {
  maxBytes: 4 * 1024 * 1024,
  minSidePx: 200,
  maxSidePx: 8_000,
  maxPixels: 24_000_000,
  sharpLimitInputPixels: 250_000_000,
  decodeTimeoutMs: 20_000,
}

export const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.avif']

export const MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
]

export const EXTENSION_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

/**
 * Per-slot origin budget (DD-MEDIA-01 section 4.5.3). `check-images` fails
 * when a stored medium exceeds its slot budget.
 */
export const SLOT_BUDGET_BYTES = {
  HERO_DESKTOP: Math.round(2.5 * 1024 * 1024),
  HERO_MOBILE: Math.round(1.5 * 1024 * 1024),
  LOGO: 250 * 1024,
  OG_IMAGE: 500 * 1024,
  EDITORIAL_BANNER: Math.round(1.5 * 1024 * 1024),
  HIGHLIGHT: 1024 * 1024,
};

export const MEDIA_SLOTS = [
  'HERO_DESKTOP',
  'HERO_MOBILE',
  'LOGO',
  'OG_IMAGE',
  'EDITORIAL_BANNER',
  'HIGHLIGHT',
]

/**
 * Mirrors `PROTOTYPE_HIGHLIGHTS` in `lib/prototype-highlights.ts`. The backfill
 * assigns one HIGHLIGHT per slug; a unit test asserts the two lists stay in
 * sync so a manifest change cannot silently drift from the backfill.
 */
export const HIGHLIGHT_SLUGS = [
  'shampoo-purificante',
  'shampoo-morado',
  'mascarilla-reparadora',
  'aceite-argan',
  'serum-vitamina-c',
  'crema-hidratante',
]

export const HERO_POSITIONS = [1, 2, 3, 4]

export const STORAGE_KEY_PATTERN =
  /^media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/original\.(jpg|png|webp|avif)$/i;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const AVIF_BRANDS = new Set(['avif', 'avis', 'mif1', 'msf1']);
const FORBIDDEN_MARKUP = [
  '<?xml',
  '<!doctype',
  '<svg',
  '<html',
  '<script',
  '<iframe',
  '<object',
  '<embed',
];

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function sha256Base64(value) {
  return createHash('sha256').update(value).digest('base64');
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return String(bytes);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

/** True when this module is the process entry point (`node <this file>`). */
export function isMainModule(importMetaUrl) {
  const entry = process.argv[1];
  if (typeof entry !== 'string' || entry.length === 0) return false;
  return pathToFileURL(entry).href === importMetaUrl;
}

/** Minimal `--key=value` / `--flag` parser. Unknown flags are kept as keys. */
export function parseFlags(argv, defaults = {}) {
  const flags = { ...defaults };
  for (const arg of argv) {
    if (!arg.startsWith('--')) continue;
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    if (equals === -1) {
      flags[body] = true;
    } else {
      flags[body.slice(0, equals)] = body.slice(equals + 1);
    }
  }
  return flags;
}

export function safeErrorType(error) {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)
    ? error.name
    : 'UnknownError';
}

/**
 * Strips control characters from a value before it reaches a log line
 * (CWE-117 log injection). Filenames and database values are attacker- or
 * admin-controlled, so CR/LF and other control bytes are escaped or removed
 * instead of being written verbatim.
 */
export function sanitizeLogValue(value) {
  return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, (character) => {
    if (character === '\n') return '\\n';
    if (character === '\r') return '\\r';
    if (character === '\t') return '\\t';
    return '';
  });
}

/** Redacts bearer tokens and common credential assignments from a log line. */
export function redactSecrets(value) {
  return String(value)
    .replace(/(Bearer\s+)[A-Za-z0-9._:-]+/gi, '$1<redacted>')
    .replace(
      /((?:R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY|R2_API_TOKEN|TURNSTILE_SECRET_KEY|ADMIN_PASSWORD_HASH|ADMIN_SESSION_SECRET|ADMIN_IP_HASH_SALT)\s*[:=]\s*)\S+/gi,
      '$1<redacted>',
    );
}

// ---------------------------------------------------------------------------
// UUIDv5 (deterministic media ids)
// ---------------------------------------------------------------------------

/**
 * RFC 4122 UUIDv5 (SHA-1). The `uuid` package is intentionally not a
 * dependency: the backfill only needs this one deterministic mapping.
 */
export function uuidV5(name, namespaceUuid = BACKFILL_NAMESPACE_UUID) {
  const namespace = namespaceUuid.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(namespace)) {
    throw new MediaScriptError('INVALID_NAMESPACE', 'The UUID namespace is invalid.');
  }
  const hash = createHash('sha1')
    .update(Buffer.from(namespace, 'hex'))
    .update(Buffer.from(name, 'utf8'))
    .digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex').slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

// ---------------------------------------------------------------------------
// Storage keys and URLs
// ---------------------------------------------------------------------------

export function assertStorageKey(key) {
  if (typeof key !== 'string' || !STORAGE_KEY_PATTERN.test(key)) {
    throw new StorageError('STORAGE_FAILED', 'Invalid storage key.');
  }
}

export function buildStorageKey(mediaId, extension) {
  const valid = Object.values(EXTENSION_BY_MIME).includes(extension);
  if (!valid) {
    throw new MediaScriptError('UNSUPPORTED_TYPE', 'Unsupported media extension.');
  }
  return `media/${mediaId}/original.${extension}`;
}

/** Normalizes the configured host. HTTPS is enforced, matching the app loader. */
export function normalizeHost(host) {
  const trimmed = String(host ?? '').trim().replace(/\/+$/, '');
  if (trimmed.length === 0) {
    throw new MediaScriptError('MEDIA_HOST_INVALID', 'The media host is not configured.');
  }
  if (/^https:\/\//i.test(trimmed)) return trimmed;
  if (/^http:\/\//i.test(trimmed)) {
    throw new MediaScriptError('MEDIA_HOST_INVALID', 'The media host must use HTTPS.');
  }
  return `https://${trimmed}`;
}

export function buildMediaUrl(host, storageKey) {
  assertStorageKey(storageKey);
  return `${normalizeHost(host)}/${storageKey}`;
}

// RFC 1123 hostname, mirroring `lib/media-host.ts`. Kept as a plain-JS port so
// the operational scripts (which run under plain Node) can normalise the host
// with the exact same rules as the Next.js loader and CSP. A unit test asserts
// the two parsers stay in sync.
const MEDIA_HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/**
 * Parses `NEXT_PUBLIC_MEDIA_CDN_HOST`. The value is a bare public hostname (no
 * scheme, path, query, port or userinfo); the returned hostname is lowercased.
 * Mirrors `parseMediaCdnHost` in `lib/media-host.ts`.
 */
export function parseMediaCdnHost(value) {
  if (value === undefined) return { ok: false, reason: 'missing' };
  const trimmed = String(value).trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return { ok: false, reason: 'scheme' };
  if (trimmed.includes('@')) return { ok: false, reason: 'userinfo' };
  if (trimmed.includes('/')) return { ok: false, reason: 'path' };
  if (trimmed.includes('?') || trimmed.includes('#')) return { ok: false, reason: 'query' };
  if (trimmed.includes(':')) return { ok: false, reason: 'port' };
  if (!MEDIA_HOSTNAME_PATTERN.test(trimmed)) return { ok: false, reason: 'invalid' };
  return { ok: true, hostname: trimmed.toLowerCase() };
}

/**
 * Encodes a storage key for a URL path, segment by segment. Cloudflare R2 keys
 * contain literal `/` separators, so a whole-key `encodeURIComponent` would
 * turn `media/<uuid>/original.jpg` into `media%2F...` and address the wrong
 * object.
 */
export function encodeStorageKeyForPath(key) {
  return String(key).split('/').map(encodeURIComponent).join('/');
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

export function readMediaEnv(env = process.env) {
  return {
    accountId: env.R2_ACCOUNT_ID ?? '',
    endpoint: env.R2_ENDPOINT ?? '',
    region: env.R2_REGION || 'auto',
    bucket: env.R2_BUCKET ?? '',
    accessKeyId: env.R2_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.R2_SECRET_ACCESS_KEY ?? '',
    apiToken: env.R2_API_TOKEN ?? '',
    host: env.NEXT_PUBLIC_MEDIA_CDN_HOST ?? '',
    deliveryMode: env.MEDIA_DELIVERY_MODE === 'resized' ? 'resized' : 'origin',
    databaseUrl: env.DATABASE_URL ?? '',
    homeMediaSource: env.HOME_MEDIA_SOURCE === 'db' ? 'db' : 'local',
    nodeEnv: env.NODE_ENV ?? '',
  };
}

export function hasS3Credentials(env = process.env) {
  const config = readMediaEnv(env);
  return Boolean(config.endpoint && config.bucket && config.accessKeyId && config.secretAccessKey);
}
// ---------------------------------------------------------------------------
// Image sanitization (mirrors lib/media-validation.ts)
// ---------------------------------------------------------------------------

export function detectImageType(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return 'image/png';
  }
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12);
    if (AVIF_BRANDS.has(brand)) return 'image/avif';
  }
  return null;
}

export function extensionForMime(mimeType) {
  return EXTENSION_BY_MIME[mimeType];
}

function hasForbiddenMarkup(buffer) {
  const head = buffer.subarray(0, 1024).toString('latin1').toLowerCase();
  return FORBIDDEN_MARKUP.some((signature) => head.includes(signature));
}

function withTimeout(operation, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new MediaScriptError('INVALID_FILE', 'Image decoding timed out.')),
      timeoutMs,
    );
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

function isPixelLimitError(error) {
  return error instanceof Error && /exceeds pixel limit/i.test(error.message);
}

function assertAvifSupported() {
  const heif = sharp.format.heif;
  if (heif === undefined || heif.output.buffer !== true) {
    throw new MediaScriptError('UNSUPPORTED_TYPE', 'AVIF is not supported by this runtime.');
  }
}

function encodeImage(image, mimeType) {
  switch (mimeType) {
    case 'image/jpeg':
      return image.jpeg({ quality: 85, mozjpeg: true });
    case 'image/png':
      return image.png({ compressionLevel: 9 });
    case 'image/webp':
      return image.webp({ quality: 85 });
    case 'image/avif':
      return image.avif({ quality: 55, effort: 4 });
    default:
      throw new MediaScriptError('UNSUPPORTED_TYPE', 'Unsupported media type.');
  }
}

/**
 * Sanitizes an existing canonical asset for the backfill. Unlike the upload
 * path, the 200 px minimum is NOT enforced: the approved brand logo is 96x96.
 * Orientation, EXIF stripping, sRGB and the 4 MiB cap still apply.
 */
export async function sanitizeImageBuffer(
  input,
  { timeoutMs = MEDIA_LIMITS.decodeTimeoutMs, maxBytes = MEDIA_LIMITS.maxBytes } = {},
) {
  if (input.length === 0) {
    throw new MediaScriptError('INVALID_FILE', 'The file is empty.');
  }
  if (input.length > maxBytes) {
    throw new MediaScriptError('TOO_LARGE', 'The file exceeds the 4 MiB limit.');
  }
  if (hasForbiddenMarkup(input)) {
    throw new MediaScriptError('UNSUPPORTED_TYPE', 'The file contains markup.');
  }
  const mimeType = detectImageType(input);
  if (mimeType === null) {
    throw new MediaScriptError('UNSUPPORTED_TYPE', 'The file type is not allowed.');
  }
  if (mimeType === 'image/avif') assertAvifSupported();

  let metadata;
  try {
    const probe = sharp(input, {
      limitInputPixels: MEDIA_LIMITS.sharpLimitInputPixels,
      failOn: 'error',
    });
    metadata = await withTimeout(probe.metadata(), timeoutMs);
  } catch (error) {
    if (error instanceof MediaScriptError) throw error;
    if (isPixelLimitError(error)) {
      throw new MediaScriptError('INVALID_DIMENSIONS', 'The image exceeds the pixel limit.');
    }
    throw new MediaScriptError('INVALID_FILE', 'The image could not be decoded.');
  }

  const width = metadata.width;
  const height = metadata.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new MediaScriptError('INVALID_FILE', 'The image has no valid dimensions.');
  }
  if (
    width > MEDIA_LIMITS.maxSidePx ||
    height > MEDIA_LIMITS.maxSidePx ||
    width * height > MEDIA_LIMITS.maxPixels
  ) {
    throw new MediaScriptError('INVALID_DIMENSIONS', 'The image dimensions are not allowed.');
  }

  let output;
  try {
    const decoded = sharp(input, {
      limitInputPixels: MEDIA_LIMITS.sharpLimitInputPixels,
      failOn: 'error',
    });
    // `rotate()` applies the EXIF orientation; no `withMetadata()` means EXIF,
    // XMP, IPTC and GPS are dropped on re-encode.
    decoded.rotate().toColourspace('srgb');
    output = await withTimeout(encodeImage(decoded, mimeType).toBuffer(), timeoutMs);
  } catch (error) {
    if (error instanceof MediaScriptError) throw error;
    throw new MediaScriptError('INVALID_FILE', 'The image could not be decoded.');
  }

  if (output.length === 0) {
    throw new MediaScriptError('INVALID_FILE', 'The image could not be decoded.');
  }
  if (output.length > maxBytes) {
    throw new MediaScriptError('TOO_LARGE', 'The sanitized image exceeds the 4 MiB limit.');
  }

  let finalWidth = width;
  let finalHeight = height;
  try {
    const outputMetadata = await sharp(output).metadata();
    if (
      typeof outputMetadata.width === 'number' &&
      typeof outputMetadata.height === 'number' &&
      outputMetadata.width > 0 &&
      outputMetadata.height > 0
    ) {
      finalWidth = outputMetadata.width;
      finalHeight = outputMetadata.height;
    }
  } catch {
    // Keep the pre-rotation dimensions: the header check already validated them.
  }

  return {
    buffer: output,
    mimeType,
    extension: extensionForMime(mimeType),
    width: finalWidth,
    height: finalHeight,
    bytes: output.length,
    checksum: sha256Hex(output),
  };
}

// ---------------------------------------------------------------------------
// Storage adapters
// ---------------------------------------------------------------------------

/** Deterministic in-memory adapter (CI backfill and tests). */
export class InMemoryStorageAdapter {
  constructor() {
    this.objects = new Map();
  }

  async put(input) {
    assertStorageKey(input.key);
    this.objects.set(input.key, {
      body: Buffer.from(input.body),
      contentType: input.contentType,
    });
    return { checksumSha256: input.checksumSha256 };
  }

  async delete(key) {
    assertStorageKey(key);
    this.objects.delete(key);
  }

  has(key) {
    return this.objects.has(key);
  }

  get size() {
    return this.objects.size;
  }
}

export function isNotFoundError(error) {
  if (typeof error !== 'object' || error === null) return false;
  const record = error;
  if (record.$metadata?.httpStatusCode === 404) return true;
  return typeof record.name === 'string' && /notfound|nosuchkey/i.test(record.name);
}

/** Minimal S3/R2 adapter used by the backfill and the preflight probes. */
export class S3StorageAdapter {
  constructor(client, bucket) {
    this.client = client;
    this.bucket = bucket;
  }

  static fromEnv(env = process.env) {
    const config = readMediaEnv(env);
    if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
      return null;
    }
    const client = createS3Client(config);
    return new S3StorageAdapter(client, config.bucket);
  }

  async put(input) {
    assertStorageKey(input.key);
    const result = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ChecksumSHA256: input.checksumSha256,
        CacheControl: 'public, max-age=31536000, immutable',
        ContentDisposition: 'inline',
      }),
    );
    const status = result.$metadata?.httpStatusCode;
    if (status === undefined || status < 200 || status >= 300) {
      throw new StorageError('STORAGE_FAILED', 'The object store rejected the write.');
    }
    if (result.ChecksumSHA256 === undefined) {
      throw new StorageError('STORAGE_FAILED', 'The object store did not return a checksum.');
    }
    if (result.ChecksumSHA256 !== input.checksumSha256) {
      throw new StorageError('STORAGE_FAILED', 'The stored checksum does not match.');
    }
    return { checksumSha256: input.checksumSha256 };
  }

  async delete(key) {
    assertStorageKey(key);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (isNotFoundError(error)) return;
      throw error;
    }
  }
}

export function createS3Client(config = readMediaEnv()) {
  if (!config.endpoint || !config.bucket || !config.accessKeyId || !config.secretAccessKey) {
    throw new StorageError('STORAGE_NOT_CONFIGURED', 'Image storage is not configured.');
  }
  return new S3Client({
    region: config.region || 'auto',
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

/**
 * Builds the backfill storage adapter. `BACKFILL_STORAGE=memory` exists so CI
 * can exercise the database path without R2 credentials; it is refused in
 * production to avoid silently writing media rows with no object behind them.
 */
export function createBackfillStorage(env = process.env) {
  if (env.BACKFILL_STORAGE === 'memory') {
    if (env.NODE_ENV === 'production') {
      throw new MediaScriptError(
        'BACKFILL_STORAGE_MEMORY_FORBIDDEN',
        'In-memory backfill storage is not allowed in production.',
      );
    }
    return new InMemoryStorageAdapter();
  }
  const adapter = S3StorageAdapter.fromEnv(env);
  if (adapter === null) {
    throw new StorageError('STORAGE_NOT_CONFIGURED', 'Image storage is not configured.');
  }
  return adapter;
}

// ---------------------------------------------------------------------------
// Cloudflare R2 REST client (operational token, list objects)
// ---------------------------------------------------------------------------

/**
 * Thin Cloudflare REST client for the operational `R2_API_TOKEN`. The app
 * token never lists objects; listing lives here and in `reconcile-media.mjs`
 * only (DD-MEDIA-01 C2).
 */
export class CloudflareR2RestClient {
  constructor({ accountId, bucket, apiToken, fetchImpl = fetch } = {}) {
    if (!accountId || !bucket || !apiToken) {
      throw new MediaScriptError(
        'CLOUDFLARE_NOT_CONFIGURED',
        'R2_ACCOUNT_ID, R2_BUCKET and R2_API_TOKEN are required.',
      );
    }
    this.accountId = accountId;
    this.bucket = bucket;
    this.apiToken = apiToken;
    this.fetchImpl = fetchImpl;
  }

  /** Performs a request and returns the full Cloudflare envelope. */
  async #requestEnvelope(route, init = {}) {
    const url = `https://api.cloudflare.com/client/v4${route}`;
    let response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        // The operational token always wins: a caller-supplied header must not
        // be able to downgrade or replace the Authorization credential.
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${this.apiToken}` },
      });
    } catch (error) {
      throw new MediaScriptError(
        'CLOUDFLARE_API_ERROR',
        `The Cloudflare API could not be reached (${safeErrorType(error)}).`,
      );
    }
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new MediaScriptError('CLOUDFLARE_API_ERROR', 'The Cloudflare API returned invalid JSON.');
    }
    if (!response.ok || payload?.success !== true) {
      const code = payload?.errors?.[0]?.code;
      throw new MediaScriptError(
        'CLOUDFLARE_API_ERROR',
        `The Cloudflare API rejected the request${code ? ` (code ${code})` : ''}.`,
      );
    }
    return payload;
  }

  async #request(route, init) {
    return (await this.#requestEnvelope(route, init)).result;
  }

  /**
   * Lists every object under `prefix`, following the cursor pagination.
   * Bounded so a buggy API that keeps returning the same cursor (or never
   * truncates) cannot loop forever.
   */
  async listObjects(prefix = 'media/', { maxPages = 1000 } = {}) {
    const objects = [];
    const seenCursors = new Set();
    let cursor;
    let pages = 0;
    do {
      pages += 1;
      if (pages > maxPages) {
        throw new MediaScriptError(
          'CLOUDFLARE_API_ERROR',
          `Object listing exceeded ${maxPages} page(s).`,
        );
      }
      const params = new URLSearchParams({ per_page: '1000' });
      if (prefix) params.set('prefix', prefix);
      if (cursor) params.set('cursor', cursor);
      const payload = await this.#requestEnvelope(
        `/accounts/${this.accountId}/r2/buckets/${this.bucket}/objects?${params.toString()}`,
      );
      if (Array.isArray(payload.result)) objects.push(...payload.result);
      cursor = payload.result_info?.is_truncated ? payload.result_info.cursor : undefined;
      if (cursor) {
        if (seenCursors.has(cursor)) {
          throw new MediaScriptError(
            'CLOUDFLARE_API_ERROR',
            'Object listing returned a repeated cursor.',
          );
        }
        seenCursors.add(cursor);
      }
    } while (cursor);
    return objects;
  }

  async getBucket() {
    return this.#request(`/accounts/${this.accountId}/r2/buckets/${this.bucket}`);
  }

  async getManagedDomain() {
    return this.#request(
      `/accounts/${this.accountId}/r2/buckets/${this.bucket}/domains/managed`,
    );
  }

  async listCustomDomains() {
    const result = await this.#request(
      `/accounts/${this.accountId}/r2/buckets/${this.bucket}/domains/custom`,
    );
    return Array.isArray(result?.domains) ? result.domains : [];
  }

  async deleteObject(key, init = {}) {
    // Cloudflare addresses the object by its literal key: `/` must stay a path
    // separator, so encode segment by segment instead of the whole key.
    return this.#request(
      `/accounts/${this.accountId}/r2/buckets/${this.bucket}/objects/${encodeStorageKeyForPath(key)}`,
      { ...init, method: 'DELETE' },
    );
  }
}

// ---------------------------------------------------------------------------
// Repository scanning helpers (check-images)
// ---------------------------------------------------------------------------

function isImageFile(name) {
  return IMAGE_EXTENSIONS.includes(path.extname(name).toLowerCase());
}

function walkFiles(directory, visit) {
  if (!existsSync(directory)) return;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walkFiles(absolute, visit);
    } else if (entry.isFile()) {
      visit(absolute, entry.name);
    }
  }
}

/**
 * Collects the canonical image files under `public/` and the image files at the
 * repository root. Root files are the client's original sources (some are
 * referenced by tests), so they are reported separately from `public/`.
 */
export function collectImageFiles(rootDir = PROJECT_ROOT) {
  const publicFiles = [];
  const publicDir = path.join(rootDir, 'public');
  walkFiles(publicDir, (absolute, name) => {
    if (!isImageFile(name)) return;
    const relativeToPublic = path.relative(publicDir, absolute);
    publicFiles.push({
      absolute,
      relative: path.join('public', relativeToPublic),
      publicPath: `/${relativeToPublic.split(path.sep).join('/')}`,
    });
  });

  const rootFiles = [];
  if (existsSync(rootDir)) {
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      if (entry.isFile() && isImageFile(entry.name)) {
        rootFiles.push({ absolute: path.join(rootDir, entry.name), relative: entry.name });
      }
    }
  }

  return { publicFiles, rootFiles };
}

export function hashFile(absolute) {
  return sha256Hex(readFileSync(absolute));
}

/** Groups byte-identical files. Only groups with more than one file are returned. */
export function findByteDuplicates(files) {
  const byHash = new Map();
  for (const file of files) {
    const hash = hashFile(file.absolute);
    const group = byHash.get(hash) ?? [];
    group.push({ ...file, hash });
    byHash.set(hash, group);
  }
  return [...byHash.values()].filter((group) => group.length > 1);
}

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
// Only application, component, library and test code can reference a public
// asset. `prisma/` and `scripts/` are deliberately excluded: the media scripts
// themselves mention asset paths, and including them would let the gate be
// satisfied by the tooling instead of by the storefront.
const SOURCE_DIRS = ['app', 'components', 'lib', 'tests'];

/** Concatenates the code/tests text that may reference a public asset path. */
export function collectSourceText(rootDir = PROJECT_ROOT) {
  const parts = [];
  for (const dir of SOURCE_DIRS) {
    const absolute = path.join(rootDir, dir);
    walkFiles(absolute, (file, name) => {
      if (!CODE_EXTENSIONS.has(path.extname(name).toLowerCase())) return;
      try {
        parts.push(readFileSync(file, 'utf8'));
      } catch {
        // Unreadable files are ignored: the gate is about references, not
        // about proving that every file is readable.
      }
    });
  }
  return parts.join('\n');
}

/** Exact public-path reference check (plain and URL-encoded forms). */
export function isPublicPathReferenced(sourceText, publicPath) {
  if (sourceText.includes(publicPath)) return true;
  const encoded = publicPath.split('/').map(encodeURIComponent).join('%2F');
  return sourceText.includes(encoded);
}

/** Root-file reference check with path boundaries (avoids `/slides/...` false hits). */
export function isRootFileReferenced(sourceText, relative) {
  const escaped = relative.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^A-Za-z0-9._/-])${escaped}(?:[^A-Za-z0-9._/-]|$)`).test(sourceText);
}

export function findUnreferenced(publicFiles, sourceText) {
  return publicFiles.filter((file) => !isPublicPathReferenced(sourceText, file.publicPath));
}

export function findUnreferencedRoot(rootFiles, sourceText) {
  return rootFiles.filter((file) => !isRootFileReferenced(sourceText, file.relative));
}

/** Tracked `.zip` files. OB-6 keeps the client archive untracked. */
export function listTrackedFiles(rootDir, pattern) {
  try {
    const output = execFileSync('git', ['-C', rootDir, 'ls-files', '-z', '--', pattern], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Slot rules (db mode)
// ---------------------------------------------------------------------------

function isSlot(value) {
  return MEDIA_SLOTS.includes(value);
}

/**
 * Evaluates the required Home slots and the per-slot origin budget.
 * `rows` are `{ slot, position, refKey, bytes, mimeType }` records.
 * Returns a list of `{ code, message, slot?, position?, refKey? }` failures.
 */
export function evaluateSlotBudgets(rows, budgets = SLOT_BUDGET_BYTES) {
  const failures = [];
  if (!Array.isArray(rows)) {
    return [{ code: 'INVALID_ROWS', message: 'The assignment rows are not readable.' }];
  }

  const bySlot = new Map();
  for (const row of rows) {
    if (!isSlot(row.slot)) {
      failures.push({
        code: 'UNKNOWN_SLOT',
        message: `Unknown slot ${String(row.slot)}.`,
        slot: row.slot,
      });
      continue;
    }
    const list = bySlot.get(row.slot) ?? [];
    list.push(row);
    bySlot.set(row.slot, list);
  }

  // Hero desktop/mobile: four paired positions.
  for (const slot of ['HERO_DESKTOP', 'HERO_MOBILE']) {
    const positions = new Set((bySlot.get(slot) ?? []).map((row) => row.position));
    for (const position of HERO_POSITIONS) {
      if (!positions.has(position)) {
        failures.push({
          code: 'MISSING_SLOT',
          message: `${slot} position ${position} has no assignment.`,
          slot,
          position,
        });
      }
    }
  }
  for (const position of HERO_POSITIONS) {
    const desktop = (bySlot.get('HERO_DESKTOP') ?? []).some((row) => row.position === position);
    const mobile = (bySlot.get('HERO_MOBILE') ?? []).some((row) => row.position === position);
    if (desktop !== mobile) {
      failures.push({
        code: 'UNPAIRED_HERO',
        message: `Hero position ${position} needs both HERO_DESKTOP and HERO_MOBILE.`,
        position,
      });
    }
  }

  // Singleton slots.
  for (const slot of ['LOGO', 'OG_IMAGE']) {
    if ((bySlot.get(slot) ?? []).length === 0) {
      failures.push({ code: 'MISSING_SLOT', message: `${slot} has no assignment.`, slot });
    }
  }

  // Highlights: exactly the six static slugs, positions 1..6.
  const highlights = bySlot.get('HIGHLIGHT') ?? [];
  const seenSlugs = new Set();
  const seenPositions = new Set();
  for (const row of highlights) {
    if (!HIGHLIGHT_SLUGS.includes(row.refKey)) {
      failures.push({
        code: 'INVALID_REF_KEY',
        message: `HIGHLIGHT has an unknown refKey ${String(row.refKey)}.`,
        slot: 'HIGHLIGHT',
        refKey: row.refKey,
      });
    }
    if (seenSlugs.has(row.refKey)) {
      failures.push({
        code: 'DUPLICATE_HIGHLIGHT',
        message: `HIGHLIGHT refKey ${String(row.refKey)} is assigned more than once.`,
        slot: 'HIGHLIGHT',
        refKey: row.refKey,
      });
    }
    seenSlugs.add(row.refKey);
    if (!Number.isInteger(row.position) || row.position < 1 || row.position > HIGHLIGHT_SLUGS.length) {
      failures.push({
        code: 'INVALID_POSITION',
        message: `HIGHLIGHT position ${String(row.position)} is outside 1..${HIGHLIGHT_SLUGS.length}.`,
        slot: 'HIGHLIGHT',
        position: row.position,
      });
    } else if (seenPositions.has(row.position)) {
      failures.push({
        code: 'DUPLICATE_POSITION',
        message: `HIGHLIGHT position ${row.position} is used more than once.`,
        slot: 'HIGHLIGHT',
        position: row.position,
      });
    }
    seenPositions.add(row.position);
  }
  for (const slug of HIGHLIGHT_SLUGS) {
    if (!seenSlugs.has(slug)) {
      failures.push({
        code: 'MISSING_HIGHLIGHT',
        message: `HIGHLIGHT slug ${slug} has no assignment.`,
        slot: 'HIGHLIGHT',
        refKey: slug,
      });
    }
  }

  // Per-assignment weight and MIME allowlist.
  for (const row of rows) {
    if (!isSlot(row.slot)) continue;
    const budget = budgets[row.slot];
    if (typeof row.bytes !== 'number' || row.bytes > budget) {
      failures.push({
        code: 'OVER_BUDGET',
        message: `${row.slot} position ${row.position} is ${formatBytes(row.bytes)} (budget ${formatBytes(budget)}).`,
        slot: row.slot,
        position: row.position,
      });
    }
    if (!MEDIA_MIME_TYPES.includes(row.mimeType)) {
      failures.push({
        code: 'UNSUPPORTED_TYPE',
        message: `${row.slot} position ${row.position} has MIME ${String(row.mimeType)}.`,
        slot: row.slot,
        position: row.position,
      });
    }
  }

  return failures;
}
