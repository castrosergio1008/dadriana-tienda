// DD-MEDIA-01 section 4.6.2: shared storefront metadata.
//
// The root layout keeps the base Open Graph contract for every route. The Home
// page resolves the effective media source at request time and overrides the
// image. Keeping the OG object construction in a pure module makes that
// contract unit-testable without importing the whole page tree.

import type { Metadata } from 'next';

import type { HomeMediaOgImage } from './home-media';

export const SITE_NAME = "D'Adriana Tienda";

export const SITE_DESCRIPTION =
  "Cuidado para la piel y el cabello, atención por WhatsApp y tiendas físicas en D'Adriana Tienda.";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const BASE_OPEN_GRAPH: Metadata['openGraph'] = {
  title: `${SITE_NAME} | Belleza para tu piel y tu cabello`,
  description: SITE_DESCRIPTION,
  siteName: SITE_NAME,
  locale: 'es_CO',
  type: 'website',
};

export type OpenGraphImageMetadata = {
  url: string;
  width: number;
  height: number;
  alt: string;
};

/** Maps the resolved Home OG image to the Next.js Open Graph shape. */
export function toOpenGraphImage(image: HomeMediaOgImage): OpenGraphImageMetadata {
  return {
    url: image.url,
    width: image.width,
    height: image.height,
    alt: image.alt,
  };
}

/** Base Open Graph fields plus one image. */
export function openGraphWithImage(
  image: HomeMediaOgImage,
): NonNullable<Metadata['openGraph']> {
  return {
    ...BASE_OPEN_GRAPH,
    images: [toOpenGraphImage(image)],
  };
}
