import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PrismaClient, type Prisma } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

// DD-CAT-02 storefront E2E for the product detail page. The storefront suite
// (`playwright.config.ts`) is intentionally DB-free, so these specs live in the
// DB-backed admin runner: the PDP reads products, galleries and reviews from
// PostgreSQL on every request.

const DATABASE_URL =
  process.env.ADMIN_E2E_DATABASE_URL ?? 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test';
const ORIGIN = 'http://127.0.0.1:3000';

const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } },
});

const axeSource = readFileSync(join(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8');

type AxeViolation = { id: string; impact?: string; nodes: number };

async function runAxe(page: Page): Promise<AxeViolation[]> {
  return page.evaluate(async () => {
    const axe = (
      window as Window & {
        axe?: {
          run: (
            context: unknown,
            options: unknown,
          ) => Promise<{ violations: AxeViolation[] }>;
        };
      }
    ).axe;
    if (!axe) throw new Error('axe-core was not injected');
    const result = await axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.length,
    }));
  });
}

async function expectCleanAxe(page: Page, label: string): Promise<void> {
  const violations = await runAxe(page);
  expect(
    violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    ),
    label,
  ).toEqual([]);
}

async function login(page: Page): Promise<void> {
  const response = await page.request.post('/api/v1/admin/login', {
    headers: {
      'x-admin-request': '1',
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
    },
    data: { username: 'admin', password: 'test-admin-password', returnTo: '/admin' },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function seedMedia(count: number, altPrefix = 'Imagen'): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = randomUUID();
    await prisma.media.create({
      data: {
        id,
        storageKey: `media/${id}/original.jpg`,
        url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
        mimeType: 'image/jpeg',
        width: 800 + index,
        height: 1000,
        bytes: 20_000,
        alt: `${altPrefix} ${index + 1}`,
        checksum: id.replace(/-/g, ''),
      },
    });
    ids.push(id);
  }
  return ids;
}

function productData(overrides: Record<string, unknown> = {}): Prisma.ProductCreateInput {
  return {
    slug: `pdp-e2e-${randomUUID().slice(0, 8)}`,
    name: 'Crema E2E',
    brand: "D'Adriana",
    shortDescription: 'Piel seca y sensible',
    description: 'Descripción completa del producto.',
    instructions: 'Aplicar de noche sobre la piel limpia.',
    precautions: 'Evitar contacto con los ojos.',
    benefits: ['Hidrata', 'Nutre', 'Repara'],
    size: '400 ml',
    skinTypes: ['DRY', 'SENSITIVE'],
    usageTypes: ['NIGHTLY'],
    ingredients: 'Aqua, glicerina.',
    priceLabel: '$ 45.000',
    available: true,
    published: true,
    seoTitle: null,
    seoDescription: null,
    ...overrides,
  } as Prisma.ProductCreateInput;
}

async function setWhatsappNumber(value: string | null): Promise<void> {
  if (value === null) {
    await prisma.appConfig.delete({ where: { key: 'whatsapp_number' } }).catch(() => undefined);
    return;
  }
  await prisma.appConfig.upsert({
    where: { key: 'whatsapp_number' },
    create: { key: 'whatsapp_number', value },
    update: { value },
  });
}

test.beforeEach(async () => {
  await prisma.review.deleteMany({});
  await prisma.mediaAssignment.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.variantAttributeValue.deleteMany({});
  await prisma.productAttributeValue.deleteMany({});
  await prisma.productVariant.deleteMany({});
  await prisma.productCategory.deleteMany({});
  await prisma.category.deleteMany({});
  await prisma.attributeValue.deleteMany({});
  await prisma.attribute.deleteMany({});
  // DD-PROD-LINE-01: product_lines references brands with RESTRICT.
  await prisma.productLineImport.deleteMany({});
  await prisma.productLine.deleteMany({});
  await prisma.brand.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});
  await setWhatsappNumber('573001234567');
});

test.afterAll(async () => {
  await setWhatsappNumber(null);
  await prisma.$disconnect();
});

test('PDP renders the full sheet, the WhatsApp CTA and the SEO contract', async ({
  page,
}) => {
  const mediaIds = await seedMedia(2);
  const product = await prisma.product.create({ data: productData() });
  await prisma.mediaAssignment.createMany({
    data: mediaIds.map((mediaId, index) => ({
      mediaId,
      scope: 'PRODUCT',
      slot: 'PRODUCT_GALLERY',
      refKey: product.slug,
      position: index + 1,
      alt: `Imagen ${index + 1}`,
    })),
  });

  const response = await page.goto(`/productos/${product.slug}`);
  expect(response?.status()).toBe(200);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Crema E2E');
  await expect(page.locator('main').getByText("D'Adriana", { exact: true })).toBeVisible();
  await expect(page.getByText('$ 45.000')).toBeVisible();
  await expect(page.getByText('Disponible')).toBeVisible();
  await expect(page.getByText('400 ml')).toBeVisible();
  await expect(page.getByText('Seca, Sensible')).toBeVisible();
  await expect(page.getByText('Nocturno')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Beneficios' })).toBeVisible();
  await expect(page.getByText('Hidrata')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Indicaciones de uso' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Precauciones' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Ingredientes' })).toBeVisible();

  const cta = page.getByTestId('whatsapp-cta');
  await expect(cta).toHaveText('Comprar por WhatsApp');
  const href = await cta.getAttribute('href');
  expect(href).not.toBeNull();
  const ctaUrl = new URL(href as string);
  expect(ctaUrl.origin + ctaUrl.pathname).toBe('https://wa.me/573001234567');
  expect(decodeURIComponent(ctaUrl.searchParams.get('text') ?? '')).toBe(
    "Hola, quiero comprar Crema E2E de D'Adriana ($ 45.000).",
  );

  // SEO: canonical, OG image and robots. Reviews are empty, so the JSON-LD
  // must NOT invent an aggregateRating.
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(canonical).not.toBeNull();
  expect(new URL(canonical as string, ORIGIN).pathname).toBe(
    `/productos/${product.slug}`,
  );
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    "Crema E2E — D'Adriana | D'Adriana Tienda",
  );
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    'content',
    `https://pub-example.r2.dev/media/${mediaIds[0]}/original.jpg`,
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    'content',
    'noindex, nofollow',
  );
  const headers = await page.request.get(`/productos/${product.slug}`);
  expect(headers.headers()['x-robots-tag']).toBe('noindex, nofollow');

  const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(jsonLd).toContain('"@type":"Product"');
  expect(jsonLd).toContain('"name":"Crema E2E"');
  expect(jsonLd).not.toContain('aggregateRating');

  // Accessibility at the two key breakpoints.
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });
    await page.goto(`/productos/${product.slug}`);
    await page.addScriptTag({ content: axeSource });
    await expectCleanAxe(page, `PDP at ${width}px`);
  }
});

test('PDP resolves the structured brand, price, default variant and facets', async ({
  page,
}) => {
  const brand = await prisma.brand.create({
    data: { slug: `pdp-${randomUUID().slice(0, 8)}`, name: 'Marca PDP' },
  });
  const skinAttribute = await prisma.attribute.create({
    data: { code: 'skin_type', name: 'Tipo de piel', type: 'SELECT', isFilterable: true },
  });
  const dry = await prisma.attributeValue.create({
    data: { attributeId: skinAttribute.id, code: 'DRY', label: 'Seca' },
  });
  const usageAttribute = await prisma.attribute.create({
    data: { code: 'usage_type', name: 'Uso', type: 'SELECT', isFilterable: true },
  });
  const nightly = await prisma.attributeValue.create({
    data: { attributeId: usageAttribute.id, code: 'NIGHTLY', label: 'Nocturno' },
  });
  const product = await prisma.product.create({
    data: productData({
      brand: 'Marca PDP',
      brandId: brand.id,
      priceLabel: '$ 1.234.567,89',
      priceCents: 123_456_789n,
      size: '400 ml',
      skinTypes: [],
      usageTypes: [],
    }),
  });
  await prisma.productAttributeValue.createMany({
    data: [
      { productId: product.id, attributeId: skinAttribute.id, attributeValueId: dry.id },
      { productId: product.id, attributeId: usageAttribute.id, attributeValueId: nightly.id },
    ],
  });
  await prisma.productVariant.create({
    data: {
      productId: product.id,
      presentation: '50 ml',
      priceCents: 123_456_789n,
      isDefault: true,
      status: 'ACTIVE',
    },
  });

  await page.goto(`/productos/${product.slug}`);
  await expect(page.getByText('Marca PDP', { exact: true })).toBeVisible();
  await expect(page.getByText('$ 1.234.567,89')).toBeVisible();
  await expect(page.getByText('50 ml')).toBeVisible();
  await expect(page.getByText('Seca', { exact: true })).toBeVisible();
  await expect(page.getByText('Nocturno', { exact: true })).toBeVisible();

  const cta = page.getByTestId('whatsapp-cta');
  const href = await cta.getAttribute('href');
  const ctaUrl = new URL(href as string);
  expect(decodeURIComponent(ctaUrl.searchParams.get('text') ?? '')).toBe(
    'Hola, quiero comprar Crema E2E de Marca PDP ($ 1.234.567,89).',
  );
});

test('an out-of-stock product keeps a clickable availability CTA', async ({ page }) => {
  const product = await prisma.product.create({
    data: productData({ slug: 'agotado-e2e', available: false }),
  });

  await page.goto(`/productos/${product.slug}`);

  await expect(page.getByText('Agotado')).toBeVisible();
  const cta = page.getByTestId('whatsapp-cta');
  await expect(cta).toHaveText('Consulta disponibilidad por WhatsApp');
  const href = await cta.getAttribute('href');
  const ctaUrl = new URL(href as string);
  expect(decodeURIComponent(ctaUrl.searchParams.get('text') ?? '')).toBe(
    "Hola, ¿tienes disponibilidad de Crema E2E de D'Adriana?",
  );
});

test('the WhatsApp CTA pushes whatsapp_click without blocking navigation', async ({ page }) => {
  const product = await prisma.product.create({ data: productData() });
  await page.addInitScript(() => {
    (window as Window & { dataLayer?: unknown[] }).dataLayer = [];
  });

  await page.goto(`/productos/${product.slug}`);
  const cta = page.getByTestId('whatsapp-cta');
  await expect(cta).toBeVisible();

  // The anchor keeps its own navigation: the click opens WhatsApp in a new tab.
  // wa.me redirects to api.whatsapp.com, so only the family is asserted here.
  const [popup] = await Promise.all([page.waitForEvent('popup'), cta.click()]);
  expect(/whatsapp\.com|wa\.me/.test(popup.url())).toBe(true);

  // The event is pushed before navigation and carries the DD-CAT-02 contract.
  const events = await page.evaluate(() => {
    const layer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
    return layer ?? [];
  });
  expect(events).toContainEqual({
    event: 'whatsapp_click',
    item_id: product.slug,
    item_name: 'Crema E2E',
    cta_state: 'available',
  });
});

test('an out-of-stock product CTA pushes whatsapp_click with cta_state unavailable', async ({
  page,
}) => {
  const product = await prisma.product.create({
    data: productData({ available: false }),
  });
  await page.addInitScript(() => {
    (window as Window & { dataLayer?: unknown[] }).dataLayer = [];
  });

  await page.goto(`/productos/${product.slug}`);
  const cta = page.getByTestId('whatsapp-cta');
  await expect(cta).toHaveText('Consulta disponibilidad por WhatsApp');

  const [popup] = await Promise.all([page.waitForEvent('popup'), cta.click()]);
  expect(popup).toBeTruthy();

  const events = await page.evaluate(() => {
    const layer = (window as Window & { dataLayer?: unknown[] }).dataLayer;
    return layer ?? [];
  });
  expect(events).toContainEqual({
    event: 'whatsapp_click',
    item_id: product.slug,
    item_name: 'Crema E2E',
    cta_state: 'unavailable',
  });
});

test('a missing WhatsApp number renders no CTA and no order hint', async ({ page }) => {
  await setWhatsappNumber(null);
  const product = await prisma.product.create({ data: productData() });

  await page.goto(`/productos/${product.slug}`);

  await expect(page.getByTestId('whatsapp-cta')).toHaveCount(0);
  await expect(
    page.getByText('La compra se cierra por WhatsApp; no hay pago en línea.'),
  ).toHaveCount(0);
});

test('Completa tu rutina renders the cross-sell cards without breaking the layout', async ({
  page,
}) => {
  const product = await prisma.product.create({ data: productData() });
  await prisma.product.createMany({
    data: [
      productData({ slug: 'relacionado-1', name: 'Relacionado 1' }),
      productData({ slug: 'relacionado-2', name: 'Relacionado 2' }),
      productData({ slug: 'relacionado-3', name: 'Relacionado 3' }),
      productData({ slug: 'relacionado-4', name: 'Relacionado 4' }),
    ],
  });

  await page.goto(`/productos/${product.slug}`);

  const section = page.getByTestId('cross-sell');
  await expect(section).toBeVisible();
  await expect(
    section.getByRole('heading', { name: 'Completa tu rutina' }),
  ).toBeVisible();

  const cards = section.locator('article');
  await expect(cards).toHaveCount(4);
  const hrefs = await cards.locator('a[href^="/productos/"]').evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('href')),
  );
  expect(hrefs).toEqual(
    expect.arrayContaining([
      '/productos/relacionado-1',
      '/productos/relacionado-2',
      '/productos/relacionado-3',
      '/productos/relacionado-4',
    ]),
  );

  // DD-CAT-03 §6: one shared 1200 px grid; at desktop it is 4 columns and the
  // card fills its `<li>` instead of reserving a fixed 288 px width.
  const grid = section.locator('ul');
  await expect(grid).toHaveCSS('display', 'grid');
  const desktopColumns = await grid.evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
  );
  expect(desktopColumns).toBe(4);
  for (const card of await cards.all()) {
    const box = await card.boundingBox();
    expect(box?.width).toBeCloseTo(269, 0);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // Mobile keeps the same grid at 2 columns without horizontal overflow.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.reload();
  const mobileColumns = await grid.evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
  );
  expect(mobileColumns).toBe(2);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(mobileOverflow).toBeLessThanOrEqual(1);
});

test('La tarjeta enriquecida muestra beneficio, rating, precio, presentación, badge y stretched link', async ({
  page,
}) => {
  const product = await prisma.product.create({
    data: productData({ slug: 'anfitrion-enriquecido' }),
  });
  await prisma.product.createMany({
    data: [
      productData({
        slug: 'enriquecido-valorado',
        name: 'Sérum valorado',
        benefits: ['Ilumina visiblemente'],
        size: '30 ml',
        skinTypes: ['MIXED'],
        ratingAverage: 4.6,
        ratingCount: 23,
        priceLabel: '$ 60.000',
        compareAtPrice: '$ 80.000',
        stockCount: 10,
        publishedAt: new Date('2026-10-01T10:00:00.000Z'),
      }),
      productData({
        slug: 'enriquecido-agotado',
        name: 'Crema agotada',
        available: false,
        benefits: ['Hidrata'],
        size: '400 ml',
        ratingAverage: 4.8,
        ratingCount: 5,
      }),
      productData({
        slug: 'enriquecido-novedad',
        name: 'Novedad reciente',
        priceLabel: '$ 25.000',
        stockCount: 10,
        publishedAt: new Date(),
      }),
      productData({
        slug: 'enriquecido-ultimas',
        name: 'Últimas unidades',
        priceLabel: '$ 15.000',
        stockCount: 3,
        publishedAt: new Date('2026-10-01T10:00:00.000Z'),
      }),
    ],
  });
  // The out-of-stock overlay lives on the media square, so give that card a
  // real gallery cover read by the same batch query as the sheet.
  const soldOutMediaId = (await seedMedia(1, 'Crema agotada'))[0];
  await prisma.mediaAssignment.create({
    data: {
      mediaId: soldOutMediaId,
      scope: 'PRODUCT',
      slot: 'PRODUCT_GALLERY',
      refKey: 'enriquecido-agotado',
      position: 1,
      alt: 'Crema agotada',
    },
  });

  await page.goto(`/productos/${product.slug}`);
  const section = page.getByTestId('cross-sell');
  const cards = section.locator('article');
  await expect(cards).toHaveCount(4);

  // Rating card: benefit, presentation, meaningful rating, sale badge and the
  // compare-at price struck through next to the reference price.
  const rated = section.locator('article').filter({ hasText: 'Sérum valorado' });
  await expect(rated.getByText('Ilumina visiblemente')).toBeVisible();
  await expect(rated.getByText('30 ml')).toBeVisible();
  await expect(rated.getByText('Mixta')).toBeVisible();
  await expect(rated.getByText('4,6 (23)')).toBeVisible();
  await expect(rated.getByText('$ 60.000')).toBeVisible();
  await expect(rated.getByText('$ 80.000')).toBeVisible();
  await expect(rated.locator('span.line-through')).toHaveText('$ 80.000');
  await expect(rated.getByText('Oferta')).toBeVisible();
  await expect(rated.getByText('Disponible')).toBeVisible();

  // Out of stock: the badge wins, the availability chip and the image overlay
  // are present, and the CTA still points to the sheet (never a buy action).
  const soldOut = section.locator('article').filter({ hasText: 'Crema agotada' });
  // Badge and availability chip both say "Agotado"; the badge wins alone.
  await expect(soldOut.getByText('Agotado')).toHaveCount(2);
  await expect(soldOut.getByText('4,8 (5)')).toBeVisible();
  // Exactly one decorative overlay dims the media square.
  await expect(soldOut.locator('div[aria-hidden="true"]')).toHaveCount(1);
  await expect(soldOut.locator('a').first()).toHaveAttribute(
    'href',
    '/productos/enriquecido-agotado',
  );

  // `new` and `low_stock` badges render their approved copy.
  await expect(
    section
      .locator('article')
      .filter({ hasText: 'Novedad reciente' })
      .getByText('Novedad', { exact: true }),
  ).toBeVisible();
  await expect(
    section
      .locator('article')
      .filter({ hasText: 'Últimas unidades' })
      .getByText('Últimas', { exact: true }),
  ).toBeVisible();

  // One focus stop per card: the link owns the whole card through its
  // `::after` stretched hit area, and its accessible name includes the product.
  for (const card of await cards.all()) {
    await expect(card.locator('a')).toHaveCount(1);
    const link = card.locator('a').first();
    const name = await card.locator('h3').innerText();
    await expect(link).toHaveAttribute('aria-label', `Ver producto: ${name}`);
    const stretched = await link.evaluate((element) => {
      const style = getComputedStyle(element, '::after');
      return { position: style.position, inset: style.inset, content: style.content };
    });
    expect(stretched.position).toBe('absolute');
    expect(stretched.inset).toBe('0px');
    expect(stretched.content).toBe('""');
  }

  // Axe AA over the enriched grid.
  await page.addScriptTag({ content: axeSource });
  await expectCleanAxe(page, 'enriched product cards');
});

test('draft, deleted and unknown products answer 404', async ({ page }) => {
  const draft = await prisma.product.create({
    data: productData({ slug: 'borrador-e2e', published: false }),
  });
  const deleted = await prisma.product.create({
    data: productData({
      slug: 'eliminado-e2e',
      deletedAt: new Date('2026-12-01T00:00:00.000Z'),
    }),
  });

  for (const slug of [draft.slug, deleted.slug, 'no-existe-e2e']) {
    const response = await page.goto(`/productos/${slug}`);
    expect(response?.status()).toBe(404);
  }
});

test('a submitted review stays pending, is approved in admin and then appears on the PDP', async ({
  page,
}) => {
  const product = await prisma.product.create({ data: productData() });

  await page.goto(`/productos/${product.slug}`);
  await expect(page.getByText('Sé la primera persona en opinar')).toBeVisible();

  // The server discards submissions faster than 3 s (anti-spam), so the E2E
  // waits for the honest minimum before sending.
  await page.getByRole('radio', { name: '5 de 5 estrellas' }).check();
  await page.getByLabel('Título *').fill('Excelente producto');
  await page.getByLabel('Comentario *').fill('Me encantó, deja la piel suave.');
  await page.getByLabel('Nombre *').fill('Ana Pérez');
  await page.getByLabel('Correo electrónico (opcional)').fill('ana@example.com');
  await page.getByLabel(/Acepto que mi opinión se publique/).check();
  await page.waitForTimeout(3_200);
  await page.getByRole('button', { name: 'Enviar opinión' }).click();

  await expect(page.getByText('Gracias, tu opinión está en revisión.')).toBeVisible();

  const pending = await prisma.review.findFirst({ where: { productId: product.id } });
  expect(pending).not.toBeNull();
  expect(pending?.status).toBe('PENDING');
  expect(pending?.authorEmail).toBe('ana@example.com');

  // It is not public yet.
  await page.reload();
  await expect(page.getByText('Sé la primera persona en opinar')).toBeVisible();

  await login(page);
  await page.goto('/admin/reviews');
  await expect(page.getByRole('heading', { name: 'Opiniones' })).toBeVisible();
  const card = page.locator('[data-review-card]').filter({ hasText: 'Excelente producto' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByText('Opinión actualizada.')).toBeVisible();

  await page.goto(`/productos/${product.slug}`);
  await expect(page.getByText('Excelente producto')).toBeVisible();
  await expect(page.getByText('Por Ana Pérez')).toBeVisible();
  await expect(page.getByText('1 opinión')).toBeVisible();

  const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(jsonLd).toContain('aggregateRating');
  expect(jsonLd).toContain('"ratingValue":5');
});

test('moderation can reject, reopen, verify and delete a review', async ({ page }) => {
  const product = await prisma.product.create({ data: productData() });
  const base = {
    productId: product.id,
    title: 'Buen producto',
    body: 'Cumplio con lo prometido.',
    authorName: 'Ana',
    consentVersion: '2026-12',
    consentAt: new Date(),
  };
  const rejected = await prisma.review.create({
    data: { ...base, rating: 2, status: 'REJECTED', title: 'Buen producto' },
  });
  const approved = await prisma.review.create({
    data: { ...base, rating: 4, status: 'APPROVED', title: 'Calidad buena' },
  });

  await login(page);
  await page.goto('/admin/reviews');
  await expect(page.getByRole('heading', { name: 'Opiniones' })).toBeVisible();

  // Reopen the rejected review (the default filter is PENDING).
  await page.goto('/admin/reviews?status=REJECTED');
  const rejectedCard = page.locator('[data-review-card]').filter({ hasText: 'Buen producto' });
  await expect(rejectedCard.getByText('Rechazada')).toBeVisible();
  await rejectedCard.getByRole('button', { name: 'Reabrir' }).click();
  await expect(page.getByText('Opinión actualizada.')).toBeVisible();

  // Verify the approved review.
  await page.goto('/admin/reviews?status=APPROVED');
  const approvedCard = page
    .locator('[data-review-card]')
    .filter({ hasText: 'Calidad buena' });
  await approvedCard.getByRole('button', { name: 'Marcar compra verificada' }).click();
  await expect(page.getByText('Opinión actualizada.')).toBeVisible();
  await expect(approvedCard.getByText('Compra verificada', { exact: true })).toBeVisible();

  // Delete the reopened review (two-step confirmation).
  await page.goto('/admin/reviews?status=PENDING');
  const remaining = page.locator('[data-review-card]').filter({ hasText: 'Buen producto' });
  await remaining.getByRole('button', { name: 'Eliminar' }).click();
  await remaining.getByRole('button', { name: 'Confirmar eliminación' }).click();
  await expect(page.getByText('Opinión eliminada.')).toBeVisible();
  expect(await prisma.review.findUnique({ where: { id: rejected.id } })).toBeNull();
  expect(await prisma.review.findUnique({ where: { id: approved.id } })).not.toBeNull();
});

test('the product screen shows the inline moderation list and passes axe', async ({ page }) => {
  const product = await prisma.product.create({ data: productData() });
  await prisma.review.create({
    data: {
      productId: product.id,
      rating: 5,
      title: 'Inline E2E',
      body: 'Opinion para la pantalla del producto.',
      authorName: 'Ana',
      consentVersion: '2026-12',
      consentAt: new Date(),
    },
  });

  await login(page);
  await page.goto(`/admin/products/${product.id}`);
  await expect(page.getByRole('heading', { name: 'Opiniones del producto' })).toBeVisible();
  const card = page.locator('[data-review-card]').filter({ hasText: 'Inline E2E' });
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Aprobar' }).click();
  await expect(page.getByText('Opinión actualizada.')).toBeVisible();

  await page.addScriptTag({ content: axeSource });
  await expectCleanAxe(page, 'product moderation screen');
});
