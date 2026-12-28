import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  attachCovers,
  buildCrossSell,
  buildGalleryPayload,
  collectSelectableSlugs,
  hasSelectableSlug,
  loadProductGalleries,
  loadPublishedCatalog,
  parseLocalImagePath,
  parseProductPatchPayload,
  parseProductPayload,
  parseSlug,
  productApiError,
  proposeSlug,
  PRODUCT_RULES,
  ProductContentError,
  resolveSelections,
  toProductDto,
  type CatalogCard,
  type CrossSellCandidate,
  type GalleryReader,
  type GalleryRow,
  type ProductCardData,
  type ProductCatalogReader,
  type ProductRow,
} from '../../lib/product-catalog';

afterEach(() => {
  vi.restoreAllMocks();
});

function productRow(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: '123e4567-e89b-12d3-a456-426614174000',
    slug: 'crema-facial',
    name: 'Crema facial',
    brand: "D'Adriana",
    shortDescription: 'Piel seca',
    description: 'Descripción',
    instructions: 'De noche',
    precautions: 'Evitar contacto con los ojos',
    benefits: ['Hidrata', 'Nutre'],
    size: '400 ml',
    skinTypes: ['DRY', 'SENSITIVE'],
    usageTypes: ['NIGHTLY'],
    ingredients: 'Aqua',
    priceLabel: '$ 45.000',
    available: true,
    published: true,
    seoTitle: 'Crema facial',
    seoDescription: 'Compra la crema facial',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    updatedAt: new Date('2026-12-02T10:00:00.000Z'),
    gallery: [],
    ...overrides,
  };
}

function galleryRow(overrides: Partial<GalleryRow> = {}): GalleryRow {
  return {
    mediaId: '223e4567-e89b-12d3-a456-426614174000',
    position: 1,
    alt: 'Foto',
    media: {
      url: 'https://pub-example.r2.dev/media/id/original.jpg',
      mimeType: 'image/jpeg',
      width: 800,
      height: 600,
      bytes: 1000,
    },
    ...overrides,
  };
}

describe('parseSlug', () => {
  it('accepts the strict slug pattern and trims whitespace', () => {
    expect(parseSlug('crema-facial')).toBe('crema-facial');
    expect(parseSlug('  Crema_2  ')).toBe('Crema_2');
    expect(parseSlug('a'.repeat(180))).toHaveLength(180);
  });

  it('rejects empty, over-long and unsafe values', () => {
    expect(parseSlug('')).toBeNull();
    expect(parseSlug('   ')).toBeNull();
    expect(parseSlug('a'.repeat(181))).toBeNull();
    expect(parseSlug('con espacios')).toBeNull();
    expect(parseSlug('../etc')).toBeNull();
    expect(parseSlug('slug?x=1')).toBeNull();
    expect(parseSlug(42)).toBeNull();
    expect(parseSlug(null)).toBeNull();
  });
});

describe('proposeSlug', () => {
  it('folds accents and ñ into kebab-case', () => {
    expect(proposeSlug('Sérum Vitamínico Ñandú')).toBe('serum-vitaminico-nandu');
    expect(proposeSlug('Crema Facial  Anti-Age')).toBe('crema-facial-anti-age');
  });

  it('collapses separators and trims edge hyphens', () => {
    expect(proposeSlug('  ---Crema__/Facial---  ')).toBe('crema-facial');
  });

  it('falls back to a valid slug and caps the length', () => {
    expect(proposeSlug('!!!')).toBe('producto');
    expect(proposeSlug('á'.repeat(300))).toHaveLength(180);
    expect(parseSlug(proposeSlug('á'.repeat(300)))).not.toBeNull();
  });
});

describe('parseProductPayload', () => {
  it('accepts a minimal payload and applies defaults', () => {
    const result = parseProductPayload({ name: ' Crema ', brand: "D'Adriana" });
    expect(result).toEqual({
      name: 'Crema',
      brand: "D'Adriana",
      shortDescription: null,
      description: null,
      instructions: null,
      precautions: null,
      benefits: [],
      size: null,
      skinTypes: [],
      usageTypes: [],
      ingredients: null,
      priceLabel: null,
      available: true,
      published: false,
      seoTitle: null,
      seoDescription: null,
    });
  });

  it('normalizes optional text and booleans', () => {
    const result = parseProductPayload({
      slug: 'crema-facial',
      name: 'Crema',
      brand: 'Marca',
      shortDescription: '  ',
      priceLabel: ' $ 45.000 ',
      instructions: ' Aplicar de noche ',
      precautions: ' Evitar ojos ',
      benefits: [' Hidrata ', 'Nutre'],
      size: ' 400 ml ',
      skinTypes: ['DRY', 'SENSITIVE'],
      usageTypes: ['NIGHTLY'],
      available: false,
      published: true,
      seoTitle: 'SEO',
    });
    expect(result).toMatchObject({
      slug: 'crema-facial',
      shortDescription: null,
      priceLabel: '$ 45.000',
      instructions: 'Aplicar de noche',
      precautions: 'Evitar ojos',
      benefits: ['Hidrata', 'Nutre'],
      size: '400 ml',
      skinTypes: ['DRY', 'SENSITIVE'],
      usageTypes: ['NIGHTLY'],
      available: false,
      published: true,
      seoTitle: 'SEO',
    });
  });

  it('rejects non-objects, missing required fields and bad types', () => {
    for (const input of [null, [], 'x', 1]) {
      expect(parseProductPayload(input)).toBeInstanceOf(ProductContentError);
    }
    const missingName = parseProductPayload({ brand: 'Marca' });
    expect(missingName).toBeInstanceOf(ProductContentError);
    expect((missingName as ProductContentError).code).toBe('INVALID_PRODUCT');

    const numericName = parseProductPayload({ name: 42, brand: 'Marca' });
    expect(numericName).toBeInstanceOf(ProductContentError);

    const badAvailable = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      available: 'yes',
    });
    expect(badAvailable).toBeInstanceOf(ProductContentError);
  });

  it('enforces field lengths and reports INVALID_SLUG', () => {
    expect(
      parseProductPayload({ name: 'x'.repeat(201), brand: 'Marca' }),
    ).toBeInstanceOf(ProductContentError);
    expect(
      parseProductPayload({ name: 'Crema', brand: 'x'.repeat(121) }),
    ).toBeInstanceOf(ProductContentError);
    const longPrice = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      priceLabel: 'x'.repeat(PRODUCT_RULES.maxPriceLabelLength + 1),
    });
    expect(longPrice).toBeInstanceOf(ProductContentError);
    expect(
      parseProductPayload({
        name: 'Crema',
        brand: 'Marca',
        description: 'x'.repeat(PRODUCT_RULES.maxLongTextLength + 1),
      }),
    ).toBeInstanceOf(ProductContentError);

    const badSlug = parseProductPayload({ name: 'Crema', brand: 'Marca', slug: 'mal slug' });
    expect(badSlug).toBeInstanceOf(ProductContentError);
    expect((badSlug as ProductContentError).code).toBe('INVALID_SLUG');
    expect((badSlug as ProductContentError).status).toBe(422);
  });
});

describe('parseProductPatchPayload', () => {
  it('validates only present fields and allows a partial update', () => {
    expect(parseProductPatchPayload({ priceLabel: '$ 1.000' })).toEqual({
      priceLabel: '$ 1.000',
      priceCents: 100_000n,
    });
    expect(parseProductPatchPayload({})).toEqual({});
    // DD-CAT-V2 M4: an explicit `priceCents` is honoured only when no label is
    // sent; the label always derives the structured price.
    expect(parseProductPatchPayload({ priceCents: 2_000 })).toEqual({
      priceCents: 2_000,
    });
    expect(
      parseProductPatchPayload({ priceLabel: '$ 45.000', priceCents: 1 }),
    ).toEqual({ priceLabel: '$ 45.000', priceCents: 4_500_000n });
    expect(parseProductPatchPayload({ priceLabel: 'Precio en tienda' })).toEqual({
      priceLabel: 'Precio en tienda',
      priceCents: null,
    });
    const bad = parseProductPatchPayload({ available: 'no' });
    expect(bad).toBeInstanceOf(ProductContentError);
    const badSlug = parseProductPatchPayload({ slug: '' });
    expect((badSlug as ProductContentError).code).toBe('INVALID_SLUG');
  });

  it('normalizes every updatable field', () => {
    expect(
      parseProductPatchPayload({
        name: ' Nuevo ',
        brand: ' Marca ',
        shortDescription: ' Corta ',
        description: ' Descripción ',
        instructions: ' Uso ',
        precautions: ' Precaución ',
        benefits: [' Hidrata ', 'Nutre'],
        size: ' 400 ml ',
        skinTypes: ['DRY'],
        usageTypes: ['NIGHTLY'],
        ingredients: ' Ingr ',
        priceLabel: ' $ 1.000 ',
        available: false,
        published: true,
        seoTitle: ' Título ',
        seoDescription: ' Descripción SEO ',
        slug: ' nuevo-slug ',
      }),
    ).toEqual({
      name: 'Nuevo',
      brand: 'Marca',
      shortDescription: 'Corta',
      description: 'Descripción',
      instructions: 'Uso',
      precautions: 'Precaución',
      benefits: ['Hidrata', 'Nutre'],
      size: '400 ml',
      skinTypes: ['DRY'],
      usageTypes: ['NIGHTLY'],
      ingredients: 'Ingr',
      priceLabel: '$ 1.000',
      priceCents: 100_000n,
      available: false,
      published: true,
      seoTitle: 'Título',
      seoDescription: 'Descripción SEO',
      slug: 'nuevo-slug',
    });
  });

  it('rejects an invalid value for any present field', () => {
    const cases: Record<string, unknown> = {
      name: 42,
      brand: '',
      shortDescription: 42,
      description: {},
      instructions: [],
      precautions: 42,
      benefits: 'Hidrata',
      size: 42,
      skinTypes: ['DRY', 'DRY'],
      usageTypes: ['NOPE'],
      ingredients: 1,
      priceLabel: 'x'.repeat(PRODUCT_RULES.maxPriceLabelLength + 1),
      seoTitle: 'x'.repeat(PRODUCT_RULES.maxSeoTitleLength + 1),
      seoDescription: 'x'.repeat(PRODUCT_RULES.maxSeoDescriptionLength + 1),
      available: 'true',
      published: 1,
      slug: 'mal slug',
    };
    for (const [field, value] of Object.entries(cases)) {
      const result = parseProductPatchPayload({ [field]: value });
      expect(result, field).toBeInstanceOf(ProductContentError);
    }
  });

  it('rejects a non-object payload', () => {
    for (const input of [null, [], 'x', 1]) {
      expect(parseProductPatchPayload(input)).toBeInstanceOf(ProductContentError);
    }
  });
});

describe('product sheet fields (DD-CAT-02)', () => {
  it('accepts 0..5 benefits and trims them', () => {
    const empty = parseProductPayload({ name: 'Crema', brand: 'Marca', benefits: [] });
    expect(empty).toMatchObject({ benefits: [] });

    const five = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      benefits: [' uno ', 'dos', 'tres', 'cuatro', 'cinco'],
    });
    expect(five).toMatchObject({ benefits: ['uno', 'dos', 'tres', 'cuatro', 'cinco'] });
  });

  it('rejects more than five benefits, empty items, duplicates and long items', () => {
    const tooMany = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      benefits: ['a', 'b', 'c', 'd', 'e', 'f'],
    });
    expect(tooMany).toBeInstanceOf(ProductContentError);

    const emptyItem = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      benefits: ['Hidrata', '   '],
    });
    expect(emptyItem).toBeInstanceOf(ProductContentError);

    const duplicate = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      benefits: ['Hidrata', 'hidrata'],
    });
    expect(duplicate).toBeInstanceOf(ProductContentError);

    const tooLong = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      benefits: ['x'.repeat(PRODUCT_RULES.maxBenefitLength + 1)],
    });
    expect(tooLong).toBeInstanceOf(ProductContentError);
  });

  it('validates the controlled skin and usage enums', () => {
    const valid = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      skinTypes: ['NORMAL', 'MIXED'],
      usageTypes: ['DAILY', 'NIGHTLY'],
    });
    expect(valid).toMatchObject({
      skinTypes: ['NORMAL', 'MIXED'],
      usageTypes: ['DAILY', 'NIGHTLY'],
    });

    for (const input of [
      { skinTypes: ['UNKNOWN'] },
      { skinTypes: ['DRY', 'DRY'] },
      { usageTypes: ['SOMETIMES'] },
      { usageTypes: ['DAILY', 'DAILY'] },
    ]) {
      expect(parseProductPayload({ name: 'Crema', brand: 'Marca', ...input })).toBeInstanceOf(
        ProductContentError,
      );
    }
  });

  it('enforces the presentation length and long-text limits', () => {
    expect(
      parseProductPayload({
        name: 'Crema',
        brand: 'Marca',
        size: 'x'.repeat(PRODUCT_RULES.maxSizeLength + 1),
      }),
    ).toBeInstanceOf(ProductContentError);
    expect(
      parseProductPayload({
        name: 'Crema',
        brand: 'Marca',
        instructions: 'x'.repeat(PRODUCT_RULES.maxInstructionsLength + 1),
      }),
    ).toBeInstanceOf(ProductContentError);
    expect(
      parseProductPayload({
        name: 'Crema',
        brand: 'Marca',
        precautions: 'x'.repeat(PRODUCT_RULES.maxPrecautionsLength + 1),
      }),
    ).toBeInstanceOf(ProductContentError);
  });

  it('ignores the retired howToUse field', () => {
    const result = parseProductPayload({
      name: 'Crema',
      brand: 'Marca',
      howToUse: 'De noche',
    });
    expect(result).not.toHaveProperty('howToUse');
    expect(result).toMatchObject({ instructions: null });
  });
});

describe('toProductDto', () => {
  it('maps fields, sorts the gallery by position and formats ISO dates', () => {
    const dto = toProductDto(
      productRow({
        gallery: [
          galleryRow({ position: 2, mediaId: '323e4567-e89b-12d3-a456-426614174000' }),
          galleryRow({ position: 1 }),
        ],
      }),
    );

    expect(dto.id).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(dto.gallery.map((item) => item.position)).toEqual([1, 2]);
    expect(dto.createdAt).toBe('2026-12-01T10:00:00.000Z');
    expect(dto.updatedAt).toBe('2026-12-02T10:00:00.000Z');
    expect(dto.instructions).toBe('De noche');
    expect(dto.precautions).toBe('Evitar contacto con los ojos');
    expect(dto.benefits).toEqual(['Hidrata', 'Nutre']);
    expect(dto.size).toBe('400 ml');
    expect(dto.skinTypes).toEqual(['DRY', 'SENSITIVE']);
    expect(dto.usageTypes).toEqual(['NIGHTLY']);
    expect(JSON.stringify(dto)).not.toContain('storageKey');
  });
});

describe('published catalog read', () => {
  it('reads only published, non-deleted rows and indexes them by slug', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { slug: 'a', name: 'A', brand: 'Marca', available: true, priceLabel: '$ 1.000' },
      { slug: 'b', name: 'B', brand: 'Marca', available: false, priceLabel: null },
    ]);
    const reader = { product: { findMany } } as unknown as ProductCatalogReader;

    const catalog = await loadPublishedCatalog(reader);

    expect(findMany).toHaveBeenCalledWith({
      where: { published: true, deletedAt: null },
      select: {
        slug: true,
        name: true,
        brand: true,
        brandRef: { select: { name: true } },
        available: true,
        priceLabel: true,
        priceCents: true,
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
    expect(catalog.get('a')).toEqual({
      slug: 'a',
      name: 'A',
      brand: 'Marca',
      available: true,
      priceLabel: '$ 1.000',
    });
    expect(catalog.get('b')?.available).toBe(false);
    expect(catalog.get('b')?.priceLabel).toBeNull();
  });
});

describe('gallery read', () => {
  it('groups assignments by product slug in one query', async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      {
        mediaId: '223e4567-e89b-12d3-a456-426614174000',
        position: 2,
        alt: null,
        refKey: 'a',
        productId: null,
        url: 'https://pub-example.r2.dev/x.jpg',
        mimeType: 'image/jpeg',
        width: 1,
        height: 1,
        bytes: 1,
      },
      {
        mediaId: '323e4567-e89b-12d3-a456-426614174000',
        position: 1,
        alt: 'Primera',
        refKey: 'a',
        productId: null,
        url: 'https://pub-example.r2.dev/y.jpg',
        mimeType: 'image/png',
        width: 2,
        height: 2,
        bytes: 2,
      },
    ]);
    const grouped = await loadProductGalleries(
      { $queryRaw: queryRaw } as unknown as GalleryReader,
      ['a', 'b'],
    );
    expect(grouped.get('a')).toHaveLength(2);
    expect(grouped.get('a')?.map((row) => row.position)).toEqual([2, 1]);
    expect(grouped.get('b')).toBeUndefined();
  });

  it('resolves rows anchored by productId when refKey is null', async () => {
    const productId = '523e4567-e89b-12d3-a456-426614174000';
    const queryRaw = vi.fn().mockResolvedValue([
      {
        mediaId: '223e4567-e89b-12d3-a456-426614174000',
        position: 1,
        alt: null,
        refKey: null,
        productId,
        url: 'https://pub-example.r2.dev/x.jpg',
        mimeType: 'image/jpeg',
        width: 1,
        height: 1,
        bytes: 1,
      },
    ]);
    const productFindMany = vi.fn().mockResolvedValue([{ id: productId, slug: 'a' }]);
    const grouped = await loadProductGalleries(
      { $queryRaw: queryRaw, product: { findMany: productFindMany } } as unknown as GalleryReader,
      ['a'],
    );
    expect(grouped.get('a')).toHaveLength(1);
    expect(grouped.get('a')?.[0]?.mediaId).toBe(
      '223e4567-e89b-12d3-a456-426614174000',
    );
    expect(productFindMany).toHaveBeenCalledTimes(1);
  });

  it('skips the query when there are no slugs', async () => {
    const queryRaw = vi.fn();
    const grouped = await loadProductGalleries(
      { $queryRaw: queryRaw } as unknown as GalleryReader,
      [],
    );
    expect(grouped.size).toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('resolveSelections', () => {
  const catalog = new Map<string, CatalogCard>([
    [
      'crema-facial',
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        available: false,
        priceLabel: '$ 45.000',
      },
    ],
  ]);

  it('resolves slugs against the catalog, inherits safe images and never prices', () => {
    const log = vi.fn();
    const resolved = resolveSelections(
      {
        mas_vendidos: [
          {
            slug: 'crema-facial',
            name: 'Viejo',
            priceLabel: '$ 9.999',
            availability: 'available',
            image: '/images/crema.jpg',
          },
          { slug: 'orphan', name: 'Huérfano' },
          { slug: 'malo!slug', name: 'Mal' },
        ],
        mas_referenciados: 'invalid',
      },
      catalog,
      { requestId: 'req-1', log },
    );

    expect(resolved.masVendidos).toEqual([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        image: '/images/crema.jpg',
        availability: 'out_of_stock',
        badge: 'out_of_stock',
      },
    ]);
    expect(resolved.masReferenciados).toEqual([]);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({
      component: 'loadHomeContent',
      event: 'selection_slug_orphan',
      requestId: 'req-1',
      slug: 'orphan',
    });
    expect(JSON.stringify(resolved)).not.toContain('priceLabel');
  });

  it('drops an unsafe inherited image and handles malformed input', () => {
    const resolved = resolveSelections(
      {
        mas_vendidos: [{ slug: 'crema-facial', image: 'https://evil.example/x.jpg' }],
      },
      catalog,
      { log: () => undefined },
    );
    expect(resolved.masVendidos[0]).not.toHaveProperty('image');

    expect(resolveSelections(null, catalog, { log: () => undefined })).toEqual({
      masVendidos: [],
      masReferenciados: [],
    });
    expect(resolveSelections({ mas_vendidos: null }, catalog, { log: () => undefined })).toEqual({
      masVendidos: [],
      masReferenciados: [],
    });
  });

  it('defaults the request id when none is provided', () => {
    const log = vi.fn();
    resolveSelections(
      { mas_vendidos: [{ slug: 'orphan' }] },
      catalog,
      { log },
    );
    expect(log.mock.calls[0]?.[0]).toMatchObject({
      event: 'selection_slug_orphan',
      requestId: expect.any(String),
    });
  });

  it('emits priceLabel and the gallery cover only when includePrice is true', () => {
    const resolved = resolveSelections(
      {
        mas_vendidos: [
          { slug: 'crema-facial', image: '/images/configurada.jpg' },
        ],
      },
      catalog,
      {
        includePrice: true,
        galleries: new Map([
          [
            'crema-facial',
            [
              galleryRow({ position: 2, media: { ...galleryRow().media, url: 'https://cdn.example/2.jpg' } }),
              galleryRow({ position: 1, media: { ...galleryRow().media, url: 'https://cdn.example/1.jpg' } }),
            ],
          ],
        ]),
      },
    );

    expect(resolved.masVendidos[0]).toEqual({
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      image: 'https://cdn.example/1.jpg',
      hoverImage: 'https://cdn.example/2.jpg',
      availability: 'out_of_stock',
      priceLabel: '$ 45.000',
      badge: 'out_of_stock',
    });
  });

  it('falls back to the configured image when the gallery has no cover', () => {
    const resolved = resolveSelections(
      { mas_vendidos: [{ slug: 'crema-facial', image: '/images/configurada.jpg' }] },
      catalog,
      {
        includePrice: true,
        galleries: new Map([['crema-facial', [galleryRow({ position: 2 })]]]),
      },
    );

    expect(resolved.masVendidos[0]?.image).toBe('/images/configurada.jpg');
    expect(resolved.masVendidos[0]?.priceLabel).toBe('$ 45.000');
  });

  it('omits priceLabel when the product has no price even with the flag on', () => {
    const withoutPrice = new Map<string, CatalogCard>([
      [
        'crema-facial',
        {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          available: true,
          priceLabel: '   ',
        },
      ],
    ]);
    const resolved = resolveSelections(
      { mas_vendidos: [{ slug: 'crema-facial' }] },
      withoutPrice,
      { includePrice: true },
    );

    expect(resolved.masVendidos[0]).not.toHaveProperty('priceLabel');
  });
});

describe('hasSelectableSlug', () => {
  it('detects whether the products query is needed', () => {
    expect(hasSelectableSlug({ mas_vendidos: [{ slug: 'a' }] })).toBe(true);
    expect(hasSelectableSlug({ mas_referenciados: [{ slug: 'a' }] })).toBe(true);
    expect(hasSelectableSlug({ mas_vendidos: [{ name: 'sin slug' }] })).toBe(false);
    expect(hasSelectableSlug(null)).toBe(false);
    expect(hasSelectableSlug('nope')).toBe(false);
  });
});

describe('collectSelectableSlugs', () => {
  it('returns unique valid slugs from both lists', () => {
    expect(
      collectSelectableSlugs({
        mas_vendidos: [{ slug: 'a' }, { slug: 'a' }, { slug: 'malo!' }],
        mas_referenciados: [{ slug: 'b' }, { name: 'sin slug' }],
      }),
    ).toEqual(['a', 'b']);
    expect(collectSelectableSlugs(null)).toEqual([]);
    expect(collectSelectableSlugs({ mas_vendidos: 'nope' })).toEqual([]);
  });
});

describe('buildCrossSell', () => {
  function candidate(overrides: Partial<CrossSellCandidate> = {}): CrossSellCandidate {
    return {
      slug: 'producto',
      name: 'Producto',
      brand: "D'Adriana",
      available: true,
      priceLabel: '$ 10.000',
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      ...overrides,
    };
  }

  it('keeps same-brand products first and never mixes other brands when there are at least two', () => {
    const cards = buildCrossSell(
      [
        candidate({
          slug: 'otra-marca-nueva',
          brand: 'Otra',
          createdAt: new Date('2026-12-10T10:00:00.000Z'),
        }),
        candidate({
          slug: 'misma-marca-agotada',
          available: false,
          createdAt: new Date('2026-12-05T10:00:00.000Z'),
        }),
        candidate({
          slug: 'misma-marca-nueva',
          createdAt: new Date('2026-12-08T10:00:00.000Z'),
        }),
        candidate({
          slug: 'misma-marca-vieja',
          createdAt: new Date('2026-11-01T10:00:00.000Z'),
        }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
    );

    // §4.10.3: three same-brand products already satisfy the affinity rule, so
    // the newer other-brand product is NOT used to fill the fourth slot.
    expect(cards.map((card) => card.slug)).toEqual([
      'misma-marca-nueva',
      'misma-marca-vieja',
      'misma-marca-agotada',
    ]);
    expect(cards[0]).toEqual({
      slug: 'misma-marca-nueva',
      name: 'Producto',
      brand: "D'Adriana",
      availability: 'available',
      priceLabel: '$ 10.000',
    });
  });

  it('fills with the newest other brands only when fewer than two share the brand', () => {
    const cards = buildCrossSell(
      [
        candidate({ slug: 'misma-marca', createdAt: new Date('2026-11-01T10:00:00.000Z') }),
        candidate({
          slug: 'otra-vieja',
          brand: 'Otra',
          createdAt: new Date('2026-10-01T10:00:00.000Z'),
        }),
        candidate({
          slug: 'otra-nueva',
          brand: 'Otra',
          createdAt: new Date('2026-12-10T10:00:00.000Z'),
        }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
    );

    expect(cards.map((card) => card.slug)).toEqual([
      'misma-marca',
      'otra-nueva',
      'otra-vieja',
    ]);
  });

  it('uses other brands for every slot when none shares the brand', () => {
    const cards = buildCrossSell(
      [
        candidate({ slug: 'otra-vieja', brand: 'Otra' }),
        candidate({
          slug: 'otra-nueva',
          brand: 'Otra',
          createdAt: new Date('2026-12-10T10:00:00.000Z'),
        }),
        candidate({
          slug: 'tercera',
          brand: 'Tercera',
          createdAt: new Date('2026-12-05T10:00:00.000Z'),
        }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
    );

    expect(cards.map((card) => card.slug)).toEqual(['otra-nueva', 'tercera', 'otra-vieja']);
  });

  it('caps the fallback at the limit', () => {
    const cards = buildCrossSell(
      [
        candidate({ slug: 'misma-marca' }),
        candidate({
          slug: 'otra-nueva',
          brand: 'Otra',
          createdAt: new Date('2026-12-10T10:00:00.000Z'),
        }),
        candidate({
          slug: 'otra-vieja',
          brand: 'Otra',
          createdAt: new Date('2026-10-01T10:00:00.000Z'),
        }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
      2,
    );

    expect(cards.map((card) => card.slug)).toEqual(['misma-marca', 'otra-nueva']);
  });

  it('excludes the current product, caps at four and accepts a custom limit', () => {
    const candidates = Array.from({ length: 6 }, (_, index) =>
      candidate({ slug: `p-${index}` }),
    );
    const cards = buildCrossSell(
      [...candidates, candidate({ slug: 'actual' })],
      { slug: 'actual', brand: "D'Adriana" },
      2,
    );

    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.slug)).not.toContain('actual');
    expect(buildCrossSell(candidates, { slug: 'actual', brand: "D'Adriana" })).toHaveLength(4);
    expect(buildCrossSell(candidates, { slug: 'actual', brand: "D'Adriana" }, 0)).toEqual([]);
  });

  it('returns an empty list when there are no candidates', () => {
    expect(buildCrossSell([], { slug: 'actual', brand: "D'Adriana" })).toEqual([]);
  });

  it('breaks ties by slug so the order is deterministic', () => {
    const cards = buildCrossSell(
      [
        candidate({ slug: 'b', createdAt: new Date('2026-12-01T10:00:00.000Z') }),
        candidate({ slug: 'a', createdAt: new Date('2026-12-01T10:00:00.000Z') }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
    );
    expect(cards.map((card) => card.slug)).toEqual(['a', 'b']);
  });

  it('omits priceLabel when the candidate has no price', () => {
    const cards = buildCrossSell(
      [
        candidate({ slug: 'sin-precio', priceLabel: null }),
        candidate({ slug: 'precio-vacio', priceLabel: '   ' }),
      ],
      { slug: 'actual', brand: "D'Adriana" },
    );
    expect(cards[0]).not.toHaveProperty('priceLabel');
    expect(cards[1]).not.toHaveProperty('priceLabel');
  });
});

describe('attachCovers', () => {
  it('attaches the position=1 cover and leaves uncovered cards untouched', () => {
    const cards: ProductCardData[] = [
      { slug: 'con-portada', name: 'Con', brand: 'Marca', availability: 'available' },
      { slug: 'sin-portada', name: 'Sin', availability: 'out_of_stock' },
    ];
    const galleries = new Map<string, GalleryRow[]>([
      [
        'con-portada',
        [
          galleryRow({
            position: 2,
            media: { ...galleryRow().media, url: 'https://cdn.example/2.jpg' },
          }),
          galleryRow({
            position: 1,
            media: { ...galleryRow().media, url: 'https://cdn.example/1.jpg' },
          }),
        ],
      ],
      ['sin-portada', [galleryRow({ position: 2 })]],
    ]);

    expect(attachCovers(cards, galleries)).toEqual([
      {
        slug: 'con-portada',
        name: 'Con',
        brand: 'Marca',
        availability: 'available',
        image: 'https://cdn.example/1.jpg',
        hoverImage: 'https://cdn.example/2.jpg',
      },
      {
        slug: 'sin-portada',
        name: 'Sin',
        availability: 'out_of_stock',
        hoverImage: 'https://pub-example.r2.dev/media/id/original.jpg',
      },
    ]);
  });
});

describe('buildGalleryPayload', () => {
  const mediaId = '123e4567-e89b-12d3-a456-426614174000';

  it('accepts an ordered list with optional alt', () => {
    expect(
      buildGalleryPayload({ items: [{ mediaId, alt: ' Uno ' }, { mediaId: '223e4567-e89b-12d3-a456-426614174000' }] }),
    ).toEqual({
      items: [
        { mediaId, alt: 'Uno' },
        { mediaId: '223e4567-e89b-12d3-a456-426614174000', alt: null },
      ],
    });
    expect(buildGalleryPayload({ items: [] })).toEqual({ items: [] });
  });

  it('rejects malformed containers and duplicate ids', () => {
    expect(buildGalleryPayload(null)).toBeInstanceOf(ProductContentError);
    expect(buildGalleryPayload({})).toBeInstanceOf(ProductContentError);
    const duplicate = buildGalleryPayload({ items: [{ mediaId }, { mediaId }] });
    expect(duplicate).toBeInstanceOf(ProductContentError);
    expect((duplicate as ProductContentError).code).toBe('INVALID_GALLERY');
    const notObject = buildGalleryPayload({ items: [42] });
    expect(notObject).toBeInstanceOf(ProductContentError);
  });

  it('rejects invalid media ids and alt values', () => {
    const badMedia = buildGalleryPayload({ items: [{ mediaId: 'nope' }] });
    expect((badMedia as ProductContentError).code).toBe('INVALID_MEDIA_ID');

    const badAlt = buildGalleryPayload({ items: [{ mediaId, alt: 42 }] });
    expect((badAlt as ProductContentError).code).toBe('INVALID_GALLERY');

    const longAlt = buildGalleryPayload({
      items: [{ mediaId, alt: 'x'.repeat(PRODUCT_RULES.maxAltLength + 1) }],
    });
    expect(longAlt).toBeInstanceOf(ProductContentError);
  });

  it('enforces the gallery size cap', () => {
    const ids = Array.from({ length: PRODUCT_RULES.maxGalleryItems + 1 }, (_, index) =>
      // Deterministic unique UUID-shaped ids: 00000000-0000-4000-8000-00000000000X
      `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    );
    const result = buildGalleryPayload({ items: ids.map((id) => ({ mediaId: id })) });
    expect(result).toBeInstanceOf(ProductContentError);
    expect((result as ProductContentError).details).toEqual({ maxItems: 64 });
  });
});

describe('parseLocalImagePath', () => {
  it('keeps the Home image allowlist', () => {
    expect(parseLocalImagePath('/images/crema.jpg')).toBe('/images/crema.jpg');
    expect(parseLocalImagePath('//evil.example')).toBeNull();
    expect(parseLocalImagePath('https://evil.example/x.jpg')).toBeNull();
    expect(parseLocalImagePath('/images/../secret')).toBeNull();
  });
});

describe('productApiError', () => {
  it('maps a domain error to the API error contract', () => {
    const error = new ProductContentError(422, 'INVALID_GALLERY', 'Bad gallery', {
      maxItems: 64,
    });
    expect(productApiError(error)).toMatchObject({
      status: 422,
      code: 'INVALID_GALLERY',
      message: 'Bad gallery',
      details: { maxItems: 64 },
    });
  });
});
