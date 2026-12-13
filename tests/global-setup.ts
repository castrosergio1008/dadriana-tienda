import type { FullConfig } from '@playwright/test';

// QA-EXC-28-01: next/image optimizes each (asset, width, quality) variant on the
// first request. With fully parallel workers those cold encodes queue up and
// delay the `load` event past the per-test timeout. Warm every variant once,
// before workers start, so the tests exercise the same bytes regardless of
// scheduling. This does not modify the app or its assets.
//
// The set mirrors the production manifest exactly (DD-MEDIA-01 §4.7.3):
// 4 desktop heroes + 4 responsive heroes + the header/footer logo + the OG card.
// `WIDTHS` mirrors `images.deviceSizes` in `next.config.ts` (seven widths).
const ASSETS = [
  '/slides/hero-1.jpg',
  '/slides/hero-2.jpg',
  '/slides/hero-3.jpg',
  '/slides/hero-4.jpg',
  '/slides/responsive/hero-1.jpg',
  '/slides/responsive/hero-2.jpg',
  '/slides/responsive/hero-3.jpg',
  '/slides/responsive/hero-4.jpg',
  '/brand/logo.png',
  '/brand/og-image.png',
] as const;
const WIDTHS = [320, 640, 768, 1024, 1280, 1440, 1920] as const;
const QUALITY = 75;
const CONCURRENCY = 6;

type ConfigWithRootBaseURL = FullConfig & { use?: { baseURL?: string } };

export default async function globalSetup(config: FullConfig): Promise<void> {
  const rootBaseURL = (config as ConfigWithRootBaseURL).use?.baseURL;
  const baseURL = String(rootBaseURL ?? config.projects[0]?.use?.baseURL ?? 'http://127.0.0.1:3000');
  const queue = ASSETS.flatMap((asset) =>
    WIDTHS.map(
      (width) =>
        `${baseURL}/_next/image?url=${encodeURIComponent(asset)}&w=${width}&q=${QUALITY}`,
    ),
  );

  const warmers = Array.from({ length: CONCURRENCY }, async () => {
    while (queue.length > 0) {
      const url = queue.shift();
      if (!url) return;
      const response = await fetch(url, { headers: { Accept: 'image/webp' } });
      if (!response.ok) throw new Error(`image warmup failed (${response.status}): ${url}`);
      await response.arrayBuffer();
    }
  });

  await Promise.all(warmers);
}
