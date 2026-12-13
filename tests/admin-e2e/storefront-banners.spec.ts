import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test } from '@playwright/test';

// DD-MEDIA-01 section 4.6.2: an assigned EDITORIAL_BANNER reaches the
// storefront while the approved slogan and CTA stay unchanged. Without an
// assignment the section keeps the pre-F2 static composition.

const DATABASE_URL =
  process.env.ADMIN_E2E_DATABASE_URL ?? 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test';

const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } },
});

const heroMediaId = randomUUID();
const bannerOneId = randomUUID();
const bannerTwoId = randomUUID();
const heroPath = '/slides/hero-1.jpg';
const bannerOnePath = '/products/shampoo-purificante-anticaspa.jpg';
const bannerTwoPath = '/products/shampoo-morado-anti-amarillo.jpg';

async function createMedia(
  id: string,
  url: string,
  width: number,
  height: number,
  alt: string,
): Promise<void> {
  await prisma.media.create({
    data: {
      id,
      storageKey: `media/${id}/original.jpg`,
      url,
      mimeType: 'image/jpeg',
      width,
      height,
      bytes: 1000,
      alt,
      checksum: id.replace(/-/g, ''),
    },
  });
}

test.beforeAll(async () => {
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await createMedia(heroMediaId, heroPath, 1920, 1080, 'Hero db');
  await createMedia(bannerOneId, bannerOnePath, 1200, 900, 'Banner uno');
  await createMedia(bannerTwoId, bannerTwoPath, 1200, 900, 'Banner dos');
  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1, alt: 'Hero db' },
      { mediaId: heroMediaId, scope: 'HOME', slot: 'HERO_MOBILE', position: 1, alt: 'Hero db' },
      {
        mediaId: bannerOneId,
        scope: 'HOME',
        slot: 'EDITORIAL_BANNER',
        position: 1,
        refKey: 'campana-uno',
        alt: 'Banner uno',
      },
      {
        mediaId: bannerTwoId,
        scope: 'HOME',
        slot: 'EDITORIAL_BANNER',
        position: 2,
        refKey: 'campana-dos',
        alt: 'Banner dos',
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

test('assigned editorial banners render in order with the approved copy', async ({ page }) => {
  await page.goto('/');

  const sections = page.locator('section[aria-labelledby^="editorial-title-"]');
  await expect(sections).toHaveCount(2);

  const images = sections.locator('img');
  await expect(images).toHaveCount(2);

  const firstSource = await images.nth(0).getAttribute('src');
  expect(firstSource).not.toBeNull();
  const firstUrl = new URL(firstSource as string, 'http://127.0.0.1:3000');
  expect(firstUrl.pathname).toBe('/_next/image');
  expect(firstUrl.searchParams.get('url')).toBe(bannerOnePath);
  await expect(images.nth(0)).toHaveAttribute('alt', 'Banner uno');

  const secondSource = await images.nth(1).getAttribute('src');
  expect(secondSource).not.toBeNull();
  const secondUrl = new URL(secondSource as string, 'http://127.0.0.1:3000');
  expect(secondUrl.searchParams.get('url')).toBe(bannerTwoPath);
  await expect(images.nth(1)).toHaveAttribute('alt', 'Banner dos');

  for (const section of await sections.all()) {
    await expect(
      section.getByRole('heading', { name: 'Belleza para tu piel y tu cabello' }),
    ).toBeVisible();
    await expect(
      section.getByRole('link', { name: 'Conoce nuestras tiendas' }),
    ).toBeVisible();
  }
});

test('without an assignment the editorial section keeps the static composition', async ({
  page,
}) => {
  await prisma.mediaAssignment.deleteMany({ where: { slot: 'EDITORIAL_BANNER' } });
  await page.goto('/');

  const staticSection = page.locator('section[aria-labelledby="editorial-title"]');
  await expect(staticSection).toHaveCount(1);
  await expect(staticSection.locator('img')).toHaveCount(0);
  await expect(
    staticSection.getByRole('heading', { name: 'Belleza para tu piel y tu cabello' }),
  ).toBeVisible();
  await expect(
    staticSection.getByRole('link', { name: 'Conoce nuestras tiendas' }),
  ).toBeVisible();
});
