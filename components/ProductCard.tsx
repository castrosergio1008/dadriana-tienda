import Image from 'next/image';
import type { ProductCardData } from '@/lib/home-content';
import { isAllowedImageSource } from '@/lib/media-image-source';
import { AddToBagButton } from '@/components/AddToBagButton';

// Simplified card: photo plus brand, name, price and the bag CTA. Extra fields
// stay in the display type so existing data loaders and callers stay compatible.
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
   * forgets the flag never leaks a price; catalog, lines and the PDP cross-sell
   * pass it explicitly.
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
   * Show the bag CTA. Defaults to true so product cards show the button.
   */
  showBagButton?: boolean;
};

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
  const linkLabel = product.linkLabel ?? 'Ver producto';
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
          {/* Out of stock dims the media without adding extra text labels. */}
          {outOfStock ? (
            <div aria-hidden="true" className="absolute inset-0 bg-ink/25" />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-1 flex-col gap-2 p-4 text-center">
        {product.brand ? (
          <p className="text-xs font-semibold tracking-[0.06em] text-primary">
            {product.brand}
          </p>
        ) : null}
        <h3 className="line-clamp-2 font-[family-name:var(--font-sans)] text-lg font-normal leading-snug text-ink">
          {product.name}
        </h3>
        {showPrice && product.priceLabel ? (
          <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <span className="text-lg font-normal text-ink">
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
          visible "Ver ficha" label. The bag CTA button uses `z-10` so it stays
          above the stretched hit area.
        */}
        <a
          href={`/productos/${product.slug}`}
          aria-label={`${linkLabel}: ${product.name}`}
          className="after:absolute after:inset-0 after:content-['']"
        >
          <span className="sr-only">{linkLabel}</span>
        </a>
        {showBagButton ? (
          <AddToBagButton
            product={{
              slug: product.slug,
              name: product.name,
              brand: product.brand ?? null,
              image: imageSource ?? null,
              priceLabel: product.priceLabel ?? null,
              priceCents: null,
              currency: 'COP',
              available: !outOfStock,
            }}
          />
        ) : null}
      </div>
    </article>
  );
}
