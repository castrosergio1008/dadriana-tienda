import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import {
  applyMediaSchema,
  resetMediaData,
  splitSqlStatements,
} from './helpers/media-admin-harness';

const M4_DIR = '../../prisma/migrations/20261218000003_add_product_price_fields';
const M5_DIR = '../../prisma/migrations/20261218000004_add_product_variants';

let prisma: PrismaClient;

/** Runs a SQL script inside one transaction so TEMPORARY objects stay visible. */
async function executeSql(sql: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const statement of splitSqlStatements(sql)) {
      await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 60_000 });
}

function readMigration(dir: string, name: 'migration.sql' | 'down.sql'): string {
  return readFileSync(new URL(`${dir}/${name}`, import.meta.url), 'utf8');
}

/** M4 backfill: marker table + batch loop + publishedAt approximation. */
function priceBackfill(): string {
  const sql = readMigration(M4_DIR, 'migration.sql');
  const start = sql.indexOf('CREATE TEMPORARY TABLE "catalog_m4_done"');
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start);
}

/** M5 backfill: one default variant per live product. */
function variantBackfill(): string {
  const sql = readMigration(M5_DIR, 'migration.sql');
  const start = sql.indexOf('INSERT INTO "product_variants"');
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start);
}

async function tableExists(table: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
    'SELECT to_regclass($1) IS NOT NULL AS exists',
    `public.${table}`,
  );
  return rows[0]?.exists ?? false;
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

async function parsePrice(label: string): Promise<number | null> {
  const rows = await prisma.$queryRawUnsafe<Array<{ cents: bigint | null }>>(
    'SELECT "catalog_price_label_to_cents"($1::text) AS cents',
    label,
  );
  const value = rows[0]?.cents;
  return value === null || value === undefined ? null : Number(value);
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

describe('M4 price/publication migration', () => {
  it('parses the documented price label formats', async () => {
    expect(await parsePrice('$ 45.000')).toBe(4_500_000);
    expect(await parsePrice('$ 1.234.567')).toBe(123_456_700);
    expect(await parsePrice('$ 45.000,50')).toBe(4_500_050);
    // Ambiguous / out-of-range / no-price labels are total: NULL, never throw.
    expect(await parsePrice('$ 1,234')).toBeNull();
    expect(await parsePrice('$ 99999999999999999999')).toBeNull();
    expect(await parsePrice('Precio en tienda')).toBeNull();
  });

  it('backfills priceCents and publishedAt idempotently', async () => {
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000001',
        slug: 'pub',
        name: 'Pub',
        brand: 'Marca',
        priceLabel: '$ 45.000',
        published: true,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000002',
        slug: 'draft',
        name: 'Draft',
        brand: 'Marca',
        priceLabel: '$ 45.000,50',
        published: false,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000003',
        slug: 'no-price',
        name: 'NoPrice',
        brand: 'Marca',
        priceLabel: 'Precio en tienda',
        published: true,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000004',
        slug: 'overflow',
        name: 'Overflow',
        brand: 'Marca',
        priceLabel: '$ 99999999999999999999',
        published: false,
      },
    });

    await executeSql(priceBackfill());

    const rows = await prisma.$queryRawUnsafe<
      Array<{ slug: string; priceCents: bigint | null; publishedAt: Date | null }>
    >('SELECT "slug", "priceCents", "publishedAt" FROM "products" ORDER BY "slug"');
    const bySlug = new Map(rows.map((row) => [row.slug, row]));
    expect(Number(bySlug.get('pub')?.priceCents)).toBe(4_500_000);
    expect(Number(bySlug.get('draft')?.priceCents)).toBe(4_500_050);
    expect(bySlug.get('no-price')?.priceCents).toBeNull();
    expect(bySlug.get('overflow')?.priceCents).toBeNull();
    expect(bySlug.get('pub')?.publishedAt).not.toBeNull();
    expect(bySlug.get('no-price')?.publishedAt).not.toBeNull();
    expect(bySlug.get('draft')?.publishedAt).toBeNull();

    await executeSql(priceBackfill());

    const after = await prisma.$queryRawUnsafe<
      Array<{ slug: string; priceCents: bigint | null; publishedAt: Date | null }>
    >('SELECT "slug", "priceCents", "publishedAt" FROM "products" ORDER BY "slug"');
    expect(after).toEqual(rows);
  });

  it('enforces the price CHECKs', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "products" ("id", "slug", "name", "brand", "priceCents", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), 'neg', 'N', 'M', -1, now(), now())`,
      ),
    ).rejects.toThrow(/products_priceCents_check|check constraint/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "products" ("id", "slug", "name", "brand", "taxRateBp", "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), 'tax', 'T', 'M', 10001, now(), now())`,
      ),
    ).rejects.toThrow(/products_taxRateBp_check|check constraint/i);
  });

  it('down.sql removes the function/columns and M4 can be re-applied', async () => {
    await executeSql(readMigration(M4_DIR, 'down.sql'));

    expect(await columnExists('products', 'priceCents')).toBe(false);
    expect(await columnExists('products', 'currency')).toBe(false);
    expect(await columnExists('products', 'taxRateBp')).toBe(false);
    expect(await columnExists('products', 'publishedAt')).toBe(false);
    const fn = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
      `SELECT to_regprocedure('public.catalog_price_label_to_cents(text)') IS NOT NULL AS exists`,
    );
    expect(fn[0]?.exists).toBe(false);

    await executeSql(readMigration(M4_DIR, 'migration.sql'));

    expect(await columnExists('products', 'priceCents')).toBe(true);
    expect(await parsePrice('$ 45.000')).toBe(4_500_000);
  });
});

describe('M5 variants migration', () => {
  it('creates one default variant per live product and copies size/price', async () => {
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000011',
        slug: 'size',
        name: 'Size',
        brand: 'Marca',
        size: '50ml',
        priceCents: 4_500_000n,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000012',
        slug: 'no-size',
        name: 'NoSize',
        brand: 'Marca',
        priceCents: 100n,
      },
    });
    await prisma.product.create({
      data: {
        id: 'eeeeeeee-0000-4000-8000-000000000013',
        slug: 'deleted',
        name: 'Deleted',
        brand: 'Marca',
        size: '10ml',
        priceCents: 500n,
        deletedAt: new Date(),
      },
    });

    await executeSql(variantBackfill());

    const variants = await prisma.$queryRawUnsafe<
      Array<{
        slug: string;
        presentation: string | null;
        priceCents: bigint | null;
        sku: string | null;
        isDefault: boolean;
      }>
    >(
      `SELECT p."slug" AS slug, v."presentation" AS presentation,
              v."priceCents" AS "priceCents", v."sku" AS sku,
              v."is_default" AS "isDefault"
         FROM "product_variants" v
         JOIN "products" p ON p."id" = v."productId"
        ORDER BY p."slug"`,
    );
    expect(variants).toHaveLength(2);
    const bySlug = new Map(variants.map((row) => [row.slug, row]));
    expect(bySlug.get('size')).toMatchObject({
      presentation: '50ml',
      sku: null,
      isDefault: true,
    });
    expect(Number(bySlug.get('size')?.priceCents)).toBe(4_500_000);
    expect(bySlug.get('no-size')).toMatchObject({
      presentation: null,
      sku: null,
      isDefault: true,
    });
    expect(bySlug.has('deleted')).toBe(false);

    await executeSql(variantBackfill());
    expect(await prisma.productVariant.count()).toBe(2);
  });

  it('enforces one live default per product', async () => {
    const product = await prisma.product.create({
      data: { slug: 'p', name: 'P', brand: 'Marca' },
    });
    const first = await prisma.productVariant.create({
      data: { productId: product.id, isDefault: true },
    });

    await expect(
      prisma.productVariant.create({
        data: { productId: product.id, isDefault: true },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // A logically deleted default frees the slot.
    await prisma.productVariant.update({
      where: { id: first.id },
      data: { deletedAt: new Date() },
    });
    await expect(
      prisma.productVariant.create({
        data: { productId: product.id, isDefault: true },
      }),
    ).resolves.toBeDefined();
  });

  it('enforces the variant price CHECKs', async () => {
    const product = await prisma.product.create({
      data: { slug: 'p', name: 'P', brand: 'Marca' },
    });
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "product_variants"
            ("id", "productId", "priceCents", "status", "is_default", "updated_at")
         VALUES (gen_random_uuid(), $1::uuid, -1, 'ACTIVE', false, now())`,
        product.id,
      ),
    ).rejects.toThrow(/product_variants_price_check|check constraint/i);
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "product_variants"
            ("id", "productId", "priceCents", "compareAtPriceCents", "status", "is_default", "updated_at")
         VALUES (gen_random_uuid(), $1::uuid, 100, 50, 'ACTIVE', false, now())`,
        product.id,
      ),
    ).rejects.toThrow(/product_variants_offer_check|check constraint/i);
  });

  it('down.sql removes the variant tables/type and M5 can be re-applied', async () => {
    await prisma.product.create({
      data: { id: 'eeeeeeee-0000-4000-8000-000000000021', slug: 'p', name: 'P', brand: 'Marca' },
    });
    await executeSql(variantBackfill());
    expect(await prisma.productVariant.count()).toBe(1);

    await executeSql(readMigration(M5_DIR, 'down.sql'));
    expect(await tableExists('variant_attribute_values')).toBe(false);
    expect(await tableExists('product_variants')).toBe(false);

    await executeSql(readMigration(M5_DIR, 'migration.sql'));
    expect(await tableExists('product_variants')).toBe(true);
    expect(await prisma.productVariant.count()).toBe(1);
  });
});
