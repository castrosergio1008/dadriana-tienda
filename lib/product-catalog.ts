// DD-CAT-01 section 4.3: product catalog domain rules.
//
// Pure validation/mapping plus the single published-catalog read used by the
// Home loader. No React, no route plumbing: handlers add auth, transactions and
// audit on top. Everything here is server-only.

import 'server-only';

import type { PrismaClient } from '@prisma/client';

import type {
  GalleryItemDto,
  ProductDto,
  SkinTypeValue,
  UsageTypeValue,
} from './admin-api';
import { SKIN_TYPE_VALUES, USAGE_TYPE_VALUES } from './admin-api';
import { ApiError, safeErrorType } from './admin-errors';
import { isMediaUuid } from './media-content';
import {
  buildReviewSummaryFromCounts,
  toPublicReviewDto,
} from './reviews';
import type { PublicReviewDto, ReviewSummary } from './review-contract';

export const PRODUCT_RULES = {
  slugPattern: /^[A-Za-z0-9_-]{1,180}$/,
  maxSlugLength: 180,
  maxNameLength: 200,
  maxBrandLength: 120,
  maxShortDescriptionLength: 400,
  maxPriceLabelLength: 60,
  maxSeoTitleLength: 200,
  maxSeoDescriptionLength: 400,
  // Long-form prose fields are unbounded in the database (TEXT) but bounded at
  // the API edge so a malformed request cannot force an arbitrarily large write.
  maxLongTextLength: 20000,
  maxGalleryItems: 64,
  maxAltLength: 255,
  // DD-CAT-02 product sheet fields.
  maxBenefits: 5,
  maxBenefitLength: 140,
  maxSizeLength: 40,
  maxInstructionsLength: 20000,
  maxPrecautionsLength: 20000,
  maxSkinTypes: 6,
  maxUsageTypes: 4,
} as const;

export type ProductContentErrorCode =
  | 'INVALID_PRODUCT'
  | 'INVALID_SLUG'
  | 'INVALID_GALLERY'
  | 'INVALID_MEDIA_ID';

export class ProductContentError extends Error {
  readonly status: number;

  readonly code: ProductContentErrorCode;

  readonly details?: unknown;

  constructor(
    status: number,
    code: ProductContentErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ProductContentError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type ProductPayload = {
  slug?: string;
  name: string;
  brand: string;
  shortDescription: string | null;
  description: string | null;
  instructions: string | null;
  precautions: string | null;
  benefits: string[];
  size: string | null;
  skinTypes: SkinTypeValue[];
  usageTypes: UsageTypeValue[];
  ingredients: string | null;
  priceLabel: string | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
};

export type ProductPatchPayload = Partial<Omit<ProductPayload, 'slug'>> & {
  slug?: string;
};

export type GalleryPayloadItem = { mediaId: string; alt: string | null };

export type GalleryPayload = { items: GalleryPayloadItem[] };

/**
 * Display card consumed by `ProductCard` (Home selections and the PDP
 * cross-sell). Optional fields are omitted, never invented.
 */
export type ProductCardData = {
  slug: string;
  name: string;
  brand?: string;
  image?: string;
  priceLabel?: string;
  availability: 'available' | 'out_of_stock';
};

export type CatalogCard = {
  slug: string;
  name: string;
  brand: string;
  available: boolean;
  priceLabel: string | null;
  /** Cover (position=1) resolved separately from the gallery batch read. */
  imageUrl?: string | null;
};

export type ResolvedSelection = {
  slug: string;
  name: string;
  brand: string;
  image?: string;
  availability: 'available' | 'out_of_stock';
  /** DD-CAT-02 S2: only present when `show_prices_in_home` is active. */
  priceLabel?: string;
};

export type ResolvedSelections = {
  masVendidos: ResolvedSelection[];
  masReferenciados: ResolvedSelection[];
};

export type GalleryRow = {
  mediaId: string;
  position: number;
  alt: string | null;
  media: {
    url: string;
    mimeType: string;
    width: number;
    height: number;
    bytes: number;
  };
};

export type ProductRow = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  shortDescription: string | null;
  description: string | null;
  instructions: string | null;
  precautions: string | null;
  benefits: string[];
  size: string | null;
  skinTypes: SkinTypeValue[];
  usageTypes: UsageTypeValue[];
  ingredients: string | null;
  priceLabel: string | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: Date;
  updatedAt: Date;
  gallery?: readonly GalleryRow[] | null;
};

type UnknownRecord = { readonly [key: string]: unknown };

// Local image paths are the only allowed selection images (same allowlist the
// Home parser uses); remote sources are blocked by the CSP.
const SAFE_LOCAL_IMAGE_PATH =
  /^\/(?!\/)(?!.*(?:\/\/|\.\.))[A-Za-z0-9._~!$&'()*+,;=:@\/-]+$/u;

/** Accepts only a safe local image path. */
export function parseLocalImagePath(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2000) {
    return null;
  }
  return SAFE_LOCAL_IMAGE_PATH.test(value) ? value : null;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Normalizes a slug candidate: trimmed and matching `^[A-Za-z0-9_-]{1,180}$`.
 * Uniqueness is checked separately, never assumed here.
 */
export function parseSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!PRODUCT_RULES.slugPattern.test(trimmed)) return null;
  return trimmed;
}

/**
 * Builds a deterministic kebab-case slug proposal from a product name:
 * accents and `ñ` are folded, runs of unsafe characters become one hyphen and
 * edge hyphens are trimmed. It does not guarantee uniqueness.
 */
export function proposeSlug(name: string): string {
  const folded = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const candidate = folded.slice(0, PRODUCT_RULES.maxSlugLength).replace(/-+$/g, '');
  return candidate.length > 0 ? candidate : 'producto';
}

function invalidProduct(message: string, details?: unknown): ProductContentError {
  return new ProductContentError(422, 'INVALID_PRODUCT', message, details);
}

function invalidSlug(message: string, details?: unknown): ProductContentError {
  return new ProductContentError(422, 'INVALID_SLUG', message, details);
}

/** Converts a domain error into the documented API envelope error. */
export function productApiError(error: ProductContentError): ApiError {
  return new ApiError(error.status, error.code, error.message, error.details);
}

function readRequiredText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | ProductContentError {
  const value = record[field];
  if (typeof value !== 'string') {
    return invalidProduct(`The ${field} field is required.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return invalidProduct(`The ${field} field is required.`, { field });
  }
  if (trimmed.length > maxLength) {
    return invalidProduct(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readOptionalText(
  record: UnknownRecord,
  field: string,
  maxLength: number,
): string | null | ProductContentError {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    return invalidProduct(`The ${field} field is not valid.`, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > maxLength) {
    return invalidProduct(`The ${field} field is too long.`, { field, maxLength });
  }
  return trimmed;
}

function readBoolean(
  record: UnknownRecord,
  field: string,
): boolean | ProductContentError {
  const value = record[field];
  if (typeof value !== 'boolean') {
    return invalidProduct(`The ${field} field must be a boolean.`, { field });
  }
  return value;
}

/**
 * Validates the ordered benefit bullets: 0..5 strings, each 1..140 characters,
 * trimmed and unique case-insensitively. `null`/absent means "no benefits".
 */
function readBenefits(record: UnknownRecord): string[] | ProductContentError {
  const value = record.benefits;
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    return invalidProduct('The benefits field must be an array.', { field: 'benefits' });
  }
  if (value.length > PRODUCT_RULES.maxBenefits) {
    return invalidProduct('The product has too many benefits.', {
      field: 'benefits',
      maxItems: PRODUCT_RULES.maxBenefits,
    });
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      return invalidProduct('Each benefit must be a string.', { field: 'benefits' });
    }
    const trimmed = item.trim();
    if (trimmed.length === 0) {
      return invalidProduct('Each benefit must not be empty.', { field: 'benefits' });
    }
    if (trimmed.length > PRODUCT_RULES.maxBenefitLength) {
      return invalidProduct('A benefit is too long.', {
        field: 'benefits',
        maxLength: PRODUCT_RULES.maxBenefitLength,
      });
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return invalidProduct('The benefits cannot contain duplicates.', { field: 'benefits' });
    }
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/** Validates a multi-select enum array (unique values, bounded size). */
function readEnumArray<T extends string>(
  record: UnknownRecord,
  field: string,
  allowed: readonly T[],
  maxItems: number,
): T[] | ProductContentError {
  const value = record[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    return invalidProduct(`The ${field} field must be an array.`, { field });
  }
  if (value.length > maxItems) {
    return invalidProduct(`The ${field} field has too many values.`, {
      field,
      maxItems,
    });
  }
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !(allowed as readonly string[]).includes(item)) {
      return invalidProduct(`The ${field} field contains an invalid value.`, { field });
    }
    if (seen.has(item)) {
      return invalidProduct(`The ${field} field cannot contain duplicates.`, { field });
    }
    seen.add(item);
    result.push(item as T);
  }
  return result;
}

function readSlugField(
  record: UnknownRecord,
): { slug?: string } | ProductContentError {
  if (record.slug === undefined) return {};
  const slug = parseSlug(record.slug);
  if (slug === null) {
    return invalidSlug('The slug is not valid.', { field: 'slug' });
  }
  return { slug };
}

/** Validates a complete creation payload. */
export function parseProductPayload(input: unknown): ProductPayload | ProductContentError {
  if (!isRecord(input)) {
    return invalidProduct('The product payload must be an object.');
  }

  const name = readRequiredText(input, 'name', PRODUCT_RULES.maxNameLength);
  if (name instanceof ProductContentError) return name;
  const brand = readRequiredText(input, 'brand', PRODUCT_RULES.maxBrandLength);
  if (brand instanceof ProductContentError) return brand;

  const shortDescription = readOptionalText(
    input,
    'shortDescription',
    PRODUCT_RULES.maxShortDescriptionLength,
  );
  if (shortDescription instanceof ProductContentError) return shortDescription;
  const description = readOptionalText(input, 'description', PRODUCT_RULES.maxLongTextLength);
  if (description instanceof ProductContentError) return description;
  const instructions = readOptionalText(
    input,
    'instructions',
    PRODUCT_RULES.maxInstructionsLength,
  );
  if (instructions instanceof ProductContentError) return instructions;
  const precautions = readOptionalText(
    input,
    'precautions',
    PRODUCT_RULES.maxPrecautionsLength,
  );
  if (precautions instanceof ProductContentError) return precautions;
  const benefits = readBenefits(input);
  if (benefits instanceof ProductContentError) return benefits;
  const size = readOptionalText(input, 'size', PRODUCT_RULES.maxSizeLength);
  if (size instanceof ProductContentError) return size;
  const skinTypes = readEnumArray(
    input,
    'skinTypes',
    SKIN_TYPE_VALUES,
    PRODUCT_RULES.maxSkinTypes,
  );
  if (skinTypes instanceof ProductContentError) return skinTypes;
  const usageTypes = readEnumArray(
    input,
    'usageTypes',
    USAGE_TYPE_VALUES,
    PRODUCT_RULES.maxUsageTypes,
  );
  if (usageTypes instanceof ProductContentError) return usageTypes;
  const ingredients = readOptionalText(input, 'ingredients', PRODUCT_RULES.maxLongTextLength);
  if (ingredients instanceof ProductContentError) return ingredients;
  const priceLabel = readOptionalText(
    input,
    'priceLabel',
    PRODUCT_RULES.maxPriceLabelLength,
  );
  if (priceLabel instanceof ProductContentError) return priceLabel;
  const seoTitle = readOptionalText(input, 'seoTitle', PRODUCT_RULES.maxSeoTitleLength);
  if (seoTitle instanceof ProductContentError) return seoTitle;
  const seoDescription = readOptionalText(
    input,
    'seoDescription',
    PRODUCT_RULES.maxSeoDescriptionLength,
  );
  if (seoDescription instanceof ProductContentError) return seoDescription;

  let available = true;
  if (input.available !== undefined) {
    const parsed = readBoolean(input, 'available');
    if (parsed instanceof ProductContentError) return parsed;
    available = parsed;
  }
  let published = false;
  if (input.published !== undefined) {
    const parsed = readBoolean(input, 'published');
    if (parsed instanceof ProductContentError) return parsed;
    published = parsed;
  }

  const slugField = readSlugField(input);
  if (slugField instanceof ProductContentError) return slugField;

  return {
    ...slugField,
    name,
    brand,
    shortDescription,
    description,
    instructions,
    precautions,
    benefits,
    size,
    skinTypes,
    usageTypes,
    ingredients,
    priceLabel,
    available,
    published,
    seoTitle,
    seoDescription,
  };
}

/**
 * Validates a PATCH payload: every present field is validated, absent fields
 * are left untouched and `name`/`brand` are not required.
 */
export function parseProductPatchPayload(
  input: unknown,
): ProductPatchPayload | ProductContentError {
  if (!isRecord(input)) {
    return invalidProduct('The product payload must be an object.');
  }

  const result: ProductPatchPayload = {};

  if (input.name !== undefined) {
    const name = readRequiredText(input, 'name', PRODUCT_RULES.maxNameLength);
    if (name instanceof ProductContentError) return name;
    result.name = name;
  }
  if (input.brand !== undefined) {
    const brand = readRequiredText(input, 'brand', PRODUCT_RULES.maxBrandLength);
    if (brand instanceof ProductContentError) return brand;
    result.brand = brand;
  }
  if (input.shortDescription !== undefined) {
    const value = readOptionalText(
      input,
      'shortDescription',
      PRODUCT_RULES.maxShortDescriptionLength,
    );
    if (value instanceof ProductContentError) return value;
    result.shortDescription = value;
  }
  if (input.description !== undefined) {
    const value = readOptionalText(input, 'description', PRODUCT_RULES.maxLongTextLength);
    if (value instanceof ProductContentError) return value;
    result.description = value;
  }
  if (input.instructions !== undefined) {
    const value = readOptionalText(
      input,
      'instructions',
      PRODUCT_RULES.maxInstructionsLength,
    );
    if (value instanceof ProductContentError) return value;
    result.instructions = value;
  }
  if (input.precautions !== undefined) {
    const value = readOptionalText(
      input,
      'precautions',
      PRODUCT_RULES.maxPrecautionsLength,
    );
    if (value instanceof ProductContentError) return value;
    result.precautions = value;
  }
  if (input.benefits !== undefined) {
    const value = readBenefits(input);
    if (value instanceof ProductContentError) return value;
    result.benefits = value;
  }
  if (input.size !== undefined) {
    const value = readOptionalText(input, 'size', PRODUCT_RULES.maxSizeLength);
    if (value instanceof ProductContentError) return value;
    result.size = value;
  }
  if (input.skinTypes !== undefined) {
    const value = readEnumArray(
      input,
      'skinTypes',
      SKIN_TYPE_VALUES,
      PRODUCT_RULES.maxSkinTypes,
    );
    if (value instanceof ProductContentError) return value;
    result.skinTypes = value;
  }
  if (input.usageTypes !== undefined) {
    const value = readEnumArray(
      input,
      'usageTypes',
      USAGE_TYPE_VALUES,
      PRODUCT_RULES.maxUsageTypes,
    );
    if (value instanceof ProductContentError) return value;
    result.usageTypes = value;
  }
  if (input.ingredients !== undefined) {
    const value = readOptionalText(input, 'ingredients', PRODUCT_RULES.maxLongTextLength);
    if (value instanceof ProductContentError) return value;
    result.ingredients = value;
  }
  if (input.priceLabel !== undefined) {
    const value = readOptionalText(input, 'priceLabel', PRODUCT_RULES.maxPriceLabelLength);
    if (value instanceof ProductContentError) return value;
    result.priceLabel = value;
  }
  if (input.seoTitle !== undefined) {
    const value = readOptionalText(input, 'seoTitle', PRODUCT_RULES.maxSeoTitleLength);
    if (value instanceof ProductContentError) return value;
    result.seoTitle = value;
  }
  if (input.seoDescription !== undefined) {
    const value = readOptionalText(
      input,
      'seoDescription',
      PRODUCT_RULES.maxSeoDescriptionLength,
    );
    if (value instanceof ProductContentError) return value;
    result.seoDescription = value;
  }
  if (input.available !== undefined) {
    const value = readBoolean(input, 'available');
    if (value instanceof ProductContentError) return value;
    result.available = value;
  }
  if (input.published !== undefined) {
    const value = readBoolean(input, 'published');
    if (value instanceof ProductContentError) return value;
    result.published = value;
  }
  if (input.slug !== undefined) {
    const slug = parseSlug(input.slug);
    if (slug === null) {
      return invalidSlug('The slug is not valid.', { field: 'slug' });
    }
    result.slug = slug;
  }

  return result;
}

/** Maps one gallery row to its public DTO; never exposes `storageKey`. */
export function toGalleryItemDto(item: GalleryRow): GalleryItemDto {
  return {
    mediaId: item.mediaId,
    url: item.media.url,
    position: item.position,
    alt: item.alt,
    mimeType: item.media.mimeType,
    width: item.media.width,
    height: item.media.height,
    bytes: item.media.bytes,
  };
}

/** Maps a persistence row to the public DTO; gallery is sorted by position. */
export function toProductDto(row: ProductRow): ProductDto {
  const gallery: GalleryItemDto[] = [...(row.gallery ?? [])]
    .sort((left, right) => left.position - right.position)
    .map(toGalleryItemDto);

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brand,
    shortDescription: row.shortDescription,
    description: row.description,
    instructions: row.instructions,
    precautions: row.precautions,
    benefits: [...row.benefits],
    size: row.size,
    skinTypes: [...row.skinTypes],
    usageTypes: [...row.usageTypes],
    ingredients: row.ingredients,
    priceLabel: row.priceLabel,
    available: row.available,
    published: row.published,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    gallery,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Minimal reader shape so the loader is unit-testable without a database. */
export type ProductCatalogReader = Pick<PrismaClient, 'product'>;

/**
 * Reads the published catalog (one query). Soft-deleted rows are excluded and
 * only the fields the Home needs are selected. `priceLabel` is read here but
 * emitted by `resolveSelections` only when the Home price flag is active.
 */
export async function loadPublishedCatalog(
  prisma: ProductCatalogReader,
): Promise<Map<string, CatalogCard>> {
  const rows = await prisma.product.findMany({
    where: { published: true, deletedAt: null },
    select: {
      slug: true,
      name: true,
      brand: true,
      available: true,
      priceLabel: true,
    },
  });
  return new Map(rows.map((row) => [row.slug, row]));
}

export type GalleryReader = Pick<PrismaClient, 'mediaAssignment'>;

/**
 * Reads every PRODUCT_GALLERY assignment for the given slugs in one query and
 * groups them by product slug, ordered by position. Avoids an N+1 per product.
 */
export async function loadProductGalleries(
  prisma: GalleryReader,
  slugs: readonly string[],
): Promise<Map<string, GalleryRow[]>> {
  const grouped = new Map<string, GalleryRow[]>();
  if (slugs.length === 0) return grouped;
  const rows = await prisma.mediaAssignment.findMany({
    where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: { in: [...slugs] } },
    include: {
      media: { select: { url: true, mimeType: true, width: true, height: true, bytes: true } },
    },
    orderBy: [{ refKey: 'asc' }, { position: 'asc' }],
  });
  for (const row of rows) {
    if (row.refKey === null) continue;
    const entry: GalleryRow = {
      mediaId: row.mediaId,
      position: row.position,
      alt: row.alt,
      media: row.media,
    };
    const list = grouped.get(row.refKey);
    if (list === undefined) grouped.set(row.refKey, [entry]);
    else list.push(entry);
  }
  return grouped;
}

export type ResolveSelectionsOptions = {
  /** Request id included in the orphan log; a random one is used when absent. */
  requestId?: string;
  /** Test seam for the orphan log; production logs a PII-free JSON line. */
  log?: (entry: Record<string, unknown>) => void;
  /**
   * DD-CAT-02 S2: when true, emits `priceLabel` and the gallery cover
   * (`position=1`) instead of the raw `app_config` image. Off by default so
   * `HOME-E2E-20` keeps the DD-CAT-01 behaviour.
   */
  includePrice?: boolean;
  /** Gallery rows by slug, read in one batch only when `includePrice` is on. */
  galleries?: ReadonlyMap<string, readonly GalleryRow[]>;
};

function readSelectionSlug(value: unknown): string | null {
  if (!isRecord(value)) return null;
  return parseSlug(value.slug);
}

/** Cover image of a product gallery: the assignment with `position=1`. */
function coverImageUrl(rows: readonly GalleryRow[] | undefined): string | null {
  if (rows === undefined) return null;
  const cover = rows.find((row) => row.position === 1);
  return cover?.media.url ?? null;
}

/**
 * Crosses `app_config.selections` with the published catalog. Orphan or
 * unpublished slugs are omitted and logged without PII; the catalog decides
 * name/brand/availability. `priceLabel` is emitted only with
 * `includePrice` (DD-CAT-02 S2).
 */
export function resolveSelections(
  raw: unknown,
  catalog: ReadonlyMap<string, CatalogCard>,
  options: ResolveSelectionsOptions = {},
): ResolvedSelections {
  const log = options.log ?? ((entry) => console.warn(JSON.stringify(entry)));
  const requestId = options.requestId ?? crypto.randomUUID();
  const record = isRecord(raw) ? raw : {};
  const includePrice = options.includePrice === true;

  const resolveList = (value: unknown): ResolvedSelection[] => {
    if (!Array.isArray(value)) return [];
    const resolved: ResolvedSelection[] = [];
    for (const item of value) {
      const slug = readSelectionSlug(item);
      if (slug === null) continue;
      const card = catalog.get(slug);
      if (card === undefined) {
        log({
          component: 'loadHomeContent',
          event: 'selection_slug_orphan',
          requestId,
          slug,
        });
        continue;
      }
      const configuredImage = isRecord(item) ? parseLocalImagePath(item.image) : null;
      // With the flag on the gallery cover wins; the configured image remains
      // a graceful fallback when the product has no gallery yet.
      const galleryImage = includePrice ? coverImageUrl(options.galleries?.get(slug)) : null;
      const image = galleryImage ?? configuredImage;
      const priceLabel =
        includePrice && card.priceLabel !== null && card.priceLabel.trim().length > 0
          ? card.priceLabel
          : null;
      resolved.push({
        slug,
        name: card.name,
        brand: card.brand,
        ...(image === null ? {} : { image }),
        availability: card.available ? 'available' : 'out_of_stock',
        ...(priceLabel === null ? {} : { priceLabel }),
      });
    }
    return resolved;
  };

  return {
    masVendidos: resolveList(record.mas_vendidos),
    masReferenciados: resolveList(record.mas_referenciados),
  };
}

/**
 * Unique, valid slugs carried by the curated selections. Used to batch the
 * gallery read when the Home price flag is active.
 */
export function collectSelectableSlugs(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const slugs = new Set<string>();
  for (const value of [raw.mas_vendidos, raw.mas_referenciados]) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      const slug = readSelectionSlug(item);
      if (slug !== null) slugs.add(slug);
    }
  }
  return [...slugs];
}

/** True when at least one selection item carries a slug worth resolving. */
export function hasSelectableSlug(raw: unknown): boolean {
  return collectSelectableSlugs(raw).length > 0;
}

/**
 * Validates the full gallery replacement body: ordered `items`, UUID media ids,
 * unique entries, optional alt text (≤255) and at most 64 images.
 */
export function buildGalleryPayload(
  input: unknown,
): GalleryPayload | ProductContentError {
  if (!isRecord(input)) {
    return new ProductContentError(422, 'INVALID_GALLERY', 'The gallery payload is not valid.');
  }
  if (!Array.isArray(input.items)) {
    return new ProductContentError(
      422,
      'INVALID_GALLERY',
      'The gallery items must be an array.',
    );
  }
  const items = input.items;
  if (items.length > PRODUCT_RULES.maxGalleryItems) {
    return new ProductContentError(422, 'INVALID_GALLERY', 'The gallery has too many items.', {
      maxItems: PRODUCT_RULES.maxGalleryItems,
    });
  }

  const seen = new Set<string>();
  const result: GalleryPayloadItem[] = [];
  for (const item of items) {
    if (!isRecord(item)) {
      return new ProductContentError(422, 'INVALID_GALLERY', 'Each gallery item must be an object.');
    }
    if (!isMediaUuid(item.mediaId)) {
      return new ProductContentError(422, 'INVALID_MEDIA_ID', 'mediaId must be a UUID.', {
        field: 'mediaId',
      });
    }
    if (seen.has(item.mediaId)) {
      return new ProductContentError(422, 'INVALID_GALLERY', 'The gallery has duplicate media ids.');
    }
    const altValue = item.alt;
    let alt: string | null = null;
    if (altValue !== undefined && altValue !== null) {
      if (typeof altValue !== 'string') {
        return new ProductContentError(422, 'INVALID_GALLERY', 'The alt text is not valid.');
      }
      const trimmed = altValue.trim();
      if (trimmed.length > PRODUCT_RULES.maxAltLength) {
        return new ProductContentError(422, 'INVALID_GALLERY', 'The alt text is too long.');
      }
      alt = trimmed.length > 0 ? trimmed : null;
    }
    seen.add(item.mediaId);
    result.push({ mediaId: item.mediaId, alt });
  }

  return { items: result };
}

// --- DD-CAT-02 product detail (PDP) ----------------------------------------

/** Public product-sheet fields rendered by `/productos/[slug]`. */
export type ProductPageProduct = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  shortDescription: string | null;
  description: string | null;
  instructions: string | null;
  precautions: string | null;
  benefits: string[];
  size: string | null;
  skinTypes: SkinTypeValue[];
  usageTypes: UsageTypeValue[];
  ingredients: string | null;
  priceLabel: string | null;
  available: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
};

/**
 * Approved reviews for the public sheet: summary, the newest items (capped)
 * and the real approved total, which can be larger than `items.length`.
 */
export type ProductPageReviews = {
  summary: ReviewSummary;
  items: PublicReviewDto[];
  totalApproved: number;
};

/** Server-only view model consumed by the PDP page and `generateMetadata`. */
export type ProductPageData = {
  product: ProductPageProduct;
  gallery: GalleryItemDto[];
  reviews: ProductPageReviews;
  /** DD-CAT-02 S1: up to four published products from the same brand. */
  related: ProductCardData[];
};

/** Minimal candidate shape the pure cross-sell ordering works on. */
export type CrossSellCandidate = {
  slug: string;
  name: string;
  brand: string;
  available: boolean;
  priceLabel: string | null;
  createdAt: Date;
};

export type CrossSellCurrent = Pick<CrossSellCandidate, 'slug' | 'brand'>;

export type CrossSellReader = Pick<PrismaClient, 'product' | 'mediaAssignment'>;

export const CROSS_SELL_LIMIT = 4;

/**
 * Pure DD-CAT-02 S1 ordering: same brand first, then available products, then
 * the newest. The current product is excluded and the result is capped at
 * `limit` (default 4). Ties fall back to the slug so the order is stable.
 */
export function buildCrossSell(
  candidates: readonly CrossSellCandidate[],
  current: CrossSellCurrent,
  limit = CROSS_SELL_LIMIT,
): ProductCardData[] {
  if (limit <= 0) return [];
  return [...candidates]
    .filter((candidate) => candidate.slug !== current.slug)
    .sort((left, right) => {
      const brandDelta =
        Number(right.brand === current.brand) - Number(left.brand === current.brand);
      if (brandDelta !== 0) return brandDelta;
      const availabilityDelta = Number(right.available) - Number(left.available);
      if (availabilityDelta !== 0) return availabilityDelta;
      const dateDelta = right.createdAt.getTime() - left.createdAt.getTime();
      if (dateDelta !== 0) return dateDelta;
      return left.slug.localeCompare(right.slug);
    })
    .slice(0, limit)
    .map((candidate) => ({
      slug: candidate.slug,
      name: candidate.name,
      brand: candidate.brand,
      availability: candidate.available ? ('available' as const) : ('out_of_stock' as const),
      ...(candidate.priceLabel === null || candidate.priceLabel.trim().length === 0
        ? {}
        : { priceLabel: candidate.priceLabel }),
    }));
}

/** One query: published, non-deleted products other than the current one. */
async function loadCrossSellCandidates(
  prisma: CrossSellReader,
  currentSlug: string,
): Promise<CrossSellCandidate[]> {
  return prisma.product.findMany({
    where: { published: true, deletedAt: null, slug: { not: currentSlug } },
    orderBy: [{ createdAt: 'desc' }, { slug: 'asc' }],
    select: {
      slug: true,
      name: true,
      brand: true,
      available: true,
      priceLabel: true,
      createdAt: true,
    },
  });
}

/**
 * Reads the cross-sell candidates (one query), orders them purely and attaches
 * the gallery cover in a single batch read. A candidate read failure degrades
 * to an empty list; a gallery failure keeps the cards without images.
 */
export async function loadCrossSell(
  prisma: CrossSellReader,
  current: CrossSellCurrent,
  options: { limit?: number; log?: (entry: Record<string, unknown>) => void } = {},
): Promise<ProductCardData[]> {
  const limit = options.limit ?? CROSS_SELL_LIMIT;
  if (limit <= 0) return [];
  const log = options.log ?? ((entry) => console.warn(JSON.stringify(entry)));

  let candidates: CrossSellCandidate[];
  try {
    candidates = await loadCrossSellCandidates(prisma, current.slug);
  } catch (error) {
    log({
      component: 'loadCrossSell',
      event: 'cross_sell_read_failed',
      productSlug: current.slug,
      errorType: safeErrorType(error),
    });
    return [];
  }

  const cards = buildCrossSell(candidates, current, limit);
  if (cards.length === 0) return [];

  let galleries: ReadonlyMap<string, readonly GalleryRow[]> = new Map();
  try {
    galleries = await loadProductGalleries(
      prisma,
      cards.map((card) => card.slug),
    );
  } catch (error) {
    // Cards without images are still useful; the sheet is never blocked by a
    // recommendation image.
    log({
      component: 'loadCrossSell',
      event: 'cross_sell_gallery_read_failed',
      productSlug: current.slug,
      errorType: safeErrorType(error),
    });
    return cards;
  }

  return cards.map((card) => {
    const cover = coverImageUrl(galleries.get(card.slug));
    return cover === null ? card : { ...card, image: cover };
  });
}

export type ProductPageReader = Pick<PrismaClient, 'product' | 'mediaAssignment' | 'review'>;

/** The PDP lists at most 20 approved reviews (pagination is F3 debt, O3). */
export const PUBLIC_REVIEW_LIMIT = 20;

export type LoadProductPageOptions = {
  /** Request id included in the review-degradation log. */
  requestId?: string;
  /** Test seam for the PII-free degradation log. */
  log?: (entry: Record<string, unknown>) => void;
};

const EMPTY_REVIEW_SUMMARY: ReviewSummary = {
  average: null,
  count: 0,
  distribution: [
    { stars: 5, count: 0 },
    { stars: 4, count: 0 },
    { stars: 3, count: 0 },
    { stars: 2, count: 0 },
    { stars: 1, count: 0 },
  ],
};

/**
 * Reads one published, non-deleted product with its ordered gallery and the
 * approved-review summary/list. Returns `null` for an invalid slug, a draft or
 * a soft-deleted product so the page can answer `404` (Q-F2-07).
 *
 * A failure while reading reviews degrades to "no reviews" (200), never to a
 * 500 (RNF-F2-06); a catalog/gallery failure is explicit because the sheet
 * itself would be wrong.
 */
export async function loadPublishedProductBySlug(
  prisma: ProductPageReader,
  slug: string,
  options: LoadProductPageOptions = {},
): Promise<ProductPageData | null> {
  const parsedSlug = parseSlug(slug);
  if (parsedSlug === null) return null;

  const row = await prisma.product.findFirst({
    where: { slug: parsedSlug, published: true, deletedAt: null },
    select: {
      id: true,
      slug: true,
      name: true,
      brand: true,
      shortDescription: true,
      description: true,
      instructions: true,
      precautions: true,
      benefits: true,
      size: true,
      skinTypes: true,
      usageTypes: true,
      ingredients: true,
      priceLabel: true,
      available: true,
      seoTitle: true,
      seoDescription: true,
    },
  });
  if (row === null) return null;

  // DD-CAT-02 S1: candidates are read before the gallery batch so the sheet
  // and the cross-sell share one gallery query (RNF-F2-01: five queries max).
  // A cross-sell failure degrades silently; the sheet itself is unaffected.
  let candidates: CrossSellCandidate[] = [];
  try {
    candidates = await loadCrossSellCandidates(prisma, row.slug);
  } catch (error) {
    const log = options.log ?? ((entry) => console.warn(JSON.stringify(entry)));
    log({
      component: 'loadPublishedProductBySlug',
      event: 'cross_sell_read_failed',
      requestId: options.requestId ?? crypto.randomUUID(),
      productSlug: row.slug,
      errorType: safeErrorType(error),
    });
  }

  const related = buildCrossSell(candidates, { slug: row.slug, brand: row.brand });
  const galleries = await loadProductGalleries(prisma, [
    row.slug,
    ...related.map((card) => card.slug),
  ]);
  const gallery = [...(galleries.get(row.slug) ?? [])]
    .sort((left, right) => left.position - right.position)
    .map(toGalleryItemDto);
  const relatedWithImages = related.map((card) => {
    const cover = coverImageUrl(galleries.get(card.slug));
    return cover === null ? card : { ...card, image: cover };
  });

  let reviews: ProductPageReviews = {
    summary: EMPTY_REVIEW_SUMMARY,
    items: [],
    totalApproved: 0,
  };

  try {
    const approvedWhere = { productId: row.id, status: 'APPROVED' } as const;
    const [grouped, items] = await Promise.all([
      prisma.review.groupBy({
        by: ['rating'],
        where: approvedWhere,
        _count: { _all: true },
      }),
      prisma.review.findMany({
        where: approvedWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: PUBLIC_REVIEW_LIMIT,
        select: {
          id: true,
          productId: true,
          rating: true,
          title: true,
          body: true,
          authorName: true,
          verifiedPurchase: true,
          createdAt: true,
        },
      }),
    ]);
    reviews = {
      summary: buildReviewSummaryFromCounts(
        grouped.map((entry) => ({ rating: entry.rating, count: entry._count._all })),
      ),
      items: items.map((item) => toPublicReviewDto(item)),
      totalApproved: grouped.reduce((sum, entry) => sum + entry._count._all, 0),
    };
  } catch (error) {
    const log = options.log ?? ((entry) => console.warn(JSON.stringify(entry)));
    log({
      component: 'loadPublishedProductBySlug',
      event: 'reviews_read_failed',
      requestId: options.requestId ?? crypto.randomUUID(),
      productSlug: row.slug,
      errorType: safeErrorType(error),
    });
  }

  return {
    product: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      brand: row.brand,
      shortDescription: row.shortDescription,
      description: row.description,
      instructions: row.instructions,
      precautions: row.precautions,
      benefits: [...row.benefits],
      size: row.size,
      skinTypes: [...row.skinTypes],
      usageTypes: [...row.usageTypes],
      ingredients: row.ingredients,
      priceLabel: row.priceLabel,
      available: row.available,
      seoTitle: row.seoTitle,
      seoDescription: row.seoDescription,
    },
    gallery,
    reviews,
    related: relatedWithImages,
  };
}

export const WHATSAPP_NUMBER_PATTERN = /^57\d{10}$/;

export type AppConfigReader = Pick<PrismaClient, 'appConfig'>;

/**
 * Reads the storefront WhatsApp number from `app_config`. Only a value matching
 * `^57\d{10}$` is returned; anything else hides the CTA (RF-F2-06).
 */
export async function loadStorefrontWhatsappNumber(
  prisma: AppConfigReader,
): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({
    where: { key: 'whatsapp_number' },
    select: { value: true },
  });
  if (row === null) return null;
  const value: unknown = row.value;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return WHATSAPP_NUMBER_PATTERN.test(trimmed) ? trimmed : null;
}
