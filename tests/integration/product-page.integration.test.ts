import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { loadPublishedProductBySlug } from '../../lib/product-catalog';
import {
  applyMediaSchema,
  resetMediaData,
} from './helpers/media-admin-harness';

// DD-CAT-02 S1: the PDP loader must expose the same-brand cross-sell with the
// gallery cover, while drafts and soft-deleted products stay invisible.
let prisma: PrismaClient;

const CURRENT_ID = 'cccccccc-0000-4000-8000-000000000001';
const RELATED_ID = 'cccccccc-0000-4000-8000-000000000002';
const OTHER_BRAND_ID = 'cccccccc-0000-4000-8000-000000000003';
const SAME_BRAND_2_ID = 'cccccccc-0000-4000-8000-000000000004';
const CURRENT_MEDIA_ID = 'dddddddd-0000-4000-8000-000000000001';
const RELATED_MEDIA_ID = 'dddddddd-0000-4000-8000-000000000002';

function mediaUrl(id: string): string {
  return `https://pub-example.r2.dev/media/${id}/original.jpg`;
}

beforeAll(async () => {
  assertLocalDatabaseUrl(process.env.DATABASE_URL);
  prisma = new PrismaClient();
  await prisma.$connect();
  await applyMediaSchema(prisma);
});

beforeEach(async () => {
  await resetMediaData(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('loadPublishedProductBySlug (DD-CAT-02 S1)', () => {
  it('loads the sheet, ordered gallery and same-brand cross-sell with covers', async () => {
    await prisma.product.createMany({
      data: [
        {
          id: CURRENT_ID,
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          priceLabel: '$ 45.000',
          published: true,
        },
        {
          id: RELATED_ID,
          slug: 'serum-facial',
          name: 'Sérum facial',
          brand: "D'Adriana",
          priceLabel: '$ 30.000',
          published: true,
        },
        {
          id: OTHER_BRAND_ID,
          slug: 'otra-marca',
          name: 'Otra marca',
          brand: 'Otra',
          published: true,
        },
      ],
    });
    await prisma.media.createMany({
      data: [
        {
          id: CURRENT_MEDIA_ID,
          storageKey: `media/${CURRENT_MEDIA_ID}/original.jpg`,
          url: mediaUrl(CURRENT_MEDIA_ID),
          mimeType: 'image/jpeg',
          width: 800,
          height: 800,
          bytes: 1000,
          checksum: CURRENT_MEDIA_ID.replace(/-/g, ''),
        },
        {
          id: RELATED_MEDIA_ID,
          storageKey: `media/${RELATED_MEDIA_ID}/original.jpg`,
          url: mediaUrl(RELATED_MEDIA_ID),
          mimeType: 'image/jpeg',
          width: 800,
          height: 800,
          bytes: 1000,
          checksum: RELATED_MEDIA_ID.replace(/-/g, ''),
        },
      ],
    });
    await prisma.mediaAssignment.createMany({
      data: [
        {
          mediaId: CURRENT_MEDIA_ID,
          scope: 'PRODUCT',
          slot: 'PRODUCT_GALLERY',
          refKey: 'crema-facial',
          position: 1,
        },
        {
          mediaId: RELATED_MEDIA_ID,
          scope: 'PRODUCT',
          slot: 'PRODUCT_GALLERY',
          refKey: 'serum-facial',
          position: 1,
        },
      ],
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial');

    expect(data?.product.slug).toBe('crema-facial');
    expect(data?.gallery.map((item) => item.position)).toEqual([1]);
    expect(data?.related.map((card) => card.slug)).toEqual([
      'serum-facial',
      'otra-marca',
    ]);
    expect(data?.related[0]).toMatchObject({
      slug: 'serum-facial',
      brand: "D'Adriana",
      priceLabel: '$ 30.000',
      image: mediaUrl(RELATED_MEDIA_ID),
    });
  });

  it('does not mix other brands when at least two products share the brand (§4.10.3)', async () => {
    await prisma.product.createMany({
      data: [
        {
          id: CURRENT_ID,
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          published: true,
        },
        {
          id: RELATED_ID,
          slug: 'serum-facial',
          name: 'Sérum facial',
          brand: "D'Adriana",
          published: true,
        },
        {
          id: SAME_BRAND_2_ID,
          slug: 'locion-corporal',
          name: 'Loción corporal',
          brand: "D'Adriana",
          published: true,
        },
        {
          id: OTHER_BRAND_ID,
          slug: 'otra-marca',
          name: 'Otra marca',
          brand: 'Otra',
          published: true,
        },
      ],
    });

    const data = await loadPublishedProductBySlug(prisma, 'crema-facial');

    const relatedSlugs = data?.related.map((card) => card.slug) ?? [];
    expect(relatedSlugs).toHaveLength(2);
    expect(relatedSlugs).toEqual(expect.arrayContaining(['serum-facial', 'locion-corporal']));
    expect(relatedSlugs).not.toContain('otra-marca');
  });

  it('returns null for a draft or a soft-deleted product', async () => {
    await prisma.product.createMany({
      data: [
        {
          id: CURRENT_ID,
          slug: 'crema-facial',
          name: 'Crema facial',
          brand: "D'Adriana",
          published: false,
        },
        {
          id: RELATED_ID,
          slug: 'serum-facial',
          name: 'Sérum facial',
          brand: "D'Adriana",
          published: true,
          deletedAt: new Date(),
        },
      ],
    });

    expect(await loadPublishedProductBySlug(prisma, 'crema-facial')).toBeNull();
    expect(await loadPublishedProductBySlug(prisma, 'serum-facial')).toBeNull();
  });
});