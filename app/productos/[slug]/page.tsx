import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { ReviewStars } from '@/components/ReviewStars';
import { getLocalHomeMedia } from '@/lib/home-media';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  loadPublishedProductBySlug,
  loadStorefrontWhatsappNumber,
  type ProductPageData,
} from '@/lib/product-catalog';
import { SKIN_TYPE_LABELS, USAGE_TYPE_LABELS } from '@/lib/product-labels';
import {
  buildProductJsonLd,
  buildProductMetadata,
  serializeProductJsonLd,
} from '@/lib/product-seo';
import { SITE_URL } from '@/lib/site-metadata';
import { buildWhatsappCta } from '@/lib/whatsapp-cta';

import { ProductGallery } from './ProductGallery';
import { ReviewEmptyCta } from './ReviewEmptyCta';
import { ReviewForm } from './ReviewForm';

// DD-CAT-02: app_config and reviews change without a rebuild, so the sheet is
// rendered per request (correctness over caching; ISR is F3 debt D-F2-16).
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Pre-launch the whole site stays `noindex`; STORE_INDEXABLE flips it without a
// code change (DD-CAT-02 section 4.5.4). The root layout applies the same flag.
const STORE_INDEXABLE = process.env.STORE_INDEXABLE === 'true';

const loadProductPage = cache(async (slug: string): Promise<ProductPageData | null> => {
  const runtime = getMediaRuntime();
  return loadPublishedProductBySlug(runtime.prisma, slug);
});

const loadWhatsappNumber = cache(async (): Promise<string | null> => {
  const runtime = getMediaRuntime();
  return loadStorefrontWhatsappNumber(runtime.prisma);
});

type PageParams = { params: Promise<{ slug: string }> };

function seoInput(data: ProductPageData) {
  return {
    product: {
      slug: data.product.slug,
      name: data.product.name,
      brand: data.product.brand,
      seoTitle: data.product.seoTitle,
      seoDescription: data.product.seoDescription,
      shortDescription: data.product.shortDescription,
    },
    gallery: data.gallery,
    siteUrl: SITE_URL,
    indexable: STORE_INDEXABLE,
    reviews: {
      average: data.reviews.summary.average,
      count: data.reviews.summary.count,
    },
    fallbackImage: getLocalHomeMedia().ogImage,
  };
}

export async function generateMetadata({ params }: PageParams): Promise<Metadata> {
  const { slug } = await params;
  const data = await loadProductPage(slug);
  if (data === null) {
    return {
      title: 'Producto no encontrado',
      robots: { index: false, follow: false },
    };
  }
  return buildProductMetadata(seoInput(data));
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12.04 2c-5.46 0-9.9 4.44-9.9 9.9 0 1.75.46 3.45 1.32 4.95L2 22l5.3-1.38a9.87 9.87 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.44 9.9-9.9 0-2.64-1.03-5.13-2.9-7.01A9.83 9.83 0 0 0 12.04 2zm0 1.8c2.16 0 4.19.84 5.72 2.37a8.06 8.06 0 0 1 2.37 5.72c0 4.47-3.64 8.1-8.1 8.1a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-3.02.79.8-2.94-.19-.31a8.06 8.06 0 0 1-1.25-4.33c0-4.47 3.64-8.1 8.1-8.1zm-3.5 4.04c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.43 1.03 2.6.13.17 1.77 2.7 4.28 3.79.6.26 1.07.41 1.44.53.6.19 1.15.16 1.58.1.48-.07 1.47-.6 1.68-1.18.2-.58.2-1.07.14-1.18-.06-.1-.23-.16-.48-.29-.25-.12-1.47-.72-1.7-.8-.23-.09-.39-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.54.06a6.6 6.6 0 0 1-1.95-1.21 7.3 7.3 0 0 1-1.36-1.69c-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42l-.47-.01z" />
    </svg>
  );
}

function ReviewSummarySection({ data }: { data: ProductPageData }) {
  const { summary, items, totalApproved } = data.reviews;
  const maxCount = Math.max(1, ...summary.distribution.map((entry) => entry.count));

  return (
    <div className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft sm:grid-cols-[auto_1fr] sm:items-center">
      <div className="text-center sm:text-left">
        <p className="font-[family-name:var(--font-serif)] text-4xl text-ink">
          {summary.average === null ? '—' : summary.average.toFixed(1)}
        </p>
        <p className="mt-1 text-sm text-ink/75">
          {summary.count === 1 ? '1 opinión' : `${summary.count} opiniones`}
        </p>
      </div>
      <div className="grid gap-1.5">
        {summary.distribution.map((entry) => (
          <div
            key={entry.stars}
            role="img"
            aria-label={`${entry.stars} estrellas: ${entry.count} opiniones`}
            className="flex items-center gap-2"
          >
            <span className="w-8 text-sm text-ink/75">{entry.stars}★</span>
            <span className="h-2 flex-1 overflow-hidden rounded-pill bg-surface-alt">
              <span
                className="block h-full rounded-pill bg-accent"
                style={{ width: `${(entry.count / maxCount) * 100}%` }}
              />
            </span>
            <span className="w-8 text-right text-sm text-ink/75">{entry.count}</span>
          </div>
        ))}
      </div>
      {items.length < totalApproved ? (
        <p className="text-sm text-ink/75 sm:col-span-2">
          y {totalApproved - items.length} opiniones más
        </p>
      ) : null}
    </div>
  );
}

function ReviewList({ data }: { data: ProductPageData }) {
  const { items } = data.reviews;
  if (items.length === 0) {
    return (
      <div className="grid gap-3 rounded-card border border-surface-alt bg-white p-5 shadow-soft">
        <p className="font-[family-name:var(--font-serif)] text-xl text-ink">
          Sé la primera persona en opinar
        </p>
        <div>
          <ReviewEmptyCta />
        </div>
      </div>
    );
  }

  return (
    <ul className="grid gap-4">
      {items.map((review) => (
        <li
          key={review.id}
          className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ReviewStars
              rating={review.rating}
              label={`${review.rating} de 5 estrellas`}
            />
            {review.verifiedPurchase ? (
              <span className="rounded-small bg-surface-alt px-2 py-1 text-xs font-medium text-primary">
                Compra verificada
              </span>
            ) : null}
          </div>
          <h3 className="mt-3 font-[family-name:var(--font-serif)] text-lg text-ink">
            {review.title}
          </h3>
          <p className="mt-1 text-sm text-ink">{review.body}</p>
          <p className="mt-3 text-xs text-ink/70">
            Por {review.authorName} · {review.createdAt}
          </p>
        </li>
      ))}
    </ul>
  );
}

export default async function ProductoPage({ params }: PageParams) {
  const { slug } = await params;
  const data = await loadProductPage(slug);
  if (data === null) notFound();

  const runtime = getMediaRuntime();
  const whatsappNumber = await loadWhatsappNumber();
  const jsonLd = serializeProductJsonLd(buildProductJsonLd(seoInput(data)));

  const { product, gallery } = data;
  const cta = buildWhatsappCta({
    whatsappNumber,
    name: product.name,
    brand: product.brand,
    priceLabel: product.priceLabel,
    available: product.available,
  });

  const skinLabels = product.skinTypes.map((value) => SKIN_TYPE_LABELS[value]);
  const usageLabels = product.usageTypes.map((value) => USAGE_TYPE_LABELS[value]);
  const hasPresentationDetails =
    (product.size !== null && product.size.trim().length > 0) ||
    skinLabels.length > 0 ||
    usageLabels.length > 0;

  return (
    <main
      id="main"
      tabIndex={-1}
      className="mx-auto w-full max-w-[var(--content-max)] px-5 py-10 md:px-6 md:py-14 lg:px-8"
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />

      <nav aria-label="Miga de pan" className="mb-6">
        <ol className="flex flex-wrap items-center gap-2 text-sm text-ink/75">
          <li>
            <Link
              href="/"
              className="rounded-small underline decoration-accent/60 underline-offset-4 transition-colors duration-200 hover:text-primary"
            >
              Inicio
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li>
            <Link
              href="/buscar"
              className="rounded-small underline decoration-accent/60 underline-offset-4 transition-colors duration-200 hover:text-primary"
            >
              Productos
            </Link>
          </li>
          <li aria-hidden="true">/</li>
          <li aria-current="page" className="text-ink">
            {product.name}
          </li>
        </ol>
      </nav>

      <div className="grid gap-10 lg:grid-cols-2">
        <ProductGallery items={gallery} productName={product.name} />

        <div className="grid content-start gap-5">
          <div className="grid gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-primary">
              {product.brand}
            </p>
            <h1 className="font-[family-name:var(--font-serif)] text-4xl leading-tight text-ink md:text-5xl">
              {product.name}
            </h1>
            {product.shortDescription !== null &&
            product.shortDescription.trim().length > 0 ? (
              <p className="text-lg text-ink/80">{product.shortDescription}</p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <p className="font-[family-name:var(--font-serif)] text-2xl text-ink">
              {product.priceLabel ?? 'Precio en tienda'}
            </p>
            <span
              className={`rounded-pill px-3 py-1 text-sm font-medium ${
                product.available
                  ? 'bg-surface-alt text-primary'
                  : 'bg-ink text-white'
              }`}
            >
              {product.available ? 'Disponible' : 'Agotado'}
            </span>
          </div>

          {hasPresentationDetails ? (
            <dl className="grid gap-2 text-sm text-ink">
              {product.size !== null && product.size.trim().length > 0 ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-ink/70">Presentación:</dt>
                  <dd>{product.size}</dd>
                </div>
              ) : null}
              {skinLabels.length > 0 ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-ink/70">Tipo de piel:</dt>
                  <dd>{skinLabels.join(', ')}</dd>
                </div>
              ) : null}
              {usageLabels.length > 0 ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-ink/70">Uso:</dt>
                  <dd>{usageLabels.join(', ')}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}

          {cta !== null ? (
            <div>
              <a
                href={cta.href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="whatsapp-cta"
                className="inline-flex items-center gap-2 rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
              >
                <WhatsAppIcon className="h-5 w-5" />
                {cta.label}
              </a>
              <p className="mt-2 text-xs text-ink/70">
                La compra se cierra por WhatsApp; no hay pago en línea.
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {product.benefits.length > 0 ? (
        <section aria-labelledby="benefits-title" className="mt-12 grid gap-4">
          <h2
            id="benefits-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Beneficios
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {product.benefits.map((benefit) => (
              <li
                key={benefit}
                className="flex items-start gap-2 rounded-card border border-surface-alt bg-white p-4 text-sm text-ink shadow-soft"
              >
                <span aria-hidden="true" className="mt-0.5 text-accent">
                  ◆
                </span>
                {benefit}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {product.description !== null && product.description.trim().length > 0 ? (
        <section aria-labelledby="description-title" className="mt-12 grid gap-4">
          <h2
            id="description-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Descripción
          </h2>
          <p className="max-w-prose whitespace-pre-line text-ink">
            {product.description}
          </p>
        </section>
      ) : null}

      {product.instructions !== null && product.instructions.trim().length > 0 ? (
        <section aria-labelledby="instructions-title" className="mt-12 grid gap-4">
          <h2
            id="instructions-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Indicaciones de uso
          </h2>
          <p className="max-w-prose whitespace-pre-line text-ink">
            {product.instructions}
          </p>
        </section>
      ) : null}

      {product.precautions !== null && product.precautions.trim().length > 0 ? (
        <aside
          role="note"
          aria-labelledby="precautions-title"
          className="mt-12 rounded-card border border-accent/40 bg-surface-alt p-5"
        >
          <h2
            id="precautions-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Precauciones
          </h2>
          <p className="mt-2 whitespace-pre-line text-ink">{product.precautions}</p>
        </aside>
      ) : null}

      {product.ingredients !== null && product.ingredients.trim().length > 0 ? (
        <section aria-labelledby="ingredients-title" className="mt-12 grid gap-4">
          <h2
            id="ingredients-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Ingredientes
          </h2>
          <p className="max-w-prose whitespace-pre-line text-ink">{product.ingredients}</p>
        </section>
      ) : null}

      {runtime.env.reviewsEnabled ? (
        <section aria-labelledby="reviews-title" className="mt-12 grid gap-6">
          <div className="grid gap-2">
            <h2
              id="reviews-title"
              className="font-[family-name:var(--font-serif)] text-2xl text-ink"
            >
              Valoraciones
            </h2>
            <p className="text-sm text-ink/75">
              Las opiniones se revisan antes de publicarse.
            </p>
          </div>
          <ReviewSummarySection data={data} />
          <ReviewList data={data} />
          <ReviewForm slug={product.slug} />
        </section>
      ) : null}
    </main>
  );
}
