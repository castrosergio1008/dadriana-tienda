import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PrismaClient, type SkinType, type UsageType } from '@prisma/client';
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
  priceCents?: bigint | null;
  currency?: string;
  size?: string | null;
  skinTypes?: readonly SkinType[];
  usageTypes?: readonly UsageType[];
  brandId?: string | null;
}) {
  return prisma.product.create({
    data: {
      slug: data.slug,
      name: data.name,
      brand: data.brand,
      published: data.published ?? false,
      priceLabel: data.priceLabel ?? null,
      priceCents: data.priceCents ?? null,
      currency: data.currency ?? 'COP',
      size: data.size ?? null,
      skinTypes: [...(data.skinTypes ?? [])],
      usageTypes: [...(data.usageTypes ?? [])],
      ...(data.brandId === undefined || data.brandId === null
        ? {}
        : { brandRef: { connect: { id: data.brandId } } }),
    },
  });
}

test.beforeEach(async () => {
  // Order matters: assignments and join rows reference products, and the
  // catalog vocabulary is RESTRICTed while any reference survives.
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
  await page.getByLabel('Presentación').fill('500 ml');
  await page.getByRole('button', { name: 'Bajar imagen 1' }).click();
  // The labels are index-based, so position 1 now holds the former second item.
  await expect(page.getByLabel('Alt de la imagen 1')).toHaveValue('Segunda');
  await page.getByLabel('Alt de la imagen 1').fill('Segunda editada');

  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados correctamente.')).toBeVisible();

  const saved = await prisma.product.findUnique({ where: { id: product.id } });
  expect(saved?.name).toBe('Galería E2E editada');
  expect(saved?.priceLabel).toBe('$ 99.000');
  // The read-only field is derived from the label on save (DD-CAT-V2 M4).
  expect(saved?.priceCents?.toString()).toBe('9900000');

  const defaultVariant = await prisma.productVariant.findFirst({
    where: { productId: product.id, isDefault: true },
  });
  expect(defaultVariant?.presentation).toBe('500 ml');

  const assignments = await prisma.mediaAssignment.findMany({
    where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: 'galeria-e2e' },
    orderBy: { position: 'asc' },
  });
  expect(assignments.map((item) => item.mediaId)).toEqual([mediaIds[1], mediaIds[0]]);
  expect(assignments[0]?.alt).toBe('Segunda editada');

  await page.reload();
  await expect(page.getByLabel('Alt de la imagen 1')).toHaveValue('Segunda editada');
  await expect(page.getByLabel('Nombre')).toHaveValue('Galería E2E editada');
  await expect(page.getByLabel('Precio (centavos)')).toHaveValue('9900000');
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

test('products list resolves the brand and formats the structured price', async ({ page }) => {
  const brand = await prisma.brand.create({
    data: { slug: `lista-${randomUUID().slice(0, 8)}`, name: "D'Adriana" },
  });
  await createProduct({
    slug: 'estructurado-e2e',
    name: 'Estructurado E2E',
    brand: "D'Adriana",
    brandId: brand.id,
    priceLabel: '$ 1.234.567',
    priceCents: 123_456_700n,
  });
  await createProduct({
    slug: 'heredado-e2e',
    name: 'Heredado E2E',
    brand: 'Marca Heredada',
    priceLabel: '$ 30.000',
  });

  await login(page);
  await page.goto('/admin/products');

  const structuredRow = page.locator('tr').filter({ hasText: 'Estructurado E2E' });
  await expect(structuredRow).toBeVisible();
  await expect(structuredRow).toContainText("D'Adriana");
  await expect(structuredRow).toContainText('$ 1.234.567');

  const legacyRow = page.locator('tr').filter({ hasText: 'Heredado E2E' });
  await expect(legacyRow).toBeVisible();
  await expect(legacyRow).toContainText('Marca Heredada');
  await expect(legacyRow).toContainText('$ 30.000');
});

test('product form shows the resolved brand, read-only cents and facet selectors', async ({
  page,
}) => {
  const brand = await prisma.brand.create({
    data: { slug: `formulario-${randomUUID().slice(0, 8)}`, name: "D'Adriana" },
  });
  const skinAttribute = await prisma.attribute.create({
    data: { code: 'skin_type', name: 'Tipo de piel', type: 'SELECT', isFilterable: true },
  });
  const dry = await prisma.attributeValue.create({
    data: { attributeId: skinAttribute.id, code: 'DRY', label: 'Seca' },
  });
  const product = await createProduct({
    slug: 'formulario-v2-e2e',
    name: 'Formulario V2',
    brand: "D'Adriana",
    brandId: brand.id,
    priceLabel: '$ 45.000',
    priceCents: 4_500_000n,
    size: '400 ml',
    skinTypes: ['DRY'],
    usageTypes: ['NIGHTLY'],
  });
  await prisma.productAttributeValue.create({
    data: {
      productId: product.id,
      attributeId: skinAttribute.id,
      attributeValueId: dry.id,
    },
  });
  await prisma.productVariant.create({
    data: {
      productId: product.id,
      presentation: '400 ml',
      priceCents: 4_500_000n,
      isDefault: true,
    },
  });

  await login(page);
  await page.goto(`/admin/products/${product.id}`);

  await expect(page.getByLabel('Marca')).toHaveValue("D'Adriana");
  await expect(page.locator('#product-brand-hint')).toHaveText("Marca resuelta: D'Adriana");

  const cents = page.getByLabel('Precio (centavos)');
  await expect(cents).toHaveValue('4500000');
  await expect(cents).toHaveAttribute('readonly');
  await expect(page.getByText('$ 45.000 · derivado del precio en texto')).toBeVisible();

  await expect(page.getByLabel('Presentación')).toHaveValue('400 ml');
  await expect(
    page.getByText('Alimenta la presentación de la variante por defecto.'),
  ).toBeVisible();

  await expect(page.getByLabel('Seca')).toBeChecked();
  await expect(page.getByLabel('Nocturno')).toBeChecked();
});

test('editing the brand text resolves and creates the brand on save', async ({ page }) => {
  const brand = await prisma.brand.create({
    data: { slug: `origen-${randomUUID().slice(0, 8)}`, name: 'Marca Origen' },
  });
  const product = await createProduct({
    slug: 'marca-edicion-e2e',
    name: 'Marca Edición',
    brand: 'Marca Origen',
    brandId: brand.id,
    priceLabel: '$ 10.000',
  });

  await login(page);
  await page.goto(`/admin/products/${product.id}`);
  await expect(page.locator('#product-brand-hint')).toHaveText('Marca resuelta: Marca Origen');

  await page.getByLabel('Marca').fill('Marca Destino');
  await expect(page.locator('#product-brand-hint')).toHaveText(
    'Se resolverá la marca «Marca Destino» al guardar.',
  );
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Cambios guardados correctamente.')).toBeVisible();

  const renamed = await prisma.brand.findFirstOrThrow({ where: { slug: 'marca-destino' } });
  expect(renamed.name).toBe('Marca Destino');
  const saved = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
  expect(saved.brandId).toBe(renamed.id);
  expect(saved.brand).toBe('Marca Destino');
  await expect(page.locator('#product-brand-hint')).toHaveText('Marca resuelta: Marca Destino');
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
