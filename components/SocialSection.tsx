import type { HomeContent } from '@/lib/home-content';

import { SocialIcon } from './SocialIcon';

type SocialSectionProps = {
  socials: HomeContent['socials'];
};

type SocialProvider = HomeContent['socials'][number]['label'];
type SocialLink = HomeContent['socials'][number];

// Cosmetic label for the approved profiles. The URL stays the source of truth:
// an app_config override derives its own label from the profile slug, so a
// staging account never shows the production handle.
const APPROVED_PROFILE_LABELS: Record<SocialProvider, { slug: string; label: string }> = {
  Instagram: { slug: 'd_adriana_tienda', label: '@d_adriana_tienda' },
  Facebook: { slug: 'dadrianatienda', label: "D'Adriana Tienda" },
};

function profileLabel({ label, url }: SocialLink): string {
  let slug = '';
  try {
    slug = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
  } catch {
    return label;
  }
  if (slug.length === 0) return label;
  if (slug === APPROVED_PROFILE_LABELS[label].slug) {
    return APPROVED_PROFILE_LABELS[label].label;
  }
  return label === 'Instagram' ? `@${slug}` : slug;
}

export function SocialSection({ socials }: SocialSectionProps) {
  if (socials.length === 0) return null;

  return (
    <section aria-labelledby="social-title" className="bg-white py-16 md:py-20">
      <div className="mx-auto w-full max-w-[var(--content-max)] px-5 md:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-[1fr_1.1fr] md:items-center">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.14em] text-primary">
              Síguenos
            </p>
            <h2
              id="social-title"
              className="mt-3 font-[family-name:var(--font-serif)] text-3xl text-ink md:text-4xl"
            >
              Nuestra comunidad en redes
            </h2>
            <div aria-hidden="true" className="mt-4 h-px w-14 bg-accent" />
            <p className="mt-6 max-w-md text-base leading-relaxed text-ink/80">
              Descubre novedades y contenido de la tienda en nuestras redes sociales.
            </p>
          </div>

          <ul className="grid gap-4 sm:grid-cols-2">
            {socials.map((item) => (
              <li key={item.url}>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex h-full flex-col justify-between gap-8 rounded-card border border-surface-alt bg-surface p-6 shadow-soft transition-all duration-200 hover:-translate-y-0.5 hover:border-primary hover:shadow-[0_12px_32px_color-mix(in_oklab,var(--color-ink)_12%,transparent)]"
                >
                  <div aria-hidden="true" className="flex items-center gap-3">
                    <span className="flex h-11 w-11 flex-none items-center justify-center rounded-full bg-primary text-white">
                      <SocialIcon provider={item.label} />
                    </span>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
                        {item.label}
                      </p>
                      <p className="mt-1 font-medium text-ink">{profileLabel(item)}</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-primary">
                    Seguir en {item.label}
                    <span className="sr-only"> (se abre en una pestaña nueva)</span>
                    <svg
                      aria-hidden="true"
                      focusable="false"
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
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
