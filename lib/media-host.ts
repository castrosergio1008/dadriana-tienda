// DD-MEDIA-01 section 4.5.2 (M6): single parser for NEXT_PUBLIC_MEDIA_CDN_HOST.
//
// One shared rule for the CSP source, the next/image allowlist and the custom
// loader: the variable is a bare public hostname (no scheme, no path, no query,
// no port, no userinfo). Validating it in one place keeps the three consumers
// from drifting apart, and rejecting anything else fails closed instead of
// producing a wrong `img-src`/allowlist entry.

export type MediaHostParseError =
  | 'missing'
  | 'empty'
  | 'scheme'
  | 'userinfo'
  | 'path'
  | 'query'
  | 'port'
  | 'invalid';

export type MediaHostParseResult =
  | { ok: true; hostname: string }
  | { ok: false; reason: MediaHostParseError };

// RFC 1123 hostname: labels of 1-63 characters, total length <= 253, no
// leading/trailing hyphen. Wildcards are deliberately not supported.
const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

/**
 * Parses the configured media host. A missing or empty value is reported
 * separately from a malformed one so build-time configuration can distinguish
 * "not configured yet" from "misconfigured".
 */
export function parseMediaCdnHost(value: string | undefined): MediaHostParseResult {
  if (value === undefined) return { ok: false, reason: 'missing' };
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'empty' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return { ok: false, reason: 'scheme' };
  if (trimmed.includes('@')) return { ok: false, reason: 'userinfo' };
  if (trimmed.includes('/')) return { ok: false, reason: 'path' };
  if (trimmed.includes('?') || trimmed.includes('#')) return { ok: false, reason: 'query' };
  // A colon in a bare hostname can only be a port separator (IPv6 literals are
  // brackets and rejected by the hostname pattern below).
  if (trimmed.includes(':')) return { ok: false, reason: 'port' };
  if (!HOSTNAME_PATTERN.test(trimmed)) return { ok: false, reason: 'invalid' };
  return { ok: true, hostname: trimmed.toLowerCase() };
}
