import { expect, test, type Locator } from '@playwright/test';

// SSR markup is visible before React hydrates it; wait for the element's fiber so
// keyboard events reach React handlers even on cold dev route compilation.
async function expectHydrated(locator: Locator): Promise<void> {
  await expect
    .poll(() =>
      locator.evaluate((el) => Object.keys(el).some((key) => key.startsWith('__reactFiber$'))),
    )
    .toBe(true);
}

test.describe('Catalogo PLP (F1/F2)', () => {
  test('renders catalog page with main landmark and without sort/count copy', async ({ page }) => {
    await page.goto('/catalogo');
    await expect(page.locator('main#main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'TODOS NUESTROS PRODUCTOS' })).toBeVisible();
    await expect(page.getByLabel('Ordenar productos')).toHaveCount(0);
    await expect(page.locator('header').getByText(/\b\d+\s+productos?\b/i)).toHaveCount(0);
  });

  test('sort updates URL and preserves route on non-catalog PLP', async ({ page }) => {
    await page.goto('/piel');
    await expect(page.getByLabel('Ordenar productos')).toBeVisible();
    await page.getByLabel('Ordenar productos').selectOption('price_asc');
    await expect(page).toHaveURL(/\/piel\?sort=price_asc/);
    await expect(page.getByRole('heading', { level: 1, name: 'Piel' })).toBeVisible();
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

    const clearAllLink = page.getByRole('link', { name: 'Limpiar todo' });

    await usageCheckbox.click();
    await expect(page).toHaveURL((url) => url.searchParams.getAll('usage').includes(usageValue!));
    await expect(usageCheckbox).toBeChecked();
    await expect(clearAllLink).toBeVisible();

    await usageCheckbox.click();
    await expect(page).toHaveURL((url) => !url.searchParams.has('usage'));
    await expect(usageCheckbox).not.toBeChecked();
    await expect(clearAllLink).not.toBeVisible();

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

  test('desktop filters compose rapid checkbox clicks without dropping earlier selections', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    const usageCheckbox = railForm.locator('input[name="usage"][type="checkbox"]').first();
    const skinCheckbox = railForm.locator('input[name="skin"][type="checkbox"]').first();
    const usageValue = await usageCheckbox.getAttribute('value');
    const skinValue = await skinCheckbox.getAttribute('value');
    expect(usageValue).toBeTruthy();
    expect(skinValue).toBeTruthy();

    // Toggle two different filter groups back-to-back without waiting in between.
    await usageCheckbox.click();
    await skinCheckbox.click();

    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.getAll('usage').includes(usageValue!) &&
        url.searchParams.getAll('skin').includes(skinValue!),
    );
    await expect(usageCheckbox).toBeChecked();
    await expect(skinCheckbox).toBeChecked();
  });

  test('Back during rapid filter clicks syncs checkboxes even when landing on an intermediate pushed query', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    const usageCheckbox = railForm.locator('input[name="usage"][type="checkbox"]').first();
    const skinCheckbox = railForm.locator('input[name="skin"][type="checkbox"]').first();
    const usageValue = await usageCheckbox.getAttribute('value');
    const skinValue = await skinCheckbox.getAttribute('value');
    expect(usageValue).toBeTruthy();
    expect(skinValue).toBeTruthy();

    // H0 has both filters; H1 (current before the burst) only has `usage`.
    await page.goto(`/catalogo?usage=${usageValue}&skin=${skinValue}`);
    await page.goto(`/catalogo?usage=${usageValue}`);
    await expect(usageCheckbox).toBeChecked();
    await expect(skinCheckbox).not.toBeChecked();

    // Hold client RSC fetches so the burst cannot commit history entries before Back.
    let releaseNavigations!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseNavigations = resolve;
    });
    await page.route(
      (url) => url.pathname === '/catalogo',
      async (route) => {
        const request = route.request();
        const isRscFetch =
          request.headers()['rsc'] === '1' || new URL(request.url()).searchParams.has('_rsc');
        if (isRscFetch) {
          await gate;
        }
        await route.continue();
      },
    );

    try {
      // Push #1 targets H0's exact query; push #2 removes `usage`. Neither commits yet.
      await skinCheckbox.click();
      await usageCheckbox.click();
      await expect(usageCheckbox).not.toBeChecked();
      await expect(skinCheckbox).toBeChecked();

      await page.evaluate(() => window.history.back());
      await page.waitForURL(
        (url) =>
          url.searchParams.getAll('usage').includes(usageValue!) &&
          url.searchParams.getAll('skin').includes(skinValue!),
      );
    } finally {
      releaseNavigations();
    }

    // Wait for Back's server render (2 filter chips + "Limpiar todo" = 3 links).
    await expect(page.locator('[aria-label="Filtros activos"] a')).toHaveCount(3);
    await expect(usageCheckbox).toBeChecked();
    await expect(skinCheckbox).toBeChecked();
    await expect
      .poll(async () => `${await usageCheckbox.isChecked()}:${await skinCheckbox.isChecked()}`)
      .toBe('true:true');
  });

  test('desktop price slider applies on keyboard commit and only after pointer drag release', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    const minRange = railForm.getByRole('slider', { name: 'Precio mínimo' });
    const maxRange = railForm.getByRole('slider', { name: 'Precio máximo' });
    await expect(minRange).toBeVisible();
    await expect(maxRange).toBeVisible();

    const minAttr = Number(await minRange.getAttribute('min'));
    const maxAttr = Number(await maxRange.getAttribute('max'));
    const stepAttr = Number(await minRange.getAttribute('step'));
    const expectedMinCents = String((minAttr + stepAttr) * 100);

    // Keyboard interaction commits after a short keyup debounce.
    await minRange.scrollIntoViewIfNeeded();
    await expectHydrated(minRange);
    await minRange.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL(
      (url) => url.searchParams.get('minPriceCents') === expectedMinCents,
      { timeout: 20_000 },
    );

    // Drag the max thumb left: UI updates locally, URL only changes on release.
    await maxRange.scrollIntoViewIfNeeded();
    const initialMaxValue = Number(await maxRange.inputValue());
    const initialMaxLabel = await maxRange.getAttribute('aria-valuetext');
    const box = await maxRange.boundingBox();
    expect(box).not.toBeNull();
    const thumbWidth = 20;
    const ratio = (initialMaxValue - minAttr) / (maxAttr - minAttr);
    const thumbX = box!.x + thumbWidth / 2 + ratio * (box!.width - thumbWidth);
    const y = box!.y + box!.height / 2;
    const dx = -Math.round(box!.width * 0.2);

    await page.mouse.move(thumbX, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) {
      await page.mouse.move(thumbX + (dx * i) / 8, y);
    }

    await expect
      .poll(async () => maxRange.getAttribute('aria-valuetext'))
      .not.toBe(initialMaxLabel);
    expect(new URL(page.url()).searchParams.get('maxPriceCents')).toBeNull();

    await page.mouse.up();
    await expect(page).toHaveURL(
      (url) => {
        const min = url.searchParams.get('minPriceCents');
        const max = url.searchParams.get('maxPriceCents');
        return (
          min !== null &&
          max !== null &&
          Number(max) < initialMaxValue * 100 - 100_000 &&
          Number(max) >= Number(min) + 100_000
        );
      },
      { timeout: 20_000 },
    );

    // External chip removal restores both handles to their base bounds.
    const priceChip = page.locator('[aria-label="Filtros activos"] a').filter({ hasText: 'Precio' });
    await expect(priceChip).toBeVisible();
    await priceChip.click();
    await expect(page).toHaveURL(
      (url) => !url.searchParams.has('minPriceCents') && !url.searchParams.has('maxPriceCents'),
      { timeout: 20_000 },
    );
    const baseMin = await minRange.getAttribute('min');
    await expect.poll(async () => minRange.inputValue(), { timeout: 15_000 }).toBe(baseMin);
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

  test('mobile filter sheet price slider applies via keyboard while staying open', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/catalogo');

    await page.getByRole('button', { name: /^Filtros/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const minRange = dialog.getByRole('slider', { name: 'Precio mínimo' });
    const maxRange = dialog.getByRole('slider', { name: 'Precio máximo' });
    await expect(minRange).toBeVisible();
    await expect(maxRange).toBeVisible();

    await expectHydrated(maxRange);
    await maxRange.focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await expect(page).toHaveURL((url) => url.searchParams.has('maxPriceCents'), { timeout: 20_000 });
    await expect(dialog).toBeVisible();
  });

  test('desktop price slider on /buscar preserves q and sort params', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/buscar?q=crema&sort=price_asc');

    const railForm = page.locator('aside form');
    const maxRange = railForm.getByRole('slider', { name: 'Precio máximo' });
    await expect(maxRange).toBeVisible();
    await maxRange.scrollIntoViewIfNeeded();
    await expectHydrated(maxRange);
    await maxRange.focus();
    await page.keyboard.press('ArrowLeft');

    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/buscar' &&
        url.searchParams.get('q') === 'crema' &&
        url.searchParams.get('sort') === 'price_asc' &&
        url.searchParams.has('maxPriceCents'),
      { timeout: 20_000 },
    );
  });

  test('desktop slider keyboard nudge followed by immediate checkbox change keeps both filters', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/catalogo');

    const railForm = page.locator('aside form');
    const minRange = railForm.getByRole('slider', { name: 'Precio mínimo' });
    await minRange.scrollIntoViewIfNeeded();
    const minAttr = Number(await minRange.getAttribute('min'));
    const stepAttr = Number(await minRange.getAttribute('step'));
    const expectedMinCents = String((minAttr + stepAttr) * 100);

    await expectHydrated(minRange);
    await minRange.focus();
    await page.keyboard.press('ArrowRight');
    // Apply another filter while the slider's keyboard debounce is still pending.
    await railForm.locator('input[name="usage"]').first().click();

    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get('minPriceCents') === expectedMinCents &&
        (url.searchParams.get('usage') ?? '') !== '',
      { timeout: 20_000 },
    );
    // Allow past the debounce window and in-flight navigations: no extra push reverts it.
    await page.waitForTimeout(1_500);
    expect(
      new URL(page.url()).searchParams.get('minPriceCents'),
    ).toBe(expectedMinCents);
    expect(new URL(page.url()).searchParams.get('usage')).not.toBeNull();
    await expect(railForm.locator('input[name="usage"]').first()).toBeChecked();
  });

  test('@touch mobile price track tap applies while vertical swipe on track does not filter', async ({
    page,
  }) => {
    await page.goto('/catalogo');
    await page.getByRole('button', { name: /^Filtros/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const minRange = dialog.getByRole('slider', { name: 'Precio mínimo' });
    const maxRange = dialog.getByRole('slider', { name: 'Precio máximo' });
    const trackHit = dialog.locator('.price-range__track-hit');
    await trackHit.scrollIntoViewIfNeeded();

    const minStart = await minRange.inputValue();
    const maxStart = await maxRange.inputValue();
    const box = await trackHit.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width * 0.5;
    const startY = box!.y + box!.height / 2;

    // Real browser touch swipe upward starting on the track (page/list scroll gesture).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY }],
    });
    for (let i = 1; i <= 6; i += 1) {
      await page.waitForTimeout(30);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: startX, y: startY - i * 14 }],
      });
    }
    await page.waitForTimeout(100);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);

    const afterSwipeUrl = new URL(page.url());
    expect(afterSwipeUrl.searchParams.has('minPriceCents')).toBe(false);
    expect(afterSwipeUrl.searchParams.has('maxPriceCents')).toBe(false);
    expect(await minRange.inputValue()).toBe(minStart);
    expect(await maxRange.inputValue()).toBe(maxStart);
    await expect(dialog).toBeVisible();

    // A simple tap on the track moves the nearest handle and applies on release.
    const tapBox = await trackHit.boundingBox();
    expect(tapBox).not.toBeNull();
    await page.touchscreen.tap(tapBox!.x + tapBox!.width * 0.2, tapBox!.y + tapBox!.height / 2);
    await expect(page).toHaveURL((url) => url.searchParams.has('minPriceCents'), {
      timeout: 20_000,
    });
    await expect(dialog).toBeVisible();
  });

  test('catalog title microinteraction keeps accessible name, reacts on hover and respects reduced motion', async ({ page }) => {
    await page.goto('/catalogo');
    const heading = page.getByRole('heading', { level: 1, name: 'TODOS NUESTROS PRODUCTOS' });
    await expect(heading).toBeVisible();
    await expect(heading).toHaveClass(/catalog-title/);
    await expect(heading.locator('.catalog-title__word')).toHaveCount(3);

    // Hover tints the text to brand green (#1B5D4A) once transitions settle.
    await heading.hover();
    await expect
      .poll(async () => heading.evaluate((el) => getComputedStyle(el).color))
      .toBe('rgb(27, 93, 74)');

    // Other routes sharing CatalogShell keep the plain heading.
    await page.goto('/piel');
    const pielHeading = page.getByRole('heading', { level: 1, name: 'Piel' });
    await expect(pielHeading).toBeVisible();
    await expect(pielHeading).not.toHaveClass(/catalog-title/);

    // Reduced motion disables animations while keeping text and underline visible.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/catalogo');
    await heading.hover();
    const wordMotion = await heading.evaluate((el) => {
      const word = el.querySelector('.catalog-title__word');
      const wordStyle = word ? getComputedStyle(word) : null;
      const afterStyle = getComputedStyle(el, '::after');
      return {
        wordAnimation: wordStyle?.animationName,
        wordOpacity: wordStyle?.opacity,
        afterAnimation: afterStyle.animationName,
        afterTransform: afterStyle.transform,
        hoverTransform: getComputedStyle(el).transform,
      };
    });
    expect(wordMotion.wordAnimation).toBe('none');
    expect(wordMotion.wordOpacity).toBe('1');
    expect(wordMotion.afterAnimation).toBe('none');
    expect(wordMotion.afterTransform).toContain('matrix(1,');
    expect(wordMotion.hoverTransform).toBe('none');
  });
});
