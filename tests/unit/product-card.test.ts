import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  buildCrossSell,
  buildPresentationLabel,
  buildProductCardData,
  resolveProductBadge,
  resolveSelections,
  type CatalogCard,
  type CrossSellCandidate,
} from '../../lib/product-catalog';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('resolveProductBadge', () => {
  it('gives out_of_stock the highest precedence', () => {
    expect(
      resolveProductBadge({
        available: false,
        compareAtPrice: '$ 90.000',
        stockCount: 1,
        publishedAt: new Date(Date.now() - DAY_MS),
      }),
    ).toBe('out_of_stock');
  });

  it('uses sale when a compare-at price exists', () => {
    expect(
      resolveProductBadge({ available: true, compareAtPrice: '$ 90.000' }),
    ).toBe('sale');
    expect(resolveProductBadge({ available: true, compareAtPrice: '   ' })).toBeNull();
  });

  it('uses new only for products published in the last 30 days', () => {
    expect(
      resolveProductBadge({ available: true, publishedAt: new Date(Date.now() - 10 * DAY_MS) }),
    ).toBe('new');
    expect(
      resolveProductBadge({ available: true, publishedAt: new Date(Date.now() - 31 * DAY_MS) }),
    ).toBeNull();
    expect(resolveProductBadge({ available: true, publishedAt: null })).toBeNull();
  });

  it('uses low_stock for a stockCount of five or less', () => {
    expect(resolveProductBadge({ available: true, stockCount: 5 })).toBe('low_stock');
    expect(resolveProductBadge({ available: true, stockCount: 0 })).toBe('low_stock');
    expect(resolveProductBadge({ available: true, stockCount: 6 })).toBeNull();
    expect(resolveProductBadge({ available: true, stockCount: null })).toBeNull();
  });

  it('returns null when nothing applies', () => {
    expect(resolveProductBadge({ available: true })).toBeNull();
  });
});

describe('buildPresentationLabel', () => {
  it('joins size and skin types with the middle dot', () => {
    expect(
      buildPresentationLabel({ size: ' 400 ml ', skinTypes: ['DRY', 'SENSITIVE'] }),
    ).toBe('400 ml · Seca, Sensible');
  });

  it('uses whichever part exists', () => {
    expect(buildPresentationLabel({ size: '400 ml', skinTypes: [] })).toBe('400 ml');
    expect(buildPresentationLabel({ size: null, skinTypes: ['OILY'] })).toBe('Grasa');
  });

  it('returns null when there is no presentation data', () => {
    expect(buildPresentationLabel({ size: null, skinTypes: [] })).toBeNull();
    expect(buildPresentationLabel({ size: '   ', skinTypes: null })).toBeNull();
  });
});

describe('buildProductCardData', () => {
  it('maps the benefit, presentation, badge, rating and price fields', () => {
    const card = buildProductCardData({
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      available: true,
      priceLabel: '$ 45.000',
      benefits: ['Hidrata', 'Nutre'],
      size: '400 ml',
      skinTypes: ['DRY'],
      ratingAverage: 4.6,
      ratingCount: 12,
      compareAtPrice: '$ 60.000',
      stockCount: 4,
      publishedAt: new Date('2026-12-15T10:00:00.000Z'),
    });

    expect(card).toEqual({
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      availability: 'available',
      priceLabel: '$ 45.000',
      benefit: 'Hidrata',
      presentationLabel: '400 ml · Seca',
      size: '400 ml',
      skinTypeLabel: 'Seca',
      ratingAverage: 4.6,
      ratingCount: 12,
      badge: 'sale',
      publishedAt: '2026-12-15T10:00:00.000Z',
      compareAtPrice: '$ 60.000',
    });
  });

  it('falls back to the short description and omits missing blocks', () => {
    const card = buildProductCardData({
      slug: 'sin-beneficio',
      name: 'Sin beneficio',
      brand: 'Marca',
      available: false,
      priceLabel: null,
      shortDescription: 'Piel seca',
    });
    expect(card).toEqual({
      slug: 'sin-beneficio',
      name: 'Sin beneficio',
      brand: 'Marca',
      availability: 'out_of_stock',
      benefit: 'Piel seca',
      badge: 'out_of_stock',
    });
  });

  it('only emits the rating when count >= 3 and average >= 4', () => {
    const visible = buildProductCardData({
      slug: 'a',
      name: 'A',
      brand: 'M',
      available: true,
      priceLabel: null,
      ratingAverage: 4,
      ratingCount: 3,
    });
    expect(visible.ratingAverage).toBe(4);
    expect(visible.ratingCount).toBe(3);

    const tooFew = buildProductCardData({
      slug: 'b',
      name: 'B',
      brand: 'M',
      available: true,
      priceLabel: null,
      ratingAverage: 5,
      ratingCount: 2,
    });
    expect(tooFew.ratingAverage).toBeUndefined();
    expect(tooFew.ratingCount).toBe(2);

    const tooLow = buildProductCardData({
      slug: 'c',
      name: 'C',
      brand: 'M',
      available: true,
      priceLabel: null,
      ratingAverage: 3.9,
      ratingCount: 5,
    });
    expect(tooLow.ratingAverage).toBeUndefined();
    expect(tooLow.ratingCount).toBe(5);
  });

  it('prefers the structured price and drops an unparsable label', () => {
    const structured = buildProductCardData({
      slug: 'a',
      name: 'A',
      brand: 'M',
      available: true,
      priceLabel: 'Precio en tienda',
      priceCents: 4_500_000n,
    });
    expect(structured.priceLabel).toBe('$ 45.000');

    const fallback = buildProductCardData({
      slug: 'b',
      name: 'B',
      brand: 'M',
      available: true,
      priceLabel: '$ 1.000',
      priceCents: null,
    });
    expect(fallback.priceLabel).toBe('$ 1.000');

    const none = buildProductCardData({
      slug: 'c',
      name: 'C',
      brand: 'M',
      available: true,
      priceLabel: null,
      priceCents: null,
    });
    expect(none).not.toHaveProperty('priceLabel');
  });
});

describe('DD-CAT-03 loader enrichment', () => {
  it('resolveSelections carries the enriched fields from the catalog row', () => {
    const catalog = new Map<string, CatalogCard>([
      [
        'crema-facial',
        {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          available: true,
          priceLabel: '$ 45.000',
          priceCents: 4_500_000n,
          shortDescription: 'Piel seca',
          benefits: ['Hidrata'],
          size: '400 ml',
          skinTypes: ['DRY'],
          ratingAverage: 4.6,
          ratingCount: 12,
          compareAtPrice: '$ 60.000',
          stockCount: 4,
          publishedAt: new Date('2026-12-15T10:00:00.000Z'),
        },
      ],
    ]);

    const resolved = resolveSelections(
      { mas_vendidos: [{ slug: 'crema-facial' }] },
      catalog,
      { includePrice: true, log: () => undefined },
    );

    expect(resolved.masVendidos[0]).toMatchObject({
      slug: 'crema-facial',
      priceLabel: '$ 45.000',
      benefit: 'Hidrata',
      presentationLabel: '400 ml · Seca',
      ratingAverage: 4.6,
      ratingCount: 12,
      badge: 'sale',
      compareAtPrice: '$ 60.000',
      publishedAt: '2026-12-15T10:00:00.000Z',
    });
  });

  it('keeps compareAtPrice behind the Home price flag', () => {
    const catalog = new Map<string, CatalogCard>([
      [
        'crema-facial',
        {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          available: true,
          priceLabel: '$ 45.000',
          compareAtPrice: '$ 60.000',
        },
      ],
    ]);
    const raw = { mas_vendidos: [{ slug: 'crema-facial' }] };

    const hidden = resolveSelections(raw, catalog, {
      includePrice: false,
      log: () => undefined,
    });
    expect(hidden.masVendidos[0]).not.toHaveProperty('priceLabel');
    expect(hidden.masVendidos[0]).not.toHaveProperty('compareAtPrice');

    const visible = resolveSelections(raw, catalog, {
      includePrice: true,
      log: () => undefined,
    });
    expect(visible.masVendidos[0]?.priceLabel).toBe('$ 45.000');
    expect(visible.masVendidos[0]?.compareAtPrice).toBe('$ 60.000');
  });

  it('buildCrossSell carries the enriched fields to the card', () => {
    const candidate: CrossSellCandidate = {
      slug: 'serum-facial',
      name: 'Sérum facial',
      brand: "D'Adriana",
      available: true,
      priceLabel: '$ 30.000',
      benefits: ['Ilumina'],
      size: '30 ml',
      skinTypes: ['MIXED'],
      ratingAverage: 4.2,
      ratingCount: 8,
      compareAtPrice: null,
      stockCount: null,
      publishedAt: null,
      createdAt: new Date('2026-12-10T10:00:00.000Z'),
    };

    const [card] = buildCrossSell([candidate], { slug: 'actual', brand: "D'Adriana" });
    expect(card).toMatchObject({
      slug: 'serum-facial',
      benefit: 'Ilumina',
      presentationLabel: '30 ml · Mixta',
      ratingAverage: 4.2,
      ratingCount: 8,
    });
    expect(card).not.toHaveProperty('badge');
  });
});
