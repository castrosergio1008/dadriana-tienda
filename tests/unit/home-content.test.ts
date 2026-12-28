import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  appConfigFindMany: vi.fn(),
  productFindMany: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@prisma/client', () => ({
  PrismaClient: class {
    appConfig = { findMany: prismaMock.appConfigFindMany };
    product = { findMany: prismaMock.productFindMany };
    $queryRaw = prismaMock.queryRaw;
  },
}));

import { buildHomeContent, loadHomeContent } from '../../lib/home-content';

beforeEach(() => {
  vi.unstubAllEnvs();
  prismaMock.appConfigFindMany.mockReset();
  prismaMock.productFindMany.mockReset();
  prismaMock.queryRaw.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function lastWarning(): string {
  const call = vi.mocked(console.warn).mock.calls.at(-1);
  expect(call).toBeDefined();
  return String(call?.[0]);
}

function imageOf(value: unknown): string | undefined {
  return buildHomeContent({
    selections: {
      mas_vendidos: [
        {
          slug: 'crema-facial',
          name: 'Crema facial',
          availability: 'available',
          image: value,
        },
      ],
    },
  }).selections.masVendidos[0]?.image;
}

describe('loadHomeContent degradation', () => {
  it('returns only approved static content when no database is configured', async () => {
    vi.stubEnv('DATABASE_URL', '');

    const content = await loadHomeContent();

    expect(content).toEqual({
      hero: {
        headline: 'Tu belleza, nuestra inspiración.',
        body: 'Descubre productos para cuidar tu piel y cabello con la calidad que mereces.',
        primaryCta: { label: 'Explorar catálogo completo', href: '#categories-title' },
      },
      navigation: [
        { label: 'Piel', href: '/piel' },
        { label: 'Cabello', href: '/cabello' },
        { label: 'Marcas', href: '/marcas' },
        { label: 'Tiendas', href: '/tiendas' },
      ],
      commitments: [
        'Cuidado para la piel y el cabello',
        'Atención por WhatsApp',
        'Tiendas físicas',
        'Compra acordada con el asesor',
      ],
      whatsappUrl: null,
      socials: [
        { label: 'Instagram', url: 'https://www.instagram.com/d_adriana_tienda' },
        { label: 'Facebook', url: 'https://www.facebook.com/dadrianatienda' },
      ],
      storesAvailable: false,
      selections: { masVendidos: [], masReferenciados: [] },
      showPricesInHome: false,
      legalLinks: [],
    });
    expect(prismaMock.appConfigFindMany).not.toHaveBeenCalled();

    const warning = lastWarning();
    expect(JSON.parse(warning)).toMatchObject({
      component: 'loadHomeContent',
      event: 'database_not_configured',
      requestId: expect.any(String),
    });
    expect(warning).not.toContain('DATABASE_URL');
  });

  it('degrades cleanly when the config query fails, without leaking error details', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockRejectedValue(
      new Error('connection refused at db-internal.example/573001234567'),
    );

    const content = await loadHomeContent();

    expect(content.whatsappUrl).toBeNull();
    expect(content.socials).toEqual([
      { label: 'Instagram', url: 'https://www.instagram.com/d_adriana_tienda' },
      { label: 'Facebook', url: 'https://www.facebook.com/dadrianatienda' },
    ]);
    expect(content.storesAvailable).toBe(false);
    expect(content.selections).toEqual({
      masVendidos: [],
      masReferenciados: [],
    });

    const warning = lastWarning();
    expect(JSON.parse(warning)).toMatchObject({
      event: 'config_read_failed',
      requestId: expect.any(String),
      errorType: 'Error',
    });
    expect(warning).not.toContain('573001234567');
    expect(warning).not.toContain('connection refused');
    expect(warning).not.toContain('\n    at ');
  });

  it('reads only the approved keys with a parameterized Prisma query', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      { key: 'whatsapp_number', value: '573001234567' },
      { key: 'unexpected_key', value: 'ignored' },
    ]);

    const content = await loadHomeContent();

    expect(content.whatsappUrl).toBe('https://wa.me/573001234567');
    expect(prismaMock.appConfigFindMany).toHaveBeenCalledWith({
      where: {
        key: {
          in: [
            'whatsapp_number',
            'instagram_url',
            'facebook_url',
            'stores',
            'selections',
            'show_prices_in_home',
          ],
        },
      },
      select: { key: true, value: true },
    });
  });
});

describe('curated selection resolution against products', () => {
  it('resolves published products, omits orphans and never emits priceLabel', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      {
        key: 'selections',
        value: {
          mas_vendidos: [
            {
              slug: 'crema-facial',
              name: 'Nombre viejo',
              brand: 'Marca vieja',
              priceLabel: '$ 9.999',
              availability: 'available',
              image: '/images/crema.jpg',
            },
            { slug: 'orphan-product', name: 'Huérfano', availability: 'available' },
          ],
          mas_referenciados: [],
        },
      },
    ]);
    prismaMock.productFindMany.mockResolvedValue([
      { slug: 'crema-facial', name: 'Crema facial', brand: "D'Adriana", available: false },
    ]);

    const content = await loadHomeContent();

    expect(content.selections.masVendidos).toEqual([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        image: '/images/crema.jpg',
        availability: 'out_of_stock',
        badge: 'out_of_stock',
      },
    ]);
    expect(JSON.stringify(content.selections)).not.toContain('priceLabel');

    const orphan = vi
      .mocked(console.warn)
      .mock.calls.map((call) => JSON.parse(String(call[0])))
      .find((entry) => entry.event === 'selection_slug_orphan');
    expect(orphan).toMatchObject({
      component: 'loadHomeContent',
      slug: 'orphan-product',
      requestId: expect.any(String),
    });
    expect(prismaMock.productFindMany).toHaveBeenCalledTimes(1);
  });

  it('does not query products when no selection carries a slug', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      { key: 'selections', value: { mas_vendidos: [], mas_referenciados: [] } },
    ]);

    await loadHomeContent();

    expect(prismaMock.productFindMany).not.toHaveBeenCalled();
  });

  it('degrades to empty selections when the catalog read fails', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      {
        key: 'selections',
        value: { mas_vendidos: [{ slug: 'crema-facial' }], mas_referenciados: [] },
      },
    ]);
    prismaMock.productFindMany.mockRejectedValue(
      new Error('relation "products" does not exist at db.internal/5432'),
    );

    const content = await loadHomeContent();

    expect(content.selections).toEqual({ masVendidos: [], masReferenciados: [] });
    const warning = lastWarning();
    expect(JSON.parse(warning)).toMatchObject({
      event: 'catalog_read_failed',
      errorType: 'Error',
    });
    expect(warning).not.toContain('db.internal');
    expect(warning).not.toContain('does not exist');
  });
});

describe('show_prices_in_home (DD-CAT-02 S2)', () => {
  function galleryRow(position: number, url: string) {
    return {
      mediaId: '223e4567-e89b-12d3-a456-426614174000',
      position,
      alt: null,
      refKey: 'crema-facial',
      productId: null,
      url,
      mimeType: 'image/jpeg',
      width: 800,
      height: 800,
      bytes: 1000,
    };
  }

  it('stays off when the key is absent, malformed or false', () => {
    expect(buildHomeContent({}).showPricesInHome).toBe(false);
    expect(buildHomeContent({ show_prices_in_home: false }).showPricesInHome).toBe(false);
    expect(buildHomeContent({ show_prices_in_home: 'false' }).showPricesInHome).toBe(false);
    expect(buildHomeContent({ show_prices_in_home: 'yes' }).showPricesInHome).toBe(false);
    expect(buildHomeContent({ show_prices_in_home: 1 }).showPricesInHome).toBe(false);
    expect(buildHomeContent({ show_prices_in_home: true }).showPricesInHome).toBe(true);
    expect(buildHomeContent({ show_prices_in_home: ' true ' }).showPricesInHome).toBe(true);
  });

  it('emits priceLabel and the gallery cover only when the flag is on', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      {
        key: 'selections',
        value: {
          mas_vendidos: [{ slug: 'crema-facial', image: '/images/configurada.jpg' }],
          mas_referenciados: [],
        },
      },
      { key: 'show_prices_in_home', value: true },
    ]);
    prismaMock.productFindMany.mockResolvedValue([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        available: true,
        priceLabel: '$ 45.000',
      },
    ]);
    prismaMock.queryRaw.mockResolvedValue([
      galleryRow(2, 'https://cdn.example/2.jpg'),
      galleryRow(1, 'https://cdn.example/1.jpg'),
    ]);

    const content = await loadHomeContent();

    expect(content.showPricesInHome).toBe(true);
    expect(content.selections.masVendidos).toEqual([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        image: 'https://cdn.example/1.jpg',
        hoverImage: 'https://cdn.example/2.jpg',
        availability: 'available',
        priceLabel: '$ 45.000',
      },
    ]);
    expect(prismaMock.queryRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps prices hidden when the flag is off but still loads gallery covers for images', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      {
        key: 'selections',
        value: {
          mas_vendidos: [{ slug: 'crema-facial', image: '/images/configurada.jpg' }],
          mas_referenciados: [],
        },
      },
      { key: 'show_prices_in_home', value: false },
    ]);
    prismaMock.productFindMany.mockResolvedValue([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        available: true,
        priceLabel: '$ 45.000',
      },
    ]);
    prismaMock.queryRaw.mockResolvedValue([]);

    const content = await loadHomeContent();

    expect(content.showPricesInHome).toBe(false);
    expect(content.selections.masVendidos).toEqual([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        image: '/images/configurada.jpg',
        availability: 'available',
      },
    ]);
    expect(JSON.stringify(content.selections)).not.toContain('priceLabel');
    expect(prismaMock.queryRaw).toHaveBeenCalledTimes(1);
  });

  it('keeps prices and selections when the gallery read fails', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      {
        key: 'selections',
        value: {
          mas_vendidos: [{ slug: 'crema-facial', image: '/images/configurada.jpg' }],
          mas_referenciados: [],
        },
      },
      { key: 'show_prices_in_home', value: true },
    ]);
    prismaMock.productFindMany.mockResolvedValue([
      {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        available: true,
        priceLabel: '$ 45.000',
      },
    ]);
    prismaMock.queryRaw.mockRejectedValue(new Error('boom'));

    const content = await loadHomeContent();

    expect(content.selections.masVendidos[0]).toMatchObject({
      slug: 'crema-facial',
      priceLabel: '$ 45.000',
      image: '/images/configurada.jpg',
    });
    const warning = lastWarning();
    expect(JSON.parse(warning)).toMatchObject({
      event: 'gallery_read_failed',
      errorType: 'Error',
    });
  });

  it('does not read galleries when the flag is on but there is nothing to resolve', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://synthetic-only');
    prismaMock.appConfigFindMany.mockResolvedValue([
      { key: 'show_prices_in_home', value: true },
      { key: 'selections', value: { mas_vendidos: [], mas_referenciados: [] } },
    ]);

    const content = await loadHomeContent();

    expect(content.showPricesInHome).toBe(true);
    expect(prismaMock.productFindMany).not.toHaveBeenCalled();
    expect(prismaMock.queryRaw).not.toHaveBeenCalled();
  });
});

describe('WhatsApp validation', () => {
  it.each([
    '3001234567',
    '57300123456',
    '5730012345678',
    '573001234567?source=home',
    'https://wa.me/573001234567',
    573001234567,
  ])('rejects the invalid number %j', (value) => {
    expect(buildHomeContent({ whatsapp_number: value }).whatsappUrl).toBeNull();
  });

  it('builds the wa.me URL from a valid Colombian number', () => {
    const content = buildHomeContent({ whatsapp_number: ' 573001234567 ' });

    expect(content.whatsappUrl).toBe('https://wa.me/573001234567');
  });
});

describe('social link allowlist', () => {
  it('rejects injected domains, wrong protocols and lookalike hostnames', () => {
    // Both configured values are invalid: nothing is rendered for either
    // provider, and the approved fallback is never used for a present value.
    expect(
      buildHomeContent({
        instagram_url: 'https://instagram.com.evil.example/profile',
        facebook_url: 'https://evil.example/?next=https%3A%2F%2Ffacebook.com%2Fx',
      }).socials,
    ).toEqual([]);

    // A rejected provider stays hidden while the untouched provider keeps its
    // approved profile: no injected host ever reaches the UI.
    const labelsFor = (config: Parameters<typeof buildHomeContent>[0]) =>
      buildHomeContent(config).socials.map((item) => item.label);

    expect(labelsFor({ instagram_url: 'http://instagram.com/profile' })).toEqual([
      'Facebook',
    ]);
    expect(labelsFor({ facebook_url: 'javascript:alert(1)' })).toEqual(['Instagram']);
    expect(labelsFor({ facebook_url: 'https://facebook.com.evil.example' })).toEqual([
      'Instagram',
    ]);
  });

  it('rejects non-default ports and embedded credentials', () => {
    const labelsFor = (config: Parameters<typeof buildHomeContent>[0]) =>
      buildHomeContent(config).socials.map((item) => item.label);

    // The WHATWG parser folds the default HTTPS port away, so :443 stays valid.
    expect(labelsFor({ facebook_url: 'https://www.facebook.com/dadrianatienda:443' })).toEqual([
      'Instagram',
      'Facebook',
    ]);
    expect(labelsFor({ instagram_url: 'https://www.instagram.com:8443/dadriana' })).toEqual([
      'Facebook',
    ]);
    expect(
      labelsFor({ instagram_url: 'https://user:pass@www.instagram.com/dadriana' }),
    ).toEqual(['Facebook']);
  });

  it('keeps exact allowed hosts over HTTPS', () => {
    const content = buildHomeContent({
      instagram_url: 'https://www.instagram.com/dadriana',
      facebook_url: 'https://facebook.com/dadriana',
    });

    expect(content.socials).toEqual([
      { label: 'Instagram', url: 'https://www.instagram.com/dadriana' },
      { label: 'Facebook', url: 'https://facebook.com/dadriana' },
    ]);
  });

  it('falls back to the approved profiles when the keys are absent or empty', () => {
    const approved = [
      { label: 'Instagram', url: 'https://www.instagram.com/d_adriana_tienda' },
      { label: 'Facebook', url: 'https://www.facebook.com/dadrianatienda' },
    ];

    expect(buildHomeContent({}).socials).toEqual(approved);
    expect(
      buildHomeContent({
        instagram_url: '',
        facebook_url: '   ',
        whatsapp_number: null,
      }).socials,
    ).toEqual(approved);
    expect(
      buildHomeContent({ instagram_url: null, facebook_url: null }).socials,
    ).toEqual(approved);
  });

  it('lets app_config override the approved profiles', () => {
    const content = buildHomeContent({
      instagram_url: 'https://instagram.com/tienda_temporal',
      facebook_url: 'https://www.facebook.com/tienda.temporal',
    });

    expect(content.socials).toEqual([
      { label: 'Instagram', url: 'https://instagram.com/tienda_temporal' },
      { label: 'Facebook', url: 'https://www.facebook.com/tienda.temporal' },
    ]);
  });

  it('strips query strings and fragments from profile URLs', () => {
    const content = buildHomeContent({
      instagram_url: 'https://www.instagram.com/d_adriana_tienda?fqnt=tracking',
      facebook_url: 'https://www.facebook.com/dadrianatienda#photos',
    });

    expect(content.socials).toEqual([
      { label: 'Instagram', url: 'https://www.instagram.com/d_adriana_tienda' },
      { label: 'Facebook', url: 'https://www.facebook.com/dadrianatienda' },
    ]);
  });
});

describe('product image validation', () => {
  it.each([
    '/\\evil.com',
    '//evil.com',
    '/bad path',
    '/bad\tpath',
    'https://user@evil.com/x',
    'https://cdn.example.com:8443/x.jpg',
    'https://cdn.example.com/x.jpg',
    '/%5C%5Cevil.com',
    '/%2f%2fevil.com',
    '/images/..%2f..%2fx',
    '/images/producto.jpg?size=large',
    '/images/producto.jpg#top',
  ])('rejects unsafe image %j', (value) => {
    expect(imageOf(value)).toBeUndefined();
  });

  it('accepts a single-slash local image path', () => {
    expect(imageOf('/images/producto.jpg')).toBe('/images/producto.jpg');
  });
});

describe('curated selections', () => {
  it('returns empty arrays when the stored selection is empty or malformed', () => {
    expect(
      buildHomeContent({
        selections: { mas_vendidos: [], mas_referenciados: [] },
      }).selections,
    ).toEqual({ masVendidos: [], masReferenciados: [] });

    expect(buildHomeContent({}).selections).toEqual({
      masVendidos: [],
      masReferenciados: [],
    });
    expect(buildHomeContent({ selections: 'not-an-object' }).selections).toEqual({
      masVendidos: [],
      masReferenciados: [],
    });
  });

  it('parses the DD-CAT-03 enriched card fields and gates the rating', () => {
    const content = buildHomeContent({
      selections: {
        mas_vendidos: [
          {
            slug: 'crema-facial',
            name: 'Crema facial',
            brand: "D'Adriana",
            availability: 'available',
            benefit: 'Hidrata',
            presentationLabel: '400 ml · Seca',
            ratingAverage: 4.6,
            ratingCount: 12,
            badge: 'sale',
            publishedAt: '2026-12-15T10:00:00.000Z',
            compareAtPrice: '$ 60.000',
          },
          {
            slug: 'pocas-resenas',
            name: 'Pocas reseñas',
            availability: 'available',
            ratingAverage: 5,
            ratingCount: 2,
          },
        ],
        mas_referenciados: [],
      },
    });

    expect(content.selections.masVendidos[0]).toMatchObject({
      slug: 'crema-facial',
      benefit: 'Hidrata',
      presentationLabel: '400 ml · Seca',
      ratingAverage: 4.6,
      ratingCount: 12,
      badge: 'sale',
      publishedAt: '2026-12-15T10:00:00.000Z',
      compareAtPrice: '$ 60.000',
    });
    expect(content.selections.masVendidos[1]).toMatchObject({ ratingCount: 2 });
    expect(content.selections.masVendidos[1]).not.toHaveProperty('ratingAverage');
  });

  it('drops malformed DD-CAT-03 values instead of inventing them', () => {
    const content = buildHomeContent({
      selections: {
        mas_vendidos: [
          {
            slug: 'datos-invalidos',
            name: 'Datos inválidos',
            availability: 'available',
            ratingAverage: 9,
            ratingCount: -1,
            badge: 'exploding',
            publishedAt: 'not-a-date',
            compareAtPrice: '   ',
          },
        ],
        mas_referenciados: [],
      },
    });

    const [card] = content.selections.masVendidos;
    expect(card).not.toHaveProperty('ratingAverage');
    expect(card).not.toHaveProperty('ratingCount');
    expect(card).not.toHaveProperty('badge');
    expect(card).not.toHaveProperty('publishedAt');
    expect(card).not.toHaveProperty('compareAtPrice');
  });

  it('normalizes valid items and drops unsafe or incomplete ones', () => {
    const content = buildHomeContent({
      selections: {
        mas_vendidos: [
          {
            slug: 'crema-facial',
            name: 'Crema facial',
            brand: 'D’Adriana',
            priceLabel: '$ 45.000',
            availability: 'available',
          },
          { slug: 'javascript:alert(1)', name: 'Bad', availability: 'available' },
          { slug: 'sin-precio', name: 'Sin precio' },
        ],
        mas_referenciados: 'invalid',
      },
    });

    expect(content.selections).toEqual({
      masVendidos: [
        {
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: 'D’Adriana',
          priceLabel: '$ 45.000',
          availability: 'available',
        },
      ],
      masReferenciados: [],
    });
  });
});
