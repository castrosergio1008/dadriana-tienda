import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import {
  applyMediaSchema,
  resetMediaData,
  splitSqlStatements,
} from './helpers/media-admin-harness';

const M6_DIR = '../../prisma/migrations/20261218000005_add_media_assignment_product_id';

let prisma: PrismaClient;

/** Runs a SQL script inside one transaction so TEMPORARY objects stay visible. */
async function executeSql(sql: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    for (const statement of splitSqlStatements(sql)) {
      await tx.$executeRawUnsafe(statement);
    }
  }, { timeout: 60_000 });
}

function readMigration(name: 'migration.sql' | 'down.sql'): string {
  return readFileSync(new URL(`${M6_DIR}/${name}`, import.meta.url), 'utf8');
}

/**
 * M6 backfill only: marker tables + batch loop + drops. The final partial
 * unique index is excluded so the section can be re-applied on a schema where
 * the index already exists.
 */
function mediaProductBackfill(): string {
  const sql = readMigration('migration.sql');
  const start = sql.indexOf('CREATE TEMPORARY TABLE "catalog_m6_done"');
  const end = sql.indexOf(
    'CREATE UNIQUE INDEX "media_assignments_scope_slot_productId_position_key"',
  );
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

async function seedMedia(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `ffffffff-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    await prisma.media.create({
      data: {
        id,
        storageKey: `media/${id}/original.jpg`,
        url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        bytes: 1000,
        checksum: 'a'.repeat(64),
      },
    });
    ids.push(id);
  }
  return ids;
}

function galleryAssignment(mediaId: string, refKey: string | null, position = 1) {
  return prisma.mediaAssignment.create({
    data: { mediaId, scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey, position },
  });
}

async function orphanCount(): Promise<number> {
  const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
    `SELECT count(*) AS count
       FROM "media_assignments"
      WHERE "scope" = 'PRODUCT'
        AND "slot" = 'PRODUCT_GALLERY'
        AND "productId" IS NULL`,
  );
  return Number(rows[0]?.count ?? 0);
}

async function columnExists(column: string): Promise<boolean> {
  const rows = await prisma.$queryRawUnsafe<Array<{ exists: boolean }>>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'media_assignments'
          AND column_name = $1
     ) AS exists`,
    column,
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

describe('M6 media assignment productId migration', () => {
  it('backfills productId from refKey and leaves no orphans', async () => {
    const mediaIds = await seedMedia(2);
    const one = await prisma.product.create({ data: { slug: 'uno', name: 'Uno', brand: 'Marca' } });
    const two = await prisma.product.create({ data: { slug: 'dos', name: 'Dos', brand: 'Marca' } });
    await galleryAssignment(mediaIds[0] as string, 'uno');
    await galleryAssignment(mediaIds[1] as string, 'dos');

    await executeSql(mediaProductBackfill());

    const rows = await prisma.$queryRawUnsafe<
      Array<{ refKey: string | null; productId: string | null }>
    >('SELECT "refKey", "productId" FROM "media_assignments" ORDER BY "refKey"');
    const byRef = new Map(rows.map((row) => [row.refKey, row.productId]));
    expect(byRef.get('uno')).toBe(one.id);
    expect(byRef.get('dos')).toBe(two.id);
    expect(await orphanCount()).toBe(0);

    // Idempotent re-apply.
    await executeSql(mediaProductBackfill());
    expect(await orphanCount()).toBe(0);
    expect(await prisma.mediaAssignment.count()).toBe(2);
  });

  it('does not raise on an empty PRODUCT_GALLERY table', async () => {
    await expect(executeSql(mediaProductBackfill())).resolves.toBeUndefined();
    expect(await orphanCount()).toBe(0);
  });

  it('raises when a refKey is orphaned', async () => {
    const mediaIds = await seedMedia(1);
    await galleryAssignment(mediaIds[0] as string, 'producto-inexistente');

    await expect(executeSql(mediaProductBackfill())).rejects.toThrow(/huerfanos|orphan/i);
  });

  it('enforces the partial unique index for PRODUCT galleries', async () => {
    const mediaIds = await seedMedia(2);
    const product = await prisma.product.create({
      data: { slug: 'p', name: 'P', brand: 'Marca' },
    });

    await prisma.mediaAssignment.create({
      data: {
        mediaId: mediaIds[0] as string,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: null,
        productId: product.id,
        position: 1,
      },
    });
    await expect(
      prisma.mediaAssignment.create({
        data: {
          mediaId: mediaIds[1] as string,
          scope: 'PRODUCT',
          slot: 'PRODUCT_GALLERY',
          refKey: null,
          productId: product.id,
          position: 1,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('cascades assignment deletion when the product is deleted', async () => {
    const mediaIds = await seedMedia(1);
    const product = await prisma.product.create({
      data: { slug: 'p', name: 'P', brand: 'Marca' },
    });
    await prisma.mediaAssignment.create({
      data: {
        mediaId: mediaIds[0] as string,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: 'p',
        productId: product.id,
        position: 1,
      },
    });

    await prisma.product.delete({ where: { id: product.id } });
    expect(await prisma.mediaAssignment.count()).toBe(0);
  });

  it('down.sql removes productId and M6 can be re-applied', async () => {
    await executeSql(readMigration('down.sql'));
    expect(await columnExists('productId')).toBe(false);

    await executeSql(readMigration('migration.sql'));
    expect(await columnExists('productId')).toBe(true);
  });
});
