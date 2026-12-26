// DD-MEDIA-01 §4.4.1/§4.4.5: shared route plumbing for the admin API.
//
// Every handler maps its domain errors to the single documented envelope, adds
// `Retry-After` on 429, keeps `Cache-Control: private, no-store` and logs a
// PII-free structured line. No handler leaks internal messages.

import { createHash, randomUUID } from 'node:crypto';

import type { Prisma } from '@prisma/client';

import {
  ApiError,
  errorEnvelope,
  jsonResponse,
  logStructured,
  safeErrorType,
  type ApiErrorCode,
} from './admin-errors';
import {
  assertSafeMutationRequest,
  deriveExpectedOrigin,
  requireAdminSession,
  type AdminSessionRecord,
} from './admin-auth';
import { MediaContentError } from './media-content';
import { MediaValidationError, isUuid } from './media-validation';
import {
  buildApiKey,
  type RateLimitOutcome,
  RATE_LIMITS,
} from './media-rate-limit';
import type { MediaEnv, MediaRuntime } from './media-runtime';
import { StorageError } from './media-storage';

export function mapMediaValidationError(error: MediaValidationError): ApiError {
  switch (error.code) {
    case 'TOO_LARGE':
      return new ApiError(413, 'TOO_LARGE', error.message);
    case 'UNSUPPORTED_TYPE':
      return new ApiError(415, 'UNSUPPORTED_TYPE', error.message);
    case 'INVALID_FILE':
      return new ApiError(422, 'INVALID_FILE', error.message);
    case 'INVALID_DIMENSIONS':
      return new ApiError(422, 'INVALID_DIMENSIONS', error.message);
  }
}

export function mapStorageError(error: StorageError): ApiError {
  return error.code === 'STORAGE_NOT_CONFIGURED'
    ? new ApiError(500, 'STORAGE_NOT_CONFIGURED', 'Image storage is not configured.')
    : new ApiError(500, 'STORAGE_FAILED', 'The image could not be stored.');
}

export function routeErrorResponse(
  error: unknown,
  requestId: string,
  component = 'media-admin',
): Response {
  let apiError: ApiError;
  if (error instanceof MediaValidationError) {
    apiError = mapMediaValidationError(error);
  } else if (error instanceof StorageError) {
    apiError = mapStorageError(error);
  } else if (error instanceof MediaContentError) {
    apiError = new ApiError(
      error.status,
      error.code as ApiError['code'],
      error.message,
      error.details,
    );
  } else if (error instanceof ApiError) {
    apiError = error;
  } else {
    apiError = new ApiError(500, 'INTERNAL', 'An internal error occurred.');
  }

  if (apiError.status >= 500) {
    logStructured('request_failed', {
      component,
      requestId,
      errorType: safeErrorType(error),
      code: apiError.code,
    });
  }
  return jsonResponse(errorEnvelope(apiError.code, apiError.message, apiError.details), {
    status: apiError.status,
  });
}

export function assertMediaAdminEnabled(env: MediaEnv): void {
  if (!env.mediaAdminEnabled) {
    throw new ApiError(423, 'ADMIN_DISABLED', 'The media admin is disabled.');
  }
}

export function assertUploadEnabled(env: MediaEnv): void {
  if (!env.mediaUploadEnabled) {
    throw new ApiError(423, 'UPLOAD_DISABLED', 'Image uploads are disabled.');
  }
}

/** DD-CAT-02: reviews are off by default until the legal copy is published. */
export function assertReviewsEnabled(env: MediaEnv): void {
  if (!env.reviewsEnabled) {
    throw new ApiError(423, 'REVIEWS_DISABLED', 'Reviews are disabled.');
  }
}

/** Dev-only convenience record. Production can never build one. */
function devBypassSession(runtime: MediaRuntime): AdminSessionRecord {
  return {
    jti: '00000000-0000-4000-8000-000000000000',
    adminId: runtime.env.adminUsername || 'dev',
    expiresAt: new Date(0),
    revokedAt: null,
    userAgent: null,
    createdAt: new Date(0),
  };
}

/** Mutating admin requests must pass the CSRF/Origin guard and hold a session. */
export async function authenticateMutation(
  request: Request,
  runtime: MediaRuntime,
): Promise<AdminSessionRecord> {
  if (runtime.env.devBypassEnabled) {
    // `isDevBypassEnabled` ignores ADMIN_DEV_BYPASS in production.
    return devBypassSession(runtime);
  }
  const expectedOrigin = deriveExpectedOrigin(
    request.headers,
    process.env.NEXT_PUBLIC_SITE_URL,
  );
  assertSafeMutationRequest(request.headers, expectedOrigin);
  return requireAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    cookieHeader: request.headers.get('cookie'),
  });
}

/** Safe methods (GET) require a valid session but not the CSRF header. */
export async function authenticateRead(
  request: Request,
  runtime: MediaRuntime,
): Promise<AdminSessionRecord> {
  if (runtime.env.devBypassEnabled) {
    return devBypassSession(runtime);
  }
  return requireAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    cookieHeader: request.headers.get('cookie'),
  });
}

/** General API budget: 120 requests per session per minute (SEC-011). */
export async function enforceApiRateLimit(
  runtime: MediaRuntime,
  jti: string,
  now?: Date,
): Promise<RateLimitOutcome> {
  return runtime.rateLimiter.hit(
    buildApiKey(jti),
    RATE_LIMITS.apiPerTokenPerMinute.limit,
    RATE_LIMITS.apiPerTokenPerMinute.windowSeconds,
    now,
  );
}

export type ReadJsonBodyOptions = {
  /** Rejects a body larger than this many bytes with 413 before parsing. */
  maxBytes?: number;
  tooLargeCode?: ApiErrorCode;
  tooLargeMessage?: string;
};

/**
 * Reads a JSON body. With `maxBytes` the handler enforces a hard edge limit:
 * `Content-Length` is checked first and the raw text is measured as a fallback
 * for chunked requests. Existing callers keep the previous behaviour.
 */
export async function readJsonBody(
  request: Request,
  options: ReadJsonBodyOptions = {},
): Promise<unknown> {
  const {
    maxBytes,
    tooLargeCode = 'TOO_LARGE',
    tooLargeMessage = 'The request body is too large.',
  } = options;

  if (maxBytes === undefined) {
    try {
      return (await request.json()) as unknown;
    } catch {
      throw new ApiError(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
    }
  }

  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      throw new ApiError(413, tooLargeCode, tooLargeMessage);
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new ApiError(400, 'INVALID_REQUEST', 'The request body could not be read.');
  }
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ApiError(413, tooLargeCode, tooLargeMessage);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiError(400, 'INVALID_REQUEST', 'The request body must be valid JSON.');
  }
}

export function readIdempotencyKey(headers: Headers): string | null {
  const value = headers.get('idempotency-key');
  if (value === null || value.trim().length === 0) return null;
  const key = value.trim();
  if (!isUuid(key)) {
    throw new ApiError(
      422,
      'INVALID_IDEMPOTENCY_KEY',
      'The idempotency key must be a valid UUID.',
    );
  }
  return key;
}

export function retryHeaders(retryAfterSeconds: number): Record<string, string> {
  return { 'Retry-After': String(Math.max(1, Math.ceil(retryAfterSeconds))) };
}

export function rateLimitedResponse(outcome: RateLimitOutcome): Response {
  return jsonResponse(
    errorEnvelope('RATE_LIMITED', 'Too many requests. Try again later.'),
    { status: 429, headers: retryHeaders(outcome.retryAfterSeconds) },
  );
}

/**
 * Converts an optional multipart position field into a number while keeping
 * "absent" (the slot default) distinct from "invalid" (422). A blank value is
 * absent; any other non-numeric or non-string value is rejected instead of
 * being silently normalized to the slot default.
 */
export function parseOptionalFormPosition(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new MediaContentError(
      422,
      'INVALID_POSITION',
      'The position is not valid for this slot.',
    );
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (!/^\d+$/.test(trimmed)) {
    throw new MediaContentError(
      422,
      'INVALID_POSITION',
      'The position is not valid for this slot.',
    );
  }
  return Number.parseInt(trimmed, 10);
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/** Extracts the constrained field names from a Prisma error `meta.target`. */
function uniqueTargetFields(error: unknown): string[] {
  const record = error as { meta?: { target?: unknown } };
  const fields = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string') fields.add(value);
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string') fields.add(item);
    }
  };
  add(record.meta?.target);
  // Some runtimes expose the constraint name instead of the column list.
  for (const value of [...fields]) {
    if (value.includes('scope_slot_position')) {
      fields.add('scope');
      fields.add('slot');
      fields.add('position');
    }
    if (value.includes('scope_slot_refKey_position')) {
      fields.add('scope');
      fields.add('slot');
      fields.add('refKey');
      fields.add('position');
    }
    if (value.includes('scope_slot_productId_position')) {
      fields.add('scope');
      fields.add('slot');
      fields.add('productId');
      fields.add('position');
    }
    if (value.includes('mediaId_scope_slot')) {
      fields.add('mediaId');
      fields.add('scope');
      fields.add('slot');
    }
    if (value.includes('products_slug_key') || value.includes('products_slug')) {
      fields.add('slug');
    }
    if (value.includes('product_lines_slug_key') || value.includes('product_lines_slug')) {
      fields.add('slug');
    }
    // DD-MEDIA-02: any unique index whose name carries `slug` is a slug conflict
    // (brands, categories, product_lines, media_folders, ...).
    if (value.toLowerCase().includes('slug')) {
      fields.add('slug');
    }
    if (value.includes('idempotencyKey')) fields.add('idempotencyKey');
  }
  return [...fields];
}

/** True only for the two assignment uniqueness constraints (SLOT_CONFLICT). */
export function isSlotUniqueViolation(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  const fields = uniqueTargetFields(error);
  return (
    (fields.includes('scope') && fields.includes('slot') && fields.includes('position')) ||
    (fields.includes('mediaId') && fields.includes('slot'))
  );
}

/** True when the idempotency key unique constraint is the one that failed. */
export function isIdempotencyUniqueViolation(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  return uniqueTargetFields(error).includes('idempotencyKey');
}

/** True when the product slug unique constraint is the one that failed. */
export function isSlugUniqueViolation(error: unknown): boolean {
  if (!isUniqueViolation(error)) return false;
  return uniqueTargetFields(error).includes('slug');
}

export function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2003'
  );
}

export function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2025'
  );
}

// --- SEC-017 audit payload -------------------------------------------------
// The audit table is append-only. Rows never carry customer data: only the
// admin actor, the action, the entity and the before/after content state.

export type AuditActor = {
  actorId: string;
  actorType: 'ADMIN' | 'SYSTEM';
};

export type AuditInput = {
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  userAgent?: string | null;
  ipHash?: string | null;
};

export function buildAuditData(
  actor: AuditActor,
  input: AuditInput,
): Prisma.AdminAuditCreateInput {
  return {
    actorId: actor.actorId,
    actorType: actor.actorType,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    before: input.before === undefined ? undefined : (input.before as Prisma.InputJsonValue),
    after: input.after === undefined ? undefined : (input.after as Prisma.InputJsonValue),
    userAgent: input.userAgent ?? null,
    ipHash: input.ipHash ?? null,
  };
}

export interface AuditPrisma {
  adminAudit: {
    findFirst(args: {
      orderBy: { createdAt?: 'desc' | 'asc'; id?: 'desc' | 'asc' }[];
      select: { rowHash: true };
    }): Promise<{ rowHash: string | null } | null>;
    create(args: { data: Prisma.AdminAuditCreateInput }): Promise<unknown>;
  };
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, sortKeys(record[key])]),
    );
  }
  return value;
}

/** Deterministic JSON used as the hash-chain input. */
export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(sortKeys(value)) ?? 'null';
}

export function computeAuditRowHash(prevHash: string | null, canonicalRow: string): string {
  return createHash('sha256').update(`${prevHash ?? ''}:${canonicalRow}`).digest('hex');
}

/**
 * Appends one audit row with its SEC-017 hash chain, inside the caller's
 * transaction. The previous hash is read from the same transaction, so a
 * concurrent append would still be detected by an inconsistent chain.
 */
export async function writeAudit(
  prisma: AuditPrisma,
  actor: AuditActor,
  input: AuditInput,
): Promise<void> {
  // The id is generated here so it is part of the canonical row and of the
  // chain, making the hash deterministic for a given payload.
  const base: Prisma.AdminAuditCreateInput = {
    ...buildAuditData(actor, input),
    id: randomUUID(),
  };
  // Monotonic cursor: createdAt desc, id desc breaks same-millisecond ties.
  const last = await prisma.adminAudit.findFirst({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { rowHash: true },
  });
  const prevHash = last?.rowHash ?? null;
  const rowHash = computeAuditRowHash(prevHash, canonicalizeJson(base));
  await prisma.adminAudit.create({
    data: { ...base, prevHash, rowHash },
  });
}
