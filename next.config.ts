import path from 'node:path';

import type { NextConfig } from 'next';

import { parseMediaCdnHost } from './lib/media-host';

// CSP is intentionally report-only: it is NEVER promoted to `enforce` here.
// No report-uri is set because DD-HOME-02 forbids Route Handlers on the Home,
// so no reporting endpoint exists in this app. `enforce` stays BLOCKED until a
// new design doc defines a no-PII reporting endpoint, seven days of evidence
// are collected and forge-sentinel + forge-infra both sign off. `style-src
// 'unsafe-inline'` is a documented temporary exception until nonces or hashes
// replace it.
// Single source of truth for the public media host (M6): the CSP, the
// next/image allowlist and `lib/next-image-loader.ts` all parse the same
// variable through `parseMediaCdnHost`, which requires a bare hostname. A
// non-empty malformed value fails the build instead of silently producing a
// wrong `img-src`/allowlist entry.
const parsedMediaHost = parseMediaCdnHost(process.env.NEXT_PUBLIC_MEDIA_CDN_HOST);
if (!parsedMediaHost.ok && parsedMediaHost.reason !== 'missing' && parsedMediaHost.reason !== 'empty') {
  throw new Error(
    `Invalid NEXT_PUBLIC_MEDIA_CDN_HOST (${parsedMediaHost.reason}): expected a bare hostname, e.g. assets.example.com`,
  );
}
const mediaCdnHost = parsedMediaHost.ok ? parsedMediaHost.hostname : '';
const mediaImgSource = mediaCdnHost.length > 0 ? ` https://${mediaCdnHost}` : '';

// Turnstile (C1) loads its challenge script from Cloudflare and renders the
// challenge inside a cross-origin iframe. `script-src` covers the api.js
// bootstrap and every same-origin sub-script it pulls in; `frame-src` covers
// the challenge frame. `connect-src`/`img-src` were evaluated and deliberately
// stay closed: the parent document makes no cross-origin XHR/fetch or image
// request for the widget, and iframe subresources are governed by the framed
// origin's own CSP, so widening them would buy nothing.
const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' ${TURNSTILE_ORIGIN}`,
  "style-src 'self' 'unsafe-inline'",
  // Report-only stays report-only (N-12); only the CDN host is added (M6).
  `img-src 'self'${mediaImgSource} data:`,
  "font-src 'self'",
  "connect-src 'self'",
  `frame-src ${TURNSTILE_ORIGIN}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join('; ');

// DD-CAT-02 section 4.5.4: the whole site is `noindex` until launch. The
// single STORE_INDEXABLE switch omits the header when the store is ready, so
// the PDP and the Home become indexable without a code change. The admin
// layout keeps its own `robots: { index: false }` either way.
const securityHeaders = [
  ...(process.env.STORE_INDEXABLE === 'true'
    ? []
    : [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }]),
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=31536000; includeSubDomains',
  },
  { key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicy },
];

// Next 15 disables the built-in optimizer when `images.loader !== 'default'`
// (`next/dist/server/next-server.js`: `if (imagesConfig.loader !== 'default' ||
// imagesConfig.unoptimized) render404`). A custom loader therefore cannot emit
// `/_next/image` URLs at all: every optimized request would 404. The delivery
// rules stay in `lib/next-image-loader.ts`, but the file is installed as the
// image loader through the resolve alias below while `images.loader` stays
// `default`. This keeps the optimizer enabled and lets the loader emit both
// `/_next/image` (local paths and `origin` delivery) and direct Cloudflare Image
// Resizing URLs (`resized` delivery, no double optimization).
//
// The alias targets the same module Next itself aliases for `images.loaderFile`
// (`next/dist/build/create-compiler-aliases.js`). It is pinned by the Next
// version range in `package.json` (`>=15.5.29 <16`) and covered by the image
// smoke test; if a future Next minor changes the specifier, `next/image` falls
// back to the default loader (local/origin keep working, `resized` needs a new
// amendment).
const mediaImageLoaderFile = path.resolve(__dirname, 'lib/next-image-loader.ts');

// The loader runs on the server and on the client (srcset is computed during
// hydration), so SSR and client must agree on the delivery mode. `NEXT_PUBLIC_*`
// is inlined into the browser bundle; `MEDIA_DELIVERY_MODE` is the single
// server-side source of truth and is mirrored here for the client.
const mediaDeliveryMode = process.env.MEDIA_DELIVERY_MODE === 'resized' ? 'resized' : 'origin';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: {
    NEXT_PUBLIC_MEDIA_DELIVERY_MODE: mediaDeliveryMode,
  },
  images: {
    // `default` keeps the Next.js optimizer reachable. The actual delivery
    // rules live in `lib/next-image-loader.ts` (see the alias below).
    loader: 'default',
    formats: ['image/avif', 'image/webp'],
    // Seven widths -> seven unique transformations per image (cost model,
    // section 4.3.4). The allowlist mirrors the CSP host exactly.
    deviceSizes: [320, 640, 768, 1024, 1280, 1440, 1920],
    ...(mediaCdnHost.length > 0
      ? { remotePatterns: [{ protocol: 'https' as const, hostname: mediaCdnHost }] }
      : {}),
  },
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      'next/dist/shared/lib/image-loader': mediaImageLoaderFile,
    };
    // DD-CAT-02: `lib/admin-api.ts` is imported by every admin screen and was
    // being inlined (error dictionary + fetch helpers) into each route chunk,
    // which pushed the global gzip budget over its 300 KB gate. Force one
    // shared chunk: the module is client-safe and stateless, so sharing it is
    // behaviour-neutral and only removes duplication. The budget itself is
    // unchanged.
    config.optimization = config.optimization ?? {};
    const previousSplitChunks = config.optimization.splitChunks;
    config.optimization.splitChunks = {
      ...(typeof previousSplitChunks === 'object' ? previousSplitChunks : {}),
      cacheGroups: {
        ...(typeof previousSplitChunks === 'object'
          ? (previousSplitChunks.cacheGroups ?? {})
          : {}),
        adminApi: {
          test: /[\\/]lib[\\/]admin-api\.ts$/,
          name: 'admin-api-shared',
          chunks: 'all',
          enforce: true,
          priority: 20,
        },
      },
    };
    return config;
  },
  turbopack: {
    resolveAlias: {
      'next/dist/shared/lib/image-loader': './lib/next-image-loader.ts',
    },
  },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
