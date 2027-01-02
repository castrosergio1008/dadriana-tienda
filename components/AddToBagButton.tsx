'use client';

import { useEffect, useState } from 'react';

import { useBagOptional } from '@/components/BagProvider';

export type AddToBagProduct = {
  slug: string;
  name: string;
  brand?: string | null;
  image?: string | null;
  priceLabel?: string | null;
  /** Minor units (COP cents). */
  priceCents?: number | null;
  currency?: string;
  available?: boolean;
};

type AddToBagButtonProps = {
  product: AddToBagProduct;
  className?: string;
};

/**
 * Add-to-bag CTA shared by product cards and the PDP.
 * Adds the product to the client-side bag (persisted locally) and opens the
 * bag drawer so the user can review and send the order via WhatsApp.
 */
export function AddToBagButton({ product, className }: AddToBagButtonProps) {
  const bag = useBagOptional();
  const [justAdded, setJustAdded] = useState(false);

  useEffect(() => {
    if (!justAdded) return;
    const timeout = window.setTimeout(() => setJustAdded(false), 1200);
    return () => window.clearTimeout(timeout);
  }, [justAdded]);

  const available = product.available !== false;
  const disabled = !bag || !available;

  const handleClick = () => {
    if (!bag || !available) return;
    bag.addItem({
      slug: product.slug,
      name: product.name,
      brand: product.brand ?? null,
      image: product.image ?? null,
      priceLabel: product.priceLabel ?? null,
      priceCents: product.priceCents ?? null,
      currency: product.currency ?? 'COP',
    });
    setJustAdded(true);
  };

  const label = !available ? 'Agotado' : justAdded ? 'Agregado a la bolsa' : 'Agregar a mi bolsa';

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      aria-label={!available ? `${product.name} agotado` : `Agregar ${product.name} a mi bolsa`}
      className={
        className ??
        `relative z-10 mt-auto inline-flex w-full items-center justify-center gap-2 rounded-small border px-4 py-2.5 text-sm font-semibold transition-colors duration-200 ${
          !available
            ? 'cursor-not-allowed border-surface-alt bg-surface-alt text-ink/50'
            : 'border-primary bg-primary text-white hover:border-accent hover:bg-accent hover:text-ink focus-visible:border-accent focus-visible:bg-accent focus-visible:text-ink'
        }`
      }
    >
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-4 w-4"
      >
        <path d="M6 8V6a6 6 0 1 1 12 0v2" />
        <path d="M3 8h18l-1 13H4L3 8Z" />
      </svg>
      {label}
    </button>
  );
}
