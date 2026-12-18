// DD-CAT-02 section 4.3.2: review domain rules.
//
// Pure validation, summary and mapping plus the admin list query parser. The
// route handlers add auth, rate limiting, persistence and audit on top. This
// module is server-only: the browser imports `review-contract.ts` instead.

import 'server-only';

import type { PrismaClient } from '@prisma/client';

import { ApiError } from './admin-errors';
import type {
  AdminReviewDto,
  PublicReviewDto,
  ReviewPayload,
  ReviewStatusValue,
  ReviewSummary,
} from './review-contract';

export const REVIEW_RULES = {
  minRating: 1,
  maxRating: 5,
  minTitle: 3,
  maxTitle: 120,
  minBody: 10,
  maxBody: 1000,
  minName: 2,
  maxName: 80,
  maxEmail: 200,
  maxBodyBytes: 8192,
  minElapsedMs: 3000,
  maxElapsedMs: 21_600_000, // 6 hours
  consentVersion: '2026-12',
  listDefaultLimit: 20,
  listMaxLimit: 50,
} as const;

export type ReviewContentErrorCode = 'INVALID_REVIEW' | 'REVIEW_TOO_LARGE';

export class ReviewContentError extends Error {
  readonly status: number;

  readonly code: ReviewContentErrorCode;

  readonly details?: unknown;

  constructor(
    status: number,
    code: ReviewContentErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ReviewContentError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Converts a domain error into the documented API envelope error. */
export function reviewApiError(error: ReviewContentError): ApiError {
  return new ApiError(error.status, error.code, error.message, error.details);
}

type UnknownRecord = { readonly [key: string]: unknown };

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(message: string, details?: unknown): ReviewContentError {
  return new ReviewContentError(422, 'INVALID_REVIEW', message, details);
}

// `http://`, `https://` and `www.` are the documented link signals. The check is
// case-insensitive and runs on every free-text field.
const LINK_PATTERN = /(?:https?:\/\/|www\.)/i;
// Control characters except tab, line feed and carriage return (reviews may
// contain paragraphs). DEL is included.
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
// Pragmatic email shape: one `@`, a dot in the domain, no whitespace.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readText(
  record: UnknownRecord,
  field: string,
  minLength: number,
  maxLength: number,
): string | ReviewContentError {
  const value = record[field];
  if (typeof value !== 'string') {
    return invalid(`The ${field} field is required.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length < minLength) {
    return invalid(`The ${field} field is too short.`, { field, minLength });
  }
  if (trimmed.length > maxLength) {
    return invalid(`The ${field} field is too long.`, { field, maxLength });
  }
  if (CONTROL_CHARACTER_PATTERN.test(trimmed)) {
    return invalid(`The ${field} field contains invalid characters.`, { field });
  }
  if (LINK_PATTERN.test(trimmed)) {
    return invalid(`The ${field} field cannot contain links.`, { field });
  }
  return trimmed;
}

function readOptionalEmail(record: UnknownRecord): string | null | ReviewContentError {
  const value = record.authorEmail;
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    return invalid('The authorEmail field is not valid.', { field: 'authorEmail' });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > REVIEW_RULES.maxEmail) {
    return invalid('The authorEmail field is too long.', {
      field: 'authorEmail',
      maxLength: REVIEW_RULES.maxEmail,
    });
  }
  if (CONTROL_CHARACTER_PATTERN.test(trimmed) || !EMAIL_PATTERN.test(trimmed)) {
    return invalid('The authorEmail field is not valid.', { field: 'authorEmail' });
  }
  return trimmed;
}

/**
 * Validates a public review submission. The honeypot and elapsed-time checks run
 * before this function in the handler, so a bot never reaches the 422 path.
 */
export function parseReviewPayload(input: unknown): ReviewPayload | ReviewContentError {
  if (!isRecord(input)) {
    return invalid('The review payload must be an object.');
  }

  const rating = input.rating;
  if (
    typeof rating !== 'number' ||
    !Number.isInteger(rating) ||
    rating < REVIEW_RULES.minRating ||
    rating > REVIEW_RULES.maxRating
  ) {
    return invalid('The rating must be an integer between 1 and 5.', { field: 'rating' });
  }

  const title = readText(input, 'title', REVIEW_RULES.minTitle, REVIEW_RULES.maxTitle);
  if (title instanceof ReviewContentError) return title;

  const body = readText(input, 'body', REVIEW_RULES.minBody, REVIEW_RULES.maxBody);
  if (body instanceof ReviewContentError) return body;

  const authorName = readText(input, 'authorName', REVIEW_RULES.minName, REVIEW_RULES.maxName);
  if (authorName instanceof ReviewContentError) return authorName;

  const authorEmail = readOptionalEmail(input);
  if (authorEmail instanceof ReviewContentError) return authorEmail;

  if (input.consent !== true) {
    return invalid('The consent field is required.', { field: 'consent' });
  }

  let website: string | null = null;
  if (input.website !== undefined && input.website !== null) {
    if (typeof input.website !== 'string') {
      return invalid('The website field is not valid.', { field: 'website' });
    }
    website = input.website.trim();
  }

  const elapsedMs = input.elapsedMs;
  if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
    return invalid('The elapsedMs field is not valid.', { field: 'elapsedMs' });
  }

  return {
    rating,
    title,
    body,
    authorName,
    authorEmail,
    consent: true,
    website: website === null || website.length === 0 ? null : website,
    elapsedMs,
  };
}

/** True when the hidden honeypot field was filled: discard silently. */
export function isHoneypot(input: unknown): boolean {
  if (!isRecord(input)) return false;
  const value = input.website;
  if (value === undefined || value === null) return false;
  if (typeof value !== 'string') return true;
  return value.trim().length > 0;
}

/**
 * True when the form was submitted too fast (or the timing signal is missing).
 * This is a deterrent, not proof; moderation remains the real safety net.
 */
export function isTooFast(input: unknown): boolean {
  if (!isRecord(input)) return true;
  const value = input.elapsedMs;
  if (typeof value !== 'number' || !Number.isFinite(value)) return true;
  return value < REVIEW_RULES.minElapsedMs || value > REVIEW_RULES.maxElapsedMs;
}

/**
 * Builds the approved-review summary from rating counts (the `groupBy` shape
 * used by the PDP loader): one-decimal average and 5..1 breakdown. Unknown
 * ratings and negative counts are ignored so a malformed row cannot corrupt
 * the public average.
 */
export function buildReviewSummaryFromCounts(
  counts: ReadonlyArray<{ rating: number; count: number }>,
): ReviewSummary {
  const byRating = new Map<number, number>();
  for (const entry of counts) {
    if (!Number.isInteger(entry.rating) || entry.rating < 1 || entry.rating > 5) continue;
    if (!Number.isFinite(entry.count) || entry.count <= 0) continue;
    byRating.set(entry.rating, (byRating.get(entry.rating) ?? 0) + entry.count);
  }
  const distribution = [5, 4, 3, 2, 1].map((stars) => ({
    stars: stars as 5 | 4 | 3 | 2 | 1,
    count: byRating.get(stars) ?? 0,
  }));
  const count = distribution.reduce((sum, entry) => sum + entry.count, 0);
  if (count === 0) {
    return { average: null, count: 0, distribution };
  }
  const total = distribution.reduce((sum, entry) => sum + entry.stars * entry.count, 0);
  return {
    average: Math.round((total / count) * 10) / 10,
    count,
    distribution,
  };
}

/** Builds the approved-review summary from individual rows. */
export function buildReviewSummary(
  rows: ReadonlyArray<{ rating: number }>,
): ReviewSummary {
  const counts = new Map<number, number>();
  for (const row of rows) {
    counts.set(row.rating, (counts.get(row.rating) ?? 0) + 1);
  }
  return buildReviewSummaryFromCounts(
    [...counts.entries()].map(([rating, count]) => ({ rating, count })),
  );
}

/** Denormalized rating aggregate stored on `products` (DD-CAT-03 section 4). */
export type ProductRatingAggregate = {
  ratingAverage: number | null;
  ratingCount: number;
};

/** Minimal persistence shape so the helper also runs inside a transaction. */
export type ReviewRatingRepository = Pick<PrismaClient, 'review' | 'product'>;

/**
 * DD-CAT-03 section 4: recomputes `products.ratingAverage` / `ratingCount` from
 * the APPROVED reviews only and persists them. Called after approving,
 * rejecting or deleting a review so the card aggregate never drifts from the
 * review table. Unknown or missing products are left untouched.
 */
export async function recalculateProductRating(
  prisma: ReviewRatingRepository,
  productId: string,
): Promise<ProductRatingAggregate> {
  const grouped = await prisma.review.groupBy({
    by: ['rating'],
    where: { productId, status: 'APPROVED' },
    _count: { _all: true },
  });
  const summary = buildReviewSummaryFromCounts(
    grouped.map((entry) => ({ rating: entry.rating, count: entry._count._all })),
  );
  await prisma.product.update({
    where: { id: productId },
    data: {
      ratingAverage: summary.average,
      ratingCount: summary.count,
    },
  });
  return { ratingAverage: summary.average, ratingCount: summary.count };
}

export type PublicReviewRow = {
  id: string;
  productId: string;
  rating: number;
  title: string;
  body: string;
  authorName: string;
  verifiedPurchase: boolean;
  createdAt: Date;
};

/**
 * Maps a review row to the public DTO. `authorEmail`, `moderatedBy` and any
 * other private field are deliberately absent from the output.
 */
export function toPublicReviewDto(row: PublicReviewRow): PublicReviewDto {
  return {
    id: row.id,
    productId: row.productId,
    rating: row.rating,
    title: row.title,
    body: row.body,
    authorName: row.authorName,
    verifiedPurchase: row.verifiedPurchase,
    createdAt: row.createdAt.toISOString().slice(0, 10),
  };
}

export type AdminReviewRow = PublicReviewRow & {
  authorEmail: string | null;
  status: ReviewStatusValue;
  consentVersion: string;
  consentAt: Date;
  moderatedAt: Date | null;
  product: {
    id: string;
    slug: string;
    name: string;
    deletedAt: Date | null;
  };
};

/** Admin DTO: the only place the author email is exposed (authenticated only). */
export function toAdminReviewDto(row: AdminReviewRow): AdminReviewDto {
  return {
    id: row.id,
    product: {
      id: row.product.id,
      slug: row.product.slug,
      name: row.product.name,
      deletedAt: row.product.deletedAt === null ? null : row.product.deletedAt.toISOString(),
    },
    rating: row.rating,
    title: row.title,
    body: row.body,
    authorName: row.authorName,
    authorEmail: row.authorEmail,
    verifiedPurchase: row.verifiedPurchase,
    status: row.status,
    consentVersion: row.consentVersion,
    consentAt: row.consentAt.toISOString(),
    moderatedAt: row.moderatedAt === null ? null : row.moderatedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** Parses a moderation status; `null` means the value is not a valid status. */
export function parseReviewStatus(value: unknown): ReviewStatusValue | null {
  if (value === 'PENDING' || value === 'APPROVED' || value === 'REJECTED') return value;
  return null;
}

/** Rate-limit key: same pattern as `buildApiKey`, scoped to reviews. */
export function buildReviewKey(ipHash: string): string {
  return `review:${ipHash}`;
}

// --- Admin list query ------------------------------------------------------

export type ReviewListStatus = ReviewStatusValue | 'all';

export type ReviewCursor = { createdAt: Date; id: string };

export type ReviewListQuery = {
  limit: number;
  cursor: ReviewCursor | null;
  status: ReviewListStatus;
  productId: string | null;
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return REVIEW_RULES.listDefaultLimit;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > REVIEW_RULES.listMaxLimit) {
    throw new ApiError(
      400,
      'INVALID_REQUEST',
      `The limit must be between 1 and ${REVIEW_RULES.listMaxLimit}.`,
    );
  }
  return parsed;
}

function parseStatus(value: string | null): ReviewListStatus {
  if (value === null || value.trim().length === 0) return 'PENDING';
  const normalized = value.trim().toUpperCase();
  if (normalized === 'ALL') return 'all';
  const status = parseReviewStatus(normalized);
  if (status === null) {
    throw new ApiError(422, 'INVALID_REVIEW_STATUS', 'The status filter is not valid.');
  }
  return status;
}

function parseProductId(value: string | null): string | null {
  if (value === null || value.trim().length === 0) return null;
  const trimmed = value.trim();
  if (!UUID_PATTERN.test(trimmed)) {
    throw new ApiError(422, 'INVALID_REQUEST', 'The productId must be a UUID.');
  }
  return trimmed;
}

/** Encodes the cursor as base64url so the wire value stays an opaque token. */
export function encodeReviewCursor(cursor: ReviewCursor): string {
  const payload = `${cursor.createdAt.getTime()}.${cursor.id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeReviewCursor(value: string | null): ReviewCursor | null {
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

export function parseReviewListQuery(searchParams: URLSearchParams): ReviewListQuery {
  return {
    limit: parseLimit(searchParams.get('limit')),
    cursor: decodeReviewCursor(searchParams.get('cursor')),
    status: parseStatus(searchParams.get('status')),
    productId: parseProductId(searchParams.get('productId')),
  };
}