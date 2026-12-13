// DD-MEDIA-01 section 4.6.2: pure form state for `/admin/home`.
//
// The client component owns inputs and buttons; this module owns the rules so
// they can be unit-tested without React: hero pairing, positions, the six static
// highlight slugs and the payload sent to `PUT /api/v1/home/assignments`.

import { HIGHLIGHT_SLUGS, type MediaSlotValue } from './media-content';
import type { HomeAssignment } from './admin-api';

export type HeroFormEntry = {
  position: number;
  desktopMediaId: string | null;
  mobileMediaId: string | null;
  alt: string;
};

export type HighlightFormEntry = {
  refKey: string;
  mediaId: string | null;
  alt: string;
};

export type BannerFormEntry = {
  position: number;
  mediaId: string | null;
  refKey: string;
  alt: string;
};

export type HomeFormState = {
  heroes: HeroFormEntry[];
  banners: BannerFormEntry[];
  logo: { mediaId: string | null; alt: string };
  ogImage: { mediaId: string | null; alt: string };
  highlights: HighlightFormEntry[];
};

export type AssignmentPayload = {
  mediaId: string;
  slot: MediaSlotValue;
  position: number;
  refKey: string | null;
  alt: string | null;
};

export type BuildResult =
  | { ok: true; assignments: AssignmentPayload[] }
  | { ok: false; error: string };

export function normalizeAlt(value: string | null | undefined): string {
  return value?.trim() ?? '';
}

function toNullAlt(value: string): string | null {
  return value.trim().length > 0 ? value.trim() : null;
}

function toNullRefKey(value: string): string | null {
  return value.trim().length > 0 ? value.trim() : null;
}

function altFrom(assignment: HomeAssignment | undefined): string {
  return normalizeAlt(assignment?.alt ?? assignment?.effectiveAlt ?? '');
}

/** Maps the API assignments to the editable form state. */
export function buildHomeFormState(
  assignments: readonly HomeAssignment[],
): HomeFormState {
  const heroesByPosition = new Map<
    number,
    { desktop?: HomeAssignment; mobile?: HomeAssignment }
  >();
  for (const assignment of assignments) {
    if (assignment.slot !== 'HERO_DESKTOP' && assignment.slot !== 'HERO_MOBILE') continue;
    const entry = heroesByPosition.get(assignment.position) ?? {};
    if (assignment.slot === 'HERO_DESKTOP') entry.desktop = assignment;
    else entry.mobile = assignment;
    heroesByPosition.set(assignment.position, entry);
  }

  const heroes: HeroFormEntry[] = [...heroesByPosition.keys()]
    .sort((left, right) => left - right)
    .map((position) => {
      const entry = heroesByPosition.get(position);
      const source = entry?.desktop ?? entry?.mobile;
      return {
        position,
        desktopMediaId: entry?.desktop?.mediaId ?? null,
        mobileMediaId: entry?.mobile?.mediaId ?? null,
        alt: altFrom(source),
      };
    });

  // Editorial banners are ordered 1..N; positions are normalized so a gap in
  // the persisted rows can never produce an invalid payload.
  const banners: BannerFormEntry[] = assignments
    .filter((assignment) => assignment.slot === 'EDITORIAL_BANNER')
    .sort((left, right) => left.position - right.position)
    .map((assignment, index) => ({
      position: index + 1,
      mediaId: assignment.mediaId,
      refKey: assignment.refKey ?? '',
      alt: altFrom(assignment),
    }));

  const logo = assignments.find((assignment) => assignment.slot === 'LOGO');
  const ogImage = assignments.find((assignment) => assignment.slot === 'OG_IMAGE');

  const highlights: HighlightFormEntry[] = HIGHLIGHT_SLUGS.map((slug) => {
    const assignment = assignments.find(
      (item) => item.slot === 'HIGHLIGHT' && item.refKey === slug,
    );
    return {
      refKey: slug,
      mediaId: assignment?.mediaId ?? null,
      alt: altFrom(assignment),
    };
  });

  return {
    heroes,
    banners,
    logo: { mediaId: logo?.mediaId ?? null, alt: altFrom(logo) },
    ogImage: { mediaId: ogImage?.mediaId ?? null, alt: altFrom(ogImage) },
    highlights,
  };
}

/**
 * Builds the complete replacement payload. An empty hero is dropped; a hero
 * with only one side is rejected because the API enforces desktop/mobile pairs.
 */
export function buildAssignmentsPayload(state: HomeFormState): BuildResult {
  const assignments: AssignmentPayload[] = [];

  for (const hero of state.heroes) {
    if (hero.desktopMediaId === null && hero.mobileMediaId === null) continue;
    if (hero.desktopMediaId === null || hero.mobileMediaId === null) {
      return {
        ok: false,
        error: `La diapositiva ${hero.position} necesita imagen de escritorio y móvil.`,
      };
    }
    const alt = toNullAlt(hero.alt);
    assignments.push({
      mediaId: hero.desktopMediaId,
      slot: 'HERO_DESKTOP',
      position: hero.position,
      refKey: null,
      alt,
    });
    assignments.push({
      mediaId: hero.mobileMediaId,
      slot: 'HERO_MOBILE',
      position: hero.position,
      refKey: null,
      alt,
    });
  }

  for (const banner of state.banners) {
    if (banner.mediaId === null) continue;
    assignments.push({
      mediaId: banner.mediaId,
      slot: 'EDITORIAL_BANNER',
      position: banner.position,
      refKey: toNullRefKey(banner.refKey),
      alt: toNullAlt(banner.alt),
    });
  }

  if (state.logo.mediaId !== null) {
    assignments.push({
      mediaId: state.logo.mediaId,
      slot: 'LOGO',
      position: 0,
      refKey: null,
      alt: toNullAlt(state.logo.alt),
    });
  }

  if (state.ogImage.mediaId !== null) {
    assignments.push({
      mediaId: state.ogImage.mediaId,
      slot: 'OG_IMAGE',
      position: 0,
      refKey: null,
      alt: toNullAlt(state.ogImage.alt),
    });
  }

  state.highlights.forEach((highlight, index) => {
    if (highlight.mediaId === null) return;
    assignments.push({
      mediaId: highlight.mediaId,
      slot: 'HIGHLIGHT',
      position: index + 1,
      refKey: highlight.refKey,
      alt: toNullAlt(highlight.alt),
    });
  });

  return { ok: true, assignments };
}

/** Swaps two entries and reindexes positions from 1. */
export function moveEntry<T extends { position: number }>(
  entries: readonly T[],
  index: number,
  direction: -1 | 1,
): T[] {
  const target = index + direction;
  if (target < 0 || target >= entries.length) return [...entries];
  const next = [...entries];
  [next[index], next[target]] = [next[target], next[index]];
  return next.map((entry, position) => ({ ...entry, position: position + 1 }));
}

/** Swaps two hero entries and reindexes positions from 1. */
export function moveHero(
  heroes: readonly HeroFormEntry[],
  index: number,
  direction: -1 | 1,
): HeroFormEntry[] {
  return moveEntry(heroes, index, direction);
}

/** Swaps two editorial banners and reindexes positions from 1. */
export function moveBanner(
  banners: readonly BannerFormEntry[],
  index: number,
  direction: -1 | 1,
): BannerFormEntry[] {
  return moveEntry(banners, index, direction);
}

export function addHero(heroes: readonly HeroFormEntry[]): HeroFormEntry[] {
  const nextPosition = heroes.length + 1;
  return [
    ...heroes,
    {
      position: nextPosition,
      desktopMediaId: null,
      mobileMediaId: null,
      alt: '',
    },
  ];
}

export function removeHero(heroes: readonly HeroFormEntry[], index: number): HeroFormEntry[] {
  return heroes.filter((_, current) => current !== index).map((entry, position) => ({
    ...entry,
    position: position + 1,
  }));
}

export function addBanner(banners: readonly BannerFormEntry[]): BannerFormEntry[] {
  const nextPosition = banners.length + 1;
  return [
    ...banners,
    {
      position: nextPosition,
      mediaId: null,
      refKey: '',
      alt: '',
    },
  ];
}

export function removeBanner(
  banners: readonly BannerFormEntry[],
  index: number,
): BannerFormEntry[] {
  return banners.filter((_, current) => current !== index).map((entry, position) => ({
    ...entry,
    position: position + 1,
  }));
}
