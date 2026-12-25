import { readFileSync } from 'node:fs';

import { PrismaClient, type Prisma } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { applyMediaSchema, splitSqlStatements } from './helpers/media-admin-harness';

// DD-PROD-LINE-01 PL-M1: SQL integrity tests. Opt-in is explicit so an ordinary
// local development database is never mutated; `forge-qualis` wires an ephemeral
// PostgreSQL instance in CI with PRODUCT_LINES_MIGRATION_TEST=1.
const MIGRATION_DIR = '../../prisma/migrations/20261223000001_add_product_lines';
const ENABLED = process.env.PRODUCT_LINES_MIGRATION_TEST === '1';

const BRAND_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BRAND_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LINE_A = '11111111-1111-4111-8111-111111111111';
const LINE_B = '22222222-2222-4222-8222-222222222222';
const PRODUCT_A = '33333333-3333-4333-8333-333333333333';
const PRODUCT_NULL_BRAND = '44444444-4444-4444-8444-444444444444';

class RollbackSentinel extends Error {}

let prisma: PrismaClient;

function readSql(name: 'migration.sql' | 'down.sql'): string {
  return readFileSync(new URL(`${MIGRATION_DIR}/${name}`, import.meta.url), 'utf8');
}

/** Runs one SQL script in a single transaction so TEMPORARY objects stay visible. */
async function executeSql(sql: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const statement of splitSqlStatements(sql)) {
      await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 60_000 });
}

async function executeTxSql(tx: Prisma.TransactionClient, sql: string): Promise<void> {
  for (const statement of splitSqlStatements(sql)) {
    await tx.$executeRawUnsafe(statement);
  }
}

/** Runs assertions on one pinned connection and rolls everything back at the end. */
async function inRolledBackTransaction(
  fn: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new RollbackSentinel();
    }, { timeout: 30_000 });
  } catch (error) {
    if (!(error instanceof RollbackSentinel)) throw error;
  }
}

async function scalar<T>(
  client: Pick<PrismaClient, '$queryRawUnsafe'>,
  sql: string,
): Promise<T> {
  const rows = await client.$queryRawUnsafe<Array<{ value: T }>>(sql);
  return rows[0]?.value as T;
}

/** Expects a SQL error without aborting the surrounding transaction. */
async function expectSqlError(
  tx: Prisma.TransactionClient,
  sql: string,
  expectation: RegExp | string,
): Promise<void> {
  await tx.$executeRawUnsafe('SAVEPOINT pl_test_sp');
  let caught: unknown;
  try {
    await tx.$executeRawUnsafe(sql);
  } catch (error) {
    caught = error;
  } finally {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT pl_test_sp');
  }
  expect(caught).toBeDefined();
  // A string expectation is a locale-independent SQLSTATE (e.g. '23505');
  // PostgreSQL error messages depend on the server's lc_messages setting.
  if (typeof expectation === 'string') {
    // Prisma wraps $executeRawUnsafe errors as P2010 and exposes the SQLSTATE
    // in meta.code; keep the message as a fallback for other drivers.
    const meta = (caught as { meta?: { code?: string } }).meta;
    expect(meta?.code ?? (caught as { code?: string }).code).toBe(expectation);
  } else {
    expect(String(caught)).toMatch(expectation);
  }
}

async function seedBrandsAndLines(tx: Prisma.TransactionClient): Promise<void> {
  await executeTxSql(tx, `
    INSERT INTO "brands" ("id", slug, name, "updated_at") VALUES
      ('${BRAND_A}', 'bellskin', 'BellSkin', now()),
      ('${BRAND_B}', 'otra', 'Otra', now());
    INSERT INTO "product_lines" ("id", "brandId", slug, name, "updated_at") VALUES
      ('${LINE_A}', '${BRAND_A}', 'cremas', 'Cremas', now()),
      ('${LINE_B}', '${BRAND_B}', 'mascarillas', 'Mascarillas', now());
    INSERT INTO "products" ("id", slug, name, brand, "brandId", "updatedAt") VALUES
      ('${PRODUCT_A}', 'crema-facial', 'Crema Facial', 'BellSkin', '${BRAND_A}', now()),
      ('${PRODUCT_NULL_BRAND}', 'sin-marca-prod', 'Sin Marca Prod', 'BellSkin', NULL, now());
  `);
}

describe.runIf(ENABLED)('PL-M1 product lines migration SQL integrity', () => {
  beforeAll(async () => {
    assertLocalDatabaseUrl(process.env.DATABASE_URL);
    prisma = new PrismaClient();
    await prisma.$connect();
    // The shared harness now applies PL-M1 itself (FK-safe DROP + all
    // migrations), so no separate down.sql pre-clean or re-apply is needed.
    await applyMediaSchema(prisma);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('rejects a line of another brand (composite FK) and a line without product brandId (CHECK)', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedBrandsAndLines(tx);
      // Same-brand assignment is accepted.
      await tx.$executeRawUnsafe(
        `UPDATE "products" SET "lineId" = '${LINE_A}' WHERE "id" = '${PRODUCT_A}'`,
      );
      expect(
        await scalar<string | null>(
          tx,
          `SELECT "lineId" AS value FROM "products" WHERE "id" = '${PRODUCT_A}'`,
        ),
      ).toBe(LINE_A);

      await expectSqlError(
        tx,
        `UPDATE "products" SET "lineId" = '${LINE_A}' WHERE "id" = '${PRODUCT_NULL_BRAND}'`,
        /products_line_brand_check/,
      );

      await expectSqlError(
        tx,
        `UPDATE "products" SET "lineId" = '${LINE_B}' WHERE "id" = '${PRODUCT_A}'`,
        /products_lineId_brandId_fkey/,
      );
    });
  });

  it('enforces partial slug uniqueness and frees the slug on logical delete', async () => {
    await inRolledBackTransaction(async (tx) => {
      await seedBrandsAndLines(tx);
      await expectSqlError(
        tx,
        `INSERT INTO "product_lines" ("id", "brandId", slug, name, "updated_at")
         VALUES ('55555555-5555-4555-8555-555555555555', '${BRAND_B}', 'cremas', 'Cremas Otra', now())`,
        '23505',
      );

      await tx.$executeRawUnsafe(
        `UPDATE "product_lines" SET "deleted_at" = now() WHERE slug = 'mascarillas'`,
      );
      await tx.$executeRawUnsafe(`
        INSERT INTO "product_lines" ("id", "brandId", slug, name, "updated_at")
        VALUES ('66666666-6666-4666-8666-666666666666', '${BRAND_A}', 'mascarillas', 'Mascarillas', now())
      `);
      expect(
        await scalar<number>(
          tx,
          `SELECT count(*)::int AS value FROM "product_lines" WHERE slug = 'mascarillas' AND "deleted_at" IS NULL`,
        ),
      ).toBe(1);
    });
  });

  it('promotes staged rows incrementally and idempotently, and bounds the batch argument', async () => {
    await inRolledBackTransaction(async (tx) => {
      await executeTxSql(tx, `
        INSERT INTO "brands" ("id", slug, name, "updated_at")
        VALUES ('${BRAND_A}', 'bellskin', 'BellSkin', now());
        INSERT INTO "products" ("id", slug, name, brand, "brandId", "updatedAt")
        VALUES ('${PRODUCT_A}', 'crema-facial', 'Crema Facial', 'BellSkin', '${BRAND_A}', now());
        INSERT INTO "product_line_import" ("brandSlug", "lineSlug", "lineName", "position", "productSlug") VALUES
          ('bellskin', 'cremas', 'Cremas', 0, NULL),
          ('bellskin', 'cremas', 'Cremas', 0, 'crema-facial');
      `);
      await expectSqlError(
        tx,
        `SELECT "catalog_promote_product_lines"(0)`,
        /batch must be 1\.\.1000/,
      );
      await expectSqlError(
        tx,
        `SELECT "catalog_promote_product_lines"(1001)`,
        /batch must be 1\.\.1000/,
      );

      await tx.$executeRawUnsafe(`SELECT "catalog_promote_product_lines"(1)`);
      await tx.$executeRawUnsafe(`SELECT "catalog_promote_product_lines"(1)`);
      expect(await scalar<number>(tx, `SELECT count(*)::int AS value FROM "product_lines"`)).toBe(1);
      expect(
        await scalar<string | null>(
          tx,
          `SELECT "lineId" AS value FROM "products" WHERE "id" = '${PRODUCT_A}'`,
        ),
      ).toBeTruthy();
      expect(
        await scalar<number>(
          tx,
          `SELECT count(*)::int AS value FROM "product_line_import" WHERE "processedAt" IS NULL OR "error" IS NOT NULL`,
        ),
      ).toBe(0);
    });
  });

  it('reverts cleanly with down.sql and can be re-applied', async () => {
    await executeSql(readSql('down.sql'));
    expect(
      await scalar(prisma, `
        SELECT count(*)::int AS value FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN ('product_lines', 'product_line_import')
      `),
    ).toBe(0);
    expect(
      await scalar(prisma, `
        SELECT count(*)::int AS value FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'lineId'
      `),
    ).toBe(0);
    expect(
      await scalar(prisma, `
        SELECT count(*)::int AS value FROM pg_proc WHERE proname = 'catalog_promote_product_lines'
      `),
    ).toBe(0);

    await executeSql(readSql('migration.sql'));
    expect(
      await scalar(prisma, `
        SELECT count(*)::int AS value FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN ('product_lines', 'product_line_import')
      `),
    ).toBe(2);
  });
});
