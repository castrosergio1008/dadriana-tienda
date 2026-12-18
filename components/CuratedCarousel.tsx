import type { ProductCardData } from '@/lib/home-content';
import { ProductCard } from './ProductCard';

type CuratedCarouselProps = {
  id: string;
  title: string;
  items: ProductCardData[];
  label?: string;
  /** DD-CAT-02 S2: forwarded from `app_config.show_prices_in_home`. */
  showPrice?: boolean;
};

export function CuratedCarousel({
  id,
  title,
  items,
  label,
  showPrice,
}: CuratedCarouselProps) {
  if (items.length === 0) return null;

  return (
    <section id={id} role="region" aria-label={label ?? title} className="bg-white py-16 md:py-20">
      <div className="mx-auto w-full max-w-[var(--content-max)] px-5 md:px-6 lg:px-8">
        <h2 className="text-3xl text-ink md:text-4xl">{title}</h2>
        <div aria-hidden="true" className="mt-4 h-px w-14 bg-accent" />

        {/*
          DD-CAT-03 §6: one shared grid (1200 px max) for the Home selections and
          the PDP cross-sell: 2 columns on mobile, 3 on tablet, 4 on desktop.
          The `<li>` owns the width, so `ProductCard` is always `w-full`.
        */}
        <ul className="mt-10 grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-4">
          {items.map((product) => (
            <li key={product.slug}>
              <ProductCard product={product} showPrice={showPrice} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
