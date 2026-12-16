import Image from 'next/image';
import type { ProductCardData } from '@/lib/home-content';
import { isAllowedImageSource } from '@/lib/media-image-source';

// Full ProductCardData still satisfies this display-only shape, so curated
// sections remain unchanged. Static highlights supply facts plus the optional
// accessible description propagated from the media assignment.
export type ProductCardDisplay = Pick<ProductCardData, 'slug' | 'name'> &
  Partial<Pick<ProductCardData, 'brand' | 'image' | 'priceLabel' | 'availability'>> & {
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
};

export function ProductCard({ product, showPrice = false }: ProductCardProps) {
  // Local paths and absolute URLs on the configured CDN host are allowed; the
  // loader is the single allowlist authority (DD-MEDIA-01 section 4.6.2).
  const imageSource = isAllowedImageSource(product.image) ? product.image : undefined;
  const imageAlt = product.alt ?? product.name;

  return (
    <article className="group flex h-full w-72 shrink-0 flex-col overflow-hidden rounded-card border border-surface-alt bg-white shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(18,63,51,0.12)]">
      {imageSource ? (
        <div className="relative aspect-square w-full overflow-hidden bg-surface-alt">
          <Image
            src={imageSource}
            alt={imageAlt}
            fill
            sizes="(min-width: 768px) 288px, 80vw"
            className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </div>
      ) : null}

      <div className="flex flex-1 flex-col gap-2 p-5">
        {product.brand ? (
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-primary">
            {product.brand}
          </p>
        ) : null}
        <h3 className="font-[family-name:var(--font-sans)] text-lg font-semibold leading-snug text-ink">
          {product.name}
        </h3>
        {showPrice && product.priceLabel ? (
          <p className="font-semibold text-ink">{product.priceLabel}</p>
        ) : null}
        {product.availability === 'out_of_stock' ? (
          <p className="text-sm text-ink">
            <span className="rounded-small bg-surface-alt px-2 py-1">Agotado</span>
          </p>
        ) : null}
        <a
          href={`/productos/${product.slug}`}
          className="mt-auto pt-4 font-semibold text-primary underline decoration-accent/60 underline-offset-4 transition-colors duration-200 hover:decoration-primary"
        >
          {product.linkLabel ?? 'Ver producto'}
        </a>
      </div>
    </article>
  );
}
