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

  const scrollByCard = (direction: 1 | -1) => {
    const list = listRef.current;
    if (!list) return;
    const itemsEls = Array.from(list.querySelectorAll<HTMLElement>('li[id^="destacado-"]'));
    if (itemsEls.length === 0) return;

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

    const nextIndex = Math.min(itemsEls.length - 1, Math.max(0, currentIndex + direction));
    const target = itemsEls[nextIndex];
    list.scrollTo({ left: target.offsetLeft - list.offsetLeft, behavior: 'smooth' });
  };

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

        <div className="relative mt-8">
          <nav
            aria-label="Navegación de productos destacados"
            className="pointer-events-none absolute inset-y-0 -left-2 -right-2 z-10 flex items-center justify-between"
          >
            <button
              type="button"
              aria-label="Producto anterior"
              onClick={() => scrollByCard(-1)}
              className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-surface-alt/80 bg-white/90 text-ink shadow-soft backdrop-blur-sm transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Producto siguiente"
              onClick={() => scrollByCard(1)}
              className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-surface-alt/80 bg-white/90 text-ink shadow-soft backdrop-blur-sm transition hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          </nav>

          <ul
            ref={listRef}
            tabIndex={0}
            className="flex snap-x snap-mandatory gap-5 overflow-x-auto px-1 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {highlights.map((highlight, index) => (
              <li
                key={highlight.slug}
                id={`destacado-${index + 1}`}
                tabIndex={-1}
                className="w-[calc((100%-1.25rem)/2)] shrink-0 snap-start scroll-mt-28 rounded-card md:w-[calc((100%-2.5rem)/3)] lg:w-[calc((100%-3.75rem)/4)]"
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
      </div>
    </section>
  );
}
