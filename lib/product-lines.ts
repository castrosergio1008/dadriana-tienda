// DD-PROD-LINE-01 §4.5: product-line domain rules, validation and projections.
//
// Pure validation/mapping plus the brand resolver used by the admin routes.
// No route plumbing or storage access here: handlers add auth, transactions and
// audit on top. Everything in this module is server-only.

import 'server-only';

import type { Prisma } from '@prisma/client';

import type { ProductLineDto, ProductLinePublicDto } from './admin-api';
import { ApiError } from './admin-errors';
import { PRODUCT_RULES, proposeSlug, UUID_PATTERN } from './product-catalog';
import {
  decodeProductCursor,
  type ProductCursor,
} from './product-pagination';

export const PRODUCT_LINE_RULES = {
  /** DD-PROD-LINE-01 §4.5: lower-case kebab slug used by `/lineas/[slug]`. */
  slugPattern: /^[a-z0-9-]{1,140}$/,
  maxSlugLength: PRODUCT_RULES.maxLineSlugLength,
  maxNameLength: PRODUCT_RULES.maxLineNameLength,
  maxDescriptionLength: PRODUCT_RULES.maxLongTextLength,
  maxBannerAltLength: PRODUCT_RULES.maxLineBannerAltLength,
  maxSeoTitleLength: PRODUCT_RULES.maxSeoTitleLength,
  maxSeoDescriptionLength: PRODUCT_RULES.maxSeoDescriptionLength,
  /** Matches the PostgreSQL INTEGER column without risking overflow. */
  maxPosition: 2_147_483_647,
  maxQ: 200,
} as const;

export type ProductLinePayload = {
  slug?: string;
  name: string;
  description?: string | null;
  bannerMediaId?: string | null;
  mobileBannerMediaId?: string | null;
  bannerAlt?: string | null;
  isActive?: boolean;
  position?: number;
  seoTitle?: string | null;
  seoDescription?: string | null;
  brandId?: string | null;
};

export type ProductLinePatchPayload = Partial<Omit<ProductLinePayload, 'name'>> & {
  name?: string;
};

export type ProductLineListStatus = 'all' | 'active' | 'inactive';

export type ProductLineListQuery = {
  limit: number;
  cursor: ProductCursor | null;
  status: ProductLineListStatus;
  q: string | null;
};

export type ProductLineBannerRow = {
  url: string;
  width: number;
  height: number;
};

/** Minimal persistence shape required by the line DTO projections. */
export type ProductLineRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  bannerMediaId: string | null;
  mobileBannerMediaId: string | null;
  bannerAlt: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  brandId: string;
  isActive: boolean;
  position: number;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date | null;
  /** Resolved `Media` banner (never exposes `storageKey`). */
  banner?: ProductLineBannerRow | null;
  /** Resolved mobile banner variant for responsive line hero. */
  mobileBanner?: ProductLineBannerRow | null;
  /** Live product count, computed by a single grouped aggregation per page. */
  productCount?: number;
};

type UnknownRecord = { readonly [key: string]: unknown };

const LINE_LIST_STATUSES: readonly ProductLineListStatus[] = ['all', 'active', 'inactive'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidLine(message: string, details?: unknown): ApiError {
  return new ApiError(422, 'INVALID_LINE', message, details);
}

function readRequiredText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | ApiError {
  const value = record[field];
  if (typeof value !== 'string') {
    return invalidLine(`The ${field} field is required.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return invalidLine(`The ${field} field is required.`, { field });
  }
  if (trimmed.length > maxLength) {
    return invalidLine(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readOptionalText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | null | ApiError {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    return invalidLine(`The ${field} field is not valid.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) {
    return invalidLine(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readOptionalUuid(
  record: UnknownRecord,
  field: string,
): string | null | ApiError {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    return invalidLine(`The ${field} is not valid.`, { field });
  }
  return value;
}

function readBoolean(
  record: UnknownRecord,
  field: string,
): boolean | ApiError {
  const value = record[field];
  if (typeof value !== 'boolean') {
    return invalidLine(`The ${field} field must be a boolean.`, { field });
  }
  return value;
}

function readPosition(record: UnknownRecord): number | ApiError {
  const value = record.position;
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > PRODUCT_LINE_RULES.maxPosition
  ) {
    return invalidLine('The position field is not valid.', { field: 'position' });
  }
  return value;
}

function readSlug(record: UnknownRecord): string | ApiError | undefined {
  if (record.slug === undefined) return undefined;
  if (typeof record.slug !== 'string') {
    return invalidLine('The slug is not valid.', { field: 'slug' });
  }
  const trimmed = record.slug.trim();
  if (!PRODUCT_LINE_RULES.slugPattern.test(trimmed)) {
    return invalidLine('The slug is not valid.', { field: 'slug' });
  }
  return trimmed;
}

/** Validates a complete line creation payload. */
export function parseProductLinePayload(
  input: unknown,
): ProductLinePayload | ApiError {
  if (!isRecord(input)) {
    return invalidLine('The product line payload must be an object.');
  }

  const name = readRequiredText(input, 'name', PRODUCT_LINE_RULES.maxNameLength);
  if (name instanceof ApiError) return name;

  const explicitSlug = readSlug(input);
  if (explicitSlug instanceof ApiError) return explicitSlug;
  const slug = explicitSlug ?? proposeSlug(name);
  if (!PRODUCT_LINE_RULES.slugPattern.test(slug)) {
    return invalidLine('The slug is not valid.', { field: 'slug' });
  }

  const brandId = readOptionalUuid(input, 'brandId');
  if (brandId instanceof ApiError) return brandId;
  const bannerMediaId = readOptionalUuid(input, 'bannerMediaId');
  if (bannerMediaId instanceof ApiError) return bannerMediaId;
  const mobileBannerMediaId = readOptionalUuid(input, 'mobileBannerMediaId');
  if (mobileBannerMediaId instanceof ApiError) return mobileBannerMediaId;

  const description = readOptionalText(
    input,
    'description',
    PRODUCT_LINE_RULES.maxDescriptionLength,
  );
  if (description instanceof ApiError) return description;
  const bannerAlt = readOptionalText(
    input,
    'bannerAlt',
    PRODUCT_LINE_RULES.maxBannerAltLength,
  );
  if (bannerAlt instanceof ApiError) return bannerAlt;
  const seoTitle = readOptionalText(
    input,
    'seoTitle',
    PRODUCT_LINE_RULES.maxSeoTitleLength,
  );
  if (seoTitle instanceof ApiError) return seoTitle;
  const seoDescription = readOptionalText(
    input,
    'seoDescription',
    PRODUCT_LINE_RULES.maxSeoDescriptionLength,
  );
  if (seoDescription instanceof ApiError) return seoDescription;

  let isActive = true;
  if (input.isActive !== undefined) {
    const parsed = readBoolean(input, 'isActive');
    if (parsed instanceof ApiError) return parsed;
    isActive = parsed;
  }
  let position = 0;
  if (input.position !== undefined) {
    const parsed = readPosition(input);
    if (parsed instanceof ApiError) return parsed;
    position = parsed;
  }

  return {
    slug,
    name,
    description,
    bannerMediaId,
    mobileBannerMediaId,
    bannerAlt,
    isActive,
    position,
    seoTitle,
    seoDescription,
    ...(input.brandId !== undefined ? { brandId } : {}),
  };
}

/** Validates a PATCH payload: only present fields are validated and returned. */
export function parseProductLinePatchPayload(
  input: unknown,
): ProductLinePatchPayload | ApiError {
  if (!isRecord(input)) {
    return invalidLine('The product line payload must be an object.');
  }

  const result: ProductLinePatchPayload = {};
  if (input.name !== undefined) {
    const name = readRequiredText(input, 'name', PRODUCT_LINE_RULES.maxNameLength);
    if (name instanceof ApiError) return name;
    result.name = name;
  }
  if (input.slug !== undefined) {
    const slug = readSlug(input);
    if (slug instanceof ApiError) return slug;
    result.slug = slug;
  }
  if (input.brandId !== undefined) {
    const brandId = readOptionalUuid(input, 'brandId');
    if (brandId instanceof ApiError) return brandId;
    result.brandId = brandId;
  }
  if (input.bannerMediaId !== undefined) {
    const bannerMediaId = readOptionalUuid(input, 'bannerMediaId');
    if (bannerMediaId instanceof ApiError) return bannerMediaId;
    result.bannerMediaId = bannerMediaId;
  }
  if (input.mobileBannerMediaId !== undefined) {
    const mobileBannerMediaId = readOptionalUuid(input, 'mobileBannerMediaId');
    if (mobileBannerMediaId instanceof ApiError) return mobileBannerMediaId;
    result.mobileBannerMediaId = mobileBannerMediaId;
  }
  if (input.description !== undefined) {
    const description = readOptionalText(
      input,
      'description',
      PRODUCT_LINE_RULES.maxDescriptionLength,
    );
    if (description instanceof ApiError) return description;
    result.description = description;
  }
  if (input.bannerAlt !== undefined) {
    const bannerAlt = readOptionalText(
      input,
      'bannerAlt',
      PRODUCT_LINE_RULES.maxBannerAltLength,
    );
    if (bannerAlt instanceof ApiError) return bannerAlt;
    result.bannerAlt = bannerAlt;
  }
  if (input.seoTitle !== undefined) {
    const seoTitle = readOptionalText(
      input,
      'seoTitle',
      PRODUCT_LINE_RULES.maxSeoTitleLength,
    );
    if (seoTitle instanceof ApiError) return seoTitle;
    result.seoTitle = seoTitle;
  }
  if (input.seoDescription !== undefined) {
    const seoDescription = readOptionalText(
      input,
      'seoDescription',
      PRODUCT_LINE_RULES.maxSeoDescriptionLength,
    );
    if (seoDescription instanceof ApiError) return seoDescription;
    result.seoDescription = seoDescription;
  }
  if (input.isActive !== undefined) {
    const isActive = readBoolean(input, 'isActive');
    if (isActive instanceof ApiError) return isActive;
    result.isActive = isActive;
  }
  if (input.position !== undefined) {
    const position = readPosition(input);
    if (position instanceof ApiError) return position;
    result.position = position;
  }

  return result;
}

/**
 * DD-PROD-LINE-01 §4.5: `brandId` omitted means the single live brand; never
 * guess when zero or multiple live brands exist.
 */
export async function resolveLineBrand(
  tx: Prisma.TransactionClient,
  brandId?: string | null,
): Promise<{ id: string; name: string }> {
  if (brandId !== undefined && brandId !== null) {
    const brand = await tx.brand.findFirst({
      where: { id: brandId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (brand === null) {
      throw new ApiError(404, 'BRAND_NOT_FOUND', 'The brand was not found.');
    }
    return brand;
  }
  const liveBrands = await tx.brand.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true },
    take: 2,
  });
  if (liveBrands.length === 1) return liveBrands[0] as { id: string; name: string };
  if (liveBrands.length === 0) {
    throw new ApiError(404, 'BRAND_NOT_FOUND', 'No live brand was found.');
  }
  throw invalidLine('brandId is required when multiple live brands exist.', {
    field: 'brandId',
  });
}

/**
 * DD-PROD-LINE-01 §4.5: validates a product's `lineId` inside the same
 * transaction as `resolveBrand`. A line of another brand is a 409 mismatch so
 * the operator can distinguish a brand error from a typo (404).
 */
export async function resolveProductLineForProduct(
  tx: Prisma.TransactionClient,
  lineId: string,
  brandId: string,
): Promise<string> {
  const line = await tx.productLine.findFirst({
    where: { id: lineId, deletedAt: null, isActive: true, brandId },
    select: { id: true },
  });
  if (line !== null) return line.id;
  const otherBrand = await tx.productLine.findFirst({
    where: { id: lineId, deletedAt: null, brandId: { not: brandId } },
    select: { id: true },
  });
  if (otherBrand !== null) {
    throw new ApiError(
      409,
      'LINE_BRAND_MISMATCH',
      'The line belongs to a different brand.',
    );
  }
  throw new ApiError(404, 'LINE_NOT_FOUND', 'The line was not found.');
}

/** Public allowlist: never exposes `deletedAt`, `storageKey`, `brandId` or audit fields. */
export function toProductLinePublicDto(row: ProductLineRow): ProductLinePublicDto {
  const banner =
    row.bannerMediaId !== null && row.banner !== undefined && row.banner !== null
      ? {
          url: row.banner.url,
          alt: row.bannerAlt ?? row.name,
          mediaId: row.bannerMediaId,
          width: row.banner.width,
          height: row.banner.height,
        }
      : null;
  const mobileBanner =
    row.mobileBannerMediaId !== null &&
    row.mobileBanner !== undefined &&
    row.mobileBanner !== null
      ? {
          url: row.mobileBanner.url,
          alt: row.bannerAlt ?? row.name,
          mediaId: row.mobileBannerMediaId,
          width: row.mobileBanner.width,
          height: row.mobileBanner.height,
        }
      : null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    banner,
    mobileBanner,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
  };
}

/** Admin projection adds the operational fields over the public allowlist. */
export function toProductLineDto(row: ProductLineRow): ProductLineDto {
  return {
    ...toProductLinePublicDto(row),
    brandId: row.brandId,
    isActive: row.isActive,
    position: row.position,
    productCount: row.productCount ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Content snapshot stored in `AdminAudit.before`/`after` (no storage keys). */
export function toLineAuditSnapshot(row: ProductLineRow): Record<string, unknown> {
  return {
    id: row.id,
    brandId: row.brandId,
    slug: row.slug,
    name: row.name,
    description: row.description,
    bannerMediaId: row.bannerMediaId,
    mobileBannerMediaId: row.mobileBannerMediaId,
    bannerAlt: row.bannerAlt,
    isActive: row.isActive,
    position: row.position,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function parseLineLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return 50;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new ApiError(400, 'INVALID_REQUEST', 'The limit must be between 1 and 100.');
  }
  return parsed;
}

function parseLineStatus(value: string | null): ProductLineListStatus {
  if (value === null || value.trim().length === 0) return 'all';
  const normalized = value.trim().toLowerCase();
  if ((LINE_LIST_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as ProductLineListStatus;
  }
  throw new ApiError(400, 'INVALID_REQUEST', 'The status filter is not valid.');
}

function parseLineQ(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, PRODUCT_LINE_RULES.maxQ) : null;
}

/** Cursor `(created_at, id)` + `status`/`q` filters for the line admin list. */
export function parseLineListQuery(searchParams: URLSearchParams): ProductLineListQuery {
  return {
    limit: parseLineLimit(searchParams.get('limit')),
    cursor: decodeProductCursor(searchParams.get('cursor')),
    status: parseLineStatus(searchParams.get('status')),
    q: parseLineQ(searchParams.get('q')),
  };
}
