'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';

import type { GalleryItemDto } from '@/lib/admin-api';
import { isAllowedImageSource } from '@/lib/media-image-source';

type ProductGalleryProps = {
  items: readonly GalleryItemDto[];
  productName: string;
  priceLabel?: string | null;
};

const AUTO_ADVANCE_MS = 3500;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mediaQuery.matches);
    sync();
    mediaQuery.addEventListener('change', sync);
    return () => mediaQuery.removeEventListener('change', sync);
  }, []);

  return reduced;
}

/**
 * Auto-playing product image slider. No manual controls by design.
 * Respects prefers-reduced-motion by disabling auto-advance and showing a
 * static image (global CSS also disables transitions).
 */
export function ProductGallery({ items, productName, priceLabel = null }: ProductGalleryProps) {
  // The loader is the single allowlist authority: an unexpected source is
  // dropped instead of being rendered through an open image proxy.
  const allowed = items.filter((item) => isAllowedImageSource(item.url));
  const [activeIndex, setActiveIndex] = useState(0);
  const prefersReducedMotion = usePrefersReducedMotion();

  useEffect(() => {
    if (allowed.length <= 1 || prefersReducedMotion) return;
    const id = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % allowed.length);
    }, AUTO_ADVANCE_MS);
    return () => window.clearInterval(id);
  }, [allowed.length, prefersReducedMotion]);

  if (allowed.length === 0) return null;

  const safeIndex = activeIndex % allowed.length;

  return (
    <section aria-label="Galería del producto" className="w-full">
      <div className="group relative max-w-[420px] overflow-hidden">
        <div className="relative aspect-[4/5] w-full">
          {allowed.map((item, index) => {
            const isActive = index === safeIndex;
            return (
              <div
                key={item.mediaId}
                aria-hidden={isActive ? undefined : true}
                className={[
                  'absolute inset-0 flex items-center justify-center transition-opacity duration-700 ease-in-out',
                  isActive ? 'opacity-100' : 'pointer-events-none opacity-0',
                ].join(' ')}
              >
                <Image
                  src={item.url}
                  alt={item.alt?.trim() || productName}
                  width={item.width}
                  height={item.height}
                  sizes="(min-width: 1024px) 420px, 90vw"
                  priority={index === 0}
                  className="h-full w-full object-contain"
                />
              </div>
            );
          })}

          {/* Image divided into 4 quadrants; top-left shows name/price on hover. */}
          <div className="pointer-events-none absolute inset-0 z-10 grid grid-cols-2 grid-rows-2">
            <div className="flex items-start justify-start p-2 sm:p-3">
              <span className="inline-flex max-w-full rounded-small bg-white/92 px-2.5 py-1.5 text-[11px] font-semibold leading-snug text-ink shadow-soft backdrop-blur-[2px] sm:px-3 sm:py-2 sm:text-sm">
                <span className="line-clamp-2 underline decoration-accent/70 underline-offset-2 group-hover:hidden">
                  {productName}
                </span>
                <span className="hidden group-hover:inline">
                  {priceLabel ?? 'Precio en tienda'}
                </span>
              </span>
            </div>
            <div />
            <div />
            <div />
          </div>
        </div>

        {allowed.length > 1 ? (
          <p className="sr-only" aria-live="polite">
            Imagen {safeIndex + 1} de {allowed.length}
          </p>
        ) : null}
      </div>
    </section>
  );
}
