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

  test('desktop filters apply automatically on checkbox selection without Apply buttons', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    await expect(railForm).toBeVisible();
    await expect(railForm.getByRole('button')).toHaveCount(0);

    const usageCheckbox = railForm.locator('input[name="usage"][type="checkbox"]').first();
    const usageValue = await usageCheckbox.getAttribute('value');
    expect(usageValue).toBeTruthy();

    await usageCheckbox.click();
    await expect(page).toHaveURL((url) => url.searchParams.getAll('usage').includes(usageValue!));
    await expect(usageCheckbox).toBeChecked();

    await usageCheckbox.click();
    await expect(page).toHaveURL((url) => !url.searchParams.has('usage'));
    await expect(usageCheckbox).not.toBeChecked();

    // Removing filters from chips ("Limpiar todo") also syncs the checkboxes.
    const availableCheckbox = railForm.locator('input[name="available"]');
    await availableCheckbox.click();
    await expect(page).toHaveURL((url) => url.searchParams.get('available') === 'true');
    await expect(availableCheckbox).toBeChecked();

    await page.getByRole('link', { name: 'Limpiar todo' }).click();
    await expect(page).toHaveURL((url) => url.searchParams.toString() === '');
    await expect(availableCheckbox).not.toBeChecked();

    // Browser Back syncs even the checkbox that still holds focus.
    await availableCheckbox.click();
    await expect(page).toHaveURL((url) => url.searchParams.get('available') === 'true');
    await expect(availableCheckbox).toBeFocused();
    await page.goBack();
    await expect(page).toHaveURL((url) => !url.searchParams.has('available'));
    await expect(availableCheckbox).not.toBeChecked();
  });

  test('desktop price filter applies on Enter and on blur without Apply buttons', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    const minPrice = railForm.locator('input[name="minPricePesos"]');
    await minPrice.fill('20000');
    await minPrice.press('Enter');
    await expect(page).toHaveURL((url) => url.searchParams.get('minPriceCents') === '2000000');

    const maxPrice = railForm.locator('input[name="maxPricePesos"]');
    await maxPrice.fill('150000');
    await expect(page).toHaveURL((url) => url.searchParams.get('maxPriceCents') === null);
    await maxPrice.blur();
    await expect(page).toHaveURL((url) => url.searchParams.get('maxPriceCents') === '15000000');
  });

  test('mobile filter sheet auto-applies checkbox changes while staying open and has no Apply button', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/catalogo');

    await page.getByRole('button', { name: /^Filtros/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Aplicar/i })).toHaveCount(0);
    await expect(dialog.locator('button[type="submit"]')).toHaveCount(0);

    const availableCheckbox = dialog.locator('input[name="available"]');
    await availableCheckbox.click();
    await expect(page).toHaveURL((url) => url.searchParams.get('available') === 'true');
    await expect(dialog).toBeVisible();
    await expect(availableCheckbox).toBeChecked();

    await page.getByRole('button', { name: 'Cerrar filtros' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL((url) => url.searchParams.get('available') === 'true');
  });
});
