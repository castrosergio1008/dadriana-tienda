import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const prismaMock = vi.hoisted(() => ({
  appConfig: { findUnique: vi.fn() },
  mediaAssignment: { findMany: vi.fn() },
}));

vi.mock('../../lib/media-runtime', () => ({
  getMediaRuntime: () => ({ prisma: prismaMock }),
}));

import { loadHomeMedia } from '../../lib/home-media';
import { isAllowedImageSource } from '../../lib/media-image-source';
import { PROTOTYPE_HIGHLIGHTS } from '../../lib/prototype-highlights';

type AssignmentRow = {
  mediaId: string;
  slot: string;
  position: number;
  refKey: string | null;
  alt: string | null;
  media: {
    url: string;
    mimeType: string;
    width: number;
    height: number;
    bytes: number;
    alt: string | null;
  };
};

const MEDIA_ID = '11111111-1111-4111-8111-111111111111';

function assignmentRow(
  slot: string,
  position: number,
  overrides: Partial<AssignmentRow> = {},
): AssignmentRow {
  return {
    mediaId: MEDIA_ID,
    slot,
    position,
    refKey: null,
    alt: null,
    media: {
      url: `https://pub-example.r2.dev/media/${MEDIA_ID}/original.jpg`,
      mimeType: 'image/jpeg',
      width: 1920,
      height: 1080,
      bytes: 1000,
      alt: null,
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.unstubAllEnvs();
  prismaMock.appConfig.findUnique.mockReset();
  prismaMock.mediaAssignment.findMany.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('isAllowedImageSource', () => {
  it('accepts local paths', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    expect(isAllowedImageSource('/brand/logo.png')).toBe(true);
    expect(isAllowedImageSource('/products/crema.jpg')).toBe(true);
  });

  it('accepts absolute URLs on the configured CDN host under /media/', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    expect(
      isAllowedImageSource(`https://pub-example.r2.dev/media/${MEDIA_ID}/original.jpg`),
    ).toBe(true);
  });

  it('rejects foreign hosts, suffix spoofs and protocol-relative URLs', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', 'pub-example.r2.dev');
    expect(isAllowedImageSource('https://evil.test/media/x.jpg')).toBe(false);
    expect(
      isAllowedImageSource('https://pub-example.r2.dev.evil.test/media/x.jpg'),
    ).toBe(false);
    expect(isAllowedImageSource('//pub-example.r2.dev/media/x.jpg')).toBe(false);
    expect(isAllowedImageSource('https://pub-example.r2.dev/other/x.jpg')).toBe(false);
    expect(isAllowedImageSource('')).toBe(false);
    expect(isAllowedImageSource(null)).toBe(false);
  });

  it('rejects every remote URL when the host is not configured', () => {
    vi.stubEnv('NEXT_PUBLIC_MEDIA_CDN_HOST', '');
    expect(isAllowedImageSource('https://pub-example.r2.dev/media/x.jpg')).toBe(false);
    expect(isAllowedImageSource('/brand/logo.png')).toBe(true);
  });
});

describe('loadHomeMedia', () => {
  it('returns the identical local fallback by default', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
    expect(media.logo.url).toBe('/brand/logo.png');
    expect(media.logo.alt).toBeNull();
    expect(media.ogImage.url).toBe('/brand/og-image.png');
    expect(media.ogImage.width).toBe(1200);
    expect(media.heroes).toHaveLength(4);
    expect(media.heroes[0]?.src).toBe('/slides/hero-1.jpg');
    expect(media.heroes[0]?.mobileSrc).toBe('/slides/responsive/hero-1.jpg');
    expect(media.heroes[0]?.alt).toBe('');
    expect(media.highlights).toHaveLength(PROTOTYPE_HIGHLIGHTS.length);
    expect(media.highlights[0]?.alt).toBe(media.highlights[0]?.name);
  });

  it('lets AppConfig override the env default back to local without reading assignments', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'local' });
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
    expect(prismaMock.mediaAssignment.findMany).not.toHaveBeenCalled();
  });

  it('falls back to local when the db source is selected but empty', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue(null);
    prismaMock.mediaAssignment.findMany.mockResolvedValue([]);
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
    expect(media.heroes).toHaveLength(4);
  });

  it('falls back to local when the database read fails', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue(null);
    prismaMock.mediaAssignment.findMany.mockRejectedValue(new Error('connection refused'));
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
  });

  it('builds heroes, logo, OG and highlights from db assignments', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'db' });
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('HERO_DESKTOP', 1, { alt: 'Slide 1' }),
      assignmentRow('HERO_MOBILE', 1),
      assignmentRow('LOGO', 0, {
        media: {
          url: 'https://pub-example.r2.dev/media/logo/original.png',
          mimeType: 'image/png',
          width: 512,
          height: 512,
          bytes: 2000,
          alt: null,
        },
      }),
      assignmentRow('OG_IMAGE', 0, {
        media: {
          url: 'https://pub-example.r2.dev/media/og/original.png',
          mimeType: 'image/png',
          width: 1200,
          height: 630,
          bytes: 3000,
          alt: null,
        },
      }),
      assignmentRow('HIGHLIGHT', 1, {
        refKey: PROTOTYPE_HIGHLIGHTS[0]?.slug ?? null,
        alt: 'Primer destacado',
      }),
    ]);

    const media = await loadHomeMedia();
    expect(media.source).toBe('db');
    expect(media.heroes).toHaveLength(1);
    expect(media.heroes[0]?.id).toBe('slide-01');
    expect(media.heroes[0]?.alt).toBe('Slide 1');
    expect(media.logo.url).toBe('https://pub-example.r2.dev/media/logo/original.png');
    expect(media.ogImage.url).toBe('https://pub-example.r2.dev/media/og/original.png');
    expect(media.highlights[0]?.image).toBe(
      `https://pub-example.r2.dev/media/${MEDIA_ID}/original.jpg`,
    );
    expect(media.highlights[0]?.alt).toBe('Primer destacado');
    // Unassigned highlights keep the local image as fallback.
    expect(media.highlights[1]?.image).toBe(PROTOTYPE_HIGHLIGHTS[1]?.image);
  });

  it('degrades to local when db has assignments but no valid hero pair', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'db' });
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('HERO_DESKTOP', 1),
    ]);
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
    expect(media.heroes).toHaveLength(4);
  });

  it('degrades to local when db only has non-hero assignments', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'db' });
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('LOGO', 0),
      assignmentRow('HIGHLIGHT', 1, { refKey: PROTOTYPE_HIGHLIGHTS[0]?.slug ?? null }),
    ]);
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
  });

  it('ignores an AppConfig read failure and keeps the env source', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockRejectedValue(new Error('connection refused'));
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('HERO_DESKTOP', 1),
      assignmentRow('HERO_MOBILE', 1),
    ]);
    const media = await loadHomeMedia();
    expect(media.source).toBe('db');
    expect(media.heroes).toHaveLength(1);
  });
});
