import { describe, expect, it } from 'vitest';

import type { GalleryItemDto } from '../../lib/admin-api';
import {
  buildProductJsonLd,
  buildProductMetadata,
  serializeProductJsonLd,
  toAbsoluteImageUrl,
} from '../../lib/product-seo';

const SITE_URL = 'https://tienda.example.com';

function gallery(overrides: Partial<GalleryItemDto> = {}): GalleryItemDto {
  return {
    mediaId: '223e4567-e89b-12d3-a456-426614174000',
    url: '/productos/crema.jpg',
    position: 1,
    alt: 'Crema facial',
    mimeType: 'image/jpeg',
    width: 800,
    height: 1000,
    bytes: 1000,
    ...overrides,
  };
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    product: {
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      seoTitle: null,
      seoDescription: null,
      shortDescription: 'Piel seca',
    },
    gallery: [gallery()],
    siteUrl: SITE_URL,
    indexable: false,
    ...overrides,
  };
}

describe('buildProductMetadata', () => {
  it('keeps noindex while STORE_INDEXABLE is off and builds canonical/OG', () => {
    const metadata = buildProductMetadata(input());

    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates?.canonical).toBe('/productos/crema-facial');
    expect(metadata.title).toBe("Crema facial — D'Adriana | D'Adriana Tienda");
    expect(metadata.description).toBe('Piel seca');
    expect(metadata.openGraph).toMatchObject({ type: 'website' });
    expect(metadata.openGraph?.url).toBe(`${SITE_URL}/productos/crema-facial`);
    expect(metadata.openGraph?.images).toEqual([
      {
        url: `${SITE_URL}/productos/crema.jpg`,
        alt: 'Crema facial',
        width: 800,
        height: 1000,
      },
    ]);
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image' });
    expect(metadata.twitter?.images).toEqual([
      { url: `${SITE_URL}/productos/crema.jpg`, alt: 'Crema facial', width: 800, height: 1000 },
    ]);
  });

  it('indexes the sheet only when the flag is on', () => {
    expect(buildProductMetadata(input({ indexable: true })).robots).toEqual({
      index: true,
      follow: true,
    });
  });

  it('prefers the SEO fields and falls back to the site description', () => {
    const metadata = buildProductMetadata(
      input({
        product: {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          seoTitle: 'Crema facial | SEO',
          seoDescription: 'Descripción SEO',
          shortDescription: 'Piel seca',
        },
      }),
    );

    expect(metadata.title).toBe('Crema facial | SEO');
    expect(metadata.description).toBe('Descripción SEO');

    const fallback = buildProductMetadata(
      input({
        product: {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          seoTitle: null,
          seoDescription: null,
          shortDescription: null,
        },
      }),
    );
    expect(fallback.description).toContain("D'Adriana Tienda");
  });

  it('skips a disallowed first image and uses the first allowed one', () => {
    const metadata = buildProductMetadata(
      input({
        gallery: [
          gallery({ url: 'https://evil.example/crema.jpg', alt: 'Imagen ajena' }),
          gallery({
            mediaId: '223e4567-e89b-12d3-a456-426614174001',
            url: '/productos/crema-2.jpg',
            alt: 'Segunda imagen',
          }),
        ],
      }),
    );

    expect(metadata.openGraph?.images).toEqual([
      {
        url: `${SITE_URL}/productos/crema-2.jpg`,
        alt: 'Segunda imagen',
        width: 800,
        height: 1000,
      },
    ]);
    expect(metadata.twitter?.images).toEqual([
      {
        url: `${SITE_URL}/productos/crema-2.jpg`,
        alt: 'Segunda imagen',
        width: 800,
        height: 1000,
      },
    ]);
  });

  it('falls back to the site image when no gallery image is allowed', () => {
    const metadata = buildProductMetadata(
      input({
        gallery: [gallery({ url: '//evil.example/crema.jpg' })],
        fallbackImage: { url: '/brand/og-image.png', alt: 'OG del sitio' },
      }),
    );

    expect(metadata.openGraph?.images).toEqual([
      { url: `${SITE_URL}/brand/og-image.png`, alt: 'OG del sitio' },
    ]);
  });

  it('uses the fallback OG image when the gallery is empty', () => {
    const metadata = buildProductMetadata(
      input({
        gallery: [],
        fallbackImage: { url: '/brand/og-image.png', alt: 'OG del sitio' },
      }),
    );

    expect(metadata.openGraph?.images).toEqual([
      { url: `${SITE_URL}/brand/og-image.png`, alt: 'OG del sitio' },
    ]);
  });

  it('omits the image when there is no gallery and no fallback', () => {
    const metadata = buildProductMetadata(input({ gallery: [] }));
    expect(metadata.openGraph?.images).toBeUndefined();
    expect(metadata.twitter?.images).toBeUndefined();
  });
});

describe('buildProductJsonLd', () => {
  it('omits aggregateRating when there are no approved reviews', () => {
    const jsonLd = buildProductJsonLd(input());
    expect(jsonLd.aggregateRating).toBeUndefined();
    expect(jsonLd['@type']).toBe('Product');
    expect(jsonLd.brand).toEqual({ '@type': 'Brand', name: "D'Adriana" });
    expect(jsonLd.url).toBe(`${SITE_URL}/productos/crema-facial`);
    expect(jsonLd.inLanguage).toBe('es-CO');
    expect(jsonLd.image).toEqual([`${SITE_URL}/productos/crema.jpg`]);
  });

  it('adds aggregateRating only with reviews and an average', () => {
    const jsonLd = buildProductJsonLd(input({ reviews: { average: 4.3, count: 7 } }));
    expect(jsonLd.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.3,
      reviewCount: 7,
    });

    const zeroCount = buildProductJsonLd(input({ reviews: { average: 5, count: 0 } }));
    expect(zeroCount.aggregateRating).toBeUndefined();

    const nullAverage = buildProductJsonLd(input({ reviews: { average: null, count: 3 } }));
    expect(nullAverage.aggregateRating).toBeUndefined();
  });

  it('escapes `<` so a product name cannot close the script tag', () => {
    const serialized = serializeProductJsonLd(
      buildProductJsonLd(
        input({
          product: {
            slug: 'x',
            name: 'Crema </script><script>alert(1)</script>',
            brand: "D'Adriana",
            seoTitle: null,
            seoDescription: null,
            shortDescription: null,
          },
        }),
      ),
    );

    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script>');
  });
});

describe('toAbsoluteImageUrl', () => {
  it('resolves local paths and keeps absolute http(s) URLs', () => {
    expect(toAbsoluteImageUrl('/a.jpg', 'https://x.example/')).toBe('https://x.example/a.jpg');
    expect(toAbsoluteImageUrl('https://cdn.example/a.jpg', 'https://x.example')).toBe(
      'https://cdn.example/a.jpg',
    );
    expect(toAbsoluteImageUrl('//evil.example/a.jpg', 'https://x.example')).toBeNull();
    expect(toAbsoluteImageUrl('a.jpg', 'https://x.example')).toBeNull();
    expect(toAbsoluteImageUrl('', 'https://x.example')).toBeNull();
  });
});
