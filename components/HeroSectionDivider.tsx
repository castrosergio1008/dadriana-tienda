/**
 * Decorative separator between the hero copy and the highlights section.
 * Server-only: the light effect is pure CSS (`group-hover`), so no client
 * boundary, JavaScript or animation library is needed. The global
 * `prefers-reduced-motion` block in globals.css disables its transitions.
 */
export function HeroSectionDivider() {
  return (
    <div
      aria-hidden="true"
      className="group mx-auto w-full max-w-[var(--content-max)] px-5 py-6 md:px-6 lg:px-8"
    >
      <div className="relative h-px w-full bg-gradient-to-r from-transparent via-accent/40 to-transparent transition-shadow duration-300 group-hover:shadow-[0_0_14px_2px_rgba(198,160,80,0.45)]">
        <span className="absolute inset-0 bg-gradient-to-r from-transparent via-accent-soft to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      </div>
    </div>
  );
}
