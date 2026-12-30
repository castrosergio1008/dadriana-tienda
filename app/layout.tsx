import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { SkipLink } from '@/components/SkipLink';
import { getLocalHomeMedia } from '@/lib/home-media';
import {
  openGraphWithImage,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from '@/lib/site-metadata';
import './globals.css';

// DD-HOME-31: Marcellus (headings, 400 only) + Jost (text/UI, variable 100-900).
// Local woff2 assets avoid build-time requests to Google Fonts (Vercel build failure
// in next/font Google loader). next/font/local still self-hosts with hashed URLs and
// defines the same theme variables.
const jost = localFont({
  src: './fonts/jost-latin.woff2',
  weight: '100 900',
  display: 'swap',
  variable: '--font-sans',
});

const marcellus = localFont({
  src: './fonts/marcellus-latin-400.woff2',
  weight: '400',
  display: 'swap',
  variable: '--font-serif',
});

/**
 * DD-MEDIA-01 section 4.6.2 (RF-M11): the OG image comes from the active media
 * source. In `db` mode the assignment URL is already absolute (scrapers read it
 * outside next/image); in `local` mode the approved relative path is kept.
 *
 * The root layout only renders the static local default: it runs for every
 * route, including the static ones and the build, so it must never read
 * Postgres. The Home page (`app/page.tsx`) is `force-dynamic` and overrides the
 * image with the effective source (env default + `AppConfig` override).
 */
// DD-CAT-02 section 4.5.4: one switch controls the pre-launch indexability of
// the whole storefront. The PDP repeats it in its own metadata so a product
// sheet is never indexed while the site is in the `noindex` window.
const STORE_INDEXABLE = process.env.STORE_INDEXABLE === 'true';

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: new URL(SITE_URL),
    title: `${SITE_NAME} | Belleza para tu piel y tu cabello`,
    description: SITE_DESCRIPTION,
    openGraph: openGraphWithImage(getLocalHomeMedia().ogImage),
    twitter: { card: 'summary_large_image' },
    robots: STORE_INDEXABLE ? { index: true, follow: true } : { index: false, follow: false },
  };
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${jost.variable} ${marcellus.variable}`}>
      <body>
        <SkipLink />
        {children}
      </body>
    </html>
  );
}
