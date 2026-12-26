// DD-MEDIA-01 section B2.1: cursor pagination primitives for the media list.
//
// Kept free of I/O so the wire contract (limit bounds, opaque cursor and slot
// validation) is unit-testable. Cursor pagination is mandatory: an offset would
// drift when media rows are uploaded or deleted between two page requests, and
// it would also expose the total collection size.
//
// The cursor encodes `(createdAt, id)`. `createdAt` alone is not unique (the
// backfill writes many rows inside the same millisecond), so the `id` is the
// deterministic tiebreaker. The list is ordered `createdAt DESC, id DESC`.

import { ApiError } from './admin-errors';
import { parseSlot, type MediaSlotValue } from './media-content';

export const MEDIA_LIST_DEFAULT_LIMIT = 50;
export const MEDIA_LIST_MAX_LIMIT = 100;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MediaCursor = {
  createdAt: Date;
  id: string;
};

export type MediaListQuery = {
  limit: number;
  cursor: MediaCursor | null;
  slot: MediaSlotValue | null;
  /** DD-MEDIA-02: raw folder filter (`slug`, `none`, or null when absent). */
  folder: string | null;
};

function parseLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return MEDIA_LIST_DEFAULT_LIMIT;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MEDIA_LIST_MAX_LIMIT) {
    throw new ApiError(
      400,
      'INVALID_REQUEST',
      `The limit must be between 1 and ${MEDIA_LIST_MAX_LIMIT}.`,
    );
  }
  return parsed;
}

function parseSlotFilter(value: string | null): MediaSlotValue | null {
  if (value === null || value.trim().length === 0) return null;
  const slot = parseSlot(value);
  if (slot === null) {
    throw new ApiError(422, 'INVALID_SLOT', 'The slot filter is not valid.');
  }
  return slot;
}

/** Encodes the cursor as base64url so the wire value stays an opaque token. */
export function encodeMediaCursor(cursor: MediaCursor): string {
  const payload = `${cursor.createdAt.getTime()}.${cursor.id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/**
 * Decodes an opaque cursor. Any malformed, truncated or non-UUID value is a
 * client error: silently ignoring it would restart the walk from the first page
 * and hide the bug.
 */
export function decodeMediaCursor(value: string | null): MediaCursor | null {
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
  // `parseInt` happily returns values outside the Date range; `new Date` then
  // yields an Invalid Date, which Prisma would reject as a 500. Validate here.
  const createdAt = new Date(millis);
  if (Number.isNaN(createdAt.getTime())) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The cursor is not valid.');
  }
  return { createdAt, id };
}

function parseFolderFilter(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseMediaListQuery(searchParams: URLSearchParams): MediaListQuery {
  return {
    limit: parseLimit(searchParams.get('limit')),
    cursor: decodeMediaCursor(searchParams.get('cursor')),
    slot: parseSlotFilter(searchParams.get('slot')),
    folder: parseFolderFilter(searchParams.get('folder')),
  };
}
