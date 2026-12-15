import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

// Admin product UI E2E (DD-CAT-01 C1.12/C1.13/C1.14). Runs against the local
// webServer with the product schema already applied. Each test resets the rows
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

async function seedMedia(count: number): Promise<string[]> {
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
        height: 600,
        bytes: 20_000,
        alt: `Imagen ${index + 1}`,
        checksum: id.replace(/-/g, ''),
      },
    });
    ids.push(id);
  }
  return ids;
}

function createProduct(data: {
  slug: string;
  name: string;
  brand: string;
  published?: boolean;
  priceLabel?: string;
}) {
  return prisma.product.create({
    data: {
      slug: data.slug,
      name: data.name,
      brand: data.brand,
      published: data.published ?? false,
      priceLabel: data.priceLabel ?? null,
    },
  });
}

test.beforeEach(async () => {
  // Order matters: assignments reference media, so they go first.
  await prisma.mediaAssignment.deleteMany({});
  await prisma.product.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('products list creates, publishes, unpublishes and deletes a draft', async ({ page }) => {
  await login(page);
  await page.goto('/admin/products');
  await expect(page.getByRole('heading', { name: 'Productos' })).toBeVisible();
  await expect(page.getByText('No hay productos para este filtro.')).toBeVisible();

  await page.getByRole('button', { name: 'Nuevo producto' }).click();
  await page.getByLabel('Nombre').fill('Crema E2E');
  await page.getByLabel('Marca').fill("D'Adriana");
  await page.getByLabel('Precio (texto)').fill('$ 45.000');
  await Promise.all([
    page.waitForURL(/\/admin\/products\/[0-9a-f-]{36}/),
    page.getByRole('button', { name: 'Crear producto' }).click(),
  ]);
  await expect(page.getByRole('heading', { name: 'Editar producto' })).toBeVisible();

  await page.goto('/admin/products');
  const row = page.locator('tr').filter({ hasText: 'Crema E2E' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('Borrador');

  await row.getByRole('button', { name: 'Publicar Crema E2E' }).click();
  await expect(page.getByText('Producto publicado.')).toBeVisible();
  await expect(row).toContainText('Publicado');

  await row.getByRole('button', { name: 'Despublicar Crema E2E' }).click();
  await expect(page.getByText('Producto despublicado.')).toBeVisible();
  await expect(row).toContainText('Borrador');

  await row.getByRole('button', { name: 'Eliminar Crema E2E' }).click();
  await row.getByRole('button', { name: 'Confirmar eliminación de Crema E2E' }).click();
  await expect(page.getByText('Producto eliminado.')).toBeVisible();
  await expect(page.getByText('Crema E2E')).toHaveCount(0);
});

test('a published product blocks deletion and disables the slug field', async ({ page }) => {
  const product = await createProduct({
    slug: 'publicado-e2e',
    name: 'Publicado E2E',
    brand: "D'Adriana",
    published: true,
  });

  await login(page);
  await page.goto(`/admin/products/${product.id}`);
  await expect(page.getByLabel('Slug')).toBeDisabled();
  await expect(page.getByText('El slug de un producto publicado no puede cambiar.')).toBeVisible();

  // The summary card exposes the published count.
  await page.goto('/admin');
  await expect(page.getByText('Productos publicados')).toBeVisible();

  await page.goto('/admin/products');
  const row = page.locator('tr').filter({ hasText: 'Publicado E2E' });
  await expect(row.getByRole('button', { name: 'Eliminar Publicado E2E' })).toBeDisabled();

  // The API also refuses the delete with 409 PRODUCT_PUBLISHED.
  const response = await page.request.delete(`/api/v1/products/${product.id}`, {
    headers: {
      'x-admin-request': '1',
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
    },
  });
  expect(response.status()).toBe(409);
  const payload = (await response.json()) as {
    ok: boolean;
    error?: { code?: string };
  };
  expect(payload.error?.code).toBe('PRODUCT_PUBLISHED');
});

test('product form edits texts, reorders the gallery and persists', async ({ page }) => {
  const mediaIds = await seedMedia(2);
  const product = await createProduct({
    slug: 'galeria-e2e',
    name: 'Galería E2E',
    brand: "D'Adriana",
  });
  await prisma.mediaAssignment.createMany({
    data: [
      {
        mediaId: mediaIds[0] as string,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: 'galeria-e2e',
        position: 1,
        alt: 'Primera',
      },
      {
        mediaId: mediaIds[1] as string,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: 'galeria-e2e',
        position: 2,
        alt: 'Segunda',
      },
    ],
  });

  await login(page);
  await page.goto(`/admin/products/${product.id}`);
  await expect(page.getByLabel('Alt de la imagen 1')).toHaveValue('Primera');
  await expect(page.getByLabel('Alt de la imagen 2')).toHaveValue('Segunda');

  await page.getByLabel('Nombre').fill('Galería E2E editada');
  await page.getByLabel('Precio (texto)').fill('$ 99.000');
  await page.getByRole('button', { name: 'Bajar imagen 1' }).click();
  // The labels are index-based, so position 1 now holds the former second item.
  await expect(page.getByLabel('Alt de la imagen 1')).toHaveValue('Segunda');
  await page.getByLabel('Alt de la imagen 1').fill('Segunda editada');

  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados correctamente.')).toBeVisible();

  const saved = await prisma.product.findUnique({ where: { id: product.id } });
  expect(saved?.name).toBe('Galería E2E editada');
  expect(saved?.priceLabel).toBe('$ 99.000');

  const assignments = await prisma.mediaAssignment.findMany({
    where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: 'galeria-e2e' },
    orderBy: { position: 'asc' },
  });
  expect(assignments.map((item) => item.mediaId)).toEqual([mediaIds[1], mediaIds[0]]);
  expect(assignments[0]?.alt).toBe('Segunda editada');

  await page.reload();
  await expect(page.getByLabel('Alt de la imagen 1')).toHaveValue('Segunda editada');
  await expect(page.getByLabel('Nombre')).toHaveValue('Galería E2E editada');
});

test('products list searches and filters by status', async ({ page }) => {
  await createProduct({ slug: 'publicado-filtro', name: 'Publicado Filtro', brand: 'Marca', published: true });
  await createProduct({ slug: 'borrador-filtro', name: 'Borrador Filtro', brand: 'Marca' });

  await login(page);
  await page.goto('/admin/products');

  const search = page.getByLabel('Buscar');
  await search.fill('Borrador Filtro');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page.getByText('Borrador Filtro')).toBeVisible();
  await expect(page.getByText('Publicado Filtro')).toHaveCount(0);

  await search.fill('');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.getByLabel('Filtrar por estado').selectOption('published');
  await expect(page.getByText('Publicado Filtro')).toBeVisible();
  await expect(page.getByText('Borrador Filtro')).toHaveCount(0);
});

test('products screens pass axe 2.2 AA at 375 and 1440', async ({ page }) => {
  const product = await createProduct({
    slug: 'axe-e2e',
    name: 'AxE E2E',
    brand: "D'Adriana",
  });
  const mediaIds = await seedMedia(1);
  await prisma.mediaAssignment.create({
    data: {
      mediaId: mediaIds[0] as string,
      scope: 'PRODUCT',
      slot: 'PRODUCT_GALLERY',
      refKey: 'axe-e2e',
      position: 1,
    },
  });

  await login(page);

  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });

    for (const path of ['/admin/products', `/admin/products/${product.id}`]) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await page.addScriptTag({ content: axeSource });
      await expectCleanAxe(page, `${path} at ${width}px`);
    }
  }
});
