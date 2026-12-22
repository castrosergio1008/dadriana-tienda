'use client';

import { useEffect, useRef } from 'react';

import type { HomeMediaHighlight } from '@/lib/home-media';
import type { ProductCardData } from '@/lib/home-content';
import { PROTOTYPE_HIGHLIGHTS } from '@/lib/prototype-highlights';
import { ProductCard } from './ProductCard';

type HighlightItem = HomeMediaHighlight | ProductCardData;

type PrototypeHighlightsProps = {
  /** Active-source highlights; defaults to the approved local manifest. */
  items?: readonly HighlightItem[];
  /** DD-CAT-02 S2: forwarded from `app_config.show_prices_in_home`. */
  showPrice?: boolean;
};

// Local fallback keeps the exact pre-F2 facts and alt text. The active source
// (`local` or `db`) is resolved once by `loadHomeMedia()` in the RSC page.
const LOCAL_HIGHLIGHTS: readonly HomeMediaHighlight[] = PROTOTYPE_HIGHLIGHTS.map(
  (highlight) => ({
    slug: highlight.slug,
    name: highlight.name,
    brand: highlight.brand,
    image: highlight.image,
    alt: highlight.name,
  }),
);

export function PrototypeHighlights({
  items = LOCAL_HIGHLIGHTS,
  showPrice,
}: PrototypeHighlightsProps) {
  const highlights = items;
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || highlights.length <= 1) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduceMotion.matches) return;

    let paused = false;
    const pause = () => {
      paused = true;
    };
    const resume = () => {
      paused = false;
    };

    list.addEventListener('pointerenter', pause);
    list.addEventListener('pointerleave', resume);
    list.addEventListener('focusin', pause);
    list.addEventListener('focusout', resume);

    const id = window.setInterval(() => {
      if (paused) return;
      const itemsEls = Array.from(
        list.querySelectorAll<HTMLElement>('li[id^="destacado-"]'),
      );
      if (itemsEls.length <= 1) return;

      const listLeft = list.scrollLeft;
      let currentIndex = 0;
      let minDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < itemsEls.length; i++) {
        const distance = Math.abs(itemsEls[i].offsetLeft - list.offsetLeft - listLeft);
        if (distance < minDistance) {
          minDistance = distance;
          currentIndex = i;
        }
      }

      const nextIndex = (currentIndex + 1) % itemsEls.length;
      const target = itemsEls[nextIndex];
      list.scrollTo({
        left: target.offsetLeft - list.offsetLeft,
        behavior: 'smooth',
      });
    }, 4000);

    return () => {
      window.clearInterval(id);
      list.removeEventListener('pointerenter', pause);
      list.removeEventListener('pointerleave', resume);
      list.removeEventListener('focusin', pause);
      list.removeEventListener('focusout', resume);
    };
  }, [highlights.length]);

  if (highlights.length === 0) return null;

  return (
    <section
      role="region"
      aria-labelledby="destacados-title"
      className="bg-surface py-1 md:py-3"
    >
      <div className="mx-auto w-full max-w-[1400px] px-5 md:px-6 lg:px-8">
        <h2 id="destacados-title" className="text-3xl text-ink md:text-4xl">
          Los preferidos de nuestras clientas
        </h2>

        <div aria-hidden="true" className="mt-4 h-px w-14 bg-accent" />

        <ul
          ref={listRef}
          tabIndex={0}
          className="mt-8 flex snap-x snap-mandatory gap-5 overflow-x-auto px-1 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {highlights.map((highlight, index) => (
            <li
              key={highlight.slug}
              id={`destacado-${index + 1}`}
              tabIndex={-1}
              className="w-72 shrink-0 snap-start scroll-mt-28 rounded-card"
            >
              <ProductCard
                product={{
                  linkLabel: `Ver ficha de ${highlight.name}`,
                  ...highlight,
                }}
                showPrice={showPrice}
                variant="natural"
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
