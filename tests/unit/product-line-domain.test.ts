import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ADMIN_ERROR_MESSAGES } from '../../lib/admin-api';
import {
  parseLineListQuery,
  parseProductLinePayload,
  parseProductLinePatchPayload,
  PRODUCT_LINE_RULES,
  resolveLineBrand,
  resolveProductLineForProduct,
  toProductLineDto,
  toProductLinePublicDto,
  type ProductLineRow,
} from '../../lib/product-lines';

const LINE_UUID = '11111111-1111-4111-8111-111111111111';
const BRAND_UUID = '22222222-2222-4222-8222-222222222222';
const MEDIA_UUID = '33333333-3333-4333-8333-333333333333';

function lineRow(overrides: Partial<ProductLineRow> = {}): ProductLineRow {
  return {
    id: LINE_UUID,
    brandId: BRAND_UUID,
    slug: 'cremas',
    name: 'Cremas',
    description: 'Cremas hidratantes',
    bannerMediaId: MEDIA_UUID,
    mobileBannerMediaId: null,
    bannerAlt: 'Banner de cremas',
    isActive: true,
    position: 3,
    seoTitle: 'Cremas BellSkin',
    seoDescription: 'Colección de cremas',
    createdAt: new Date('2026-12-23T00:00:00.000Z'),
    updatedAt: new Date('2026-12-23T00:00:00.000Z'),
    banner: {
      url: 'https://pub-example.r2.dev/cremas.jpg',
      width: 1200,
      height: 600,
    },
    mobileBanner: null,
    productCount: 7,
    ...overrides,
  };
}

describe('product-line payload validation (DD-PROD-LINE-01 §4.5)', () => {
  it('proposes a lowercase slug from the name and applies defaults', () => {
    const parsed = parseProductLinePayload({ name: 'Mascarillas Naturales' });
    expect(parsed).not.toBeInstanceOf(Error);
    if (parsed instanceof Error) return;
    expect(parsed).toEqual({
      slug: 'mascarillas-naturales',
      name: 'Mascarillas Naturales',
      description: null,
      bannerMediaId: null,
      mobileBannerMediaId: null,
      bannerAlt: null,
      isActive: true,
      position: 0,
      seoTitle: null,
      seoDescription: null,
    });
    expect('brandId' in parsed).toBe(false);
  });

  it('accepts every documented field with trimmed text', () => {
    const parsed = parseProductLinePayload({
      slug: 'cremas',
      name: '  Cremas  ',
      brandId: BRAND_UUID,
      description: '  Copy  ',
      bannerMediaId: MEDIA_UUID,
      bannerAlt: '  Alt  ',
      isActive: false,
      position: 12,
      seoTitle: 'SEO',
      seoDescription: 'SEO desc',
    });
    expect(parsed).not.toBeInstanceOf(Error);
    if (parsed instanceof Error) return;
    expect(parsed.name).toBe('Cremas');
    expect(parsed.brandId).toBe(BRAND_UUID);
    expect(parsed.description).toBe('Copy');
    expect(parsed.bannerAlt).toBe('Alt');
    expect(parsed.isActive).toBe(false);
    expect(parsed.position).toBe(12);
    expect(parsed.seoTitle).toBe('SEO');
    expect(parsed.seoDescription).toBe('SEO desc');
  });

  it('rejects invalid slugs, lengths, types, UUIDs and positions with INVALID_LINE', () => {
    const cases: unknown[] = [
      { name: 'Cremas', slug: 'Cremas' },
      { name: 'Cremas', slug: 'cremas_naturales' },
      { name: 'Cremas', slug: null },
      { name: '' },
      { name: 'a'.repeat(PRODUCT_LINE_RULES.maxNameLength + 1) },
      { name: 'Cremas', description: 'a'.repeat(PRODUCT_LINE_RULES.maxDescriptionLength + 1) },
      { name: 'Cremas', bannerAlt: 'a'.repeat(PRODUCT_LINE_RULES.maxBannerAltLength + 1) },
      { name: 'Cremas', seoTitle: 'a'.repeat(PRODUCT_LINE_RULES.maxSeoTitleLength + 1) },
      { name: 'Cremas', seoDescription: 'a'.repeat(PRODUCT_LINE_RULES.maxSeoDescriptionLength + 1) },
      { name: 'Cremas', bannerMediaId: 'not-a-uuid' },
      { name: 'Cremas', brandId: 'not-a-uuid' },
      { name: 'Cremas', isActive: 'true' },
      { name: 'Cremas', position: -1 },
      { name: 'Cremas', position: 1.5 },
      [],
    ];
    for (const value of cases) {
      const result = parseProductLinePayload(value);
      expect(result).toBeInstanceOf(Error);
      if (result instanceof Error) {
        expect(result.name).toBe('ApiError');
        expect((result as { code: string }).code).toBe('INVALID_LINE');
      }
    }
  });

  it('validates only present fields on PATCH and allows null clears', () => {
    expect(parseProductLinePatchPayload({ isActive: false })).toEqual({ isActive: false });
    expect(parseProductLinePatchPayload({ bannerMediaId: null })).toEqual({
      bannerMediaId: null,
    });
    expect(parseProductLinePatchPayload({ slug: 'cremas' })).toEqual({ slug: 'cremas' });
    expect(parseProductLinePatchPayload({ slug: 'INVALID' })).toBeInstanceOf(Error);
    expect(parseProductLinePatchPayload({})).toEqual({});
  });
});

describe('product-line DTO allowlists', () => {
  it('exposes only public fields and falls back to name for an empty bannerAlt', () => {
    const dto = toProductLinePublicDto(lineRow({ bannerAlt: null }));
    expect(dto).toEqual({
      id: LINE_UUID,
      slug: 'cremas',
      name: 'Cremas',
      description: 'Cremas hidratantes',
      banner: {
        url: 'https://pub-example.r2.dev/cremas.jpg',
        alt: 'Cremas',
        mediaId: MEDIA_UUID,
        width: 1200,
        height: 600,
      },
      mobileBanner: null,
      seoTitle: 'Cremas BellSkin',
      seoDescription: 'Colección de cremas',
    });
    const serialized = JSON.stringify(dto);
    for (const forbidden of ['deletedAt', 'storageKey', 'brandId', 'isActive', 'position', 'productCount']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('returns banner null when the media is detached', () => {
    expect(toProductLinePublicDto(lineRow({ bannerMediaId: null })).banner).toBeNull();
    expect(toProductLinePublicDto(lineRow({ banner: null })).banner).toBeNull();
  });

  it('parses and projects the optional mobile banner independently', () => {
    const MOBILE_UUID = '44444444-4444-4444-8444-444444444444';
    expect(parseProductLinePayload({ name: 'Cremas', mobileBannerMediaId: MOBILE_UUID })).toMatchObject({
      mobileBannerMediaId: MOBILE_UUID,
    });
    expect(parseProductLinePatchPayload({ mobileBannerMediaId: MOBILE_UUID })).toEqual({
      mobileBannerMediaId: MOBILE_UUID,
    });
    expect(parseProductLinePatchPayload({ mobileBannerMediaId: null })).toEqual({
      mobileBannerMediaId: null,
    });
    const dto = toProductLinePublicDto(
      lineRow({
        mobileBannerMediaId: MOBILE_UUID,
        mobileBanner: {
          url: 'https://pub-example.r2.dev/cremas-mobile.jpg',
          width: 1080,
          height: 1080,
        },
      }),
    );
    expect(dto.mobileBanner).toEqual({
      url: 'https://pub-example.r2.dev/cremas-mobile.jpg',
      alt: 'Banner de cremas',
      mediaId: MOBILE_UUID,
      width: 1080,
      height: 1080,
    });
  });

  it('adds operational fields in the admin projection', () => {
    const dto = toProductLineDto(lineRow());
    expect(dto.brandId).toBe(BRAND_UUID);
    expect(dto.isActive).toBe(true);
    expect(dto.position).toBe(3);
    expect(dto.productCount).toBe(7);
    expect(dto.createdAt).toBe('2026-12-23T00:00:00.000Z');
    expect(dto.updatedAt).toBe('2026-12-23T00:00:00.000Z');
    expect(JSON.stringify(dto)).not.toContain('storageKey');
  });
});

describe('parseLineListQuery', () => {
  it('parses limit, status and q', () => {
    expect(parseLineListQuery(new URLSearchParams('limit=10&status=inactive&q=cremas'))).toEqual({
      limit: 10,
      cursor: null,
      status: 'inactive',
      q: 'cremas',
    });
    expect(parseLineListQuery(new URLSearchParams()).status).toBe('all');
  });

  it('rejects invalid limits, statuses and cursors', () => {
    for (const query of ['limit=0', 'limit=101', 'status=deleted', 'cursor=bad']) {
      expect(() => parseLineListQuery(new URLSearchParams(query))).toThrowError(
        expect.objectContaining({ code: 'INVALID_REQUEST' }),
      );
    }
  });
});

describe('brand and product-line resolution', () => {
  const brand = { id: BRAND_UUID, name: 'BellSkin' };

  it('resolves an explicit live brand or fails with 404 BRAND_NOT_FOUND', async () => {
    const tx = {
      brand: { findFirst: vi.fn().mockResolvedValueOnce(brand).mockResolvedValueOnce(null) },
    } as unknown as Parameters<typeof resolveLineBrand>[0];
    await expect(resolveLineBrand(tx, BRAND_UUID)).resolves.toEqual(brand);
    await expect(resolveLineBrand(tx, BRAND_UUID)).rejects.toMatchObject({
      status: 404,
      code: 'BRAND_NOT_FOUND',
    });
  });

  it('uses the single live brand, or requires brandId when ambiguous', async () => {
    const one = {
      brand: { findMany: vi.fn().mockResolvedValue([brand]) },
    } as unknown as Parameters<typeof resolveLineBrand>[0];
    await expect(resolveLineBrand(one)).resolves.toEqual(brand);

    const many = {
      brand: { findMany: vi.fn().mockResolvedValue([brand, { id: LINE_UUID, name: 'Other' }]) },
    } as unknown as Parameters<typeof resolveLineBrand>[0];
    await expect(resolveLineBrand(many)).rejects.toMatchObject({
      status: 422,
      code: 'INVALID_LINE',
    });

    const none = {
      brand: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as Parameters<typeof resolveLineBrand>[0];
    await expect(resolveLineBrand(none)).rejects.toMatchObject({
      status: 404,
      code: 'BRAND_NOT_FOUND',
    });
  });

  it('distinguishes LINE_BRAND_MISMATCH from LINE_NOT_FOUND', async () => {
    const tx = {
      productLine: {
        findFirst: vi
          .fn()
          // Valid line: found on the first query.
          .mockResolvedValueOnce({ id: LINE_UUID })
          // Brand mismatch: not in brand, found in another brand.
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({ id: LINE_UUID })
          // Missing line: neither in brand nor in any other brand.
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(null),
      },
    } as unknown as Parameters<typeof resolveProductLineForProduct>[0];
    await expect(resolveProductLineForProduct(tx, LINE_UUID, BRAND_UUID)).resolves.toBe(LINE_UUID);
    await expect(resolveProductLineForProduct(tx, LINE_UUID, BRAND_UUID)).rejects.toMatchObject({
      status: 409,
      code: 'LINE_BRAND_MISMATCH',
    });
    await expect(resolveProductLineForProduct(tx, LINE_UUID, BRAND_UUID)).rejects.toMatchObject({
      status: 404,
      code: 'LINE_NOT_FOUND',
    });
  });

  it('exposes every documented line error message in ADMIN_ERROR_MESSAGES', () => {
    for (const code of [
      'LINE_NOT_FOUND',
      'LINE_IN_USE',
      'LINE_BRAND_MISMATCH',
      'LINE_SLUG_CONFLICT',
      'INVALID_LINE',
      'MEDIA_NOT_FOUND',
    ]) {
      expect(typeof ADMIN_ERROR_MESSAGES[code]).toBe('string');
      expect(ADMIN_ERROR_MESSAGES[code]?.length).toBeGreaterThan(0);
    }
  });
});
