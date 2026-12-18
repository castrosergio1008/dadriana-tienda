import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  loadPublishedProductBySlug,
  loadStorefrontWhatsappNumber,
  PUBLIC_REVIEW_LIMIT,
  type AppConfigReader,
  type ProductPageReader,
} from '../../lib/product-catalog';

function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    slug: 'crema-facial',
    name: 'Crema facial',
    brand: "D'Adriana",
    shortDescription: 'Piel seca',
    description: 'Descripción',
    instructions: 'De noche',
    precautions: 'Evitar contacto con los ojos',
    benefits: ['Hidrata'],
    size: '400 ml',
    skinTypes: ['DRY'],
    usageTypes: ['NIGHTLY'],
    ingredients: 'Aqua',
    priceLabel: '$ 45.000',
    brandId: '423e4567-e89b-12d3-a456-426614174000',
    brandName: "D'Adriana",
    priceCents: 4_500_000n,
    currency: 'COP',
    taxRateBp: 1900,
    publishedAt: null,
    published: true,
    createdAt: new Date('2026-12-15T00:00:00.000Z'),
    updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    attributeValues: [],
    variant: null,
    available: true,
    seoTitle: null,
    seoDescription: null,
    ...overrides,
  };
}

function galleryRow(overrides: Record<string, unknown> = {}) {
  return {
    mediaId: '223e4567-e89b-12d3-a456-426614174000',
    position: 1,
    alt: 'Foto',
    refKey: 'crema-facial',
    productId: null,
    url: 'https://pub-example.r2.dev/x.jpg',
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 1000,
    ...overrides,
  };
}

function reviewRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '323e4567-e89b-12d3-a456-426614174000',
    productId: '123e4567-e89b-12d3-a456-426614174000',
    rating: 5,
    title: 'Excelente',
    body: 'Me encantó el producto.',
    authorName: 'Ana',
    verifiedPurchase: false,
    createdAt: new Date('2026-12-15T10:30:00.000Z'),
    ...overrides,
  };
}

function reader(overrides: Record<string, unknown> = {}): ProductPageReader {
  const {
    galleryRows,
    galleryError,
    product: productOverride,
    review: reviewOverride,
    ...rest
  } = overrides;

  const rows =
    (galleryRows as ReturnType<typeof galleryRow>[] | undefined) ?? [
      galleryRow({ position: 2, mediaId: '323e4567-e89b-12d3-a456-426614174000' }),
      galleryRow({ position: 1, alt: 'Primera' }),
    ];
  const galleryFailure = galleryError as Error | undefined;

  const queryRaw = vi.fn().mockImplementation((strings: TemplateStringsArray) => {
    const sql = strings.join('');
    if (sql.includes('media_assignments')) {
      return galleryFailure === undefined
        ? Promise.resolve(rows)
        : Promise.reject(galleryFailure);
    }
    return Promise.resolve([productRow()]);
  });

  return {
    product: {
      findFirst: vi.fn().mockResolvedValue(productRow()),
      findMany: vi.fn().mockResolvedValue([]),
      ...(productOverride as Record<string, unknown> | undefined),
    },
    mediaAssignment: { findMany: vi.fn() },
    review: {
      groupBy: vi.fn().mockResolvedValue([{ rating: 5, _count: { _all: 2 } }]),
      findMany: vi.fn().mockResolvedValue([reviewRow()]),
      ...(reviewOverride as Record<string, unknown> | undefined),
    },
    $queryRaw: queryRaw,
    ...rest,
  } as unknown as ProductPageReader;
}

function candidateRow(overrides: Record<string, unknown> = {}) {
  return {
    slug: 'serum-facial',
    name: 'Sérum facial',
    brand: "D'Adriana",
    available: true,
    priceLabel: '$ 30.000',
    createdAt: new Date('2026-12-05T10:00:00.000Z'),
    ...overrides,
  };
}

describe('loadPublishedProductBySlug', () => {
  it('returns null for an invalid slug without querying', async () => {
    const prisma = reader();
    expect(await loadPublishedProductBySlug(prisma, 'malo!slug')).toBeNull();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns null for a draft, deleted or missing product', async () => {
    const prisma = reader({ $queryRaw: vi.fn().mockResolvedValue([]) });
    expect(await loadPublishedProductBySlug(prisma, 'crema-facial')).toBeNull();
  });

  it('loads the product, ordered gallery and approved reviews in one view', async () => {
    const prisma = reader({
      review: {
        groupBy: vi.fn().mockResolvedValue([
          { rating: 5, _count: { _all: 2 } },
          { rating: 4, _count: { _all: 1 } },
        ]),
        findMany: vi.fn().mockResolvedValue([reviewRow()]),
      },
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial');

    expect(data).not.toBeNull();
    expect(data?.product.name).toBe('Crema facial');
    expect(data?.gallery.map((item) => item.position)).toEqual([1, 2]);
    expect(data?.reviews.summary).toEqual({
      average: 4.7,
      count: 3,
      distribution: [
        { stars: 5, count: 2 },
        { stars: 4, count: 1 },
        { stars: 3, count: 0 },
        { stars: 2, count: 0 },
        { stars: 1, count: 0 },
      ],
    });
    expect(data?.reviews.totalApproved).toBe(3);
    expect(data?.reviews.items[0]?.createdAt).toBe('2026-12-15');
    expect(JSON.stringify(data?.reviews.items)).not.toContain('authorEmail');
    expect(data?.related).toEqual([]);
    expect(prisma.review.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: PUBLIC_REVIEW_LIMIT }),
    );
  });

  it('exposes the cross-sell with gallery covers from the same brand', async () => {
    const prisma = reader({
      product: {
        findFirst: vi.fn().mockResolvedValue(productRow()),
        findMany: vi.fn().mockResolvedValue([
          candidateRow({ slug: 'serum-facial' }),
          candidateRow({
            slug: 'otra-marca',
            brand: 'Otra',
            createdAt: new Date('2026-12-10T10:00:00.000Z'),
          }),
        ]),
      },
      galleryRows: [
        galleryRow({ position: 1, refKey: 'crema-facial' }),
        galleryRow({
          position: 1,
          refKey: 'serum-facial',
          url: 'https://pub-example.r2.dev/serum.jpg',
          width: 800,
          height: 800,
          bytes: 1000,
        }),
      ],
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial');

    expect(data?.related.map((card) => card.slug)).toEqual([
      'serum-facial',
      'otra-marca',
    ]);
    expect(data?.related[0]).toEqual({
      slug: 'serum-facial',
      name: 'Sérum facial',
      brand: "D'Adriana",
      availability: 'available',
      priceLabel: '$ 30.000',
      image: 'https://pub-example.r2.dev/serum.jpg',
    });
    // The fallback card has no gallery: it stays in the list without an image
    // (a missing recommendation image never blocks the sheet).
    expect(data?.related[1]).not.toHaveProperty('image');
    // One product query + one gallery query (RNF-F2-01).
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('degrades the cross-sell to an empty list without breaking the sheet', async () => {
    const log = vi.fn();
    const prisma = reader({
      product: {
        findFirst: vi.fn().mockResolvedValue(productRow()),
        findMany: vi.fn().mockRejectedValue(new Error('boom')),
      },
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial', {
      log,
      requestId: 'req-cross',
    });

    expect(data?.product.slug).toBe('crema-facial');
    expect(data?.related).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'loadPublishedProductBySlug',
        event: 'cross_sell_read_failed',
        requestId: 'req-cross',
        productSlug: 'crema-facial',
        errorType: 'Error',
      }),
    );
  });

  it('degrades to "no reviews" when the review read fails', async () => {
    const log = vi.fn();
    const prisma = reader({
      review: {
        groupBy: vi.fn().mockRejectedValue(new Error('boom')),
        findMany: vi.fn(),
      },
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial', {
      log,
      requestId: 'req-1',
    });

    expect(data?.product.slug).toBe('crema-facial');
    expect(data?.reviews.summary.count).toBe(0);
    expect(data?.reviews.items).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        component: 'loadPublishedProductBySlug',
        event: 'reviews_read_failed',
        requestId: 'req-1',
        productSlug: 'crema-facial',
        errorType: 'Error',
      }),
    );
  });

  it('lets a gallery/catalog failure propagate instead of faking a sheet', async () => {
    const prisma = reader({ galleryError: new Error('boom') });
    await expect(loadPublishedProductBySlug(prisma, 'crema-facial')).rejects.toThrow('boom');
  });
});

describe('loadStorefrontWhatsappNumber', () => {
  it('returns only a valid ^57\\d{10}$ configured number', async () => {
    const valid: AppConfigReader = {
      appConfig: {
        findUnique: vi.fn().mockResolvedValue({ value: '573001234567' }),
      },
    } as unknown as AppConfigReader;
    expect(await loadStorefrontWhatsappNumber(valid)).toBe('573001234567');

    const invalid: AppConfigReader = {
      appConfig: { findUnique: vi.fn().mockResolvedValue({ value: '12345' }) },
    } as unknown as AppConfigReader;
    expect(await loadStorefrontWhatsappNumber(invalid)).toBeNull();

    const missing: AppConfigReader = {
      appConfig: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as AppConfigReader;
    expect(await loadStorefrontWhatsappNumber(missing)).toBeNull();

    const nonString: AppConfigReader = {
      appConfig: { findUnique: vi.fn().mockResolvedValue({ value: 573001234567 }) },
    } as unknown as AppConfigReader;
    expect(await loadStorefrontWhatsappNumber(nonString)).toBeNull();
  });
});
