// DD-CAT-01 section 4.6: pure form state for the product admin screens.
//
// The client components own inputs and network calls; this module owns the
// mapping, validation and gallery ordering rules so they can be unit-tested
// without React. It stays client-safe: no `server-only` import and no Node API.

import type {
  GalleryItemDto,
  MediaItem,
  ProductDto,
  SkinTypeValue,
  UsageTypeValue,
} from './admin-api';

export type ProductFormState = {
  name: string;
  brand: string;
  slug: string;
  shortDescription: string;
  description: string;
  instructions: string;
  precautions: string;
  benefits: string[];
  size: string;
  skinTypes: SkinTypeValue[];
  usageTypes: UsageTypeValue[];
  ingredients: string;
  priceLabel: string;
  available: boolean;
  published: boolean;
  seoTitle: string;
  seoDescription: string;
  /** DD-CAT-V2: optional v2 fields; absent keeps the legacy form behaviour. */
  brandId?: string | null;
  brandName?: string;
  priceCents?: string;
  currency?: string;
  taxRateBp?: number;
  categoryIds?: string[];
  attributeValueIds?: string[];
  presentation?: string;
  /** DD-PROD-LINE-01 PL-M1: optional line assignment (`null` = unassign). */
  lineId?: string | null;
};

/** PATCH body: `null` means "clear the field", matching the API contract. */
export type ProductPatchBody = {
  name: string;
  brand: string;
  slug?: string;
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
  /** DD-CAT-V2: v2 fields; omitted when the legacy form does not manage them. */
  brandId?: string | null;
  priceCents?: string | null;
  currency?: string;
  taxRateBp?: number;
  categoryIds?: string[];
  attributeValueIds?: string[];
  presentation?: string | null;
  /** DD-PROD-LINE-01 PL-M1: omitted when the form does not manage lines. */
  lineId?: string | null;
};

export type GalleryPayload = {
  items: Array<{ mediaId: string; alt: string | null }>;
};

// Field-length guard for the client form. `PRODUCT_RULES` in
// `lib/product-catalog.ts` is the server source of truth, but that module is
// `server-only`; these mirrors must stay in sync with it (name 200, brand 120,
// long text 20000, SEO title 200, SEO description 400).
const NAME_MAX_LENGTH = 200;
const BRAND_MAX_LENGTH = 120;
const PRICE_LABEL_MAX_LENGTH = 60;
const LONG_TEXT_MAX_LENGTH = 20000;
const SEO_TITLE_MAX_LENGTH = 200;
const SEO_DESCRIPTION_MAX_LENGTH = 400;

/** Maps the wire DTO to the editable form state (null text becomes empty). */
export function productFormStateFromDto(product: ProductDto): ProductFormState {
  return {
    name: product.name,
    brand: product.brand,
    slug: product.slug,
    shortDescription: product.shortDescription ?? '',
    description: product.description ?? '',
    instructions: product.instructions ?? '',
    precautions: product.precautions ?? '',
    benefits: [...product.benefits],
    size: product.size ?? '',
    skinTypes: [...product.skinTypes],
    usageTypes: [...product.usageTypes],
    ingredients: product.ingredients ?? '',
    priceLabel: product.priceLabel ?? '',
    available: product.available,
    published: product.published,
    seoTitle: product.seoTitle ?? '',
    seoDescription: product.seoDescription ?? '',
    brandId: product.brandId ?? null,
    brandName: product.brandName ?? product.brand,
    priceCents: product.priceCents ?? '',
    currency: product.currency ?? 'COP',
    taxRateBp: product.taxRateBp ?? 1900,
    categoryIds: [...(product.categoryIds ?? [])],
    // Facets are edited through the legacy `skinTypes`/`usageTypes` selectors;
    // `attributeValueIds` stays undefined so `buildProductPatchBody` never
    // sends it and a save cannot wipe the stored `product_attribute_values`.
    // `presentation` is derived from `size` on the server; the form has no
    // dedicated control, so it stays empty and is never sent.
    presentation: '',
    // DD-PROD-LINE-01 PL-M1: absent DTO fields stay absent so legacy forms and
    // existing `toEqual` contracts are unchanged.
    ...(product.lineId === undefined ? {} : { lineId: product.lineId }),
  };
}

function toNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds the PATCH body. The slug is only included when the caller knows the
 * product is a draft: a published product cannot change it (`SLUG_IMMUTABLE`).
 */
export function buildProductPatchBody(
  state: ProductFormState,
  options: { includeSlug: boolean },
): ProductPatchBody {
  const body: ProductPatchBody = {
    name: state.name.trim(),
    brand: state.brand.trim(),
    shortDescription: toNull(state.shortDescription),
    description: toNull(state.description),
    instructions: toNull(state.instructions),
    precautions: toNull(state.precautions),
    benefits: state.benefits.map((benefit) => benefit.trim()).filter((benefit) => benefit.length > 0),
    size: toNull(state.size),
    skinTypes: [...state.skinTypes],
    usageTypes: [...state.usageTypes],
    ingredients: toNull(state.ingredients),
    priceLabel: toNull(state.priceLabel),
    available: state.available,
    published: state.published,
    seoTitle: toNull(state.seoTitle),
    seoDescription: toNull(state.seoDescription),
  };
  if (options.includeSlug) body.slug = state.slug.trim();
  // DD-CAT-V2 M1: the brand is resolved/created from the text input. The
  // stored `brandId` is intentionally NOT sent: the server gives `brandId`
  // precedence over `brand`, so sending it would silently ignore an edited
  // brand name.
  // DD-CAT-V2 M4: `priceCents` is read-only in the UI and derived from
  // `priceLabel` on the server; the form never sends a manual value.
  if (state.currency !== undefined) body.currency = state.currency;
  if (state.taxRateBp !== undefined) body.taxRateBp = state.taxRateBp;
  if (state.categoryIds !== undefined) body.categoryIds = [...state.categoryIds];
  // DD-PROD-LINE-01 PL-M1: propagate a managed line (including `null` to
  // unassign); never send `null` by default.
  if (state.lineId !== undefined) body.lineId = state.lineId;
  // Facets stay untouched unless the form explicitly manages them, so a save
  // can never wipe the stored `product_attribute_values`.
  if (state.attributeValueIds !== undefined) {
    body.attributeValueIds = [...state.attributeValueIds];
  }
  // DD-CAT-V2 M5: `size` feeds the default variant; `presentation` has no
  // form control, so it is intentionally omitted instead of sent as null.
  return body;
}

/** Client-side guard mirrored by `parseProductPayload`; returns Spanish copy. */
export function validateProductForm(state: ProductFormState): string | null {
  if (state.name.trim().length === 0) return 'El nombre es obligatorio.';
  if (state.brand.trim().length === 0) return 'La marca es obligatoria.';
  if (state.slug.trim().length === 0) return 'El slug es obligatorio.';
  if (state.name.trim().length > NAME_MAX_LENGTH) {
    return `El nombre debe tener ${NAME_MAX_LENGTH} caracteres o menos.`;
  }
  if (state.brand.trim().length > BRAND_MAX_LENGTH) {
    return `La marca debe tener ${BRAND_MAX_LENGTH} caracteres o menos.`;
  }
  if (state.priceLabel.trim().length > PRICE_LABEL_MAX_LENGTH) {
    return `El precio debe tener ${PRICE_LABEL_MAX_LENGTH} caracteres o menos.`;
  }
  if (state.description.trim().length > LONG_TEXT_MAX_LENGTH) {
    return 'La descripción es demasiado larga.';
  }
  if (state.ingredients.trim().length > LONG_TEXT_MAX_LENGTH) {
    return 'Los ingredientes son demasiado largos.';
  }
  if (state.seoTitle.trim().length > SEO_TITLE_MAX_LENGTH) {
    return `El título SEO debe tener ${SEO_TITLE_MAX_LENGTH} caracteres o menos.`;
  }
  if (state.seoDescription.trim().length > SEO_DESCRIPTION_MAX_LENGTH) {
    return `La descripción SEO debe tener ${SEO_DESCRIPTION_MAX_LENGTH} caracteres o menos.`;
  }
  if (state.benefits.length > 5) return 'Puedes añadir como máximo 5 beneficios.';
  if (state.benefits.some((benefit) => benefit.trim().length > 140)) {
    return 'Cada beneficio debe tener 140 caracteres o menos.';
  }
  const normalized = state.benefits.map((benefit) => benefit.trim().toLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    return 'Los beneficios no pueden repetirse.';
  }
  if (state.size.trim().length > 40) {
    return 'La presentación debe tener 40 caracteres o menos.';
  }
  if (state.instructions.length > 20000) {
    return 'Las indicaciones de uso son demasiado largas.';
  }
  if (state.precautions.length > 20000) {
    return 'Las precauciones son demasiado largas.';
  }
  return null;
}

export function galleryMediaIdSet(items: readonly GalleryItemDto[]): Set<string> {
  return new Set(items.map((item) => item.mediaId));
}

/** Appends a library medium, refusing duplicates; position follows the order. */
export function addGalleryItem(
  items: readonly GalleryItemDto[],
  media: MediaItem,
): GalleryItemDto[] {
  if (galleryMediaIdSet(items).has(media.id)) return [...items];
  const entry: GalleryItemDto = {
    mediaId: media.id,
    url: media.url,
    position: items.length + 1,
    alt: null,
    mimeType: media.mimeType,
    width: media.width,
    height: media.height,
    bytes: media.bytes,
  };
  return [...items, entry];
}

/** Removes one item and renumbers positions 1..N. */
export function removeGalleryItem(
  items: readonly GalleryItemDto[],
  mediaId: string,
): GalleryItemDto[] {
  return items
    .filter((item) => item.mediaId !== mediaId)
    .map((item, index) => ({ ...item, position: index + 1 }));
}

/** Moves an item by `delta` positions, clamping at the edges and renumbering. */
export function moveGalleryItem(
  items: readonly GalleryItemDto[],
  index: number,
  delta: number,
): GalleryItemDto[] {
  const target = index + delta;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(index, 1);
  if (moved === undefined) return [...items];
  next.splice(target, 0, moved);
  return next.map((item, position) => ({ ...item, position: position + 1 }));
}

export function updateGalleryAlt(
  items: readonly GalleryItemDto[],
  mediaId: string,
  alt: string,
): GalleryItemDto[] {
  return items.map((item) => (item.mediaId === mediaId ? { ...item, alt } : item));
}

/** Builds the atomic gallery replacement body sent to `PUT .../gallery`. */
export function buildGalleryPayload(items: readonly GalleryItemDto[]): GalleryPayload {
  return {
    items: items.map((item) => ({ mediaId: item.mediaId, alt: toNull(item.alt ?? '') })),
  };
}
