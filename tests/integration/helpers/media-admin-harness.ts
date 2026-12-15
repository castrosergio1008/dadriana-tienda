import { readFileSync } from 'node:fs';

import { PrismaClient } from '@prisma/client';

import { hashAdminPassword } from '@/lib/admin-auth';
import { createRuntime, setMediaRuntime, type MediaRuntime } from '@/lib/media-runtime';
import { InMemoryStorageAdapter, type StorageAdapter } from '@/lib/media-storage';

export const TEST_ORIGIN = 'http://localhost:3000';
export const TEST_HOST = 'localhost:3000';

let cachedPasswordHash: string | null = null;

function adminPasswordHash(): string {
  cachedPasswordHash ??= hashAdminPassword('test-admin-password');
  return cachedPasswordHash;
}

function sqlStatements(sql: string): string[] {
  const withoutComments = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return withoutComments
    .split(';')
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

/** Applies the expand-only migrations to an ephemeral database. */
export async function applyMediaSchema(prisma: PrismaClient): Promise<void> {
  const migrations = [
    '20261126000000_init_app_config/migration.sql',
    '20261211000000_add_media_admin/migration.sql',
    '20261212000000_add_media_audit_hash_chain/migration.sql',
    '20261215000000_add_product_catalog/migration.sql',
    '20261216000000_add_product_details_and_reviews/migration.sql',
  ];
  const drop = `
    DROP TABLE IF EXISTS "reviews" CASCADE;
    DROP TABLE IF EXISTS "products" CASCADE;
    DROP TABLE IF EXISTS "media_assignments" CASCADE;
    DROP TABLE IF EXISTS "media" CASCADE;
    DROP TABLE IF EXISTS "admin_sessions" CASCADE;
    DROP TABLE IF EXISTS "admin_audit" CASCADE;
    DROP TABLE IF EXISTS "rate_limit_events" CASCADE;
    DROP TYPE IF EXISTS "ReviewStatus" CASCADE;
    DROP TYPE IF EXISTS "UsageType" CASCADE;
    DROP TYPE IF EXISTS "SkinType" CASCADE;
    DROP TYPE IF EXISTS "MediaSlot" CASCADE;
    DROP TYPE IF EXISTS "MediaScope" CASCADE;
  `;
  for (const statement of sqlStatements(drop)) {
    await prisma.$executeRawUnsafe(statement);
  }
  for (const migration of migrations) {
    const sql = readFileSync(
      new URL(`../../../prisma/migrations/${migration}`, import.meta.url),
      'utf8',
    );
    for (const statement of sqlStatements(sql)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }
}

/** Removes every row of the new tables (app_config is never touched). */
export async function resetMediaData(prisma: PrismaClient): Promise<void> {
  await prisma.review.deleteMany({});
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});
  await prisma.product.deleteMany({});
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
