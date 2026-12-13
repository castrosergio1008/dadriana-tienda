import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

import { homeMediaFixture } from '../helpers/home-media-fixture';

const HERO = 'section[aria-labelledby="hero-title"]';
const APPROVED_H1 = 'Tu belleza, nuestra inspiración.';
const HEADER_BORDER = 'rgb(238, 244, 241)';
const INK: Rgb = [18, 63, 51];
const SIZES = '100vw';
const SLIDE_COUNT = homeMediaFixture.slideCount;
const NEXT_LABEL = homeMediaFixture.nextLabel;
const PREV_LABEL = homeMediaFixture.prevLabel;

// DD-HOME-27 v0.4 §14.4 / globals.css: the band reserves its own height from
// the width (`aspect-ratio`), portrait 4/5 below 768px and landscape
// 3000/1100 from 768px up. It never depends on the viewport height.
function expectedBandHeight(width: number): number {
  return width < 768 ? (width * 5) / 4 : (width * 1100) / 3000;
}

const BAND_CASES = [
  { width: 320, height: 568 },
  { width: 375, height: 812 },
  { width: 600, height: 900 },
  { width: 767, height: 900 },
  { width: 768, height: 900 },
  { width: 820, height: 900 },
  { width: 900, height: 900 },
  { width: 1023, height: 900 },
  { width: 1024, height: 900 },
  { width: 1440, height: 900 },
  { width: 768, height: 600 },
].map(({ width, height }) => ({
  width,
  height,
  expectedWidth: width,
  expectedHeight: expectedBandHeight(width),
}));

type Rgb = readonly [number, number, number];
type LcpSample = { element: string; source: string | null; startTime: number };
type IntervalProbe = {
  active: Set<number>;
  calls: number[];
  delaysById: Map<number, number>;
  cleared: number[];
};

type PixelTarget = {
  name: string;
  selector: string;
  foreground: Rgb;
  columns?: number;
  rows?: number;
  outside?: number;
  adjacent?: number;
};

declare global {
  interface Window {
    __lcpSamples?: LcpSample[];
    __layoutShift?: number;
    __shiftByInput?: number;
    __intervalProbe?: IntervalProbe;
  }
}

// DD-HOME-27 C-2 / ADR-HOME-28-01 (source-capped): the four client JPGs are
// copied byte-for-byte into public/slides/; the manifest sources stay canonical.
const approvedSlides = [
  {
    source: 'hero-1.jpg',
    destination: 'public/slides/hero-1.jpg',
    sha256: 'ca3743bd2f71277dacbce8981dcf20a4f6ce1e5e79bc8d0e2b24bcc825065a44',
  },
  {
    source: 'hero-2.jpg',
    destination: 'public/slides/hero-2.jpg',
    sha256: 'a82078603a5c67986c6c9004a4aa24c86cd6bce6b60bd8ff22983e3758423376',
  },
  {
    source: 'hero-3.jpg',
    destination: 'public/slides/hero-3.jpg',
    sha256: 'fc32bd4f18cf9af382c9acc750570d6767b44b553a408a1db8cda21b70c50bf4',
  },
  {
    source: 'hero-4.jpg',
    destination: 'public/slides/hero-4.jpg',
    sha256: 'f2d8c2eb7e07722595ad5e65c5bb7a86325a0585ff1b30c2edbe52bd4337b4e7',
  },
] as const;

function sha256(relativePath: string): string {
  const absolutePath = join(process.cwd(), relativePath);
  expect(existsSync(absolutePath), `${relativePath} must exist`).toBe(true);
  return createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
}

function luminance(rgb: Rgb): number {
  const channels = rgb.map((component) => {
    const channel = component / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first: Rgb, second: Rgb): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function waitForHydration(page: Page): Promise<void> {
  await expect(page.locator('.home-stage')).toHaveAttribute('data-hydrated', 'true');
}

/** The active slide is the only wrapper not marked `aria-hidden` (1-based). */
async function activeSlide(page: Page): Promise<number> {
  const index = await page.locator(`${HERO} .hero__frame > div`).evaluateAll((elements) =>
    elements.findIndex((element) => element.getAttribute('aria-hidden') === null),
  );
  if (index < 0) throw new Error('No active hero slide found');
  return index + 1;
}

/** Navigates forward with the real next-arrow control and asserts the result. */
async function goToSlide(page: Page, target: number): Promise<void> {
  const current = await activeSlide(page);
  const steps = (target - current + SLIDE_COUNT) % SLIDE_COUNT;
  const next = page.getByRole('button', { name: NEXT_LABEL, exact: true });
  for (let step = 0; step < steps; step += 1) {
    await next.click();
  }
  expect(await activeSlide(page)).toBe(target);
}

async function parkPointerOutsideStage(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.mouse.move(6, 6);
}

// clock.install() keeps advancing in real time: runFor() would fire the 5s
// interval early. Install and immediately freeze on a fixed future base so
// every runFor() is measured from a known point.
async function installPausedClock(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2030-01-01T12:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T12:00:01Z'));
}

async function injectIntervalProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const active = new Set<number>();
    const calls: number[] = [];
    const delaysById = new Map<number, number>();
    const cleared: number[] = [];
    const nativeSet = window.setInterval;
    const nativeClear = window.clearInterval;

    window.setInterval = ((handler: () => void, timeout?: number, ...args: unknown[]) => {
      const id = nativeSet(handler, timeout, ...args);
      active.add(id);
      delaysById.set(id, timeout ?? 0);
      calls.push(timeout ?? 0);
      return id;
    }) as typeof window.setInterval;

    window.clearInterval = ((id: number | undefined) => {
      if (id !== undefined) {
        active.delete(id);
        cleared.push(id);
      }
      nativeClear(id);
    }) as typeof window.clearInterval;

    window.__intervalProbe = { active, calls, delaysById, cleared };
  });
}

async function sampleCompositedBackgrounds(
  page: Page,
  targets: readonly PixelTarget[],
): Promise<Record<string, Array<[number, number, number]>>> {
  const png = await page.locator(HERO).screenshot();
  return page.evaluate(
    async ({ imageSource, specs }) => {
      const image = new Image();
      image.src = imageSource;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2D canvas context unavailable');
      context.drawImage(image, 0, 0);

      const hero = document.querySelector('section[aria-labelledby="hero-title"]');
      if (!(hero instanceof HTMLElement)) throw new Error('hero screenshot target not found');
      const heroRect = hero.getBoundingClientRect();
      const read = (x: number, y: number): [number, number, number] => {
        const data = context.getImageData(Math.round(x), Math.round(y), 1, 1).data;
        return [data[0], data[1], data[2]];
      };
      const lightness = (pixel: [number, number, number]): number =>
        0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2];
      // Same 5x5 neighbourhood heuristic for every target: keep the extremum
      // that represents background, opposite to the glyph colour.
      const backgroundAt = (
        x: number,
        y: number,
        lightForeground: boolean,
      ): [number, number, number] => {
        let best = read(x, y);
        let bestLightness = lightness(best);
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            const px = Math.min(canvas.width - 1, Math.max(0, Math.round(x + dx)));
            const py = Math.min(canvas.height - 1, Math.max(0, Math.round(y + dy)));
            const pixel = read(px, py);
            const value = lightness(pixel);
            if (lightForeground ? value < bestLightness : value > bestLightness) {
              best = pixel;
              bestLightness = value;
            }
          }
        }
        return best;
      };

      const result: Record<string, Array<[number, number, number]>> = {};
      for (const spec of specs) {
        const elements = Array.from(document.querySelectorAll(spec.selector)).filter((element) => {
          if (!(element instanceof HTMLElement)) return false;
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return (
            rect.width > 0 &&
            rect.height > 0 &&
            style.visibility === 'visible' &&
            style.display !== 'none'
          );
        });
        if (elements.length === 0) throw new Error(`No visible pixel target: ${spec.name}`);
        const pixels: Array<[number, number, number]> = [];
        const lightForeground =
          spec.foreground[0] > 200 && spec.foreground[1] > 200 && spec.foreground[2] > 200;
        for (const element of elements) {
          const rect = element.getBoundingClientRect();
          if (spec.outside !== undefined) {
            const centerY = rect.top + rect.height / 2 - heroRect.top;
            pixels.push(read(rect.left - heroRect.left - spec.outside, centerY));
            pixels.push(read(rect.right - heroRect.left + spec.outside, centerY));
            continue;
          }
          if (spec.adjacent !== undefined) {
            const offset = spec.adjacent;
            const centerX = rect.left - heroRect.left + rect.width / 2;
            const centerY = rect.top - heroRect.top + rect.height / 2;
            pixels.push(
              backgroundAt(rect.left - heroRect.left - offset, centerY, lightForeground),
            );
            pixels.push(
              backgroundAt(rect.right - heroRect.left + offset, centerY, lightForeground),
            );
            pixels.push(
              backgroundAt(centerX, rect.top - heroRect.top - offset, lightForeground),
            );
            pixels.push(
              backgroundAt(centerX, rect.bottom - heroRect.top + offset, lightForeground),
            );
            continue;
          }
          const columns = spec.columns ?? 3;
          const rows = spec.rows ?? 3;
          for (let row = 0; row < rows; row += 1) {
            for (let column = 0; column < columns; column += 1) {
              pixels.push(
                backgroundAt(
                  rect.left - heroRect.left + ((column + 0.5) * rect.width) / columns,
                  rect.top - heroRect.top + ((row + 0.5) * rect.height) / rows,
                  lightForeground,
                ),
              );
            }
          }
        }
        result[spec.name] = pixels;
      }
      return result;
    },
    { imageSource: `data:image/png;base64,${png.toString('base64')}`, specs: targets },
  );
}

// forge-qualis: decode() has no own deadline and inherits the 60s test timeout.
// The budget lives in Node (not in the page clock, which some tests pause) so an
// optimizer stall fails with a clear message instead of a mute timeout.
async function waitForImagesLoaded(
  page: Page,
  selector: string,
  timeoutMs = 30_000,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      page.locator(selector).evaluateAll(async (elements) => {
        await Promise.all(
          elements.map(async (element) => {
            if (element instanceof HTMLImageElement) await element.decode();
          }),
        );
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`slide images in ${selector} not decoded in ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function assertBandGeometry(
  page: Page,
  { width, height }: { width: number; height: number },
): Promise<void> {
  await waitForImagesLoaded(page, `${HERO} img`);

  const band = await page.evaluate(() => {
    const element = document.querySelector('.hero__frame');
    if (!(element instanceof HTMLElement)) throw new Error('hero frame not found');
    const rect = element.getBoundingClientRect();
    const images = Array.from(element.querySelectorAll('img'));
    return {
      left: rect.left,
      right: rect.right,
      width: rect.width,
      height: rect.height,
      clientWidth: document.documentElement.clientWidth,
      images: images.map((image) => {
        if (!(image instanceof HTMLImageElement)) throw new Error('slide image not found');
        return {
          fit: getComputedStyle(image).objectFit,
          naturalWidth: image.naturalWidth,
          sourceWidth: Number(
            new URL(image.currentSrc, window.location.href).searchParams.get('w') ?? 0,
          ),
        };
      }),
    };
  });

  expect(band.images).toHaveLength(SLIDE_COUNT);
  for (const image of band.images) {
    expect(image.fit).toBe('cover');
    expect(image.naturalWidth).toBeGreaterThan(0);
    expect(image.sourceWidth).toBeGreaterThan(0);
  }
  // The frame reserves the breakpoint ratio: portrait 4/5 or landscape
  // 3000/1100. Slide 04 is 2880x1100 but `object-fit: cover` fills the frame.
  const expectedRatio = width < 768 ? 4 / 5 : 3000 / 1100;
  expect(Math.abs(band.width / band.height - expectedRatio)).toBeLessThan(0.02);
  expect(Math.abs(band.width - width)).toBeLessThanOrEqual(1);
  expect(Math.abs(band.height - height)).toBeLessThanOrEqual(1);
  expect(band.left).toBe(0);
  expect(Math.abs(band.right - band.clientWidth)).toBeLessThanOrEqual(1);
}

test.describe('HOME-E2E-30 — deterministic 5s autoplay @smoke', () => {
  test('4999ms is stable, then each 5000ms step wraps the four slides @smoke', async ({ page }) => {
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await parkPointerOutsideStage(page);

    expect(await activeSlide(page)).toBe(1);
    await page.clock.runFor(4999);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);

    for (const expected of [2, 3, 4, 1]) {
      await page.clock.runFor(4999);
      await page.clock.runFor(1);
      await page.clock.runFor(0);
      expect(await activeSlide(page)).toBe(expected);
    }
  });
});

test.describe('HOME-E2E-31 — pause flags and timer cleanup @smoke @a11y', () => {
  test('hovering the slide freezes the deck @smoke @a11y', async ({ page }) => {
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await page.locator(HERO).hover();

    await page.clock.runFor(6000);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);
  });

  // D-23-06: the header is normal chrome again; only the slide may pause.
  test('HOME-E2E-40: hovering the header does not freeze the deck @smoke @a11y', async ({
    page,
  }) => {
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await page.locator('.home-stage__chrome').hover();

    await page.clock.runFor(5000);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(2);
  });

  test('focus on an arrow freezes the deck @smoke @a11y', async ({ page }) => {
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await parkPointerOutsideStage(page);
    const next = page.getByRole('button', { name: NEXT_LABEL, exact: true });
    await next.focus();

    await page.clock.runFor(6000);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);
  });

  test('hidden visibility freezes and visible resumes @smoke @a11y', async ({ page }) => {
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await parkPointerOutsideStage(page);

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(6000);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);

    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'visible',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // The interval is still at its T+10000 tick after the skipped hidden
    // tick: from T+6000 advance 3999ms (still slide 1), then the final 1ms.
    await page.clock.runFor(3999);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);
    await page.clock.runFor(1);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(2);
  });

  test('reduced motion clears the running interval in the same document @smoke @a11y', async ({
    page,
  }) => {
    await injectIntervalProbe(page);
    await page.goto('/');
    await waitForHydration(page);
    await parkPointerOutsideStage(page);

    const autoplayIds = await page.evaluate(() =>
      Array.from(window.__intervalProbe?.delaysById.entries() ?? [])
        .filter(([, delay]) => delay === 5000)
        .map(([id]) => id),
    );
    expect(autoplayIds.length, 'one 5000ms interval must be running').toBeGreaterThan(0);

    // Flip the media query in place: navigating away would re-inject a fresh
    // probe and turn this assertion into a false green.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect
      .poll(() =>
        page.evaluate((ids) => {
          const probe = window.__intervalProbe;
          if (!probe) return { cleared: [] as number[], active: ids };
          return {
            cleared: ids.filter((id) => probe.cleared.includes(id)),
            active: ids.filter((id) => probe.active.has(id)),
          };
        }, autoplayIds),
      )
      .toEqual({ cleared: autoplayIds, active: [] });

    // Reduced motion from the first render must never schedule a 5000ms timer.
    await page.goto('/');
    await waitForHydration(page);
    expect(
      await page.evaluate(
        () => window.__intervalProbe?.calls.filter((delay) => delay === 5000) ?? [],
      ),
    ).toEqual([]);
  });
});

test.describe('HOME-E2E-32 — reduced motion @smoke @a11y', () => {
  test.use({ reducedMotion: 'reduce' });

  test('zero 5s intervals, instant manual navigation @smoke @a11y', async ({ page }) => {
    await injectIntervalProbe(page);
    await installPausedClock(page);
    await page.goto('/');
    await waitForHydration(page);
    await parkPointerOutsideStage(page);

    expect(
      await page.evaluate(
        () => window.__intervalProbe?.calls.filter((delay) => delay === 5000) ?? [],
      ),
    ).toEqual([]);
    await page.clock.runFor(6000);
    await page.clock.runFor(0);
    expect(await activeSlide(page)).toBe(1);

    const styles = await page.locator(HERO).evaluate((hero) => {
      const link = hero.querySelector('a');
      if (!link) throw new Error('hero CTA not found');
      const computed = getComputedStyle(link);
      return {
        transition: computed.transitionDuration,
        animation: computed.animationName,
      };
    });
    expect(styles.transition).toBe('0s');
    expect(styles.animation).toBe('none');

    await page.getByRole('button', { name: NEXT_LABEL, exact: true }).click();
    expect(await activeSlide(page)).toBe(2);
  });
});

test('HOME-E2E-33: keyboard controls keep focus and expose exact names @a11y', async ({ page }) => {
  await page.goto('/');
  await waitForHydration(page);

  const names = [PREV_LABEL, NEXT_LABEL];
  for (const name of names) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
  }
  // There is no dot control and no playback toggle in the current deck.
  await expect(page.locator('[data-playback-toggle]')).toHaveCount(0);
  await expect(page.locator(`${HERO} button[aria-current="true"]`)).toHaveCount(0);

  const next = page.getByRole('button', { name: NEXT_LABEL, exact: true });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  expect(await activeSlide(page)).toBe(2);
  await page.keyboard.press('Space');
  await expect(next).toBeFocused();
  expect(await activeSlide(page)).toBe(3);
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  expect(await activeSlide(page)).toBe(4);
  await page.keyboard.press('Enter');
  await expect(next).toBeFocused();
  expect(await activeSlide(page)).toBe(1);

  const prev = page.getByRole('button', { name: PREV_LABEL, exact: true });
  await prev.focus();
  await page.keyboard.press('Enter');
  await expect(prev).toBeFocused();
  expect(await activeSlide(page)).toBe(4);
});

test.describe('HOME-E2E-34 — light slide below a static header, natural-height block @smoke @a11y', () => {
  // DD-HOME-27 v0.4 §14.4: band height is a function of width, not of svh.
  // Breakpoint edges, widths in between, and a short-height case: the band
  // spans the document content width with its bitmap-ratio reserved height.
  for (const { width, height, expectedWidth, expectedHeight } of BAND_CASES) {
    test(`${width}x${height}px: opaque white header above a natural-height slide, no overlap @smoke @a11y`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await waitForHydration(page);

      const geometry = await page.evaluate(() => {
        const header = document.querySelector('header');
        const wrapper = document.querySelector('.home-stage__chrome');
        const h1 = document.querySelector('h1');
        const hero = document.querySelector('section[aria-labelledby="hero-title"]');
        const viewport = document.querySelector('.home-stage__viewport');
        const frame = document.querySelector('.hero__frame');
        if (
          !(header instanceof HTMLElement) ||
          !(wrapper instanceof HTMLElement) ||
          !(h1 instanceof HTMLElement) ||
          !(hero instanceof HTMLElement) ||
          !(viewport instanceof HTMLElement) ||
          !(frame instanceof HTMLElement)
        ) {
          throw new Error('Hero chrome not found');
        }
        const headerRect = header.getBoundingClientRect();
        const h1Rect = h1.getBoundingClientRect();
        const heroRect = hero.getBoundingClientRect();
        const frameRect = frame.getBoundingClientRect();
        const viewportStyle = getComputedStyle(viewport);
        return {
          headerBackground: getComputedStyle(header).backgroundColor,
          wrapperBackground: getComputedStyle(wrapper).backgroundColor,
          border: getComputedStyle(header).borderBottom,
          wrapperBorder: getComputedStyle(wrapper).borderBottomWidth,
          overlap: Math.max(
            0,
            Math.min(headerRect.bottom, h1Rect.bottom) - Math.max(headerRect.top, h1Rect.top),
          ),
          heroTop: heroRect.top,
          headerBottom: headerRect.bottom,
          frameWidth: frameRect.width,
          frameHeight: frameRect.height,
          viewportDisplay: viewportStyle.display,
          viewportDirection: viewportStyle.flexDirection,
          viewportMinHeight: Number.parseFloat(viewportStyle.minHeight),
          heroFlexGrow: Number.parseFloat(getComputedStyle(hero).flexGrow),
        };
      });

      expect(geometry.headerBackground).toBe('rgb(255, 255, 255)');
      expect(geometry.wrapperBackground).toBe('rgb(255, 255, 255)');
      expect(geometry.border).toBe(`1px solid ${HEADER_BORDER}`);
      expect(geometry.wrapperBorder).toBe('0px');
      expect(geometry.overlap).toBe(0);
      // DD-HOME-27: the stage keeps its flex anchor but no viewport floor.
      expect(geometry.viewportDisplay).toBe('flex');
      expect(geometry.viewportDirection).toBe('column');
      expect(geometry.viewportMinHeight).toBe(0);
      expect(geometry.heroFlexGrow).toBe(0);
      // The natural-height slide starts right after the header; it no longer fills it.
      expect(Math.abs(geometry.heroTop - geometry.headerBottom)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.frameWidth - expectedWidth)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.frameHeight - expectedHeight)).toBeLessThanOrEqual(1);

      const expectNoOverflow = async () => {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
      };
      await expectNoOverflow();
      for (const slide of [2, 3, 4, 1]) {
        await goToSlide(page, slide);
        await expectNoOverflow();
      }
    });
  }

  for (const width of [375, 767]) {
    test(`touch ${width}px: coarse pointer sees the same opaque white header @touch @smoke @a11y`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto('/');
      await waitForHydration(page);

      const coarse = await page.evaluate(() =>
        window.matchMedia('(hover: none), (pointer: coarse)').matches,
      );
      expect(coarse, 'touch branch must be active before asserting the colour').toBe(true);
      await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('.home-stage__chrome')).toHaveCSS(
        'background-color',
        'rgb(255, 255, 255)',
      );
    });
  }
});

test.describe('HOME-E2E-35 — composited pixel sampling @a11y', () => {
  for (const width of [375, 768, 1440]) {
    const height = width === 375 ? 812 : 900;

    test(`${width}px: copy and focus contrast on all four slides @a11y`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await waitForHydration(page);

      // DD-HOME-24: the copy sits on the light surface below the photograph,
      // so the sampled foreground is ink; the header stays opaque white chrome.
      await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator(HERO)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('#hero-title')).toHaveCSS('color', 'rgb(18, 63, 51)');
      // The eyebrow is the approved primary green; the body copy stays ink.
      const paragraphs = await page.locator('.hero__copy p').all();
      expect(paragraphs.length).toBeGreaterThanOrEqual(2);
      await expect(paragraphs[0]).toHaveCSS('color', 'rgb(27, 93, 74)');
      // `text-ink/75` is emitted as color-mix(in oklab, ...) by Tailwind v4.
      for (const paragraph of paragraphs.slice(1)) {
        await expect(paragraph).toHaveCSS(
          'color',
          'oklab(0.333045 -0.0529173 0.00733024 / 0.75)',
        );
      }

      for (const slide of [1, 2, 3, 4]) {
        await goToSlide(page, slide);
        await page.locator(`${HERO} img`).nth(slide - 1).evaluate((element) => {
          if (!(element instanceof HTMLImageElement)) throw new Error('slide image not found');
          return element.decode();
        });

        const targets: PixelTarget[] = [
          {
            // The 56px headline has strokes wider than the helper's 5x5
            // neighbourhood, so sample the white composited around the box.
            name: 'headline',
            selector: '#hero-title',
            foreground: INK,
            adjacent: 6,
          },
          {
            name: 'copy paragraphs',
            selector: '.hero__copy p',
            foreground: INK,
            columns: 3,
            rows: 3,
          },
        ];
        const samples = await sampleCompositedBackgrounds(page, targets);

        for (const target of targets) {
          const pixels = samples[target.name];
          expect(pixels?.length, `${width}px slide ${slide} ${target.name} samples`).toBeGreaterThan(
            0,
          );
          const worst = Math.min(
            ...(pixels ?? []).map((pixel) => contrast(target.foreground, [pixel[0], pixel[1], pixel[2]])),
          );
          expect(worst, `${width}px slide ${slide} ${target.name} contrast`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }

      // Focus visibility on the deck control itself (the retired toggle no
      // longer exists; the next arrow is the control users tab to). A key press
      // restores keyboard modality so Chromium matches `:focus-visible` after
      // the mouse-driven navigation above.
      const next = page.getByRole('button', { name: NEXT_LABEL, exact: true });
      await page.keyboard.press('Escape');
      await next.focus();
      await expect(next).toHaveCSS('outline-width', '2px');
      await expect(next).toHaveCSS('outline-color', 'rgb(18, 63, 51)');
    });
  }
});

test('HOME-E2E-36: optimized local slides, AVIF/WebP and CLS without fake clock @smoke', async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__layoutShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value: number };
        if (!shift.hadRecentInput) {
          window.__layoutShift = (window.__layoutShift ?? 0) + shift.value;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(1000);

  const images = page.locator(`${HERO} img`);
  await expect(images).toHaveCount(SLIDE_COUNT);
  const sources = await images.evaluateAll((elements) =>
    elements.map((element) => ({
      src: element.getAttribute('src') ?? '',
      sizes: element.getAttribute('sizes'),
      loading: element.getAttribute('loading'),
    })),
  );
  for (const source of sources) {
    const parsed = new URL(source.src, 'http://localhost');
    expect(parsed.pathname).toBe('/_next/image');
    expect(parsed.searchParams.get('url')).toMatch(/^\/slides\/hero-[1-4]\.jpg$/);
    // DD-HOME-27: the band uses the document content width.
    expect(source.sizes).toBe(SIZES);
  }
  // The `<picture>` carries the responsive/desktop srcset per slide.
  const pictureSources = await page
    .locator(`${HERO} picture source`)
    .evaluateAll((elements) =>
      elements.map((element) => ({
        media: element.getAttribute('media') ?? '',
        srcset: element.getAttribute('srcset') ?? '',
      })),
    );
  expect(pictureSources).toHaveLength(SLIDE_COUNT * 2);
  for (const [index, source] of pictureSources.entries()) {
    const slide = Math.floor(index / 2) + 1;
    const expectedMedia = index % 2 === 0 ? '(max-width: 767px)' : '(min-width: 768px)';
    const expectedPath =
      index % 2 === 0
        ? `/slides/responsive/hero-${slide}.jpg`
        : `/slides/hero-${slide}.jpg`;
    expect(source.media).toBe(expectedMedia);
    expect(source.srcset).toContain(`url=${encodeURIComponent(expectedPath)}`);
  }

  // Next.js 15 emits <link rel="preload" as="image"> for priority images. The
  // header logo is the only preloaded image in the current markup; the hero
  // sources are negotiated through the picture elements instead.
  const preloads = await page
    .locator('link[rel="preload"][as="image"]')
    .evaluateAll((elements) =>
      elements.map((element) => decodeURIComponent(element.getAttribute('imagesrcset') ?? '')),
    );
  expect(preloads.some((value) => value.includes('/brand/logo.png'))).toBe(true);
  for (const value of preloads) {
    expect(value).not.toMatch(/^https?:\/\/(?!127\.0\.0\.1|localhost)/);
  }

  expect(sources[0]?.loading).toBeNull();
  expect(sources.slice(1).map((source) => source.loading)).toEqual([
    'lazy',
    'lazy',
    'lazy',
  ]);

  const optimized = await page.request.get(
    '/_next/image?url=%2Fslides%2Fhero-1.jpg&w=640&q=75',
    { headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } },
  );
  expect(optimized.ok()).toBe(true);
  expect(optimized.headers()['content-type']).toMatch(/^image\/(avif|webp)/);

  const cls = await page.evaluate(() => window.__layoutShift ?? 0);
  expect(cls).toBeLessThan(0.1);
});

test('HOME-E2E-38: slide provenance and no remote or raw image sources @smoke', async ({ page }) => {
  for (const slide of approvedSlides) {
    expect(sha256(slide.source)).toBe(slide.sha256);
    expect(sha256(slide.destination)).toBe(slide.sha256);
  }

  await page.goto('/');
  const sources = await page.locator(`${HERO} img, ${HERO} picture source`).evaluateAll(
    (elements) =>
      elements.flatMap((element) => {
        const src = element.getAttribute('src') ?? '';
        const srcset = element.getAttribute('srcset') ?? '';
        return [
          src,
          ...srcset.split(',').map((part) => part.trim().split(/\s+/)[0] ?? ''),
        ].filter(Boolean);
      }),
  );
  for (const source of sources) {
    const parsed = new URL(source, 'http://localhost');
    expect(parsed.protocol, source).toBe('http:');
    const target =
      parsed.pathname === '/_next/image' ? (parsed.searchParams.get('url') ?? '') : parsed.pathname;
    expect(target, source).not.toContain('/Imagenes/');
  }
});

test('HOME-E2E-39: LCP candidate is slide 01 or the approved H1', async ({ page }) => {
  await page.addInitScript(() => {
    window.__lcpSamples = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const candidate = entry as PerformanceEntry & { element?: Element };
        const element = candidate.element;
        window.__lcpSamples?.push({
          element: element?.tagName ?? 'unknown',
          source: element instanceof HTMLImageElement ? element.currentSrc : null,
          startTime: candidate.startTime,
        });
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  });

  await page.goto('/');
  await page.waitForTimeout(1200);
  const samples = await page.evaluate(() => window.__lcpSamples ?? []);
  expect(samples.length).toBeGreaterThan(0);

  const last = samples[samples.length - 1];
  expect(
    last.element === 'H1' || (last.element === 'IMG' && /hero-1\.jpg/.test(last.source ?? '')),
    `unexpected LCP candidate: ${JSON.stringify(last)}`,
  ).toBe(true);
  await expect(page.locator('h1').first()).toHaveText(APPROVED_H1);
});

type Box = { top: number; left: number; width: number; height: number };
type SlideMetrics = {
  frame: Box;
  title: Box;
  media: Box;
  scrollHeight: number;
};

async function readSlideMetrics(page: Page): Promise<SlideMetrics> {
  return page.evaluate(() => {
    const pick = (selector: string): Box => {
      const element = document.querySelector(selector);
      if (!(element instanceof HTMLElement)) throw new Error(`Missing element: ${selector}`);
      const { top, left, width, height } = element.getBoundingClientRect();
      return { top, left, width, height };
    };
    return {
      frame: pick('.hero__frame'),
      title: pick('#hero-title'),
      media: pick('.hero__media'),
      scrollHeight: document.documentElement.scrollHeight,
    };
  });
}

function expectSameLayout(before: SlideMetrics, after: SlideMetrics): void {
  for (const key of ['frame', 'title', 'media'] as const) {
    for (const axis of ['top', 'left', 'width', 'height'] as const) {
      expect(Math.abs(before[key][axis] - after[key][axis]), `${key}.${axis}`).toBeLessThanOrEqual(
        1,
      );
    }
  }
  expect(Math.abs(before.scrollHeight - after.scrollHeight)).toBeLessThanOrEqual(1);
}

test.describe('HOME-E2E-41 — no velo over the photograph @smoke @a11y', () => {
  for (const width of [375, 768, 1440]) {
    test(`${width}px: zero scrim nodes, zero scrim rules, zero tints @smoke @a11y`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto('/');
      await waitForHydration(page);

      for (const slide of [1, 2, 3, 4]) {
        await goToSlide(page, slide);
        await expect(page.locator('.hero__scrim')).toHaveCount(0);
      }

      const cssText = await page.evaluate(async () => {
        const parts: string[] = [];
        for (const node of Array.from(document.querySelectorAll('link[rel="stylesheet"]'))) {
          const href = node.getAttribute('href');
          if (!href) continue;
          const response = await fetch(new URL(href, window.location.href));
          if (response.ok) parts.push(await response.text());
        }
        for (const node of Array.from(document.querySelectorAll('style'))) {
          parts.push(node.textContent ?? '');
        }
        return parts.join('\n');
      });
      expect(cssText.length).toBeGreaterThan(0);
      expect(cssText).not.toContain('.hero__scrim');
      await expect(page.locator(HERO)).toHaveCSS('background-color', 'rgb(255, 255, 255)');

      const overlays = await page.evaluate(() => {
        const frame = document.querySelector('.hero__frame');
        if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
        const offenders: string[] = [];
        for (const node of [frame, ...Array.from(frame.querySelectorAll('*'))]) {
          if (!(node instanceof HTMLElement)) continue;
          const image = getComputedStyle(node).backgroundImage;
          const translucentInk = /rgba\(\s*18,\s*63,\s*51,\s*(?:0|0?\.\d+)\s*\)/.test(image);
          if (image.includes('gradient') || translucentInk) {
            offenders.push(`${node.tagName}.${node.className}: ${image}`);
          }
        }
        return offenders;
      });
      expect(overlays).toEqual([]);
    });
  }
});

test.describe('HOME-E2E-42 — uncropped full-width band at DPR 1 @smoke', () => {
  for (const { width, height, expectedWidth, expectedHeight } of BAND_CASES) {
    test(`${width}x${height}px: cover band with reserved geometry @smoke`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await waitForHydration(page);
      await assertBandGeometry(page, { width: expectedWidth, height: expectedHeight });
    });
  }
});

test.describe('HOME-E2E-42 — uncropped full-width band at DPR 2 @smoke', () => {
  test.use({ deviceScaleFactor: 2 });

  // DD-HOME-27 v0.4 §14.4: the reserved band geometry is unchanged at DPR 2;
  // the served bitmap grows with the pixel density (measured in HOME-E2E-54).
  for (const { width, height, expectedWidth, expectedHeight } of BAND_CASES) {
    test(`${width}x${height}px: cover band keeps its reserved geometry @smoke`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      await waitForHydration(page);
      await assertBandGeometry(page, { width: expectedWidth, height: expectedHeight });
    });
  }
});

test.describe('HOME-E2E-43 — copy and controls below the photograph @smoke @a11y', () => {
  for (const width of [375, 768, 1440]) {
    test(`${width}px: ink copy and contained arrows under the frame @smoke @a11y`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      await page.goto('/');
      await waitForHydration(page);

      const names = [PREV_LABEL, NEXT_LABEL];
      for (const name of names) {
        await expect(page.getByRole('button', { name, exact: true })).toHaveCount(1);
      }

      for (const slide of [1, 2, 3, 4]) {
        await goToSlide(page, slide);
        expect(await activeSlide(page)).toBe(slide);

        const layout = await page.evaluate(() => {
          const frame = document.querySelector('.hero__frame');
          const media = document.querySelector('.hero__media');
          const copy = document.querySelector('.hero__copy');
          const hero = document.querySelector('section[aria-labelledby="hero-title"]');
          if (
            !(frame instanceof HTMLElement) ||
            !(media instanceof HTMLElement) ||
            !(copy instanceof HTMLElement) ||
            !(hero instanceof HTMLElement)
          ) {
            throw new Error('Hero blocks not found');
          }
          const title = copy.querySelector('h1');
          if (!(title instanceof HTMLElement)) throw new Error('hero title not found');
          const arrows = Array.from(document.querySelectorAll('.hero__arrow')).filter(
            (element): element is HTMLElement => element instanceof HTMLElement,
          );
          const mediaRect = media.getBoundingClientRect();
          return {
            frameToCopy: copy.getBoundingClientRect().top - frame.getBoundingClientRect().bottom,
            mediaToCopy: copy.getBoundingClientRect().top - mediaRect.bottom,
            heroBackground: getComputedStyle(hero).backgroundColor,
            titleColor: getComputedStyle(title).color,
            paragraphColors: Array.from(copy.querySelectorAll('p')).map(
              (node) => getComputedStyle(node).color,
            ),
            // The first copy paragraph is the approved primary-green eyebrow.
            firstParagraphColor: (() => {
              const node = copy.querySelector('p');
              return node instanceof HTMLElement ? getComputedStyle(node).color : null;
            })(),
            arrows: arrows.map((arrow) => {
              const rect = arrow.getBoundingClientRect();
              return {
                label: arrow.getAttribute('aria-label'),
                left: rect.left - mediaRect.left,
                right: mediaRect.right - rect.right,
                top: rect.top - mediaRect.top,
                bottom: mediaRect.bottom - rect.bottom,
              };
            }),
          };
        });

        expect(layout.frameToCopy).toBeGreaterThanOrEqual(-1);
        expect(layout.frameToCopy).toBeLessThanOrEqual(96);
        expect(layout.mediaToCopy).toBeGreaterThanOrEqual(-1);
        expect(layout.heroBackground).toBe('rgb(255, 255, 255)');
        expect(layout.titleColor).toBe('rgb(18, 63, 51)');
        expect(layout.firstParagraphColor).toBe('rgb(27, 93, 74)');
        expect(layout.paragraphColors.length).toBeGreaterThanOrEqual(2);
        // Body copy is `text-ink/75`, serialized as oklab by Chromium.
        for (const color of layout.paragraphColors.slice(1)) {
          expect(color).toBe('oklab(0.333045 -0.0529173 0.00733024 / 0.75)');
        }
        expect(layout.arrows).toHaveLength(2);
        for (const arrow of layout.arrows) {
          expect(arrow.label === PREV_LABEL || arrow.label === NEXT_LABEL).toBe(true);
          // Both arrows are painted over the photograph, never over the copy.
          expect(arrow.left).toBeGreaterThanOrEqual(-1);
          expect(arrow.right).toBeGreaterThanOrEqual(-1);
          expect(arrow.top).toBeGreaterThanOrEqual(-1);
          expect(arrow.bottom).toBeGreaterThanOrEqual(-1);
        }
      }
    });
  }
});

test('HOME-E2E-44: changing slides never moves the frame, copy or media @smoke', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.addInitScript(() => {
    window.__shiftByInput = 0;
    window.__layoutShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value: number };
        if (shift.hadRecentInput) {
          window.__shiftByInput = (window.__shiftByInput ?? 0) + shift.value;
        } else {
          window.__layoutShift = (window.__layoutShift ?? 0) + shift.value;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });

  await page.goto('/');
  await waitForHydration(page);
  // The first interaction parks the scroll position; every later click keeps
  // the same viewport geometry.
  await page.getByRole('button', { name: NEXT_LABEL, exact: true }).click();
  await page.evaluate(() => {
    window.__shiftByInput = 0;
    window.__layoutShift = 0;
  });
  const before = await readSlideMetrics(page);

  for (const slide of [3, 4, 1, 2]) {
    await goToSlide(page, slide);
    expectSameLayout(before, await readSlideMetrics(page));
  }

  const shifts = await page.evaluate(() => ({
    byInput: window.__shiftByInput ?? 0,
    withoutInput: window.__layoutShift ?? 0,
  }));
  expect(shifts.byInput).toBeLessThanOrEqual(0.02);
  expect(shifts.withoutInput).toBeLessThan(0.1);
});

test('HOME-E2E-54: served bitmap keeps at least 1x density at 1440 and 375 @smoke', async ({
  page,
}) => {
  // DD-HOME-27 C-2 / ADR-HOME-28-01 + C-HOME-28i: the optimizer allowlist tops
  // out at 1920px (the largest `deviceSizes` entry). The desktop sources are
  // larger than that, so the requested width is delivered without inventing
  // detail; the responsive sources serve the mobile variant.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForHydration(page);

  const frameWidth = await page.evaluate(() => {
    const frame = document.querySelector('.hero__frame');
    if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
    return frame.getBoundingClientRect().width;
  });
  expect(Math.abs(frameWidth - 1440)).toBeLessThanOrEqual(1);

  const desktop = await page.evaluate(async () => {
    const frame = document.querySelector('.hero__frame');
    if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
    const frameWidth = frame.getBoundingClientRect().width;
    const images = Array.from(frame.querySelectorAll('img'));
    const results: Array<{ url: string; naturalWidth: number; frameWidth: number }> = [];
    for (const img of images) {
      const image = new Image();
      image.src = img.currentSrc;
      await image.decode();
      results.push({ url: img.currentSrc, naturalWidth: image.naturalWidth, frameWidth });
    }
    return results;
  });
  for (const item of desktop) {
    const decoded = decodeURIComponent(item.url);
    expect(decoded).toContain('/slides/hero-');
    expect(decoded).not.toContain('/slides/responsive/');
    expect(item.naturalWidth).toBeGreaterThanOrEqual(item.frameWidth);
    const requested = Number(new URL(item.url, 'http://localhost').searchParams.get('w') ?? 0);
    expect(requested).toBeGreaterThan(0);
    expect(item.naturalWidth).toBe(requested);
  }

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await waitForHydration(page);
  await page.waitForTimeout(400);
  const mobile = await page.evaluate(async () => {
    const frame = document.querySelector('.hero__frame');
    if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
    const frameWidth = frame.getBoundingClientRect().width;
    const img = frame.querySelector('img');
    if (!(img instanceof HTMLImageElement)) throw new Error('slide image not found');
    const image = new Image();
    image.src = img.currentSrc;
    await image.decode();
    return { url: img.currentSrc, naturalWidth: image.naturalWidth, frameWidth };
  });
  expect(decodeURIComponent(mobile.url)).toContain('/slides/responsive/hero-1.jpg');
  expect(mobile.naturalWidth).toBeGreaterThanOrEqual(mobile.frameWidth);
});

test('HOME-E2E-56: slide 04 fills the frame with cover and keeps a stable frame @smoke', async ({
  page,
}) => {
  // globals.css: the frame ratio is 4/5 below 768px and 3000/1100 above it,
  // while the images use `object-fit: cover`: the whole bitmap is scaled to
  // fill the frame (cropping, never letterboxing) and the reserved height
  // avoids CLS.
  await page.addInitScript(() => {
    window.__layoutShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value: number };
        if (!shift.hadRecentInput) window.__layoutShift = (window.__layoutShift ?? 0) + shift.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await installPausedClock(page);

  for (const { width, height, bandHeight } of [
    { width: 375, height: 812, bandHeight: 468.75 },
    { width: 768, height: 900, bandHeight: expectedBandHeight(768) },
    { width: 1440, height: 900, bandHeight: 528 },
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await waitForHydration(page);
    await page.evaluate(() => {
      window.__layoutShift = 0;
    });

    await goToSlide(page, 4);
    expect(await activeSlide(page)).toBe(4);
    await waitForImagesLoaded(page, '.hero__frame img');

    const cover = await page.evaluate(() => {
      const frame = document.querySelector('.hero__frame');
      if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
      const wrappers = Array.from(frame.children);
      const active = wrappers.find((element) => element.getAttribute('aria-hidden') === null);
      const image = active?.querySelector('img');
      if (!(image instanceof HTMLImageElement)) throw new Error('slide 04 image not found');
      const frameRect = frame.getBoundingClientRect();
      const imageRect = image.getBoundingClientRect();
      return {
        fit: getComputedStyle(image).objectFit,
        frameWidth: frameRect.width,
        frameHeight: frameRect.height,
        imageWidth: imageRect.width,
        imageHeight: imageRect.height,
      };
    });

    expect(cover.fit, `${width}px object-fit`).toBe('cover');
    expect(
      Math.abs(cover.frameHeight - bandHeight),
      `${width}px band height`,
    ).toBeLessThanOrEqual(1);
    // cover scales the bitmap to fill both dimensions: no pillarbox gap.
    expect(
      Math.abs(cover.imageWidth - cover.frameWidth),
      `${width}px image fill width`,
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs(cover.imageHeight - cover.frameHeight),
      `${width}px image fill height`,
    ).toBeLessThanOrEqual(1);

    const slideFour = await readSlideMetrics(page);
    await goToSlide(page, 1);
    expect(await activeSlide(page)).toBe(1);
    expectSameLayout(slideFour, await readSlideMetrics(page));

    const cls = await page.evaluate(() => window.__layoutShift ?? 0);
    expect(cls, `${width}px CLS`).toBeLessThan(0.1);
  }
});

test('HOME-E2E-55: full-bleed band never relies on CSS 100vw @smoke', async ({ page }) => {
  // DD-HOME-27 §4.2: the band is a normal block at the document content
  // width, so it cannot overrun the classic scrollbar the way 100vw would.
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await waitForHydration(page);

    const geometry = await page.evaluate(() => {
      const frame = document.querySelector('.hero__frame');
      if (!(frame instanceof HTMLElement)) throw new Error('hero frame not found');
      const rect = frame.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        width: rect.width,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    });

    expect(geometry.left, `${width}px band left`).toBe(0);
    expect(Math.abs(geometry.right - geometry.clientWidth), `${width}px band right`).toBeLessThanOrEqual(
      1,
    );
    expect(geometry.width, `${width}px band width`).toBe(geometry.clientWidth);
    expect(geometry.scrollWidth <= geometry.innerWidth, `${width}px no horizontal overflow`).toBe(true);

    const cssText = await page.evaluate(async () => {
      const parts: string[] = [];
      for (const node of Array.from(document.querySelectorAll('link[rel="stylesheet"]'))) {
        const href = node.getAttribute('href');
        if (!href) continue;
        const response = await fetch(new URL(href, window.location.href));
        if (response.ok) parts.push(await response.text());
      }
      for (const node of Array.from(document.querySelectorAll('style'))) {
        parts.push(node.textContent ?? '');
      }
      return parts.join('\n');
    });
    expect(cssText.length, `${width}px served CSS`).toBeGreaterThan(0);
    expect(cssText, `${width}px no CSS 100vw`).not.toMatch(/width\s*:\s*100vw/);
  }
});
