// DD-CAT-01 C1.7: cursor pagination and filters for the product admin list.
//
// Mirrors `media-pagination.ts`: an opaque `(createdAt, id)` cursor keeps the
// walk stable while products are created or deleted between page requests, and
// `limit` is bounded so a client cannot force an unbounded read.

import { ApiError } from './admin-errors';

export const PRODUCT_LIST_DEFAULT_LIMIT = 50;
export const PRODUCT_LIST_MAX_LIMIT = 100;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PRODUCT_LIST_STATUSES = ['all', 'published', 'draft', 'unavailable'] as const;
export type ProductListStatus = (typeof PRODUCT_LIST_STATUSES)[number];

export type ProductCursor = {
  createdAt: Date;
  id: string;
};

export type ProductListQuery = {
  limit: number;
  cursor: ProductCursor | null;
  status: ProductListStatus;
  q: string | null;
};

function parseLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return PRODUCT_LIST_DEFAULT_LIMIT;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > PRODUCT_LIST_MAX_LIMIT) {
    throw new ApiError(
      400,
      'INVALID_REQUEST',
      `The limit must be between 1 and ${PRODUCT_LIST_MAX_LIMIT}.`,
    );
  }
  return parsed;
}

function parseStatus(value: string | null): ProductListStatus {
  if (value === null || value.trim().length === 0) return 'all';
  const normalized = value.trim().toLowerCase();
  if ((PRODUCT_LIST_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as ProductListStatus;
  }
  throw new ApiError(400, 'INVALID_REQUEST', 'The status filter is not valid.');
}

function parseQ(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
}

/** Encodes the cursor as base64url so the wire value stays an opaque token. */
export function encodeProductCursor(cursor: ProductCursor): string {
  const payload = `${cursor.createdAt.getTime()}.${cursor.id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/**
 * Decodes an opaque cursor. Any malformed, truncated or non-UUID value is a
 * client error instead of silently restarting the walk.
 */
export function decodeProductCursor(value: string | null): ProductCursor | null {
  if (value === null || value.trim().length === 0) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(value.trim(), 'base64url').toString('utf8');
  } catch {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const separator = decoded.lastIndexOf('.');
  if (separator <= 0) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const millisText = decoded.slice(0, separator);
  const id = decoded.slice(separator + 1);
  if (!/^\d+$/.test(millisText) || !UUID_PATTERN.test(id)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const millis = Number.parseInt(millisText, 10);
  if (!Number.isFinite(millis) || millis < 0) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  const createdAt = new Date(millis);
  if (Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  return { createdAt, id };
}

export function parseProductListQuery(searchParams: URLSearchParams): ProductListQuery {
  return {
    limit: parseLimit(searchParams.get('limit')),
    cursor: decodeProductCursor(searchParams.get('cursor')),
    status: parseStatus(searchParams.get('status')),
    q: parseQ(searchParams.get('q')),
  };
}
