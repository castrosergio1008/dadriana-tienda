// DD-PROD-LINE-01 §4.5: unified public catalog filter contract.
//
// Pure query parsing plus the single published-catalog page loader. Filters are
// AND-ed across parameters and OR-ed within a repeated parameter. Prices are
// `priceCents` (COP minor units, IVA incluido, C-02) and never `priceLabel`.

import 'server-only';

import type { Prisma, PrismaClient } from '@prisma/client';

import type { ProductLineRefDto } from './admin-api';
import type { CatalogCard } from './product-catalog';
import { ApiError } from './admin-errors';
import {
  SKIN_TYPE_VALUES,
  USAGE_TYPE_VALUES,
  type SkinTypeValue,
  type UsageTypeValue,
} from './admin-api';
import { PRODUCT_LINE_RULES } from './product-lines';
import { UUID_PATTERN } from './product-catalog';

export type CatalogSort = 'newest' | 'price_asc' | 'price_desc';

export type CatalogCursor = {
  createdAt: Date;
  id: string;
  /** Only set for price-sorted cursors (`price_asc` / `price_desc`). */
  priceCents: bigint | null;
};

export type CatalogFilterQuery = {
  line: string | null;
  usage: UsageTypeValue[];
  skin: SkinTypeValue[];
  minPriceCents: bigint | null;
  maxPriceCents: bigint | null;
  available: boolean;
  q: string | null;
  sort: CatalogSort;
  limit: number;
  cursor: CatalogCursor | null;
};

export type CatalogPageItem = CatalogCard & {
  createdAt: string;
};

export type CatalogPage = {
  items: CatalogPageItem[];
  nextCursor: string | null;
};

export type CatalogPageReader = Pick<PrismaClient, 'product' | 'productLine'>;

const MAX_PRICE_CENTS = 100_000_000_000n;
const CATALOG_SORTS: readonly CatalogSort[] = ['newest', 'price_asc', 'price_desc'];

function invalidRequest(message: string): ApiError {
  return new ApiError(400, 'INVALID_REQUEST', message);
}

/** Single-valued parameters are not silently collapsed when repeated. */
function readSingle(params: URLSearchParams, key: string): string | null {
  const values = params.getAll(key);
  if (values.length > 1) {
    throw invalidRequest(`The ${key} parameter cannot be repeated.`);
  }
  return values[0] ?? null;
}

function readLine(value: string | null): string | null {
  if (value === null || value.trim().length === 0) return null;
  const slug = value.trim();
  if (!PRODUCT_LINE_RULES.slugPattern.test(slug)) {
    throw invalidRequest('The line slug is not valid.');
  }
  return slug;
}

function readEnumList<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: readonly T[],
): T[] {
  const seen = new Set<string>();
  const values: T[] = [];
  for (const raw of params.getAll(key)) {
    const value = raw.trim();
    if (!(allowed as readonly string[]).includes(value)) {
      throw invalidRequest(`The ${key} filter contains an invalid value.`);
    }
    if (seen.has(value)) continue;
    seen.add(value);
    values.push(value as T);
  }
  return values;
}

function readPriceCents(value: string | null, key: string): bigint | null {
  if (value === null || value.trim().length === 0) return null;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw invalidRequest(`The ${key} parameter must be a non-negative integer.`);
  }
  let parsed: bigint;
  try {
    parsed = BigInt(trimmed);
  } catch {
    throw invalidRequest(`The ${key} parameter is not valid.`);
  }
  if (parsed > MAX_PRICE_CENTS) {
    throw invalidRequest(`The ${key} parameter is out of range.`);
  }
  return parsed;
}

function readLimit(value: string | null): number {
  if (value === null || value.trim().length === 0) return 50;
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw invalidRequest('The limit must be a positive integer.');
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw invalidRequest('The limit must be between 1 and 100.');
  }
  return parsed;
}

function readSort(value: string | null): CatalogSort {
  if (value === null || value.trim().length === 0) return 'newest';
  const normalized = value.trim();
  if ((CATALOG_SORTS as readonly string[]).includes(normalized)) {
    return normalized as CatalogSort;
  }
  throw invalidRequest('The sort parameter is not valid.');
}

function decodeCursor(value: string | null, sort: CatalogSort): CatalogCursor | null {
  if (value === null || value.trim().length === 0) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(value.trim(), 'base64url').toString('utf8');
  } catch {
    throw invalidRequest('The cursor is not valid.');
  }
  const parts = decoded.split('.');
  const expectedParts = sort === 'newest' ? 2 : 3;
  if (parts.length !== expectedParts) {
    throw invalidRequest('The cursor is not valid.');
  }
  const priceText = sort === 'newest' ? null : (parts[0] as string);
  const millisText = sort === 'newest' ? (parts[0] as string) : (parts[1] as string);
  const id = sort === 'newest' ? (parts[1] as string) : (parts[2] as string);
  if (!/^\d+$/.test(millisText) || !UUID_PATTERN.test(id)) {
    throw invalidRequest('The cursor is not valid.');
  }
  let priceCents: bigint | null = null;
  if (priceText !== null) {
    if (priceText === 'null') {
      priceCents = null;
    } else if (/^\d+$/.test(priceText)) {
      try {
        priceCents = BigInt(priceText);
      } catch {
        throw invalidRequest('The cursor is not valid.');
      }
      if (priceCents > MAX_PRICE_CENTS) throw invalidRequest('The cursor is not valid.');
    } else {
      throw invalidRequest('The cursor is not valid.');
    }
  }
  const createdAt = new Date(Number.parseInt(millisText, 10));
  if (Number.isNaN(createdAt.getTime())) {
    throw invalidRequest('The cursor is not valid.');
  }
  return { createdAt, id, priceCents };
}

/** Encodes an opaque `(priceCents, createdAt, id)` or `(createdAt, id)` cursor. */
export function encodeCatalogCursor(
  cursor: CatalogCursor,
  sort: CatalogSort,
): string {
  const price = cursor.priceCents === null ? 'null' : cursor.priceCents.toString();
  const payload = sort === 'newest'
    ? `${cursor.createdAt.getTime()}.${cursor.id}`
    : `${price}.${cursor.createdAt.getTime()}.${cursor.id}`;
  return Buffer.from(payload, 'utf8').toString('base64url');
}

/** Parses and validates every documented public catalog filter. */
export function parseCatalogFilters(searchParams: URLSearchParams): CatalogFilterQuery {
  const line = readLine(readSingle(searchParams, 'line'));
  const usage = readEnumList(searchParams, 'usage', USAGE_TYPE_VALUES);
  const skin = readEnumList(searchParams, 'skin', SKIN_TYPE_VALUES);

  const minPriceCents = readPriceCents(readSingle(searchParams, 'minPriceCents'), 'minPriceCents');
  const maxPriceCents = readPriceCents(readSingle(searchParams, 'maxPriceCents'), 'maxPriceCents');
  if (minPriceCents !== null && maxPriceCents !== null && minPriceCents > maxPriceCents) {
    throw invalidRequest('minPriceCents cannot be greater than maxPriceCents.');
  }

  const available = readSingle(searchParams, 'available')?.trim() === 'true';
  const qRaw = readSingle(searchParams, 'q');
  const q = qRaw === null || qRaw.trim().length === 0 ? null : qRaw.trim().slice(0, 200);
  const sort = readSort(readSingle(searchParams, 'sort'));
  const limit = readLimit(readSingle(searchParams, 'limit'));
  const cursor = decodeCursor(readSingle(searchParams, 'cursor'), sort);

  return {
    line,
    usage,
    skin,
    minPriceCents,
    maxPriceCents,
    available,
    q,
    sort,
    limit,
    cursor,
  };
}

function tiebreakerFilter(cursor: CatalogCursor): Prisma.ProductWhereInput {
  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] },
    ],
  };
}

function cursorFilter(
  cursor: CatalogCursor,
  sort: CatalogSort,
): Prisma.ProductWhereInput {
  if (sort === 'newest') return tiebreakerFilter(cursor);
  const compare = sort === 'price_asc' ? 'gt' : 'lt';
  // Null-price rows form one contiguous end of the price ordering: last for
  // `price_asc`, first for `price_desc`. A null cursor therefore never crosses
  // back into priced rows.
  if (cursor.priceCents === null) {
    return { AND: [{ priceCents: null }, tiebreakerFilter(cursor)] };
  }
  return {
    OR: [
      { priceCents: { [compare]: cursor.priceCents } },
      { AND: [{ priceCents: cursor.priceCents }, tiebreakerFilter(cursor)] },
      // `price_asc` reaches null-price rows only after all priced rows.
      ...(sort === 'price_asc' ? [{ priceCents: null }] : []),
    ],
  };
}

function orderBy(sort: CatalogSort): Prisma.ProductOrderByWithRelationInput[] {
  if (sort === 'price_asc') {
    return [
      { priceCents: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'desc' },
      { id: 'desc' },
    ];
  }
  if (sort === 'price_desc') {
    return [
      { priceCents: { sort: 'desc', nulls: 'first' } },
      { createdAt: 'desc' },
      { id: 'desc' },
    ];
  }
  return [{ createdAt: 'desc' }, { id: 'desc' }];
}

const CATALOG_PRODUCT_SELECT = {
  id: true,
  slug: true,
  name: true,
  brand: true,
  brandRef: { select: { name: true } },
  available: true,
  priceLabel: true,
  priceCents: true,
  shortDescription: true,
  benefits: true,
  size: true,
  skinTypes: true,
  ratingAverage: true,
  ratingCount: true,
  compareAtPrice: true,
  stockCount: true,
  publishedAt: true,
  createdAt: true,
  lineId: true,
  line: { select: { id: true, slug: true, name: true } },
} satisfies Prisma.ProductSelect;

type CatalogRow = Prisma.ProductGetPayload<{ select: typeof CATALOG_PRODUCT_SELECT }>;

function toCatalogPageItem(row: CatalogRow): CatalogPageItem {
  const brandName = row.brandRef?.name ?? row.brand;
  const line: ProductLineRefDto | null = row.line;
  return {
    slug: row.slug,
    name: row.name,
    brand: brandName,
    ...(row.brandRef?.name === undefined ? {} : { brandName }),
    available: row.available,
    priceLabel: row.priceLabel,
    priceCents: row.priceCents,
    shortDescription: row.shortDescription,
    benefits: row.benefits,
    size: row.size,
    skinTypes: row.skinTypes,
    ratingAverage: row.ratingAverage,
    ratingCount: row.ratingCount,
    compareAtPrice: row.compareAtPrice,
    stockCount: row.stockCount,
    publishedAt: row.publishedAt,
    lineId: row.lineId,
    line,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Loads one published catalog page with every filter combined with AND. An
 * unknown line slug returns an empty page (the `/lineas/[slug]` landing resolves
 * the slug and returns 404 in Fase 2). Banner/line resolution is bounded by the
 * page size: no N+1 per product.
 */
export async function loadCatalogPage(
  prisma: CatalogPageReader,
  searchParams: URLSearchParams,
): Promise<CatalogPage> {
  const filters = parseCatalogFilters(searchParams);
  const and: Prisma.ProductWhereInput[] = [];
  if (filters.q !== null) {
    and.push({
      OR: [
        { name: { contains: filters.q, mode: 'insensitive' } },
        { brand: { contains: filters.q, mode: 'insensitive' } },
        { slug: { contains: filters.q, mode: 'insensitive' } },
      ],
    });
  }
  if (filters.cursor !== null) {
    and.push(cursorFilter(filters.cursor, filters.sort));
  }

  // Resolve the slug once to return an empty page on an unknown line without
  // touching the products table, and to filter by `lineId` (products_lineId_idx).
  let lineId: string | null = null;
  if (filters.line !== null) {
    const line = await prisma.productLine.findFirst({
      where: { slug: filters.line, deletedAt: null, isActive: true },
      select: { id: true },
    });
    if (line === null) return { items: [], nextCursor: null };
    lineId = line.id;
  }

  const where: Prisma.ProductWhereInput = {
    published: true,
    deletedAt: null,
    ...(lineId === null ? {} : { lineId }),
    ...(filters.usage.length === 0 ? {} : { usageTypes: { hasSome: filters.usage } }),
    ...(filters.skin.length === 0 ? {} : { skinTypes: { hasSome: filters.skin } }),
    ...(filters.minPriceCents === null && filters.maxPriceCents === null
      ? {}
      : {
          priceCents: {
            ...(filters.minPriceCents === null ? {} : { gte: filters.minPriceCents }),
            ...(filters.maxPriceCents === null ? {} : { lte: filters.maxPriceCents }),
          },
        }),
    ...(filters.available ? { available: true } : {}),
    ...(and.length === 0 ? {} : { AND: and }),
  };

  const rows = await prisma.product.findMany({
    where,
    orderBy: orderBy(filters.sort),
    take: filters.limit + 1,
    select: CATALOG_PRODUCT_SELECT,
  });

  const hasMore = rows.length > filters.limit;
  const pageRows = hasMore ? rows.slice(0, filters.limit) : rows;
  const lastRow = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && lastRow !== undefined
      ? encodeCatalogCursor(
          {
            createdAt: lastRow.createdAt,
            id: lastRow.id,
            priceCents: filters.sort === 'newest' ? null : lastRow.priceCents,
          },
          filters.sort,
        )
      : null;

  return {
    items: pageRows.map(toCatalogPageItem),
    nextCursor,
  };
}
