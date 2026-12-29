import Image from 'next/image';
import type { ProductCardData } from '@/lib/home-content';
import { isAllowedImageSource } from '@/lib/media-image-source';
import { AddToBagButton } from '@/components/AddToBagButton';

// DD-CAT-03: the card consumes the enriched display shape. `ProductCardData`
// still satisfies it, so Home selections and the PDP cross-sell stay unchanged
// while the static highlights keep their facts plus the optional accessible
// description propagated from the media assignment.
export type ProductCardDisplay = Pick<ProductCardData, 'slug' | 'name'> &
  Partial<
    Pick<
      ProductCardData,
      | 'brand'
      | 'image'
      | 'hoverImage'
      | 'priceLabel'
      | 'availability'
      | 'benefit'
      | 'presentationLabel'
      | 'size'
      | 'skinTypeLabel'
      | 'ratingAverage'
      | 'ratingCount'
      | 'badge'
      | 'compareAtPrice'
    >
  > & {
    linkLabel?: string;
    alt?: string;
  };

type ProductCardProps = {
  product: ProductCardDisplay;
  /**
   * DD-CAT-02 S2: the Home gates the reference price behind
   * `app_config.show_prices_in_home`. Defaults to false so a caller that
   * forgets the flag never leaks a price; the PDP cross-sell passes it
   * explicitly because the sheet already shows the reference price.
   */
  showPrice?: boolean;
  /** Visual treatment. `natural` removes the card border for a softer look. */
  variant?: 'card' | 'natural';
  /**
   * DD-PLP-01: mark the cover image as LCP when the card is above the fold
   * (first PLP row). Defaults to false so Home/cross-sell behaviour is unchanged.
   */
  priority?: boolean;
  /**
   * DD-PLP-01 (Q-PLP-3): hide the decorative bag button in discovery contexts.
   * Defaults to true to preserve existing Home/cross-sell markup.
   */
  showBagButton?: boolean;
};

/** DD-CAT-03 section 5: exactly one badge, with `out_of_stock` first. */
const BADGE_LABELS: Record<NonNullable<ProductCardData['badge']>, string> = {
  new: 'Novedad',
  sale: 'Oferta',
  low_stock: 'Últimas',
  out_of_stock: 'Agotado',
};

// Approved tokens only; every combination keeps WCAG AA contrast on white.
const BADGE_STYLES: Record<NonNullable<ProductCardData['badge']>, string> = {
  new: 'bg-surface-alt text-primary',
  sale: 'bg-primary text-white',
  low_stock: 'bg-ink text-white',
  out_of_stock: 'bg-ink text-white',
};

/** `4,8` (Spanish decimal comma) so the visible text matches the DD format. */
function formatRating(value: number): string {
  return value.toFixed(1).replace('.', ',');
}

export function ProductCard({
  product,
  showPrice = false,
  variant = 'card',
  priority = false,
  showBagButton = true,
}: ProductCardProps) {
  // Local paths and absolute URLs on the configured CDN host are allowed; the
  // loader is the single allowlist authority (DD-MEDIA-01 section 4.6.2).
  const imageSource = isAllowedImageSource(product.image) ? product.image : undefined;
  const hoverImageSource = isAllowedImageSource(product.hoverImage) ? product.hoverImage : undefined;
  const canSwapImage =
    imageSource !== undefined &&
    hoverImageSource !== undefined &&
    hoverImageSource !== imageSource;
  const imageAlt = product.alt ?? product.name;
  const outOfStock = product.availability === 'out_of_stock';
  // `out_of_stock` always wins, even if a malformed payload sends another badge.
  const badge: NonNullable<ProductCardData['badge']> | null = outOfStock
    ? 'out_of_stock'
    : (product.badge ?? null);
  const badgeLabel = badge === null ? null : BADGE_LABELS[badge];
  const badgeStyle = badge === null ? '' : BADGE_STYLES[badge];
  const availabilityLabel = outOfStock
    ? 'Agotado'
    : product.availability === 'available'
      ? 'Disponible'
      : null;

  // The backend already filters the rating; the card re-checks the contract so
  // a malformed payload can never render a non-meaningful rating.
  const ratingAverage =
    typeof product.ratingAverage === 'number' &&
    typeof product.ratingCount === 'number' &&
    product.ratingCount >= 3 &&
    product.ratingAverage >= 4
      ? product.ratingAverage
      : null;
  const ratingCount =
    ratingAverage === null || typeof product.ratingCount !== 'number'
      ? null
      : product.ratingCount;

  const linkLabel = product.linkLabel ?? 'Ver producto';
  const badgeElement =
    badgeLabel === null ? null : (
      <span
        className={`inline-flex items-center rounded-pill px-2.5 py-1 text-xs font-semibold ${badgeStyle}`}
      >
        {badgeLabel}
      </span>
    );
  const availabilityChip =
    availabilityLabel === null ? null : (
      <span
        className={`inline-flex items-center gap-1.5 rounded-pill px-2.5 py-1 text-xs font-medium ${
          outOfStock ? 'bg-ink text-white' : 'bg-surface-alt text-primary'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${outOfStock ? 'bg-white' : 'bg-primary'}`}
        />
        {availabilityLabel}
      </span>
    );

  const natural = variant === 'natural';

  return (
    <article
      className={[
        'group relative flex h-full w-full flex-col overflow-hidden rounded-card bg-white transition-[transform,box-shadow] duration-300 ease-out hover:-translate-y-2 motion-reduce:transition-none motion-reduce:hover:transform-none',
        natural
          ? 'border border-transparent shadow-none hover:shadow-[0_16px_36px_rgba(18,63,51,0.14)]'
          : 'border border-surface-alt shadow-soft hover:shadow-[0_20px_44px_rgba(18,63,51,0.18)]',
      ].join(' ')}
    >
      {imageSource ? (
        <div className="relative aspect-square w-full overflow-hidden bg-surface-alt">
          <Image
            src={imageSource}
            alt={imageAlt}
            fill
            priority={priority}
            loading={priority ? undefined : 'lazy'}
            sizes="(min-width: 1024px) 270px, (min-width: 768px) 30vw, 90vw"
            className={[
              'object-cover transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none',
              'group-hover:scale-[1.04] group-focus-within:scale-[1.04] motion-reduce:group-hover:scale-100 motion-reduce:group-focus-within:scale-100',
              canSwapImage ? 'group-hover:opacity-0 group-focus-within:opacity-0' : '',
            ].join(' ')}
          />
          {canSwapImage ? (
            <Image
              src={hoverImageSource}
              alt=""
              aria-hidden="true"
              fill
              sizes="(min-width: 1024px) 270px, (min-width: 768px) 30vw, 90vw"
              className="object-cover opacity-0 transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none group-hover:opacity-100 group-hover:scale-[1.04] group-focus-within:opacity-100 group-focus-within:scale-[1.04] motion-reduce:group-hover:scale-100 motion-reduce:group-focus-within:scale-100"
            />
          ) : null}
          {/* Out of stock dims the media without hiding it (DD-CAT-03 §6). */}
          {outOfStock ? (
            <div aria-hidden="true" className="absolute inset-0 bg-ink/25" />
          ) : null}

          {/* Image divided into 4 quadrants; top-left shows name/price on hover. */}
          <div className="pointer-events-none absolute inset-0 grid grid-cols-2 grid-rows-2">
            <div className="flex items-start justify-start p-2 sm:p-3">
              <span className="inline-flex max-w-full rounded-small bg-white/92 px-2.5 py-1.5 text-[11px] font-semibold leading-snug text-ink shadow-soft backdrop-blur-[2px] sm:px-3 sm:py-2 sm:text-sm">
                <span className="line-clamp-2 underline decoration-accent/70 underline-offset-2 group-hover:hidden">
                  {product.name}
                </span>
                <span className="hidden group-hover:inline">
                  {product.priceLabel ?? 'Precio en tienda'}
                </span>
              </span>
            </div>
            <div className="flex items-start justify-end p-3">
              {badgeElement}
            </div>
            <div className="flex items-end justify-start p-3">
              {availabilityChip}
            </div>
            <div />
          </div>
        </div>
      ) : (
        // No invented media: the status row keeps the badge/chip visible without
        // reserving an empty square.
        badgeElement === null && availabilityChip === null ? null : (
          <div className="flex flex-wrap items-center gap-2 px-5 pt-4">
            {badgeElement}
            {availabilityChip}
          </div>
        )
      )}

      <div className="flex flex-1 flex-col gap-2 p-4">
        {product.brand ? (
          <p className="text-xs font-semibold tracking-[0.06em] text-primary">
            {product.brand}
          </p>
        ) : null}
        <h3 className="line-clamp-2 font-[family-name:var(--font-sans)] text-lg font-semibold leading-snug text-ink">
          {product.name}
        </h3>
        {product.benefit ? (
          <p className="line-clamp-1 text-sm text-ink/75">{product.benefit}</p>
        ) : null}
        {ratingAverage !== null && ratingCount !== null ? (
          <p className="flex items-center gap-1.5 text-sm text-ink/75">
            <svg
              aria-hidden="true"
              focusable="false"
              viewBox="0 0 24 24"
              className="h-4 w-4 fill-accent"
            >
              <path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.11 6.47L12 17.35l-5.81 3.05 1.11-6.47L2.6 9.35l6.5-.95L12 2.5z" />
            </svg>
            <span>
              {formatRating(ratingAverage)} ({ratingCount})
            </span>
          </p>
        ) : null}
        {product.size ? (
          <p className="text-sm text-ink/75">{product.size}</p>
        ) : !product.skinTypeLabel && product.presentationLabel ? (
          <p className="text-sm text-ink/75">{product.presentationLabel}</p>
        ) : null}
        {product.skinTypeLabel ? (
          <p className="text-sm text-ink/75">{product.skinTypeLabel}</p>
        ) : null}
        {showPrice && product.priceLabel ? (
          <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <span className="text-lg font-semibold text-ink">
              {product.priceLabel}
            </span>
            {product.compareAtPrice ? (
              <span className="text-sm text-ink/75 line-through">
                {product.compareAtPrice}
              </span>
            ) : null}
          </p>
        ) : null}

        {/*
          Stretched link keeps the whole card clickable to the PDP without a
          visible "Ver ficha" label. The visual CTA below is decorative for now.
        */}
        <a
          href={`/productos/${product.slug}`}
          aria-label={`${linkLabel}: ${product.name}`}
          className="after:absolute after:inset-0 after:content-['']"
        >
          <span className="sr-only">{linkLabel}</span>
        </a>
        {showBagButton ? <AddToBagButton /> : null}
      </div>
    </article>
  );
}
