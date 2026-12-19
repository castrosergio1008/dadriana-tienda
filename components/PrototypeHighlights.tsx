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

function Chevron({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
    >
      {direction === 'left' ? (
        <path d="m15 18-6-6 6-6" />
      ) : (
        <path d="m9 18l6-6-6-6" />
      )}
    </svg>
  );
}

// Server component: fragment anchors and native scroll snap only (DD-HOME-20 §4.4).
export function PrototypeHighlights({ items = LOCAL_HIGHLIGHTS, showPrice }: PrototypeHighlightsProps) {
  const highlights = items;
  if (highlights.length === 0) return null;
  const firstHighlight = highlights[0];
  const lastHighlight = highlights[highlights.length - 1];

  return (
    <section
      role="region"
      aria-labelledby="destacados-title"
      className="bg-surface py-1 md:py-3"
    >
      <div className="mx-auto w-full max-w-[1400px] px-5 md:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 id="destacados-title" className="text-3xl text-ink md:text-4xl">
            Los preferidos de nuestras clientas
          </h2>

          <nav aria-label="Navegación de productos destacados" className="flex items-center gap-2">
            <a
              href="#destacado-1"
              aria-label={`Ir al primer producto destacado: ${firstHighlight.name}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-surface-alt bg-white text-ink shadow-soft transition-colors duration-200 hover:border-primary hover:text-primary"
            >
              <Chevron direction="left" />
            </a>
            <a
              href={`#destacado-${highlights.length}`}
              aria-label={`Ir al último producto destacado: ${lastHighlight.name}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-surface-alt bg-white text-ink shadow-soft transition-colors duration-200 hover:border-primary hover:text-primary"
            >
              <Chevron direction="right" />
            </a>
          </nav>
        </div>

        <div aria-hidden="true" className="mt-4 h-px w-14 bg-accent" />

        <ul
          tabIndex={0}
          className="mt-8 flex snap-x snap-mandatory gap-5 overflow-x-auto px-1 pb-4"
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
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
