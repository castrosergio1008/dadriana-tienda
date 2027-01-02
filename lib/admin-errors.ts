// DD-MEDIA-01 section 4.4.5 / 4.6.1: error envelope, structured logs and the
// cache policy for admin/API responses.
//
// The envelope never leaks `storageKey`, bucket paths, stack traces or internal
// messages. Logs are JSON, PII-free and only carry an error *type*, never an
// error message (a database error can embed a connection string).

import { randomUUID } from 'node:crypto';

export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'IDEMPOTENCY_CONFLICT'
  | 'SLOT_CONFLICT'
  | 'TOO_LARGE'
  | 'UNSUPPORTED_TYPE'
  | 'INVALID_FILE'
  | 'INVALID_DIMENSIONS'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_REQUEST'
  | 'ADMIN_DISABLED'
  | 'UPLOAD_DISABLED'
  | 'RATE_LIMITED'
  | 'TURNSTILE_FAILED'
  | 'TURNSTILE_UNAVAILABLE'
  | 'STORAGE_FAILED'
  | 'STORAGE_NOT_CONFIGURED'
  | 'MEDIA_ASSIGNED'
  | 'MEDIA_HOST_INVALID'
  | 'INVALID_SLOT'
  | 'INVALID_REF_KEY'
  | 'INVALID_POSITION'
  | 'INVALID_ALT'
  | 'INVALID_MEDIA_ID'
  | 'INVALID_ASSIGNMENTS'
  | 'INVALID_SELECTIONS'
  | 'INVALID_WHATSAPP_NUMBER'
  | 'INVALID_PRODUCT'
  | 'INVALID_SLUG'
  | 'SLUG_CONFLICT'
  | 'SLUG_IMMUTABLE'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_PUBLISHED'
  | 'BRAND_NOT_FOUND'
  | 'CATEGORY_NOT_FOUND'
  | 'ATTRIBUTE_NOT_FOUND'
  | 'VARIANT_NOT_FOUND'
  | 'PRICE_INVALID'
  | 'BRAND_IN_USE'
  | 'CATEGORY_IN_USE'
  | 'INVALID_GALLERY'
  | 'INVALID_REVIEW'
  | 'REVIEW_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'REVIEW_NOT_FOUND'
  | 'INVALID_REVIEW_STATUS'
  | 'REVIEWS_DISABLED'
  | 'REVIEWS_UNAVAILABLE'
  | 'LINE_NOT_FOUND'
  | 'LINE_IN_USE'
  | 'LINE_BRAND_MISMATCH'
  | 'LINE_SLUG_CONFLICT'
  | 'INVALID_LINE'
  | 'MEDIA_NOT_FOUND'
  | 'FOLDER_NOT_FOUND'
  | 'FOLDER_IN_USE'
  | 'FOLDER_SLUG_CONFLICT'
  | 'INVALID_FOLDER'
  | 'INTERNAL';

export type ErrorEnvelope = {
  ok: false;
  error: { code: ApiErrorCode; message: string; details?: unknown };
};

export type OkEnvelope<T> = { ok: true; data: T };

export class ApiError extends Error {
  readonly status: number;

  readonly code: ApiErrorCode;

  readonly details?: unknown;

  constructor(status: number, code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function okEnvelope<T>(data: T): OkEnvelope<T> {
  return { ok: true, data };
}

export function errorEnvelope(
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): ErrorEnvelope {
  return details === undefined
    ? { ok: false, error: { code, message } }
    : { ok: false, error: { code, message, details } };
}

export function jsonResponse(
  payload: OkEnvelope<unknown> | ErrorEnvelope,
  options: { status?: number; headers?: Readonly<Record<string, string>> } = {},
): Response {
  return new Response(JSON.stringify(payload), {
    status: options.status ?? 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...NO_STORE_HEADERS,
      ...options.headers,
    },
  });
}

/** Sanitizes an unknown error into a class name safe to log. */
export function safeErrorType(error: unknown): string {
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)) {
    return error.name;
  }
  return 'UnknownError';
}

export function newRequestId(): string {
  return randomUUID();
}

export type StructuredLog = {
  component: string;
  event: string;
  requestId: string;
  [key: string]: unknown;
};

/** PII-free structured log. Never pass error messages or user data here. */
export function logStructured(event: string, fields: Omit<StructuredLog, 'event'>): void {
  const entry = { event, ...fields } as StructuredLog;
  console.warn(JSON.stringify(entry));
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Maps any thrown value to a safe, non-leaking ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(500, 'INTERNAL', 'An internal error occurred.');
}
