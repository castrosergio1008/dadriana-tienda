/**
 * Visual "add to bag" CTA shared by product cards and the PDP.
 * Decorative for now (no cart behavior) — keep markup consistent across surfaces.
 */
export function AddToBagButton() {
  return (
    <button
      type="button"
      className="relative z-10 mt-auto inline-flex w-full items-center justify-center gap-2 rounded-small border border-primary bg-primary px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:border-accent hover:bg-accent hover:text-ink focus-visible:border-accent focus-visible:bg-accent focus-visible:text-ink"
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
      Agregar a mi bolsa
    </button>
  );
}
