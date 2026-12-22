import Image from 'next/image';
import type { HomeContent } from '@/lib/home-content';
import type { HomeMediaLogo } from '@/lib/home-media';

import { SocialIcon } from './SocialIcon';

type SiteFooterProps = {
  navigation: HomeContent['navigation'];
  socials: HomeContent['socials'];
  legalLinks: HomeContent['legalLinks'];
  logo: HomeMediaLogo;
};

const FOOTER_LOGO_ALT = "D'Adriana Tienda";

const CATALOG_HREFS = new Set(['/piel', '/cabello', '/marcas']);
const STORE_HREFS = new Set(['/tiendas']);

export function SiteFooter({ navigation, socials, legalLinks, logo }: SiteFooterProps) {
  const catalog = navigation.filter((item) => CATALOG_HREFS.has(item.href));
  const stores = navigation.filter((item) => STORE_HREFS.has(item.href));

  return (
    <footer data-surface="dark" className="bg-ink text-white">
      <div className="mx-auto grid w-full max-w-[var(--content-max)] gap-10 px-5 py-14 sm:grid-cols-2 md:px-6 lg:grid-cols-3 lg:px-8">
        <div>
          <div className="inline-flex rounded-card bg-white p-2">
            <Image
              src={logo.url}
              width={52}
              height={52}
              alt={logo.alt ?? FOOTER_LOGO_ALT}
              className="block"
            />
          </div>
          <p className="mt-5 max-w-xs font-[family-name:var(--font-serif)] text-xl leading-snug text-white">
            Belleza para tu piel y tu cabello
          </p>
          <div aria-hidden="true" className="mt-5 h-px w-14 bg-accent" />
          <p className="mt-5 max-w-xs text-base leading-relaxed text-white/80">
            Cuidado de la piel y el cabello, con atención cercana y profesional.
          </p>
        </div>

        <div>
          <h2 className="font-[family-name:var(--font-sans)] text-base font-semibold uppercase tracking-[0.14em] text-accent-soft">
            Catálogo
          </h2>
          <ul className="mt-5 grid gap-3">
            {catalog.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="rounded-small text-base text-white/90 transition-colors duration-200 hover:text-white hover:underline hover:decoration-accent hover:underline-offset-4"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="font-[family-name:var(--font-sans)] text-base font-semibold uppercase tracking-[0.14em] text-accent-soft">
            Tienda y contacto
          </h2>
          <ul className="mt-5 grid gap-3">
            {stores.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="rounded-small text-base text-white/90 transition-colors duration-200 hover:text-white hover:underline hover:decoration-accent hover:underline-offset-4"
                >
                  {item.label}
                </a>
              </li>
            ))}
            <li>
              <a
                href="/buscar"
                className="rounded-small text-base text-white/90 transition-colors duration-200 hover:text-white hover:underline hover:decoration-accent hover:underline-offset-4"
              >
                Buscar
              </a>
            </li>
          </ul>

          {socials.length > 0 ? (
            <div className="mt-8">
              <h3 className="font-[family-name:var(--font-sans)] text-base font-semibold uppercase tracking-[0.14em] text-accent-soft">
                Redes
              </h3>
              <ul className="mt-4 grid gap-3">
                {socials.map((item) => (
                  <li key={item.url}>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex items-center gap-2 rounded-small text-base text-white/90 transition-colors duration-200 hover:text-white hover:underline hover:decoration-accent hover:underline-offset-4"
                    >
                      <SocialIcon provider={item.label} className="h-4 w-4 text-accent-soft" />
                      {item.label}
                      <span className="sr-only"> (se abre en una pestaña nueva)</span>
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {legalLinks.length > 0 ? (
            <div className="mt-8">
              <h3 className="font-[family-name:var(--font-sans)] text-base font-semibold uppercase tracking-[0.14em] text-accent-soft">
                Legales
              </h3>
              <ul className="mt-4 grid gap-3">
                {legalLinks.map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      className="rounded-small text-base text-white/90 transition-colors duration-200 hover:text-white hover:underline hover:decoration-accent hover:underline-offset-4"
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
      <div className="border-t border-white/15">
        <div className="mx-auto flex w-full max-w-[var(--content-max)] flex-col gap-2 px-5 py-5 text-sm text-white/70 md:flex-row md:items-center md:justify-between md:px-6 lg:px-8">
          <p>© {new Date().getFullYear()} D&apos;Adriana Tienda. Todos los derechos reservados.</p>
          <p className="tracking-[0.04em] text-accent-soft/90">Belleza y cuidado personal</p>
        </div>
      </div>
    </footer>
  );
}
