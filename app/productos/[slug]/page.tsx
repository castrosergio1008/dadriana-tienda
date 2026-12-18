import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { ProductCard } from '@/components/ProductCard';
import { ReviewStars } from '@/components/ReviewStars';
import { trackPdpView, logWhatsappCtaUnavailable } from '@/lib/analytics-events';
import { getLocalHomeMedia } from '@/lib/home-media';
import { getMediaRuntime } from '@/lib/media-runtime';
import {
  loadPublishedProductBySlug,
  loadStorefrontWhatsappNumber,
  type ProductPageData,
} from '@/lib/product-catalog';
import { SKIN_TYPE_LABELS, USAGE_TYPE_LABELS } from '@/lib/product-labels';
import { formatPriceCents } from '@/lib/price-format';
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
import { WhatsAppOrderCta } from './WhatsAppOrderCta';

// DD-CAT-02: app_config and reviews change without a rebuild, so the sheet is
// rendered per request (correctness over caching; ISR is F3 debt D-F2-16).
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Pre-launch the whole site stays `noindex`; STORE_INDEXABLE flips it without a
// code change (DD-CAT-02 section 4.5.4). The root layout applies the same flag.
const STORE_INDEXABLE = process.env.STORE_INDEXABLE === 'true';

// One request id per render pass: both the metadata and the page reuse it, so
// every log line of the same PDP request can be correlated (DD-CAT-02 §9.1).
const getRequestId = cache((): string => crypto.randomUUID());

const loadProductPage = cache(async (slug: string): Promise<ProductPageData | null> => {
  const runtime = getMediaRuntime();
  return loadPublishedProductBySlug(runtime.prisma, slug, { requestId: getRequestId() });
});

const loadWhatsappNumber = cache(async (): Promise<string | null> => {
  const runtime = getMediaRuntime();
  return loadStorefrontWhatsappNumber(runtime.prisma);
});

type PageParams = { params: Promise<{ slug: string }> };

function seoInput(data: ProductPageData) {
  const brandName = data.product.brandName ?? data.product.brand;
  return {
    product: {
      slug: data.product.slug,
      name: data.product.name,
      brand: brandName,
      brandName,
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

  const { product, gallery } = data;
  const brandName = product.brandName ?? product.brand;
  // DD-CAT-V2 M4: `priceCents` travels as a string because BigInt is not JSON
  // serializable; parse it back to bigint so formatting never loses precision
  // above 2^53.
  const priceCents = product.priceCents === null ? null : BigInt(product.priceCents);
  const displayPrice =
    priceCents === null ? product.priceLabel : formatPriceCents(priceCents, product.currency);
  const defaultVariant = product.variants.find((variant) => variant.isDefault);
  const defaultPresentation = defaultVariant?.presentation ?? null;
  const presentation =
    defaultPresentation !== null && defaultPresentation.trim().length > 0
      ? defaultPresentation
      : product.size;

  // DD-CAT-02 section 9.1: one PII-free server log per sheet request. This is
  // the source of truth for `view_item` volume until GA4 is wired in F3.
  trackPdpView({
    item_id: product.slug,
    item_name: product.name,
    item_brand: brandName,
    item_brand_id: product.brandId,
    price_cents: product.priceCents,
    currency: product.currency,
    requestId: getRequestId(),
  });

  const runtime = getMediaRuntime();
  const whatsappNumber = await loadWhatsappNumber();
  const jsonLd = serializeProductJsonLd(buildProductJsonLd(seoInput(data)));

  const cta = buildWhatsappCta({
    whatsappNumber,
    name: product.name,
    brand: brandName,
    priceLabel: product.priceLabel,
    priceCents,
    currency: product.currency,
    available: product.available,
  });

  // DD-CAT-02 §4.5.2: no valid number means no CTA at all. The missing CTA is
  // still measurable through one PII-free server log per request.
  if (cta === null) {
    logWhatsappCtaUnavailable(product.slug);
  }

  // DD-CAT-V2 M3: `product_attribute_values` is the source of truth while the
  // legacy arrays stay as the fallback until the M8 contraction.
  const attributeLabels = (attributeCode: string): string[] =>
    product.attributeValues
      .filter((value) => value.attributeCode === attributeCode)
      .map((value) => value.label);
  const structuredSkinLabels = attributeLabels('skin_type');
  const structuredUsageLabels = attributeLabels('usage_type');
  const skinLabels =
    structuredSkinLabels.length > 0
      ? structuredSkinLabels
      : product.skinTypes.map((value) => SKIN_TYPE_LABELS[value]);
  const usageLabels =
    structuredUsageLabels.length > 0
      ? structuredUsageLabels
      : product.usageTypes.map((value) => USAGE_TYPE_LABELS[value]);
  const hasPresentationDetails =
    (presentation !== null && presentation.trim().length > 0) ||
    skinLabels.length > 0 ||
    usageLabels.length > 0;

  // The PDP cross-sell keeps prices visible; the Home gates them behind
  // `show_prices_in_home`, so `showPrice` is passed explicitly below.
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
              {brandName}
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
              {displayPrice ?? 'Precio en tienda'}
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
              {presentation !== null && presentation.trim().length > 0 ? (
                <div className="flex gap-2">
                  <dt className="font-medium text-ink/70">Presentación:</dt>
                  <dd>{presentation}</dd>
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
              <WhatsAppOrderCta
                href={cta.href}
                label={cta.label}
                itemId={product.slug}
                itemName={product.name}
                ctaState={product.available ? 'available' : 'unavailable'}
              />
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

      {data.related.length > 0 ? (
        <section
          aria-labelledby="cross-sell-title"
          className="mt-12 grid gap-4"
          data-testid="cross-sell"
        >
          <h2
            id="cross-sell-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            Completa tu rutina
          </h2>
          {/* DD-CAT-03 §6: the same 1200 px grid as the Home selections. */}
          <ul className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
            {data.related.map((relatedProduct) => (
              <li key={relatedProduct.slug}>
                <ProductCard product={relatedProduct} showPrice />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
