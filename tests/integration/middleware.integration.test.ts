import { PrismaClient } from '@prisma/client';
import { NextRequest } from 'next/server';
import { afterEach, afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';
import middleware, {
  setMiddlewareSessionStoreForTests,
} from '../../middleware';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  resetMediaData,
  TEST_HOST,
  TEST_ORIGIN,
} from './helpers/media-admin-harness';

type Installed = ReturnType<typeof installTestRuntime>;
type ErrorBody = { ok: false; error: { code: string; message: string } };

const ENV_KEYS = [
  'MEDIA_ADMIN_ENABLED',
  'ADMIN_DEV_BYPASS',
  'ADMIN_SESSION_SECRET',
  'NEXT_PUBLIC_SITE_URL',
  'NODE_ENV',
] as const;

let prisma: PrismaClient;
let runtime: Installed;
let savedEnv: Record<string, string | undefined>;

// `process.env.NODE_ENV` is typed read-only by @types/node; this narrow cast
// keeps the integration test able to simulate production without `any`.
const mutableEnv = process.env as Record<string, string | undefined>;

function buildRequest(
  path: string,
  options: { method?: string; headers?: Headers } = {},
): NextRequest {
  return new NextRequest(`http://${TEST_HOST}${path}`, {
    method: options.method ?? 'GET',
    headers: options.headers,
  });
}

async function makeCookie(now?: Date): Promise<{ cookie: string; jti: string }> {
  const { record, token } = await createAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    adminId: 'admin',
    userAgent: 'integration',
    now,
  });
  return { cookie: `${ADMIN_SESSION_COOKIE}=${token}`, jti: record.jti };
}

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    if (key === 'MEDIA_ADMIN_ENABLED') mutableEnv[key] = 'true';
    if (key === 'ADMIN_DEV_BYPASS') mutableEnv[key] = 'false';
    if (key === 'ADMIN_SESSION_SECRET') mutableEnv[key] = 'integration-session-secret';
    if (key === 'NEXT_PUBLIC_SITE_URL') mutableEnv[key] = TEST_ORIGIN;
    if (key === 'NODE_ENV') mutableEnv[key] = 'test';
  }

  await resetMediaData(prisma);
  runtime = installTestRuntime(prisma);
  setMiddlewareSessionStoreForTests(runtime.sessionStore);
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete mutableEnv[key];
    else mutableEnv[key] = value;
  }
});

afterAll(async () => {
  setMiddlewareSessionStoreForTests(null);
  await prisma.$disconnect();
});

describe('middleware guard', () => {
  it('redirects unauthenticated admin pages to /admin/login', async () => {
    const response = await middleware(buildRequest('/admin/media'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${TEST_ORIGIN}/admin/login`);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('returns a 401 envelope for unauthenticated API calls', async () => {
    const response = await middleware(buildRequest('/api/v1/media'));

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const payload = (await response.json()) as ErrorBody;
    expect(payload.error.code).toBe('UNAUTHORIZED');
  });

  it('allows a valid session on protected reads', async () => {
    const { cookie } = await makeCookie();
    const headers = adminHeaders({ cookie });

    const response = await middleware(buildRequest('/api/v1/media', { headers }));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects a mutation without the CSRF trio with 403', async () => {
    const { cookie } = await makeCookie();
    const response = await middleware(
      buildRequest('/api/v1/media', {
        method: 'POST',
        headers: new Headers({ cookie }),
      }),
    );

    expect(response.status).toBe(403);
    const payload = (await response.json()) as ErrorBody;
    expect(payload.error.code).toBe('FORBIDDEN');
  });

  it('rejects a mutation with a foreign Origin even when authenticated', async () => {
    const { cookie } = await makeCookie();
    const response = await middleware(
      buildRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie, origin: 'https://evil.example.com' }),
      }),
    );

    expect(response.status).toBe(403);
  });

  it('allows a mutation carrying the custom header and a same-origin Origin', async () => {
    const { cookie } = await makeCookie();

    const response = await middleware(
      buildRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie }),
      }),
    );

    expect(response.status).toBe(200);
  });

  it('rejects a revoked session server-side', async () => {
    const { cookie, jti } = await makeCookie();
    await runtime.sessionStore.revoke(jti, new Date());

    const response = await middleware(
      buildRequest('/api/v1/media', { headers: adminHeaders({ cookie }) }),
    );

    expect(response.status).toBe(401);
  });

  it('rejects an expired session', async () => {
    // Created nine hours ago: the row exists but its 8 h window has passed.
    const { cookie } = await makeCookie(new Date(Date.now() - 9 * 60 * 60 * 1000));

    const response = await middleware(
      buildRequest('/api/v1/media', { headers: adminHeaders({ cookie }) }),
    );

    expect(response.status).toBe(401);
  });

  it('uses 423 ADMIN_DISABLED for APIs and redirects pages when disabled', async () => {
    process.env.MEDIA_ADMIN_ENABLED = 'false';

    const api = await middleware(buildRequest('/api/v1/media'));
    expect(api.status).toBe(423);
    const payload = (await api.json()) as ErrorBody;
    expect(payload.error.code).toBe('ADMIN_DISABLED');
    expect(api.headers.get('cache-control')).toBe('private, no-store');

    const page = await middleware(buildRequest('/admin'));
    expect(page.status).toBe(307);
    expect(page.headers.get('location')).toBe(`${TEST_ORIGIN}/admin/login`);
  });

  it('exempts both login surfaces but still marks them no-store', async () => {
    const page = await middleware(buildRequest('/admin/login'));
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toBe('private, no-store');

    const api = await middleware(buildRequest('/api/v1/admin/login', { method: 'POST' }));
    expect(api.status).toBe(200);
    expect(api.headers.get('cache-control')).toBe('private, no-store');
  });

  it('honors ADMIN_DEV_BYPASS outside production', async () => {
    process.env.ADMIN_DEV_BYPASS = 'true';

    const read = await middleware(
      buildRequest('/api/v1/media', { headers: adminHeaders() }),
    );
    expect(read.status).toBe(200);

    // The bypass also covers mutations, matching the route handlers.
    const mutation = await middleware(
      buildRequest('/api/v1/media', { method: 'POST', headers: new Headers() }),
    );
    expect(mutation.status).toBe(200);
  });

  it('ignores ADMIN_DEV_BYPASS in production', async () => {
    mutableEnv.ADMIN_DEV_BYPASS = 'true';
    mutableEnv.NODE_ENV = 'production';

    const response = await middleware(
      buildRequest('/api/v1/media', { headers: adminHeaders() }),
    );

    expect(response.status).toBe(401);
  });

  it('leaves unprotected routes untouched', async () => {
    const response = await middleware(buildRequest('/'));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBeNull();
  });

  it('protects every documented API prefix', async () => {
    for (const path of [
      '/api/v1/media',
      '/api/v1/home/assignments',
      '/api/v1/products',
      '/api/v1/products/123e4567-e89b-12d3-a456-426614174000',
      '/api/v1/products/123e4567-e89b-12d3-a456-426614174000/gallery',
      '/api/v1/reviews',
      '/api/v1/reviews/123e4567-e89b-12d3-a456-426614174000',
      '/api/v1/admin/logout',
    ]) {
      const response = await middleware(buildRequest(path));
      expect(response.status).toBe(401);
    }
  });

  it('redirects the product admin pages to the login screen', async () => {
    const response = await middleware(buildRequest('/admin/products'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(`${TEST_ORIGIN}/admin/login`);
  });
});
