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

function bannerRow(
  position: number,
  overrides: Partial<AssignmentRow> = {},
): AssignmentRow {
  return assignmentRow('EDITORIAL_BANNER', position, overrides);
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

describe('HomeMedia banners', () => {
  it('keeps the local composition without banners', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const media = await loadHomeMedia();
    expect(media.source).toBe('local');
    expect(media.banners).toEqual([]);
  });

  it('builds ordered banners from the db assignments', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'db' });
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('HERO_DESKTOP', 1, { alt: 'Slide 1' }),
      assignmentRow('HERO_MOBILE', 1),
      bannerRow(2, { refKey: 'campana-2', alt: 'Banner dos' }),
      bannerRow(1, {
        refKey: 'campana-1',
        media: {
          url: 'https://pub-example.r2.dev/media/banner-1/original.jpg',
          mimeType: 'image/jpeg',
          width: 1200,
          height: 900,
          bytes: 800,
          alt: 'Banner uno heredado del medio',
        },
      }),
    ]);

    const media = await loadHomeMedia();
    expect(media.source).toBe('db');
    expect(media.banners.map((banner) => banner.position)).toEqual([1, 2]);
    expect(media.banners[0]).toMatchObject({
      id: 'banner-01',
      position: 1,
      refKey: 'campana-1',
      src: 'https://pub-example.r2.dev/media/banner-1/original.jpg',
      alt: 'Banner uno heredado del medio',
      width: 1200,
      height: 900,
    });
    expect(media.banners[1]).toMatchObject({
      id: 'banner-02',
      position: 2,
      refKey: 'campana-2',
      alt: 'Banner dos',
    });
  });

  it('uses an empty alt when neither the assignment nor the media defines one', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost:5432/test');
    vi.stubEnv('HOME_MEDIA_SOURCE', 'db');
    prismaMock.appConfig.findUnique.mockResolvedValue({ value: 'db' });
    prismaMock.mediaAssignment.findMany.mockResolvedValue([
      assignmentRow('HERO_DESKTOP', 1),
      assignmentRow('HERO_MOBILE', 1),
      bannerRow(1),
    ]);

    const media = await loadHomeMedia();
    expect(media.banners).toHaveLength(1);
    expect(media.banners[0]?.alt).toBe('');
  });
});
