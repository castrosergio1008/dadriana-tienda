import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@prisma/client', () => ({ PrismaClient: class MockPrismaClient {} }));

import { ApiError, errorEnvelope } from '../../lib/admin-errors';
import {
  buildSessionCookie,
  createAdminSession,
  InMemoryAdminSessionStore,
} from '../../lib/admin-auth';
import { MediaContentError } from '../../lib/media-content';
import { InMemoryRateLimitStore } from '../../lib/media-rate-limit';
import {
  assertMediaAdminEnabled,
  assertUploadEnabled,
  authenticateMutation,
  authenticateRead,
  enforceApiRateLimit,
  isForeignKeyViolation,
  isNotFoundError,
  isSlotUniqueViolation,
  isUniqueViolation,
  isIdempotencyUniqueViolation,
  isSlugUniqueViolation,
  mapMediaValidationError,
  mapStorageError,
  parseOptionalFormPosition,
  rateLimitedResponse,
  readIdempotencyKey,
  readJsonBody,
  retryHeaders,
  routeErrorResponse,
} from '../../lib/media-route-utils';
import type { MediaRuntime } from '../../lib/media-runtime';
import { InMemoryStorageAdapter, StorageError } from '../../lib/media-storage';
import { MediaValidationError } from '../../lib/media-validation';

const SECRET = 'route-util-secret';

function makeRuntime(): MediaRuntime {
  return {
    prisma: {} as MediaRuntime['prisma'],
    storage: new InMemoryStorageAdapter(),
    rateLimiter: new InMemoryRateLimitStore(),
    sessionStore: new InMemoryAdminSessionStore(),
    env: {
      mediaAdminEnabled: true,
      mediaUploadEnabled: true,
      devBypassEnabled: false,
      isProduction: false,
      mediaHost: 'pub-example.r2.dev',
      deliveryMode: 'origin',
      behindCloudflare: false,
      adminUsername: 'admin',
      adminPasswordHash: 'hash',
      adminSessionSecret: SECRET,
      adminIpHashSalt: 'salt',
      turnstileSecretKey: undefined,
      turnstileSiteKey: undefined,
      reviewsEnabled: false,
    },
  };
}

function adminHeaders(origin = 'https://admin.test'): Headers {
  return new Headers({
    'x-admin-request': '1',
    origin,
    'sec-fetch-site': 'same-origin',
    host: 'admin.test',
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function captureSyncError(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the operation to throw, but it returned.');
}

describe('error mapping', () => {
  it('maps every validation code to its HTTP status', () => {
    expect(mapMediaValidationError(new MediaValidationError('TOO_LARGE', 'x'))).toMatchObject({
      status: 413,
      code: 'TOO_LARGE',
    });
    expect(
      mapMediaValidationError(new MediaValidationError('UNSUPPORTED_TYPE', 'x')),
    ).toMatchObject({ status: 415, code: 'UNSUPPORTED_TYPE' });
    expect(mapMediaValidationError(new MediaValidationError('INVALID_FILE', 'x'))).toMatchObject({
      status: 422,
      code: 'INVALID_FILE',
    });
    expect(
      mapMediaValidationError(new MediaValidationError('INVALID_DIMENSIONS', 'x')),
    ).toMatchObject({ status: 422, code: 'INVALID_DIMENSIONS' });
  });

  it('maps storage failures without leaking internals', () => {
    expect(mapStorageError(new StorageError('STORAGE_NOT_CONFIGURED', 'x'))).toMatchObject({
      status: 500,
      code: 'STORAGE_NOT_CONFIGURED',
    });
    expect(mapStorageError(new StorageError('STORAGE_FAILED', 'x'))).toMatchObject({
      status: 500,
      code: 'STORAGE_FAILED',
    });
  });
});

describe('routeErrorResponse', () => {
  it('returns the documented envelope with no-store headers', () => {
    const response = routeErrorResponse(
      new ApiError(409, 'SLOT_CONFLICT', 'Conflict', { position: 1 }),
      'req-1',
    );
    expect(response.status).toBe(409);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
  });

  it('serializes the error and its details', async () => {
    const response = routeErrorResponse(new MediaContentError(422, 'INVALID_SLOT', 'Bad slot'), 'r');
    await expect(response.json()).resolves.toEqual({
      ok: false,
      error: { code: 'INVALID_SLOT', message: 'Bad slot' },
    });
  });

  it('hides unknown errors behind a generic 500 and logs a safe type', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const response = routeErrorResponse(
      new Error('postgresql://user:password@host/db'),
      'req-2',
      'media-upload',
    );
    expect(response.status).toBe(500);
    expect(warn).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(String(warn.mock.calls[0]?.[0]));
    expect(parsed).toMatchObject({ component: 'media-upload', requestId: 'req-2' });
    expect(JSON.stringify(parsed)).not.toContain('postgresql');
  });

  it('does not log expected client errors', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    routeErrorResponse(new MediaValidationError('TOO_LARGE', 'x'), 'req-3');
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('flags and JSON input', () => {
  it('enforces the admin and upload flags', () => {
    const disabled = makeRuntime();
    disabled.env.mediaAdminEnabled = false;
    const disabledError = captureSyncError(() => assertMediaAdminEnabled(disabled.env));
    expect(disabledError).toBeInstanceOf(ApiError);
    expect((disabledError as ApiError).code).toBe('ADMIN_DISABLED');

    const noUpload = makeRuntime();
    noUpload.env.mediaUploadEnabled = false;
    const uploadError = captureSyncError(() => assertUploadEnabled(noUpload.env));
    expect(uploadError).toBeInstanceOf(ApiError);
    expect((uploadError as ApiError).code).toBe('UPLOAD_DISABLED');

    const enabled = makeRuntime();
    expect(() => assertMediaAdminEnabled(enabled.env)).not.toThrow();
    expect(() => assertUploadEnabled(enabled.env)).not.toThrow();
  });

  it('parses JSON bodies and rejects invalid JSON', async () => {
    const request = new Request('https://admin.test/api', {
      method: 'POST',
      body: JSON.stringify({ alt: 'x' }),
      headers: { 'content-type': 'application/json' },
    });
    await expect(readJsonBody(request)).resolves.toEqual({ alt: 'x' });

    const broken = new Request('https://admin.test/api', { method: 'POST', body: 'not json' });
    await expect(readJsonBody(broken)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('enforces a byte limit before parsing', async () => {
    const request = new Request('https://admin.test/api', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'x'.repeat(9000) }),
    });
    await expect(
      readJsonBody(request, { maxBytes: 8192, tooLargeCode: 'REVIEW_TOO_LARGE' }),
    ).rejects.toMatchObject({ status: 413, code: 'REVIEW_TOO_LARGE' });
  });

  it('validates the Idempotency-Key as a UUID', () => {
    expect(readIdempotencyKey(new Headers())).toBeNull();
    expect(
      readIdempotencyKey(new Headers({ 'idempotency-key': '123e4567-e89b-12d3-a456-426614174000' })),
    ).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(() => readIdempotencyKey(new Headers({ 'idempotency-key': 'nope' }))).toThrow(
      ApiError,
    );
  });

  it('builds Retry-After and a 429 response', () => {
    expect(retryHeaders(0)).toEqual({ 'Retry-After': '1' });
    expect(retryHeaders(42)).toEqual({ 'Retry-After': '42' });
    const response = rateLimitedResponse({ allowed: false, count: 6, retryAfterSeconds: 12 });
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('12');
  });

  it('converts a multipart position, treating blank as absent and junk as invalid', () => {
    expect(parseOptionalFormPosition(null)).toBeUndefined();
    expect(parseOptionalFormPosition(undefined)).toBeUndefined();
    expect(parseOptionalFormPosition('')).toBeUndefined();
    expect(parseOptionalFormPosition('  ')).toBeUndefined();
    expect(parseOptionalFormPosition('3')).toBe(3);
    expect(() => parseOptionalFormPosition('-1')).toThrow(
      expect.objectContaining({ code: 'INVALID_POSITION', status: 422 }),
    );
    expect(() => parseOptionalFormPosition('1.5')).toThrow(
      expect.objectContaining({ code: 'INVALID_POSITION' }),
    );
    expect(() => parseOptionalFormPosition('abc')).toThrow(MediaContentError);
    // A file in the position field is not a number either.
    expect(() =>
      parseOptionalFormPosition(new File(['x'], 'position.txt')),
    ).toThrow(MediaContentError);
  });
});

describe('unique violation detection', () => {
  it('recognizes P2002 only for the assignment constraints', () => {
    expect(isUniqueViolation({ code: 'P2002' })).toBe(true);
    expect(isUniqueViolation({ code: 'P2025' })).toBe(false);
    expect(isUniqueViolation(new Error('P2002'))).toBe(false);

    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        meta: { target: ['scope', 'slot', 'position'] },
      }),
    ).toBe(true);
    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        message: 'Unique constraint failed on the fields: (`mediaId`, `scope`, `slot`)',
        meta: { target: ['mediaId', 'scope', 'slot'] },
      }),
    ).toBe(true);
    // DD-CAT-01: the per-product gallery uniqueness (refKey = product slug).
    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        message:
          'Unique constraint failed on the fields: (`scope`, `slot`, `refKey`, `position`)',
        meta: { target: ['scope', 'slot', 'refKey', 'position'] },
      }),
    ).toBe(true);
    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        meta: { target: 'media_assignments_scope_slot_refKey_position_key' },
      }),
    ).toBe(true);
    // DD-CAT-V2 M6: the FK-based gallery uniqueness.
    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        meta: { target: 'media_assignments_scope_slot_productId_position_key' },
      }),
    ).toBe(true);
    expect(
      isSlotUniqueViolation({
        code: 'P2002',
        message: 'Unique constraint failed on the fields: (`storageKey`)',
        meta: { target: 'media_storageKey_key' },
      }),
    ).toBe(false);
    expect(
      isIdempotencyUniqueViolation({
        code: 'P2002',
        message: 'Unique constraint failed on the fields: (`idempotencyKey`)',
        meta: { target: ['idempotencyKey'] },
      }),
    ).toBe(true);
    expect(isIdempotencyUniqueViolation({ code: 'P2002', meta: { target: ['scope'] } })).toBe(
      false,
    );
  });

  it('recognizes the product slug unique constraint', () => {
    expect(
      isSlugUniqueViolation({
        code: 'P2002',
        message: 'Unique constraint failed on the fields: (`slug`)',
        meta: { target: ['slug'] },
      }),
    ).toBe(true);
    expect(
      isSlugUniqueViolation({
        code: 'P2002',
        meta: { target: 'products_slug_key' },
      }),
    ).toBe(true);
    expect(
      isSlugUniqueViolation({
        code: 'P2002',
        meta: { target: ['scope', 'slot', 'refKey', 'position'] },
      }),
    ).toBe(false);
    expect(isSlugUniqueViolation({ code: 'P2025' })).toBe(false);
  });

  it('recognizes foreign-key violations (P2003)', () => {
    expect(isForeignKeyViolation({ code: 'P2003' })).toBe(true);
    expect(isForeignKeyViolation({ code: 'P2002' })).toBe(false);
    expect(isNotFoundError({ code: 'P2025' })).toBe(true);
    expect(isNotFoundError({ code: 'P2003' })).toBe(false);
  });
});

describe('authentication helpers', () => {
  it('authenticates a same-origin mutation with a valid session', async () => {
    const runtime = makeRuntime();
    const { token } = await createAdminSession({
      store: runtime.sessionStore,
      secret: SECRET,
      adminId: 'admin',
      userAgent: null,
    });
    const request = new Request('https://admin.test/api', {
      method: 'POST',
      headers: {
        ...Object.fromEntries(adminHeaders()),
        cookie: buildSessionCookie(token),
      },
    });
    const session = await authenticateMutation(request, runtime);
    expect(session.adminId).toBe('admin');
  });

  it('rejects a mutation without the CSRF headers', async () => {
    const runtime = makeRuntime();
    const { token } = await createAdminSession({
      store: runtime.sessionStore,
      secret: SECRET,
      adminId: 'admin',
      userAgent: null,
    });
    const request = new Request('https://admin.test/api', {
      method: 'POST',
      headers: { origin: 'https://admin.test', cookie: buildSessionCookie(token) },
    });
    await expect(authenticateMutation(request, runtime)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('authenticates a read with only the session cookie', async () => {
    const runtime = makeRuntime();
    const { token } = await createAdminSession({
      store: runtime.sessionStore,
      secret: SECRET,
      adminId: 'admin',
      userAgent: null,
    });
    const request = new Request('https://admin.test/api', {
      headers: { cookie: buildSessionCookie(token) },
    });
    await expect(authenticateRead(request, runtime)).resolves.toMatchObject({
      adminId: 'admin',
    });
  });

  it('applies the per-session API budget', async () => {
    const runtime = makeRuntime();
    const first = await enforceApiRateLimit(runtime, 'jti');
    expect(first.allowed).toBe(true);
    expect(first.count).toBe(1);
  });

  it('honours ADMIN_DEV_BYPASS only outside production', async () => {
    const dev = makeRuntime();
    dev.env.devBypassEnabled = true;
    const request = new Request('https://admin.test/api', { method: 'POST' });
    await expect(authenticateMutation(request, dev)).resolves.toMatchObject({
      adminId: 'admin',
    });
    await expect(authenticateRead(request, dev)).resolves.toMatchObject({ adminId: 'admin' });

    const prod = makeRuntime();
    prod.env.devBypassEnabled = false;
    await expect(authenticateMutation(request, prod)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(authenticateRead(request, prod)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });
});

describe('envelope helpers', () => {
  it('still exposes the documented envelope', () => {
    expect(errorEnvelope('INTERNAL', 'x')).toEqual({
      ok: false,
      error: { code: 'INTERNAL', message: 'x' },
    });
  });
});
