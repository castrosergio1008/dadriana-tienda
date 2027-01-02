'use client';

import Image from 'next/image';
import { useEffect, useRef } from 'react';

import { formatItemPrice } from '@/lib/bag';
import { formatPriceCents } from '@/lib/price-format';
import { isAllowedImageSource } from '@/lib/media-image-source';
import { useBag } from '@/components/BagProvider';

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      className="h-5 w-5"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M5 7h14" />
      <path d="M9 7V5h6v2" />
      <path d="M7 7l1 12h8l1-12" />
    </svg>
  );
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12.04 2c-5.46 0-9.9 4.44-9.9 9.9 0 1.75.46 3.45 1.32 4.95L2 22l5.3-1.38a9.87 9.87 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.44 9.9-9.9 0-2.64-1.03-5.13-2.9-7.01A9.83 9.83 0 0 0 12.04 2zm0 1.8c2.16 0 4.19.84 5.72 2.37a8.06 8.06 0 0 1 2.37 5.72c0 4.47-3.64 8.1-8.1 8.1a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-3.02.79.8-2.94-.19-.31a8.06 8.06 0 0 1-1.25-4.33c0-4.47 3.64-8.1 8.1-8.1zm-3.5 4.04c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.43 1.03 2.6.13.17 1.77 2.7 4.28 3.79.6.26 1.07.41 1.44.53.6.19 1.15.16 1.58.1.48-.07 1.47-.6 1.68-1.18.2-.58.2-1.07.14-1.18-.06-.1-.23-.16-.48-.29-.25-.12-1.47-.72-1.7-.8-.23-.09-.39-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.54.06a6.6 6.6 0 0 1-1.95-1.21 7.3 7.3 0 0 1-1.36-1.69c-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42l-.47-.01z" />
    </svg>
  );
}

export function BagDrawer() {
  const {
    items,
    itemCount,
    subtotalCents,
    isOpen,
    closeBag,
    removeItem,
    updateQty,
    checkoutHref,
  } = useBag();
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    closeButtonRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeBag();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, closeBag]);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isOpen]);

  return (
    <div
      className={`fixed inset-0 z-[60] ${isOpen ? '' : 'pointer-events-none'}`}
      aria-hidden={!isOpen}
    >
      <button
        type="button"
        tabIndex={isOpen ? 0 : -1}
        aria-label="Cerrar bolsa"
        onClick={closeBag}
        className={`absolute inset-0 bg-ink/35 transition-opacity duration-300 ${
          isOpen ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Tu bolsa"
        className={`absolute right-0 top-0 flex h-full w-[min(420px,calc(100vw-24px))] flex-col bg-white text-ink shadow-[0_8px_40px_rgba(18,18,18,0.18)] transition-transform duration-300 ease-out motion-reduce:transition-none ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between gap-4 border-b border-surface-alt px-5 py-4">
          <div>
            <h2 className="font-[family-name:var(--font-serif)] text-2xl text-ink">
              Tu bolsa
            </h2>
            <p className="mt-0.5 text-sm text-ink/70">
              {itemCount === 0
                ? 'Aún no tienes productos'
                : itemCount === 1
                  ? '1 producto'
                  : `${itemCount} productos`}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeBag}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-surface-alt text-ink transition-colors duration-200 hover:border-primary hover:text-primary"
            aria-label="Cerrar bolsa"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {items.length === 0 ? (
            <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 text-center">
              <p className="font-[family-name:var(--font-serif)] text-xl text-ink">
                Tu bolsa está vacía
              </p>
              <p className="max-w-[260px] text-sm text-ink/70">
                Agrega tus productos favoritos y envíanos tu pedido por WhatsApp.
              </p>
            </div>
          ) : (
            <ul className="grid gap-4">
              {items.map((item) => {
                const imageSrc = isAllowedImageSource(item.image) ? item.image : null;
                const price = formatItemPrice(item);
                return (
                  <li
                    key={item.slug}
                    className="grid grid-cols-[84px_1fr] gap-3 border-b border-surface-alt pb-4 last:border-b-0 last:pb-0"
                  >
                    <a
                      href={`/productos/${item.slug}`}
                      className="relative block aspect-square overflow-hidden rounded-small bg-surface-alt"
                      onClick={closeBag}
                    >
                      {imageSrc ? (
                        <Image
                          src={imageSrc}
                          alt={item.name}
                          fill
                          sizes="84px"
                          className="object-cover"
                        />
                      ) : null}
                    </a>
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {item.brand ? (
                            <p className="truncate text-[11px] font-semibold tracking-[0.06em] text-primary">
                              {item.brand}
                            </p>
                          ) : null}
                          <a
                            href={`/productos/${item.slug}`}
                            onClick={closeBag}
                            className="mt-0.5 block text-sm font-medium leading-snug text-ink hover:text-primary"
                          >
                            {item.name}
                          </a>
                          {price ? (
                            <p className="mt-1 text-sm text-ink/80">{price}</p>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeItem(item.slug)}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink/60 transition-colors duration-200 hover:bg-surface-alt hover:text-ink"
                          aria-label={`Quitar ${item.name} de la bolsa`}
                        >
                          <TrashIcon />
                        </button>
                      </div>

                      <div className="mt-3 inline-flex items-center rounded-small border border-surface-alt">
                        <button
                          type="button"
                          onClick={() => updateQty(item.slug, item.quantity - 1)}
                          className="inline-flex h-8 w-8 items-center justify-center text-ink transition-colors duration-200 hover:bg-surface-alt"
                          aria-label={`Disminuir cantidad de ${item.name}`}
                        >
                          −
                        </button>
                        <span className="min-w-8 px-1 text-center text-sm font-medium text-ink">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQty(item.slug, item.quantity + 1)}
                          className="inline-flex h-8 w-8 items-center justify-center text-ink transition-colors duration-200 hover:bg-surface-alt"
                          aria-label={`Aumentar cantidad de ${item.name}`}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border-t border-surface-alt px-5 py-4">
          {items.length > 0 ? (
            <>
              <div className="mb-4 flex items-center justify-between gap-4">
                <span className="text-sm font-medium text-ink/80">Subtotal</span>
                <span className="font-[family-name:var(--font-serif)] text-xl text-ink">
                  {subtotalCents !== null
                    ? formatPriceCents(subtotalCents, items[0]?.currency ?? 'COP')
                    : 'A confirmar'}
                </span>
              </div>

              {checkoutHref ? (
                <a
                  href={checkoutHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
                >
                  <WhatsAppIcon className="h-5 w-5" />
                  Pedir por WhatsApp
                </a>
              ) : (
                <p className="rounded-small bg-surface-alt px-4 py-3 text-center text-sm text-ink/70">
                  El pedido por WhatsApp no está disponible en este momento.
                </p>
              )}

              <p className="mt-3 text-center text-xs text-ink/65">
                El pedido y el pago se coordinan por WhatsApp.
              </p>
            </>
          ) : (
            <button
              type="button"
              onClick={closeBag}
              className="inline-flex w-full items-center justify-center rounded-pill border border-primary px-6 py-3 text-sm font-semibold text-primary transition-colors duration-200 hover:bg-primary hover:text-white"
            >
              Seguir viendo productos
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
