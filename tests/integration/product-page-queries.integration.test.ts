import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { assertLocalDatabaseUrl } from '../../prisma/db-guard.mjs';
import { loadPublishedProductBySlug } from '@/lib/product-catalog';
import { applyMediaSchema, resetMediaData } from './helpers/media-admin-harness';

let prisma: PrismaClient;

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
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('PDP query budget (DD-CAT-V2 RNF-F2-01)', () => {
  it('loads the product sheet with at most 5 queries', async () => {
    const brand = await prisma.brand.create({ data: { slug: 'marca', name: 'Marca' } });
    const media = await prisma.media.create({
      data: {
        id: 'babcdef0-0000-4000-8000-000000000001',
        storageKey: 'media/babcdef0-0000-4000-8000-000000000001/original.jpg',
        url: 'https://pub-example.r2.dev/media/babcdef0-0000-4000-8000-000000000001/original.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        bytes: 1000,
        checksum: 'a'.repeat(64),
      },
    });
    const product = await prisma.product.create({
      data: {
        slug: 'pdp',
        name: 'PDP',
        brand: 'Marca',
        brandRef: { connect: { id: brand.id } },
        published: true,
        available: true,
      },
    });
    await prisma.productVariant.create({
      data: {
        productId: product.id,
        presentation: '50ml',
        isDefault: true,
        status: 'ACTIVE',
      },
    });
    await prisma.mediaAssignment.create({
      data: {
        mediaId: media.id,
        scope: 'PRODUCT',
        slot: 'PRODUCT_GALLERY',
        productId: product.id,
        refKey: 'pdp',
        position: 1,
      },
    });
    await prisma.review.create({
      data: {
        productId: product.id,
        rating: 5,
        title: 'Title',
        body: 'Body',
        authorName: 'Author',
        consentVersion: '1',
        consentAt: new Date(),
        status: 'APPROVED',
      },
    });

    const queries: string[] = [];
    const handler = (event: { query: string }): void => {
      queries.push(event.query);
    };
    const client = new PrismaClient({
      log: [{ emit: 'event', level: 'query' }],
    });
    client.$on('query', handler);
    try {
      const page = await loadPublishedProductBySlug(client, 'pdp');
      expect(page).not.toBeNull();
    } finally {
      await client.$disconnect();
    }

    // Measured with $on('query'): 1 product + 1 cross-sell + 1 gallery + 2 reviews.
    expect(queries.length).toBe(5);
  });
});
