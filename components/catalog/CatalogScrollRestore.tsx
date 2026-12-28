'use client';

import { useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

function keyFor(pathname: string, search: string): string {
  return `plp-scroll:${pathname}${search ? `?${search}` : ''}`;
}

export function CatalogScrollRestore() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const key = keyFor(pathname, search);

  useEffect(() => {
    const saved = sessionStorage.getItem(key);
    if (saved) {
      const y = Number(saved);
      if (Number.isFinite(y) && y >= 0) {
        // Instant restore (no smooth animation) to respect reduced motion and avoid jank.
        window.scrollTo(0, y);
      }
    }

    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        sessionStorage.setItem(key, String(window.scrollY));
        ticking = false;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      sessionStorage.setItem(key, String(window.scrollY));
      window.removeEventListener('scroll', onScroll);
    };
  }, [key]);

  return null;
}
