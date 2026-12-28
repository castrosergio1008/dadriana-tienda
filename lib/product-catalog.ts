// DD-CAT-01 section 4.3: product catalog domain rules.
//
// Pure validation/mapping plus the single published-catalog read used by the
// Home loader. No React, no route plumbing: handlers add auth, transactions and
// audit on top. Everything here is server-only.

import 'server-only';

import type { Prisma, PrismaClient } from '@prisma/client';

import type {
  GalleryItemDto,
  ProductAttributeValueDto,
  ProductDto,
  ProductLineRefDto,
  PublicVariantDto,
  SkinTypeValue,
  UsageTypeValue,
} from './admin-api';
import { SKIN_TYPE_VALUES, USAGE_TYPE_VALUES } from './admin-api';
import { ensurePesoSign, parsePriceLabelToCents, resolveDisplayPrice } from './price-format';

export type { ProductAttributeValueDto, PublicVariantDto };
export { formatPriceCents, parsePriceLabelToCents, resolveDisplayPrice } from './price-format';
import { ApiError, safeErrorType } from './admin-errors';
import { isMediaUuid } from './media-content';
import { SKIN_TYPE_LABELS } from './product-labels';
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
  // DD-PROD-LINE-01 §4.5: product-line validation limits.
  maxLineSlugLength: 140,
  maxLineNameLength: 140,
  maxLineBannerAltLength: 255,
} as const;

export type ProductContentErrorCode =
  | 'INVALID_PRODUCT'
  | 'INVALID_SLUG'
  | 'INVALID_GALLERY'
  | 'INVALID_MEDIA_ID'
  | 'PRICE_INVALID';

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
  /** Legacy free-text brand. Required only when `brandId` is absent. */
  brand?: string;
  brandId?: string | null;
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
  /** DD-CAT-V2 M4: structured price (minor units). */
  priceCents?: bigint | number | null;
  currency?: string;
  taxRateBp?: number;
  /** DD-CAT-V2 M2/M3. */
  categoryIds?: string[];
  attributeValueIds?: string[];
  /** DD-CAT-V2 M5: default variant presentation. */
  presentation?: string | null;
  /** DD-PROD-LINE-01 PL-M1: optional line assignment (`null` unassigns). */
  lineId?: string | null;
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

/** DD-CAT-03 section 5: exactly one badge per card, `null` when none applies. */
export type ProductCardBadge = 'new' | 'sale' | 'low_stock' | 'out_of_stock';

/**
 * Display card consumed by `ProductCard` (Home selections and the PDP
 * cross-sell). Optional fields are omitted, never invented.
 *
 * DD-CAT-03 section 3: `benefit`, `presentationLabel`, `ratingAverage`,
 * `ratingCount`, `badge`, `publishedAt` and `compareAtPrice` extend the card
 * with data that already exists in `products`. `ratingAverage` is only emitted
 * when the rating is statistically meaningful (`ratingCount >= 3` and
 * `ratingAverage >= 4`); `ratingCount` is emitted whenever it is positive.
 */
export type ProductCardData = {
  slug: string;
  name: string;
  brand?: string;
  image?: string;
  /** Secondary gallery image shown on card hover (when available). */
  hoverImage?: string;
  priceLabel?: string;
  availability: 'available' | 'out_of_stock';
  /** First benefit or the short description; one line. */
  benefit?: string;
  /** `size · skin types`, using whatever exists. */
  presentationLabel?: string;
  /** Product quantity/size (e.g. "400 ml"), shown before skin type on the card. */
  size?: string;
  /** Localized skin type label(s) (e.g. "Mixta, Grasa"). */
  skinTypeLabel?: string;
  ratingAverage?: number;
  ratingCount?: number;
  badge?: ProductCardBadge | null;
  /** ISO timestamp used by the "Novedad" badge. */
  publishedAt?: string;
  /** Previous price, rendered struck through next to `priceLabel`. */
  compareAtPrice?: string;
};

export type CatalogCard = {
  slug: string;
  name: string;
  /** Legacy free-text brand, kept for the expand window. */
  brand: string;
  /** DD-CAT-V2 M1: resolved brand name. */
  brandName?: string;
  available: boolean;
  priceLabel: string | null;
  priceCents?: bigint | null;
  /** DD-CAT-03: enrichment fields; all optional so older callers still type. */
  shortDescription?: string | null;
  benefits?: readonly string[];
  size?: string | null;
  skinTypes?: readonly SkinTypeValue[];
  ratingAverage?: number | null;
  ratingCount?: number | null;
  compareAtPrice?: string | null;
  stockCount?: number | null;
  publishedAt?: Date | string | null;
  /** DD-PROD-LINE-01 PL-M1: optional line fields; absent in legacy callers. */
  lineId?: string | null;
  line?: ProductLineRefDto | null;
};

export type ResolvedSelection = ProductCardData & {
  /** DD-CAT-V2 M1: resolved brand name (optional for backward compatibility). */
  brandName?: string;
  /** DD-CAT-V2 M4: formatted display price for the Home card. */
  price?: string;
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
  /** Legacy free-text brand. */
  brand: string;
  /** DD-CAT-V2 M1: FK + resolved name. Optional for callers that do not select them. */
  brandId?: string | null;
  brandName?: string;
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
  /** DD-CAT-V2 M4. */
  priceCents?: bigint | null;
  currency?: string;
  taxRateBp?: number;
  publishedAt?: Date | null;
  /** DD-CAT-03: enriched card aggregates. */
  ratingAverage?: number | null;
  ratingCount?: number | null;
  compareAtPrice?: string | null;
  stockCount?: number | null;
  /** DD-CAT-V2 M2/M3/M5. */
  categoryIds?: string[];
  attributeValues?: ProductAttributeValueDto[];
  variants?: PublicVariantDto[];
  /** DD-PROD-LINE-01 PL-M1: optional line assignment and resolved line. */
  lineId?: string | null;
  line?: ProductLineRefDto | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: Date;
  updatedAt: Date;
  gallery?: readonly GalleryRow[] | null;
};

// DD-CAT-V2 M4 price helpers live in `lib/price-format.ts` and are re-exported
// above so the domain and the client-safe WhatsApp CTA share one implementation.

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

/**
 * DD-CAT-V2 M1: mirrors the SQL brand normalization. Non-alphanumeric runs
 * become one hyphen, edges are trimmed and an empty result maps to the
 * reserved `sin-marca` slug (never an empty or invented brand).
 */
export function normalizeBrandSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'sin-marca';
}

function invalidProduct(message: string, details?: unknown): ProductContentError {
  return new ProductContentError(422, 'INVALID_PRODUCT', message, details);
}

function invalidSlug(message: string, details?: unknown): ProductContentError {
  return new ProductContentError(422, 'INVALID_SLUG', message, details);
}

function invalidPrice(message: string, details?: unknown): ProductContentError {
  return new ProductContentError(422, 'PRICE_INVALID', message, details);
}

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readUuidArray(
  record: UnknownRecord,
  field: string,
): string[] | ProductContentError {
  const value = record[field];
  if (!Array.isArray(value)) {
    return invalidProduct(`The ${field} field must be an array.`, { field });
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !UUID_PATTERN.test(item)) {
      return invalidProduct(`The ${field} field contains an invalid UUID.`, { field });
    }
    if (seen.has(item)) {
      return invalidProduct(`The ${field} field cannot contain duplicates.`, { field });
    }
    seen.add(item);
    result.push(item);
  }
  return result;
}

function readOptionalBrandId(value: unknown): string | null | ProductContentError {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    return invalidProduct('The brandId is not valid.', { field: 'brandId' });
  }
  return value;
}

/** DD-PROD-LINE-01 PL-M1: accepts `undefined`, `null` or a UUID for `lineId`. */
export function readOptionalLineId(value: unknown): string | null | ProductContentError {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    return invalidProduct('The lineId is not valid.', { field: 'lineId' });
  }
  return value;
}

/** DD-CAT-V2 M4: only COP is supported by the storefront. */
function readCurrency(value: unknown): 'COP' | null | ProductContentError {
  if (value === undefined || value === null) return null;
  if (value !== 'COP') {
    return invalidPrice('The currency is not supported.', { field: 'currency' });
  }
  return value;
}

/** DD-CAT-V2 M4: the storefront uses the 19% IVA default. */
function readTaxRateBp(value: unknown): number | null | ProductContentError {
  if (value === undefined || value === null) return null;
  if (value !== 1900) {
    return invalidPrice('The tax rate is not supported.', { field: 'taxRateBp' });
  }
  return value;
}

function readUuidArrayIfPresent(
  record: UnknownRecord,
  field: string,
): string[] | undefined | ProductContentError {
  const value = record[field];
  if (value === undefined) return undefined;
  if (value === null) return [];
  return readUuidArray(record, field);
}

/** Reads `priceCents`: absent/null, a non-negative integer or a digit string. */
function readOptionalPriceCents(value: unknown): bigint | number | null | ProductContentError {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    // JSON numbers lose precision above 2^53; require a safe integer.
    if (!Number.isInteger(value) || !Number.isSafeInteger(value) || value < 0) {
      return invalidPrice('The price is invalid.', { field: 'priceCents' });
    }
    return value;
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    try {
      return BigInt(value);
    } catch {
      return invalidPrice('The price is invalid.', { field: 'priceCents' });
    }
  }
  return invalidPrice('The price is invalid.', { field: 'priceCents' });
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

  const brandId = readOptionalBrandId(input.brandId);
  if (brandId instanceof ProductContentError) return brandId;
  const brandIdPresent = input.brandId !== undefined;
  const hasBrandId = brandId !== null;

  let brand: string | undefined;
  if (input.brand !== undefined) {
    if (hasBrandId) {
      // The structured id wins; the legacy text is accepted but optional.
      if (typeof input.brand === 'string' && input.brand.trim().length > 0) {
        const parsedBrand = readRequiredText(input, 'brand', PRODUCT_RULES.maxBrandLength);
        if (parsedBrand instanceof ProductContentError) return parsedBrand;
        brand = parsedBrand;
      }
    } else {
      const parsedBrand = readRequiredText(input, 'brand', PRODUCT_RULES.maxBrandLength);
      if (parsedBrand instanceof ProductContentError) return parsedBrand;
      brand = parsedBrand;
    }
  }
  // `brandId: null` is allowed (resolves to the reserved "sin-marca" brand).
  if (brand === undefined && !brandIdPresent) {
    return invalidProduct('The brand or brandId field is required.', { field: 'brand' });
  }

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
  const hasPriceLabel = input.priceLabel !== undefined;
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

  const explicitPriceCents = readOptionalPriceCents(input.priceCents);
  if (explicitPriceCents instanceof ProductContentError) return explicitPriceCents;
  // DD-CAT-V2 M4: `priceLabel` is the source of truth for the structured
  // price; an explicit `priceCents` is only honoured when no label is sent.
  const priceCents = hasPriceLabel
    ? parsePriceLabelToCents(priceLabel ?? '')
    : (explicitPriceCents ?? null);
  const currency = readCurrency(input.currency);
  if (currency instanceof ProductContentError) return currency;
  const taxRateBp = readTaxRateBp(input.taxRateBp);
  if (taxRateBp instanceof ProductContentError) return taxRateBp;
  const categoryIds = readUuidArrayIfPresent(input, 'categoryIds');
  if (categoryIds instanceof ProductContentError) return categoryIds;
  const attributeValueIds = readUuidArrayIfPresent(input, 'attributeValueIds');
  if (attributeValueIds instanceof ProductContentError) return attributeValueIds;
  let presentation: string | null | undefined;
  if (input.presentation !== undefined) {
    const parsedPresentation = readOptionalText(input, 'presentation', PRODUCT_RULES.maxSizeLength);
    if (parsedPresentation instanceof ProductContentError) return parsedPresentation;
    presentation = parsedPresentation;
  }
  const lineId = readOptionalLineId(input.lineId);
  if (lineId instanceof ProductContentError) return lineId;
  const lineIdPresent = input.lineId !== undefined;

  return {
    ...slugField,
    name,
    ...(brand === undefined ? {} : { brand }),
    ...(brandIdPresent ? { brandId } : {}),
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
    ...(priceCents === null && !hasPriceLabel ? {} : { priceCents }),
    ...(currency === null ? {} : { currency }),
    ...(taxRateBp === null ? {} : { taxRateBp }),
    ...(categoryIds === undefined ? {} : { categoryIds }),
    ...(attributeValueIds === undefined ? {} : { attributeValueIds }),
    ...(presentation === undefined ? {} : { presentation }),
    ...(lineIdPresent ? { lineId } : {}),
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
  const hasPriceLabel = input.priceLabel !== undefined;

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
  if (input.brandId !== undefined) {
    const brandId = readOptionalBrandId(input.brandId);
    if (brandId instanceof ProductContentError) return brandId;
    result.brandId = brandId;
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
    // DD-CAT-V2 M4: the label is the source of truth, so the structured price
    // is always derived from it (an unparseable label clears `priceCents`).
    result.priceCents = parsePriceLabelToCents(value ?? '');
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
  if (input.priceCents !== undefined) {
    const priceCents = readOptionalPriceCents(input.priceCents);
    if (priceCents instanceof ProductContentError) return priceCents;
    if (!hasPriceLabel) result.priceCents = priceCents;
  }
  if (input.currency !== undefined) {
    const currency = readCurrency(input.currency);
    if (currency instanceof ProductContentError) return currency;
    if (currency !== null) result.currency = currency;
  }
  if (input.taxRateBp !== undefined) {
    const taxRateBp = readTaxRateBp(input.taxRateBp);
    if (taxRateBp instanceof ProductContentError) return taxRateBp;
    if (taxRateBp !== null) result.taxRateBp = taxRateBp;
  }
  if (input.categoryIds !== undefined) {
    const categoryIds = readUuidArrayIfPresent(input, 'categoryIds');
    if (categoryIds instanceof ProductContentError) return categoryIds;
    result.categoryIds = categoryIds;
  }
  if (input.attributeValueIds !== undefined) {
    const attributeValueIds = readUuidArrayIfPresent(input, 'attributeValueIds');
    if (attributeValueIds instanceof ProductContentError) return attributeValueIds;
    result.attributeValueIds = attributeValueIds;
  }
  if (input.presentation !== undefined) {
    const presentation = readOptionalText(input, 'presentation', PRODUCT_RULES.maxSizeLength);
    if (presentation instanceof ProductContentError) return presentation;
    result.presentation = presentation;
  }
  if (input.lineId !== undefined) {
    const lineId = readOptionalLineId(input.lineId);
    if (lineId instanceof ProductContentError) return lineId;
    result.lineId = lineId;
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

  const priceCents = row.priceCents ?? null;
  const currency = row.currency ?? 'COP';

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brandName ?? row.brand,
    brandId: row.brandId ?? null,
    brandName: row.brandName ?? row.brand,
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
    priceCents: priceCents === null ? null : priceCents.toString(),
    currency,
    taxRateBp: row.taxRateBp ?? 1900,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    categoryIds: [...(row.categoryIds ?? [])],
    attributeValues: (row.attributeValues ?? []).map((value) => ({ ...value })),
    variants: (row.variants ?? []).map((variant) => ({ ...variant })),
    ...(row.lineId === undefined ? {} : { lineId: row.lineId }),
    ...(row.line === undefined ? {} : { line: row.line }),
    available: row.available,
    published: row.published,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
    gallery,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// --- DD-CAT-03 product card enrichment -------------------------------------

/** Date-like value accepted by the pure card helpers. */
type CardDate = Date | string | null | undefined;

/** True when `value` is a non-empty string after trimming. */
function hasText(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Parses a date-like value without throwing; `null` for anything invalid. */
function toDate(value: CardDate): Date | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * DD-CAT-03 section 5: single badge precedence.
 * `out_of_stock` > `sale` (with `compareAtPrice`) > `new` (published < 30 days)
 * > `low_stock` (`stockCount <= 5`) > `null`. Absent data never invents a badge.
 */
export function resolveProductBadge(input: {
  available: boolean;
  compareAtPrice?: string | null;
  stockCount?: number | null;
  publishedAt?: CardDate;
}): ProductCardBadge | null {
  if (input.available === false) return 'out_of_stock';
  if (hasText(input.compareAtPrice)) return 'sale';
  const publishedAt = toDate(input.publishedAt);
  if (
    publishedAt !== null &&
    Date.now() - publishedAt.getTime() < 30 * 24 * 60 * 60 * 1000
  ) {
    return 'new';
  }
  if (input.stockCount !== null && input.stockCount !== undefined && input.stockCount <= 5) {
    return 'low_stock';
  }
  return null;
}

/**
 * DD-CAT-03 section 5: `size · skin types`, using whatever exists. Skin types
 * use the same Spanish labels as the PDP (`SKIN_TYPE_LABELS`); an unknown value
 * is skipped instead of rendered as `undefined`.
 */
export function buildPresentationLabel(input: {
  size?: string | null;
  skinTypes?: readonly SkinTypeValue[] | null;
}): string | null {
  const parts: string[] = [];
  if (hasText(input.size)) parts.push(input.size.trim());
  const skinLabels = (input.skinTypes ?? []).flatMap((value) =>
    value in SKIN_TYPE_LABELS ? [SKIN_TYPE_LABELS[value]] : [],
  );
  if (skinLabels.length > 0) parts.push(skinLabels.join(', '));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Minimal source shape shared by the Home resolver and the cross-sell mapper. */
export type ProductCardSource = {
  slug: string;
  name: string;
  brand: string;
  brandName?: string;
  image?: string | null;
  /** Secondary gallery image shown on card hover (when available). */
  hoverImage?: string | null;
  available: boolean;
  priceLabel?: string | null;
  priceCents?: bigint | null;
  shortDescription?: string | null;
  benefits?: readonly string[];
  size?: string | null;
  skinTypes?: readonly SkinTypeValue[];
  ratingAverage?: number | null;
  ratingCount?: number | null;
  compareAtPrice?: string | null;
  stockCount?: number | null;
  publishedAt?: CardDate;
  /** DD-PROD-LINE-01 PL-M1: optional line fields; absent in legacy callers. */
  lineId?: string | null;
  line?: ProductLineRefDto | null;
};

/**
 * DD-CAT-03: maps a catalog/cross-sell row to the display card. Missing data is
 * omitted, never invented. The rating is only emitted when it is meaningful
 * (`ratingCount >= 3` and `ratingAverage >= 4`); a positive `ratingCount` is
 * kept on its own so the UI can decide without a second read.
 */
export function buildProductCardData(source: ProductCardSource): ProductCardData {
  const benefit =
    source.benefits?.find((item) => hasText(item)) ??
    (hasText(source.shortDescription) ? source.shortDescription.trim() : null);
  const size = hasText(source.size) ? source.size.trim() : null;
  const skinLabels = (source.skinTypes ?? []).flatMap((value) =>
    value in SKIN_TYPE_LABELS ? [SKIN_TYPE_LABELS[value]] : [],
  );
  const skinTypeLabel = skinLabels.length > 0 ? skinLabels.join(', ') : null;
  const presentationLabel = buildPresentationLabel({
    size: source.size ?? null,
    skinTypes: source.skinTypes ?? null,
  });
  const ratingCount =
    typeof source.ratingCount === 'number' &&
    Number.isFinite(source.ratingCount) &&
    source.ratingCount > 0
      ? Math.trunc(source.ratingCount)
      : null;
  const ratingAverage =
    typeof source.ratingAverage === 'number' &&
    Number.isFinite(source.ratingAverage) &&
    ratingCount !== null &&
    ratingCount >= 3 &&
    source.ratingAverage >= 4
      ? Math.round(source.ratingAverage * 10) / 10
      : null;
  const badge = resolveProductBadge({
    available: source.available,
    compareAtPrice: source.compareAtPrice ?? null,
    stockCount: source.stockCount ?? null,
    publishedAt: source.publishedAt ?? null,
  });
  const publishedAt = toDate(source.publishedAt);

  return {
    slug: source.slug,
    name: source.name,
    brand: source.brandName ?? source.brand,
    ...(source.image === null || source.image === undefined ? {} : { image: source.image }),
    ...(source.hoverImage === null || source.hoverImage === undefined ? {} : { hoverImage: source.hoverImage }),
    availability: source.available ? ('available' as const) : ('out_of_stock' as const),
    ...(() => {
      const price = resolveDisplayPrice(source.priceCents ?? null, source.priceLabel ?? null);
      return price === null ? {} : { priceLabel: price };
    })(),
    ...(benefit === null ? {} : { benefit }),
    ...(presentationLabel === null ? {} : { presentationLabel }),
    ...(size === null ? {} : { size }),
    ...(skinTypeLabel === null ? {} : { skinTypeLabel }),
    ...(ratingAverage === null ? {} : { ratingAverage }),
    ...(ratingCount === null ? {} : { ratingCount }),
    ...(badge === null ? {} : { badge }),
    ...(publishedAt === null ? {} : { publishedAt: publishedAt.toISOString() }),
    ...(hasText(source.compareAtPrice)
      ? { compareAtPrice: ensurePesoSign(source.compareAtPrice.trim()) }
      : {}),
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
      brandRef: { select: { name: true } },
      available: true,
      priceLabel: true,
      priceCents: true,
      // DD-CAT-03: card enrichment, still one query (no N+1).
      shortDescription: true,
      benefits: true,
      size: true,
      skinTypes: true,
      ratingAverage: true,
      ratingCount: true,
      compareAtPrice: true,
      stockCount: true,
      publishedAt: true,
    },
  });
  return new Map(
    rows.map((row) => {
      const brandName = row.brandRef?.name ?? row.brand;
      return [
        row.slug,
        {
          slug: row.slug,
          name: row.name,
          brand: brandName,
          ...(row.brandRef?.name === undefined ? {} : { brandName }),
          available: row.available,
          priceLabel: row.priceLabel,
          ...(row.priceCents === undefined ? {} : { priceCents: row.priceCents }),
          shortDescription: row.shortDescription,
          benefits: row.benefits,
          size: row.size,
          skinTypes: row.skinTypes,
          ratingAverage: row.ratingAverage,
          ratingCount: row.ratingCount,
          compareAtPrice: row.compareAtPrice,
          stockCount: row.stockCount,
          publishedAt: row.publishedAt,
        } satisfies CatalogCard,
      ];
    }),
  );
}

export type GalleryReader = Pick<PrismaClient, 'product' | '$queryRaw'>;

type GalleryRawRow = {
  mediaId: string;
  position: number;
  alt: string | null;
  refKey: string | null;
  productId: string | null;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  bytes: number;
};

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
  const slugSet = new Set(slugs);
  // One SQL query with an explicit join: loading `media` through Prisma's
  // relation loader would add a second query and break the PDP budget.
  const rows = await prisma.$queryRaw<GalleryRawRow[]>`
    SELECT ma."mediaId", ma.position, ma.alt, ma."refKey", ma."productId",
           m.url, m."mimeType", m.width, m.height, m.bytes
      FROM "media_assignments" ma
      JOIN "media" m ON m.id = ma."mediaId"
     WHERE ma.scope = 'PRODUCT' AND ma.slot = 'PRODUCT_GALLERY'
       AND (
         ma."refKey" = ANY(${slugs})
         OR ma."productId" IN (
           SELECT id FROM "products" WHERE slug = ANY(${slugs})
         )
       )
     ORDER BY ma.position ASC
  `;

  const missingProductIds = [
    ...new Set(
      rows
        .filter((row) => row.refKey === null && row.productId !== null)
        .map((row) => row.productId as string),
    ),
  ];
  const slugByProductId = new Map<string, string>();
  if (missingProductIds.length > 0) {
    const products = await prisma.product.findMany({
      where: { id: { in: missingProductIds } },
      select: { id: true, slug: true },
    });
    for (const product of products) slugByProductId.set(product.id, product.slug);
  }

  for (const row of rows) {
    const slug =
      row.refKey ?? (row.productId === null ? null : (slugByProductId.get(row.productId) ?? null));
    if (slug === null || !slugSet.has(slug)) continue;
    const entry: GalleryRow = {
      mediaId: row.mediaId,
      position: row.position,
      alt: row.alt,
      media: {
        url: row.url,
        mimeType: row.mimeType,
        width: row.width,
        height: row.height,
        bytes: row.bytes,
      },
    };
    const list = grouped.get(slug);
    if (list === undefined) grouped.set(slug, [entry]);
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
export function coverImageUrl(rows: readonly GalleryRow[] | undefined): string | null {
  if (rows === undefined) return null;
  const cover = rows.find((row) => row.position === 1);
  return cover?.media.url ?? null;
}

/** Secondary image for card hover: first gallery image different from cover. */
export function hoverImageUrl(rows: readonly GalleryRow[] | undefined): string | null {
  if (rows === undefined) return null;
  const cover = rows.find((row) => row.position === 1);
  const coverUrl = cover?.media.url ?? null;
  // Prefer position 2; otherwise any other image different from the cover.
  const byPos2 = rows.find((row) => row.position === 2);
  if (byPos2 && byPos2.media.url !== coverUrl) return byPos2.media.url;
  const alt = rows.find((row) => row.media.url !== coverUrl);
  return alt?.media.url ?? null;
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
      // Gallery cover wins; configured image is a graceful fallback when the
      // product has no gallery yet.
      const galleryRows = options.galleries?.get(slug);
      const galleryImage = coverImageUrl(galleryRows);
      const image = galleryImage ?? configuredImage;
      const hoverImage = hoverImageUrl(galleryRows);
      resolved.push(
        buildProductCardData({
          slug,
          name: card.name,
          brand: card.brand,
          ...(card.brandName === undefined ? {} : { brandName: card.brandName }),
          ...(image === null ? {} : { image }),
          ...(hoverImage === null ? {} : { hoverImage }),
          available: card.available,
          // DD-CAT-02 S2: the Home keeps the whole price block (including the
          // compare-at price) behind the flag.
          ...(includePrice
            ? {
                priceLabel: card.priceLabel,
                ...(card.priceCents === undefined ? {} : { priceCents: card.priceCents }),
                compareAtPrice: card.compareAtPrice,
              }
            : {}),
          ...(card.shortDescription === undefined
            ? {}
            : { shortDescription: card.shortDescription }),
          ...(card.benefits === undefined ? {} : { benefits: card.benefits }),
          ...(card.size === undefined ? {} : { size: card.size }),
          ...(card.skinTypes === undefined ? {} : { skinTypes: card.skinTypes }),
          ...(card.ratingAverage === undefined ? {} : { ratingAverage: card.ratingAverage }),
          ...(card.ratingCount === undefined ? {} : { ratingCount: card.ratingCount }),
          ...(card.stockCount === undefined ? {} : { stockCount: card.stockCount }),
          ...(card.publishedAt === undefined ? {} : { publishedAt: card.publishedAt }),
        }),
      );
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
  /** Resolved brand (DD-CAT-V2 M1). */
  brand: string;
  brandId: string | null;
  brandName: string;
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
  priceCents: string | null;
  currency: string;
  taxRateBp: number;
  publishedAt: string | null;
  categoryIds: string[];
  attributeValues: ProductAttributeValueDto[];
  variants: PublicVariantDto[];
  /** DD-PROD-LINE-01 PL-M1: optional line fields; omitted when not selected. */
  lineId?: string | null;
  line?: ProductLineRefDto | null;
  available: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
};

/** Maps a variant row to the public allowlist; never exposes sku/barcode/cost. */
export function toPublicVariantDto(variant: {
  id: string;
  presentation: string | null;
  priceCents: bigint | number | string | null;
  compareAtPriceCents: bigint | number | string | null;
  isDefault: boolean;
  status: string;
}): PublicVariantDto {
  const toString = (value: bigint | number | string | null): string | null =>
    value === null ? null : value.toString();
  return {
    id: variant.id,
    presentation: variant.presentation,
    priceCents: toString(variant.priceCents),
    compareAtPriceCents: toString(variant.compareAtPriceCents),
    isDefault: variant.isDefault,
    status: variant.status,
  };
}

/** Maps a persistence row to the public product sheet. */
export function toProductPageProduct(row: ProductRow): ProductPageProduct {
  const priceCents = row.priceCents ?? null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    brand: row.brandName ?? row.brand,
    brandId: row.brandId ?? null,
    brandName: row.brandName ?? row.brand,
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
    priceCents: priceCents === null ? null : priceCents.toString(),
    currency: row.currency ?? 'COP',
    taxRateBp: row.taxRateBp ?? 1900,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    categoryIds: [...(row.categoryIds ?? [])],
    attributeValues: (row.attributeValues ?? []).map((value) => ({ ...value })),
    variants: (row.variants ?? []).map((variant) => ({ ...variant })),
    ...(row.lineId === undefined ? {} : { lineId: row.lineId }),
    ...(row.line === undefined ? {} : { line: row.line }),
    available: row.available,
    seoTitle: row.seoTitle,
    seoDescription: row.seoDescription,
  };
}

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
  /** DD-CAT-02 S1: up to four cards; same brand first, other brands only as fallback. */
  related: ProductCardData[];
};

/** Minimal candidate shape the pure cross-sell ordering works on. */
export type CrossSellCandidate = {
  slug: string;
  name: string;
  brand: string;
  /** DD-CAT-V2 M1: resolved brand name. */
  brandName?: string;
  available: boolean;
  priceLabel: string | null;
  priceCents?: bigint | null;
  createdAt: Date;
  /** DD-CAT-03: enrichment fields, all optional. */
  shortDescription?: string | null;
  benefits?: readonly string[];
  size?: string | null;
  skinTypes?: readonly SkinTypeValue[];
  ratingAverage?: number | null;
  ratingCount?: number | null;
  compareAtPrice?: string | null;
  stockCount?: number | null;
  publishedAt?: Date | string | null;
};

export type CrossSellCurrent = Pick<CrossSellCandidate, 'slug' | 'brand'> & {
  brandName?: string;
};

type CrossSellCandidateReader = Pick<PrismaClient, 'product'>;

export const CROSS_SELL_LIMIT = 4;

/** §4.10.3: other brands only fill the list below this same-brand count. */
const MIN_SAME_BRAND = 2;

/**
 * Pure DD-CAT-02 §4.10.3 ordering: same-brand products first (available before
 * out of stock, then the newest), capped at `limit` (default 4). Other brands
 * are only used to fill the list when fewer than two products share the
 * current brand; affinity is never invented. The current product is excluded
 * and ties fall back to the slug so the order is stable.
 */
export function buildCrossSell(
  candidates: readonly CrossSellCandidate[],
  current: CrossSellCurrent,
  limit = CROSS_SELL_LIMIT,
): ProductCardData[] {
  if (limit <= 0) return [];

  const byPriority = (left: CrossSellCandidate, right: CrossSellCandidate): number => {
    const availabilityDelta = Number(right.available) - Number(left.available);
    if (availabilityDelta !== 0) return availabilityDelta;
    const dateDelta = right.createdAt.getTime() - left.createdAt.getTime();
    if (dateDelta !== 0) return dateDelta;
    return left.slug.localeCompare(right.slug);
  };

  const currentBrand = current.brandName ?? current.brand;
  const sameBrand: CrossSellCandidate[] = [];
  const otherBrands: CrossSellCandidate[] = [];
  for (const candidate of candidates) {
    if (candidate.slug === current.slug) continue;
    if ((candidate.brandName ?? candidate.brand) === currentBrand) sameBrand.push(candidate);
    else otherBrands.push(candidate);
  }
  sameBrand.sort(byPriority);
  otherBrands.sort(byPriority);

  const selected = sameBrand.slice(0, limit);
  if (selected.length < MIN_SAME_BRAND) {
    selected.push(...otherBrands.slice(0, limit - selected.length));
  }

  return selected.map(toProductCard);
}

function toProductCard(candidate: CrossSellCandidate): ProductCardData {
  return buildProductCardData({
    slug: candidate.slug,
    name: candidate.name,
    brand: candidate.brand,
    ...(candidate.brandName === undefined ? {} : { brandName: candidate.brandName }),
    available: candidate.available,
    priceLabel: candidate.priceLabel,
    ...(candidate.priceCents === undefined ? {} : { priceCents: candidate.priceCents }),
    ...(candidate.shortDescription === undefined
      ? {}
      : { shortDescription: candidate.shortDescription }),
    ...(candidate.benefits === undefined ? {} : { benefits: candidate.benefits }),
    ...(candidate.size === undefined ? {} : { size: candidate.size }),
    ...(candidate.skinTypes === undefined ? {} : { skinTypes: candidate.skinTypes }),
    ...(candidate.ratingAverage === undefined ? {} : { ratingAverage: candidate.ratingAverage }),
    ...(candidate.ratingCount === undefined ? {} : { ratingCount: candidate.ratingCount }),
    ...(candidate.compareAtPrice === undefined ? {} : { compareAtPrice: candidate.compareAtPrice }),
    ...(candidate.stockCount === undefined ? {} : { stockCount: candidate.stockCount }),
    ...(candidate.publishedAt === undefined ? {} : { publishedAt: candidate.publishedAt }),
  });
}

/**
 * Attaches the gallery cover (`position=1`) and hover image to each card from
 * a batch already read by `loadProductGalleries`. Cards without gallery images
 * are returned untouched, so a missing recommendation image never blocks the sheet.
 */
export function attachCovers(
  cards: readonly ProductCardData[],
  galleries: ReadonlyMap<string, readonly GalleryRow[]>,
): ProductCardData[] {
  return cards.map((card) => {
    const rows = galleries.get(card.slug);
    const cover = coverImageUrl(rows);
    const hover = hoverImageUrl(rows);
    if (cover === null && hover === null) return card;
    return {
      ...card,
      ...(cover === null ? {} : { image: cover }),
      ...(hover === null ? {} : { hoverImage: hover }),
    };
  });
}

/** One query: published, non-deleted candidate products, newest first. */
async function loadCrossSellCandidates(
  prisma: CrossSellCandidateReader,
  currentSlug: string,
): Promise<CrossSellCandidate[]> {
  return prisma.product.findMany({
    where: { published: true, deletedAt: null, slug: { not: currentSlug } },
    orderBy: [{ createdAt: 'desc' }, { slug: 'asc' }],
    // `brandRef` is intentionally omitted: loading it would add a relation
    // query and break the five-query PDP budget. The legacy text is the
    // cross-sell brand during the expand window.
    select: {
      slug: true,
      name: true,
      brand: true,
      available: true,
      priceLabel: true,
      priceCents: true,
      createdAt: true,
      // DD-CAT-03: card enrichment, still one query (no N+1).
      shortDescription: true,
      benefits: true,
      size: true,
      skinTypes: true,
      ratingAverage: true,
      ratingCount: true,
      compareAtPrice: true,
      stockCount: true,
      publishedAt: true,
    },
  });
}

export type ProductPageReader = Pick<
  PrismaClient,
  'product' | 'mediaAssignment' | 'review' | '$queryRaw'
>;

/** Raw row of the single PDP read: product + brand + facets + default variant. */
type ProductPageRawRow = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  brandId: string | null;
  brandName: string | null;
  shortDescription: string | null;
  description: string | null;
  instructions: string | null;
  precautions: string | null;
  benefits: string[];
  size: string | null;
  skinTypes: string[];
  usageTypes: string[];
  ingredients: string | null;
  priceLabel: string | null;
  priceCents: bigint | null;
  currency: string;
  taxRateBp: number;
  publishedAt: Date | null;
  available: boolean;
  published: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  createdAt: Date;
  updatedAt: Date;
  attributeValues: ProductAttributeValueDto[] | null;
  variant: {
    id: string;
    presentation: string | null;
    priceCents: string | null;
    compareAtPriceCents: string | null;
    isDefault: boolean;
    status: string;
  } | null;
};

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

  // DD-CAT-V2: ONE query for the product + resolved brand + facets + default
  // variant. `relationLoadStrategy` is not available in Prisma 6.19.3 at the
  // query level, so the joins are written explicitly to stay within the
  // five-query PDP budget.
  const rows = await prisma.$queryRaw<ProductPageRawRow[]>`
    SELECT
      p.id, p.slug, p.name, p.brand,
      b.id AS "brandId", b.name AS "brandName",
      p."shortDescription", p.description, p.instructions, p.precautions,
      p.benefits, p.size, p."skinTypes", p."usageTypes", p.ingredients,
      p."priceLabel", p."priceCents", p.currency, p."taxRateBp", p."publishedAt",
      p.available, p.published, p."seoTitle", p."seoDescription",
      p."createdAt", p."updatedAt",
      COALESCE((
        SELECT json_agg(json_build_object(
                   'attributeCode', a.code,
                   'valueCode', av.code,
                   'label', av.label
                 ) ORDER BY a.code, av.code)
          FROM "product_attribute_values" pav
          JOIN "attribute_values" av ON av.id = pav."attributeValueId"
          JOIN "attributes" a ON a.id = pav."attributeId"
         WHERE pav."productId" = p.id
      ), '[]'::json) AS "attributeValues",
      (SELECT json_build_object(
                 'id', v.id,
                 'presentation', v.presentation,
                 'priceCents', v."priceCents"::text,
                 'compareAtPriceCents', v."compareAtPriceCents"::text,
                 'isDefault', v.is_default,
                 'status', v.status
               )
         FROM "product_variants" v
        WHERE v."productId" = p.id AND v.is_default AND v.deleted_at IS NULL
        LIMIT 1) AS "variant"
      FROM "products" p
      LEFT JOIN "brands" b ON b.id = p."brandId" AND b.deleted_at IS NULL
     WHERE p.slug = ${parsedSlug} AND p.published AND p."deletedAt" IS NULL
     LIMIT 1
  `;
  const raw = rows[0];
  if (raw === undefined) return null;

  const productRow: ProductRow = {
    id: raw.id,
    slug: raw.slug,
    name: raw.name,
    brand: raw.brand,
    brandId: raw.brandId,
    brandName: raw.brandName ?? raw.brand,
    shortDescription: raw.shortDescription,
    description: raw.description,
    instructions: raw.instructions,
    precautions: raw.precautions,
    benefits: raw.benefits ?? [],
    size: raw.size,
    skinTypes: (raw.skinTypes ?? []) as SkinTypeValue[],
    usageTypes: (raw.usageTypes ?? []) as UsageTypeValue[],
    ingredients: raw.ingredients,
    priceLabel: raw.priceLabel,
    priceCents: raw.priceCents,
    currency: raw.currency,
    taxRateBp: raw.taxRateBp,
    publishedAt: raw.publishedAt,
    categoryIds: [],
    attributeValues: raw.attributeValues ?? [],
    variants: raw.variant ? [toPublicVariantDto(raw.variant)] : [],
    available: raw.available,
    published: raw.published,
    seoTitle: raw.seoTitle,
    seoDescription: raw.seoDescription,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };

  // DD-CAT-02 S1: candidates are read before the gallery batch so the sheet
  // and the cross-sell share one gallery query (RNF-F2-01: five queries max).
  // A cross-sell failure degrades silently; the sheet itself is unaffected.
  let candidates: CrossSellCandidate[] = [];
  try {
    candidates = await loadCrossSellCandidates(prisma, productRow.slug);
  } catch (error) {
    const log = options.log ?? ((entry) => console.warn(JSON.stringify(entry)));
    log({
      component: 'loadPublishedProductBySlug',
      event: 'cross_sell_read_failed',
      requestId: options.requestId ?? crypto.randomUUID(),
      productSlug: productRow.slug,
      errorType: safeErrorType(error),
    });
  }

  const related = buildCrossSell(candidates, {
    slug: productRow.slug,
    brand: productRow.brandName ?? productRow.brand,
    brandName: productRow.brandName ?? productRow.brand,
  });
  const galleries = await loadProductGalleries(prisma, [
    productRow.slug,
    ...related.map((card) => card.slug),
  ]);
  const gallery = [...(galleries.get(productRow.slug) ?? [])]
    .sort((left, right) => left.position - right.position)
    .map(toGalleryItemDto);
  const relatedWithImages = attachCovers(related, galleries);

  let reviews: ProductPageReviews = {
    summary: EMPTY_REVIEW_SUMMARY,
    items: [],
    totalApproved: 0,
  };

  try {
    const approvedWhere = { productId: productRow.id, status: 'APPROVED' } as const;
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
      productSlug: productRow.slug,
      errorType: safeErrorType(error),
    });
  }

  return {
    product: toProductPageProduct(productRow),
    gallery,
    reviews,
    related: relatedWithImages,
  };
}

/**
 * DD-CAT-V2 M3: keeps `product_attribute_values` in sync with the legacy
 * `skinTypes` / `usageTypes` arrays while the dual-write window is open.
 * `replace` removes the previous skin/usage rows first (PATCH); the POST path
 * passes `false` because the product is new.
 */
export async function syncLegacyFacetArrays(
  tx: Prisma.TransactionClient,
  productId: string,
  skinTypes: readonly string[],
  usageTypes: readonly string[],
  options: { replace: boolean },
): Promise<void> {
  const attributes = await tx.attribute.findMany({
    where: { code: { in: ['skin_type', 'usage_type'] } },
    select: { id: true, code: true },
  });
  const skinAttribute = attributes.find((attribute) => attribute.code === 'skin_type');
  const usageAttribute = attributes.find((attribute) => attribute.code === 'usage_type');
  const attributeIds = [skinAttribute?.id, usageAttribute?.id].filter(
    (id): id is string => id !== undefined,
  );
  if (attributeIds.length === 0) return;

  if (options.replace) {
    await tx.productAttributeValue.deleteMany({
      where: { productId, attributeId: { in: attributeIds } },
    });
  }

  const requested = [
    ...skinTypes.map((code) => ({ attributeId: skinAttribute?.id, code })),
    ...usageTypes.map((code) => ({ attributeId: usageAttribute?.id, code })),
  ].filter(
    (entry): entry is { attributeId: string; code: string } => entry.attributeId !== undefined,
  );
  if (requested.length === 0) return;

  const values = await tx.attributeValue.findMany({
    where: { OR: requested.map(({ attributeId, code }) => ({ attributeId, code })) },
    select: { id: true, attributeId: true, code: true },
  });
  const known = new Map(values.map((value) => [`${value.attributeId}:${value.code}`, value.id]));
  for (const entry of requested) {
    const attributeValueId = known.get(`${entry.attributeId}:${entry.code}`);
    if (attributeValueId === undefined) continue;
    await tx.productAttributeValue.create({
      data: {
        productId,
        attributeId: entry.attributeId,
        attributeValueId,
      },
    });
  }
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
