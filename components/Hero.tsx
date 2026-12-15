import type { HomeContent } from '@/lib/home-content';

type HeroCopyProps = {
  hero: HomeContent['hero'];
  tone?: 'on-dark' | 'on-light';
};

/**
 * Server-only copy slot rendered inside HomeStage. There is exactly one h1
 * and one approved CTA on every slide; no data is read here beyond the
 * already-approved copy passed by the RSC page. On desktop the copy splits
 * into two columns: story on the left, calls to action on the right.
 */
export function HeroCopy({ hero, tone = 'on-dark' }: HeroCopyProps) {
  const onLight = tone === 'on-light';

  return (
    <div
      className={`flex flex-col gap-8 md:flex-row md:items-center md:justify-between md:gap-12 ${
        onLight ? 'text-ink' : 'text-white'
      }`}
    >
      <div className="min-w-0 md:max-w-3xl">
        <p
          className={`text-[13px] font-medium uppercase tracking-[0.22em] ${
            onLight ? 'text-primary' : 'text-white/90'
          }`}
        >
          Belleza y cuidado personal
        </p>
        <div
          aria-hidden="true"
          className={`mt-5 h-px w-14 ${onLight ? 'bg-accent' : 'bg-accent-soft'}`}
        />
        <h1
          id="hero-title"
          className={`mt-6 font-[family-name:var(--font-serif)] text-[2.25rem] leading-[1.08] tracking-[-0.01em] ${
            onLight ? 'text-ink' : 'text-white'
          } md:text-[3.25rem] lg:text-[3.5rem]`}
        >
          {hero.headline}
        </h1>
        {hero.body ? (
          <p
            className={`mt-6 max-w-xl text-base leading-[1.75] md:text-lg ${
              onLight ? 'text-ink/75' : 'text-white'
            }`}
          >
            {hero.body}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-col items-start gap-5 md:items-end">
        <a
          href={hero.primaryCta.href}
          className="inline-flex rounded-pill bg-primary px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.08em] text-white shadow-soft transition-colors duration-200 hover:bg-primary-hover"
        >
          {hero.primaryCta.label}
        </a>
        <a
          href="/tiendas"
          className={`inline-flex items-center gap-2 text-sm font-medium underline decoration-accent/60 underline-offset-4 transition-colors duration-200 ${
            onLight ? 'text-ink hover:text-primary' : 'text-white hover:text-accent-soft'
          }`}
        >
          Conoce nuestras tiendas
        </a>
      </div>
    </div>
  );
}
