import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const prisma = {
  product: {
    findMany: vi.fn(),
    count: vi.fn(),
  },
  productLine: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
  },
  $queryRaw: vi.fn(),
};

vi.mock('../../lib/media-runtime', () => ({
  getMediaRuntime: () => ({ prisma }),
}));

import { loadPlpData, loadPlpFacets } from '../../lib/catalog-plp';

function productRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'crema-facial',
    name: 'Crema facial',
    brand: "D'Adriana",
    brandName: "D'Adriana",
    shortDescription: 'Hidrata',
    benefits: ['Hidrata'],
    size: '50 ml',
    skinTypes: ['DRY'],
    usageTypes: ['DAILY'],
    priceLabel: '$ 45.000',
    priceCents: 4500000n,
    available: true,
    stockCount: 10,
    ratingAverage: 4.8,
    ratingCount: 10,
    compareAtPrice: null,
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-02T00:00:00.000Z'),
    line: { id: '22222222-2222-4222-8222-222222222222', slug: 'facial', name: 'Facial' },
    ...overrides,
  };
}

describe('loadPlpData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.product.findMany.mockResolvedValue([productRow()]);
    prisma.product.count.mockResolvedValue(1);
    prisma.productLine.findFirst.mockResolvedValue(null);
    prisma.productLine.findMany.mockResolvedValue([
      { slug: 'facial', name: 'Facial' },
      { slug: 'corporal', name: 'Corporal' },
    ]);
    prisma.$queryRaw.mockResolvedValue([
      {
        mediaId: '33333333-3333-4333-8333-333333333333',
        position: 1,
        alt: 'Portada',
        refKey: 'crema-facial',
        productId: null,
        url: 'https://cdn.example/cover.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 800,
        bytes: 1000,
      },
      {
        mediaId: '44444444-4444-4444-8444-444444444444',
        position: 2,
        alt: 'Hover',
        refKey: 'crema-facial',
        productId: null,
        url: 'https://cdn.example/hover.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 800,
        bytes: 1000,
      },
    ]);
  });

  it('loads a catalog page with enriched cards and total', async () => {
    const data = await loadPlpData(new URLSearchParams('sort=newest'));

    expect(data.total).toBe(1);
    expect(data.nextCursor).toBeNull();
    expect(data.filters.sort).toBe('newest');
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      slug: 'crema-facial',
      name: 'Crema facial',
      image: 'https://cdn.example/cover.jpg',
      hoverImage: 'https://cdn.example/hover.jpg',
      priceLabel: '$ 45.000',
      availability: 'available',
    });
  });

  it('keeps query count within budget (no line, no cursor)', async () => {
    await loadPlpData(new URLSearchParams(''));

    const calls =
      prisma.product.findMany.mock.calls.length +
      prisma.product.count.mock.calls.length +
      prisma.productLine.findFirst.mock.calls.length +
      prisma.$queryRaw.mock.calls.length;

    // loadCatalogPage (findMany) + loadProductGalleries ($queryRaw) + countCatalog (count) = 3
    expect(calls).toBeLessThanOrEqual(7);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.product.count).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('falls back to default params when search params are invalid (no 500)', async () => {
    const data = await loadPlpData(new URLSearchParams('sort=INVALID&limit=9999'));

    expect(data.filters.sort).toBe('newest');
    expect(data.filters.limit).toBe(50);
    expect(data.items).toHaveLength(1);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
  });

  it('normalizes min/maxPricePesos (GET form) to cents', async () => {
    const data = await loadPlpData(new URLSearchParams('minPricePesos=45000&maxPricePesos=90000'));
    expect(data.filters.minPriceCents).toBe(4500000n);
    expect(data.filters.maxPriceCents).toBe(9000000n);
  });
});

describe('loadPlpFacets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prisma.productLine.findMany.mockResolvedValue([
      { slug: 'facial', name: 'Facial' },
      { slug: 'corporal', name: 'Corporal' },
    ]);
    prisma.product.findMany.mockResolvedValue([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        available: true,
        priceCents: 4500000n,
        usageTypes: ['DAILY'],
        skinTypes: ['DRY', 'SENSITIVE'],
        line: { slug: 'facial', name: 'Facial' },
      },
      {
        slug: 'aceite-corporal',
        name: 'Aceite corporal',
        brand: "D'Adriana",
        available: false,
        priceCents: 3000000n,
        usageTypes: ['NIGHTLY'],
        skinTypes: ['DRY'],
        line: { slug: 'corporal', name: 'Corporal' },
      },
    ]);
  });

  it('returns cross-facet counts and hides options with zero count unless selected', async () => {
    const facets = await loadPlpFacets(new URLSearchParams('skin=DRY&available=true'), 'catalogo');

    // availability dimension excludes availability but keeps skin=DRY: both DRY rows qualify, only 1 is available.
    expect(facets.availableCount).toBe(1);
    expect(facets.selectedAvailable).toBe(true);

    // skin dimension excludes skin but keeps available=true: only crema-facial qualifies.
    const dry = facets.skin.find((o) => o.value === 'DRY');
    const sensitive = facets.skin.find((o) => o.value === 'SENSITIVE');
    expect(dry?.count).toBe(1);
    expect(sensitive?.count).toBe(1);

    // usage dimension excludes usage but keeps available=true + skin=DRY: only crema-facial (DAILY) qualifies.
    const daily = facets.usage.find((o) => o.value === 'DAILY');
    const nightly = facets.usage.find((o) => o.value === 'NIGHTLY');
    expect(daily?.count).toBe(1);
    expect(nightly).toBeUndefined(); // count 0 and not selected -> hidden

    expect(facets.activeChips.some((c) => c.key === 'skin:DRY')).toBe(true);
    expect(facets.activeChips.some((c) => c.key === 'available')).toBe(true);
  });
});
