// DD-CAT-02 section 4.5.4: product metadata, Open Graph and JSON-LD.
//
// Pure module (no Prisma, no React) so the PDP server component, the storefront
// and unit tests share exactly the same contract. `aggregateRating` is emitted
// only when at least one approved review exists: a product without reviews must
// never advertise an invented rating.
//
// DD-CAT-V2 M4: the structured price is deliberately NOT part of this SEO
// contract. The approved JSON-LD/OG metadata has no `offers`/price field, so
// carrying `priceCents`/`currency` here would be dead input; adding price rich
// results would change the public metadata contract and needs its own DD (F3).

import type { Metadata } from 'next';

import type { GalleryItemDto } from './admin-api';
import { isAllowedImageSource } from './media-image-source';
import { SITE_DESCRIPTION, SITE_NAME } from './site-metadata';

export type ProductSeoImage = {
  url: string;
  alt: string;
  width?: number;
  height?: number;
};

export type ProductSeoReviewRating = {
  average: number | null;
  count: number;
};

export type ProductMetadataInput = {
  product: {
    slug: string;
    name: string;
    /** Legacy free-text brand; `brandName` (DD-CAT-V2 M1) wins when present. */
    brand: string;
    brandName?: string;
    seoTitle: string | null;
    seoDescription: string | null;
    shortDescription: string | null;
  };
  gallery: readonly GalleryItemDto[];
  /** Canonical public origin, without a trailing slash. */
  siteUrl: string;
  /** `STORE_INDEXABLE === 'true'`; `false` keeps the pre-launch `noindex`. */
  indexable: boolean;
  reviews?: ProductSeoReviewRating;
  /** Site-level OG image used when the product has no gallery image. */
  fallbackImage?: ProductSeoImage;
};

function nonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves a stored image reference to an absolute URL. Local paths are
 * resolved against the canonical origin; absolute `http(s)` URLs are kept.
 * Anything else (protocol-relative, malformed) is rejected so an OG tag can
 * never point at an unexpected origin.
 */
export function toAbsoluteImageUrl(url: string, siteUrl: string): string | null {
  const trimmed = url.trim();
  if (trimmed.length === 0) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  // Protocol-relative URLs inherit the page scheme and could point anywhere.
  if (trimmed.startsWith('//')) return null;
  if (trimmed.startsWith('/')) {
    return `${siteUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  return null;
}

function resolveSeoImage(
  input: ProductMetadataInput,
): ProductSeoImage | null {
  // The OG/JSON-LD image must come from the same allowlist the renderer and the
  // next/image loader enforce; the first gallery item that passes it wins. A
  // foreign or malformed source is skipped instead of being advertised.
  const firstAllowed = input.gallery.find((item) => isAllowedImageSource(item.url));
  if (firstAllowed !== undefined) {
    const url = toAbsoluteImageUrl(firstAllowed.url, input.siteUrl);
    if (url !== null) {
      return {
        url,
        alt: nonEmpty(firstAllowed.alt) ?? input.product.name,
        width: firstAllowed.width,
        height: firstAllowed.height,
      };
    }
  }
  const fallback = input.fallbackImage;
  if (fallback === undefined) return null;
  const url = toAbsoluteImageUrl(fallback.url, input.siteUrl);
  if (url === null) return null;
  return {
    url,
    alt: fallback.alt,
    ...(fallback.width === undefined ? {} : { width: fallback.width }),
    ...(fallback.height === undefined ? {} : { height: fallback.height }),
  };
}

function brandOf(input: ProductMetadataInput): string {
  return nonEmpty(input.product.brandName) ?? input.product.brand;
}

function resolveTitle(input: ProductMetadataInput): string {
  return (
    nonEmpty(input.product.seoTitle) ??
    `${input.product.name} — ${brandOf(input)} | ${SITE_NAME}`
  );
}

function resolveDescription(input: ProductMetadataInput): string {
  return (
    nonEmpty(input.product.seoDescription) ??
    nonEmpty(input.product.shortDescription) ??
    SITE_DESCRIPTION
  );
}

function toOpenGraphImage(image: ProductSeoImage): {
  url: string;
  alt: string;
  width?: number;
  height?: number;
} {
  return {
    url: image.url,
    alt: image.alt,
    ...(image.width === undefined ? {} : { width: image.width }),
    ...(image.height === undefined ? {} : { height: image.height }),
  };
}

/** Builds the PDP `Metadata`: title, description, canonical, OG, Twitter, robots. */
export function buildProductMetadata(input: ProductMetadataInput): Metadata {
  const title = resolveTitle(input);
  const description = resolveDescription(input);
  const canonicalPath = `/productos/${input.product.slug}`;
  const canonicalUrl = `${input.siteUrl.replace(/\/+$/, '')}${canonicalPath}`;
  const image = resolveSeoImage(input);

  return {
    metadataBase: new URL(input.siteUrl),
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      type: 'website',
      url: canonicalUrl,
      title,
      description,
      siteName: SITE_NAME,
      locale: 'es_CO',
      ...(image === null ? {} : { images: [toOpenGraphImage(image)] }),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      ...(image === null
        ? {}
        : {
            images: [
              {
                url: image.url,
                alt: image.alt,
                ...(image.width === undefined ? {} : { width: image.width }),
                ...(image.height === undefined ? {} : { height: image.height }),
              },
            ],
          }),
    },
    robots: { index: input.indexable, follow: input.indexable },
  };
}

/**
 * Builds the `Product` JSON-LD object. `aggregateRating` is included only when
 * there is at least one approved review with a numeric average.
 */
export function buildProductJsonLd(
  input: ProductMetadataInput,
): Record<string, unknown> {
  const productDescription =
    nonEmpty(input.product.seoDescription) ?? nonEmpty(input.product.shortDescription);
  const image = resolveSeoImage(input);
  const jsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: input.product.name,
    brand: { '@type': 'Brand', name: brandOf(input) },
    url: `${input.siteUrl.replace(/\/+$/, '')}/productos/${input.product.slug}`,
    inLanguage: 'es-CO',
  };
  if (productDescription !== null) jsonLd.description = productDescription;
  if (image !== null) jsonLd.image = [image.url];

  const reviews = input.reviews;
  if (reviews !== undefined && reviews.count > 0 && reviews.average !== null) {
    jsonLd.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: reviews.average,
      reviewCount: reviews.count,
    };
  }
  return jsonLd;
}

/**
 * Serializes JSON-LD for an inline `<script>`. Escaping `<` keeps a malicious
 * product name from closing the script tag (the CSP is report-only today, so
 * this is the only inline-script hardening in place; see D-F2-11).
 */
export function serializeProductJsonLd(value: Record<string, unknown>): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
