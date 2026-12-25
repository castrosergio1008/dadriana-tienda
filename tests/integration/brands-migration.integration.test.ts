import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import {
  applyMediaSchema,
  resetMediaData,
  splitSqlStatements,
} from './helpers/media-admin-harness';

// DD-CAT-V2 section 4.4 M1: the migration under test.
const M1_DIR = '../../prisma/migrations/20261218000000_add_brands';

let prisma: PrismaClient;

/** Runs a SQL script inside one transaction so TEMPORARY objects stay visible. */
async function executeSql(sql: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const statement of splitSqlStatements(sql)) {
      await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 60_000 });
}

function readMigrationFile(name: 'migration.sql' | 'down.sql'): string {
  return readFileSync(new URL(`${M1_DIR}/${name}`, import.meta.url), 'utf8');
}

/**
 * M1's idempotent backfill section. Located by SQL structure (the temporary
 * bookkeeping table), not by a comment, so comment edits cannot break the test.
 * The reserved `sin-marca` row is already created by the full migration that
 * `applyMediaSchema` runs before the suite.
 */
function backfillOnly(): string {
  const sql = readMigrationFile('migration.sql');
  const marker = 'CREATE TEMPORARY TABLE "catalog_m1_done"';
  const start = sql.indexOf(marker);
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

async function countNullBrandIds(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    'SELECT count(*) AS count FROM "products" WHERE "brandId" IS NULL',
  );
  return Number(rows[0]?.count ?? 0);
}

const PRODUCTS = [
  { id: 'aaaaaaaa-0000-4000-8000-000000000001', slug: 'normal', name: 'Normal', brand: "D'Adriana" },
  { id: 'aaaaaaaa-0000-4000-8000-000000000002', slug: 'loreal', name: 'Loreal', brand: "L'Oréal" },
  { id: 'aaaaaaaa-0000-4000-8000-000000000003', slug: 'lor-al', name: 'Lor Al', brand: "L'Or Al" },
  { id: 'aaaaaaaa-0000-4000-8000-000000000004', slug: 'empty', name: 'Empty', brand: '' },
  { id: 'aaaaaaaa-0000-4000-8000-000000000005', slug: 'punctuation', name: 'Punctuation', brand: '©®' },
  { id: 'aaaaaaaa-0000-4000-8000-000000000006', slug: 'deleted', name: 'Deleted', brand: 'Borrado' },
] as const;

/**
 * `resetMediaData` clears `brands` between tests, so the reserved row is
 * seeded explicitly. Returning the existing row when present is what lets the
 * test prove the backfill does not duplicate it.
 */
async function ensureReservedBrand(): Promise<{ id: string }> {
  const existing = await prisma.brand.findFirst({ where: { slug: 'sin-marca' } });
  if (existing) return existing;
  return prisma.brand.create({
    data: { slug: 'sin-marca', name: 'Sin marca', isActive: true, position: 9999 },
  });
}

async function seedProducts(): Promise<void> {
  for (const product of PRODUCTS) {
    await prisma.product.create({
      data: {
        id: product.id,
        slug: product.slug,
        name: product.name,
        brand: product.brand,
        // The backfill must also cover logically deleted products.
        ...(product.slug === 'deleted' ? { deletedAt: new Date() } : {}),
      },
    });
  }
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

describe('M1 brands migration', () => {
  it('backfills brands idempotently and assigns every product', async () => {
    await ensureReservedBrand();
    await seedProducts();

    // First application, then an explicit re-apply: the backfill must be a
    // no-op the second time (no duplicate brands, no unassigned products).
    await executeSql(backfillOnly());
    await executeSql(backfillOnly());

    const brands = await prisma.brand.findMany({ orderBy: { slug: 'asc' } });
    expect(brands.map((brand) => brand.slug)).toEqual([
      'borrado',
      'd-adriana',
      'l-or-al',
      'sin-marca',
    ]);

    // L'Oréal and L'Or Al normalize to the same slug and collapse to one row.
    const colliding = brands.filter((brand) => brand.slug === 'l-or-al');
    expect(colliding).toHaveLength(1);
    expect(["L'Or Al", "L'Oréal"]).toContain(colliding[0]?.name);

    const assigned = await prisma.$queryRawUnsafe<
      Array<{ slug: string; brandSlug: string | null }>
    >(
      `SELECT p."slug" AS slug, b."slug" AS "brandSlug"
         FROM "products" p
         LEFT JOIN "brands" b ON b."id" = p."brandId"`,
    );
    const bySlug = new Map(assigned.map((row) => [row.slug, row.brandSlug]));
    expect(Object.fromEntries(bySlug)).toEqual({
      deleted: 'borrado',
      empty: 'sin-marca',
      'lor-al': 'l-or-al',
      loreal: 'l-or-al',
      normal: 'd-adriana',
      punctuation: 'sin-marca',
    });

    expect(await countNullBrandIds()).toBe(0);
  });

  it('keeps preassigned rows, one reserved row, live brands and RESTRICT', async () => {
    // Pre-existing reserved row: the backfill must not create a second one.
    const reserved = await ensureReservedBrand();
    const reservedId = reserved.id;

    // Live and logically deleted brands sharing the same slug: allowed by the
    // partial unique index; the backfill must resolve to the live row.
    const live = await prisma.brand.create({
      data: { slug: 'compartida', name: 'Compartida', isActive: true, position: 0 },
    });
    await prisma.brand.create({
      data: {
        slug: 'compartida',
        name: 'Compartida (old)',
        isActive: false,
        position: 0,
        deletedAt: new Date(),
      },
    });

    // A product already assigned must be left untouched.
    const assignedBrand = await prisma.brand.create({
      data: { slug: 'asignada', name: 'Asignada', isActive: true, position: 0 },
    });
    const preassigned = await prisma.product.create({
      data: {
        id: 'bbbbbbbb-0000-4000-8000-000000000001',
        slug: 'preasignado',
        name: 'Preasignado',
        brand: 'Otros',
        brandId: assignedBrand.id,
      },
    });

    // "Sin Marca" normalizes to the reserved slug and merges into that row.
    const sinMarca = await prisma.product.create({
      data: {
        id: 'bbbbbbbb-0000-4000-8000-000000000002',
        slug: 'sin-marca-texto',
        name: 'Sin Marca',
        brand: 'Sin Marca',
      },
    });
    const compartida = await prisma.product.create({
      data: {
        id: 'bbbbbbbb-0000-4000-8000-000000000003',
        slug: 'compartida-producto',
        name: 'Compartida',
        brand: 'Compartida',
      },
    });

    await executeSql(backfillOnly());

    const preassignedAfter = await prisma.product.findUniqueOrThrow({
      where: { id: preassigned.id },
    });
    expect(preassignedAfter.brandId).toBe(assignedBrand.id);

    const reservedRows = await prisma.brand.findMany({ where: { slug: 'sin-marca' } });
    expect(reservedRows).toHaveLength(1);

    const sinMarcaAfter = await prisma.product.findUniqueOrThrow({
      where: { id: sinMarca.id },
    });
    expect(sinMarcaAfter.brandId).toBe(reservedId);

    const compartidaAfter = await prisma.product.findUniqueOrThrow({
      where: { id: compartida.id },
    });
    expect(compartidaAfter.brandId).toBe(live.id);

    // FK RESTRICT: a brand referenced by a product cannot be deleted.
    await expect(prisma.brand.delete({ where: { id: live.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
  });

  it('down.sql restores the pre-M1 schema and M1 can be re-applied', async () => {
    await seedProducts();
    await executeSql(backfillOnly());
    expect(await countNullBrandIds()).toBe(0);

    // DD-PROD-LINE-01 PL-M1 adds a FK from product_lines to brands, so the
    // historical brands down.sql first needs the dependent PL-M1 objects gone.
    const plDown = readFileSync(
      new URL('../../prisma/migrations/20261223000001_add_product_lines/down.sql', import.meta.url),
      'utf8',
    );
    await executeSql(plDown);

    await executeSql(readMigrationFile('down.sql'));

    expect(await tableExists('brands')).toBe(false);
    expect(await columnExists('products', 'brandId')).toBe(false);
    // The legacy free-text column is untouched by the rollback.
    expect(await columnExists('products', 'brand')).toBe(true);

    await executeSql(readMigrationFile('migration.sql'));

    expect(await tableExists('brands')).toBe(true);
    expect(await columnExists('products', 'brandId')).toBe(true);
    expect(await countNullBrandIds()).toBe(0);

    const brands = await prisma.brand.findMany({ orderBy: { slug: 'asc' } });
    expect(brands.map((brand) => brand.slug)).toEqual([
      'borrado',
      'd-adriana',
      'l-or-al',
      'sin-marca',
    ]);

    // Restore the complete current schema (including PL-M1) for later suites.
    await applyMediaSchema(prisma);
  });
});
