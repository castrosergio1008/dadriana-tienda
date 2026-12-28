import type { MetadataRoute } from 'next';
import { getMediaRuntime } from '@/lib/media-runtime';

function isStoreIndexable(): boolean {
  return process.env.STORE_INDEXABLE === 'true';
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://example.com').replace(/\/$/, '');
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/catalogo`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/piel`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${base}/cabello`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${base}/marcas`, changeFrequency: 'weekly', priority: 0.6 },
  ];

  if (!isStoreIndexable()) {
    return [];
  }

  const prisma = getMediaRuntime().prisma;
  const products = await prisma.product.findMany({
    where: { published: true, deletedAt: null },
    select: { slug: true, updatedAt: true },
    orderBy: [{ updatedAt: 'desc' }],
  });

  const productRoutes: MetadataRoute.Sitemap = products.map((p) => ({
    url: `${base}/productos/${p.slug}`,
    lastModified: p.updatedAt,
    changeFrequency: 'weekly',
    priority: 0.8,
  }));

  return [...staticRoutes, ...productRoutes];
}
