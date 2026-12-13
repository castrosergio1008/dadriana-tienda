import { afterEach, describe, expect, it, vi } from 'vitest';

import nextImageLoader, {
  DEFAULT_IMAGE_QUALITY,
  type MediaDeliveryEnv,
  readMediaDeliveryEnv,
  resolveMediaImageUrl,
} from '../../lib/next-image-loader';

const HOST = 'pub-example.r2.dev';
const MEDIA_PATH = '/media/123e4567-e89b-12d3-a456-426614174000/original.jpg';
const MEDIA_URL = `https://${HOST}${MEDIA_PATH}`;

function env(overrides: Partial<MediaDeliveryEnv> = {}): MediaDeliveryEnv {
  return {
    mediaHost: HOST,
    deliveryMode: 'origin',
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('readMediaDeliveryEnv', () => {
  it('defaults to origin delivery and an empty host', () => {
    expect(readMediaDeliveryEnv({})).toEqual({
      mediaHost: '',
      deliveryMode: 'origin',
    });
  });

  it('only treats the exact resized value as resized', () => {
    expect(
      readMediaDeliveryEnv({
        NEXT_PUBLIC_MEDIA_CDN_HOST: HOST,
        MEDIA_DELIVERY_MODE: 'resized',
      }).deliveryMode,
    ).toBe('resized');
    expect(
      readMediaDeliveryEnv({
        NEXT_PUBLIC_MEDIA_CDN_HOST: HOST,
        MEDIA_DELIVERY_MODE: 'RESIZED',
      }).deliveryMode,
    ).toBe('origin');
  });
});

describe('resolveMediaImageUrl', () => {
  it('keeps local paths on the Next.js optimizer', () => {
    expect(resolveMediaImageUrl('/slides/hero-1.jpg', 640, 75, env())).toBe(
      '/_next/image?url=%2Fslides%2Fhero-1.jpg&w=640&q=75',
    );
  });

  it('uses quality 75 when the caller omits it', () => {
    expect(resolveMediaImageUrl('/brand/logo.png', 128, undefined, env())).toBe(
      `/_next/image?url=%2Fbrand%2Flogo.png&w=128&q=${DEFAULT_IMAGE_QUALITY}`,
    );
  });

  it('sends an allowed CDN URL to the Next.js optimizer in origin mode', () => {
    expect(resolveMediaImageUrl(MEDIA_URL, 640, 75, env())).toBe(
      `/_next/image?url=${encodeURIComponent(MEDIA_URL)}&w=640&q=75`,
    );
  });

  it('builds the Cloudflare Image Resizing URL in resized mode', () => {
    expect(
      resolveMediaImageUrl(MEDIA_URL, 640, 75, env({ deliveryMode: 'resized' })),
    ).toBe(
      `https://${HOST}/cdn-cgi/image/width=640,quality=75,format=auto,onerror=redirect${MEDIA_PATH}`,
    );
  });

  it.each([
    ['foreign host', 'https://evil.example.com/media/abc/original.jpg'],
    ['suffix of the allowed host', `https://${HOST}.evil.example.com${MEDIA_PATH}`],
    ['prefix of the allowed host', 'https://evil-example.r2.dev/media/abc/original.jpg'],
    ['port mismatch', `https://${HOST}:8443${MEDIA_PATH}`],
    ['plain http origin', `http://${HOST}${MEDIA_PATH}`],
    ['userinfo obfuscation', `https://${HOST}@evil.example.com${MEDIA_PATH}`],
    ['wrong path prefix', `https://${HOST}/other${MEDIA_PATH}`],
    ['root path', `https://${HOST}/`],
    ['protocol-relative URL', `//${HOST}${MEDIA_PATH}`],
    ['relative URL', 'media/abc/original.jpg'],
  ])('rejects %s', (_label, src) => {
    expect(resolveMediaImageUrl(src, 640, 75, env())).toBeNull();
  });

  // L4: the CDN branch must accept only the canonical object key, matched against
  // the raw (still percent-encoded) URL.pathname.
  it.each([
    ['encoded path traversal', `https://${HOST}/media/..%2f..%2fsecret`],
    [
      'encoded separator in the key',
      `https://${HOST}/media/123e4567-e89b-12d3-a456-426614174000/..%2foriginal.jpg`,
    ],
    [
      'percent-encoded extension',
      `https://${HOST}/media/123e4567-e89b-12d3-a456-426614174000/original%2Ejpg`,
    ],
    [
      'non-canonical object name',
      `https://${HOST}/media/123e4567-e89b-12d3-a456-426614174000/photo.jpg`,
    ],
    ['missing uuid segment', `https://${HOST}/media/original.jpg`],
    [
      'malformed uuid',
      `https://${HOST}/media/------------------------------------/original.jpg`,
    ],
    [
      'unsupported extension',
      `https://${HOST}/media/123e4567-e89b-12d3-a456-426614174000/original.gif`,
    ],
    [
      'extra path segment',
      `https://${HOST}/media/123e4567-e89b-12d3-a456-426614174000/original.jpg/x`,
    ],
  ])('rejects a non-canonical CDN path (%s)', (_label, src) => {
    expect(resolveMediaImageUrl(src, 640, 75, env())).toBeNull();
    expect(
      resolveMediaImageUrl(src, 640, 75, env({ deliveryMode: 'resized' })),
    ).toBeNull();
  });

  it('rejects an absolute URL when no media host is configured', () => {
    expect(resolveMediaImageUrl(MEDIA_URL, 640, 75, env({ mediaHost: '' }))).toBeNull();
  });

  it.each([
    ['a scheme', `https://${HOST}`],
    ['a path', `${HOST}/cdn`],
    ['a port', `${HOST}:8443`],
    ['userinfo', `https://user@${HOST}`],
    ['a query', `${HOST}?x=1`],
    ['a wildcard', '*'],
  ])('rejects a configured host with %s', (_label, mediaHost) => {
    expect(resolveMediaImageUrl(MEDIA_URL, 640, 75, env({ mediaHost }))).toBeNull();
  });

  it('rejects an empty or non-string source', () => {
    expect(resolveMediaImageUrl('', 640, 75, env())).toBeNull();
  });
});

describe('default loader', () => {
  it('reads process.env at call time', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', HOST);
    vi.stubEnv('MEDIA_DELIVERY_MODE', 'origin');

    expect(nextImageLoader({ src: '/slides/hero-1.jpg', width: 320 })).toBe(
      '/_next/image?url=%2Fslides%2Fhero-1.jpg&w=320&q=75',
    );
  });

  it('emits an empty src for a rejected source instead of a foreign URL', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', HOST);
    vi.stubEnv('MEDIA_DELIVERY_MODE', 'origin');

    expect(
      nextImageLoader({ src: 'https://evil.example.com/x.jpg', width: 320 }),
    ).toBe('');
  });
});
