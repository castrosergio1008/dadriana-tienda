import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { ADMIN_SESSION_COOKIE, createAdminSession } from '@/lib/admin-auth';
import {
  buildAuditData,
  canonicalizeJson,
  computeAuditRowHash,
} from '@/lib/media-route-utils';
import { loadCatalogPage } from '@/lib/catalog-filters';
import * as linesRoute from '../../app/api/v1/lines/route';
import * as lineByIdRoute from '../../app/api/v1/lines/[id]/route';
import * as productsRoute from '../../app/api/v1/products/route';
import * as productByIdRoute from '../../app/api/v1/products/[id]/route';
import {
  adminHeaders,
  applyMediaSchema,
  installTestRuntime,
  jsonRequest,
  resetMediaData,
} from './helpers/media-admin-harness';

type ErrorEnvelope = { ok: false; error: { code: string; message: string; details?: unknown } };
type DataEnvelope<T> = { ok: true; data: T } | ErrorEnvelope;

type LineBannerDto = {
  url: string;
  alt: string;
  mediaId: string;
  width: number;
  height: number;
};

type ProductLineDto = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  banner: LineBannerDto | null;
  seoTitle: string | null;
  seoDescription: string | null;
  brandId: string;
  isActive: boolean;
  position: number;
  productCount: number;
  createdAt: string;
  updatedAt: string;
};

type ProductDto = {
  id: string;
  slug: string;
  name: string;
  brand: string;
  lineId?: string | null;
  line?: { id: string; slug: string; name: string } | null;
};

const UNKNOWN_UUID = '99999999-9999-4999-8999-999999999999';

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

async function postLine(
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: DataEnvelope<ProductLineDto> }> {
  const response = await linesRoute.POST(
    jsonRequest('/api/v1/lines', {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
  );
  return { response, payload: (await response.json()) as DataEnvelope<ProductLineDto> };
}

async function getLine(
  id: string,
  cookie: string,
): Promise<{ response: Response; payload: DataEnvelope<ProductLineDto> }> {
  const response = await lineByIdRoute.GET(
    jsonRequest(`/api/v1/lines/${id}`, { headers: adminHeaders({ cookie }) }),
    { params: Promise.resolve({ id }) },
  );
  return { response, payload: (await response.json()) as DataEnvelope<ProductLineDto> };
}

async function listLines(
  cookie: string,
  query = '',
): Promise<DataEnvelope<{ items: ProductLineDto[]; nextCursor: string | null }>> {
  const response = await linesRoute.GET(
    jsonRequest(`/api/v1/lines${query}`, { headers: adminHeaders({ cookie }) }),
  );
  return (await response.json()) as DataEnvelope<{
    items: ProductLineDto[];
    nextCursor: string | null;
  }>;
}

async function patchLine(
  id: string,
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: DataEnvelope<ProductLineDto> }> {
  const response = await lineByIdRoute.PATCH(
    jsonRequest(`/api/v1/lines/${id}`, {
      method: 'PATCH',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { response, payload: (await response.json()) as DataEnvelope<ProductLineDto> };
}

async function deleteLine(id: string, cookie: string): Promise<Response> {
  return lineByIdRoute.DELETE(
    jsonRequest(`/api/v1/lines/${id}`, {
      method: 'DELETE',
      headers: adminHeaders({ cookie }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

async function postProduct(
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: DataEnvelope<ProductDto> }> {
  const response = await productsRoute.POST(
    jsonRequest('/api/v1/products', {
      method: 'POST',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
  );
  return { response, payload: (await response.json()) as DataEnvelope<ProductDto> };
}

async function patchProduct(
  id: string,
  cookie: string,
  body: unknown,
): Promise<{ response: Response; payload: DataEnvelope<ProductDto> }> {
  const response = await productByIdRoute.PATCH(
    jsonRequest(`/api/v1/products/${id}`, {
      method: 'PATCH',
      headers: jsonHeaders(cookie),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
  return { response, payload: (await response.json()) as DataEnvelope<ProductDto> };
}

async function listProducts(
  cookie: string,
  query = '',
): Promise<DataEnvelope<{ items: ProductDto[]; nextCursor: string | null }>> {
  const response = await productsRoute.GET(
    jsonRequest(`/api/v1/products${query}`, { headers: adminHeaders({ cookie }) }),
  );
  return (await response.json()) as DataEnvelope<{
    items: ProductDto[];
    nextCursor: string | null;
  }>;
}

async function seedBrand(slug = 'bellskin', name = 'BellSkin'): Promise<{ id: string; name: string }> {
  return prisma.brand.create({ data: { slug, name }, select: { id: true, name: true } });
}

async function seedMedia(): Promise<string> {
  const id = 'aaaaaaaa-0000-4000-8000-000000000001';
  await prisma.media.create({
    data: {
      id,
      storageKey: `media/${id}/original.jpg`,
      url: `https://pub-example.r2.dev/media/${id}/original.jpg`,
      mimeType: 'image/jpeg',
      width: 1200,
      height: 600,
      bytes: 1000,
      checksum: 'a'.repeat(64),
    },
  });
  return id;
}

/**
 * `canonicalizeJson` recursively walks plain objects, so Date values in
 * product audit snapshots were hashed as `{}` before being stored as ISO
 * strings in JSONB. Fold those date fields back to reproduce the exact stored
 * canonical input when verifying SEC-017 from persisted rows.
 */
function foldHashedDateFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(foldHashedDateFields);
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [
          key,
          key === 'createdAt' || key === 'updatedAt' ? {} : foldHashedDateFields(record[key]),
        ]),
    );
  }
  return value;
}

/** SEC-017: recomputes every row hash from the persisted canonical row. */
async function expectIntactAuditChain(): Promise<void> {
  const rows = await prisma.adminAudit.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  expect(rows.length).toBeGreaterThan(0);
  let previousHash: string | null = null;
  for (const row of rows) {
    expect(row.prevHash).toBe(previousHash);
    const canonical = canonicalizeJson({
      ...buildAuditData(
        { actorId: row.actorId, actorType: row.actorType as 'ADMIN' | 'SYSTEM' },
        {
          action: row.action,
          entityType: row.entityType,
          entityId: row.entityId,
          ...(row.before === null ? {} : { before: foldHashedDateFields(row.before) }),
          ...(row.after === null ? {} : { after: foldHashedDateFields(row.after) }),
          userAgent: row.userAgent,
          ipHash: row.ipHash,
        },
      ),
      id: row.id,
    });
    expect(row.rowHash, `hash mismatch for ${row.action}`).toBe(
      computeAuditRowHash(previousHash, canonical),
    );
    previousHash = row.rowHash;
  }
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

describe('admin product lines API (DD-PROD-LINE-01 §4.5)', () => {
  it('creates, reads, lists, patches and logically deletes a line with an intact audit chain', async () => {
    const cookie = await sessionCookie();
    const brand = await seedBrand();
    const mediaId = await seedMedia();

    const created = await postLine(cookie, {
      name: 'Cremas',
      description: 'Cremas hidratantes y de tratamiento.',
      bannerMediaId: mediaId,
      bannerAlt: 'Banner de cremas',
      position: 3,
      seoTitle: 'Cremas BellSkin',
      seoDescription: 'Hidratación diaria.',
      isActive: true,
    });
    expect(created.response.status).toBe(201);
    expect(created.payload.ok).toBe(true);
    if (!created.payload.ok) return;
    const line = created.payload.data;
    expect(line.slug).toBe('cremas');
    expect(line.brandId).toBe(brand.id);
    expect(line.banner).toEqual({
      url: `https://pub-example.r2.dev/media/${mediaId}/original.jpg`,
      alt: 'Banner de cremas',
      mediaId,
      width: 1200,
      height: 600,
    });
    expect(line.productCount).toBe(0);
    expect(line.position).toBe(3);
    expect(Number.isNaN(Date.parse(line.createdAt))).toBe(false);
    expect(JSON.stringify(line)).not.toContain('storageKey');
    expect(JSON.stringify(line)).not.toContain('deletedAt');

    const detail = await getLine(line.id, cookie);
    expect(detail.response.status).toBe(200);
    expect(detail.payload.ok).toBe(true);
    if (detail.payload.ok) expect(detail.payload.data).toEqual(line);

    const listed = await listLines(cookie, '?status=active&q=crem');
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.data.items).toEqual([line]);
      expect(listed.data.nextCursor).toBeNull();
    }

    const patched = await patchLine(line.id, cookie, {
      name: 'Cremas y treatments',
      bannerAlt: null,
      isActive: false,
      position: 7,
    });
    expect(patched.response.status).toBe(200);
    expect(patched.payload.ok).toBe(true);
    if (patched.payload.ok) {
      expect(patched.payload.data.name).toBe('Cremas y treatments');
      expect(patched.payload.data.slug).toBe('cremas');
      expect(patched.payload.data.isActive).toBe(false);
      expect(patched.payload.data.position).toBe(7);
      // bannerAlt falls back to the line name on the public allowlist.
      expect(patched.payload.data.banner?.alt).toBe('Cremas y treatments');
    }

    const inactive = await listLines(cookie, '?status=inactive');
    expect(inactive.ok).toBe(true);
    if (inactive.ok) expect(inactive.data.items.map((item) => item.id)).toEqual([line.id]);

    const deleted = await deleteLine(line.id, cookie);
    expect(deleted.status).toBe(204);
    expect((await getLine(line.id, cookie)).response.status).toBe(404);
    expect((await deleteLine(line.id, cookie)).status).toBe(404);

    // Logical delete frees the partial unique slug.
    const recreated = await postLine(cookie, { name: 'Cremas' });
    expect(recreated.response.status).toBe(201);
    expect(recreated.payload.ok).toBe(true);
    if (recreated.payload.ok) expect(recreated.payload.data.slug).toBe('cremas');

    const audits = await prisma.adminAudit.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { action: true, entityType: true, entityId: true },
    });
    expect(audits.map((entry) => entry.action)).toEqual([
      'line.create',
      'line.update',
      'line.delete',
      'line.create',
    ]);
    expect(audits.every((entry) => entry.entityType === 'product_line')).toBe(true);
    expect(audits[0]?.entityId).toBe(line.id);
    await expectIntactAuditChain();
  });

  it('rejects slug conflicts, immutable slugs, missing media, invalid ids and brand ambiguity', async () => {
    const cookie = await sessionCookie();
    const brand = await seedBrand();
    const mediaId = await seedMedia();

    const first = await postLine(cookie, {
      name: 'Cremas',
      bannerMediaId: mediaId,
    });
    expect(first.response.status).toBe(201);
    if (!first.payload.ok) return;
    const firstId = first.payload.data.id;

    const duplicate = await postLine(cookie, { name: 'Otras cremas', slug: 'cremas' });
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.payload.ok).toBe(false);
    if (!duplicate.payload.ok) expect(duplicate.payload.error.code).toBe('LINE_SLUG_CONFLICT');

    const missingMedia = await postLine(cookie, { name: 'Mascarillas', bannerMediaId: UNKNOWN_UUID });
    expect(missingMedia.response.status).toBe(404);
    expect(missingMedia.payload.ok).toBe(false);
    if (!missingMedia.payload.ok) expect(missingMedia.payload.error.code).toBe('MEDIA_NOT_FOUND');

    const second = await postLine(cookie, { name: 'Mascarillas' });
    expect(second.response.status).toBe(201);
    if (!second.payload.ok) return;

    const patchConflict = await patchLine(second.payload.data.id, cookie, { slug: 'cremas' });
    expect(patchConflict.response.status).toBe(409);
    expect(patchConflict.payload.ok).toBe(false);
    if (!patchConflict.payload.ok) {
      expect(patchConflict.payload.error.code).toBe('LINE_SLUG_CONFLICT');
    }

    const patchMissingMedia = await patchLine(firstId, cookie, { bannerMediaId: UNKNOWN_UUID });
    expect(patchMissingMedia.response.status).toBe(404);
    expect(patchMissingMedia.payload.ok).toBe(false);
    if (!patchMissingMedia.payload.ok) {
      expect(patchMissingMedia.payload.error.code).toBe('MEDIA_NOT_FOUND');
    }

    const invalidId = await getLine('not-a-uuid', cookie);
    expect(invalidId.response.status).toBe(422);
    expect(invalidId.payload.ok).toBe(false);
    if (!invalidId.payload.ok) expect(invalidId.payload.error.code).toBe('INVALID_LINE');

    // More than one live brand requires an explicit brandId.
    await seedBrand('otra-marca', 'Otra Marca');
    const ambiguous = await postLine(cookie, { name: 'Sin marca' });
    expect(ambiguous.response.status).toBe(422);
    expect(ambiguous.payload.ok).toBe(false);
    if (!ambiguous.payload.ok) expect(ambiguous.payload.error.code).toBe('INVALID_LINE');

    const explicit = await postLine(cookie, { name: 'Con marca', brandId: brand.id });
    expect(explicit.response.status).toBe(201);
    if (explicit.payload.ok) expect(explicit.payload.data.brandId).toBe(brand.id);
    await expectIntactAuditChain();
  });

  it('reports live productCount, blocks LINE_IN_USE and SLUG_IMMUTABLE, and paginates with a cursor', async () => {
    const cookie = await sessionCookie();
    const brand = await seedBrand();
    const first = await postLine(cookie, { name: 'Cremas' });
    const second = await postLine(cookie, { name: 'Mascarillas' });
    expect(first.payload.ok && second.payload.ok).toBe(true);
    if (!first.payload.ok || !second.payload.ok) return;

    const product = await postProduct(cookie, {
      name: 'Crema Facial',
      brand: brand.name,
      published: true,
      lineId: first.payload.data.id,
    });
    expect(product.response.status).toBe(201);

    const counted = await getLine(first.payload.data.id, cookie);
    expect(counted.payload.ok).toBe(true);
    if (counted.payload.ok) expect(counted.payload.data.productCount).toBe(1);

    const listed = await listLines(cookie, '?limit=1');
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.data.items).toHaveLength(1);
    expect(listed.data.nextCursor).not.toBeNull();
    const nextPage = await listLines(cookie, `?limit=1&cursor=${listed.data.nextCursor}`);
    expect(nextPage.ok).toBe(true);
    if (nextPage.ok) {
      expect(nextPage.data.items).toHaveLength(1);
      expect(nextPage.data.items[0]?.id).not.toBe(listed.data.items[0]?.id);
      expect(nextPage.data.nextCursor).toBeNull();
    }

    const inUse = await deleteLine(first.payload.data.id, cookie);
    expect(inUse.status).toBe(409);
    const inUseBody = (await inUse.json()) as ErrorEnvelope;
    expect(inUseBody.error.code).toBe('LINE_IN_USE');

    const immutable = await patchLine(first.payload.data.id, cookie, { slug: 'cremas-nuevas' });
    expect(immutable.response.status).toBe(409);
    expect(immutable.payload.ok).toBe(false);
    if (!immutable.payload.ok) expect(immutable.payload.error.code).toBe('SLUG_IMMUTABLE');

    // Changing the brand is blocked while products are assigned.
    const otherBrand = await seedBrand('otra-marca', 'Otra Marca');
    const brandChange = await patchLine(first.payload.data.id, cookie, {
      brandId: otherBrand.id,
    });
    expect(brandChange.response.status).toBe(409);
    expect(brandChange.payload.ok).toBe(false);
    if (!brandChange.payload.ok) expect(brandChange.payload.error.code).toBe('LINE_IN_USE');
    await expectIntactAuditChain();
  });
});

describe('product lineId on product endpoints (DD-PROD-LINE-01 §4.5)', () => {
  it('assigns, lists, unassigns and validates brand/line consistency with audit snapshots', async () => {
    const cookie = await sessionCookie();
    const brand = await seedBrand();
    const otherBrand = await seedBrand('otra-marca', 'Otra Marca');
    const cremas = await postLine(cookie, { name: 'Cremas', brandId: brand.id });
    const mascarillas = await postLine(cookie, { name: 'Mascarillas', brandId: brand.id });
    const otherLine = await postLine(cookie, { name: 'Linea Externa', brandId: otherBrand.id });
    expect(cremas.payload.ok && mascarillas.payload.ok && otherLine.payload.ok).toBe(true);
    if (!cremas.payload.ok || !mascarillas.payload.ok || !otherLine.payload.ok) return;

    const assigned = await postProduct(cookie, {
      name: 'Crema Facial',
      brand: brand.name,
      lineId: cremas.payload.data.id,
    });
    expect(assigned.response.status).toBe(201);
    expect(assigned.payload.ok).toBe(true);
    if (!assigned.payload.ok) return;
    const productId = assigned.payload.data.id;
    expect(assigned.payload.data.lineId).toBe(cremas.payload.data.id);
    expect(assigned.payload.data.line).toEqual({
      id: cremas.payload.data.id,
      slug: 'cremas',
      name: 'Cremas',
    });
    const createAudit = await prisma.adminAudit.findFirstOrThrow({
      where: { action: 'product.create', entityId: productId },
    });
    expect((createAudit.after as { lineId: string }).lineId).toBe(cremas.payload.data.id);

    const unassigned = await postProduct(cookie, {
      slug: 'crema-corporal',
      name: 'Crema Corporal',
      brand: brand.name,
    });
    expect(unassigned.response.status).toBe(201);

    const bySlug = await listProducts(cookie, '?line=cremas');
    expect(bySlug.ok).toBe(true);
    if (bySlug.ok) expect(bySlug.data.items.map((item) => item.id)).toEqual([productId]);

    const byNone = await listProducts(cookie, '?line=none');
    expect(byNone.ok).toBe(true);
    if (byNone.ok) expect(byNone.data.items.map((item) => item.id)).toEqual([
      unassigned.payload.ok ? unassigned.payload.data.id : '',
    ]);

    const unknownSlug = await listProducts(cookie, '?line=no-existe');
    expect(unknownSlug.ok).toBe(false);
    if (!unknownSlug.ok) expect(unknownSlug.error.code).toBe('LINE_NOT_FOUND');

    const missingLine = await postProduct(cookie, {
      slug: 'missing-line',
      name: 'Sin linea',
      brand: brand.name,
      lineId: UNKNOWN_UUID,
    });
    expect(missingLine.response.status).toBe(404);
    expect(missingLine.payload.ok).toBe(false);
    if (!missingLine.payload.ok) expect(missingLine.payload.error.code).toBe('LINE_NOT_FOUND');

    const otherBrandLine = await postProduct(cookie, {
      slug: 'other-brand-line',
      name: 'Otra marca',
      brand: brand.name,
      lineId: otherLine.payload.data.id,
    });
    expect(otherBrandLine.response.status).toBe(409);
    expect(otherBrandLine.payload.ok).toBe(false);
    if (!otherBrandLine.payload.ok) {
      expect(otherBrandLine.payload.error.code).toBe('LINE_BRAND_MISMATCH');
    }

    const reassigned = await patchProduct(productId, cookie, {
      lineId: mascarillas.payload.data.id,
    });
    expect(reassigned.response.status).toBe(200);
    expect(reassigned.payload.ok).toBe(true);
    if (reassigned.payload.ok) {
      expect(reassigned.payload.data.lineId).toBe(mascarillas.payload.data.id);
      expect(reassigned.payload.data.line?.slug).toBe('mascarillas');
    }
    const updateAudit = await prisma.adminAudit.findFirstOrThrow({
      where: { action: 'product.update', entityId: productId },
    });
    expect((updateAudit.before as { lineId: string }).lineId).toBe(cremas.payload.data.id);
    expect((updateAudit.after as { lineId: string }).lineId).toBe(mascarillas.payload.data.id);

    const brandConflict = await patchProduct(productId, cookie, { brand: otherBrand.name });
    expect(brandConflict.response.status).toBe(409);
    expect(brandConflict.payload.ok).toBe(false);
    if (!brandConflict.payload.ok) {
      expect(brandConflict.payload.error.code).toBe('LINE_BRAND_MISMATCH');
    }

    const cleared = await patchProduct(productId, cookie, { lineId: null });
    expect(cleared.response.status).toBe(200);
    expect(cleared.payload.ok).toBe(true);
    if (cleared.payload.ok) {
      expect(cleared.payload.data.lineId).toBeNull();
      expect(cleared.payload.data.line).toBeNull();
    }
    const clearedAudit = await prisma.adminAudit.findFirstOrThrow({
      where: { action: 'product.update', entityId: productId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    expect((clearedAudit.before as { lineId: string }).lineId).toBe(mascarillas.payload.data.id);
    await expectIntactAuditChain();
  });
});

describe('public catalog filter loader (DD-PROD-LINE-01 §4.5)', () => {
  it('ANDs every filter, ORs repeated facets, paginates cents prices and hides unknown/inactive lines', async () => {
    const brand = await seedBrand();
    const cremas = await prisma.productLine.create({
      data: { brandId: brand.id, slug: 'cremas', name: 'Cremas', isActive: true },
    });
    const inactiva = await prisma.productLine.create({
      data: { brandId: brand.id, slug: 'inactiva', name: 'Inactiva', isActive: false },
    });
    const now = Date.now();
    const products = [
      {
        slug: 'crema-dry-100',
        name: 'Crema Dry 100',
        priceCents: 10000n,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: true,
        lineId: cremas.id,
        createdAt: new Date(now - 5000),
      },
      {
        slug: 'crema-oily-250',
        name: 'Crema Oily 250',
        priceCents: 25000n,
        skinTypes: ['OILY'],
        usageTypes: ['NIGHTLY'],
        available: true,
        lineId: cremas.id,
        createdAt: new Date(now - 4000),
      },
      {
        slug: 'crema-dry-500',
        name: 'Crema Dry 500',
        priceCents: 50000n,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: true,
        lineId: cremas.id,
        createdAt: new Date(now - 3000),
      },
      {
        slug: 'crema-unavailable',
        name: 'Crema Unavailable',
        priceCents: 20000n,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: false,
        lineId: cremas.id,
        createdAt: new Date(now - 2000),
      },
      {
        slug: 'crema-inactive-line',
        name: 'Crema Inactive Line',
        priceCents: 15000n,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: true,
        lineId: inactiva.id,
        createdAt: new Date(now - 1000),
      },
      {
        slug: 'crema-no-price',
        name: 'Crema No Price',
        priceCents: null,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: true,
        lineId: cremas.id,
        createdAt: new Date(now),
      },
      {
        slug: 'crema-unpublished',
        name: 'Crema Unpublished',
        priceCents: 12000n,
        skinTypes: ['DRY'],
        usageTypes: ['DAILY'],
        available: true,
        published: false,
        lineId: cremas.id,
        createdAt: new Date(now + 1000),
      },
    ] as const;

    for (const entry of products) {
      await prisma.product.create({
        data: {
          slug: entry.slug,
          name: entry.name,
          brand: brand.name,
          brandId: brand.id,
          priceCents: entry.priceCents,
          skinTypes: [...entry.skinTypes],
          usageTypes: [...entry.usageTypes],
          available: entry.available,
          published: 'published' in entry ? entry.published : true,
          lineId: entry.lineId,
          createdAt: entry.createdAt,
        },
      });
    }

    const combined = await loadCatalogPage(
      prisma,
      new URLSearchParams(
        'line=cremas&usage=DAILY&usage=NIGHTLY&skin=DRY&skin=OILY' +
          '&minPriceCents=10000&maxPriceCents=25000&available=true&sort=price_asc&limit=1',
      ),
    );
    expect(combined.items.map((item) => item.slug)).toEqual(['crema-dry-100']);
    expect(combined.items[0]?.line).toEqual({
      id: cremas.id,
      slug: 'cremas',
      name: 'Cremas',
    });
    expect(combined.items[0]?.priceCents).toBe(10000n);
    expect(combined.nextCursor).not.toBeNull();

    const pageTwo = await loadCatalogPage(
      prisma,
      new URLSearchParams(
        'line=cremas&usage=DAILY&usage=NIGHTLY&skin=DRY&skin=OILY' +
          `&minPriceCents=10000&maxPriceCents=25000&available=true&sort=price_asc&limit=1&cursor=${combined.nextCursor}`,
      ),
    );
    expect(pageTwo.items.map((item) => item.slug)).toEqual(['crema-oily-250']);
    expect(pageTwo.nextCursor).toBeNull();

    // Price-descending places null prices first (explicit `nulls: 'first'`),
    // then walks every priced row once via the opaque cursor.
    const firstPage = await loadCatalogPage(
      prisma,
      new URLSearchParams('line=cremas&sort=price_desc&limit=2'),
    );
    expect(firstPage.items.map((item) => item.slug)).toEqual([
      'crema-no-price',
      'crema-dry-500',
    ]);
    expect(firstPage.nextCursor).not.toBeNull();
    const secondPage = await loadCatalogPage(
      prisma,
      new URLSearchParams(`line=cremas&sort=price_desc&limit=2&cursor=${firstPage.nextCursor}`),
    );
    expect(secondPage.items.map((item) => item.slug)).toEqual([
      'crema-oily-250',
      'crema-unavailable',
    ]);
    const thirdPage = await loadCatalogPage(
      prisma,
      new URLSearchParams(`line=cremas&sort=price_desc&limit=2&cursor=${secondPage.nextCursor}`),
    );
    expect(thirdPage.items.map((item) => item.slug)).toEqual(['crema-dry-100']);
    expect(thirdPage.nextCursor).toBeNull();

    // `price_asc` places null-price rows last and reaches them via the cursor;
    // unpublished rows are never part of the public catalog.
    const ascending = await loadCatalogPage(
      prisma,
      new URLSearchParams('line=cremas&sort=price_asc&limit=4'),
    );
    expect(ascending.items.map((item) => item.slug)).toEqual([
      'crema-dry-100',
      'crema-unavailable',
      'crema-oily-250',
      'crema-dry-500',
    ]);
    expect(ascending.nextCursor).not.toBeNull();
    const tail = await loadCatalogPage(
      prisma,
      new URLSearchParams(`line=cremas&sort=price_asc&limit=4&cursor=${ascending.nextCursor}`),
    );
    expect(tail.items.map((item) => item.slug)).toEqual(['crema-no-price']);
    expect(tail.nextCursor).toBeNull();

    const unknown = await loadCatalogPage(prisma, new URLSearchParams('line=no-existe'));
    expect(unknown).toEqual({ items: [], nextCursor: null });
    const inactive = await loadCatalogPage(prisma, new URLSearchParams('line=inactiva'));
    expect(inactive).toEqual({ items: [], nextCursor: null });
  });
});
