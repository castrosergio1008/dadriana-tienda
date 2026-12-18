import { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { loadHomeContent } from '../../lib/home-content';

// Created only after the DATABASE_URL guard passes: a non-local URL must fail
// before any client exists or any upsert can reach a real deployment.
let prisma: PrismaClient | undefined;

function getPrisma(): PrismaClient {
  if (!prisma) {
    throw new Error('PrismaClient is unavailable; the database guard did not pass.');
  }
  return prisma;
}

// Synthetic CI values only; the WhatsApp number and social handles exist
// exclusively in fixtures/tests and never in the UI or the client bundle.
type ConfigKey =
  | 'whatsapp_number'
  | 'instagram_url'
  | 'facebook_url'
  | 'stores'
  | 'selections'
  | 'show_prices_in_home';

const VALID_CONFIG: Record<ConfigKey, Prisma.InputJsonValue> = {
  whatsapp_number: '573001234567',
  instagram_url: 'https://www.instagram.com/dadriana_test',
  facebook_url: 'https://www.facebook.com/dadriana.test',
  stores: [],
  show_prices_in_home: false,
  selections: {
    mas_vendidos: [
      {
        slug: 'fixture-serum-qa',
        name: 'Sérum sintético QA',
        availability: 'available',
      },
    ],
    mas_referenciados: [
      {
        slug: 'fixture-crema-qa',
        name: 'Crema sintética QA',
        availability: 'out_of_stock',
      },
    ],
  },
};

async function upsertConfig(
  key: ConfigKey,
  value: Prisma.InputJsonValue,
): Promise<void> {
  await getPrisma().appConfig.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

async function restoreValidConfig(): Promise<void> {
  for (const [key, value] of Object.entries(VALID_CONFIG)) {
    await upsertConfig(key as ConfigKey, value);
  }
}

// DD-CAT-01: the Home resolves curated slugs against `products`, so the fixture
// catalog must contain the same synthetic slugs as `app_config.selections`.
type ProductFixture = {
  slug: string;
  name: string;
  brand: string;
  available: boolean;
  published: boolean;
};

const PRODUCT_FIXTURES: readonly ProductFixture[] = [
  {
    slug: 'fixture-serum-qa',
    name: 'Sérum sintético QA',
    brand: "D'Adriana",
    available: true,
    published: true,
  },
  {
    slug: 'fixture-crema-qa',
    name: 'Crema sintética QA',
    brand: "D'Adriana",
    available: false,
    published: true,
  },
];

async function restoreProductFixtures(): Promise<void> {
  for (const fixture of PRODUCT_FIXTURES) {
    await getPrisma().product.upsert({
      where: { slug: fixture.slug },
      create: fixture,
      update: {
        name: fixture.name,
        brand: fixture.brand,
        available: fixture.available,
        published: fixture.published,
        priceLabel: null,
        deletedAt: null,
      },
    });
  }
}

beforeAll(async () => {
  // No client and no connection until the URL is proven local. The guard also
  // covers a missing/invalid URL and rejects host/hostaddr query overrides.
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
  await prisma.$connect();
});

// Reset before every case so the suite does not depend on execution order.
beforeEach(async () => {
  await restoreValidConfig();
  await restoreProductFixtures();
});

afterAll(async () => {
  // If the guard rejected the URL there is no client to clean up; avoid
  // masking the guard error with a teardown failure.
  if (!prisma) {
    return;
  }
  try {
    await restoreValidConfig();
    await restoreProductFixtures();
  } finally {
    await prisma.$disconnect();
  }
});

describe('loadHomeContent against app_config', () => {
  it('normalizes WhatsApp, allowed socials and curated selections from the database', async () => {
    const content = await loadHomeContent();

    expect(content.whatsappUrl).toBe('https://wa.me/573001234567');
    expect(content.socials).toEqual([
      { label: 'Instagram', url: 'https://www.instagram.com/dadriana_test' },
      { label: 'Facebook', url: 'https://www.facebook.com/dadriana.test' },
    ]);
    expect(content.storesAvailable).toBe(false);
    expect(content.selections.masVendidos).toEqual([
      {
        slug: 'fixture-serum-qa',
        name: 'Sérum sintético QA',
        brand: "D'Adriana",
        availability: 'available',
      },
    ]);
    expect(content.selections.masReferenciados).toEqual([
      {
        slug: 'fixture-crema-qa',
        name: 'Crema sintética QA',
        brand: "D'Adriana",
        availability: 'out_of_stock',
        badge: 'out_of_stock',
      },
    ]);
  });

  it('discards invalid values injected into app_config', async () => {
    await upsertConfig('whatsapp_number', 'javascript:alert(1)');
    await upsertConfig('instagram_url', 'https://instagram.com.evil.example/profile');

    const content = await loadHomeContent();

    expect(content.whatsappUrl).toBeNull();
    expect(content.socials).toEqual([
      { label: 'Facebook', url: 'https://www.facebook.com/dadriana.test' },
    ]);
    // Unrelated keys keep loading normally from the same database read.
    expect(content.selections.masVendidos).toHaveLength(1);
  });

  it('omits unpublished products and orphan slugs from the resolved selections', async () => {
    await getPrisma().product.update({
      where: { slug: 'fixture-serum-qa' },
      data: { published: false },
    });
    await upsertConfig('selections', {
      mas_vendidos: [
        { slug: 'fixture-serum-qa', name: 'Sérum sintético QA', availability: 'available' },
        { slug: 'fixture-crema-qa', name: 'Crema sintética QA', availability: 'out_of_stock' },
        { slug: 'orphan-qa', name: 'Huérfano QA', availability: 'available' },
      ],
      mas_referenciados: [],
    });

    const content = await loadHomeContent();

    // Only the published product survives; name/brand come from `products`.
    expect(content.selections.masVendidos).toEqual([
      {
        slug: 'fixture-crema-qa',
        name: 'Crema sintética QA',
        brand: "D'Adriana",
        availability: 'out_of_stock',
        badge: 'out_of_stock',
      },
    ]);
    expect(JSON.stringify(content.selections)).not.toContain('priceLabel');
  });

  it('emits priceLabel and the gallery cover only with show_prices_in_home=true', async () => {
    const mediaId = 'bbbbbbbb-0000-4000-8000-000000000001';
    const mediaUrl = `https://pub-example.r2.dev/media/${mediaId}/original.jpg`;

    await upsertConfig('show_prices_in_home', true);
    await getPrisma().product.update({
      where: { slug: 'fixture-serum-qa' },
      data: { priceLabel: '$ 45.000' },
    });
    await getPrisma().media.upsert({
      where: { id: mediaId },
      create: {
        id: mediaId,
        storageKey: `media/${mediaId}/original.jpg`,
        url: mediaUrl,
        mimeType: 'image/jpeg',
        width: 800,
        height: 800,
        bytes: 1000,
        alt: 'Sérum sintético',
        checksum: mediaId.replace(/-/g, ''),
      },
      update: { url: mediaUrl },
    });
    await getPrisma().mediaAssignment.upsert({
      where: {
        scope_slot_refKey_position: {
          scope: 'PRODUCT',
          slot: 'PRODUCT_GALLERY',
          refKey: 'fixture-serum-qa',
          position: 1,
        },
      },
      create: {
        mediaId,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: 'fixture-serum-qa',
        position: 1,
        alt: 'Sérum sintético',
      },
      update: { mediaId, alt: 'Sérum sintético' },
    });

    try {
      const content = await loadHomeContent();

      expect(content.showPricesInHome).toBe(true);
      expect(content.selections.masVendidos[0]).toEqual({
        slug: 'fixture-serum-qa',
        name: 'Sérum sintético QA',
        brand: "D'Adriana",
        image: mediaUrl,
        availability: 'available',
        priceLabel: '$ 45.000',
      });
    } finally {
      await getPrisma().mediaAssignment.deleteMany({
        where: { refKey: 'fixture-serum-qa', slot: 'PRODUCT_GALLERY' },
      });
      await getPrisma().media.deleteMany({ where: { id: mediaId } });
      await upsertConfig('show_prices_in_home', false);
    }
  });
});
