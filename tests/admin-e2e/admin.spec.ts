import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';

// Admin UI E2E (DD-MEDIA-01 F2.6/F2.7). Runs against the local webServer with
// the media schema already applied by `prisma migrate deploy`; this spec only
// resets and seeds the rows it owns.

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

type SeedMedia = {
  id: string;
  alt: string | null;
  width: number;
  height: number;
};

async function seed(): Promise<{
  first: SeedMedia;
  second: SeedMedia;
  logo: SeedMedia;
  unassigned: SeedMedia;
}> {
  await prisma.mediaAssignment.deleteMany({});
  await prisma.media.deleteMany({});
  await prisma.adminSession.deleteMany({});
  await prisma.adminAudit.deleteMany({});
  await prisma.rateLimitEvent.deleteMany({});

  const create = async (alt: string | null, width: number, height: number): Promise<SeedMedia> => {
    const id = randomUUID();
    await prisma.media.create({
      data: {
        id,
        storageKey: `media/${id}/original.jpg`,
        url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
        mimeType: 'image/jpeg',
        width,
        height,
        bytes: 20_000,
        alt,
        checksum: id.replace(/-/g, ''),
      },
    });
    return { id, alt, width, height };
  };

  const first = await create('Imagen uno', 800, 600);
  const second = await create('Imagen dos', 1920, 1080);
  const logo = await create(null, 512, 512);
  const unassigned = await create('Imagen sin asignar', 640, 480);

  await prisma.mediaAssignment.createMany({
    data: [
      { mediaId: first.id, scope: 'HOME', slot: 'HERO_DESKTOP', position: 1 },
      { mediaId: first.id, scope: 'HOME', slot: 'HERO_MOBILE', position: 1 },
      { mediaId: second.id, scope: 'HOME', slot: 'HERO_DESKTOP', position: 2 },
      { mediaId: second.id, scope: 'HOME', slot: 'HERO_MOBILE', position: 2 },
      { mediaId: logo.id, scope: 'HOME', slot: 'LOGO', position: 0 },
      {
        mediaId: first.id,
        scope: 'HOME',
        slot: 'HIGHLIGHT',
        position: 1,
        refKey: 'shampoo-purificante',
      },
    ],
  });

  return { first, second, logo, unassigned };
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

test.beforeEach(async () => {
  await seed();
});

test.afterAll(async () => {
  await prisma.$disconnect();
});

test('admin login authenticates and redirects to the summary', async ({ page }) => {
  await page.goto('/admin/login');
  await expect(page.getByRole('heading', { name: 'Acceso admin' })).toBeVisible();
  await page.getByLabel('Usuario').fill('admin');
  await page.getByLabel('Contraseña').fill('test-admin-password');
  await Promise.all([
    page.waitForURL('/admin'),
    page.getByRole('button', { name: 'Entrar' }).click(),
  ]);
  await expect(page.getByRole('heading', { name: 'Resumen' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Administración' })).toBeVisible();
});

test('gallery lists seeded media, edits alt and deletes with confirmation', async ({ page }) => {
  await login(page);
  await page.goto('/admin/media');

  const card = page.locator('li').filter({ hasText: 'Imagen uno' });
  await expect(card).toBeVisible();
  await expect(page.getByText('Imagen dos')).toBeVisible();

  // Edit alt.
  await card.getByRole('button', { name: 'Editar alt' }).click();
  await card.getByRole('textbox', { name: 'Alt de Imagen uno' }).fill('Imagen uno editada');
  await card.getByRole('button', { name: 'Guardar' }).click();
  // First hit of the PATCH route compiles it in dev; allow for that cold start.
  await expect(page.getByText('Imagen uno editada')).toBeVisible({ timeout: 20_000 });

  // Delete with confirmation. An assigned medium must be rejected with 409
  // (OB-8), so the delete path is exercised on an unassigned item.
  const unassignedCard = page.locator('li').filter({ hasText: 'Imagen sin asignar' });
  await expect(unassignedCard).toBeVisible();
  await unassignedCard.getByRole('button', { name: 'Eliminar' }).click();
  await unassignedCard.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByText('Imagen sin asignar')).toHaveCount(0);
  await expect(page.getByText('Imagen dos')).toBeVisible();

  // An assigned medium cannot be deleted: the API answers 409 MEDIA_ASSIGNED.
  const assignedCard = page.locator('li').filter({ hasText: 'Imagen uno editada' });
  await assignedCard.getByRole('button', { name: 'Eliminar' }).click();
  await assignedCard.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.locator('p[role="alert"]')).toContainText('asignado');
});

test('home assignments reorder heroes and persist the new order', async ({ page }) => {
  await login(page);
  await page.goto('/admin/home');

  const firstSelect = page.getByLabel('Imagen de escritorio').first();
  await expect(firstSelect).toHaveValue(
    (await prisma.media.findFirst({ where: { alt: 'Imagen uno' } }))?.id ?? '',
  );

  const firstCard = page.locator('li').filter({ hasText: 'Diapositiva 1' });
  await firstCard.getByRole('button', { name: 'Bajar diapositiva 1' }).click();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Home guardado correctamente.')).toBeVisible();

  await page.reload();
  await expect(page.getByLabel('Imagen de escritorio').first()).toHaveValue(
    (await prisma.media.findFirst({ where: { alt: 'Imagen dos' } }))?.id ?? '',
  );
});

test('admin surfaces pass axe 2.2 AA at 375 and 1440', async ({ page }) => {
  await login(page);

  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });

    for (const path of ['/admin', '/admin/media', '/admin/home']) {
      await page.goto(path);
      await expect(page.locator('h1')).toBeVisible();
      await page.addScriptTag({ content: axeSource });
      await expectCleanAxe(page, `${path} at ${width}px`);
    }
  }
});

test('login page passes axe 2.2 AA', async ({ page }) => {
  await page.goto('/admin/login');
  await page.addScriptTag({ content: axeSource });
  await expectCleanAxe(page, '/admin/login');
});

test('gallery buttons have unique accessible names per medium', async ({ page }) => {
  await login(page);
  await page.goto('/admin/media');

  const card = page.locator('li').filter({ hasText: 'Imagen uno' });
  await expect(card.getByRole('button', { name: 'Editar alt de Imagen uno' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Eliminar Imagen uno' })).toBeVisible();

  await card.getByRole('button', { name: 'Editar alt de Imagen uno' }).click();
  await expect(card.getByRole('textbox', { name: 'Alt de Imagen uno' })).toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Guardar alt de Imagen uno' }),
  ).toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Cancelar edición de Imagen uno' }),
  ).toBeVisible();
});

test('gallery uploads an image with alt and lists it', async ({ page }) => {
  await login(page);
  await page.goto('/admin/media');
  // Wait for the initial GET /api/v1/media to settle: a late first page load
  // replaces the optimistic state, so uploading while it is still in flight
  // would make the new card disappear even though the upload succeeded.
  await expect(page.getByText('Cargando medios…')).toBeHidden();

  const uploadedId = randomUUID();
  const uploadedMedia = {
    id: uploadedId,
    url: `https://pub-example.r2.dev/media/${uploadedId}/original.jpg`,
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 12_345,
    checksum: uploadedId.replace(/-/g, ''),
    alt: 'Imagen subida',
    assignment: null,
    assignments: [],
  };

  // The admin runner has no R2 credentials, so the upload route is fulfilled
  // with the contract response; the real route is covered by the integration
  // tests with the in-memory storage adapter.
  await page.route('**/api/v1/media', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: uploadedMedia }),
    });
  });
  await page.route(`**/api/v1/media/${uploadedId}`, async (route) => {
    if (route.request().method() !== 'PATCH') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: uploadedMedia }),
    });
  });

  await page.getByLabel('Alt de la imagen (opcional)').fill('Imagen subida');
  await page
    .locator('input[type="file"]')
    .setInputFiles(join(process.cwd(), 'public/slides/hero-1.jpg'));

  await expect(page.getByText('Imagen subida correctamente.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator('li').filter({ hasText: 'Imagen subida' })).toBeVisible();
});

test('upload does not report success when the alt patch fails', async ({ page }) => {
  await login(page);
  await page.goto('/admin/media');
  // Same initial-load synchronization as the successful upload test: a late
  // GET would clear the error state set by the failed PATCH.
  await expect(page.getByText('Cargando medios…')).toBeHidden();

  const uploadedId = randomUUID();
  const uploadedMedia = {
    id: uploadedId,
    url: `https://pub-example.r2.dev/media/${uploadedId}/original.jpg`,
    mimeType: 'image/jpeg',
    width: 800,
    height: 600,
    bytes: 12_345,
    checksum: uploadedId.replace(/-/g, ''),
    alt: null,
    assignment: null,
    assignments: [],
  };

  await page.route('**/api/v1/media', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: uploadedMedia }),
    });
  });
  await page.route(`**/api/v1/media/${uploadedId}`, async (route) => {
    await route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: false,
        error: { code: 'INVALID_ALT', message: 'The alt text is too long.' },
      }),
    });
  });

  await page.getByLabel('Alt de la imagen (opcional)').fill('Imagen subida');
  await page
    .locator('input[type="file"]')
    .setInputFiles(join(process.cwd(), 'public/slides/hero-1.jpg'));

  await expect(page.locator('p[role="alert"]')).toContainText(
    'El texto alternativo no es válido.',
  );
  await expect(page.getByText('Imagen subida correctamente.')).toHaveCount(0);
});

test('home replaces the hero and the logo and persists the assignments', async ({ page }) => {
  await login(page);
  await page.goto('/admin/home');

  const logo = await prisma.media.findFirst({ where: { alt: null } });
  const unassigned = await prisma.media.findFirst({ where: { alt: 'Imagen sin asignar' } });
  expect(logo).not.toBeNull();
  expect(unassigned).not.toBeNull();

  await page.getByLabel('Imagen de escritorio').first().selectOption(logo?.id ?? '');
  await page.getByLabel('Logo (header y footer)').selectOption(unassigned?.id ?? '');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Home guardado correctamente.')).toBeVisible();

  const heroDesktop = await prisma.mediaAssignment.findFirst({
    where: { slot: 'HERO_DESKTOP', position: 1 },
  });
  const logoAssignment = await prisma.mediaAssignment.findFirst({
    where: { slot: 'LOGO' },
  });
  expect(heroDesktop?.mediaId).toBe(logo?.id);
  expect(logoAssignment?.mediaId).toBe(unassigned?.id);

  await page.reload();
  await expect(page.getByLabel('Imagen de escritorio').first()).toHaveValue(logo?.id ?? '');
  await expect(page.getByLabel('Logo (header y footer)')).toHaveValue(unassigned?.id ?? '');
});

test('home manages editorial banners', async ({ page }) => {
  await login(page);
  await page.goto('/admin/home');

  await expect(page.getByRole('heading', { name: 'Banners editoriales' })).toBeVisible();
  await page.getByRole('button', { name: 'Añadir banner' }).click();

  const bannerCard = page.locator('li').filter({ hasText: 'Banner 1' });
  await expect(bannerCard).toBeVisible();

  const unassigned = await prisma.media.findFirst({ where: { alt: 'Imagen sin asignar' } });
  await bannerCard.getByLabel('Imagen del banner').selectOption(unassigned?.id ?? '');
  await bannerCard.getByLabel('Alt del banner (opcional)').fill('Banner de prueba');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Home guardado correctamente.')).toBeVisible();

  const assignment = await prisma.mediaAssignment.findFirst({
    where: { slot: 'EDITORIAL_BANNER' },
  });
  expect(assignment?.mediaId).toBe(unassigned?.id);
  expect(assignment?.position).toBe(1);
  expect(assignment?.alt).toBe('Banner de prueba');
});

test('logout revokes the session and returns to login', async ({ page }) => {
  await login(page);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Resumen' })).toBeVisible();

  await Promise.all([
    page.waitForURL('/admin/login'),
    page.getByRole('button', { name: 'Cerrar sesión' }).click(),
  ]);
  await expect(page.getByRole('heading', { name: 'Acceso admin' })).toBeVisible();

  const sessions = await prisma.adminSession.findMany();
  expect(sessions.length).toBeGreaterThan(0);
  expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);

  const response = await page.request.get('/api/v1/media');
  expect(response.status()).toBe(401);
});
