// DD-MEDIA-01 section 4.6.1: admin guard middleware.
//
// Runs in the Node.js runtime (Next.js 15.5+ supports it) because the session
// must be checked against `admin_sessions`: the signed cookie proves possession
// of a jti, but only the registry can prove that the row still exists, is not
// revoked and has not expired (SEC-004, H3). The route handlers repeat the same
// check so a direct invocation never trusts this layer alone.
//
// Policy decisions live in `lib/admin-guard.ts`; this file only resolves the
// session and maps the decision to a NextResponse.

import { PrismaClient } from '@prisma/client';
import { NextResponse, type NextRequest } from 'next/server';

import {
  PrismaAdminSessionStore,
  readSessionToken,
  verifySessionToken,
  type AdminSessionRecord,
  type AdminSessionStore,
} from '@/lib/admin-auth';
import {
  errorEnvelope,
  jsonResponse,
} from '@/lib/admin-errors';
import {
  evaluateAdminGuard,
  isLoginExemptPath,
  isProtectedPath,
  isPublicApiPath,
  type GuardDecision,
} from '@/lib/admin-guard';

export const runtime = 'nodejs';

export const config = {
  matcher: [
    '/admin',
    '/admin/:path*',
    '/api/v1/media',
    '/api/v1/media/:path*',
    '/api/v1/home',
    '/api/v1/home/:path*',
    '/api/v1/products',
    '/api/v1/products/:path*',
    '/api/v1/reviews',
    '/api/v1/reviews/:path*',
    '/api/v1/admin',
    '/api/v1/admin/:path*',
  ],
};

let cachedPrisma: PrismaClient | null = null;
let storeOverride: AdminSessionStore | null = null;

/** Test seam: integration tests inject the ephemeral-database session store. */
export function setMiddlewareSessionStoreForTests(store: AdminSessionStore | null): void {
  storeOverride = store;
}

function sessionStore(): AdminSessionStore {
  if (storeOverride !== null) return storeOverride;
  cachedPrisma ??= new PrismaClient();
  return new PrismaAdminSessionStore(cachedPrisma);
}

/**
 * Returns the current valid session or null. Every failure mode (missing
 * cookie, bad HMAC, unknown jti, revoked row, expired row) collapses to null:
 * the caller treats them identically and never distinguishes them.
 */
async function resolveSession(
  request: NextRequest,
  secret: string,
): Promise<AdminSessionRecord | null> {
  const token = readSessionToken(request.headers.get('cookie'));
  if (token === null) return null;
  const jti = verifySessionToken(token, secret);
  if (jti === null) return null;
  const record = await sessionStore().findByJti(jti);
  if (record === null || record.revokedAt !== null) return null;
  if (record.expiresAt.getTime() <= Date.now()) return null;
  return record;
}

/** Protected responses must never be cached (M3), including redirects. */
function protectedNext(): NextResponse {
  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

function respond(decision: GuardDecision, request: NextRequest): Response {
  if (decision.kind === 'redirect') {
    const response = NextResponse.redirect(new URL(decision.location, request.url), 307);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  if (decision.kind === 'deny') {
    return jsonResponse(errorEnvelope(decision.code, decision.message), {
      status: decision.status,
    });
  }
  return protectedNext();
}

/**
 * Dev-only convenience, identical to the rule in `lib/media-route-utils.ts`:
 * `ADMIN_DEV_BYPASS` is ignored in production, where it must never disable
 * authentication.
 */
function isDevBypassActive(): boolean {
  return (
    process.env.ADMIN_DEV_BYPASS === 'true' && process.env.NODE_ENV !== 'production'
  );
}

export default async function middleware(request: NextRequest): Promise<Response> {
  const { pathname } = request.nextUrl;

  // Login surfaces are exempt from the session gate, but they still carry the
  // no-store policy.
  if (isLoginExemptPath(pathname)) return protectedNext();

  // DD-CAT-02: the exact public review route never resolves an admin session.
  // The route handler owns its own no-store headers and anti-spam checks.
  if (isPublicApiPath(pathname, request.method)) return protectedNext();

  if (!isProtectedPath(pathname)) return NextResponse.next();

  const adminEnabled = process.env.MEDIA_ADMIN_ENABLED === 'true';
  const devBypass = isDevBypassActive();
  const secret = process.env.ADMIN_SESSION_SECRET ?? '';
  const session =
    !devBypass && adminEnabled && secret.length > 0
      ? await resolveSession(request, secret)
      : null;

  const decision = evaluateAdminGuard({
    method: request.method,
    pathname,
    headers: request.headers,
    session,
    adminEnabled,
    devBypass,
    siteUrlFallback: process.env.NEXT_PUBLIC_SITE_URL,
  });

  return respond(decision, request);
}
