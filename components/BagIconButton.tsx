'use client';

import { BagDrawer } from '@/components/BagDrawer';
import { useBag } from '@/components/BagProvider';

function BagIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-[22px] w-[22px]"
    >
      <path d="M6 8V6a6 6 0 1 1 12 0v2" />
      <path d="M3 8h18l-1 13H4L3 8Z" />
    </svg>
  );
}

export function BagIconButton() {
  const { itemCount, toggleBag, isOpen } = useBag();

  return (
    <>
      <button
        type="button"
        onClick={toggleBag}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors duration-200 hover:text-primary"
        aria-label={itemCount > 0 ? `Abrir bolsa, ${itemCount} productos` : 'Abrir bolsa'}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
      >
        <BagIcon />
        {itemCount > 0 ? (
          <span className="absolute right-0.5 top-0.5 inline-flex min-h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold leading-none text-ink">
            {itemCount > 99 ? '99+' : itemCount}
          </span>
        ) : null}
      </button>
      <BagDrawer />
    </>
  );
}
