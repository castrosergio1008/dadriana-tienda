import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';

// DD-MEDIA-01 section 4.6.2: the logo slot alt reaches the accessible name of
// the header brand link. The fixed `aria-label` used to win over the image alt;
// now the admin-defined alt is the link name and the default is the fallback.

const DATABASE_URL =
  process.env.ADMIN_E2E_DATABASE_URL ?? 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test';

const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } },
});

const heroMediaId = randomUUID();
const logoMediaId = randomUUID();
const heroPath = '/slides/hero-1.jpg';
const logoPath = '/brand/logo.png';

test.beforeAll(async () => {
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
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
  await prisma.media.create({
    data: {
      id: logoMediaId,
      storageKey: `media/${logoMediaId}/original.png`,
      url: logoPath,
      mimeType: 'image/png',
      width: 512,
      height: 512,
      bytes: 2000,
      alt: null,
      checksum: logoMediaId.replace(/-/g, ''),
    },
  });
  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1, alt: 'Hero db' },
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_MOBILE', position: 1, alt: 'Hero db' },
      {
        mediaId: logoMediaId,
        scope: 'HOME',
        slot: 'LOGO',
        position: 0,
        alt: 'Logo administrado',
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

test('the assigned logo alt becomes the brand link accessible name', async ({ page }) => {
  await page.goto('/');

  const brandLink = page.locator('header a[href="/"]');
  await expect(brandLink).toHaveAccessibleName('Logo administrado');
  await expect(brandLink.locator('img')).toHaveAttribute('alt', 'Logo administrado');
});

test('the brand link keeps the default accessible name without a logo alt', async ({ page }) => {
  await prisma.mediaAssignment.deleteMany({ where: { slot: 'LOGO' } });
  await page.goto('/');

  await expect(page.locator('header a[href="/"]')).toHaveAccessibleName(
    "D'Adriana Tienda, ir al inicio",
  );
});
