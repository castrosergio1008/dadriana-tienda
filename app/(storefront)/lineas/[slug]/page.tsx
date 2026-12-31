import type { Metadata } from 'next';
import { getImageProps } from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ProductCard } from '@/components/ProductCard';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  buildProductCardData,
  coverImageUrl,
  hoverImageUrl,
  loadProductGalleries,
  type CatalogCard,
  type GalleryRow,
} from '@/lib/product-catalog';
import { loadCatalogPage, type CatalogPageItem } from '@/lib/catalog-filters';
import { serializeProductJsonLd } from '@/lib/product-seo';

export const runtime = 'nodejs';

type PageParams = { params: Promise<{ slug: string }> };

const LINE_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  seoTitle: true,
  seoDescription: true,
  bannerAlt: true,
  banner: { select: { url: true, width: true, height: true } },
  mobileBanner: { select: { url: true, width: true, height: true } },
} as const;

function toCatalogCard(item: CatalogPageItem): CatalogCard {
  return {
    slug: item.slug,
    name: item.name,
    brand: item.brand,
    ...(item.brandName === undefined ? {} : { brandName: item.brandName }),
    available: item.available,
    priceLabel: item.priceLabel,
    priceCents: item.priceCents,
    shortDescription: item.shortDescription,
    benefits: item.benefits,
    size: item.size,
    skinTypes: item.skinTypes,
    ratingAverage: item.ratingAverage,
    ratingCount: item.ratingCount,
    compareAtPrice: item.compareAtPrice,
    stockCount: item.stockCount,
    publishedAt: item.publishedAt,
  };
}

function enrich(item: CatalogPageItem, gallery: readonly GalleryRow[] | undefined) {
  const card = toCatalogCard(item);
  const image = coverImageUrl(gallery);
  const hoverImage = hoverImageUrl(gallery);
  return {
    ...buildProductCardData({
      ...card,
      ...(image ? { image } : {}),
      ...(hoverImage ? { hoverImage } : {}),
    }),
  };
}

async function loadLine(slug: string) {
  const prisma = getMediaRuntime().prisma;
  return prisma.productLine.findFirst({
    where: { slug, deletedAt: null, isActive: true },
    select: LINE_SELECT,
  });
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { slug } = await params;
  const line = await loadLine(slug);
  if (!line) return { title: "Línea no encontrada | D'Adriana" };
  const title = line.seoTitle?.trim() || `${line.name} | D'Adriana`;
  const description =
    line.seoDescription?.trim() ||
    line.description?.trim() ||
    `Explora la línea ${line.name} de D'Adriana. Productos seleccionados para tu rutina.`;
  return {
    title,
    description,
    alternates: { canonical: `/lineas/${line.slug}` },
    robots: { index: true, follow: true },
  };
}

export default async function LineaPage({ params }: PageParams) {
  const { slug } = await params;
  const line = await loadLine(slug);
  if (!line) notFound();

  const prisma = getMediaRuntime().prisma;
  const sp = new URLSearchParams({ line: line.slug, limit: '100' });
  const page = await loadCatalogPage(prisma, sp);
  const slugs = page.items.map((item) => item.slug);
  const galleries = slugs.length > 0 ? await loadProductGalleries(prisma, slugs) : new Map<string, readonly GalleryRow[]>();
  const items = page.items.map((item) => enrich(item, galleries.get(item.slug)));

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Inicio', item: '/' },
      { '@type': 'ListItem', position: 2, name: 'Catálogo', item: '/catalogo' },
      { '@type': 'ListItem', position: 3, name: line.name, item: `/lineas/${line.slug}` },
    ],
  };

  return (
    <main id="main" className="w-full px-5 py-8 md:px-8 md:py-10 lg:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeProductJsonLd(breadcrumbJsonLd) }}
      />

      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-ink/70">
        <ol className="flex flex-wrap items-center gap-2">
          <li><Link href="/" className="hover:text-primary hover:underline">Inicio</Link></li>
          <li aria-hidden="true">/</li>
          <li><Link href="/catalogo" className="hover:text-primary hover:underline">Catálogo</Link></li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="font-medium text-ink">{line.name}</li>
        </ol>
      </nav>

      <header className="mb-8 overflow-hidden rounded-2xl border border-surface-alt bg-surface">
        {(line.banner ?? line.mobileBanner) ? (() => {
          const desktop = line.banner ?? line.mobileBanner!;
          const mobile = line.mobileBanner ?? line.banner ?? line.mobileBanner!;
          const alt = line.bannerAlt?.trim() || line.name;
          const common = {
            alt,
            fill: true as const,
            sizes: '100vw',
            className: 'object-cover',
            decoding: 'async' as const,
            priority: true,
          };
          const {
            props: { srcSet: desktopSrcSet, ...desktopImg },
          } = getImageProps({ ...common, src: desktop.url });
          const {
            props: { srcSet: mobileSrcSet },
          } = getImageProps({ ...common, src: mobile.url });

          return (
            <div className="relative aspect-square w-full overflow-hidden bg-surface-alt md:aspect-[3000/1100]">
              <picture className="absolute inset-0 block h-full w-full">
                <source media="(max-width: 767px)" srcSet={mobileSrcSet} sizes="100vw" />
                <source media="(min-width: 768px)" srcSet={desktopSrcSet} sizes="100vw" />
                <img {...desktopImg} alt={alt} srcSet={desktopSrcSet} />
              </picture>
              <div className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/10 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/85">Línea D&apos;Adriana</p>
                <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                  {line.name}
                </h1>
              </div>
            </div>
          );
        })() : (
          <div className="px-6 py-8 sm:px-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Línea D&apos;Adriana</p>
            <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              {line.name}
            </h1>
          </div>
        )}
        {line.description?.trim() ? (
          <div className="px-6 py-5 sm:px-8">
            <p className="max-w-3xl text-sm leading-6 text-ink/80 sm:text-base">{line.description}</p>
          </div>
        ) : null}
      </header>

      <section aria-label={`Productos de la línea ${line.name}`}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink/70">
            <strong className="text-ink">{items.length}</strong> {items.length === 1 ? 'producto' : 'productos'} en esta línea
          </p>
          <Link href={`/catalogo?line=${encodeURIComponent(line.slug)}`} className="text-sm font-medium text-primary hover:underline">
            Ver en catálogo con filtros
          </Link>
        </div>

        {items.length === 0 ? (
          <div className="rounded-2xl border border-surface-alt bg-surface px-6 py-12 text-center">
            <h2 className="font-[family-name:var(--font-display)] text-2xl font-semibold text-ink">Pronto encontrarás productos aquí</h2>
            <p className="mx-auto mt-3 max-w-xl text-sm text-ink/75">
              Estamos preparando esta línea. Mientras tanto, puedes explorar todo el catálogo.
            </p>
            <div className="mt-6">
              <Link href="/catalogo" className="inline-flex min-h-11 items-center rounded-full border border-primary px-5 text-sm font-semibold text-primary hover:bg-primary/5">
                Ir al catálogo
              </Link>
            </div>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4" aria-label="Productos">
            {items.map((product, index) => (
              <li key={product.slug} className="min-w-0">
                <ProductCard product={product} showPrice priority={index < 4} showBagButton />
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
