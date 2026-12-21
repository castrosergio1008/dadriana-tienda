import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

declare global {
  interface Window {
    axe?: {
      run: (
        context: unknown,
        options: unknown,
      ) => Promise<{
        violations: Array<{ id: string; impact?: string; nodes: unknown[] }>;
      }>;
    };
  }
}

const axeSource = readFileSync(
  join(process.cwd(), 'node_modules/axe-core/axe.min.js'),
  'utf8',
);

type AxeViolation = { id: string; impact?: string; nodes: number };

async function runAxeAudit(page: Page): Promise<{ violations: AxeViolation[]; targeted: string[] }> {
  return page.evaluate(async () => {
    if (!window.axe) throw new Error('axe-core was not injected');
    const result = await window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    const targetedResult = await window.axe.run(document, {
      runOnly: {
        type: 'rule',
        values: ['aria-hidden-focus', 'button-name', 'aria-allowed-attr'],
      },
    });
    return {
      violations: result.violations.map((violation) => ({
        id: violation.id,
        impact: violation.impact,
        nodes: violation.nodes.length,
      })),
      targeted: targetedResult.violations.map((violation) => violation.id),
    };
  });
}

function expectCleanAxe(
  audit: { violations: AxeViolation[]; targeted: string[] },
  state: 'closed' | 'open',
  width: number,
): void {
  const advisory = audit.violations.filter(
    (violation) => violation.impact !== 'critical' && violation.impact !== 'serious',
  );
  if (advisory.length > 0) {
    console.warn(`[axe:${width}px:${state}] non-blocking findings: ${JSON.stringify(advisory)}`);
  }
  expect(
    audit.violations.filter(
      (violation) => violation.impact === 'critical' || violation.impact === 'serious',
    ),
    `${width}px ${state}`,
  ).toEqual([]);
  expect(audit.targeted, `${width}px ${state} targeted rules`).toEqual([]);
}

async function openHeaderSearch(page: Page): Promise<void> {
  await expect(page.locator('form[role="search"]')).toHaveAttribute('data-search-ready', 'true');
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
}

const stubs = [
  { path: '/piel', heading: 'Piel', empty: 'Catálogo pendiente de publicar.' },
  { path: '/cabello', heading: 'Cabello', empty: 'Catálogo pendiente de publicar.' },
  { path: '/marcas', heading: 'Marcas', empty: 'Catálogo pendiente de publicar.' },
  { path: '/tiendas', heading: 'Tiendas', empty: 'Sin tiendas publicadas todavía.' },
  {
    path: '/buscar',
    heading: 'Buscar',
    empty: 'La búsqueda estará disponible cuando se publique el catálogo.',
  },
  // DD-CAT-02: `/productos/[slug]` is no longer a stub. It is a DB-backed
  // dynamic sheet (404 for unknown slugs) covered by the DB-backed admin E2E
  // runner; this suite is intentionally DB-free, so it does not exercise it.
];

test.describe('Home smoke (DB-free)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('skip link is the first focusable element and focuses main @smoke', async ({ page }) => {
    await page.keyboard.press('Tab');
    const focused = page.locator(':focus');
    await expect(focused).toHaveAttribute('href', '#main');
    await expect(focused).toHaveText('Saltar al contenido');

    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });

  test('renders one header, one main, one footer and a single H1 @smoke', async ({ page }) => {
    await expect(page.locator('header')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Principal' })).toHaveCount(1);
    await expect(page.locator('main')).toHaveCount(1);
    await expect(page.locator('footer')).toHaveCount(1);
    await expect(page.locator('h1')).toHaveCount(1);
    expect(await page.locator('h2').count()).toBeGreaterThan(0);
  });

  test('hero below the header keeps one H1, one CTA and four local slides @smoke', async ({
    page,
  }) => {
    const hero = page.locator('section[aria-labelledby="hero-title"]');
    await expect(hero).toHaveCount(1);
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(hero.getByRole('link')).toHaveCount(1);
    await expect(hero.locator('img')).toHaveCount(4);

    const sources = await hero.locator('img').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('src') ?? ''),
    );
    for (const source of sources) {
      const url = new URL(source, 'http://localhost');
      expect(url.pathname).toBe('/_next/image');
      expect(url.searchParams.get('url')).toMatch(/^\/slides\/hero-[1-4]\.jpg$/);
    }

    await expect(
      page.locator('video, [autoplay], [aria-roledescription="carousel"]'),
    ).toHaveCount(0);
    await expect(hero.getByRole('heading', { level: 1 })).toHaveText(
      'Tu belleza, nuestra inspiración.',
    );
    await expect(
      hero.getByRole('link', { name: 'Explorar catálogo completo' }),
    ).toHaveAttribute('href', '#categories-title');
  });

  test('hides both curated sections without data @smoke', async ({ page }) => {
    await expect(
      page.getByRole('heading', { name: 'Más vendidos' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'Más referenciados' }),
    ).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ver producto' })).toHaveCount(0);
  });

  test('store CTA is always visible and points to /tiendas @smoke', async ({ page }) => {
    await expect(page.getByRole('link', { name: 'Encuentra tu tienda' })).toHaveAttribute(
      'href',
      '/tiendas',
    );
    await expect(page.getByText('Sin tiendas publicadas todavía')).toHaveCount(0);
  });

  test('omits WhatsApp without a configured number @smoke', async ({ page }) => {
    await expect(page.locator('a[href^="https://wa.me/"]')).toHaveCount(0);
  });

  test('HOME-E2E-53: approved social profiles render in the footer and the community section @smoke', async ({
    page,
  }) => {
    const instagram = 'https://www.instagram.com/d_adriana_tienda';
    const facebook = 'https://www.facebook.com/dadrianatienda';

    const community = page.locator('section[aria-labelledby="social-title"]');
    await expect(community).toHaveCount(1);
    await expect(
      community.getByRole('heading', { name: 'Nuestra comunidad en redes' }),
    ).toBeVisible();

    const communityLinks = community.getByRole('link');
    await expect(communityLinks).toHaveCount(2);
    await expect(communityLinks.nth(0)).toHaveAttribute('href', instagram);
    await expect(communityLinks.nth(1)).toHaveAttribute('href', facebook);
    await expect(community.getByText('@d_adriana_tienda')).toBeVisible();
    await expect(community.getByText("D'Adriana Tienda")).toBeVisible();
    // The visible handle stays decorative; the link name carries it plus the
    // "new tab" warning.
    await expect(
      community.getByRole('link', {
        name: 'Seguir en Instagram (se abre en una pestaña nueva)',
      }),
    ).toHaveCount(1);
    await expect(
      community.getByRole('link', {
        name: 'Seguir en Facebook (se abre en una pestaña nueva)',
      }),
    ).toHaveCount(1);

    const footerLinks = page.locator('footer a[target="_blank"]');
    await expect(footerLinks).toHaveCount(2);
    await expect(footerLinks.nth(0)).toHaveAttribute('href', instagram);
    await expect(footerLinks.nth(1)).toHaveAttribute('href', facebook);

    for (const link of [communityLinks.nth(0), communityLinks.nth(1)]) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    // Share-sheet tracking parameters are stripped before rendering.
    await expect(page.locator('a[href*="fqnt="]')).toHaveCount(0);
  });

  test('renders no analytics, construction notice or external runtime resources @smoke', async ({
    page,
  }) => {
    const html = (await page.content()).toLowerCase();
    for (const needle of [
      'googletagmanager',
      'google-analytics',
      'googletag',
      'onetrust',
      'página en construcción',
      'fonts.googleapis.com',
      'fonts.gstatic.com',
      'nihlo.com.co',
      'cdn.shopify.com',
    ]) {
      expect(html).not.toContain(needle);
    }
    await expect(page.locator('script[src^="http"], link[href^="http"]')).toHaveCount(0);

    // DD-HOME-22 §7.2: self-hosted Poppins must not add external hints.
    const hints = await page
      .locator('link[rel~="preconnect"], link[rel~="dns-prefetch"]')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('href') ?? ''));
    expect(hints).toEqual([]);
  });

  for (const width of [375, 768, 1440]) {
    test.describe(`axe 2.2 AA at ${width}px`, () => {
      test.use({ viewport: { width, height: width === 375 ? 812 : 1024 } });

      test('has no critical or serious axe 2.2 AA violations @a11y', async ({ page }) => {
        await page.addScriptTag({ content: axeSource });

        // Moderate/minor findings are recorded as non-blocking warnings;
        // only critical/serious violations fail the release gate.
        expectCleanAxe(await runAxeAudit(page), 'closed', width);

        // DD-HOME-25 §7.2: run the same audit with the search panel revealed.
        await openHeaderSearch(page);
        expectCleanAxe(await runAxeAudit(page), 'open', width);
      });
    });
  }

  test('approved stub routes return 200 with honest empty states @smoke', async ({ page }) => {
    for (const stub of stubs) {
      const response = await page.goto(stub.path);
      expect(response?.status()).toBe(200);
      await expect(page.locator('h1')).toHaveText(stub.heading);
      await expect(page.getByText(stub.empty)).toBeVisible();
    }
  });
});

test.describe('Home smoke — response headers', () => {
  test('serves noindex,nofollow and omits X-Powered-By @smoke', async ({ page }) => {
    const response = await page.request.get('/');

    expect(response.status()).toBe(200);
    expect(response.headers()['x-robots-tag']).toBe('noindex, nofollow');
    expect(response.headers()['x-powered-by']).toBeUndefined();

    // C-HOME-01: report-only is the only CSP mode allowed until a no-PII
    // reporting endpoint is designed and signed off by sentinel + infra.
    const reportOnly = response.headers()['content-security-policy-report-only'];
    expect(reportOnly).toBeDefined();
    for (const directive of [
      "default-src 'self'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      'upgrade-insecure-requests',
    ]) {
      expect(reportOnly).toContain(directive);
    }
    expect(reportOnly).not.toContain('report-uri');
    expect(response.headers()['content-security-policy']).toBeUndefined();
  });
});

test.describe('Home smoke — reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('disables transitions, animations and smooth scrolling @smoke', async ({ page }) => {
    await page.goto('/');
    const styles = await page.evaluate(() => {
      const link = document.querySelector('main a');
      if (!link) throw new Error('hero CTA not found');
      const computed = getComputedStyle(link);
      return {
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
        transitionDuration: computed.transitionDuration,
        animationName: computed.animationName,
      };
    });

    expect(styles.scrollBehavior).toBe('auto');
    expect(styles.transitionDuration).toBe('0s');
    expect(styles.animationName).toBe('none');
  });
});

test.describe('Home smoke — mobile navigation', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('native details opens by keyboard and keeps the focus visible @smoke', async ({ page }) => {
    await page.goto('/');
    const details = page.locator('nav[aria-label="Principal"] details');
    const summary = details.locator('summary');

    await expect(details).not.toHaveAttribute('open', '');
    await summary.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(summary).toBeFocused();

    const outline = await summary.evaluate((element) => {
      const computed = getComputedStyle(element);
      return {
        style: computed.outlineStyle,
        width: computed.outlineWidth,
        color: computed.outlineColor,
      };
    });
    expect(outline.style).not.toBe('none');
    expect(outline.width).toBe('2px');
    // DD-HOME-21.3: the chrome is a light surface, so the ink ring applies.
    expect(outline.color).toBe('rgb(18, 63, 51)');

    await page.keyboard.press('Enter');
    await expect(details).toHaveAttribute('open', '');
    await page.keyboard.press('Space');
    await expect(details).not.toHaveAttribute('open', '');
  });
});

test.describe('Home smoke — focus tokens on light controls', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  // Reviewer B1 / WCAG 2.2 SC 1.4.11: champagne stays on dark surfaces only.
  test('cream search and mobile menu controls use the ink focus ring @smoke', async ({ page }) => {
    await page.goto('/');

    const summary = page.locator('nav[aria-label="Principal"] details summary');
    const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
    const searchbox = page.getByRole('searchbox', { name: '¿Qué estás buscando?' });

    // The summary precedes the form in the DOM, so Tab lands on the magnifier.
    await summary.focus();
    await page.keyboard.press('Tab');
    await expect(magnifier).toBeFocused();
    await expect(magnifier).toHaveCSS('outline-color', 'rgb(18, 63, 51)');
    await expect(magnifier).toHaveCSS('outline-width', '2px');

    // DD-HOME-25 §7.2: revealing the field must keep the same ink ring.
    await magnifier.click();
    await expect(searchbox).toBeFocused();
    await expect(searchbox).toHaveCSS('outline-color', 'rgb(18, 63, 51)');
    await expect(searchbox).toHaveCSS('outline-width', '2px');

    await summary.click();
    await expect(page.locator('nav[aria-label="Principal"] details')).toHaveAttribute('open', '');

    // With the native details open, Tab enters the cream mobile menu list.
    await summary.focus();
    await page.keyboard.press('Tab');
    const menuLink = page.locator('nav[aria-label="Principal"] details ul a').first();
    await expect(menuLink).toBeFocused();
    await expect(menuLink).toHaveCSS('outline-color', 'rgb(18, 63, 51)');
    await expect(menuLink).toHaveCSS('outline-width', '2px');
  });

  test('HOME-E2E-13: approved focus pairs and no gold text on light surfaces @smoke', async ({
    page,
  }) => {
    await page.goto('/');

    const summary = page.locator('nav[aria-label="Principal"] details summary');
    await summary.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(summary).toBeFocused();
    // DD-HOME-21.3: no dark surface remains in the chrome, so champagne no
    // longer applies; the global ink ring is the single source of truth.
    await expect(summary).toHaveCSS('outline-color', 'rgb(18, 63, 51)');

    await page.keyboard.press('Tab');
    const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
    await expect(magnifier).toBeFocused();
    await expect(magnifier).toHaveCSS('outline-color', 'rgb(18, 63, 51)');

    // DD-HOME-25 §7.2: the revealed field is the searchbox under test.
    await magnifier.click();
    const searchbox = page.getByRole('searchbox', { name: '¿Qué estás buscando?' });
    await expect(searchbox).toBeFocused();
    await expect(searchbox).toHaveCSS('outline-color', 'rgb(18, 63, 51)');

    const goldOnLight = await page.evaluate(() => {
      const gold = 'rgb(198, 160, 80)';
      const lightBackgrounds = new Set([
        'rgb(247, 245, 238)',
        'rgb(255, 255, 255)',
        'rgb(238, 244, 241)',
      ]);
      const offenders: string[] = [];

      for (const node of Array.from(document.querySelectorAll('body *'))) {
        if (!(node instanceof HTMLElement)) continue;
        if (getComputedStyle(node).color !== gold) continue;

        const ownsText = Array.from(node.childNodes).some(
          (child) =>
            child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0,
        );
        if (!ownsText) continue;

        let ancestor: HTMLElement | null = node;
        let background = '';
        while (ancestor !== null) {
          // DD-HOME-24: the hero is a light white surface; the exclusion stays
          // to keep this guard scoped to the chrome (§7.2).
          if (
            ancestor.classList.contains('home-stage') ||
            ancestor.classList.contains('home-stage__chrome')
          ) {
            break;
          }
          const candidate = getComputedStyle(ancestor).backgroundColor;
          if (candidate !== 'transparent' && candidate !== 'rgba(0, 0, 0, 0)') {
            background = candidate;
            break;
          }
          ancestor = ancestor.parentElement;
        }
        if (lightBackgrounds.has(background)) {
          offenders.push(node.textContent?.trim() ?? node.tagName);
        }
      }
      return offenders;
    });

    expect(goldOnLight).toEqual([]);

    // Sweep focusable controls in both chrome landmarks.
    // Header is a light surface (ink ring). Footer is a dark surface (champagne
    // ring) per the global focus-visible tokens in app/globals.css.
    await summary.click();
    await expect(page.locator('nav[aria-label="Principal"] details')).toHaveAttribute('open', '');
    // Clicking the menu is an outside click, so the panel closes; reveal it
    // again to include the input and submit in the chrome focus sweep.
    await magnifier.click();
    const chromeControls = page.locator('header a, header summary, header input, header button, footer a');
    const ink = 'rgb(18, 63, 51)';
    const champagne = 'rgb(230, 204, 135)';
    const wrongRings: string[] = [];
    const controlCount = await chromeControls.count();
    expect(controlCount).toBeGreaterThan(0);

    for (let index = 0; index < controlCount; index += 1) {
      const control = chromeControls.nth(index);
      if (!(await control.isVisible())) continue;

      await page.keyboard.press('Tab');
      await control.focus();
      // The chrome controls transition `outline-color` (duration-200), so the
      // used value must be read after the transition settles; reading it on
      // the same frame reports the pre-focus colour.
      await page.waitForTimeout(300);
      const ring = await control.evaluate((element) => {
        const computed = getComputedStyle(element);
        const onDark = element.closest('[data-surface="dark"]') !== null;
        return { color: computed.outlineColor, width: computed.outlineWidth, onDark };
      });
      const label =
        ((await control.textContent()) ?? '').trim() ||
        (await control.getAttribute('name')) ||
        `control-${index}`;

      const expectedColor = ring.onDark ? champagne : ink;
      if (ring.color !== expectedColor || ring.width !== '2px') {
        wrongRings.push(`${label}: ${ring.color} / ${ring.width} (expected ${expectedColor})`);
      }
    }

    expect(wrongRings).toEqual([]);
  });
});

// WCAG 2.2 SC 1.4.11: the indicator is measured against the colour that is
// actually painted next to it. Checking outline-color alone is a false
// positive: an ink ring with a 2px offset can land on the green header even
// when the control itself is cream (reviewer B1, reopened).
type FocusSample = {
  label: string;
  outlineColor: string;
  outlineWidth: string;
  outlineOffset: string;
  adjacentColor: string;
};

function parseRgb(value: string): [number, number, number] {
  const match = value.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i);
  if (!match) throw new Error(`Unsupported CSS colour: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const channels = rgb.map((component) => {
    const channel = component / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(outline: string, adjacent: string): number {
  const first = relativeLuminance(parseRgb(outline));
  const second = relativeLuminance(parseRgb(adjacent));
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

async function sampleFocusRing(page: Page, locator: Locator, label: string): Promise<FocusSample> {
  // A Tab first sets keyboard modality so `:focus-visible` also applies to
  // buttons; plain programmatic focus would not paint their indicator.
  await page.keyboard.press('Tab');
  await locator.focus();

  return page.evaluate((focusLabel) => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) throw new Error(`No focused element: ${focusLabel}`);

    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    let adjacent: Element | null = null;

    for (const x of [rect.left - 1, rect.right + 1]) {
      if (x < 0 || x >= window.innerWidth || y < 0 || y >= window.innerHeight) continue;
      const candidate = document.elementFromPoint(x, y);
      if (candidate && candidate !== element && !element.contains(candidate)) {
        adjacent = candidate;
        break;
      }
    }
    if (!adjacent) throw new Error(`No adjacent surface found: ${focusLabel}`);

    let node: HTMLElement | null =
      adjacent instanceof HTMLElement ? adjacent : adjacent.parentElement;
    let adjacentColor = '';
    while (node !== null) {
      const background = getComputedStyle(node).backgroundColor;
      if (background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)') {
        adjacentColor = background;
        break;
      }
      node = node.parentElement;
    }
    if (!adjacentColor) throw new Error(`No adjacent background colour: ${focusLabel}`);

    return {
      label: focusLabel,
      outlineColor: style.outlineColor,
      outlineWidth: style.outlineWidth,
      outlineOffset: style.outlineOffset,
      adjacentColor,
    };
  }, label);
}

test.describe('Home smoke — focus indicator contrast', () => {
  for (const width of [375, 768, 1440]) {
    test(`HOME-E2E-19: focus ring meets 3:1 against its real adjacent surface at ${width}px @smoke`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');

      const summary = page.locator('nav[aria-label="Principal"] details summary');
      const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
      const searchbox = page.getByRole('searchbox', { name: '¿Qué estás buscando?' });
      const submit = page.getByRole('button', { name: 'Enviar búsqueda', exact: true });

      const samples: FocusSample[] = [];
      if (await summary.isVisible()) {
        samples.push(await sampleFocusRing(page, summary, 'Menú summary'));
      } else {
        // The native <details> menu is display:none from md upwards; measure
        // the desktop nav link instead of focusing a hidden element.
        const desktopLink = page.locator('nav[aria-label="Principal"] ul a').first();
        samples.push(await sampleFocusRing(page, desktopLink, 'desktop nav link'));
      }
      samples.push(await sampleFocusRing(page, magnifier, 'Buscar magnifier'));

      // DD-HOME-25 §7.2: the input and its submit must also be measured, but
      // only while the disclosure is open.
      await magnifier.click();
      samples.push(await sampleFocusRing(page, searchbox, 'search input (open)'));
      samples.push(await sampleFocusRing(page, submit, 'Enviar búsqueda button'));

      if (width < 768) {
        await summary.click();
        const menuLink = page.locator('nav[aria-label="Principal"] details ul a').first();
        samples.push(await sampleFocusRing(page, menuLink, 'mobile menu link'));
      }

      for (const sample of samples) {
        expect(Number.parseFloat(sample.outlineWidth), sample.label).toBeGreaterThanOrEqual(2);
        expect(
          contrastRatio(sample.outlineColor, sample.adjacentColor),
          `${sample.label}: ${sample.outlineColor} on ${sample.adjacentColor}`,
        ).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

test.describe('Home smoke — structure, search and copy', () => {
  test('HOME-E2E-02: one H1 and no skipped heading levels @smoke', async ({ page }) => {
    await page.goto('/');

    const levels = await page
      .locator('h1, h2, h3, h4, h5, h6')
      .evaluateAll((elements) => elements.map((element) => Number(element.tagName.slice(1))));

    expect(levels.length).toBeGreaterThan(0);
    expect(levels[0]).toBe(1);
    expect(levels.filter((level) => level === 1)).toEqual([1]);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index] - levels[index - 1], `heading ${index + 1} follows ${index}`).toBeLessThanOrEqual(1);
    }
  });

  test('HOME-E2E-05: search submits a GET to /buscar without XHR @smoke', async ({ page }) => {
    const xhr: string[] = [];
    page.on('request', (request) => {
      // Framework requests are not part of the Home search contract: Next
      // router refreshes and prefetches use fetch() with an _rsc query.
      const url = new URL(request.url());
      if (
        (request.resourceType() === 'xhr' || request.resourceType() === 'fetch') &&
        !url.pathname.startsWith('/_next/') &&
        !url.searchParams.has('_rsc')
      ) {
        xhr.push(`${request.method()} ${request.url()}`);
      }
    });

    await page.goto('/');
    const form = page.getByRole('search');
    await expect(form).toHaveAttribute('method', 'get');
    await expect(form).toHaveAttribute('action', '/buscar');
    // DD-HOME-25 §7.2: the magnifier reveals the field; the panel's own
    // submit still performs a native GET, never an XHR.
    await form.getByRole('button', { name: 'Buscar', exact: true }).click();
    await form.getByRole('searchbox', { name: '¿Qué estás buscando?' }).fill('shampoo');
    await Promise.all([
      page.waitForURL(/\/buscar\?q=shampoo$/),
      form.getByRole('button', { name: 'Enviar búsqueda', exact: true }).click(),
    ]);

    expect(new URL(page.url()).pathname).toBe('/buscar');
    expect(new URL(page.url()).searchParams.get('q')).toBe('shampoo');
    expect(xhr).toEqual([]);
  });

  test('HOME-E2E-17: no efficacy percentages, diagnoses, AI or guaranteed results @smoke', async ({
    page,
  }) => {
    await page.goto('/');
    // Runtime scripts, inline style attributes and utility class lists are
    // excluded: layout/CSS arbitrary values such as the `color-mix(... 12% ...)`
    // shadow token live in class attributes and are code, not copy. Visible
    // text and alt attributes remain covered by the regexes below.
    const html = (await page.content())
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/\sstyle="[^"]*"/gi, '')
      .replace(/\sclass="[^"]*"/gi, '');
    const banned = [
      /\d+(?:[.,]\d+)?\s?%/u,
      /\bdiagn[oó]stic[a-záéíóú]*\b/iu,
      /\binteligencia artificial\b/iu,
      /\bIA\b/u,
      /\bresultados?\s+garantizados?\b/iu,
    ];

    for (const pattern of banned) {
      expect(html.match(pattern), `banned copy matching ${pattern}`).toBeNull();
    }
  });

  test('HOME-E2E-18: legal links stay absent until their routes exist @smoke', async ({ page }) => {
    await page.goto('/');
    // Go-live blocker: legalLinks is intentionally empty in the MVP, but this pass
    // is not an approval. Publish the legal routes and re-check them with
    // forge-sentinel before A2; here we only block invented or dead links.
    const footer = page.locator('footer');
    await expect(footer.getByRole('heading', { name: 'Legales' })).toHaveCount(0);
    await expect(
      footer.getByRole('link', { name: /pol[ií]tica|t[eé]rminos|privacidad/i }),
    ).toHaveCount(0);
  });
});

test.describe('Home smoke — DD-HOME-21 white chrome', () => {
  for (const width of [375, 768, 1440]) {
    test(`HOME-E2E-27: white header and dark footer keep brand contrast at ${width}px @smoke`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 1024 });
      await page.goto('/');

      const chrome = await page.evaluate(() => {
        const header = document.querySelector('header');
        const footer = document.querySelector('footer');
        const wrapper = document.querySelector('.home-stage__chrome');
        if (
          !(header instanceof HTMLElement) ||
          !(footer instanceof HTMLElement) ||
          !(wrapper instanceof HTMLElement)
        ) {
          throw new Error('Chrome landmarks not found');
        }

        const headerStyle = getComputedStyle(header);
        const footerStyle = getComputedStyle(footer);
        const goldTextColours = new Set([
          'rgb(198, 160, 80)',
          'rgb(230, 204, 135)',
          'rgb(179, 143, 68)',
        ]);
        const goldTextInHeader: string[] = [];
        for (const node of [header, ...Array.from(header.querySelectorAll('*'))]) {
          if (!(node instanceof HTMLElement)) continue;
          if (!goldTextColours.has(getComputedStyle(node).color)) continue;
          const ownsText = Array.from(node.childNodes).some(
            (child) =>
              child.nodeType === Node.TEXT_NODE && (child.textContent ?? '').trim().length > 0,
          );
          if (ownsText) goldTextInHeader.push(node.textContent?.trim() ?? node.tagName);
        }

        const headerLinks = Array.from(document.querySelectorAll('header nav a')).map((node) => ({
          label: node.textContent?.trim() ?? '',
          color: getComputedStyle(node).color,
        }));
        const footerLinks = Array.from(document.querySelectorAll('footer a')).map((node) => ({
          label: node.textContent?.trim() ?? '',
          color: getComputedStyle(node).color,
        }));
        const footerHeadings = Array.from(footer.querySelectorAll('h2, h3')).map((node) => {
          const style = getComputedStyle(node);
          return {
            color: style.color,
            decorationColor: style.textDecorationColor,
            decorationLine: style.textDecorationLine,
          };
        });
        const submit = header.querySelector('button[aria-label="Buscar"]');
        const submitStyle = submit === null ? null : getComputedStyle(submit);
        const submitRect = submit?.getBoundingClientRect();

        return {
          headerSurface: header.dataset.surface,
          footerSurface: footer.dataset.surface,
          headerBackground: headerStyle.backgroundColor,
          wrapperBackground: getComputedStyle(wrapper).backgroundColor,
          footerBackground: footerStyle.backgroundColor,
          headerBorder: {
            width: headerStyle.borderBottomWidth,
            color: headerStyle.borderBottomColor,
          },
          footerBorderTop: {
            width: footerStyle.borderTopWidth,
            color: footerStyle.borderTopColor,
          },
          nestedSurfaces: Array.from(header.querySelectorAll('[data-surface]')).map((node) =>
            node.getAttribute('data-surface'),
          ),
          goldTextInHeader,
          headerLinks,
          footerLinks,
          footerHeadings,
          submit:
            submitStyle === null
              ? null
              : {
                  background: submitStyle.backgroundColor,
                  color: submitStyle.color,
                  width: submitRect?.width,
                  height: submitRect?.height,
                },
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });

      expect(chrome.headerSurface).toBe('light');
      expect(chrome.footerSurface).toBe('dark');
      expect(chrome.headerBackground).toBe('rgb(255, 255, 255)');
      expect(chrome.wrapperBackground).toBe('rgb(255, 255, 255)');
      expect(chrome.footerBackground).toBe('rgb(18, 63, 51)');
      expect(chrome.headerBorder).toEqual({ width: '1px', color: 'rgb(238, 244, 241)' });
      expect(chrome.nestedSurfaces.length).toBeGreaterThanOrEqual(1);
      expect(chrome.nestedSurfaces.every((surface) => surface === 'light')).toBe(true);
      expect(chrome.goldTextInHeader).toEqual([]);
      expect(chrome.headerLinks.length).toBeGreaterThan(0);
      for (const link of chrome.headerLinks) {
        expect(link.color, link.label).toBe('rgb(18, 63, 51)');
      }
      expect(chrome.footerLinks.length).toBeGreaterThan(0);
      for (const link of chrome.footerLinks) {
        // Tailwind v4 emits white/90 as `color-mix(in oklab, ...)`; Chromium
        // serializes the used value as oklab, so assert that exact form.
        expect(link.color, link.label).toBe(
          'oklab(0.999994 0.0000455678 0.0000200868 / 0.9)',
        );
      }
      for (const heading of chrome.footerHeadings) {
        expect(heading.color).toBe('rgb(230, 204, 135)');
      }
      expect(chrome.submit).toEqual({
        background: 'rgba(0, 0, 0, 0)',
        color: 'rgb(18, 63, 51)',
        width: 44,
        height: 44,
      });

      const wrapper = page.locator('.home-stage__chrome');
      await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(wrapper).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('header')).toHaveCSS(
        'border-bottom',
        '1px solid rgb(238, 244, 241)',
      );
      await expect(wrapper).toHaveCSS('border-bottom-width', '0px');

      if (width === 375) expect(chrome.overflow).toBeLessThanOrEqual(0);

      await openHeaderSearch(page);
      const openSubmit = await page.evaluate(() => {
        const submit = document.querySelector('header button[aria-label="Enviar búsqueda"]');
        if (!(submit instanceof HTMLElement)) throw new Error('Search submit not found');
        const style = getComputedStyle(submit);
        const rect = submit.getBoundingClientRect();
        return {
          background: style.backgroundColor,
          color: style.color,
          width: rect.width,
          height: rect.height,
        };
      });
      expect(openSubmit).toEqual({
        background: 'rgba(0, 0, 0, 0)',
        color: 'rgb(18, 63, 51)',
        width: 44,
        height: 44,
      });
    });
  }
});

test.describe('Home smoke — DD-HOME-31 typography', () => {
  const routes = ['/', '/piel', '/tiendas'];
  const forbiddenHosts = [
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'nihlo.com.co',
    'cdn.shopify.com',
  ];

  test('HOME-E2E-37: Marcellus and Jost are loaded on every route @smoke', async ({ page }) => {
    const externalRequests: string[] = [];
    const woff2Requests: string[] = [];
    // Read the body when the response arrives: after navigating away the
    // response body is no longer available (Protocol error in Playwright).
    const cssResponses: Array<Promise<string>> = [];

    page.on('request', (request) => {
      const parsed = new URL(request.url());
      if (forbiddenHosts.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`))) {
        externalRequests.push(`${request.method()} ${request.url()}`);
      }
      // Any woff2 request counts, whatever the path: a remote font hosted
      // outside /_next/static/media/ must still be caught.
      if (parsed.pathname.endsWith('.woff2')) {
        woff2Requests.push(request.url());
      }
    });
    page.on('response', (response) => {
      if (response.url().includes('/_next/static/css/')) {
        cssResponses.push(response.text().catch(() => ''));
      }
    });

    const fontFamily = (locator: Locator) =>
      locator.evaluate((element) => getComputedStyle(element).fontFamily);

    for (const route of routes) {
      await page.goto(route);
      await page.evaluate(() => document.fonts.ready);
      // next/font emits one @font-face per weight and the browser loads faces
      // lazily, so a route that never renders a 500 weight (e.g. /piel) would
      // report check() === false even though the face is self-hosted. Load the
      // exact approved weights first so the assertions verify availability.
      await page.evaluate(async () => {
        await Promise.all([
          document.fonts.load('400 16px Marcellus'),
          document.fonts.load('400 16px Jost'),
          document.fonts.load('500 16px Jost'),
          document.fonts.load('600 16px Jost'),
        ]);
        await document.fonts.ready;
      });

      // Scope to real landmarks: Next dev tooling injects its own button in a
      // <nextjs-portal> outside <main>/<header>/<footer>, with a Geist font.
      const button = page.locator('main button, header button, footer button').first();
      // The approved /piel and /tiendas stubs render only <main>, so they have
      // no real button. Probe the same global CSS with a test-only control
      // instead of adding production markup just to satisfy the test.
      const buttonFamily =
        (await button.count()) > 0
          ? await fontFamily(button)
          : await page.evaluate(() => {
              const probe = document.createElement('button');
              probe.type = 'button';
              probe.textContent = 'Jost';
              document.body.append(probe);
              const family = getComputedStyle(probe).fontFamily;
              probe.remove();
              return family;
            });

      const families = {
        body: await fontFamily(page.locator('body')),
        h1: await fontFamily(page.locator('h1').first()),
        button: buttonFamily,
      };
      expect(families.body, `${route} body font-family: ${families.body}`).toMatch(/Jost/i);
      expect(families.h1, `${route} h1 font-family: ${families.h1}`).toMatch(/Marcellus/i);
      expect(families.button, `${route} button font-family: ${families.button}`).toMatch(/Jost/i);

      const loaded = await page.evaluate(() => {
        const weightOf = (selector: string): string | null => {
          const element = document.querySelector(selector);
          return element ? getComputedStyle(element).fontWeight : null;
        };
        return {
          marcellusCheck: document.fonts.check('400 16px Marcellus'),
          jost400Check: document.fonts.check('400 16px Jost'),
          jost500Check: document.fonts.check('500 16px Jost'),
          jost600Check: document.fonts.check('600 16px Jost'),
          marcellusFace: Array.from(document.fonts).some(
            (face) => /Marcellus/i.test(face.family) && face.status === 'loaded',
          ),
          jostFace: Array.from(document.fonts).some(
            (face) => /Jost/i.test(face.family) && face.status === 'loaded',
          ),
          bodyWeight: getComputedStyle(document.body).fontWeight,
          h1Weight: weightOf('h1'),
          h2Weight: weightOf('h2'),
          h3Weights: Array.from(document.querySelectorAll('h3')).map((element) => ({
            family: getComputedStyle(element).fontFamily,
            weight: getComputedStyle(element).fontWeight,
          })),
          // CA-31.3: no element rendered with Marcellus may declare 500/600/700.
          marcellusWeights: Array.from(document.querySelectorAll('*'))
            .filter((element) => /Marcellus/i.test(getComputedStyle(element).fontFamily))
            .map((element) => ({
              tag: element.tagName,
              weight: getComputedStyle(element).fontWeight,
            })),
        };
      });
      expect(loaded.marcellusCheck, `${route} Marcellus document.fonts.check`).toBe(true);
      expect(loaded.jost400Check, `${route} Jost 400 document.fonts.check`).toBe(true);
      expect(loaded.jost500Check, `${route} Jost 500 document.fonts.check`).toBe(true);
      expect(loaded.jost600Check, `${route} Jost 600 document.fonts.check`).toBe(true);
      expect(loaded.marcellusFace, `${route} loaded Marcellus FontFace`).toBe(true);
      expect(loaded.jostFace, `${route} loaded Jost FontFace`).toBe(true);
      expect(loaded.bodyWeight).toBe('400');
      expect(loaded.h1Weight, `${route} h1 weight`).toBe('400');
      if (loaded.h2Weight !== null) {
        expect(loaded.h2Weight, `${route} h2 weight`).toBe('400');
      }
      for (const entry of loaded.marcellusWeights) {
        expect(entry.weight, `${route} ${entry.tag} Marcellus weight`).toBe('400');
      }
      // Product names keep Jost 600 (DD-HOME-31 D-31.2); category h3 use
      // Marcellus 400. Any other family is a regression.
      for (const entry of loaded.h3Weights) {
        if (/Jost/i.test(entry.family)) {
          expect(entry.weight, `${route} h3 Jost weight`).toBe('600');
        } else if (/Marcellus/i.test(entry.family)) {
          expect(entry.weight, `${route} h3 Marcellus weight`).toBe('400');
        } else {
          expect(entry.family, `${route} h3 family`).toMatch(/Jost|Marcellus/i);
        }
      }

      const renderedFonts = await page.evaluate(() =>
        Array.from(
          new Set(
            Array.from(document.querySelectorAll('*')).map(
              (element) => getComputedStyle(element).fontFamily,
            ),
          ),
        ),
      );
      for (const family of renderedFonts) {
        expect(family, `${route} rendered font-family: ${family}`).not.toMatch(/Poppins/i);
      }

      // Licensing decision DD-HOME-22 §4.8: no HelveticaNeue binaries or
      // references are copied from the reference site.
      const html = (await page.content()).toLowerCase();
      expect(html, `${route} must not ship HelveticaNeue`).not.toContain('helveticaneue');
      const domHasHelvetica = await page.evaluate(() =>
        Array.from(document.querySelectorAll('*')).some((element) =>
          Array.from(element.attributes).some(
            (attribute) =>
              /helveticaneue/i.test(attribute.name) || /helveticaneue/i.test(attribute.value),
          ),
        ),
      );
      expect(domHasHelvetica, `${route} must not reference HelveticaNeue`).toBe(false);
    }

    expect(externalRequests, `forbidden font requests: ${externalRequests.join(', ')}`).toEqual([]);
    expect(woff2Requests.length, 'self-hosted woff2 requests').toBeGreaterThan(0);
    const externalWoff2 = woff2Requests.filter(
      (url) => new URL(url).host !== '127.0.0.1:3000',
    );
    expect(externalWoff2, `external woff2 requests: ${externalWoff2.join(', ')}`).toEqual([]);

    // DD-HOME-31 §18.7: the emitted CSS and globals.css must not keep any
    // legacy family reference. Poppins/HelveticaNeue come from DD-HOME-22;
    // Playfair/Inter are the retired pair. The raw pattern matches real font
    // tokens only, so "pointer-events" does not trip it.
    const forbiddenRawPattern =
      /Poppins|HelveticaNeue|Playfair|Inter\s*Fallback|['"]Inter['"]|--font-inter/i;
    const forbiddenDeclarationPattern = /Poppins|HelveticaNeue|Playfair|Inter/i;
    const servedCss = await Promise.all(cssResponses);
    expect(servedCss.length, 'served CSS bodies').toBeGreaterThan(0);
    const appCss = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8');
    for (const [label, bodies] of [
      ['served CSS', servedCss],
      ['app/globals.css', [appCss]],
    ] as const) {
      for (const [index, css] of bodies.entries()) {
        expect(css, `${label} ${index} must not reference legacy fonts`).not.toMatch(
          forbiddenRawPattern,
        );
        const declarations = css.match(/font-family\s*:\s*[^;}]+/gi) ?? [];
        for (const declaration of declarations) {
          expect(declaration, `${label} ${index} font-family declaration`).not.toMatch(
            forbiddenDeclarationPattern,
          );
        }
      }
    }
  });
});

test.describe('Home smoke — DD-HOME-25 search disclosure', () => {
  test('HOME-E2E-45: lupa replaces the green Buscar button and keeps a 44px target @smoke', async ({
    page,
  }) => {
    for (const width of [375, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(page.locator('form[role="search"]')).toHaveAttribute('data-search-ready', 'true');

      const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
      await expect(magnifier).toHaveCount(1);
      await expect(page.locator('header button').filter({ hasText: 'Buscar' })).toHaveCount(0);

      const target = await magnifier.boundingBox();
      expect(target?.width, `${width}px target width`).toBeGreaterThanOrEqual(44);
      expect(target?.height, `${width}px target height`).toBeGreaterThanOrEqual(44);

      const glyph = magnifier.locator('svg');
      await expect(glyph).toHaveAttribute('viewBox', '0 0 49.36 45.44');
      await expect(glyph).toHaveAttribute('stroke', 'currentColor');
      await expect(glyph).toHaveAttribute('fill', 'none');
      const shape = await glyph.evaluate((svg) => ({
        id: svg.getAttribute('id'),
        nestedIds: svg.querySelectorAll('[id]').length,
        styleTags: svg.querySelectorAll('style').length,
        titles: svg.querySelectorAll('title').length,
        stroke: getComputedStyle(svg).stroke,
        width: svg.getBoundingClientRect().width,
      }));
      expect(shape.id, `${width}px no uuid id`).toBeNull();
      expect(shape.nestedIds, `${width}px no nested ids`).toBe(0);
      expect(shape.styleTags, `${width}px no injected style`).toBe(0);
      expect(shape.titles, `${width}px no duplicate title`).toBe(0);
      expect(shape.stroke, `${width}px ink stroke`).toBe('rgb(18, 63, 51)');
      expect(shape.width, `${width}px glyph width`).toBeCloseTo(width < 768 ? 22 : 28, 0);

      await expect(magnifier).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#site-search-panel')).toBeHidden();
    }
  });

  test('HOME-E2E-46: selecting the magnifier reveals the accessible field and moves focus @smoke', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(page.locator('form[role="search"]')).toHaveAttribute('data-search-ready', 'true');

    const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
    const panel = page.locator('#site-search-panel');
    const searchbox = page.getByRole('searchbox', { name: '¿Qué estás buscando?' });
    const submit = page.getByRole('button', { name: 'Enviar búsqueda', exact: true });

    await expect(panel).toBeHidden();
    // Hidden controls are absent from the accessibility tree until revealed.
    await expect(page.locator('#site-search')).toHaveCount(1);
    await magnifier.click();

    await expect(magnifier).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect(searchbox).toHaveAttribute('placeholder', '¿Qué estás buscando?');
    await expect(searchbox).toHaveAttribute('type', 'search');
    await expect(searchbox).toHaveAttribute('name', 'q');
    await expect(searchbox).toBeFocused();

    const label = page.locator('label[for="site-search"]');
    await expect(label).toHaveClass(/sr-only/);
    await expect(label).toHaveText('¿Qué estás buscando?');

    const controls = await magnifier.getAttribute('aria-controls');
    expect(controls).toBe('site-search-panel');
    await expect(page.locator(`#${controls}`)).toHaveCount(1);
    await expect(submit).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Buscar', exact: true })).toHaveCount(1);

    await magnifier.click();
    await expect(magnifier).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toBeHidden();
  });

  test('HOME-E2E-47: Escape and outside click close the panel without a focus trap @smoke', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('form[role="search"]')).toHaveAttribute('data-search-ready', 'true');

    const magnifier = page.getByRole('button', { name: 'Buscar', exact: true });
    const panel = page.locator('#site-search-panel');
    const searchbox = page.getByRole('searchbox', { name: '¿Qué estás buscando?' });
    const submit = page.getByRole('button', { name: 'Enviar búsqueda', exact: true });

    await magnifier.click();
    await searchbox.fill('shampoo');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(magnifier).toHaveAttribute('aria-expanded', 'false');
    await expect(magnifier).toBeFocused();

    // F-25-10: closing and reopening keeps the typed term in the DOM.
    await magnifier.click();
    await expect(searchbox).toHaveValue('shampoo');
    await page.locator('h1').click();
    await expect(panel).toBeHidden();
    expect(new URL(page.url()).pathname).toBe('/');

    await magnifier.click();
    await submit.focus();
    // No focus trap: Tab walks through the disclosure controls (submit ->
    // magnifier) and then continues into the rest of the page. A single Tab is
    // not enough because the magnifier is the next control inside the form.
    let leftForm = false;
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press('Tab');
      leftForm = await page.evaluate(() => {
        const active = document.activeElement;
        return !(active instanceof HTMLElement && active.closest('form[role="search"]') !== null);
      });
      if (leftForm) break;
    }
    expect(leftForm, 'focus must be able to leave the disclosure form').toBe(true);
  });

  test('HOME-E2E-48: reveal causes no CLS, overlap or overflow at 9 widths @smoke', async ({
    page,
  }) => {
    for (const width of [375, 600, 767, 768, 820, 900, 1023, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(page.locator('form[role="search"]')).toHaveAttribute('data-search-ready', 'true');

      const measure = () =>
        page.evaluate(() => {
          const header = document.querySelector('header');
          const hero = document.querySelector('section.hero');
          const panel = document.querySelector('#site-search-panel');
          if (
            !(header instanceof HTMLElement) ||
            !(hero instanceof HTMLElement) ||
            !(panel instanceof HTMLElement)
          ) {
            throw new Error('Header, hero or search panel not found');
          }
          const summary = document.querySelector('nav[aria-label="Principal"] details summary');
          const summaryRect =
            summary instanceof HTMLElement && getComputedStyle(summary).display !== 'none'
              ? summary.getBoundingClientRect()
              : null;
          const headerRect = header.getBoundingClientRect();
          const panelRect = panel.getBoundingClientRect();
          return {
            headerHeight: headerRect.height,
            headerTop: headerRect.top,
            headerBottom: headerRect.bottom,
            heroTop: hero.getBoundingClientRect().top,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            panel: {
              top: panelRect.top,
              bottom: panelRect.bottom,
              left: panelRect.left,
              right: panelRect.right,
              width: panelRect.width,
            },
            summary:
              summaryRect === null
                ? null
                : {
                    top: summaryRect.top,
                    bottom: summaryRect.bottom,
                    left: summaryRect.left,
                    right: summaryRect.right,
                  },
          };
        });

      const before = await measure();
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();
      const open = await measure();

      expect(open.headerHeight, `${width}px header height`).toBe(before.headerHeight);
      expect(open.heroTop, `${width}px hero top`).toBe(before.heroTop);
      expect(open.scrollWidth, `${width}px scroll width`).toBe(before.scrollWidth);
      expect(open.scrollWidth - open.innerWidth, `${width}px overflow`).toBeLessThanOrEqual(0);
      // The header is `fixed` and the disclosure is an inline row inside it:
      // the revealed field stays inside the header band instead of dropping
      // below it, so assert containment in the fixed chrome.
      expect(open.panel.top, `${width}px panel inside header top`).toBeGreaterThanOrEqual(
        open.headerTop,
      );
      expect(open.panel.bottom, `${width}px panel inside header bottom`).toBeLessThanOrEqual(
        open.headerBottom,
      );
      expect(open.panel.left, `${width}px panel left`).toBeGreaterThanOrEqual(0);
      expect(open.panel.right, `${width}px panel right`).toBeLessThanOrEqual(open.innerWidth);
      expect(open.panel.width, `${width}px panel max width`).toBeLessThanOrEqual(280);
      expect(open.panel.width, `${width}px panel viewport margin`).toBeLessThanOrEqual(
        open.innerWidth - 40,
      );

      if (open.summary !== null) {
        const overlaps =
          open.panel.left < open.summary.right &&
          open.panel.right > open.summary.left &&
          open.panel.top < open.summary.bottom &&
          open.panel.bottom > open.summary.top;
        expect(overlaps, `${width}px panel must not cover the mobile menu`).toBe(false);
      }

      await page.keyboard.press('Escape');
      const closed = await measure();
      expect(closed.headerHeight, `${width}px header height after close`).toBe(before.headerHeight);
      expect(closed.heroTop, `${width}px hero top after close`).toBe(before.heroTop);
      expect(closed.scrollWidth, `${width}px scroll width after close`).toBe(before.scrollWidth);
    }
  });

  test('HOME-E2E-49: GET search stays same-origin without XHR, Nihlo or external resources @smoke', async ({
    page,
  }) => {
    const forbiddenHosts = [
      'nihlo.com.co',
      'cdn.shopify.com',
      'fonts.googleapis.com',
      'fonts.gstatic.com',
    ];
    const externalRequests: string[] = [];
    const xhr: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (
        forbiddenHosts.some(
          (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
        )
      ) {
        externalRequests.push(`${request.method()} ${request.url()}`);
      }
      if (
        (request.resourceType() === 'xhr' || request.resourceType() === 'fetch') &&
        !url.pathname.startsWith('/_next/') &&
        !url.searchParams.has('_rsc')
      ) {
        xhr.push(`${request.method()} ${request.url()}`);
      }
    });

    const homeResponse = await page.goto('/');
    const reportOnly = homeResponse?.headers()['content-security-policy-report-only'] ?? '';
    expect(reportOnly).toContain("form-action 'self'");
    expect(homeResponse?.headers()['content-security-policy']).toBeUndefined();

    const html = (await page.content()).toLowerCase();
    expect(html).not.toContain('nihlo.com.co');
    expect(html).not.toContain('uuid-');

    await openHeaderSearch(page);
    await page.getByRole('searchbox', { name: '¿Qué estás buscando?' }).fill('shampoo');
    await Promise.all([
      page.waitForURL(/\/buscar\?q=shampoo$/),
      page.getByRole('button', { name: 'Enviar búsqueda', exact: true }).click(),
    ]);

    expect(new URL(page.url()).pathname).toBe('/buscar');
    expect(new URL(page.url()).searchParams.get('q')).toBe('shampoo');
    expect(externalRequests, `forbidden requests: ${externalRequests.join(', ')}`).toEqual([]);
    expect(xhr, `unexpected XHR/fetch: ${xhr.join(', ')}`).toEqual([]);
  });

  for (const width of [375, 768, 1440]) {
    test(`HOME-E2E-50: axe 2.2 AA with the search panel open at ${width}px @a11y`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.addScriptTag({ content: axeSource });
      await openHeaderSearch(page);
      await expect(page.locator('#site-search-panel')).toBeVisible();
      expectCleanAxe(await runAxeAudit(page), 'open', width);
    });
  }
});
