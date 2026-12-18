import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { loadHomeContent } from '../../lib/home-content';
import { loadPublishedProductBySlug } from '../../lib/product-catalog';
import {
  applyMediaSchema,
  resetMediaData,
  splitSqlStatements,
} from './helpers/media-admin-harness';

// DD-CAT-03: migration, Home loader and cross-sell loader under test.
const MIGRATION_DIR = '../../prisma/migrations/20261217000000_add_product_card_fields';

let prisma: PrismaClient;

async function executeSql(sql: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const statement of splitSqlStatements(sql)) {
      await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 60_000 });
}

function readMigrationFile(name: 'migration.sql' | 'down.sql'): string {
  return readFileSync(new URL(`${MIGRATION_DIR}/${name}`, import.meta.url), 'utf8');
}

/** The rating backfill is the last statement; located by structure, not comment. */
function backfillOnly(): string {
  const sql = readMigrationFile('migration.sql');
  const marker = 'UPDATE "products" p';
  const start = sql.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start);
}

async function columnExists(table: string, column: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
    ) AS exists`,
    table,
    column,
  );
  return rows[0]?.exists ?? false;
}

async function seedReview(
  productId: string,
  rating: number,
  status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'APPROVED',
): Promise<void> {
  await prisma.review.create({
    data: {
      productId,
      rating,
      title: 'Opinión de prueba',
      body: 'Cuerpo suficientemente largo para validar.',
      authorName: 'Ana',
      consentVersion: '2026-12',
      consentAt: new Date(),
      status,
    },
  });
}

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('DD-CAT-03 migration', () => {
  it('adds the four columns with the documented defaults and bounds', async () => {
    for (const column of ['ratingAverage', 'ratingCount', 'compareAtPrice', 'stockCount']) {
      expect(await columnExists('products', column)).toBe(true);
    }

    const product = await prisma.product.create({
      data: { slug: 'sin-agregado', name: 'Sin agregado', brand: 'Marca' },
    });
    expect(product.ratingAverage).toBeNull();
    expect(product.ratingCount).toBe(0);
    expect(product.compareAtPrice).toBeNull();
    expect(product.stockCount).toBeNull();

    await expect(
      prisma.product.create({
        data: { slug: 'rating-alto', name: 'Rating alto', brand: 'Marca', ratingAverage: 6 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.product.create({
        data: { slug: 'count-negativo', name: 'Count negativo', brand: 'Marca', ratingCount: -1 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.product.create({
        data: { slug: 'stock-negativo', name: 'Stock negativo', brand: 'Marca', stockCount: -1 },
      }),
    ).rejects.toThrow();
  });

  it('backfills the aggregate from APPROVED reviews only', async () => {
    const product = await prisma.product.create({
      data: { slug: 'backfill', name: 'Backfill', brand: 'Marca' },
    });
    await seedReview(product.id, 5);
    await seedReview(product.id, 5);
    await seedReview(product.id, 4);
    await seedReview(product.id, 1, 'PENDING');
    await seedReview(product.id, 1, 'REJECTED');

    await executeSql(backfillOnly());

    const row = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(row.ratingAverage).toBe(4.7);
    expect(row.ratingCount).toBe(3);
  });

  it('down.sql removes the columns and the migration can be re-applied', async () => {
    const product = await prisma.product.create({
      data: { slug: 'rollback', name: 'Rollback', brand: 'Marca' },
    });
    await seedReview(product.id, 5);
    await executeSql(backfillOnly());

    await executeSql(readMigrationFile('down.sql'));
    for (const column of ['ratingAverage', 'ratingCount', 'compareAtPrice', 'stockCount']) {
      expect(await columnExists('products', column)).toBe(false);
    }

    await executeSql(readMigrationFile('migration.sql'));
    for (const column of ['ratingAverage', 'ratingCount', 'compareAtPrice', 'stockCount']) {
      expect(await columnExists('products', column)).toBe(true);
    }
    const row = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(row.ratingAverage).toBe(5);
    expect(row.ratingCount).toBe(1);
  });
});

describe('DD-CAT-03 Home loader enrichment', () => {
  it('fills the card from the published product row', async () => {
    await prisma.product.create({
      data: {
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        published: true,
        available: true,
        priceLabel: '$ 45.000',
        shortDescription: 'Piel seca',
        benefits: ['Hidrata', 'Nutre'],
        size: '400 ml',
        skinTypes: ['DRY'],
        ratingAverage: 4.6,
        ratingCount: 12,
        compareAtPrice: '$ 60.000',
        stockCount: 4,
        publishedAt: new Date('2026-12-15T10:00:00.000Z'),
      },
    });
    await prisma.appConfig.upsert({
      where: { key: 'selections' },
      create: {
        key: 'selections',
        value: {
          mas_vendidos: [{ slug: 'crema-facial', name: 'viejo', availability: 'available' }],
          mas_referenciados: [],
        },
      },
      update: {
        value: {
          mas_vendidos: [{ slug: 'crema-facial', name: 'viejo', availability: 'available' }],
          mas_referenciados: [],
        },
      },
    });
    await prisma.appConfig.upsert({
      where: { key: 'show_prices_in_home' },
      create: { key: 'show_prices_in_home', value: true },
      update: { value: true },
    });

    const content = await loadHomeContent();

    expect(content.selections.masVendidos[0]).toMatchObject({
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      availability: 'available',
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
});

describe('DD-CAT-03 cross-sell loader enrichment', () => {
  it('fills the related card from the candidate row', async () => {
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000001',
        slug: 'crema-facial',
        name: 'Crema facial',
        brand: "D'Adriana",
        published: true,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000002',
        slug: 'serum-facial',
        name: 'Sérum facial',
        brand: "D'Adriana",
        published: true,
        priceLabel: '$ 30.000',
        benefits: ['Ilumina'],
        size: '30 ml',
        skinTypes: ['MIXED'],
        ratingAverage: 4.2,
        ratingCount: 8,
        stockCount: 10,
        publishedAt: new Date('2026-10-01T10:00:00.000Z'),
      },
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial');

    expect(data?.related[0]).toMatchObject({
      slug: 'serum-facial',
      benefit: 'Ilumina',
      presentationLabel: '30 ml · Mixta',
      ratingAverage: 4.2,
      ratingCount: 8,
      priceLabel: '$ 30.000',
      publishedAt: '2026-10-01T10:00:00.000Z',
    });
    // stockCount 10 and a publishedAt older than the badge window: no badge.
    expect(data?.related[0]).not.toHaveProperty('badge');
  });
});
