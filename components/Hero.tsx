import type { HomeContent } from '@/lib/home-content';

type HeroCopyProps = {
  hero: HomeContent['hero'];
  tone?: 'on-dark' | 'on-light';
};

/**
 * Server-only copy slot rendered inside HomeStage. There is exactly one h1
 * and one approved CTA on every slide; no data is read here beyond the
 * already-approved copy passed by the RSC page. The eyebrow label and the
 * primary CTA share a full-width row on sm+ so the button reaches the right
 * edge of the available content, while the headline keeps its narrower
 * `md:max-w-3xl` measure.
 */
export function HeroCopy({ hero, tone = 'on-dark' }: HeroCopyProps) {
  const onLight = tone === 'on-light';

  return (
    <div className={onLight ? 'text-ink' : 'text-white'}>
      <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:text-left">
        <p
          className={`text-[13px] font-medium uppercase tracking-[0.22em] ${
            onLight ? 'text-primary' : 'text-white/90'
          }`}
        >
          Belleza y cuidado personal
        </p>
        <a
          href={hero.primaryCta.href}
          className="inline-flex shrink-0 self-center rounded-pill bg-primary px-8 py-3.5 text-sm font-semibold uppercase tracking-[0.08em] text-white shadow-soft transition-colors duration-200 hover:bg-primary-hover sm:self-auto"
        >
          {hero.primaryCta.label}
        </a>
      </div>
      <div className="min-w-0 text-center md:mx-auto md:max-w-3xl">
        <div
          aria-hidden="true"
          className={`mx-auto mt-5 h-px w-14 ${onLight ? 'bg-accent' : 'bg-accent-soft'}`}
        />
        <h1
          id="hero-title"
          className={`mt-6 font-[family-name:var(--font-serif)] text-[2.25rem] leading-[1.08] tracking-[-0.01em] ${
            onLight ? 'text-ink' : 'text-white'
          } md:text-[3.25rem] lg:text-[3.5rem]`}
        >
          {hero.headline}
        </h1>
      </div>
    </div>
  );
}
