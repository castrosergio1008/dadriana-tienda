'use client';

import { useEffect, useState, type ReactNode } from 'react';

/**
 * Fixed header shell. Opaque white at the top of the page; once the page is
 * scrolled past a small threshold the chrome turns transparent (with a light
 * backdrop blur so the dark text stays readable over photos and surfaces).
 */
export function HeaderShell({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      data-surface="light"
      className={`fixed inset-x-0 top-[var(--promo-bar-h)] z-50 text-ink transition-colors duration-300 ${
        scrolled
          ? 'border-b border-transparent bg-transparent backdrop-blur-sm'
          : 'border-b border-surface-alt bg-white'
      }`}
    >
      {children}
    </header>
  );
}
