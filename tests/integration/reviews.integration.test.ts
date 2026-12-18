import { PrismaClient } from '@prisma/client';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';
import middleware, { setMiddlewareSessionStoreForTests } from '../../middleware';
// The public route lives under the `[id]` folder because Next.js requires
// sibling dynamic segments to share a name; the value is the product slug.
import * as publicReviewRoute from '../../app/api/v1/products/[id]/reviews/route';
import * as reviewsRoute from '../../app/api/v1/reviews/route';
import * as reviewByIdRoute from '../../app/api/v1/reviews/[id]/route';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
  TEST_HOST,
  TEST_ORIGIN,
} from './helpers/media-admin-harness';

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

type AdminReview = {
  id: string;
  product: { id: string; slug: string; name: string; deletedAt: string | null };
  rating: number;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string | null;
  verifiedPurchase: boolean;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  consentVersion: string;
  consentAt: string;
  moderatedAt: string | null;
  createdAt: string;
};

let prisma: PrismaClient;
let runtime: ReturnType<typeof installTestRuntime>;

async function sessionCookie(): Promise<string> {
  const { token } = await createAdminSession({
    store: runtime.sessionStore,
    secret: runtime.env.adminSessionSecret,
    adminId: 'admin',
    userAgent: 'integration',
  });
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function publicHeaders(extra: Record<string, string> = {}): Headers {
  return new Headers({
    'content-type': 'application/json',
    'x-forwarded-for': '203.0.113.10',
    ...extra,
  });
}

async function postReview(
  slug: string,
  body: unknown,
  headers: Headers = publicHeaders(),
): Promise<Response> {
  return publicReviewRoute.POST(
    jsonRequest(`/api/v1/products/${slug}/reviews`, {
      method: 'POST',
      headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: slug }) },
  );
}

function validReview(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rating: 5,
    title: 'Excelente producto',
    body: 'Me encantó, deja la piel suave y hidratada.',
    authorName: 'Ana Pérez',
    authorEmail: 'ana@example.com',
    consent: true,
    website: '',
    elapsedMs: 5000,
    ...overrides,
  };
}

async function seedProduct(overrides: Record<string, unknown> = {}): Promise<string> {
  const product = await prisma.product.create({
    data: {
      slug: 'crema-facial',
      name: 'Crema facial',
      brand: "D'Adriana",
      published: true,
      ...overrides,
    },
  });
  return product.id;
}

async function adminGetReviews(cookie: string, query = ''): Promise<Response> {
  return reviewsRoute.GET(
    jsonRequest(`/api/v1/reviews${query}`, { headers: adminHeaders({ cookie }) }),
  );
}

async function adminPatchReview(
  id: string,
  cookie: string,
  body: unknown,
): Promise<Response> {
  return reviewByIdRoute.PATCH(
    jsonRequest(`/api/v1/reviews/${id}`, {
      method: 'PATCH',
      headers: adminHeaders({ cookie, 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

async function adminDeleteReview(id: string, cookie: string): Promise<Response> {
  return reviewByIdRoute.DELETE(
    jsonRequest(`/api/v1/reviews/${id}`, {
      method: 'DELETE',
      headers: adminHeaders({ cookie }),
    }),
    { params: Promise.resolve({ id }) },
  );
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
  await resetMediaData(prisma);
  runtime = installTestRuntime(prisma, { REVIEWS_ENABLED: 'true' });
  setMiddlewareSessionStoreForTests(runtime.sessionStore);
});

afterAll(async () => {
  setMiddlewareSessionStoreForTests(null);
  await prisma.$disconnect();
});

describe('public review submission', () => {
  it('creates a PENDING review and never returns the email', async () => {
    const productId = await seedProduct();
    const response = await postReview('crema-facial', validReview());

    expect(response.status).toBe(201);
    const payload = (await response.json()) as { id: string; status: string };
    expect(payload.status).toBe('PENDING');
    expect(payload.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(payload)).not.toContain('ana@example.com');

    const row = await prisma.review.findUnique({ where: { id: payload.id } });
    expect(row).not.toBeNull();
    expect(row?.productId).toBe(productId);
    expect(row?.status).toBe('PENDING');
    expect(row?.authorEmail).toBe('ana@example.com');
    expect(row?.consentVersion).toBe('2026-12');
    expect(row?.consentAt).toBeInstanceOf(Date);
    expect(row?.verifiedPurchase).toBe(false);
  });

  it('discards a filled honeypot without writing a row', async () => {
    await seedProduct();
    const response = await postReview('crema-facial', validReview({ website: 'bot' }));

    expect(response.status).toBe(201);
    const payload = (await response.json()) as { id: string; status: string };
    expect(payload.status).toBe('PENDING');
    expect(await prisma.review.count()).toBe(0);
  });

  it('discards a too-fast submission without writing a row', async () => {
    await seedProduct();
    const response = await postReview('crema-facial', validReview({ elapsedMs: 100 }));

    expect(response.status).toBe(201);
    expect(await prisma.review.count()).toBe(0);
  });

  it('rate-limits to three submissions per hour per ipHash', async () => {
    await seedProduct();
    for (let index = 0; index < 3; index += 1) {
      const response = await postReview('crema-facial', validReview());
      expect(response.status).toBe(201);
    }
    const fourth = await postReview('crema-facial', validReview());
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get('retry-after')).not.toBeNull();
    const payload = (await fourth.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('RATE_LIMITED');
  });

  it('rejects non-JSON content types with 415', async () => {
    await seedProduct();
    const response = await postReview(
      'crema-facial',
      validReview(),
      publicHeaders({ 'content-type': 'text/plain' }),
    );
    expect(response.status).toBe(415);
    const payload = (await response.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects a body larger than 8 KB with 413', async () => {
    await seedProduct();
    const response = await postReview(
      'crema-facial',
      JSON.stringify(validReview({ body: 'x'.repeat(9000) })),
      publicHeaders({ 'content-length': '9000' }),
    );
    expect(response.status).toBe(413);
    const payload = (await response.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('REVIEW_TOO_LARGE');
  });

  it('rejects invalid content with 422', async () => {
    await seedProduct();
    const invalidRating = await postReview('crema-facial', validReview({ rating: 6 }));
    expect(invalidRating.status).toBe(422);
    const invalidPayload = (await invalidRating.json()) as Envelope<unknown>;
    expect(invalidPayload.ok).toBe(false);
    if (!invalidPayload.ok) expect(invalidPayload.error.code).toBe('INVALID_REVIEW');

    const link = await postReview(
      'crema-facial',
      validReview({ body: 'Visita https://spam.example ahora' }),
    );
    expect(link.status).toBe(422);
  });

  it('returns 404 for an unknown or unpublished product', async () => {
    const missing = await postReview('no-existe', validReview());
    expect(missing.status).toBe(404);

    await seedProduct({ slug: 'borrador', published: false });
    const draft = await postReview('borrador', validReview());
    expect(draft.status).toBe(404);
  });

  it('returns 423 when reviews are disabled', async () => {
    runtime = installTestRuntime(prisma, { REVIEWS_ENABLED: 'false' });
    await seedProduct();
    const response = await postReview('crema-facial', validReview());
    expect(response.status).toBe(423);
    const payload = (await response.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('REVIEWS_DISABLED');
  });

  it('fails closed with 503 when the IP hash salt is missing', async () => {
    runtime = installTestRuntime(prisma, {
      REVIEWS_ENABLED: 'true',
      ADMIN_IP_HASH_SALT: '',
    });
    await seedProduct();
    const response = await postReview('crema-facial', validReview());
    expect(response.status).toBe(503);
    const payload = (await response.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('REVIEWS_UNAVAILABLE');
    expect(await prisma.review.count()).toBe(0);
  });
});

describe('admin review moderation', () => {
  it('lists pending reviews and filters by status and product', async () => {
    const productId = await seedProduct();
    const cookie = await sessionCookie();
    await postReview('crema-facial', validReview({ title: 'Primera opinión' }));

    const pending = await adminGetReviews(cookie);
    expect(pending.status).toBe(200);
    const pendingPayload = (await pending.json()) as Envelope<{ items: AdminReview[] }>;
    expect(pendingPayload.ok).toBe(true);
    if (!pendingPayload.ok) return;
    expect(pendingPayload.data.items).toHaveLength(1);
    expect(pendingPayload.data.items[0]?.authorEmail).toBe('ana@example.com');
    expect(pendingPayload.data.items[0]?.product.slug).toBe('crema-facial');

    const approved = await adminGetReviews(cookie, '?status=APPROVED');
    const approvedPayload = (await approved.json()) as Envelope<{ items: AdminReview[] }>;
    expect(approvedPayload.ok).toBe(true);
    if (approvedPayload.ok) expect(approvedPayload.data.items).toHaveLength(0);

    const byProduct = await adminGetReviews(cookie, `?productId=${productId}`);
    const byProductPayload = (await byProduct.json()) as Envelope<{ items: AdminReview[] }>;
    expect(byProductPayload.ok).toBe(true);
    if (byProductPayload.ok) expect(byProductPayload.data.items).toHaveLength(1);
  });

  it('approves a review, sets the moderator and audits without PII', async () => {
    await seedProduct();
    const cookie = await sessionCookie();
    const created = await postReview('crema-facial', validReview());
    const createdPayload = (await created.json()) as { id: string };

    const response = await adminPatchReview(createdPayload.id, cookie, {
      status: 'APPROVED',
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Envelope<AdminReview>;
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;
    expect(payload.data.status).toBe('APPROVED');
    expect(payload.data.moderatedAt).not.toBeNull();

    const row = await prisma.review.findUnique({ where: { id: createdPayload.id } });
    expect(row?.moderatedBy).toBe('admin');

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'review.moderate', entityId: createdPayload.id },
    });
    expect(audit).not.toBeNull();
    expect(audit?.entityType).toBe('review');
    expect(audit?.before).toEqual({ status: 'PENDING' });
    expect(audit?.after).toEqual({ status: 'APPROVED' });
    expect(JSON.stringify(audit?.before)).not.toContain('ana@example.com');
    expect(JSON.stringify(audit?.after)).not.toContain('Excelente');
  });

  it('marks a purchase as verified and audits the flag only', async () => {
    await seedProduct();
    const cookie = await sessionCookie();
    const created = await postReview('crema-facial', validReview());
    const createdPayload = (await created.json()) as { id: string };

    const response = await adminPatchReview(createdPayload.id, cookie, {
      verifiedPurchase: true,
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as Envelope<AdminReview>;
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;
    expect(payload.data.verifiedPurchase).toBe(true);

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'review.verify', entityId: createdPayload.id },
    });
    expect(audit?.before).toEqual({ verifiedPurchase: false });
    expect(audit?.after).toEqual({ verifiedPurchase: true });
  });

  it('rejects an empty patch and an invalid status', async () => {
    await seedProduct();
    const cookie = await sessionCookie();
    const created = await postReview('crema-facial', validReview());
    const createdPayload = (await created.json()) as { id: string };

    const empty = await adminPatchReview(createdPayload.id, cookie, {});
    expect(empty.status).toBe(422);
    const emptyPayload = (await empty.json()) as Envelope<unknown>;
    expect(emptyPayload.ok).toBe(false);
    if (!emptyPayload.ok) expect(emptyPayload.error.code).toBe('INVALID_REVIEW_STATUS');

    const invalid = await adminPatchReview(createdPayload.id, cookie, {
      status: 'MAYBE',
    });
    expect(invalid.status).toBe(422);
  });

  it('deletes a review physically and audits the minimum fields', async () => {
    await seedProduct();
    const cookie = await sessionCookie();
    const created = await postReview('crema-facial', validReview());
    const createdPayload = (await created.json()) as { id: string };

    const response = await adminDeleteReview(createdPayload.id, cookie);
    expect(response.status).toBe(204);
    expect(await prisma.review.findUnique({ where: { id: createdPayload.id } })).toBeNull();

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'review.delete', entityId: createdPayload.id },
    });
    expect(audit).not.toBeNull();
    expect(audit?.before).toEqual({
      status: 'PENDING',
      rating: 5,
      productSlug: 'crema-facial',
    });
    expect(audit?.after).toEqual({ id: createdPayload.id });
    const serialized = JSON.stringify({ before: audit?.before, after: audit?.after });
    expect(serialized).not.toContain('ana@example.com');
    expect(serialized).not.toContain('Ana Pérez');
    expect(serialized).not.toContain('Me encantó');
  });

  it('returns 404 for an unknown review and 422 for a malformed id', async () => {
    const cookie = await sessionCookie();
    const missing = await adminPatchReview(
      '123e4567-e89b-12d3-a456-426614174000',
      cookie,
      { status: 'APPROVED' },
    );
    expect(missing.status).toBe(404);

    const malformed = await adminPatchReview('nope', cookie, { status: 'APPROVED' });
    expect(malformed.status).toBe(422);
  });

  it('requires a session for the admin queue', async () => {
    const response = await adminGetReviews('');
    expect(response.status).toBe(401);
  });
});

describe('product rating aggregate (DD-CAT-03 section 4)', () => {
  it('recomputes products.ratingAverage/ratingCount on approve, reject and delete', async () => {
    const productId = await seedProduct();
    const cookie = await sessionCookie();
    const ids: string[] = [];
    for (const rating of [5, 4, 3]) {
      const created = await postReview('crema-facial', validReview({ rating }));
      const payload = (await created.json()) as { id: string };
      ids.push(payload.id);
    }

    // Pending reviews never affect the aggregate.
    let product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(product.ratingAverage).toBeNull();
    expect(product.ratingCount).toBe(0);

    for (const id of ids) {
      const response = await adminPatchReview(id, cookie, { status: 'APPROVED' });
      expect(response.status).toBe(200);
    }
    product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(product.ratingAverage).toBe(4);
    expect(product.ratingCount).toBe(3);

    // Rejecting one leaves two approved reviews: (5 + 4) / 2 = 4.5.
    const rejected = await adminPatchReview(ids[2] as string, cookie, { status: 'REJECTED' });
    expect(rejected.status).toBe(200);
    product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(product.ratingAverage).toBe(4.5);
    expect(product.ratingCount).toBe(2);

    // Deleting one leaves a single approved review.
    const deleted = await adminDeleteReview(ids[0] as string, cookie);
    expect(deleted.status).toBe(204);
    product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(product.ratingAverage).toBe(4);
    expect(product.ratingCount).toBe(1);
  });
});

describe('product details migration A', () => {
  it('backfills instructions from howToUse and defaults the new arrays', async () => {
    const product = await prisma.product.create({
      data: {
        slug: 'backfill',
        name: 'Backfill',
        brand: 'Marca',
        howToUse: 'Aplicar de noche',
      },
    });

    const before = await prisma.product.findUnique({ where: { id: product.id } });
    expect(before?.instructions).toBeNull();
    expect(before?.benefits).toEqual([]);
    expect(before?.skinTypes).toEqual([]);
    expect(before?.usageTypes).toEqual([]);

    // Same statement as migration A step 3 (expand/contract backfill).
    await prisma.$executeRawUnsafe(
      `UPDATE "products"
          SET "instructions" = "howToUse"
        WHERE "howToUse" IS NOT NULL
          AND "instructions" IS NULL`,
    );

    const after = await prisma.product.findUnique({
      where: { id: product.id },
      select: { instructions: true },
    });
    expect(after?.instructions).toBe('Aplicar de noche');
  });
});

describe('review schema constraints', () => {
  it('enforces the rating CHECK and the product foreign key cascade', async () => {
    const productId = await seedProduct();
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "reviews"
          ("id", "productId", "rating", "title", "body", "authorName",
           "consentVersion", "consentAt", "updatedAt")
         VALUES ($1, $2, 6, 'Título', 'Cuerpo suficientemente largo', 'Ana',
                 '2026-12', NOW(), NOW())`,
        '323e4567-e89b-12d3-a456-426614174000',
        productId,
      ),
    ).rejects.toThrow();

    await prisma.review.create({
      data: {
        productId,
        rating: 4,
        title: 'Buena',
        body: 'Cuerpo suficientemente largo',
        authorName: 'Ana',
        consentVersion: '2026-12',
        consentAt: new Date(),
      },
    });
    expect(await prisma.review.count()).toBe(1);

    await prisma.product.delete({ where: { id: productId } });
    expect(await prisma.review.count()).toBe(0);
  });
});

describe('middleware public allowlist', () => {
  it('lets the public POST through and keeps the admin API protected', async () => {
    process.env.MEDIA_ADMIN_ENABLED = 'true';
    process.env.ADMIN_SESSION_SECRET = 'integration-session-secret';
    process.env.NEXT_PUBLIC_SITE_URL = TEST_ORIGIN;

    const publicResponse = await middleware(
      new NextRequest(`http://${TEST_HOST}/api/v1/products/crema-facial/reviews`, {
        method: 'POST',
        headers: new Headers({ 'content-type': 'application/json' }),
        body: JSON.stringify(validReview()),
      }),
    );
    expect(publicResponse.status).toBe(200);

    const protectedResponse = await middleware(
      new NextRequest(
        `http://${TEST_HOST}/api/v1/products/123e4567-e89b-12d3-a456-426614174000`,
        { method: 'GET' },
      ),
    );
    expect(protectedResponse.status).toBe(401);

    const reviewsResponse = await middleware(
      new NextRequest(`http://${TEST_HOST}/api/v1/reviews`, { method: 'GET' }),
    );
    expect(reviewsResponse.status).toBe(401);
  });
});