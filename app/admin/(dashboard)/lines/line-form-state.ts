// DD-PROD-LINE-01 §4.6: pure form state, validation and mutation payload for
// the product-line admin screens. Client-safe: no server-only imports.

import type { ProductLineDto, ProductLineMutationBody } from '@/lib/admin-api';

export const LINE_SLUG_PATTERN = /^[a-z0-9-]{1,140}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_POSITION = 2_147_483_647;

export type LineFormMode = 'create' | 'edit';

export type LineFormState = {
  name: string;
  slug: string;
  description: string;
  bannerMediaId: string | null;
  mobileBannerMediaId: string | null;
  bannerAlt: string;
  isActive: boolean;
  position: string;
  seoTitle: string;
  seoDescription: string;
  /** Only used on creation: omitted lets the server resolve the single live brand. */
  brandId: string;
};

export function emptyLineFormState(): LineFormState {
  return {
    name: '',
    slug: '',
    description: '',
    bannerMediaId: null,
    mobileBannerMediaId: null,
    bannerAlt: '',
    isActive: true,
    position: '0',
    seoTitle: '',
    seoDescription: '',
    brandId: '',
  };
}

/**
 * The public DTO resolves `banner.alt` with a fallback to `line.name` when the
 * stored `bannerAlt` is blank, so that fallback is treated as "no custom alt".
 */
function resolvedBannerAlt(line: ProductLineDto): string {
  if (line.banner === null || line.banner.alt === line.name) return '';
  return line.banner.alt;
}

export function lineFormStateFromDto(line: ProductLineDto): LineFormState {
  return {
    name: line.name,
    slug: line.slug,
    description: line.description ?? '',
    bannerMediaId: line.banner?.mediaId ?? null,
    mobileBannerMediaId: line.mobileBanner?.mediaId ?? null,
    bannerAlt: resolvedBannerAlt(line),
    isActive: line.isActive,
    position: String(line.position),
    seoTitle: line.seoTitle ?? '',
    seoDescription: line.seoDescription ?? '',
    brandId: line.brandId,
  };
}

function toNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds a mutation body. On creation a blank slug is omitted so the server
 * proposes one from the name; on edit the slug is only sent when it changed
 * (a line with published products cannot change its slug).
 * `brandId` is never sent on edit: changing a line's brand with products is
 * forbidden and the product selector is scoped to the stored brand.
 */
export function buildLineMutationBody(
  state: LineFormState,
  mode: LineFormMode,
  initial: ProductLineDto | null = null,
): ProductLineMutationBody {
  const body: ProductLineMutationBody = {
    name: state.name.trim(),
    description: toNull(state.description),
    bannerMediaId: state.bannerMediaId,
    mobileBannerMediaId: state.mobileBannerMediaId,
    isActive: state.isActive,
    position: Number.parseInt(state.position.trim(), 10),
    seoTitle: toNull(state.seoTitle),
    seoDescription: toNull(state.seoDescription),
  };
  const slug = state.slug.trim();
  if (mode === 'create') {
    if (slug.length > 0) body.slug = slug;
    body.bannerAlt = toNull(state.bannerAlt);
    const brandId = state.brandId.trim();
    if (brandId.length > 0) body.brandId = brandId;
  } else if (initial !== null) {
    if (slug !== initial.slug) body.slug = slug;
    // Only overwrite the stored alt when the operator actually edited it.
    if (state.bannerAlt.trim() !== resolvedBannerAlt(initial)) {
      body.bannerAlt = toNull(state.bannerAlt);
    }
  }
  return body;
}

/** Client-side guard mirroring `PRODUCT_LINE_RULES`; returns Spanish copy. */
export function validateLineForm(state: LineFormState, mode: LineFormMode): string | null {
  const name = state.name.trim();
  if (name.length === 0) return 'El nombre es obligatorio.';
  if (name.length > 140) return 'El nombre debe tener 140 caracteres o menos.';

  const slug = state.slug.trim();
  if (mode === 'edit' && slug.length === 0) return 'El slug es obligatorio.';
  if (slug.length > 0 && !LINE_SLUG_PATTERN.test(slug)) {
    return 'El slug solo puede contener letras minúsculas, números y guiones (máximo 140 caracteres).';
  }

  if (state.description.length > 20000) return 'La descripción es demasiado larga.';
  if (state.bannerAlt.length > 255) {
    return 'El texto alternativo debe tener 255 caracteres o menos.';
  }
  if (state.seoTitle.length > 200) {
    return 'El título SEO debe tener 200 caracteres o menos.';
  }
  if (state.seoDescription.length > 400) {
    return 'La descripción SEO debe tener 400 caracteres o menos.';
  }
  const position = state.position.trim();
  if (!/^\d+$/.test(position) || Number.parseInt(position, 10) > MAX_POSITION) {
    return `La posición debe ser un número entero entre 0 y ${MAX_POSITION}.`;
  }
  if (mode === 'create') {
    const brandId = state.brandId.trim();
    if (brandId.length === 0) {
      return 'Selecciona la marca de la línea.';
    }
    if (!UUID_PATTERN.test(brandId)) {
      return 'El identificador de marca no es válido.';
    }
  }
  return null;
}
