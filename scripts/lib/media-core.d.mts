// Type declarations for the shared media-script helpers. The implementations
// are plain ESM (`media-core.mjs`) because the scripts run under plain Node.

export const PROJECT_ROOT: string;
export const BACKFILL_NAMESPACE_UUID: string;
export const MEDIA_LIMITS: {
  readonly maxBytes: number;
  readonly minSidePx: number;
  readonly maxSidePx: number;
  readonly maxPixels: number;
  readonly sharpLimitInputPixels: number;
  readonly decodeTimeoutMs: number;
};
export const IMAGE_EXTENSIONS: string[];
export const MEDIA_MIME_TYPES: string[];
export const EXTENSION_BY_MIME: Record<string, string>;
export const SLOT_BUDGET_BYTES: Record<string, number>;
export const MEDIA_SLOTS: string[];
export const HIGHLIGHT_SLUGS: string[];
export const HERO_POSITIONS: number[];
export const STORAGE_KEY_PATTERN: RegExp;

export class MediaScriptError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}
export class StorageError extends MediaScriptError {
  constructor(code: string, message: string);
}

export function sha256Hex(value: Buffer | string): string;
export function sha256Base64(value: Buffer | string): string;
export function formatBytes(bytes: number): string;
export function isMainModule(importMetaUrl: string): boolean;
export function parseFlags(
  argv: string[],
  defaults?: Record<string, unknown>,
): Record<string, unknown>;
export function safeErrorType(error: unknown): string;
export function redactSecrets(value: unknown): string;
export function sanitizeLogValue(value: unknown): string;
export function uuidV5(name: string, namespaceUuid?: string): string;
export function assertStorageKey(key: string): void;
export function buildStorageKey(mediaId: string, extension: string): string;
export function normalizeHost(host: string): string;
export function buildMediaUrl(host: string, storageKey: string): string;
export type MediaHostParseResult =
  | { ok: true; hostname: string }
  | { ok: false; reason: 'missing' | 'empty' | 'scheme' | 'userinfo' | 'path' | 'query' | 'port' | 'invalid' };
export function parseMediaCdnHost(value: string | undefined): MediaHostParseResult;
export function encodeStorageKeyForPath(key: string): string;

export type MediaEnv = {
  accountId: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  apiToken: string;
  host: string;
  deliveryMode: 'origin' | 'resized';
  databaseUrl: string;
  homeMediaSource: 'local' | 'db';
  nodeEnv: string;
};

export function readMediaEnv(env?: Record<string, string | undefined>): MediaEnv;
export function hasS3Credentials(env?: Record<string, string | undefined>): boolean;
export function detectImageType(buffer: Buffer): string | null;
export function extensionForMime(mimeType: string): string;
export function sanitizeImageBuffer(
  input: Buffer,
  options?: { timeoutMs?: number; maxBytes?: number },
): Promise<{
  buffer: Buffer;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  bytes: number;
  checksum: string;
}>;

export type StoragePutInput = {
  key: string;
  body: Buffer;
  contentType: string;
  checksumSha256: string;
};
export type StorageAdapter = {
  put(input: StoragePutInput): Promise<{ checksumSha256: string }>;
  delete(key: string): Promise<void>;
};

export class InMemoryStorageAdapter implements StorageAdapter {
  objects: Map<string, { body: Buffer; contentType: string }>;
  put(input: StoragePutInput): Promise<{ checksumSha256: string }>;
  delete(key: string): Promise<void>;
  has(key: string): boolean;
  readonly size: number;
}

export function isNotFoundError(error: unknown): boolean;
export class S3StorageAdapter implements StorageAdapter {
  constructor(client: unknown, bucket: string);
  static fromEnv(env?: Record<string, string | undefined>): S3StorageAdapter | null;
  put(input: StoragePutInput): Promise<{ checksumSha256: string }>;
  delete(key: string): Promise<void>;
}
export function createS3Client(config?: MediaEnv): unknown;
export function createBackfillStorage(
  env?: Record<string, string | undefined>,
): InMemoryStorageAdapter | S3StorageAdapter;

export type R2Object = {
  key: string;
  size?: number;
  etag?: string;
  last_modified?: string;
  http_metadata?: Record<string, string>;
  [key: string]: unknown;
};
export type CustomDomain = {
  domain: string;
  enabled: boolean;
  status?: { ownership?: string; ssl?: string };
};

export class CloudflareR2RestClient {
  constructor(options: {
    accountId: string;
    bucket: string;
    apiToken: string;
    fetchImpl?: typeof fetch;
  });
  listObjects(prefix?: string, options?: { maxPages?: number }): Promise<R2Object[]>;
  getBucket(): Promise<unknown>;
  getManagedDomain(): Promise<{ domain?: string; enabled?: boolean } | undefined>;
  listCustomDomains(): Promise<CustomDomain[]>;
  deleteObject(key: string, init?: RequestInit): Promise<unknown>;
}

export type PublicImageFile = {
  absolute: string;
  relative: string;
  publicPath: string;
};
export type RootImageFile = { absolute: string; relative: string };

export function collectImageFiles(rootDir?: string): {
  publicFiles: PublicImageFile[];
  rootFiles: RootImageFile[];
};
export function hashFile(absolute: string): string;
export function findByteDuplicates(
  files: Array<{ absolute: string; relative: string }>,
): Array<Array<{ absolute: string; relative: string; hash: string }>>;
export function collectSourceText(rootDir?: string): string;
export function isPublicPathReferenced(sourceText: string, publicPath: string): boolean;
export function isRootFileReferenced(sourceText: string, relative: string): boolean;
export function findUnreferenced(
  publicFiles: PublicImageFile[],
  sourceText: string,
): PublicImageFile[];
export function findUnreferencedRoot(
  rootFiles: RootImageFile[],
  sourceText: string,
): RootImageFile[];
export function listTrackedFiles(rootDir: string, pattern: string): string[];

export type SlotBudgetRow = {
  slot: string;
  position: number;
  refKey: string | null;
  bytes: number;
  mimeType: string;
};
export type SlotBudgetFailure = {
  code: string;
  message: string;
  slot?: string;
  position?: number;
  refKey?: string | null;
};
export function evaluateSlotBudgets(
  rows: SlotBudgetRow[],
  budgets?: Record<string, number>,
): SlotBudgetFailure[];
