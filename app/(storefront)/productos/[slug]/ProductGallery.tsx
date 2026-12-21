import Image from 'next/image';

import type { GalleryItemDto } from '@/lib/admin-api';
import { isAllowedImageSource } from '@/lib/media-image-source';

type ProductGalleryProps = {
  items: readonly GalleryItemDto[];
  productName: string;
};

function layoutForCount(count: number): { grid: string; sizes: string } {
  if (count === 1) {
    return {
      grid: 'grid grid-cols-1 justify-items-center gap-3',
      sizes: '(min-width: 1024px) 45vw, 100vw',
    };
  }
  if (count === 2) {
    return {
      grid: 'grid grid-cols-1 sm:grid-cols-2 gap-3',
      sizes: '(min-width: 1024px) 25vw, (min-width: 640px) 45vw, 100vw',
    };
  }
  return {
    grid: 'grid grid-cols-2 md:grid-cols-3 gap-3',
    sizes: '(min-width: 1024px) 22vw, (min-width: 768px) 30vw, 50vw',
  };
}

/**
 * Server collage: every allowed image is visible at once. Intrinsic width and
 * height reserve space (CLS 0); the per-image cap avoids blurry upscaling and
 * `object-contain` preserves the original aspect ratio without cropping.
 */
export function ProductGallery({ items, productName }: ProductGalleryProps) {
  // The loader is the single allowlist authority: an unexpected source is
  // dropped instead of being rendered through an open image proxy.
  const allowed = items.filter((item) => isAllowedImageSource(item.url));
  if (allowed.length === 0) return null;

  const { grid, sizes } = layoutForCount(allowed.length);

  return (
    <section aria-label="Galería del producto" className="grid gap-3">
      <ul className={grid} aria-label={`Imágenes de ${productName}`}>
        {allowed.map((item, index) => (
          <li key={item.mediaId} className="flex justify-center">
            <Image
              src={item.url}
              alt={item.alt?.trim() || productName}
              width={item.width}
              height={item.height}
              sizes={sizes}
              priority={index === 0}
              style={{ maxWidth: item.width }}
              className="h-auto w-full max-w-full object-contain"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
