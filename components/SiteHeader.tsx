import Image from 'next/image';
import type { HomeContent } from '@/lib/home-content';
import type { HomeMediaLogo } from '@/lib/home-media';
import { BagIconButton } from './BagIconButton';
import { HeaderSearch } from './HeaderSearch';
import { HeaderShell } from './HeaderShell';
import { WhatsAppCta } from './WhatsAppCta';

type SiteHeaderProps = {
  navigation: HomeContent['navigation'];
  whatsappUrl: string | null;
  logo: HomeMediaLogo;
};

const HEADER_LOGO_ALT = "D'Adriana Tienda, ir al inicio";

function BrandMark({ logo }: { logo: HomeMediaLogo }) {
  return (
    <Image
      src={logo.url}
      width={48}
      height={48}
      alt={logo.alt ?? HEADER_LOGO_ALT}
      priority
      className="block transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6 group-active:scale-95"
    />
  );
}

export function SiteHeader({ navigation, whatsappUrl, logo }: SiteHeaderProps) {
  return (
    <HeaderShell>
      <div className="relative mx-auto flex w-full max-w-[var(--content-max)] items-center gap-3 px-5 py-3 md:px-6 lg:px-8">
        <a
          href="/"
          className="group order-2 flex shrink-0 items-center gap-3 rounded-small md:order-1"
          aria-label={logo.alt ?? HEADER_LOGO_ALT}
        >
          <BrandMark logo={logo} />
          <span className="hidden whitespace-nowrap font-[family-name:var(--font-serif)] text-xl leading-none tracking-[0.01em] text-ink sm:block">
            D&apos;Adriana
          </span>
        </a>

        <nav aria-label="Principal" className="order-1 min-w-0 md:order-2 md:flex md:flex-1 md:justify-center">
          <ul className="hidden items-center gap-7 md:flex">
            {navigation.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  className="rounded-small text-[15px] font-medium tracking-[0.02em] text-ink transition-colors duration-200 hover:text-primary hover:underline hover:decoration-accent hover:decoration-1 hover:underline-offset-8"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>

          <details className="md:hidden">
            <summary className="flex h-11 w-11 cursor-pointer list-none items-center justify-center p-0 text-ink">
              <svg
                aria-hidden="true"
                focusable="false"
                viewBox="0 0 59.5 28.27"
                className="h-[22px] w-[22px]"
                fill="currentColor"
              >
                <rect x="0.5" y="0.5" width="58.5" height="6.8" rx="3.4" />
                <rect x="0.5" y="10.72" width="58.5" height="6.8" rx="3.4" />
                <rect x="0.5" y="20.95" width="58.5" height="6.8" rx="3.4" />
              </svg>
              <span className="sr-only">Menú</span>
            </summary>
            <ul
              data-surface="light"
              className="absolute left-5 top-full z-20 mt-2 grid w-[min(300px,calc(100vw_-_40px))] gap-1 rounded-card border border-surface-alt bg-white p-4 text-ink shadow-soft"
            >
              {navigation.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className="block rounded-small px-3 py-2.5 text-base font-medium text-ink transition-colors duration-200 hover:bg-surface-alt hover:text-primary"
                  >
                    {item.label}
                  </a>
                </li>
              ))}

            </ul>
          </details>
        </nav>

        {/* Static wrapper: the search panel must anchor to the header container. */}
        <div className="order-3 ml-auto flex min-w-0 items-center justify-end gap-1 md:ml-0 md:flex-1">
          <HeaderSearch />
          <BagIconButton />
          <span className="hidden md:inline-flex">
            <WhatsAppCta href={whatsappUrl} label="WhatsApp" variant="header" />
          </span>
        </div>
      </div>
    </HeaderShell>
  );
}
