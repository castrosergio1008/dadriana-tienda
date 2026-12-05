const BRANDS = [
  "L'Oréal Paris",
  'Garnier',
  'La Roche-Posay',
  'CeraVe',
] as const;

export function BrandStrip() {
  return (
    <section aria-labelledby="brands-title" className="bg-white py-14 md:py-16">
      <div className="mx-auto w-full max-w-[var(--content-max)] px-5 md:px-6 lg:px-8">
        <div className="text-center">
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">
            Marcas
          </p>
          <h2
            id="brands-title"
            className="mt-3 font-[family-name:var(--font-playfair)] text-3xl text-ink md:text-4xl"
          >
            Las marcas que acompañan tu belleza
          </h2>
          <div aria-hidden="true" className="mx-auto mt-4 h-px w-14 bg-accent" />
        </div>

        <ul className="mt-10 grid grid-cols-2 gap-4 md:grid-cols-4">
          {BRANDS.map((brand) => (
            <li key={brand}>
              <div className="flex min-h-[88px] items-center justify-center rounded-card border border-surface-alt bg-surface px-6 py-5 text-center">
                <span className="font-[family-name:var(--font-playfair)] text-lg font-medium text-ink/85 md:text-xl">
                  {brand}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
