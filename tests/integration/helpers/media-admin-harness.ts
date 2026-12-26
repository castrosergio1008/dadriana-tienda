import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';

import { hashAdminPassword } from '@/lib/admin-auth';
import { createRuntime, setMediaRuntime, type MediaRuntime } from '@/lib/media-runtime';
import { InMemoryStorageAdapter, type StorageAdapter } from '@/lib/media-storage';

import { splitSqlStatements } from './sql-splitter';

export { splitSqlStatements } from './sql-splitter';

export const TEST_ORIGIN = 'http://localhost:3000';
export const TEST_HOST = 'localhost:3000';

let cachedPasswordHash: string | null = null;

function adminPasswordHash(): string {
  cachedPasswordHash ??= hashAdminPassword('test-admin-password');
  return cachedPasswordHash;
}

/** Applies the expand-only migrations to an ephemeral database. */
export async function applyMediaSchema(prisma: PrismaClient): Promise<void> {
  const migrations = [
    '20261126000000_init_app_config/migration.sql',
    '20261211000000_add_media_admin/migration.sql',
    '20261212000000_add_media_audit_hash_chain/migration.sql',
    '20261215000000_add_product_catalog/migration.sql',
    '20261216000000_add_product_details_and_reviews/migration.sql',
    '20261217000000_drop_app_config_updated_at_default/migration.sql',
    '20261218000000_add_brands/migration.sql',
    '20261218000001_add_categories/migration.sql',
    '20261218000002_add_attributes/migration.sql',
    '20261218000003_add_product_price_fields/migration.sql',
    '20261218000004_add_product_variants/migration.sql',
    '20261218000005_add_media_assignment_product_id/migration.sql',
    '20261217000000_add_product_card_fields/migration.sql',
    '20261223000001_add_product_lines/migration.sql',
    '20261225120000_add_media_folders/migration.sql',
  ];
  // Children first: media_assignments/product_variants reference products, and
  // the join/reference tables reference their parents. `products` is dropped
  // only after its dependent tables.
  const drop = `
    DROP TABLE IF EXISTS "reviews" CASCADE;
    DROP TABLE IF EXISTS "variant_attribute_values" CASCADE;
    DROP TABLE IF EXISTS "product_variants" CASCADE;
    DROP TABLE IF EXISTS "product_attribute_values" CASCADE;
    DROP TABLE IF EXISTS "attribute_values" CASCADE;
    DROP TABLE IF EXISTS "attributes" CASCADE;
    DROP TABLE IF EXISTS "product_categories" CASCADE;
    DROP TABLE IF EXISTS "categories" CASCADE;
    DROP TABLE IF EXISTS "media_assignments" CASCADE;
    -- products goes before product_lines to release the composite FK.
    DROP TABLE IF EXISTS "products" CASCADE;
    DROP FUNCTION IF EXISTS "catalog_promote_product_lines"(integer);
    DROP TABLE IF EXISTS "product_line_import";
    DROP TABLE IF EXISTS "product_lines";
    DROP TABLE IF EXISTS "brands" CASCADE;
    DROP TABLE IF EXISTS "media_folders" CASCADE;
    DROP TABLE IF EXISTS "media" CASCADE;
    DROP TABLE IF EXISTS "admin_sessions" CASCADE;
    DROP TABLE IF EXISTS "admin_audit" CASCADE;
    DROP TABLE IF EXISTS "rate_limit_events" CASCADE;
    DROP TYPE IF EXISTS "ReviewStatus" CASCADE;
    DROP TYPE IF EXISTS "UsageType" CASCADE;
    DROP TYPE IF EXISTS "SkinType" CASCADE;
    DROP TYPE IF EXISTS "AttributeType" CASCADE;
    DROP TYPE IF EXISTS "VariantStatus" CASCADE;
    DROP TYPE IF EXISTS "MediaSlot" CASCADE;
    DROP TYPE IF EXISTS "MediaScope" CASCADE;
    DROP FUNCTION IF EXISTS "catalog_price_label_to_cents"(text);
  `;
  for (const statement of splitSqlStatements(drop)) {
    await prisma.$executeRawUnsafe(statement);
  }
  for (const migration of migrations) {
    const sql = readFileSync(
      new URL(`../../../prisma/migrations/${migration}`, import.meta.url),
      'utf8',
    );
    // One transaction per migration pins a single connection: M1/M3/M4/M6 use
    // CREATE TEMPORARY TABLE/VIEW, which is invisible across pool connections.
    await prisma.$transaction(async (tx) => {
      for (const statement of splitSqlStatements(sql)) {
        await tx.$executeRawUnsafe(statement);
      }
    }, { timeout: 60_000 });
  }
}

/** Removes every row of the new tables (app_config is never touched). */
export async function resetMediaData(prisma: PrismaClient): Promise<void> {
  await prisma.review.deleteMany({});
  await prisma.mediaAssignment.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});
  // FK-safe order: products first (RESTRICT/CASCADE), then the new join and
  // reference tables from child to parent.
  await prisma.product.deleteMany({});
  await prisma.variantAttributeValue.deleteMany({});
  await prisma.productVariant.deleteMany({});
  await prisma.productCategory.deleteMany({});
  await prisma.productAttributeValue.deleteMany({});
  await prisma.attributeValue.deleteMany({});
  await prisma.attribute.deleteMany({});
  await prisma.category.deleteMany({});
  // DD-PROD-LINE-01: product_lines references brands and media with RESTRICT.
  await prisma.productLineImport.deleteMany({});
  await prisma.productLine.deleteMany({});
  await prisma.brand.deleteMany({});
  await prisma.media.deleteMany({});
  // DD-MEDIA-02: media.folderId references media_folders with RESTRICT, so
  // folders are cleared strictly after media.
  await prisma.mediaFolder.deleteMany({});
}

/** Installs an in-memory-storage runtime over the ephemeral database. */
export function installTestRuntime(
  prisma: PrismaClient,
  overrides: Record<string, string | undefined> = {},
  storageOverride?: StorageAdapter,
): MediaRuntime {
  const runtime = createRuntime({
    prisma,
    storage: storageOverride ?? new InMemoryStorageAdapter(),
    env: {
      MEDIA_ADMIN_ENABLED: 'true',
      MEDIA_UPLOAD_ENABLED: 'true',
      NODE_ENV: 'test',
      NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD_HASH: adminPasswordHash(),
      ADMIN_SESSION_SECRET: 'integration-session-secret',
      ADMIN_IP_HASH_SALT: 'integration-ip-salt',
      ...overrides,
    },
  });
  setMediaRuntime(runtime);
  return runtime;
}

export function adminHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    'x-admin-request': '1',
    origin: TEST_ORIGIN,
    'sec-fetch-site': 'same-origin',
    host: TEST_HOST,
    ...extra,
  });
}

export function cookieHeaderFromSetCookie(setCookie: string | null): string {
  if (setCookie === null) return '';
  const first = setCookie.split(';')[0];
  return first ?? '';
}

export function jsonRequest(
  path: string,
  init: { method?: string; headers?: Headers; body?: unknown } = {},
): Request {
  return new Request(`http://${TEST_HOST}${path}`, {
    method: init.method ?? 'GET',
    headers: init.headers,
    body: init.body as BodyInit,
  });
}
