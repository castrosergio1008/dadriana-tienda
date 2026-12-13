import { describe, expect, it } from 'vitest';

import type { HomeMediaOgImage } from '../../lib/home-media';
import {
  BASE_OPEN_GRAPH,
  openGraphWithImage,
  SITE_DESCRIPTION,
  SITE_NAME,
  toOpenGraphImage,
  type OpenGraphImageMetadata,
} from '../../lib/site-metadata';

const ogImage: HomeMediaOgImage = {
  url: 'https://pub-example.r2.dev/media/11111111-1111-4111-8111-111111111111/original.png',
  alt: 'Composición tipográfica de D\'Adriana Tienda',
  width: 1200,
  height: 630,
};

describe('site metadata', () => {
  it('keeps the approved base Open Graph contract', () => {
    expect(BASE_OPEN_GRAPH).toMatchObject({
      title: `${SITE_NAME} | Belleza para tu piel y tu cabello`,
      description: SITE_DESCRIPTION,
      siteName: SITE_NAME,
      locale: 'es_CO',
      type: 'website',
    });
  });

  it('maps the resolved OG image without losing dimensions or alt', () => {
    expect(toOpenGraphImage(ogImage)).toEqual({
      url: ogImage.url,
      width: 1200,
      height: 630,
      alt: ogImage.alt,
    } satisfies OpenGraphImageMetadata);
  });

  it('overrides only the image and preserves every base field', () => {
    const result = openGraphWithImage(ogImage);
    expect(result).toMatchObject({
      ...BASE_OPEN_GRAPH,
      images: [toOpenGraphImage(ogImage)],
    });
    expect(result.images).toHaveLength(1);
  });
});
