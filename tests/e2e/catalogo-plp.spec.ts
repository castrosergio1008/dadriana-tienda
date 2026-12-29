import { expect, test } from '@playwright/test';

test.describe('Catalogo PLP (F1/F2)', () => {
  test('renders catalog page with main landmark and sort control', async ({ page }) => {
    await page.goto('/catalogo');
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'TODOS NUESTROS PRODUCTOS' })).toBeVisible();
    await expect(page.getByLabel('Ordenar productos')).toBeVisible();
  });

  test('sort updates URL and preserves route', async ({ page }) => {
    await page.goto('/catalogo');
    await page.getByLabel('Ordenar productos').selectOption('price_asc');
    await expect(page).toHaveURL(/\/catalogo\?sort=price_asc/);
    await expect(page.getByRole('heading', { level: 1, name: 'TODOS NUESTROS PRODUCTOS' })).toBeVisible();
  });

  test('search route shows query in title and noindex-safe empty state', async ({ page }) => {
    await page.goto('/buscar?q=zzzz-no-match-xyz');
    await expect(page.getByRole('heading', { level: 1, name: /Resultados para/ })).toBeVisible();
    await expect(page.getByText('No encontramos productos para mostrar')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Limpiar filtros' })).toBeVisible();
  });

  test('mobile filter sheet opens and closes with focus return', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/catalogo');
    const trigger = page.getByRole('button', { name: /Filtros/ });
    await expect(trigger).toBeVisible();
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Filtros' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });
});
