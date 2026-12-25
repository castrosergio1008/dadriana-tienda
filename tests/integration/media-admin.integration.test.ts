import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession, hashIp } from '@/lib/admin-auth';
import { InMemoryStorageAdapter } from '@/lib/media-storage';
import * as loginRoute from '../../app/api/v1/admin/login/route';
import * as logoutRoute from '../../app/api/v1/admin/logout/route';
import * as mediaRoute from '../../app/api/v1/media/route';
import * as mediaByIdRoute from '../../app/api/v1/media/[id]/route';
import * as assignmentsRoute from '../../app/api/v1/home/assignments/route';
import {
  adminHeaders,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
  applyMediaSchema,
  TEST_HOST,
  TEST_ORIGIN,
} from './helpers/media-admin-harness';

type ApiPayload = {
  ok: boolean;
  data: {
    id: string;
    url: string;
    mimeType: string;
    width: number;
    height: number;
    alt?: string | null;
    assignment?: { slot: string; position: number; alt: string | null } | null;
    assignments?: Array<{ slot: string; position: number; alt: string | null }>;
  };
  error?: { code: string; message: string };
};

let prisma: PrismaClient;

async function jpeg(width = 600, height = 400): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#3366cc' } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

async function png(width = 600, height = 400): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#3366cc' } })
    .png()
    .toBuffer();
}

function filePayload(
  buffer: Buffer,
  filename: string,
  contentType: string,
  fields: Record<string, string> = {},
): FormData {
  const form = new FormData();
  // Test boundary: Node's Buffer and DOM BlobPart use different ArrayBuffer
  // generics; the bytes are identical and this is the only safe bridge.
  form.append(
    'file',
    new Blob([buffer as unknown as BlobPart], { type: contentType }),
    filename,
  );
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return form;
}

function memoryStorage(runtime: Installed): InMemoryStorageAdapter {
  // Test seam: the harness installs the in-memory adapter by contract.
  return runtime.storage as InMemoryStorageAdapter;
}

class FailingDeleteStorage extends InMemoryStorageAdapter {
  override async delete(): Promise<void> {
    throw new Error('simulated delete failure');
  }
}

async function sessionCookie(runtime: ReturnType<typeof installTestRuntime>): Promise<string> {
  const { token } = await createAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    adminId: 'admin',
    userAgent: 'integration',
  });
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

async function uploadJpeg(
  cookie: string,
  fields: Record<string, string> = {},
  headers: Headers = adminHeaders({ cookie }),
): Promise<{ response: Response; payload: ApiPayload }> {
  const response = await mediaRoute.POST(
    jsonRequest('/api/v1/media', {
      method: 'POST',
      headers,
      body: filePayload(await jpeg(), 'upload.jpg', 'image/jpeg', fields),
    }),
  );
  return { response, payload: (await response.json()) as ApiPayload };
}

type Installed = ReturnType<typeof installTestRuntime>;

// `admin_sessions.userAgent` and `admin_audit.userAgent` are VarChar(255).
const LONG_USER_AGENT = 'synthetic-user-agent-'.repeat(15);
const TRUNCATED_USER_AGENT = LONG_USER_AGENT.slice(0, 255);

let runtime: Installed;

beforeAll(() => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
});

beforeAll(async () => {
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
  runtime = installTestRuntime(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('POST /api/v1/admin/login', () => {
  it('logs in, sets the __Host- cookie, creates a revocable session and audits', async () => {
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(response.status).toBe(200);
    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).toContain(`__Host-${'admin_session'}=`);
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toContain('Domain=');

    const sessions = await prisma.adminSession.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.adminId).toBe('admin');

    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.login' } });
    expect(audit).not.toBeNull();
    expect(audit?.ipHash).toHaveLength(64);
  });

  it('truncates an over-long User-Agent in the session and the login audit', async () => {
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({
          'content-type': 'application/json',
          'user-agent': LONG_USER_AGENT,
        }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(response.status).toBe(200);

    const session = await prisma.adminSession.findFirst();
    expect(session?.userAgent).toBe(TRUNCATED_USER_AGENT);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.login' } });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('rejects wrong credentials with a uniform 401 and audits the failure', async () => {
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
      }),
    );
    expect(response.status).toBe(401);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('INVALID_CREDENTIALS');
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.login_failed' } });
    expect(audit).not.toBeNull();
  });

  it('blocks the 6th attempt with 429 and Retry-After', async () => {
    let last: Response = new Response();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      last = await loginRoute.POST(
        jsonRequest('/api/v1/admin/login', {
          method: 'POST',
          headers: adminHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
        }),
      );
    }
    expect(last.status).toBe(429);
    expect(last.headers.get('retry-after')).not.toBeNull();
  });

  it('returns 423 when the admin is disabled', async () => {
    installTestRuntime(prisma, { MEDIA_ADMIN_ENABLED: 'false' });
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(response.status).toBe(423);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('ADMIN_DISABLED');
  });

  it('is usable from http://localhost in development (M4)', async () => {
    expect(TEST_ORIGIN).toBe('http://localhost:3000');
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(response.status).toBe(200);
  });

  it('trusts CF-Connecting-IP only behind Cloudflare (H1)', async () => {
    runtime = installTestRuntime(prisma, { BEHIND_CLOUDFLARE: 'true' });
    const response = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({
          'content-type': 'application/json',
          'cf-connecting-ip': '203.0.113.5',
        }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(response.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.login' } });
    expect(audit?.ipHash).toBe(hashIp('203.0.113.5', runtime.env.adminIpHashSalt));
  });

  it('rejects a foreign Origin and a missing admin header with 403', async () => {
    const foreign = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({
          'content-type': 'application/json',
          origin: 'https://evil.example.com',
        }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(foreign.status).toBe(403);

    const noHeader = await loginRoute.POST(
      jsonRequest('/api/v1/admin/login', {
        method: 'POST',
        headers: adminHeaders({ 'content-type': 'application/json', 'x-admin-request': '' }),
        body: JSON.stringify({ username: 'admin', password: 'test-admin-password' }),
      }),
    );
    expect(noHeader.status).toBe(403);
  });
});

describe('POST /api/v1/admin/logout', () => {
  it('revokes the session server-side and clears the cookie', async () => {
    const cookie = await sessionCookie(runtime);
    const response = await logoutRoute.POST(
      jsonRequest('/api/v1/admin/logout', { method: 'POST', headers: adminHeaders({ cookie }) }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    const sessions = await prisma.adminSession.findMany();
    expect(sessions[0]?.revokedAt).not.toBeNull();
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.logout' } });
    expect(audit).not.toBeNull();
  });

  it('truncates an over-long User-Agent in the logout audit', async () => {
    const cookie = await sessionCookie(runtime);
    const response = await logoutRoute.POST(
      jsonRequest('/api/v1/admin/logout', {
        method: 'POST',
        headers: adminHeaders({ cookie, 'user-agent': LONG_USER_AGENT }),
      }),
    );
    expect(response.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'auth.logout' } });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('returns 423 when the admin is disabled', async () => {
    installTestRuntime(prisma, { MEDIA_ADMIN_ENABLED: 'false' });
    const response = await logoutRoute.POST(
      jsonRequest('/api/v1/admin/logout', { method: 'POST', headers: adminHeaders() }),
    );
    expect(response.status).toBe(423);
  });

  it('requires the CSRF headers', async () => {
    const cookie = await sessionCookie(runtime);
    const headers = new Headers({ origin: TEST_ORIGIN, cookie });
    const response = await logoutRoute.POST(
      jsonRequest('/api/v1/admin/logout', { method: 'POST', headers }),
    );
    expect(response.status).toBe(403);
  });
});

describe('POST /api/v1/media', () => {
  it('uploads a JPEG, returns a DTO without storageKey and stores the object', async () => {
    const cookie = await sessionCookie(runtime);
    const { response, payload } = await uploadJpeg(cookie);
    expect(response.status).toBe(201);
    expect(payload.ok).toBe(true);
    expect(payload.data.url).toBe(
      `https://pub-example.r2.dev/media/${payload.data.id}/original.jpg`,
    );
    expect(JSON.stringify(payload)).not.toContain('storageKey');
    expect(payload.data.mimeType).toBe('image/jpeg');
    expect(payload.data.width).toBe(600);
    expect(payload.data.height).toBe(400);

    const media = await prisma.media.findUnique({ where: { id: payload.data.id } });
    expect(media).not.toBeNull();
    expect(memoryStorage(runtime).has(media?.storageKey ?? '')).toBe(true);

    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.upload' } });
    expect(audit).not.toBeNull();
  });

  it('rejects a non-numeric position with 422 INVALID_POSITION instead of normalizing it (M4)', async () => {
    const cookie = await sessionCookie(runtime);
    for (const position of ['abc', '-1', '1.5', '65']) {
      const { response, payload } = await uploadJpeg(cookie, {
        slot: 'HERO_DESKTOP',
        position,
      });
      expect(response.status, `position=${position}`).toBe(422);
      expect(payload.error?.code).toBe('INVALID_POSITION');
    }
  });

  it('accepts an absent or blank position as the slot default (M4)', async () => {
    const cookie = await sessionCookie(runtime);
    const absent = await uploadJpeg(cookie, { slot: 'HERO_DESKTOP' });
    expect(absent.response.status).toBe(201);
    expect(absent.payload.data.assignment?.position).toBe(1);

    await resetMediaData(prisma);
    // resetMediaData clears admin_sessions too, so mint a fresh cookie.
    const freshCookie = await sessionCookie(runtime);
    const blank = await uploadJpeg(freshCookie, { slot: 'HERO_DESKTOP', position: '' });
    expect(blank.response.status).toBe(201);
    expect(blank.payload.data.assignment?.position).toBe(1);
  });

  it('audits media.upload with userAgent and ipHash (M5)', async () => {
    const cookie = await sessionCookie(runtime);
    const { response } = await uploadJpeg(cookie, {}, adminHeaders({
      cookie,
      'user-agent': 'vitest-upload-agent',
      'x-forwarded-for': '203.0.113.9',
    }));
    expect(response.status).toBe(201);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.upload' } });
    expect(audit?.userAgent).toBe('vitest-upload-agent');
    expect(audit?.ipHash).toBe(hashIp('203.0.113.9', runtime.env.adminIpHashSalt));
  });

  it('truncates an over-long User-Agent in the media.upload audit', async () => {
    const cookie = await sessionCookie(runtime);
    const { response } = await uploadJpeg(cookie, {}, adminHeaders({
      cookie,
      'user-agent': LONG_USER_AGENT,
    }));
    expect(response.status).toBe(201);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.upload' } });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('creates an assignment when a slot is provided', async () => {
    const cookie = await sessionCookie(runtime);
    const { response, payload } = await uploadJpeg(cookie, {
      slot: 'HERO_DESKTOP',
      position: '1',
      alt: 'Slide 1',
    });
    expect(response.status).toBe(201);
    expect(payload.data.assignment).toMatchObject({
      slot: 'HERO_DESKTOP',
      position: 1,
      alt: 'Slide 1',
    });
    const assignment = await prisma.mediaAssignment.findFirst({
      where: { mediaId: payload.data.id },
    });
    expect(assignment).not.toBeNull();
  });

  it('reports the requested HERO_MOBILE assignment, not its desktop counterpart', async () => {
    const cookie = await sessionCookie(runtime);
    const { response, payload } = await uploadJpeg(cookie, {
      slot: 'HERO_MOBILE',
      position: '1',
      alt: 'Slide mobile',
    });
    expect(response.status).toBe(201);
    // Regression: both slots are created, but `assignment` must be the requested one.
    expect(payload.data.assignment).toMatchObject({
      slot: 'HERO_MOBILE',
      position: 1,
      alt: 'Slide mobile',
    });
    expect(payload.data.assignments?.map((item) => item.slot).sort()).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
    ]);
    const stored = await prisma.mediaAssignment.findMany({
      where: { mediaId: payload.data.id },
    });
    expect(stored.map((item) => item.slot).sort()).toEqual(['HERO_DESKTOP', 'HERO_MOBILE']);
  });

  it('rejects a file over 4 MiB with 413', async () => {
    const cookie = await sessionCookie(runtime);
    const oversized = Buffer.alloc(4 * 1024 * 1024 + 1, 0x41);
    const response = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie }),
        body: filePayload(oversized, 'big.jpg', 'image/jpeg'),
      }),
    );
    expect(response.status).toBe(413);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('TOO_LARGE');
  });

  it('rejects a 4.5 MB body without Content-Length with 413 (M3/L14)', async () => {
    const cookie = await sessionCookie(runtime);
    const boundary = '----apitestboundary';
    const header =
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="big.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`;
    const footer = `\r\n--${boundary}--\r\n`;
    const body = new Blob([
      header,
      Buffer.alloc(4.5 * 1024 * 1024, 0x41) as unknown as BlobPart,
      footer,
    ]);
    const request = new Request(`http://${TEST_HOST}/api/v1/media`, {
      method: 'POST',
      headers: adminHeaders({
        cookie,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      }),
      body: body.stream(),
      duplex: 'half',
    } as RequestInit);
    expect(request.headers.get('content-length')).toBeNull();
    const response = await mediaRoute.POST(request);
    expect(response.status).toBe(413);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('TOO_LARGE');
  });

  it('rejects SVG with 415', async () => {
    const cookie = await sessionCookie(runtime);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const response = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie }),
        body: filePayload(svg, 'evil.svg', 'image/svg+xml'),
      }),
    );
    expect(response.status).toBe(415);
  });

  it('rejects a corrupt JPEG with 422 INVALID_FILE', async () => {
    const cookie = await sessionCookie(runtime);
    const valid = await jpeg();
    const corrupt = Buffer.concat([valid.subarray(0, 10), Buffer.from('broken-data')]);
    const response = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders({ cookie }),
        body: filePayload(corrupt, 'broken.jpg', 'image/jpeg'),
      }),
    );
    expect(response.status).toBe(422);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('INVALID_FILE');
  });

  it('rejects an invalid Idempotency-Key with 422', async () => {
    const cookie = await sessionCookie(runtime);
    const { response } = await uploadJpeg(cookie, {}, adminHeaders({
      cookie,
      'idempotency-key': 'not-a-uuid',
    }));
    expect(response.status).toBe(422);
  });

  it('is idempotent for the same key and file, and conflicts for a different file', async () => {
    const cookie = await sessionCookie(runtime);
    const headers = adminHeaders({
      cookie,
      'idempotency-key': '123e4567-e89b-12d3-a456-426614174000',
    });
    const first = await uploadJpeg(cookie, {}, headers);
    expect(first.response.status).toBe(201);
    const second = await uploadJpeg(cookie, {}, headers);
    expect(second.response.status).toBe(200);
    expect(second.payload.data.id).toBe(first.payload.data.id);

    const otherHeaders = adminHeaders({
      cookie,
      'idempotency-key': '123e4567-e89b-12d3-a456-426614174000',
    });
    const different = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: otherHeaders,
        body: filePayload(await png(), 'different.png', 'image/png'),
      }),
    );
    expect(different.status).toBe(409);
    const payload = (await different.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });

  it('rejects a reused slot position with 409 SLOT_CONFLICT', async () => {
    const cookie = await sessionCookie(runtime);
    const first = await uploadJpeg(cookie, { slot: 'HERO_DESKTOP', position: '1' });
    expect(first.response.status).toBe(201);
    const second = await uploadJpeg(cookie, { slot: 'HERO_DESKTOP', position: '1' });
    expect(second.response.status).toBe(409);
    const payload = second.payload as { error: { code: string } };
    expect(payload.error.code).toBe('SLOT_CONFLICT');
    // Compensation: the second object must not remain in storage.
    expect(memoryStorage(runtime).size).toBe(1);
  });

  it('rejects unauthenticated and CSRF-less requests', async () => {
    const unauthenticated = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: adminHeaders(),
        body: filePayload(await jpeg(), 'x.jpg', 'image/jpeg'),
      }),
    );
    expect(unauthenticated.status).toBe(401);
    const cookie = await sessionCookie(runtime);
    const noCsrf = await mediaRoute.POST(
      jsonRequest('/api/v1/media', {
        method: 'POST',
        headers: new Headers({ origin: TEST_ORIGIN, cookie }),
        body: filePayload(await jpeg(), 'x.jpg', 'image/jpeg'),
      }),
    );
    expect(noCsrf.status).toBe(403);
  });

  it('returns 423 when the admin or the upload flag is disabled', async () => {
    runtime = installTestRuntime(prisma, { MEDIA_ADMIN_ENABLED: 'false' });
    const cookie = await sessionCookie(runtime);
    const disabled = await uploadJpeg(cookie);
    expect(disabled.response.status).toBe(423);

    runtime = installTestRuntime(prisma, { MEDIA_UPLOAD_ENABLED: 'false' });
    const cookie2 = await sessionCookie(runtime);
    const noUpload = await uploadJpeg(cookie2);
    expect(noUpload.response.status).toBe(423);
    expect(runtime.env.mediaUploadEnabled).toBe(false);
  });

  it('applies ADMIN_DEV_BYPASS only outside production', async () => {
    runtime = installTestRuntime(prisma, {
      ADMIN_DEV_BYPASS: 'true',
      NODE_ENV: 'test',
    });
    const devBypass = await uploadJpeg('');
    expect(devBypass.response.status).toBe(201);

    await resetMediaData(prisma);
    runtime = installTestRuntime(prisma, {
      ADMIN_DEV_BYPASS: 'true',
      NODE_ENV: 'production',
    });
    const production = await uploadJpeg('');
    expect(production.response.status).toBe(401);
  });

  it('rate limits the 21st upload of the hour with 429 and Retry-After', async () => {
    const cookie = await sessionCookie(runtime);
    let last: Response = new Response();
    for (let upload = 0; upload < 21; upload += 1) {
      last = (await uploadJpeg(cookie)).response;
    }
    expect(last.status).toBe(429);
    expect(last.headers.get('retry-after')).not.toBeNull();
  });
});

describe('PATCH/DELETE /api/v1/media/[id]', () => {
  it('updates the alt and audits before/after', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie, { alt: 'Old alt' });
    const id = payload.data.id as string;

    const response = await mediaByIdRoute.PATCH(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'PATCH',
        headers: adminHeaders({
          cookie,
          'content-type': 'application/json',
          'user-agent': 'vitest-alt-agent',
          'x-forwarded-for': '203.0.113.10',
        }),
        body: JSON.stringify({ alt: 'New alt' }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    const updated = (await response.json()) as { data: { alt: string } };
    expect(updated.data.alt).toBe('New alt');

    const media = await prisma.media.findUnique({ where: { id } });
    expect(media?.alt).toBe('New alt');
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.alt' } });
    expect(audit).not.toBeNull();
    expect(audit?.userAgent).toBe('vitest-alt-agent');
    expect(audit?.ipHash).toBe(hashIp('203.0.113.10', runtime.env.adminIpHashSalt));
  });

  it('truncates an over-long User-Agent in the media.alt audit', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;

    const response = await mediaByIdRoute.PATCH(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'PATCH',
        headers: adminHeaders({
          cookie,
          'content-type': 'application/json',
          'user-agent': LONG_USER_AGENT,
        }),
        body: JSON.stringify({ alt: 'Truncated agent' }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.alt' } });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('rejects an unknown id with 404 and an invalid id with 422', async () => {
    const cookie = await sessionCookie(runtime);
    const missing = await mediaByIdRoute.PATCH(
      jsonRequest('/api/v1/media/123e4567-e89b-12d3-a456-426614174000', {
        method: 'PATCH',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: JSON.stringify({ alt: 'x' }),
      }),
      { params: Promise.resolve({ id: '123e4567-e89b-12d3-a456-426614174000' }) },
    );
    expect(missing.status).toBe(404);

    const invalid = await mediaByIdRoute.PATCH(
      jsonRequest('/api/v1/media/nope', {
        method: 'PATCH',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: JSON.stringify({ alt: 'x' }),
      }),
      { params: Promise.resolve({ id: 'nope' }) },
    );
    expect(invalid.status).toBe(422);
  });

  it('refuses to delete an assigned medium with 409', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie, { slot: 'LOGO', position: '0' });
    const id = payload.data.id as string;
    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(409);
  });

  it('refuses to delete a line banner with 409 before touching storage (RF-PL-09)', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;
    const media = await prisma.media.findUnique({ where: { id } });
    expect(media).not.toBeNull();

    const brand = await prisma.brand.create({
      data: { slug: 'bellskin', name: 'BellSkin' },
    });
    await prisma.productLine.create({
      data: {
        brandId: brand.id,
        slug: 'cremas',
        name: 'Cremas',
        bannerMediaId: id,
      },
    });

    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('MEDIA_ASSIGNED');
    expect(memoryStorage(runtime).has(media?.storageKey ?? '')).toBe(true);
    expect(await prisma.media.findUnique({ where: { id } })).not.toBeNull();
  });

  it('deletes an unassigned medium, removes the object and audits', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;
    const media = await prisma.media.findUnique({ where: { id } });
    expect(media).not.toBeNull();

    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    expect(await prisma.media.findUnique({ where: { id } })).toBeNull();
    expect(memoryStorage(runtime).has(media?.storageKey ?? '')).toBe(false);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.delete' } });
    expect(audit).not.toBeNull();
  });

  it('truncates an over-long User-Agent in the media.delete audit', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;

    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie, 'user-agent': LONG_USER_AGENT }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.delete' } });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('derives the delete ipHash from CF-Connecting-IP only behind Cloudflare', async () => {
    runtime = installTestRuntime(prisma, { BEHIND_CLOUDFLARE: 'true' });
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;

    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie, 'cf-connecting-ip': '203.0.113.12' }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({ where: { action: 'media.delete' } });
    expect(audit?.ipHash).toBe(hashIp('203.0.113.12', runtime.env.adminIpHashSalt));
  });

  it('keeps the row and audits when DeleteObject fails (M2)', async () => {
    const cookie = await sessionCookie(runtime);
    const { payload } = await uploadJpeg(cookie);
    const id = payload.data.id as string;

    runtime = installTestRuntime(prisma, {}, new FailingDeleteStorage());
    const response = await mediaByIdRoute.DELETE(
      jsonRequest(`/api/v1/media/${id}`, {
        method: 'DELETE',
        headers: adminHeaders({ cookie }),
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(500);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('STORAGE_FAILED');

    // The row is kept so reconcile-media.mjs can repair the orphan.
    expect(await prisma.media.findUnique({ where: { id } })).not.toBeNull();
    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'media.object_delete_failed' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.after).toMatchObject({ errorType: 'Error' });
    expect(audit?.ipHash).toHaveLength(64);
  });

  it('chains audit rows with prevHash/rowHash (SEC-017)', async () => {
    const cookie = await sessionCookie(runtime);
    await uploadJpeg(cookie);
    await uploadJpeg(cookie);
    const rows = await prisma.adminAudit.findMany({ where: { action: 'media.upload' } });
    expect(rows).toHaveLength(2);
    const heads = rows.filter((row) => row.prevHash === null);
    const chained = rows.filter((row) => row.prevHash !== null);
    expect(heads).toHaveLength(1);
    expect(chained).toHaveLength(1);
    expect(chained[0]?.prevHash).toBe(heads[0]?.rowHash);
    expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.rowHash ?? ''))).toBe(true);
  });
});

describe('GET/PUT /api/v1/home/assignments', () => {
  async function seedMedia(cookie: string, count: number): Promise<string[]> {
    const ids: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const { payload } = await uploadJpeg(cookie);
      ids.push(payload.data.id);
    }
    return ids;
  }

  it('saves and lists Home assignments transactionally', async () => {
    const cookie = await sessionCookie(runtime);
    const ids = await seedMedia(cookie, 4);

    const put = await assignmentsRoute.PUT(
      jsonRequest('/api/v1/home/assignments', {
        method: 'PUT',
        headers: adminHeaders({
          cookie,
          'content-type': 'application/json',
          'user-agent': 'vitest-assign-agent',
          'x-forwarded-for': '203.0.113.11',
        }),
        body: JSON.stringify({
          assignments: [
            { mediaId: ids[0], slot: 'HERO_DESKTOP', position: 1, alt: 'Uno' },
            { mediaId: ids[1], slot: 'HERO_MOBILE', position: 1 },
            { mediaId: ids[2], slot: 'HERO_DESKTOP', position: 2 },
            { mediaId: ids[3], slot: 'HERO_MOBILE', position: 2 },
            { mediaId: ids[0], slot: 'LOGO', position: 0 },
            {
              mediaId: ids[0],
              slot: 'HIGHLIGHT',
              position: 1,
              refKey: 'serum-vitamina-c',
            },
          ],
        }),
      }),
    );
    expect(put.status).toBe(200);
    const saved = (await put.json()) as { data: { assignments: unknown[] } };
    expect(saved.data.assignments).toHaveLength(6);

    const get = await assignmentsRoute.GET(jsonRequest('/api/v1/home/assignments', {
      headers: adminHeaders({ cookie }),
    }));
    expect(get.status).toBe(200);
    const listed = (await get.json()) as { data: { assignments: Array<Record<string, unknown>> } };
    expect(listed.data.assignments).toHaveLength(6);
    const logo = listed.data.assignments.find((item) => item.slot === 'LOGO');
    expect(logo).toMatchObject({ position: 0, url: expect.any(String) });
    expect(JSON.stringify(listed)).not.toContain('storageKey');

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'home.assignments.save' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.userAgent).toBe('vitest-assign-agent');
    expect(audit?.ipHash).toBe(hashIp('203.0.113.11', runtime.env.adminIpHashSalt));
  });

  it('truncates an over-long User-Agent in the home.assignments.save audit', async () => {
    const cookie = await sessionCookie(runtime);
    const ids = await seedMedia(cookie, 1);
    const put = await assignmentsRoute.PUT(
      jsonRequest('/api/v1/home/assignments', {
        method: 'PUT',
        headers: adminHeaders({
          cookie,
          'content-type': 'application/json',
          'user-agent': LONG_USER_AGENT,
        }),
        body: JSON.stringify({
          assignments: [{ mediaId: ids[0], slot: 'LOGO', position: 0 }],
        }),
      }),
    );
    expect(put.status).toBe(200);
    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'home.assignments.save' },
    });
    expect(audit?.userAgent).toBe(TRUNCATED_USER_AGENT);
  });

  it('rejects an unpaired hero set with 422 (B1)', async () => {
    const cookie = await sessionCookie(runtime);
    const ids = await seedMedia(cookie, 2);
    const put = await assignmentsRoute.PUT(
      jsonRequest('/api/v1/home/assignments', {
        method: 'PUT',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: JSON.stringify({
          assignments: [
            { mediaId: ids[0], slot: 'HERO_DESKTOP', position: 1 },
            { mediaId: ids[1], slot: 'HERO_DESKTOP', position: 2 },
          ],
        }),
      }),
    );
    expect(put.status).toBe(422);
    const payload = (await put.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('INVALID_ASSIGNMENTS');
  });

  it('persists a reordered hero set (M5)', async () => {
    const cookie = await sessionCookie(runtime);
    const ids = await seedMedia(cookie, 4);
    const putAssignments = (desktopFirst: boolean) => {
      const first = desktopFirst ? [ids[0], ids[1]] : [ids[2], ids[3]];
      const second = desktopFirst ? [ids[2], ids[3]] : [ids[0], ids[1]];
      return assignmentsRoute.PUT(
        jsonRequest('/api/v1/home/assignments', {
          method: 'PUT',
          headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
          body: JSON.stringify({
            assignments: [
              { mediaId: first[0], slot: 'HERO_DESKTOP', position: 1 },
              { mediaId: first[1], slot: 'HERO_MOBILE', position: 1 },
              { mediaId: second[0], slot: 'HERO_DESKTOP', position: 2 },
              { mediaId: second[1], slot: 'HERO_MOBILE', position: 2 },
            ],
          }),
        }),
      );
    };

    await expect(putAssignments(true)).resolves.toMatchObject({ status: 200 });
    const firstGet = (await (
      await assignmentsRoute.GET(jsonRequest('/api/v1/home/assignments', {
        headers: adminHeaders({ cookie }),
      }))
    ).json()) as { data: { assignments: Array<Record<string, unknown>> } };
    const firstOrder = firstGet.data.assignments
      .filter((item) => item.slot === 'HERO_DESKTOP')
      .sort((a, b) => Number(a.position) - Number(b.position))
      .map((item) => item.mediaId);
    expect(firstOrder).toEqual([ids[0], ids[2]]);

    await expect(putAssignments(false)).resolves.toMatchObject({ status: 200 });
    const secondGet = (await (
      await assignmentsRoute.GET(jsonRequest('/api/v1/home/assignments', {
        headers: adminHeaders({ cookie }),
      }))
    ).json()) as { data: { assignments: Array<Record<string, unknown>> } };
    const secondOrder = secondGet.data.assignments
      .filter((item) => item.slot === 'HERO_DESKTOP')
      .sort((a, b) => Number(a.position) - Number(b.position))
      .map((item) => item.mediaId);
    expect(secondOrder).toEqual([ids[2], ids[0]]);
  });

  it('creates both hero slots when uploading with a hero slot (B1)', async () => {
    const cookie = await sessionCookie(runtime);
    const { response, payload } = await uploadJpeg(cookie, {
      slot: 'HERO_DESKTOP',
      position: '1',
      alt: 'Slide',
    });
    expect(response.status).toBe(201);
    const assignments = await prisma.mediaAssignment.findMany({
      where: { mediaId: payload.data.id },
    });
    expect(assignments.map((item) => item.slot).sort()).toEqual([
      'HERO_DESKTOP',
      'HERO_MOBILE',
    ]);
  });

  it('rejects an unknown HIGHLIGHT refKey with 422', async () => {
    const cookie = await sessionCookie(runtime);
    const ids = await seedMedia(cookie, 1);
    const put = await assignmentsRoute.PUT(
      jsonRequest('/api/v1/home/assignments', {
        method: 'PUT',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: JSON.stringify({
          assignments: [
            { mediaId: ids[0], slot: 'HIGHLIGHT', position: 1, refKey: 'unknown-slug' },
          ],
        }),
      }),
    );
    expect(put.status).toBe(422);
    const payload = (await put.json()) as { error: { code: string } };
    expect(payload.error.code).toBe('INVALID_REF_KEY');
  });

  it('rejects a non-existent media id with 422', async () => {
    const cookie = await sessionCookie(runtime);
    const put = await assignmentsRoute.PUT(
      jsonRequest('/api/v1/home/assignments', {
        method: 'PUT',
        headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
        body: JSON.stringify({
          assignments: [
            { mediaId: '123e4567-e89b-12d3-a456-426614174000', slot: 'LOGO', position: 0 },
          ],
        }),
      }),
    );
    expect(put.status).toBe(422);
  });

  it('requires a session', async () => {
    const get = await assignmentsRoute.GET(jsonRequest('/api/v1/home/assignments'));
    expect(get.status).toBe(401);
  });
});

describe('transport contract', () => {
  it('never leaks storageKey or stack traces and always sends no-store', async () => {
    const cookie = await sessionCookie(runtime);
    const { response, payload } = await uploadJpeg(cookie);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const body = JSON.stringify(payload);
    expect(body).not.toContain('storageKey');
    expect(body).not.toContain('stack');
  });
});
