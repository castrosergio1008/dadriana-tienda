import { describe, expect, it } from 'vitest';

import {
  addBanner,
  addHero,
  buildAssignmentsPayload,
  buildHomeFormState,
  moveBanner,
  moveHero,
  removeBanner,
  removeHero,
  type HomeFormState,
} from '../../lib/admin-assignments';
import type { HomeAssignment } from '../../lib/admin-api';
import { HIGHLIGHT_SLUGS } from '../../lib/media-content';

function assignment(overrides: Partial<HomeAssignment> & { mediaId: string }): HomeAssignment {
  return {
    slot: 'HERO_DESKTOP',
    position: 1,
    refKey: null,
    alt: null,
    effectiveAlt: null,
    url: `https://pub-example.r2.dev/media/${overrides.mediaId}/original.jpg`,
    mimeType: 'image/jpeg',
    width: 1920,
    height: 1080,
    bytes: 1000,
    ...overrides,
  };
}

describe('buildHomeFormState', () => {
  it('groups desktop and mobile heroes by position and reads the singleton slots', () => {
    const state = buildHomeFormState([
      assignment({ mediaId: 'd1', slot: 'HERO_DESKTOP', position: 1, alt: 'Slide 1' }),
      assignment({ mediaId: 'm1', slot: 'HERO_MOBILE', position: 1 }),
      assignment({ mediaId: 'd2', slot: 'HERO_DESKTOP', position: 2 }),
      assignment({ mediaId: 'm2', slot: 'HERO_MOBILE', position: 2 }),
      assignment({ mediaId: 'logo', slot: 'LOGO', position: 0, alt: 'Logo' }),
      assignment({ mediaId: 'og', slot: 'OG_IMAGE', position: 0 }),
    ]);

    expect(state.heroes).toHaveLength(2);
    expect(state.heroes[0]).toEqual({
      position: 1,
      desktopMediaId: 'd1',
      mobileMediaId: 'm1',
      alt: 'Slide 1',
    });
    expect(state.heroes[1]?.position).toBe(2);
    expect(state.logo).toEqual({ mediaId: 'logo', alt: 'Logo' });
    expect(state.ogImage).toEqual({ mediaId: 'og', alt: '' });
    expect(state.highlights).toHaveLength(HIGHLIGHT_SLUGS.length);
    expect(state.highlights.every((item) => item.mediaId === null)).toBe(true);
  });

  it('maps the six highlight refKeys to their assignments', () => {
    const slug = HIGHLIGHT_SLUGS[0] ?? '';
    const state = buildHomeFormState([
      assignment({ mediaId: 'h1', slot: 'HIGHLIGHT', position: 1, refKey: slug, alt: 'Destacado' }),
    ]);
    expect(state.highlights[0]).toEqual({ refKey: slug, mediaId: 'h1', alt: 'Destacado' });
  });
});

describe('buildAssignmentsPayload', () => {
  it('drops an empty hero and emits paired heroes with normalized positions', () => {
    const state: HomeFormState = {
      heroes: [
        { position: 1, desktopMediaId: 'd1', mobileMediaId: 'm1', alt: 'Uno' },
        { position: 2, desktopMediaId: null, mobileMediaId: null, alt: '' },
      ],
      banners: [],
      logo: { mediaId: null, alt: '' },
      ogImage: { mediaId: null, alt: '' },
      highlights: HIGHLIGHT_SLUGS.map((refKey) => ({ refKey, mediaId: null, alt: '' })),
    };
    const result = buildAssignmentsPayload(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assignments).toEqual([
      { mediaId: 'd1', slot: 'HERO_DESKTOP', position: 1, refKey: null, alt: 'Uno' },
      { mediaId: 'm1', slot: 'HERO_MOBILE', position: 1, refKey: null, alt: 'Uno' },
    ]);
  });

  it('rejects a hero with only one side', () => {
    const state: HomeFormState = {
      heroes: [{ position: 1, desktopMediaId: 'd1', mobileMediaId: null, alt: '' }],
      banners: [],
      logo: { mediaId: null, alt: '' },
      ogImage: { mediaId: null, alt: '' },
      highlights: [],
    };
    const result = buildAssignmentsPayload(state);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain('diapositiva 1');
  });

  it('emits logo, OG and the six highlights with positions 1-6', () => {
    const state: HomeFormState = {
      heroes: [],
      banners: [],
      logo: { mediaId: 'logo', alt: '' },
      ogImage: { mediaId: 'og', alt: 'OG' },
      highlights: HIGHLIGHT_SLUGS.map((refKey, index) => ({
        refKey,
        mediaId: `h${index}`,
        alt: '',
      })),
    };
    const result = buildAssignmentsPayload(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assignments).toContainEqual({
      mediaId: 'logo',
      slot: 'LOGO',
      position: 0,
      refKey: null,
      alt: null,
    });
    expect(result.assignments).toContainEqual({
      mediaId: 'og',
      slot: 'OG_IMAGE',
      position: 0,
      refKey: null,
      alt: 'OG',
    });
    expect(result.assignments.filter((item) => item.slot === 'HIGHLIGHT')).toHaveLength(
      HIGHLIGHT_SLUGS.length,
    );
    expect(
      result.assignments
        .filter((item) => item.slot === 'HIGHLIGHT')
        .map((item) => item.position),
    ).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('hero ordering', () => {
  const base: HomeFormState = {
    heroes: [
      { position: 1, desktopMediaId: 'd1', mobileMediaId: 'm1', alt: '' },
      { position: 2, desktopMediaId: 'd2', mobileMediaId: 'm2', alt: '' },
      { position: 3, desktopMediaId: 'd3', mobileMediaId: 'm3', alt: '' },
    ],
    banners: [],
    logo: { mediaId: null, alt: '' },
    ogImage: { mediaId: null, alt: '' },
    highlights: [],
  };

  it('moves a hero down and reindexes positions from 1', () => {
    const moved = moveHero(base.heroes, 0, 1);
    expect(moved.map((hero) => hero.desktopMediaId)).toEqual(['d2', 'd1', 'd3']);
    expect(moved.map((hero) => hero.position)).toEqual([1, 2, 3]);
  });

  it('ignores moves outside the list', () => {
    expect(moveHero(base.heroes, 0, -1).map((hero) => hero.desktopMediaId)).toEqual([
      'd1',
      'd2',
      'd3',
    ]);
    expect(moveHero(base.heroes, 2, 1).map((hero) => hero.desktopMediaId)).toEqual([
      'd1',
      'd2',
      'd3',
    ]);
  });

  it('adds and removes heroes with stable positions', () => {
    const added = addHero(base.heroes);
    expect(added).toHaveLength(4);
    expect(added[3]?.position).toBe(4);
    expect(added[3]?.desktopMediaId).toBeNull();

    const removed = removeHero(added, 0);
    expect(removed.map((hero) => hero.desktopMediaId)).toEqual(['d2', 'd3', null]);
    expect(removed.map((hero) => hero.position)).toEqual([1, 2, 3]);
  });
});

describe('editorial banners', () => {
  it('maps EDITORIAL_BANNER assignments sorted by position and normalizes 1..N', () => {
    const state = buildHomeFormState([
      assignment({ mediaId: 'b2', slot: 'EDITORIAL_BANNER', position: 2, alt: 'Dos' }),
      assignment({
        mediaId: 'b1',
        slot: 'EDITORIAL_BANNER',
        position: 1,
        refKey: 'banner-2026',
      }),
    ]);
    expect(state.banners).toEqual([
      { position: 1, mediaId: 'b1', refKey: 'banner-2026', alt: '' },
      { position: 2, mediaId: 'b2', refKey: '', alt: 'Dos' },
    ]);
  });

  it('emits banners with slot, position, refKey and alt', () => {
    const state: HomeFormState = {
      heroes: [],
      banners: [
        { position: 1, mediaId: 'b1', refKey: 'banner-2026', alt: 'Uno' },
        { position: 2, mediaId: null, refKey: '', alt: '' },
      ],
      logo: { mediaId: null, alt: '' },
      ogImage: { mediaId: null, alt: '' },
      highlights: [],
    };
    const result = buildAssignmentsPayload(state);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.assignments).toContainEqual({
      mediaId: 'b1',
      slot: 'EDITORIAL_BANNER',
      position: 1,
      refKey: 'banner-2026',
      alt: 'Uno',
    });
    expect(result.assignments.filter((item) => item.slot === 'EDITORIAL_BANNER')).toHaveLength(1);
  });

  it('adds, moves and removes banners with stable positions', () => {
    const added = addBanner([
      { position: 1, mediaId: 'b1', refKey: '', alt: '' },
    ]);
    expect(added).toHaveLength(2);
    expect(added[1]?.position).toBe(2);
    expect(added[1]?.mediaId).toBeNull();

    const moved = moveBanner(added, 0, 1);
    expect(moved.map((banner) => banner.mediaId)).toEqual([null, 'b1']);
    expect(moved.map((banner) => banner.position)).toEqual([1, 2]);

    const removed = removeBanner(moved, 0);
    expect(removed.map((banner) => banner.mediaId)).toEqual(['b1']);
    expect(removed.map((banner) => banner.position)).toEqual([1]);
  });
});
