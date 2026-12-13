// DD-MEDIA-01 sections 4.5.1/4.5.2 (amended): next/image delivery loader.
//
// Next 15 disables the built-in optimizer when `images.loader !== 'default'`,
// so a loader that emits `/_next/image` only works while the optimizer is
// active. `next.config.ts` therefore keeps `images.loader: 'default'` and
// installs this file as the image loader through a resolve alias. The loader
// then has three delivery paths:
//   1. Local `/...` path  -> Next.js optimizer (`/_next/image?url=...&w=...&q=...`).
//   2. Absolute URL on the single allowed CDN host whose path is the canonical
//      object key `/media/<uuid>/original.<ext>`:
//        - `origin`  -> Next.js optimizer over the origin URL.
//        - `resized` -> Cloudflare Image Resizing URL with `onerror=redirect`
//          as the fallback to the original object (served directly, no double
//          optimization).
//   3. Anything else -> rejected (null): no disallowed host is ever emitted.
//
// The allowlist compares the full `host` (hostname + port) exactly, so a suffix
// such as `<host>.evil.test` never matches. Only HTTPS origins are accepted.
// The path is matched against the raw `URL.pathname` (percent-encoding kept), so
// encoded separators/traversal (`/media/..%2f..%2fsecret`) never validate.

export type MediaImageLoaderProps = {
  src: string;
  width: number;
  quality?: number;
};

export type MediaDeliveryEnv = {
  mediaHost: string;
  deliveryMode: 'origin' | 'resized';
};

import { parseMediaCdnHost } from './media-host';

export const DEFAULT_IMAGE_QUALITY = 75;

// Canonical CDN object path (DD-MEDIA-01 section 4.4.3): `/media/<uuid>/original.<ext>`.
// The UUID shape is enforced (not any 36-char string) so a crafted key can never
// smuggle separators or traversal through the optimizer or Cloudflare. Case
// handling mirrors `MEDIA_RULES.storageKeyPattern` in `lib/media-content.ts`.
const MEDIA_OBJECT_PATTERN =
  /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/original\.(?:jpg|png|webp|avif)$/i;

/**
 * Reads the delivery flags. Defaults match the design: `origin`.
 *
 * `NEXT_PUBLIC_MEDIA_DELIVERY_MODE` is the client-safe mirror of the
 * server-only `MEDIA_DELIVERY_MODE` (see `next.config.ts`); it is read first so
 * SSR and hydration agree. The server variable remains the source of truth for
 * the API/runtime.
 */
export function readMediaDeliveryEnv(
  env?: Record<string, string | undefined>,
): MediaDeliveryEnv {
  // `env` is optional so the Next.js loader can call this with no arguments.
  // When it is omitted, the ambient `process.env` is used; on the client the
  // `NEXT_PUBLIC_*` literals are inlined by DefinePlugin, while a runtime
  // property access on the client `process` polyfill (`env = {}`) would
  // silently yield an empty host and the `origin` mode, so SSR and the client
  // would disagree. Callers that pass an explicit object (tests) never fall
  // back to the ambient environment.
  const ambient = env === undefined;
  const source = env ?? process.env;
  const mediaHost =
    source.NEXT_PUBLIC_MEDIA_CDN_HOST ??
    (ambient ? (process.env.NEXT_PUBLIC_MEDIA_CDN_HOST ?? '') : '');
  const publicMode =
    source.NEXT_PUBLIC_MEDIA_DELIVERY_MODE ??
    (ambient ? process.env.NEXT_PUBLIC_MEDIA_DELIVERY_MODE : undefined);
  const resized = publicMode === 'resized' || source.MEDIA_DELIVERY_MODE === 'resized';
  return {
    mediaHost,
    deliveryMode: resized ? 'resized' : 'origin',
  };
}

function normalizeQuality(quality: number | undefined): number {
  return quality === undefined || !Number.isFinite(quality)
    ? DEFAULT_IMAGE_QUALITY
    : quality;
}

function nextOptimizerUrl(src: string, width: number, quality: number): string {
  return `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=${quality}`;
}

function parseAllowedMediaUrl(
  src: string,
  env: MediaDeliveryEnv,
): { baseOrigin: string; pathname: string } | null {
  // Same parser as the CSP and the next/image allowlist: a bare hostname only.
  const configured = parseMediaCdnHost(env.mediaHost);
  if (!configured.ok) return null;

  let candidate: URL;
  try {
    candidate = new URL(src);
  } catch {
    return null;
  }

  if (candidate.protocol !== 'https:') return null;
  if (candidate.username.length > 0 || candidate.password.length > 0) return null;
  // The configured value has no port, so a candidate with one can never match.
  if (candidate.port.length > 0) return null;
  if (candidate.hostname.toLowerCase() !== configured.hostname) return null;
  if (!MEDIA_OBJECT_PATTERN.test(candidate.pathname)) return null;

  return { baseOrigin: `https://${configured.hostname}`, pathname: candidate.pathname };
}

/**
 * Resolves the delivery URL, or returns `null` when the source is not allowed.
 * Exported for unit tests; the default export below is the Next.js loader and
 * maps a rejection to an empty `src` so no foreign URL is rendered.
 */
export function resolveMediaImageUrl(
  src: string,
  width: number,
  quality: number | undefined,
  env: MediaDeliveryEnv,
): string | null {
  if (typeof src !== 'string' || src.length === 0) return null;
  const resolvedQuality = normalizeQuality(quality);

  // Protocol-relative URLs must never be treated as local paths: handing
  // `//evil.test/x` to the optimizer could make it fetch a foreign origin.
  if (src.startsWith('//')) return null;

  if (src.startsWith('/')) {
    return nextOptimizerUrl(src, width, resolvedQuality);
  }

  const parsed = parseAllowedMediaUrl(src, env);
  if (parsed === null) return null;

  if (env.deliveryMode === 'resized') {
    const base = parsed.baseOrigin.replace(/\/+$/, '');
    return `${base}/cdn-cgi/image/width=${width},quality=${resolvedQuality},format=auto,onerror=redirect${parsed.pathname}`;
  }

  return nextOptimizerUrl(src, width, resolvedQuality);
}

export default function nextImageLoader(props: MediaImageLoaderProps): string {
  const url = resolveMediaImageUrl(
    props.src,
    props.width,
    props.quality,
    readMediaDeliveryEnv(),
  );
  return url ?? '';
}
