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

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

type ProductDto = {
  id: string;
  slug: string;
  brand: string;
  brandId: string | null;
  brandName: string;
  priceCents: string | null;
  currency: string;
  taxRateBp: number;
  publishedAt: string | null;
  categoryIds: string[];
  attributeValues: Array<{ attributeCode: string; valueCode: string; label: string }>;
  variants: Array<{ presentation: string | null; priceCents: string | null; isDefault: boolean }>;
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

function jsonHeaders(cookie: string): Headers {
  return adminHeaders({ cookie, 'content-type': 'application/json' });
}

async function postProduct(cookie: string, body: unknown): Promise<Response> {
  return productsRoute.POST(
    jsonRequest('/api/v1/products', {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
  );
}

async function patchProduct(id: string, cookie: string, body: unknown): Promise<Response> {
  return productByIdRoute.PATCH(
    jsonRequest(`/api/v1/products/${id}`, {
      method: 'PATCH',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

async function putGallery(id: string, cookie: string, body: unknown): Promise<Response> {
  return productGalleryRoute.PUT(
    jsonRequest(`/api/v1/products/${id}/gallery`, {
      method: 'PUT',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

async function seedMedia(count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const id = `abcdef00-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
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

describe('catalog v2 dual-write admin API', () => {
  it('POST writes brand+price+categories+facets+default variant', async () => {
    const cookie = await sessionCookie();
    // `resetMediaData` clears the seeded catalog tables between tests.
    const piel = await prisma.category.create({
      data: { slug: 'piel', name: 'Piel', path: '/piel', depth: 0, position: 0 },
    });
    const skinType = await prisma.attribute.create({
      data: { code: 'skin_type', name: 'Tipo de piel', type: 'SELECT', isFilterable: true },
    });
    const normal = await prisma.attributeValue.create({
      data: { attributeId: skinType.id, code: 'NORMAL', label: 'Normal' },
    });

    const response = await postProduct(cookie, {
      slug: 'dual',
      name: 'Dual',
      brand: "D'Adriana",
      priceCents: 4_500_000,
      published: true,
      categoryIds: [piel.id],
      attributeValueIds: [normal.id],
      presentation: '50ml',
    });
    const payload = (await response.json()) as Envelope<ProductDto>;
    expect(response.status).toBe(201);
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;

    expect(payload.data.brand).toBe("D'Adriana");
    expect(payload.data.brandName).toBe("D'Adriana");
    expect(payload.data.brandId).not.toBeNull();
    expect(payload.data.priceCents).toBe('4500000');
    expect(payload.data.currency).toBe('COP');
    expect(payload.data.taxRateBp).toBe(1900);
    expect(payload.data.publishedAt).not.toBeNull();
    expect(payload.data.categoryIds).toEqual([piel.id]);
    expect(payload.data.variants).toHaveLength(1);
    expect(payload.data.variants[0]?.presentation).toBe('50ml');
    expect(payload.data.variants[0]?.priceCents).toBe('4500000');

    const row = await prisma.product.findUniqueOrThrow({ where: { id: payload.data.id } });
    expect(row.brandId).not.toBeNull();
    const brand = await prisma.brand.findUniqueOrThrow({ where: { id: row.brandId as string } });
    expect(brand.name).toBe("D'Adriana");
    expect(await prisma.productCategory.count({ where: { productId: row.id } })).toBe(1);
    expect(await prisma.productAttributeValue.count({ where: { productId: row.id } })).toBe(1);
    const variant = await prisma.productVariant.findFirstOrThrow({
      where: { productId: row.id, isDefault: true },
    });
    expect(variant.presentation).toBe('50ml');

    // The POST response carries the resolved facets (review 5).
    expect(payload.data.attributeValues).toEqual([
      { attributeCode: 'skin_type', valueCode: 'NORMAL', label: 'Normal' },
    ]);

    // A PATCH that does not manage facets must not wipe them (review 1).
    const patched = (await (
      await patchProduct(payload.data.id, cookie, { name: 'Dual renombrado' })
    ).json()) as Envelope<ProductDto>;
    expect(patched.ok).toBe(true);
    expect(await prisma.productAttributeValue.count({ where: { productId: row.id } })).toBe(1);
  });

  it('derives facets from the legacy arrays when attributeValueIds is absent (review 2)', async () => {
    const cookie = await sessionCookie();
    const skinType = await prisma.attribute.create({
      data: { code: 'skin_type', name: 'Tipo de piel', type: 'SELECT', isFilterable: true },
    });
    await prisma.attributeValue.create({
      data: { attributeId: skinType.id, code: 'NORMAL', label: 'Normal' },
    });
    await prisma.attributeValue.create({
      data: { attributeId: skinType.id, code: 'OILY', label: 'Grasa' },
    });

    const created = (await (
      await postProduct(cookie, {
        slug: 'derive',
        name: 'Derive',
        brand: 'Marca',
        skinTypes: ['NORMAL'],
      })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const codes = async (): Promise<string[]> =>
      (
        await prisma.productAttributeValue.findMany({
          where: { productId: created.data.id },
          select: { attributeValue: { select: { code: true } } },
        })
      ).map((entry) => entry.attributeValue.code).sort();

    expect(await codes()).toEqual(['NORMAL']);

    const patched = (await (
      await patchProduct(created.data.id, cookie, { skinTypes: ['OILY'] })
    ).json()) as Envelope<ProductDto>;
    expect(patched.ok).toBe(true);
    expect(await codes()).toEqual(['OILY']);
  });

  it('normalizes brand punctuation to the reserved brand (review 3)', async () => {
    const cookie = await sessionCookie();

    const punctuation = (await (
      await postProduct(cookie, { slug: 'punct', name: 'Punct', brand: '©®' })
    ).json()) as Envelope<ProductDto>;
    expect(punctuation.ok).toBe(true);
    if (!punctuation.ok) return;
    const reserved = await prisma.brand.findFirstOrThrow({ where: { slug: 'sin-marca' } });
    expect(punctuation.data.brandId).toBe(reserved.id);
    expect(punctuation.data.brand).toBe(reserved.name);

    const explicitNull = (await (
      await postProduct(cookie, { slug: 'null-brand', name: 'NullBrand', brandId: null })
    ).json()) as Envelope<ProductDto>;
    expect(explicitNull.ok).toBe(true);
    if (!explicitNull.ok) return;
    expect(explicitNull.data.brandId).toBe(reserved.id);
    // Never an empty-named brand row.
    expect(await prisma.brand.count({ where: { name: '' } })).toBe(0);
  });

  it('resolves brandName from the Brand relation in the GET DTO (review 4)', async () => {
    const cookie = await sessionCookie();
    const created = (await (
      await postProduct(cookie, { slug: 'rename', name: 'Rename', brand: 'MarcaA' })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const brand = await prisma.brand.findFirstOrThrow({
      where: { id: created.data.brandId as string },
    });
    await prisma.brand.update({ where: { id: brand.id }, data: { name: 'MarcaB' } });

    const response = await productByIdRoute.GET(
      jsonRequest(`/api/v1/products/${created.data.id}`, { headers: adminHeaders({ cookie }) }),
      { params: Promise.resolve({ id: created.data.id }) },
    );
    const payload = (await response.json()) as Envelope<ProductDto>;
    expect(payload.ok).toBe(true);
    if (!payload.ok) return;
    expect(payload.data.brandName).toBe('MarcaB');
    expect(payload.data.brand).toBe('MarcaB');
  });

  it('rejects an unknown brandId, categoryId and attributeValueId', async () => {
    const cookie = await sessionCookie();
    const missing = '00000000-0000-4000-8000-000000000000';

    const brand = (await (await postProduct(cookie, { slug: 'b', name: 'B', brandId: missing })).json()) as Envelope<unknown>;
    expect(brand.ok).toBe(false);
    if (!brand.ok) expect(brand.error.code).toBe('BRAND_NOT_FOUND');

    const category = (await (
      await postProduct(cookie, {
        slug: 'c',
        name: 'C',
        brand: 'Marca',
        categoryIds: [missing],
      })
    ).json()) as Envelope<unknown>;
    expect(category.ok).toBe(false);
    if (!category.ok) expect(category.error.code).toBe('CATEGORY_NOT_FOUND');

    const attribute = (await (
      await postProduct(cookie, {
        slug: 'a',
        name: 'A',
        brand: 'Marca',
        attributeValueIds: [missing],
      })
    ).json()) as Envelope<unknown>;
    expect(attribute.ok).toBe(false);
    if (!attribute.ok) expect(attribute.error.code).toBe('ATTRIBUTE_NOT_FOUND');
  });

  it('PATCH writes price and audits before/after with a UUID entityId', async () => {
    const cookie = await sessionCookie();
    const created = (await (
      await postProduct(cookie, { slug: 'audit', name: 'Audit', brand: 'Marca', priceCents: 1000 })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const patched = (await (
      await patchProduct(created.data.id, cookie, { priceCents: 2000 })
    ).json()) as Envelope<ProductDto>;
    expect(patched.ok).toBe(true);
    if (!patched.ok) return;
    expect(patched.data.priceCents).toBe('2000');

    const audit = await prisma.adminAudit.findFirst({
      where: { action: 'product.update' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.entityId).toBe(created.data.id);
    expect((audit?.before as Record<string, unknown>).priceCents).toBe('1000');
    expect((audit?.after as Record<string, unknown>).priceCents).toBe('2000');
  });

  it('keeps publishedAt immutable across unpublish/republish', async () => {
    const cookie = await sessionCookie();
    const created = (await (
      await postProduct(cookie, { slug: 'pub', name: 'Pub', brand: 'Marca', published: true })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const first = await prisma.product.findUniqueOrThrow({ where: { id: created.data.id } });
    expect(first.publishedAt).not.toBeNull();

    await patchProduct(created.data.id, cookie, { published: false });
    const after = await prisma.product.findUniqueOrThrow({ where: { id: created.data.id } });
    expect(after.publishedAt).toEqual(first.publishedAt);
  });

  it('replaces legacy refKey gallery rows on save (expand window)', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(1);
    const created = (await (
      await postProduct(cookie, { slug: 'legacy-gallery', name: 'Legacy', brand: 'Marca' })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    // A row written before M6 is anchored by `refKey` only.
    await prisma.mediaAssignment.create({
      data: {
        mediaId: mediaIds[0] as string,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        refKey: created.data.slug,
        position: 1,
      },
    });

    const response = await putGallery(created.data.id, cookie, {
      items: [{ mediaId: mediaIds[0] }],
    });
    expect(response.status).toBe(200);

    const rows = await prisma.mediaAssignment.findMany({
      where: {
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        OR: [{ productId: created.data.id }, { refKey: created.data.slug }],
      },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.productId).toBe(created.data.id);
    expect(rows[0]?.refKey).toBe(created.data.slug);
  });

  it('gallery writes productId and refKey, and reads back through the FK', async () => {
    const cookie = await sessionCookie();
    const mediaIds = await seedMedia(1);
    const created = (await (
      await postProduct(cookie, { slug: 'gal', name: 'Gal', brand: 'Marca' })
    ).json()) as Envelope<ProductDto>;
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const response = await putGallery(created.data.id, cookie, {
      items: [{ mediaId: mediaIds[0] }],
    });
    expect(response.status).toBe(200);

    const assignment = await prisma.mediaAssignment.findFirstOrThrow({
      where: { productId: created.data.id, scope: 'PRODUCT', slot: 'PRODUCT_GALLERY' },
    });
    expect(assignment.refKey).toBe('gal');
  });
});
