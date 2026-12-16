'use client';

import Image from 'next/image';
import { useCallback, useState } from 'react';

import type { GalleryItemDto } from '@/lib/admin-api';
import { isAllowedImageSource } from '@/lib/media-image-source';

// Client gallery: fixed aspect ratio (CLS 0), effective alt text, thumbnails
// and arrow-key navigation. No animation library and no transition that a
// reduced-motion user would have to endure (the global CSS block covers it).

type ProductGalleryProps = {
  items: readonly GalleryItemDto[];
  productName: string;
};

export function ProductGallery({ items, productName }: ProductGalleryProps) {
  // The loader is the single allowlist authority: an unexpected source is
  // dropped instead of being rendered through an open image proxy.
  const allowed = items.filter((item) => isAllowedImageSource(item.url));
  const [active, setActive] = useState(0);

  const go = useCallback(
    (delta: number) => {
      setActive((index) => (index + delta + allowed.length) % allowed.length);
    },
    [allowed.length],
  );

  const current = allowed[active] ?? allowed[0];
  if (current === undefined) return null;

  const alt = current.alt?.trim() || productName;

  // A named region without a visible heading: the gallery has no meaningful
  // visible title, and an `sr-only` heading is not reliably exposed to heading
  // navigation, so the accessible name lives on the region itself.
  return (
    <section aria-label="Galería del producto" className="grid gap-3">
      <div
        role="group"
        aria-label="Galería de imágenes"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            go(-1);
          }
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            go(1);
          }
        }}
        className="relative aspect-[4/5] w-full overflow-hidden rounded-card border border-surface-alt bg-surface-alt"
      >
        <Image
          src={current.url}
          alt={alt}
          fill
          sizes="(min-width: 1024px) 45vw, 100vw"
          priority={active === 0}
          className="object-cover"
        />
        {allowed.length > 1 ? (
          <p className="absolute bottom-3 right-3 rounded-small bg-ink/70 px-2 py-1 text-xs text-white">
            {active + 1} / {allowed.length}
          </p>
        ) : null}
      </div>

      {allowed.length > 1 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Miniaturas">
          {allowed.map((item, index) => {
            const selected = index === active;
            return (
              <li key={item.mediaId}>
                <button
                  type="button"
                  onClick={() => setActive(index)}
                  aria-current={selected ? 'true' : undefined}
                  aria-label={`Ver imagen ${index + 1} de ${allowed.length}`}
                  className={`relative h-20 w-20 overflow-hidden rounded-small border bg-surface-alt transition-colors duration-200 hover:border-primary ${
                    selected ? 'border-primary' : 'border-surface-alt'
                  }`}
                >
                  <Image
                    src={item.url}
                    alt=""
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
