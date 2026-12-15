import { expect, test } from '@playwright/test';

test.describe('Home promo bar', () => {
  test('HOME-E2E-57: promo bar sits above the fixed header at every width', async ({ page }) => {
    for (const width of [320, 375, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');

      const bar = page.getByRole('region', { name: 'Anuncio' });
      await expect(bar).toBeVisible();
      await expect(bar).toContainText('Coordina tu pago por WhatsApp');
      await expect(bar).toContainText('Envíos a toda Colombia');

      const geometry = await page.evaluate(() => {
        const promo = document.querySelector('[aria-label="Anuncio"]');
        const text = document.querySelector('[data-promo-text]');
        const header = document.querySelector('header');
        const hero = document.querySelector('section.hero');
        const chrome = document.querySelector('.home-stage__chrome');
        return {
          bar: promo instanceof HTMLElement ? promo.getBoundingClientRect() : null,
          text: text instanceof HTMLElement ? text.getBoundingClientRect() : null,
          headerTop: header instanceof HTMLElement ? header.getBoundingClientRect().top : -1,
          heroTop: hero instanceof HTMLElement ? hero.getBoundingClientRect().top : -1,
          chromeBottom: chrome instanceof HTMLElement ? chrome.getBoundingClientRect().bottom : -1,
        };
      });

      expect(geometry.bar).not.toBeNull();
      expect(geometry.text).not.toBeNull();
      // The copy must stay inside the green bar (no clipping, no bleed).
      expect(geometry.text!.top).toBeGreaterThanOrEqual(geometry.bar!.top - 0.5);
      expect(geometry.text!.bottom).toBeLessThanOrEqual(geometry.bar!.bottom + 0.5);
      // The bar must never overlap the header.
      expect(geometry.bar!.bottom).toBeLessThanOrEqual(geometry.headerTop + 1);
      // The hero must start exactly below the reserved chrome (header included).
      expect(geometry.heroTop).toBeCloseTo(geometry.chromeBottom, 0);
    }
  });
});
