import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import {
  applyMediaSchema,
  resetMediaData,
  splitSqlStatements,
} from './helpers/media-admin-harness';

const M2_DIR = '../../prisma/migrations/20261218000001_add_categories';
const M3_DIR = '../../prisma/migrations/20261218000002_add_attributes';
// M5 depends on M3 (`variant_attribute_values` -> `attributes` /
// `attribute_values`), so M3 rolls back after M5 (reverse migration order).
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

/** M2 seed: the category INSERT, idempotent via ON CONFLICT on the live slug. */
function categorySeed(): string {
  const sql = readMigration(M2_DIR, 'migration.sql');
  const start = sql.indexOf('INSERT INTO "categories"');
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start);
}

/** M3 seed: attributes + attribute_values, idempotent via ON CONFLICT. */
function attributeSeed(): string {
  const sql = readMigration(M3_DIR, 'migration.sql');
  const start = sql.indexOf('INSERT INTO "attributes"');
  const end = sql.indexOf('CREATE TEMPORARY VIEW');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

/** M3 backfill: temporary view + batch loop + drop. */
function attributeBackfill(): string {
  const sql = readMigration(M3_DIR, 'migration.sql');
  const start = sql.indexOf('CREATE TEMPORARY VIEW "catalog_m3_missing"');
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

describe('M2 categories migration', () => {
  it('seeds piel/cabello idempotently', async () => {
    await executeSql(categorySeed());
    await executeSql(categorySeed());

    const rows = await prisma.category.findMany({ orderBy: { position: 'asc' } });
    expect(rows.map((row) => [row.slug, row.path, row.depth])).toEqual([
      ['piel', '/piel', 0],
      ['cabello', '/cabello', 0],
    ]);
  });

  it('enforces one primary per product and cascades on product delete', async () => {
    await executeSql(categorySeed());

    const product = await prisma.product.create({
      data: { slug: 'p', name: 'P', brand: 'Marca' },
    });
    const piel = await prisma.category.findFirstOrThrow({ where: { slug: 'piel' } });
    const cabello = await prisma.category.findFirstOrThrow({ where: { slug: 'cabello' } });

    await prisma.productCategory.create({
      data: { productId: product.id, categoryId: piel.id, isPrimary: true, position: 0 },
    });
    await prisma.productCategory.create({
      data: { productId: product.id, categoryId: cabello.id, isPrimary: false, position: 1 },
    });

    // A second primary violates the partial unique index.
    await expect(
      prisma.productCategory.create({
        data: { productId: product.id, categoryId: cabello.id, isPrimary: true, position: 2 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    await prisma.product.delete({ where: { id: product.id } });
    expect(await prisma.productCategory.count()).toBe(0);
  });

  it('rejects depth greater than 5 via the CHECK constraint', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "categories" ("id", "slug", "name", "path", "depth", "updated_at")
         VALUES (gen_random_uuid(), 'x', 'X', '/x', 6, now())`,
      ),
    ).rejects.toThrow(/categories_depth_check|check constraint/i);
  });

  it('down.sql removes the tables and M2 can be re-applied', async () => {
    await executeSql(readMigration(M2_DIR, 'down.sql'));

    expect(await tableExists('product_categories')).toBe(false);
    expect(await tableExists('categories')).toBe(false);

    await executeSql(readMigration(M2_DIR, 'migration.sql'));

    expect(await tableExists('categories')).toBe(true);
    const rows = await prisma.category.findMany({ orderBy: { position: 'asc' } });
    expect(rows.map((row) => row.slug)).toEqual(['piel', 'cabello']);
  });
});

describe('M3 attributes migration', () => {
  it('seeds skin_type/usage_type idempotently', async () => {
    await executeSql(attributeSeed());
    await executeSql(attributeSeed());

    expect(await prisma.attribute.count()).toBe(2);
    const skin = await prisma.attribute.findFirstOrThrow({ where: { code: 'skin_type' } });
    const usage = await prisma.attribute.findFirstOrThrow({ where: { code: 'usage_type' } });
    expect(await prisma.attributeValue.count({ where: { attributeId: skin.id } })).toBe(6);
    expect(await prisma.attributeValue.count({ where: { attributeId: usage.id } })).toBe(4);
  });

  it('backfills skinTypes/usageTypes into product_attribute_values idempotently', async () => {
    await executeSql(attributeSeed());

    await prisma.product.create({
      data: {
        id: 'dddddddd-0000-4000-8000-000000000001',
        slug: 'both',
        name: 'Both',
        brand: 'Marca',
        skinTypes: ['NORMAL', 'DRY'],
        usageTypes: ['DAILY'],
      },
    });
    await prisma.product.create({
      data: {
        id: 'dddddddd-0000-4000-8000-000000000002',
        slug: 'none',
        name: 'None',
        brand: 'Marca',
        skinTypes: [],
        usageTypes: [],
      },
    });
    await prisma.product.create({
      data: {
        id: 'dddddddd-0000-4000-8000-000000000003',
        slug: 'deleted',
        name: 'Deleted',
        brand: 'Marca',
        skinTypes: ['OILY'],
        usageTypes: ['NIGHTLY'],
        deletedAt: new Date(),
      },
    });

    await executeSql(attributeBackfill());

    const pairs = await prisma.$queryRawUnsafe<
      Array<{ slug: string; attributeCode: string; valueCode: string }>
    >(
      `SELECT p."slug" AS slug, a."code" AS "attributeCode", av."code" AS "valueCode"
         FROM "product_attribute_values" pav
         JOIN "products" p ON p."id" = pav."productId"
         JOIN "attributes" a ON a."id" = pav."attributeId"
         JOIN "attribute_values" av ON av."id" = pav."attributeValueId"
        ORDER BY p."slug", a."code", av."code"`,
    );
    expect(pairs).toEqual([
      { slug: 'both', attributeCode: 'skin_type', valueCode: 'DRY' },
      { slug: 'both', attributeCode: 'skin_type', valueCode: 'NORMAL' },
      { slug: 'both', attributeCode: 'usage_type', valueCode: 'DAILY' },
      { slug: 'deleted', attributeCode: 'skin_type', valueCode: 'OILY' },
      { slug: 'deleted', attributeCode: 'usage_type', valueCode: 'NIGHTLY' },
    ]);

    // Re-applying the backfill is a no-op.
    await executeSql(attributeBackfill());
    expect(await prisma.productAttributeValue.count()).toBe(5);
  });

  it('down.sql removes the attribute tables/type and M3 can be re-applied', async () => {
    await executeSql(attributeSeed());
    await executeSql(readMigration(M5_DIR, 'down.sql'));
    await executeSql(readMigration(M3_DIR, 'down.sql'));

    expect(await tableExists('product_attribute_values')).toBe(false);
    expect(await tableExists('attribute_values')).toBe(false);
    expect(await tableExists('attributes')).toBe(false);

    await executeSql(readMigration(M3_DIR, 'migration.sql'));
    await executeSql(readMigration(M5_DIR, 'migration.sql'));

    expect(await tableExists('attributes')).toBe(true);
    const skin = await prisma.attribute.findFirstOrThrow({ where: { code: 'skin_type' } });
    expect(await prisma.attributeValue.count({ where: { attributeId: skin.id } })).toBe(6);
  });
});
