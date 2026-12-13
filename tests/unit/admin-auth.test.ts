import { describe, expect, it } from 'vitest';

import {
  ADMIN_SESSION_COOKIE,
  assertPasswordPolicy,
  assertSafeMutationRequest,
  buildClearSessionCookie,
  buildSessionCookie,
  createAdminSession,
  deriveExpectedOrigin,
  getClientIp,
  hashAdminPassword,
  hashIp,
  InMemoryAdminSessionStore,
  loginAdmin,
  logoutAdmin,
  PASSWORD_MAX_LENGTH,
  readSessionToken,
  readUserAgent,
  requireAdminSession,
  SESSION_MAX_AGE_SECONDS,
  signSessionToken,
  truncateUserAgent,
  USER_AGENT_MAX_LENGTH,
  verifyPassword,
  validateReturnTo,
  verifySessionToken,
  verifyTurnstile,
} from '../../lib/admin-auth';
import { InMemoryRateLimitStore } from '../../lib/media-rate-limit';

const SECRET = 'unit-test-secret-please-ignore';
const SALT = 'unit-test-ip-salt';
const USERNAME = 'admin';
const PASSWORD = 'correct-horse-battery-staple';

async function makePasswordHash(password: string): Promise<string> {
  return hashAdminPassword(password);
}

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

function cookieFor(token: string): string {
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

describe('password policy and bcrypt cost 12', () => {
  it('enforces the minimum length, the common-password list and the KDF cap', () => {
    expect(() => assertPasswordPolicy('short')).toThrow();
    expect(() => assertPasswordPolicy('Password')).toThrow();
    expect(() => assertPasswordPolicy('admin12345678')).toThrow();
    expect(() => assertPasswordPolicy('x'.repeat(PASSWORD_MAX_LENGTH + 1))).toThrow();
    expect(() => assertPasswordPolicy(PASSWORD)).not.toThrow();
  });

  it('produces a cost-12 hash that verifies', async () => {
    const hash = await makePasswordHash(PASSWORD);
    expect(hash).toMatch(/^\$2[aby]\$12\$/);
    expect(verifyPassword(PASSWORD, hash)).toBe(true);
    expect(verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('fails closed on a malformed hash or an over-long password', () => {
    expect(verifyPassword(PASSWORD, 'not-a-bcrypt-hash')).toBe(false);
    expect(verifyPassword('x'.repeat(PASSWORD_MAX_LENGTH + 1), 'hash')).toBe(false);
  });
});

describe('session token signature', () => {
  const jti = '123e4567-e89b-12d3-a456-426614174000';

  it('round-trips a signed jti', () => {
    const token = signSessionToken(jti, SECRET);
    expect(verifySessionToken(token, SECRET)).toBe(jti);
  });

  it('rejects a tampered signature, a wrong secret and a non-uuid jti', () => {
    const token = signSessionToken(jti, SECRET);
    const [payload, signature] = token.split('.');
    expect(verifySessionToken(`${payload}.${signature}AAAA`, SECRET)).toBeNull();
    expect(verifySessionToken(token, 'other-secret')).toBeNull();
    expect(verifySessionToken(signSessionToken('not-a-uuid', SECRET), SECRET)).toBeNull();
    expect(verifySessionToken('', SECRET)).toBeNull();
    expect(verifySessionToken('no-separator', SECRET)).toBeNull();
  });
});

describe('cookie format', () => {
  it('uses the __Host- prefix contract: Secure, Path=/, no Domain, SameSite=Strict', () => {
    const cookie = buildSessionCookie('token-value');
    expect(cookie).toContain('__Host-admin_session=token-value');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
    expect(cookie).not.toContain('Domain=');
  });

  it('clears the cookie with Max-Age=0', () => {
    expect(buildClearSessionCookie()).toContain('Max-Age=0');
  });

  it('reads the session cookie and ignores unrelated cookies', () => {
    expect(readSessionToken(cookieFor('abc'))).toBe('abc');
    expect(readSessionToken(`other=1; ${cookieFor('abc')}; x=y`)).toBe('abc');
    expect(readSessionToken('other=1')).toBeNull();
    expect(readSessionToken(null)).toBeNull();
    expect(readSessionToken(`${ADMIN_SESSION_COOKIE}=`)).toBeNull();
  });
});

describe('session lifecycle against AdminSession', () => {
  it('creates a session valid for 8 hours and resolves it from the cookie', async () => {
    const store = new InMemoryAdminSessionStore();
    const now = new Date('2026-12-11T12:00:00.000Z');
    const { record, token } = await createAdminSession({
      store,
      secret: SECRET,
      adminId: USERNAME,
      userAgent: 'vitest',
      now,
    });
    expect(record.expiresAt.toISOString()).toBe('2026-12-11T20:00:00.000Z');

    const resolved = await requireAdminSession({
      store,
      secret: SECRET,
      cookieHeader: cookieFor(token),
      now,
    });
    expect(resolved.jti).toBe(record.jti);
    expect(resolved.revokedAt).toBeNull();
  });

  it('rejects a forged, expired, revoked or absent session', async () => {
    const store = new InMemoryAdminSessionStore();
    const now = new Date('2026-12-11T12:00:00.000Z');
    const { record, token } = await createAdminSession({
      store,
      secret: SECRET,
      adminId: USERNAME,
      userAgent: null,
      now,
    });

    await expect(
      requireAdminSession({
        store,
        secret: SECRET,
        cookieHeader: cookieFor(signSessionToken(record.jti, 'wrong-secret')),
        now,
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    await expect(
      requireAdminSession({
        store,
        secret: SECRET,
        cookieHeader: null,
        now,
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    await expect(
      requireAdminSession({
        store,
        secret: SECRET,
        cookieHeader: cookieFor(token),
        now: new Date(now.getTime() + 9 * 60 * 60 * 1000),
      }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    await store.revoke(record.jti, now);
    await expect(
      requireAdminSession({ store, secret: SECRET, cookieHeader: cookieFor(token), now }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('fails closed when the session secret is empty', async () => {
    const store = new InMemoryAdminSessionStore();
    await expect(
      createAdminSession({ store, secret: '', adminId: 'admin', userAgent: null }),
    ).rejects.toMatchObject({ code: 'INTERNAL' });
    await expect(
      requireAdminSession({ store, secret: '', cookieHeader: cookieFor('x') }),
    ).rejects.toMatchObject({ code: 'INTERNAL' });
    await expect(
      logoutAdmin({ store, secret: '', cookieHeader: cookieFor('x') }),
    ).rejects.toMatchObject({ code: 'INTERNAL' });
  });

  it('logout revokes server-side and is a no-op for an invalid cookie', async () => {
    const store = new InMemoryAdminSessionStore();
    const now = new Date('2026-12-11T12:00:00.000Z');
    const { record, token } = await createAdminSession({
      store,
      secret: SECRET,
      adminId: USERNAME,
      userAgent: null,
      now,
    });

    await logoutAdmin({ store, secret: SECRET, cookieHeader: cookieFor(token), now });
    const afterLogout = await store.findByJti(record.jti);
    expect(afterLogout?.revokedAt).not.toBeNull();

    await expect(
      logoutAdmin({ store, secret: SECRET, cookieHeader: 'garbage', now }),
    ).resolves.toBeUndefined();
    await expect(
      logoutAdmin({ store, secret: SECRET, cookieHeader: null, now }),
    ).resolves.toBeUndefined();
  });
});

describe('CSRF / Origin guard', () => {
  const expected = 'https://admin.example.com';

  it('accepts a same-origin admin request', () => {
    expect(() =>
      assertSafeMutationRequest(
        headers({
          'x-admin-request': '1',
          origin: expected,
          'sec-fetch-site': 'same-origin',
        }),
        expected,
      ),
    ).not.toThrow();
  });

  it('accepts a navigation request (Sec-Fetch-Site: none)', () => {
    expect(() =>
      assertSafeMutationRequest(
        headers({ 'x-admin-request': '1', origin: expected, 'sec-fetch-site': 'none' }),
        expected,
      ),
    ).not.toThrow();
  });

  it('rejects a missing x-admin-request header', () => {
    expect(() =>
      assertSafeMutationRequest(
        headers({ origin: expected, 'sec-fetch-site': 'same-origin' }),
        expected,
      ),
    ).toThrow();
  });

  it('rejects a cross-site or foreign Origin', () => {
    expect(() =>
      assertSafeMutationRequest(
        headers({
          'x-admin-request': '1',
          origin: 'https://evil.example.com',
          'sec-fetch-site': 'same-origin',
        }),
        expected,
      ),
    ).toThrow();
    expect(() =>
      assertSafeMutationRequest(
        headers({
          'x-admin-request': '1',
          origin: expected,
          'sec-fetch-site': 'cross-site',
        }),
        expected,
      ),
    ).toThrow();
  });

  it('rejects a missing Origin and an unknown expected origin', () => {
    expect(() =>
      assertSafeMutationRequest(headers({ 'x-admin-request': '1' }), expected),
    ).toThrow();
    expect(() =>
      assertSafeMutationRequest(
        headers({ 'x-admin-request': '1', origin: expected }),
        '',
      ),
    ).toThrow();
  });

  it('validates the return_to allowlist', () => {
    expect(validateReturnTo(undefined)).toBe('/admin');
    expect(validateReturnTo(null)).toBe('/admin');
    expect(validateReturnTo('')).toBe('/admin');
    expect(validateReturnTo('/admin')).toBe('/admin');
    expect(validateReturnTo('/admin/media?page=2')).toBe('/admin/media?page=2');
    expect(validateReturnTo('//evil.example.com')).toBe('/admin');
    expect(validateReturnTo('https://evil.example.com')).toBe('/admin');
    expect(validateReturnTo('http://evil.example.com')).toBe('/admin');
    expect(validateReturnTo('javascript:alert(1)')).toBe('/admin');
    expect(validateReturnTo('data:text/html,1')).toBe('/admin');
    expect(validateReturnTo('/\\evil')).toBe('/admin');
    expect(validateReturnTo('/store')).toBe('/admin');
  });

  it('derives the expected origin from the host header or the fallback URL', () => {
    expect(deriveExpectedOrigin(headers({ host: 'admin.example.com' }))).toBe(expected);
    // Loopback defaults to HTTP so the panel is usable in local development.
    expect(deriveExpectedOrigin(headers({ host: 'localhost:3000' }))).toBe(
      'http://localhost:3000',
    );
    expect(deriveExpectedOrigin(headers({ host: '127.0.0.1:3000' }))).toBe(
      'http://127.0.0.1:3000',
    );
    expect(
      deriveExpectedOrigin(
        headers({ host: 'admin.example.com', 'x-forwarded-proto': 'http' }),
      ),
    ).toBe('http://admin.example.com');
    expect(
      deriveExpectedOrigin(
        headers({ host: 'localhost:3000' }),
        'https://fallback.example.com',
      ),
    ).toBe('http://localhost:3000');
    expect(deriveExpectedOrigin(headers({}), 'https://fallback.example.com')).toBe(
      'https://fallback.example.com',
    );
    expect(deriveExpectedOrigin(headers({}))).toBe('');
  });
});

describe('client identity helpers', () => {
  it('hashes the IP deterministically and separately per salt', () => {
    const first = hashIp('203.0.113.7', SALT);
    expect(first).toHaveLength(64);
    expect(hashIp('203.0.113.7', SALT)).toBe(first);
    expect(hashIp('203.0.113.8', SALT)).not.toBe(first);
    expect(hashIp('203.0.113.7', 'other-salt')).not.toBe(first);
  });

  it('trusts CF-Connecting-IP only behind Cloudflare (H1)', () => {
    const cfHeaders = headers({ 'cf-connecting-ip': '203.0.113.7' });
    // Temporary origin mode: no trusted proxy, CF header is spoofable.
    expect(getClientIp(cfHeaders)).toBe('unknown');
    expect(getClientIp(cfHeaders, { behindCloudflare: true })).toBe('203.0.113.7');

    expect(getClientIp(headers({ 'x-vercel-forwarded-for': '203.0.113.9' }))).toBe(
      '203.0.113.9',
    );
    expect(
      getClientIp(headers({ 'x-forwarded-for': '203.0.113.7, 70.41.3.18' })),
    ).toBe('203.0.113.7');
    expect(getClientIp(headers({ 'x-real-ip': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(getClientIp(headers({}))).toBe('unknown');

    // Invalid values are discarded, never forwarded to ipHash/Turnstile.
    expect(getClientIp(headers({ 'x-forwarded-for': 'not-an-ip' }))).toBe('unknown');
    expect(
      getClientIp(headers({ 'cf-connecting-ip': 'not-an-ip' }), { behindCloudflare: true }),
    ).toBe('unknown');
    expect(
      getClientIp(headers({ 'x-forwarded-for': '127.0.0.1, 10.0.0.1' })),
    ).toBe('127.0.0.1');
  });

  it('truncates the User-Agent to the VarChar(255) column limit', () => {
    expect(truncateUserAgent(null)).toBeNull();
    expect(truncateUserAgent('vitest')).toBe('vitest');
    expect(truncateUserAgent('a'.repeat(USER_AGENT_MAX_LENGTH))).toBe(
      'a'.repeat(USER_AGENT_MAX_LENGTH),
    );
    expect(truncateUserAgent('a'.repeat(USER_AGENT_MAX_LENGTH + 1))).toBe(
      'a'.repeat(USER_AGENT_MAX_LENGTH),
    );

    // Astral characters count as one code point and are never split into a
    // lone surrogate, which PostgreSQL would reject.
    const astral = `${'a'.repeat(USER_AGENT_MAX_LENGTH - 1)}😀${'b'.repeat(10)}`;
    const truncated = truncateUserAgent(astral);
    expect(truncated).not.toBeNull();
    expect(Array.from(truncated as string)).toHaveLength(USER_AGENT_MAX_LENGTH);
    expect(truncated).toContain('😀');

    expect(readUserAgent(headers({ 'user-agent': 'vitest-agent' }))).toBe('vitest-agent');
    expect(readUserAgent(headers({}))).toBeNull();
    expect(readUserAgent(headers({ 'user-agent': 'a'.repeat(300) }))).toBe(
      'a'.repeat(USER_AGENT_MAX_LENGTH),
    );
  });
});

describe('Turnstile server-side verification', () => {
  const base = {
    token: 'token',
    ip: '203.0.113.7',
    secretKey: 'secret-key',
    expectedHostname: 'admin.example.com',
  };

  it('skips the check when enforcement is off (local/test only)', async () => {
    await expect(verifyTurnstile({ ...base, enforce: false })).resolves.toEqual({ ok: true });
  });

  it('fails closed when enforcement is on but the secret is missing', async () => {
    await expect(
      verifyTurnstile({ ...base, enforce: true, secretKey: undefined }),
    ).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('fails closed when enforcement is on but no hostname is pinned', async () => {
    await expect(
      verifyTurnstile({
        ...base,
        enforce: true,
        secretKey: 'secret-key',
        expectedHostname: undefined,
      }),
    ).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });

  it('rejects a missing token', async () => {
    await expect(verifyTurnstile({ ...base, enforce: true, token: null })).resolves.toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('accepts a successful Siteverify response for the expected hostname', async () => {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({ success: true, hostname: 'admin.example.com' }),
        { status: 200 },
      );
    await expect(verifyTurnstile({ ...base, enforce: true, fetchImpl })).resolves.toEqual({
      ok: true,
    });
  });

  it('accepts the admin-login action echoed by Siteverify (L2)', async () => {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({ success: true, hostname: 'admin.example.com', action: 'admin-login' }),
        { status: 200 },
      );
    await expect(verifyTurnstile({ ...base, enforce: true, fetchImpl })).resolves.toEqual({
      ok: true,
    });
  });

  it('rejects a token minted for another action (L2)', async () => {
    const fetchImpl = async () =>
      new Response(
        JSON.stringify({ success: true, hostname: 'admin.example.com', action: 'signup' }),
        { status: 200 },
      );
    await expect(
      verifyTurnstile({ ...base, enforce: true, fetchImpl }),
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a success response without a hostname', async () => {
    const fetchImpl = async () =>
      new Response(JSON.stringify({ success: true }), { status: 200 });
    await expect(
      verifyTurnstile({ ...base, enforce: true, fetchImpl }),
    ).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a failed token, a foreign hostname and an unreachable service', async () => {
    const failed = async () =>
      new Response(JSON.stringify({ success: false, 'error-codes': ['bad-input'] }), { status: 200 });
    await expect(verifyTurnstile({ ...base, enforce: true, fetchImpl: failed })).resolves.toEqual({
      ok: false,
      reason: 'invalid',
    });

    const foreign = async () =>
      new Response(JSON.stringify({ success: true, hostname: 'evil.example.com' }), { status: 200 });
    await expect(
      verifyTurnstile({ ...base, enforce: true, fetchImpl: foreign }),
    ).resolves.toEqual({ ok: false, reason: 'invalid' });

    const unreachable = async () => {
      throw new Error('network down');
    };
    await expect(
      verifyTurnstile({ ...base, enforce: true, fetchImpl: unreachable }),
    ).resolves.toEqual({ ok: false, reason: 'unavailable' });

    const badStatus = async () => new Response('nope', { status: 500 });
    await expect(
      verifyTurnstile({ ...base, enforce: true, fetchImpl: badStatus }),
    ).resolves.toEqual({ ok: false, reason: 'unavailable' });
  });
});

describe('loginAdmin (rate limit -> Turnstile -> bcrypt)', () => {
  const hashPromise = makePasswordHash(PASSWORD);

  function deps(
    store: InMemoryAdminSessionStore,
    rateLimiter: InMemoryRateLimitStore,
    overrides: Partial<Parameters<typeof loginAdmin>[0]> = {},
  ): Parameters<typeof loginAdmin>[0] {
    return {
      store,
      rateLimiter,
      secret: SECRET,
      ipHashSalt: SALT,
      adminUsername: USERNAME,
      adminPasswordHash: '',
      turnstile: { token: null, ip: '203.0.113.7', secretKey: undefined, expectedHostname: undefined, enforce: false },
      username: USERNAME,
      password: PASSWORD,
      ip: '203.0.113.7',
      userAgent: 'vitest',
      now: new Date('2026-12-11T12:00:00.000Z'),
      ...overrides,
    };
  }

  it('logs in with valid credentials and returns a cookie', async () => {
    const store = new InMemoryAdminSessionStore();
    const rateLimiter = new InMemoryRateLimitStore();
    const result = await loginAdmin(deps(store, rateLimiter, { adminPasswordHash: await hashPromise }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.session.cookie).toContain('__Host-admin_session=');
      expect(store.size).toBe(1);
    }
  });

  it('rejects invalid credentials with a uniform 401', async () => {
    const store = new InMemoryAdminSessionStore();
    const rateLimiter = new InMemoryRateLimitStore();
    const result = await loginAdmin(
      deps(store, rateLimiter, {
        adminPasswordHash: await hashPromise,
        password: 'wrong-password',
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(401);
      expect(result.code).toBe('INVALID_CREDENTIALS');
    }
    expect(store.size).toBe(0);
  });

  it('blocks the 6th attempt with 429 even when the credentials are valid', async () => {
    const store = new InMemoryAdminSessionStore();
    const rateLimiter = new InMemoryRateLimitStore();
    const overrides = { adminPasswordHash: await hashPromise };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const result = await loginAdmin(deps(store, rateLimiter, overrides));
      expect(result.ok).toBe(true);
    }
    const sixth = await loginAdmin(deps(store, rateLimiter, overrides));
    expect(sixth.ok).toBe(false);
    if (!sixth.ok) {
      expect(sixth.status).toBe(429);
      expect(sixth.code).toBe('RATE_LIMITED');
      expect(sixth.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it('fails closed when Turnstile is enforced but unavailable', async () => {
    const store = new InMemoryAdminSessionStore();
    const rateLimiter = new InMemoryRateLimitStore();
    const result = await loginAdmin(
      deps(store, rateLimiter, {
        adminPasswordHash: await hashPromise,
        turnstile: { token: null, ip: '203.0.113.7', secretKey: undefined, expectedHostname: undefined, enforce: true },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(503);
      expect(result.code).toBe('TURNSTILE_UNAVAILABLE');
    }
    expect(store.size).toBe(0);
  });

  it('rejects an invalid Turnstile token', async () => {
    const store = new InMemoryAdminSessionStore();
    const rateLimiter = new InMemoryRateLimitStore();
    const fetchImpl = async () =>
      new Response(JSON.stringify({ success: false }), { status: 200 });
    const result = await loginAdmin(
      deps(store, rateLimiter, {
        adminPasswordHash: await hashPromise,
        turnstile: {
          token: 'token',
          ip: '203.0.113.7',
          secretKey: 'secret',
          expectedHostname: 'admin.example.com',
          enforce: true,
          fetchImpl,
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(400);
      expect(result.code).toBe('TURNSTILE_FAILED');
    }
  });
});
