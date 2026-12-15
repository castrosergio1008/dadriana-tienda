// DD-MEDIA-01 section 4.6.1: pure admin guard policy used by middleware.ts.
//
// The middleware adapter resolves the session from `admin_sessions` (database);
// this module decides, from request facts only, whether the request is allowed,
// redirected to the login page or denied. Keeping the policy pure makes every
// branch unit-testable without the Edge runtime or a database.
//
// Protected surfaces:
//   - `/admin/:path*` except `/admin/login`
//   - `/api/v1/media`, `/api/v1/home`, `/api/v1/admin` (login exempt)
//
// Response mapping is intentionally explicit: an HTML page redirects to
// `/admin/login`, while an API call receives a JSON 401/403 envelope.

import { ApiError } from './admin-errors';
import {
  assertSafeMutationRequest,
  deriveExpectedOrigin,
  type AdminSessionRecord,
} from './admin-auth';

export const ADMIN_LOGIN_PATH = '/admin/login';
export const PROTECTED_API_PREFIXES = [
  '/api/v1/media',
  '/api/v1/home',
  '/api/v1/products',
  '/api/v1/reviews',
  '/api/v1/admin',
] as const;

/**
 * DD-CAT-02 section 4.4.3: the only (method, path) pairs that bypass the admin
 * guard. The pattern is anchored, has no wildcards and only allows POST, so
 * `GET /api/v1/products/:id` and every admin route stay protected.
 */
export const PUBLIC_API_ROUTES: ReadonlyArray<{ method: 'POST'; pattern: RegExp }> = [
  { method: 'POST', pattern: /^\/api\/v1\/products\/[A-Za-z0-9_-]{1,180}\/reviews$/ },
];

/** True only for an exact public route pair (method + anchored path). */
export function isPublicApiPath(pathname: string, method: string): boolean {
  const normalized = method.toUpperCase();
  return PUBLIC_API_ROUTES.some(
    (route) => route.method === normalized && route.pattern.test(pathname),
  );
}

export type GuardDenyCode = 'UNAUTHORIZED' | 'FORBIDDEN' | 'ADMIN_DISABLED';

export type GuardDecision =
  | { kind: 'allow' }
  | { kind: 'redirect'; location: string }
  | { kind: 'deny'; status: number; code: GuardDenyCode; message: string };

export type GuardContext = {
  method: string;
  pathname: string;
  headers: Headers;
  /** A valid, non-revoked, non-expired `AdminSession`; null when unauthenticated. */
  session: AdminSessionRecord | null;
  adminEnabled: boolean;
  /**
   * Dev-only convenience (`ADMIN_DEV_BYPASS` outside production). It is the same
   * rule the route handlers apply; it never applies in production.
   */
  devBypass: boolean;
  /** Only used when the Host header is absent (tests). */
  siteUrlFallback?: string;
};

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** True for `/admin` and `/admin/<anything>`. */
export function isAdminPagePath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * Login surfaces are exempt from the authentication gate: requiring a session
 * there would make logging in impossible. Their own routes still enforce the
 * CSRF/Origin guard and `MEDIA_ADMIN_ENABLED` (F1), so the exemption is scoped
 * to the middleware's session requirement only.
 */
export function isLoginExemptPath(pathname: string): boolean {
  return pathname === ADMIN_LOGIN_PATH || pathname === '/api/v1/admin/login';
}

export function isProtectedApiPath(pathname: string): boolean {
  return PROTECTED_API_PREFIXES.some((prefix) => hasPathPrefix(pathname, prefix));
}

export function isProtectedPath(pathname: string): boolean {
  return isAdminPagePath(pathname) || isProtectedApiPath(pathname);
}

export function isMutation(method: string): boolean {
  const normalized = method.toUpperCase();
  return normalized !== 'GET' && normalized !== 'HEAD' && normalized !== 'OPTIONS';
}

function unauthorized(): GuardDecision {
  return {
    kind: 'deny',
    status: 401,
    code: 'UNAUTHORIZED',
    message: 'An authenticated admin session is required.',
  };
}

function csrfForbidden(): GuardDecision {
  return {
    kind: 'deny',
    status: 403,
    code: 'FORBIDDEN',
    message: 'The request origin is not allowed.',
  };
}

export function evaluateAdminGuard(context: GuardContext): GuardDecision {
  const { method, pathname, session } = context;

  // Exact public allowlist (DD-CAT-02): only POST review submission. It is
  // checked before the protected-prefix test so the route can live under
  // `/api/v1/products/*` without exposing the admin surface.
  if (isPublicApiPath(pathname, method)) {
    return { kind: 'allow' };
  }

  if (!isProtectedPath(pathname) || isLoginExemptPath(pathname)) {
    return { kind: 'allow' };
  }

  const isPage = isAdminPagePath(pathname);

  // Fail closed when the flag is off. APIs use the same 423/ADMIN_DISABLED code
  // as the route handlers; pages keep redirecting to the login screen.
  if (!context.adminEnabled) {
    return isPage
      ? { kind: 'redirect', location: ADMIN_LOGIN_PATH }
      : {
          kind: 'deny',
          status: 423,
          code: 'ADMIN_DISABLED',
          message: 'The media admin is disabled.',
        };
  }

  if (!context.devBypass && session === null) {
    return isPage
      ? { kind: 'redirect', location: ADMIN_LOGIN_PATH }
      : unauthorized();
  }

  // Every mutation carries the SameSite=Strict cookie, so it also needs the
  // custom header plus a same-origin Origin/Sec-Fetch-Site pair (M1). The
  // dev-only bypass skips this exactly like the route handlers do.
  if (!context.devBypass && isMutation(method)) {
    const expectedOrigin = deriveExpectedOrigin(
      context.headers,
      context.siteUrlFallback ?? process.env.NEXT_PUBLIC_SITE_URL,
    );
    try {
      assertSafeMutationRequest(context.headers, expectedOrigin);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) return csrfForbidden();
      throw error;
    }
  }

  return { kind: 'allow' };
}
