// DD-MEDIA-01 section 4.6.2 (Rev B3): shared storefront image-source allowlist.
//
// `ProductCard` and the Home media loader must accept local paths (`/...`) and
// absolute URLs on the single configured CDN host, while rejecting every other
// origin. The custom next/image loader is already the single authority for that
// rule (local path, `origin` delivery and `resized` delivery), so this helper
// reuses it instead of duplicating the host/prefix checks.
//
// This module is intentionally free of `server-only` so a Client Component can
// use the predicate without pulling the media runtime into the browser bundle.

import { readMediaDeliveryEnv, resolveMediaImageUrl } from './next-image-loader';

/**
 * True only when `src` is a local path or an absolute URL the loader accepts
 * for the configured host and delivery mode. Protocol-relative URLs, foreign
 * hosts and empty values are rejected by the loader and therefore here too.
 */
export function isAllowedImageSource(src: string | null | undefined): src is string {
  if (typeof src !== 'string' || src.length === 0) return false;
  return resolveMediaImageUrl(src, 1, undefined, readMediaDeliveryEnv()) !== null;
}
