import { expect, test } from '@playwright/test';

// DD-MEDIA-01 F2.5: with the default `HOME_MEDIA_SOURCE=local` the storefront
// must render exactly the pre-F2 output. This runs in the admin e2e project
// only because that project owns an isolated webServer; it does not depend on
// admin state.

test('local source keeps the approved storefront images and alt text', async ({ page }) => {
  await page.goto('/');

  const hero = page.locator('section[aria-labelledby="hero-title"]');
  await expect(hero.locator('img')).toHaveCount(4);
  const heroSources = await hero.locator('img').evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('src') ?? ''),
  );
  for (const source of heroSources) {
    const url = new URL(source, 'http://127.0.0.1:3000');
    expect(url.pathname).toBe('/_next/image');
    expect(url.searchParams.get('url')).toMatch(/^\/slides\/hero-[1-4]\.jpg$/);
  }

  await expect(page.locator('header img')).toHaveAttribute(
    'alt',
    "D'Adriana Tienda, ir al inicio",
  );
  await expect(page.locator('footer img')).toHaveAttribute('alt', "D'Adriana Tienda");

  const ogImage = page.locator('meta[property="og:image"]').first();
  await expect(ogImage).toHaveAttribute('content', /\/brand\/og-image\.png$/);

  const highlights = page.locator('section[aria-labelledby="destacados-title"] article img');
  await expect(highlights).toHaveCount(6);
  const highlightSources = await highlights.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('src') ?? ''),
  );
  for (const source of highlightSources) {
    const url = new URL(source, 'http://127.0.0.1:3000');
    expect(url.pathname).toBe('/_next/image');
    expect(url.searchParams.get('url')).toMatch(/^\/products\//);
  }
});

test('local source delivers a real image', async ({ page }) => {
  await page.goto('/');

  const heroImage = page.locator('section[aria-labelledby="hero-title"] img').first();
  const src = await heroImage.getAttribute('src');
  expect(src).not.toBeNull();

  const response = await page.request.get(src as string);
  expect(response.status()).toBe(200);
  const naturalWidth = await heroImage.evaluate(
    (element) => (element as HTMLImageElement).naturalWidth,
  );
  expect(naturalWidth).toBeGreaterThan(0);

  const logoImage = page.locator('header img');
  const logoSrc = await logoImage.getAttribute('src');
  expect(logoSrc).not.toBeNull();
  expect((await page.request.get(logoSrc as string)).status()).toBe(200);
});
