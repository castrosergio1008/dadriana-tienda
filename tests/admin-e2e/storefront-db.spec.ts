import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';

// DD-MEDIA-01 F2.5: with `AppConfig.home_media_source = 'db'` the Home reads
// the assignments and renders the CDN URL through the custom loader. This is
// the storefront half of the reversible source switch (the admin flag stays
// `local` unless the row says otherwise).

const DATABASE_URL =
  process.env.ADMIN_E2E_DATABASE_URL ?? 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test';

const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } },
});

const mediaId = randomUUID();
const cdnUrl = `https://pub-example.r2.dev/media/${mediaId}/original.jpg`;
// The admin runner has no real R2 bucket, so the CDN host answers 401 and the
// optimizer cannot fetch those bytes. A second medium with a local path makes
// the db delivery assertion hermetic while the CDN URL shape stays covered.
const highlightMediaId = randomUUID();
const highlightPath = '/products/shampoo-purificante-anticaspa.jpg';
const highlightSlug = 'shampoo-purificante';

test.beforeAll(async () => {
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.media.create({
    data: {
      id: mediaId,
      storageKey: `media/${mediaId}/original.jpg`,
      url: cdnUrl,
      mimeType: 'image/jpeg',
      width: 1920,
      height: 1080,
      bytes: 1000,
      alt: 'Hero db',
      checksum: mediaId.replace(/-/g, ''),
    },
  });
  await prisma.media.create({
    data: {
      id: highlightMediaId,
      storageKey: `media/${highlightMediaId}/original.jpg`,
      url: highlightPath,
      mimeType: 'image/jpeg',
      width: 800,
      height: 1000,
      bytes: 500,
      alt: 'Highlight db',
      checksum: highlightMediaId.replace(/-/g, ''),
    },
  });
  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1, alt: 'Hero db' },
      { mediaId, scope: 'HOME', slot: 'HERO_MOBILE', position: 1, alt: 'Hero db' },
      {
        mediaId: highlightMediaId,
        scope: 'HOME',
        slot: 'HIGHLIGHT',
        position: 1,
        refKey: highlightSlug,
        alt: 'Highlight db',
      },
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

test('db source renders the assigned CDN hero and logo', async ({ page }) => {
  await page.goto('/');

  const hero = page.locator('section[aria-labelledby="hero-title"]');
  await expect(hero.locator('img')).toHaveCount(1);
  const source = await hero.locator('img').getAttribute('src');
  expect(source).not.toBeNull();
  const url = new URL(source as string, 'http://127.0.0.1:3000');
  expect(url.pathname).toBe('/_next/image');
  expect(url.searchParams.get('url')).toBe(cdnUrl);
  await expect(hero.locator('img')).toHaveAttribute('alt', 'Hero db');
});

test('db source falls back to the local logo until a LOGO is assigned', async ({ page }) => {
  await page.goto('/');
  const headerSource = await page.locator('header img').getAttribute('src');
  expect(headerSource).not.toBeNull();
  const url = new URL(headerSource as string, 'http://127.0.0.1:3000');
  expect(url.searchParams.get('url')).toBe('/brand/logo.png');
  // The local fallback must actually deliver bytes, not just render a URL.
  expect((await page.request.get(headerSource as string)).status()).toBe(200);
});

test('db source delivers a real image end to end', async ({ page }) => {
  await page.goto('/');

  // The first highlight uses the assigned medium; the optimizer must deliver
  // real bytes for the db-sourced image, not just render a URL.
  const highlightImage = page.locator(
    'section[aria-labelledby="destacados-title"] article img',
  ).first();
  const src = await highlightImage.getAttribute('src');
  expect(src).not.toBeNull();
  const url = new URL(src as string, 'http://127.0.0.1:3000');
  expect(url.pathname).toBe('/_next/image');
  expect(url.searchParams.get('url')).toBe(highlightPath);

  const response = await page.request.get(src as string);
  expect(response.status()).toBe(200);
  const naturalWidth = await highlightImage.evaluate(
    (element) => (element as HTMLImageElement).naturalWidth,
  );
  expect(naturalWidth).toBeGreaterThan(0);
});
