import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';
import * as productsRoute from '../../app/api/v1/products/route';
import * as productByIdRoute from '../../app/api/v1/products/[id]/route';
import * as productGalleryRoute from '../../app/api/v1/products/[id]/gallery/route';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
} from './helpers/media-admin-harness';

type ProductDto = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  priceLabel: string | null;
  available: boolean;
  published: boolean;
  gallery: Array<{ mediaId: string; position: number; alt: string | null; url: string }>;
  createdAt: string;
  updatedAt: string;
};

type Envelope<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; details?: unknown } };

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

function jsonHeaders(cookie: string, extra: Record<string, string> = {}): Headers {
  return adminHeaders({ cookie, 'content-type': 'application/json', ...extra });
}

async function postProduct(
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: Envelope<ProductDto> }> {
  const response = await productsRoute.POST(
    jsonRequest('/api/v1/products', {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
  );
  return { response, payload: (await response.json()) as Envelope<ProductDto> };
}

async function patchProduct(
  id: string,
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: Envelope<ProductDto> }> {
  const response = await productByIdRoute.PATCH(
    jsonRequest(`/api/v1/products/${id}`, {
      method: 'PATCH',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { response, payload: (await response.json()) as Envelope<ProductDto> };
}

async function getProduct(id: string, cookie: string): Promise<Response> {
  return productByIdRoute.GET(jsonRequest(`/api/v1/products/${id}`, {
    headers: adminHeaders({ cookie }),
  }), { params: Promise.resolve({ id }) });
}

async function deleteProduct(id: string, cookie: string): Promise<Response> {
  return productByIdRoute.DELETE(jsonRequest(`/api/v1/products/${id}`, {
    method: 'DELETE',
    headers: adminHeaders({ cookie }),
  }), { params: Promise.resolve({ id }) });
}

async function putGallery(
  id: string,
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: Envelope<{ gallery: ProductDto['gallery'] }> }> {
  const response = await productGalleryRoute.PUT(
    jsonRequest(`/api/v1/products/${id}/gallery`, {
      method: 'PUT',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { response, payload: (await response.json()) as Envelope<{ gallery: ProductDto['gallery'] }> };
}

async function listProducts(cookie: string, query = ''): Promise<Response> {
  return productsRoute.GET(
    jsonRequest(`/api/v1/products${query}`, { headers: adminHeaders({ cookie }) }),
  );
}

async function seedMedia(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `aaaaaaaa-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    await prisma.media.create({
      data: {
        id,
        storageKey: `media/${id}/original.jpg`,
        url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        bytes: 1000,
        checksum: 'a'.repeat(64),
      },
    });
    ids.push(id);
  }
  return ids;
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
  runtime = installTestRuntime(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('product CRUD API', () => {
  it('creates a product with a proposed slug, audits and returns the DTO', async () => {
    const cookie = await sessionCookie();
    const { response, payload } = await postProduct(cookie, {
      name: 'Crema Facial',
      brand: "D'Adriana",
      priceLabel: '$ 45.000',
    });

    expect(response.status).toBe(201);
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;
    expect(payload.data.slug).toBe('crema-facial');
    expect(payload.data.available).toBe(true);
    expect(payload.data.published).toBe(false);
    expect(payload.data.gallery).toEqual([]);
    expect(JSON.stringify(payload)).not.toContain('storageKey');

    const audit = await prisma.adminAudit.findFirst({ where: { action: 'product.create' } });
    expect(audit).not.toBeNull();
    expect(audit?.entityType).toBe('product');
    // DD-CAT-V2 M1/M4: product audit rows are keyed by UUID.
    expect(audit?.entityId).toBe(payload.data.id);
  });

  it('rejects an invalid payload and a conflicting slug', async () => {
    const cookie = await sessionCookie();
    const invalid = await postProduct(cookie, { name: '', brand: "D'Adriana" });
    expect(invalid.response.status).toBe(422);
    expect(invalid.payload.ok).toBe(false);
    if (invalid.payload.ok) return;
    expect(invalid.payload.error.code).toBe('INVALID_PRODUCT');

    const first = await postProduct(cookie, { slug: 'crema-facial', name: 'Uno', brand: 'Marca' });
    expect(first.response.status).toBe(201);
    const conflict = await postProduct(cookie, {
      slug: 'crema-facial',
      name: 'Dos',
      brand: 'Marca',
    });
    expect(conflict.response.status).toBe(409);
    if (conflict.payload.ok) return;
    expect(conflict.payload.error.code).toBe('SLUG_CONFLICT');
  });

  it('rejects a malformed lineId on POST and PATCH', async () => {
    const cookie = await sessionCookie();

    const rejected = await postProduct(cookie, {
      name: 'Crema',
      brand: 'Marca',
      lineId: 'not-a-uuid',
    });
    expect(rejected.response.status).toBe(422);
    expect(rejected.payload.ok).toBe(false);
    if (!rejected.payload.ok) {
      expect(rejected.payload.error.code).toBe('INVALID_PRODUCT');
      expect(rejected.payload.error.details).toEqual({ field: 'lineId' });
    }
    expect(await prisma.product.count()).toBe(0);

    const created = await postProduct(cookie, { slug: 'crema', name: 'Crema', brand: 'Marca' });
    expect(created.response.status).toBe(201);
    if (!created.payload.ok) return;
    const id = created.payload.data.id;

    const invalidPatch = await patchProduct(id, cookie, { lineId: 'bad-uuid' });
    expect(invalidPatch.response.status).toBe(422);
    expect(invalidPatch.payload.ok).toBe(false);
    if (!invalidPatch.payload.ok) {
      expect(invalidPatch.payload.error.code).toBe('INVALID_PRODUCT');
    }
    const unchanged = await prisma.product.findUnique({ where: { id } });
    expect(unchanged?.lineId).toBeNull();
    expect(unchanged?.name).toBe('Crema');
  });

  it('lists, filters and paginates without leaking deleted rows', async () => {
    const cookie = await sessionCookie();
    await postProduct(cookie, { slug: 'uno', name: 'Uno', brand: 'Marca', published: true });
    const draft = await postProduct(cookie, {
      slug: 'dos',
      name: 'Dos',
      brand: 'Marca',
      available: false,
    });

    const all = (await (await listProducts(cookie)).json()) as Envelope<{
      items: ProductDto[];
      nextCursor: string | null;
    }>;
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.data.items).toHaveLength(2);

    const published = (await (await listProducts(cookie, '?status=published')).json()) as typeof all;
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(published.data.items.map((item) => item.slug)).toEqual(['uno']);

    const unavailable = (await (await listProducts(cookie, '?status=unavailable')).json()) as typeof all;
    expect(unavailable.ok).toBe(true);
    if (!unavailable.ok) return;
    expect(unavailable.data.items.map((item) => item.slug)).toEqual(['dos']);

    const search = (await (await listProducts(cookie, '?q=dos')).json()) as typeof all;
    expect(search.ok).toBe(true);
    if (!search.ok) return;
    expect(search.data.items.map((item) => item.slug)).toEqual(['dos']);

    if (draft.payload.ok) {
      const deleted = await deleteProduct(draft.payload.data.id, cookie);
      expect(deleted.status).toBe(204);
    }
    const afterDelete = (await (await listProducts(cookie)).json()) as typeof all;
    expect(afterDelete.ok).toBe(true);
    if (!afterDelete.ok) return;
    expect(afterDelete.data.items.map((item) => item.slug)).toEqual(['uno']);
  });

  it('returns 404 for an unknown product and 422 for a malformed id', async () => {
    const cookie = await sessionCookie();
    const missing = await getProduct('123e4567-e89b-12d3-a456-426614174000', cookie);
    expect(missing.status).toBe(404);
    const missingPayload = (await missing.json()) as Envelope<unknown>;
    expect(missingPayload.ok).toBe(false);
    if (missingPayload.ok) return;
    expect(missingPayload.error.code).toBe('PRODUCT_NOT_FOUND');

    const invalid = await getProduct('nope', cookie);
    expect(invalid.status).toBe(422);
  });

  it('updates fields, enforces SLUG_IMMUTABLE and blocks deleting a published product', async () => {
    const cookie = await sessionCookie();
    const created = await postProduct(cookie, {
      slug: 'crema-facial',
      name: 'Crema',
      brand: 'Marca',
    });
    expect(created.response.status).toBe(201);
    if (!created.payload.ok) return;

    const updated = await patchProduct(created.payload.data.id, cookie, {
      priceLabel: '$ 50.000',
      published: true,
    });
    expect(updated.response.status).toBe(200);
    if (!updated.payload.ok) return;
    expect(updated.payload.data.priceLabel).toBe('$ 50.000');
    expect(updated.payload.data.published).toBe(true);

    const publishAudit = await prisma.adminAudit.findFirst({
      where: { action: 'product.publish' },
    });
    expect(publishAudit).not.toBeNull();

    const immutable = await patchProduct(created.payload.data.id, cookie, {
      slug: 'crema-facial-2',
    });
    expect(immutable.response.status).toBe(409);
    if (immutable.payload.ok) return;
    expect(immutable.payload.error.code).toBe('SLUG_IMMUTABLE');

    const deletePublished = await deleteProduct(created.payload.data.id, cookie);
    expect(deletePublished.status).toBe(409);
    if (deletePublished.ok) return;
    const deletedPayload = (await deletePublished.json()) as Envelope<unknown>;
    expect(deletedPayload.ok).toBe(false);
    if (!deletedPayload.ok) {
      expect(deletedPayload.error.code).toBe('PRODUCT_PUBLISHED');
    }

    // Unpublishing makes the slug editable again.
    const unpublished = await patchProduct(created.payload.data.id, cookie, {
      published: false,
    });
    expect(unpublished.response.status).toBe(200);
    const renamed = await patchProduct(created.payload.data.id, cookie, {
      slug: 'crema-facial-2',
    });
    expect(renamed.response.status).toBe(200);
    if (renamed.payload.ok) {
      expect(renamed.payload.data.slug).toBe('crema-facial-2');
    }
  });

  it('deletes a draft logically, keeping the row out of the list', async () => {
    const cookie = await sessionCookie();
    const created = await postProduct(cookie, { slug: 'borrador', name: 'Borrador', brand: 'Marca' });
    if (!created.payload.ok) return;

    const response = await deleteProduct(created.payload.data.id, cookie);
    expect(response.status).toBe(204);

    const row = await prisma.product.findUnique({ where: { id: created.payload.data.id } });
    expect(row?.deletedAt).not.toBeNull();

    const audit = await prisma.adminAudit.findFirst({ where: { action: 'product.delete' } });
    expect(audit).not.toBeNull();

    const listed = (await (await listProducts(cookie)).json()) as Envelope<{ items: ProductDto[] }>;
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.data.items).toHaveLength(0);
  });
});

describe('product gallery API', () => {
  it('replaces the gallery atomically, orders positions and audits', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(3);
    const created = await postProduct(cookie, { slug: 'crema', name: 'Crema', brand: 'Marca' });
    if (!created.payload.ok) return;
    const id = created.payload.data.id;

    const first = await putGallery(id, cookie, {
      items: [
        { mediaId: mediaIds[0], alt: 'Primera' },
        { mediaId: mediaIds[1] },
      ],
    });
    expect(first.response.status).toBe(200);
    if (!first.payload.ok) return;
    expect(first.payload.data.gallery.map((item) => item.position)).toEqual([1, 2]);
    expect(first.payload.data.gallery[0]?.alt).toBe('Primera');
    expect(first.payload.data.gallery[0]?.url).toContain(mediaIds[0] as string);

    // A second save replaces the whole gallery instead of appending.
    const second = await putGallery(id, cookie, { items: [{ mediaId: mediaIds[2] }] });
    expect(second.response.status).toBe(200);
    if (!second.payload.ok) return;
    expect(second.payload.data.gallery).toHaveLength(1);
    expect(second.payload.data.gallery[0]?.position).toBe(1);

    const assignments = await prisma.mediaAssignment.findMany({
      where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY', refKey: 'crema' },
    });
    expect(assignments).toHaveLength(1);
    expect(assignments[0]?.mediaId).toBe(mediaIds[2]);

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'product.gallery.save' },
    });
    expect(audit).not.toBeNull();
    expect(audit?.entityId).toBe(created.payload.ok ? created.payload.data.id : null);
  });

  it('allows every product to have its own position 1', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(2);
    const one = await postProduct(cookie, { slug: 'uno', name: 'Uno', brand: 'Marca' });
    const two = await postProduct(cookie, { slug: 'dos', name: 'Dos', brand: 'Marca' });
    if (!one.payload.ok || !two.payload.ok) return;

    expect(
      (await putGallery(one.payload.data.id, cookie, { items: [{ mediaId: mediaIds[0] }] }))
        .response.status,
    ).toBe(200);
    expect(
      (await putGallery(two.payload.data.id, cookie, { items: [{ mediaId: mediaIds[1] }] }))
        .response.status,
    ).toBe(200);

    const grouped = await prisma.mediaAssignment.groupBy({
      by: ['refKey'],
      where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY' },
    });
    expect(grouped.map((row) => row.refKey).sort()).toEqual(['dos', 'uno']);
  });

  it('rejects invalid media ids, duplicates and a medium reused by another product', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(2);
    const created = await postProduct(cookie, { slug: 'crema', name: 'Crema', brand: 'Marca' });
    if (!created.payload.ok) return;
    const id = created.payload.data.id;

    const invalid = await putGallery(id, cookie, {
      items: [{ mediaId: 'not-a-uuid' }],
    });
    expect(invalid.response.status).toBe(422);
    if (!invalid.payload.ok) expect(invalid.payload.error.code).toBe('INVALID_MEDIA_ID');

    const duplicate = await putGallery(id, cookie, {
      items: [{ mediaId: mediaIds[0] }, { mediaId: mediaIds[0] }],
    });
    expect(duplicate.response.status).toBe(422);
    if (!duplicate.payload.ok) expect(duplicate.payload.error.code).toBe('INVALID_GALLERY');

    // A medium already assigned to another product violates the shared library
    // rule `@@unique([mediaId, scope, slot])`.
    const saved = await putGallery(id, cookie, { items: [{ mediaId: mediaIds[0] }] });
    expect(saved.response.status).toBe(200);

    const other = await postProduct(cookie, { slug: 'otro', name: 'Otro', brand: 'Marca' });
    if (!other.payload.ok) return;
    const conflict = await putGallery(other.payload.data.id, cookie, {
      items: [{ mediaId: mediaIds[1] }, { mediaId: mediaIds[0] }],
    });
    expect(conflict.response.status).toBe(409);
    if (!conflict.payload.ok) expect(conflict.payload.error.code).toBe('SLOT_CONFLICT');
  });

  it('rewrites the gallery refKey when a draft slug changes', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(1);
    const created = await postProduct(cookie, { slug: 'viejo', name: 'Crema', brand: 'Marca' });
    if (!created.payload.ok) return;
    const id = created.payload.data.id;

    await putGallery(id, cookie, { items: [{ mediaId: mediaIds[0] }] });
    const renamed = await patchProduct(id, cookie, { slug: 'nuevo' });
    expect(renamed.response.status).toBe(200);

    const assignments = await prisma.mediaAssignment.findMany({
      where: { scope: 'PRODUCT', slot: 'PRODUCT_GALLERY' },
    });
    expect(assignments).toHaveLength(1);
    expect(assignments[0]?.refKey).toBe('nuevo');

    const detail = await getProduct(id, cookie);
    const payload = (await detail.json()) as Envelope<ProductDto>;
    expect(payload.ok).toBe(true);
    if (payload.ok) expect(payload.data.gallery).toHaveLength(1);
  });

  it('still enforces the Home partial unique index after the migration', async () => {
    const mediaIds = await seedMedia(2);
    await prisma.mediaAssignment.create({
      data: { mediaId: mediaIds[0] as string, scope: 'HOME', slot: 'LOGO', position: 0 },
    });
    await expect(
      prisma.mediaAssignment.create({
        data: { mediaId: mediaIds[1] as string, scope: 'HOME', slot: 'LOGO', position: 0 },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });
});

describe('product API guard', () => {
  it('requires a session and the CSRF trio', async () => {
    const unauthenticated = await productsRoute.GET(
      jsonRequest('/api/v1/products', { headers: adminHeaders() }),
    );
    expect(unauthenticated.status).toBe(401);

    const cookie = await sessionCookie();
    const mutation = await productsRoute.POST(
      jsonRequest('/api/v1/products', {
        method: 'POST',
        headers: new Headers({
          origin: 'http://localhost:3000',
          cookie,
          'content-type': 'application/json',
        }),
        body: JSON.stringify({ name: 'X', brand: 'Y' }),
      }),
    );
    expect(mutation.status).toBe(403);
  });

  it('returns 423 when the admin flag is disabled', async () => {
    runtime = installTestRuntime(prisma, { MEDIA_ADMIN_ENABLED: 'false' });
    const cookie = await sessionCookie();
    const response = await listProducts(cookie);
    expect(response.status).toBe(423);
    const payload = (await response.json()) as Envelope<unknown>;
    expect(payload.ok).toBe(false);
    if (!payload.ok) expect(payload.error.code).toBe('ADMIN_DISABLED');
  });

  it('applies the per-session API budget', async () => {
    const cookie = await sessionCookie();
    let last: Response = new Response();
    for (let request = 0; request < 125; request += 1) {
      last = await listProducts(cookie);
    }
    expect(last.status).toBe(429);
    expect(last.headers.get('retry-after')).not.toBeNull();
  });
});
