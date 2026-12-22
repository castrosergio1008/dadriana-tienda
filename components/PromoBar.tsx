// Promo bar pinned above the fixed header (brand green).
//
// The header and `.home-stage__chrome` reserve the same `--promo-bar-h` token,
// so the bar and the header never overlap. The height covers the worst case (two
// lines at 320px) to keep the geometry stable with no client-side measurement.

const PROMO_BAR_TEXT = 'Coordina tu pago por WhatsApp · Envíos a toda Colombia';

export function PromoBar() {
  return (
    <div
      role="region"
      aria-label="Anuncio"
      className="fixed inset-x-0 top-0 z-[60] flex min-h-[var(--promo-bar-h)] items-center justify-center bg-primary px-4 py-1 text-center text-[13px] font-medium leading-tight tracking-[0.01em] text-white"
    >
      <span data-promo-text>{PROMO_BAR_TEXT}</span>
    </div>
  );
}
