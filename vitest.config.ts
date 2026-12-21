import { fileURLToPath } from 'node:url';

import { configDefaults, defineConfig } from 'vitest/config';

// Playwright specs (storefront, dynamic and admin suites) and the database-backed
// tests have their own runners: `npm run test:e2e`, `npm run test:e2e:dynamic`,
// `npm run test:e2e:admin` and `npm run test:integration` respectively.
export default defineConfig({
  // Server-rendered component tests need the same JSX runtime as Next.js.
  esbuild: {
    jsx: 'automatic',
  },
  // Route-group imports in the storefront layout use the same alias as tsconfig.
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'tests/e2e/**',
      'tests/dynamic-e2e/**',
      'tests/admin-e2e/**',
      'tests/integration/**',
      // Historical prototype scripts are not part of the MVP unit suite.
      'prototipo/**',
    ],
    coverage: {
      provider: 'v8',
      // Only unit-testable production code is measured here: components,
      // routes and database-backed paths are covered by other gates.
      include: ['lib/**'],
      reporter: ['text', 'lcov'],
      thresholds: {
        // Documented global gate (design-doc-home.md §10, QA-04): >=70% lines
        // over lib/**. This is the only global threshold enforced.
        lines: 70,
        // Vitest 4 supports per-glob thresholds. The validation module keeps
        // the stricter documented gate. Measured on the real code: 92.39%
        // lines / 87.34% branches / 100% functions, so functions: 90 is
        // supported by measurement rather than invented.
        'lib/home-content.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        // DD-HOME-22 §7.1 (QA HALL 7): the playback state machine needs its
        // own gate; the global 70% alone would hide a regression here.
        'lib/hero-playback.ts': {
          statements: 90,
          lines: 90,
          branches: 85,
          functions: 90,
        },
        // DD-MEDIA-01 §7 (Qualis H5): the new security-critical modules keep a
        // stricter documented gate of >=90% lines. media-validation keeps its
        // branch gate lower because the AVIF-unsupported and decode-timeout
        // branches are runtime-dependent.
        'lib/media-validation.ts': {
          lines: 90,
          functions: 90,
        },
        'lib/media-content.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        'lib/admin-auth.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        // DD-CAT-02 section 7: the new review and WhatsApp modules keep the
        // documented >=90% line gate; branches stay at 85 to leave room for
        // runtime-dependent guards.
        'lib/reviews.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        'lib/whatsapp-cta.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        'lib/review-contract.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        // DD-CAT-02 section 7: the SEO/JSON-LD module is public-facing and
        // pure, so it keeps the same >=90% line gate as the other new modules.
        'lib/product-seo.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
        // DD-CAT-02 section 7: the pure event contract is public-facing and
        // must keep the same >=90% line gate as the other new modules.
        'lib/analytics-events.ts': {
          lines: 90,
          branches: 85,
          functions: 90,
        },
      },
    },
  },
});
