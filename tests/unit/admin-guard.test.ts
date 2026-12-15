import { describe, expect, it } from 'vitest';

import {
  evaluateAdminGuard,
  isAdminPagePath,
  isLoginExemptPath,
  isMutation,
  isProtectedApiPath,
  isProtectedPath,
  isPublicApiPath,
  PUBLIC_API_ROUTES,
} from '../../lib/admin-guard';
import type { AdminSessionRecord } from '../../lib/admin-auth';

const ORIGIN = 'http://localhost:3000';

function session(): AdminSessionRecord {
  return {
    jti: '123e4567-e89b-12d3-a456-426614174000',
    adminId: 'admin',
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    userAgent: null,
    createdAt: new Date(),
  };
}

function safeHeaders(): Headers {
  return new Headers({
    'x-admin-request': '1',
    origin: ORIGIN,
    'sec-fetch-site': 'same-origin',
    host: 'localhost:3000',
  });
}

function context(overrides: Partial<Parameters<typeof evaluateAdminGuard>[0]> = {}) {
  return {
    method: 'GET',
    pathname: '/api/v1/media',
    headers: new Headers({ host: 'localhost:3000' }),
    session: session(),
    adminEnabled: true,
    devBypass: false,
    siteUrlFallback: ORIGIN,
    ...overrides,
  };
}

describe('path classification', () => {
  it('classifies admin pages and the login exception', () => {
    expect(isAdminPagePath('/admin')).toBe(true);
    expect(isAdminPagePath('/admin/media')).toBe(true);
    expect(isAdminPagePath('/administrator')).toBe(false);
    expect(isLoginExemptPath('/admin/login')).toBe(true);
    expect(isLoginExemptPath('/api/v1/admin/login')).toBe(true);
    expect(isLoginExemptPath('/admin/media')).toBe(false);
  });

  it('classifies the protected API prefixes with a segment boundary', () => {
    expect(isProtectedApiPath('/api/v1/media')).toBe(true);
    expect(isProtectedApiPath('/api/v1/media/123')).toBe(true);
    expect(isProtectedApiPath('/api/v1/home/assignments')).toBe(true);
    expect(isProtectedApiPath('/api/v1/products')).toBe(true);
    expect(isProtectedApiPath('/api/v1/products/123')).toBe(true);
    expect(isProtectedApiPath('/api/v1/products/123/gallery')).toBe(true);
    expect(isProtectedApiPath('/api/v1/reviews')).toBe(true);
    expect(isProtectedApiPath('/api/v1/reviews/123')).toBe(true);
    expect(isProtectedApiPath('/api/v1/admin/logout')).toBe(true);
    expect(isProtectedApiPath('/api/v1/medias')).toBe(false);
    expect(isProtectedApiPath('/api/v1/productss')).toBe(false);
    expect(isProtectedApiPath('/api/v1/adminx')).toBe(false);
    expect(isProtectedPath('/')).toBe(false);
  });
});

describe('public API allowlist (DD-CAT-02)', () => {
  it('exposes exactly one POST route', () => {
    expect(PUBLIC_API_ROUTES).toHaveLength(1);
    expect(PUBLIC_API_ROUTES[0]).toMatchObject({ method: 'POST' });
  });

  it('allows only POST /api/v1/products/:slug/reviews', () => {
    expect(isPublicApiPath('/api/v1/products/crema-facial/reviews', 'POST')).toBe(true);
    expect(isPublicApiPath('/api/v1/products/crema-facial/reviews', 'post')).toBe(true);
    expect(isPublicApiPath('/api/v1/products/Crema_2/reviews', 'POST')).toBe(true);
  });

  it('keeps every other route protected', () => {
    const protectedPaths: Array<[string, string]> = [
      ['/api/v1/products', 'POST'],
      ['/api/v1/products/abc', 'GET'],
      ['/api/v1/products/abc', 'PATCH'],
      ['/api/v1/products/abc/gallery', 'PUT'],
      ['/api/v1/products/abc/reviews', 'GET'],
      ['/api/v1/products/abc/reviews', 'PUT'],
      ['/api/v1/products/abc/reviews/extra', 'POST'],
      ['/api/v1/products//reviews', 'POST'],
      ['/api/v1/reviews', 'GET'],
      ['/api/v1/reviews/123', 'PATCH'],
    ];
    for (const [pathname, method] of protectedPaths) {
      expect(isPublicApiPath(pathname, method), `${method} ${pathname}`).toBe(false);
    }
  });

  it('bypasses the guard only for the exact public pair', () => {
    expect(
      evaluateAdminGuard(
        context({
          method: 'POST',
          pathname: '/api/v1/products/crema-facial/reviews',
          session: null,
          headers: new Headers(),
        }),
      ),
    ).toEqual({ kind: 'allow' });

    expect(
      evaluateAdminGuard(
        context({
          method: 'GET',
          pathname: '/api/v1/products/crema-facial/reviews',
          session: null,
          headers: new Headers(),
        }),
      ),
    ).toMatchObject({ kind: 'deny', status: 401 });
  });
});

describe('isMutation', () => {
  it('treats only safe methods as non-mutating', () => {
    expect(isMutation('GET')).toBe(false);
    expect(isMutation('HEAD')).toBe(false);
    expect(isMutation('OPTIONS')).toBe(false);
    expect(isMutation('post')).toBe(true);
    expect(isMutation('DELETE')).toBe(true);
  });
});

describe('evaluateAdminGuard', () => {
  it('allows unprotected paths without a session', () => {
    expect(
      evaluateAdminGuard(context({ pathname: '/', session: null })),
    ).toEqual({ kind: 'allow' });
  });

  it('exempts both login surfaces even when the admin is disabled', () => {
    expect(
      evaluateAdminGuard({
        method: 'POST',
        pathname: '/api/v1/admin/login',
        headers: new Headers(),
        session: null,
        adminEnabled: false,
        devBypass: false,
        siteUrlFallback: ORIGIN,
      }),
    ).toEqual({ kind: 'allow' });
  });

  it('redirects an admin page to the login screen when unauthenticated', () => {
    expect(
      evaluateAdminGuard(context({ pathname: '/admin/media', session: null })),
    ).toEqual({ kind: 'redirect', location: '/admin/login' });
  });

  it('returns a 401 envelope decision for an unauthenticated API call', () => {
    const decision = evaluateAdminGuard(context({ session: null }));

    expect(decision).toMatchObject({
      kind: 'deny',
      status: 401,
      code: 'UNAUTHORIZED',
    });
  });

  it('uses the handler 423 code for APIs and redirects pages when disabled', () => {
    expect(
      evaluateAdminGuard(context({ pathname: '/admin', adminEnabled: false })),
    ).toEqual({ kind: 'redirect', location: '/admin/login' });
    expect(
      evaluateAdminGuard(context({ adminEnabled: false })),
    ).toMatchObject({ kind: 'deny', status: 423, code: 'ADMIN_DISABLED' });
  });

  it('honors the dev bypass without a session, including on mutations', () => {
    const bypass = context({ method: 'POST', session: null, devBypass: true });

    expect(evaluateAdminGuard(bypass)).toEqual({ kind: 'allow' });
  });

  it('never lets the dev bypass override a disabled admin', () => {
    expect(
      evaluateAdminGuard(
        context({ session: null, devBypass: true, adminEnabled: false }),
      ),
    ).toMatchObject({ kind: 'deny', status: 423, code: 'ADMIN_DISABLED' });
  });

  it('allows a valid session on a safe method without CSRF headers', () => {
    expect(evaluateAdminGuard(context())).toEqual({ kind: 'allow' });
  });

  it('requires x-admin-request, Origin and Sec-Fetch-Site on mutations', () => {
    const base = context({ method: 'POST', headers: safeHeaders() });
    expect(evaluateAdminGuard(base)).toEqual({ kind: 'allow' });

    const missingHeader = evaluateAdminGuard(
      context({
        method: 'POST',
        headers: new Headers({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' }),
      }),
    );
    expect(missingHeader).toMatchObject({ kind: 'deny', status: 403, code: 'FORBIDDEN' });

    const foreignOrigin = evaluateAdminGuard(
      context({
        method: 'POST',
        headers: new Headers({
          'x-admin-request': '1',
          origin: 'https://evil.example.com',
          'sec-fetch-site': 'same-origin',
        }),
      }),
    );
    expect(foreignOrigin).toMatchObject({ kind: 'deny', status: 403 });

    const crossSite = evaluateAdminGuard(
      context({
        method: 'POST',
        headers: new Headers({
          'x-admin-request': '1',
          origin: ORIGIN,
          'sec-fetch-site': 'cross-site',
        }),
      }),
    );
    expect(crossSite).toMatchObject({ kind: 'deny', status: 403 });
  });

  it('rejects a mutation without an Origin header', () => {
    const decision = evaluateAdminGuard(
      context({
        method: 'DELETE',
        headers: new Headers({
          'x-admin-request': '1',
          'sec-fetch-site': 'same-origin',
        }),
      }),
    );

    expect(decision).toMatchObject({ kind: 'deny', status: 403 });
  });

  it('does not require CSRF for HEAD requests', () => {
    expect(
      evaluateAdminGuard(
        context({ method: 'HEAD', pathname: '/api/v1/home/assignments' }),
      ),
    ).toEqual({ kind: 'allow' });
  });
});
