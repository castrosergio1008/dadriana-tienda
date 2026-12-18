import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  formatPriceCents,
  parsePriceLabelToCents,
  resolveDisplayPrice,
} from '../../lib/price-format';
import {
  parseProductPayload,
  parseProductPatchPayload,
  toProductDto,
  toProductPageProduct,
  toPublicVariantDto,
  type ProductRow,
} from '../../lib/product-catalog';

describe('price helpers (DD-CAT-V2 M4)', () => {
  it('formats minor units as Colombian pesos', () => {
    expect(formatPriceCents(4_500_000n)).toBe('$ 45.000');
    expect(formatPriceCents(4_500_050)).toBe('$ 45.000,50');
    expect(formatPriceCents(100n)).toBe('$ 1');
  });

  it('keeps precision above 2^53 when the price travels as bigint', () => {
    expect(formatPriceCents(9_007_199_254_740_993n)).toBe('$ 90.071.992.547.409,93');
    // The Number mirror would round this to ...92 and lose the last cents.
    expect(formatPriceCents(BigInt(Number(9_007_199_254_740_993n)))).toBe(
      '$ 90.071.992.547.409,92',
    );
  });

  it('parses the documented labels and never throws', () => {
    expect(parsePriceLabelToCents('$ 45.000')).toBe(4_500_000n);
    expect(parsePriceLabelToCents('$ 1.234.567')).toBe(123_456_700n);
    expect(parsePriceLabelToCents('$ 45.000,50')).toBe(4_500_050n);
    expect(parsePriceLabelToCents('$ 1,234')).toBeNull();
    expect(parsePriceLabelToCents('$ 99999999999999999999')).toBeNull();
    expect(parsePriceLabelToCents('Precio en tienda')).toBeNull();
  });

  it('prefers the structured price and falls back to the label', () => {
    expect(resolveDisplayPrice(4_500_000n, '$ 45.000')).toBe('$ 45.000');
    expect(resolveDisplayPrice(null, '$ 45.000')).toBe('$ 45.000');
    expect(resolveDisplayPrice(null, '   ')).toBeNull();
    expect(resolveDisplayPrice(null, null)).toBeNull();
  });
});

describe('product payload v2', () => {
  it('accepts brandId without the legacy brand text', () => {
    const brandId = '11111111-1111-4111-8111-111111111111';
    const parsed = parseProductPayload({ name: 'Crema', brandId });
    expect(parsed).not.toBeInstanceOf(Error);
    if (parsed instanceof Error) return;
    expect(parsed.brandId).toBe(brandId);
    expect(parsed.brand).toBeUndefined();
  });

  it('still accepts the legacy brand text', () => {
    const parsed = parseProductPayload({ name: 'Crema', brand: 'Marca' });
    expect(parsed).not.toBeInstanceOf(Error);
    if (parsed instanceof Error) return;
    expect(parsed.brand).toBe('Marca');
  });

  it('requires brand or brandId', () => {
    const parsed = parseProductPayload({ name: 'Crema' });
    expect(parsed).toBeInstanceOf(Error);
  });

  it('validates priceCents, currency and taxRateBp', () => {
    const ok = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceCents: 1000,
      currency: 'COP',
      taxRateBp: 1900,
    });
    expect(ok).not.toBeInstanceOf(Error);

    expect(
      parseProductPayload({ name: 'Crema', brand: 'Marca', priceCents: -1 }),
    ).toBeInstanceOf(Error);
    expect(
      parseProductPayload({ name: 'Crema', brand: 'Marca', currency: 'USD' }),
    ).toBeInstanceOf(Error);
    expect(
      parseProductPayload({ name: 'Crema', brand: 'Marca', taxRateBp: 500 }),
    ).toBeInstanceOf(Error);
  });

  it('derives priceCents from priceLabel and honours an explicit value without a label', () => {
    const fromLabel = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceLabel: '$ 45.000,50',
    });
    expect(fromLabel).not.toBeInstanceOf(Error);
    if (fromLabel instanceof Error) return;
    expect(fromLabel.priceCents).toBe(4_500_050n);

    const explicit = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceCents: 2_000,
    });
    expect(explicit).not.toBeInstanceOf(Error);
    if (explicit instanceof Error) return;
    expect(explicit.priceCents).toBe(2_000);

    // The label wins when both are present, and an unparseable label clears it.
    const both = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceLabel: '$ 1.000',
      priceCents: 9,
    });
    expect(both).not.toBeInstanceOf(Error);
    if (both instanceof Error) return;
    expect(both.priceCents).toBe(100_000n);

    const unparseable = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceLabel: 'Precio en tienda',
    });
    expect(unparseable).not.toBeInstanceOf(Error);
    if (unparseable instanceof Error) return;
    expect(unparseable.priceCents).toBeNull();
  });

  it('validates uuid arrays', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const ok = parseProductPatchPayload({ categoryIds: [id], attributeValueIds: [id] });
    expect(ok).not.toBeInstanceOf(Error);
    expect(parseProductPatchPayload({ categoryIds: ['nope'] })).toBeInstanceOf(Error);
    expect(parseProductPatchPayload({ categoryIds: [id, id] })).toBeInstanceOf(Error);
  });
});

function row(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'crema',
    name: 'Crema',
    brand: "D'Adriana",
    shortDescription: null,
    description: null,
    instructions: null,
    precautions: null,
    benefits: [],
    size: '50ml',
    skinTypes: [],
    usageTypes: [],
    ingredients: null,
    priceLabel: '$ 45.000',
    available: true,
    published: false,
    seoTitle: null,
    seoDescription: null,
    createdAt: new Date('2026-12-15T00:00:00.000Z'),
    updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    ...overrides,
  };
}

describe('product page projection v2', () => {
  it('resolves brandName, structured price, facets and the default variant', () => {
    const page = toProductPageProduct(
      row({
        brandId: '22222222-2222-4222-8222-222222222222',
        brandName: 'Marca Resuelta',
        priceCents: 4_500_050n,
        currency: 'COP',
        taxRateBp: 1900,
        publishedAt: new Date('2026-12-15T00:00:00.000Z'),
        attributeValues: [{ attributeCode: 'skin_type', valueCode: 'DRY', label: 'Seca' }],
        variants: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            presentation: '50ml',
            priceCents: '4500050',
            compareAtPriceCents: null,
            isDefault: true,
            status: 'ACTIVE',
          },
        ],
      }),
    );

    expect(page.brand).toBe('Marca Resuelta');
    expect(page.brandName).toBe('Marca Resuelta');
    expect(page.priceCents).toBe('4500050');
    expect(page.currency).toBe('COP');
    expect(page.publishedAt).toBe('2026-12-15T00:00:00.000Z');
    expect(page.attributeValues).toEqual([
      { attributeCode: 'skin_type', valueCode: 'DRY', label: 'Seca' },
    ]);
    expect(page.variants).toHaveLength(1);
    expect(page.variants[0]?.presentation).toBe('50ml');
    expect(JSON.stringify(page.variants)).not.toContain('costCents');
  });
});

describe('product DTO v2', () => {
  it('emits brandName, structured price as string and variants', () => {
    const dto = toProductDto(
      row({
        brandId: '22222222-2222-4222-8222-222222222222',
        brandName: "D'Adriana",
        priceCents: 4_500_000n,
        currency: 'COP',
        taxRateBp: 1900,
        categoryIds: ['33333333-3333-4333-8333-333333333333'],
        attributeValues: [{ attributeCode: 'skin_type', valueCode: 'NORMAL', label: 'Normal' }],
        variants: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            presentation: '50ml',
            priceCents: '4500000',
            compareAtPriceCents: null,
            isDefault: true,
            status: 'ACTIVE',
          },
        ],
      }),
    );

    expect(dto.brand).toBe("D'Adriana");
    expect(dto.brandName).toBe("D'Adriana");
    expect(dto.brandId).toBe('22222222-2222-4222-8222-222222222222');
    expect(dto.priceCents).toBe('4500000');
    expect(dto.currency).toBe('COP');
    expect(dto.taxRateBp).toBe(1900);
    expect(dto.categoryIds).toEqual(['33333333-3333-4333-8333-333333333333']);
    expect(dto.attributeValues).toEqual([
      { attributeCode: 'skin_type', valueCode: 'NORMAL', label: 'Normal' },
    ]);
    expect(dto.variants).toHaveLength(1);
    expect(JSON.stringify(dto.variants)).not.toContain('costCents');
    expect(JSON.stringify(dto.variants)).not.toContain('sku');
  });

  it('public variant projection is an allowlist', () => {
    const dto = toPublicVariantDto({
      id: '44444444-4444-4444-8444-444444444444',
      presentation: '50ml',
      priceCents: 100n,
      compareAtPriceCents: null,
      isDefault: true,
      status: 'ACTIVE',
    });
    expect(Object.keys(dto).sort()).toEqual([
      'compareAtPriceCents',
      'id',
      'isDefault',
      'presentation',
      'priceCents',
      'status',
    ]);
    expect(dto.priceCents).toBe('100');
  });
});
