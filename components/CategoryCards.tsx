import type { HomeContent } from '@/lib/home-content';

type CategoryCardsProps = {
  navigation: HomeContent['navigation'];
};

const CATEGORY_HREFS = new Set(['/piel', '/cabello', '/marcas']);

const CATEGORY_COPY: Record<string, { title: string; description: string }> = {
  '/piel': {
    title: 'Cuidado facial',
    description: 'Productos para el cuidado de tu piel.',
  },
  '/cabello': {
    title: 'Cuidado capilar',
    description: 'Productos para el cuidado de tu cabello.',
  },
  '/marcas': {
    title: 'Marcas',
    description: 'Encuentra tus marcas favoritas.',
  },
};

export function CategoryCards({ navigation }: CategoryCardsProps) {
  const categories = navigation.filter((item) => CATEGORY_HREFS.has(item.href));

  if (categories.length === 0) return null;

  return (
    <section aria-labelledby="categories-title" className="bg-white py-16 md:py-20">
      <div className="mx-auto w-full max-w-[var(--content-max)] px-5 md:px-6 lg:px-8">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">
          Categorías
        </p>
        <h2 id="categories-title" className="mt-3 text-3xl text-ink md:text-4xl">
          Explora por categoría
        </h2>
        <div aria-hidden="true" className="mt-4 h-px w-14 bg-accent" />

        <ul className="mt-10 grid gap-6 md:grid-cols-3">
          {categories.map((item) => {
            const copy = CATEGORY_COPY[item.href];
            const title = copy?.title ?? item.label;
            const description = copy?.description;

            return (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="group flex h-full flex-col justify-between gap-10 rounded-card border border-surface-alt bg-surface p-7 shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-primary hover:shadow-[0_12px_32px_rgba(18,63,51,0.12)]"
                >
                  <div>
                    <div
                      aria-hidden="true"
                      className="mb-5 h-px w-10 bg-accent"
                    />
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
                      {item.label}
                    </p>
                    <h3 className="mt-3 font-[family-name:var(--font-playfair)] text-2xl font-semibold text-ink">
                      {title}
                    </h3>
                    {description ? (
                      <p className="mt-3 text-sm leading-relaxed text-ink/75">
                        {description}
                      </p>
                    ) : null}
                  </div>
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
                    Ver categoría
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M5 12h14" />
                      <path d="m12 5 7 7-7 7" />
                    </svg>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
