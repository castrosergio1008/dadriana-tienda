import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

// DD-PROD-LINE-01 §4.6: admin product-lines UI E2E. Runs against the local
// webServer with the product-lines schema applied; every test resets the rows
// it owns so the shared database never leaks state into the other admin specs.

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

function adminHeaders() {
  return {
    'x-admin-request': '1',
    'Content-Type': 'application/json',
    Origin: ORIGIN,
    'Sec-Fetch-Site': 'same-origin',
  };
}

async function seedBrandAndMedia(): Promise<{ brandId: string; mediaId: string }> {
  // `resolveBrand` derives the slug from the legacy brand text ('BellSkin'),
  // so the seeded brand must use that canonical slug for line assignments.
  const brand = await prisma.brand.create({
    data: { slug: 'bellskin', name: 'BellSkin' },
  });
  const mediaId = randomUUID();
  await prisma.media.create({
    data: {
      id: mediaId,
      storageKey: `media/${mediaId}/original.jpg`,
      url: `https://pub-example.r2.dev/media/${mediaId}/original.jpg`,
      mimeType: 'image/jpeg',
      width: 1200,
      height: 480,
      bytes: 24_000,
      alt: 'Banner cremas',
      checksum: mediaId.replace(/-/g, ''),
    },
  });
  return { brandId: brand.id, mediaId };
}

async function createLineViaApi(
  page: Page,
  data: { name: string; slug: string; brandId: string },
): Promise<{ id: string; slug: string; brandId: string }> {
  // Use the Playwright APIRequestContext so the admin session cookie set during
  // login is sent; a bare Node fetch has no cookie jar.
  const response = await page.request.post('/api/v1/lines', {
    headers: adminHeaders(),
    data,
  });
  expect(response.status(), await response.text()).toBe(201);
  const payload = (await response.json()) as {
    ok: true;
    data: { id: string; slug: string; brandId: string };
  };
  return payload.data;
}

test.beforeEach(async () => {
  // Order matters: assignments and join rows reference products/lines, and the
  // catalog vocabulary is RESTRICTed while any reference survives.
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
  await prisma.productLineImport.deleteMany({});
  await prisma.productLine.deleteMany({});
  await prisma.brand.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('creates a line with banner, assigns a product, filters by line and blocks deletion while in use', async ({
  page,
}) => {
  const { mediaId } = await seedBrandAndMedia();

  await login(page);
  await page.goto('/admin');
  await expect(page.getByRole('link', { name: 'Líneas' })).toBeVisible();
  await page.getByRole('link', { name: 'Líneas' }).click();
  await expect(page.getByRole('heading', { name: 'Líneas' })).toBeVisible();

  await page.getByRole('button', { name: 'Nueva línea' }).click();
  await page.getByLabel('Nombre').fill('Cremas');
  await page.getByLabel('Slug').fill('cremas');
  await page.getByLabel('Descripción', { exact: true }).fill('Cremas hidratantes y de tratamiento.');
  await page.getByLabel('Imagen de la librería').selectOption(mediaId);
  await page.getByLabel('Texto alternativo del banner').fill('Banner de cremas');
  await page.getByLabel('Posición').fill('2');
  await page.getByLabel('SEO título').fill('Cremas BellSkin');
  await page.getByLabel('SEO descripción').fill('Cremas hidratantes BellSkin.');
  await page.getByRole('button', { name: 'Crear línea' }).click();
  await expect(page.getByText('Línea creada correctamente.')).toBeVisible();

  const lineRow = page.locator('tr').filter({ hasText: 'Cremas' });
  await expect(lineRow).toBeVisible();
  await expect(lineRow).toContainText('cremas');
  await expect(lineRow).toContainText('Activa');
  await expect(lineRow).toContainText('2');
  await expect(lineRow.getByRole('img', { name: 'Banner de cremas' })).toBeVisible();

  const createdLine = await prisma.productLine.findFirstOrThrow({ where: { slug: 'cremas' } });
  expect(createdLine.bannerMediaId).toBe(mediaId);
  expect(createdLine.seoTitle).toBe('Cremas BellSkin');

  // Quick-create a product directly into the new line.
  await page.goto('/admin/products');
  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  await page.getByLabel('Nombre').fill('Crema Facial E2E');
  await page.getByLabel('Marca').fill('BellSkin');
  await page.getByLabel('Precio (texto)').fill('$ 45.000');
  await page.getByLabel('Línea (opcional)').selectOption(createdLine.id);
  await Promise.all([
    page.waitForURL(/\/admin\/products\/[0-9a-f-]{36}/),
    page.getByRole('button', { name: 'Crear producto' }).click(),
  ]);
  const productUrl = page.url();
  const productId = productUrl.split('/').pop() ?? '';
  expect(productId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByLabel('Línea')).toHaveValue(createdLine.id);

  const assigned = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
  expect(assigned.lineId).toBe(createdLine.id);

  // A second product without line makes the `?line=` filter immediately meaningful.
  const unassigned = await prisma.product.create({
    data: { slug: 'sin-linea-e2e', name: 'Sin Línea E2E', brand: 'BellSkin' },
  });

  await page.goto('/admin/products');
  await expect(page.locator('tr').filter({ hasText: 'Crema Facial E2E' })).toContainText('Cremas');
  await page.getByLabel('Filtrar por línea').selectOption('cremas');
  await expect(page).toHaveURL(/[?&]line=cremas/);
  await expect(page.locator('tr').filter({ hasText: 'Crema Facial E2E' })).toBeVisible();
  await expect(page.getByText('Sin Línea E2E')).toHaveCount(0);

  // The line filter combines with `status` and `q`.
  await page.getByLabel('Filtrar por estado').selectOption('draft');
  await page.getByLabel('Buscar').fill('Crema Facial E2E');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page.locator('tr').filter({ hasText: 'Crema Facial E2E' })).toBeVisible();

  // Clear `q` so the `none` filter is evaluated on both draft products.
  await page.getByLabel('Buscar').fill('');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.getByLabel('Filtrar por línea').selectOption('none');
  await expect(page).toHaveURL(/[?&]line=none/);
  await expect(page.getByText('Sin Línea E2E')).toBeVisible();
  await expect(page.getByText('Crema Facial E2E')).toHaveCount(0);

  // Deleting a line that still has products returns 409 LINE_IN_USE.
  await page.goto('/admin/lines');
  await page.getByRole('button', { name: 'Eliminar línea Cremas' }).click();
  await page.getByRole('button', { name: 'Confirmar eliminación de Cremas' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'La línea tiene productos asignados' }),
  ).toBeVisible();

  const conflict = await page.request.delete(`/api/v1/lines/${createdLine.id}`, {
    headers: adminHeaders(),
  });
  expect(conflict.status()).toBe(409);
  expect(((await conflict.json()) as { error: { code: string } }).error.code).toBe('LINE_IN_USE');

  // Switching the product to another line frees the first line for deletion.
  const secondLine = await createLineViaApi(page, {
    name: 'Mascarillas',
    slug: 'mascarillas',
    brandId: createdLine.brandId,
  });
  await page.goto(`/admin/products/${productId}`);
  await page.getByLabel('Línea').selectOption(secondLine.id);
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados correctamente.')).toBeVisible();

  await page.goto('/admin/products?line=mascarillas');
  await expect(page.locator('tr').filter({ hasText: 'Crema Facial E2E' })).toBeVisible();
  await page.goto('/admin/products?line=cremas');
  await expect(page.getByText('No hay productos para este filtro.')).toBeVisible();

  await page.goto('/admin/lines');
  await page.getByRole('button', { name: 'Eliminar línea Cremas' }).click();
  await page.getByRole('button', { name: 'Confirmar eliminación de Cremas' }).click();
  await expect(page.getByText('Línea eliminada.')).toBeVisible();

  const missing = await page.request.get(`/api/v1/lines/${createdLine.id}`, {
    headers: adminHeaders(),
  });
  expect(missing.status()).toBe(404);
  expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('LINE_NOT_FOUND');
  expect(unassigned.id).toBeTruthy();
});

test('lines form and product line selector pass axe 2.2 AA at 375 and 1440', async ({ page }) => {
  const { brandId, mediaId } = await seedBrandAndMedia();
  await login(page);
  const line = await createLineViaApi(page, { name: 'Cremas', slug: 'cremas', brandId });
  const product = await prisma.product.create({
    data: {
      slug: 'axe-lineas-e2e',
      name: 'AxE Líneas E2E',
      brand: 'BellSkin',
      brandRef: { connect: { id: brandId } },
      line: { connect: { id_brandId: { id: line.id, brandId } } },
    },
  });

  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });

    await page.goto('/admin/lines');
    await expect(page.locator('h1')).toBeVisible();
    await page.addScriptTag({ content: axeSource });
    await expectCleanAxe(page, `/admin/lines list at ${width}px`);

    await page.getByRole('button', { name: 'Nueva línea' }).click();
    await expect(page.getByLabel('Nombre')).toBeVisible();
    await page.getByLabel('Imagen de la librería').selectOption(mediaId);
    await expectCleanAxe(page, `/admin/lines create form at ${width}px`);

    await page.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Editar línea Cremas' }).click();
    await expect(page.getByLabel('Slug')).toHaveValue('cremas');
    await expectCleanAxe(page, `/admin/lines edit form at ${width}px`);

    await page.goto(`/admin/products/${product.id}`);
    await expect(page.getByLabel('Línea')).toHaveValue(line.id);
    await page.addScriptTag({ content: axeSource });
    await expectCleanAxe(page, `/admin/products/${product.id} line selector at ${width}px`);
  }
});
