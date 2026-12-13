import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';

// DD-MEDIA-01 section 4.7.1: the Home OG image follows the effective source.
// The admin webServer does not set HOME_MEDIA_SOURCE, so the env default stays
// `local`; only the AppConfig override flips it. This spec proves the override
// reaches `og:image` at request time without a rebuild, while the root layout
// never reads Postgres.

const DATABASE_URL =
  process.env.ADMIN_E2E_DATABASE_URL ?? 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test';

const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } },
});

const ogMediaId = randomUUID();
const heroMediaId = randomUUID();
const ogUrl = `https://pub-example.r2.dev/media/${ogMediaId}/original.png`;
const heroPath = '/slides/hero-1.jpg';

test.beforeAll(async () => {
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.media.create({
    data: {
      id: ogMediaId,
      storageKey: `media/${ogMediaId}/original.png`,
      url: ogUrl,
      mimeType: 'image/png',
      width: 1200,
      height: 630,
      bytes: 3000,
      alt: 'OG db',
      checksum: ogMediaId.replace(/-/g, ''),
    },
  });
  await prisma.media.create({
    data: {
      id: heroMediaId,
      storageKey: `media/${heroMediaId}/original.jpg`,
      url: heroPath,
      mimeType: 'image/jpeg',
      width: 1920,
      height: 1080,
      bytes: 1000,
      alt: 'Hero db',
      checksum: heroMediaId.replace(/-/g, ''),
    },
  });
  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1, alt: 'Hero db' },
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_MOBILE', position: 1, alt: 'Hero db' },
      { mediaId: ogMediaId, scope: 'HOME', slot: 'OG_IMAGE', position: 0, alt: 'OG db' },
    ],
  });
  await prisma.appConfig.upsert({
    where: { key: 'home_media_source' },
    create: { key: 'home_media_source', value: 'db' },
    update: { value: 'db' },
  });
});

test.afterAll(async () => {
  await prisma.appConfig.delete({ where: { key: 'home_media_source' } }).catch(() => undefined);
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.$disconnect();
});

test('Home OG image follows the AppConfig db override', async ({ page }) => {
  await page.goto('/');

  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute(
    'content',
    ogUrl,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    "D'Adriana Tienda | Belleza para tu piel y tu cabello",
  );
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute(
    'content',
    'es_CO',
  );
});

test('Home OG image falls back to the local asset when db has no OG assignment', async ({ page }) => {
  await prisma.mediaAssignment.deleteMany({ where: { slot: 'OG_IMAGE' } });
  await page.goto('/');

  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute(
    'content',
    /\/brand\/og-image\.png$/,
  );
});
