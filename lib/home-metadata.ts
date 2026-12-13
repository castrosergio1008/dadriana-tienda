// DD-MEDIA-01 section 4.7.1: Home metadata resolver.
//
// The Home route is `force-dynamic`, so this runs per request and can resolve
// the effective media source (env default + `AppConfig.home_media_source`)
// without ever reading Postgres during the build of the static routes.

import 'server-only';

import type { Metadata } from 'next';

import { getHomeMedia } from './home-media';
import {
  openGraphWithImage,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_URL,
} from './site-metadata';

export async function generateHomeMetadata(): Promise<Metadata> {
  const { ogImage } = await getHomeMedia();
  return {
    metadataBase: new URL(SITE_URL),
    title: `${SITE_NAME} | Belleza para tu piel y tu cabello`,
    description: SITE_DESCRIPTION,
    openGraph: openGraphWithImage(ogImage),
    twitter: { card: 'summary_large_image' },
  };
}
