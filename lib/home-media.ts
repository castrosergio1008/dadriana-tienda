// DD-MEDIA-01 section 4.7.1: storefront composition root for the Home images.
//
// The approved design names `loadHomeMedia()` as the single reader that decides
// between the local manifests and the `MediaAssignment` + `Media` rows. F1
// shipped the persistence/validation primitives (`lib/media-runtime.ts`,
// `lib/media-content.ts`) but not this storefront loader, so F2 introduces it
// here as the F2.5 wiring deliverable. It only composes F1 primitives: it never
// builds its own Prisma client, storage client or validation rules.
//
// Source resolution (section 4.7.1):
//   - `HOME_MEDIA_SOURCE` (default `local`) is the env default.
//   - `AppConfig.home_media_source` overrides it without a redeploy.
//   - `db` reads the assignments; any failure (DB absent/unreachable, empty
//     library before the F3 backfill) degrades to `local` with a PII-free log.
//
// The local result is byte-for-byte the pre-F2 Home: same manifests, same paths
// and same alt text, so `HOME_MEDIA_SOURCE=local` renders exactly as before.

import 'server-only';

import { cache } from 'react';

import { heroSlides } from './hero-slides';
import {
  toHomeAssignmentDto,
  type HomeAssignmentDto,
} from './media-content';
import { getMediaRuntime } from './media-runtime';
import { PROTOTYPE_HIGHLIGHTS } from './prototype-highlights';

export type HomeMediaSource = 'local' | 'db';

export type HomeMediaHero = {
  id: string;
  src: string;
  mobileSrc: string;
  alt: string;
};

export type HomeMediaHighlight = {
  slug: string;
  name: string;
  brand: string;
  image: string;
  alt: string;
};

export type HomeMediaLogo = {
  url: string;
  alt: string | null;
};

export type HomeMediaBanner = {
  /** Deterministic id derived from the ordered position. */
  id: string;
  position: number;
  refKey: string | null;
  src: string;
  alt: string;
  width: number;
  height: number;
};

export type HomeMediaOgImage = {
  url: string;
  alt: string;
  width: number;
  height: number;
};

export type HomeMedia = {
  source: HomeMediaSource;
  logo: HomeMediaLogo;
  ogImage: HomeMediaOgImage;
  heroes: readonly HomeMediaHero[];
  highlights: readonly HomeMediaHighlight[];
  /** Editorial banners (empty in `local` mode: the approved static copy). */
  banners: readonly HomeMediaBanner[];
};

/** Kept identical to the pre-F2 root layout copy. */
export const DEFAULT_OG_IMAGE_ALT =
  "D'Adriana Tienda: composición tipográfica con el texto «Belleza para tu piel y tu cabello» sobre fondo crema";

const LOCAL_LOGO: HomeMediaLogo = { url: '/brand/logo.png', alt: null };

const LOCAL_OG_IMAGE: HomeMediaOgImage = {
  url: '/brand/og-image.png',
  alt: DEFAULT_OG_IMAGE_ALT,
  width: 1200,
  height: 630,
};

const LOCAL_HEROES: readonly HomeMediaHero[] = heroSlides.map((slide) => ({
  id: slide.id,
  src: slide.src,
  mobileSrc: slide.mobileSrc,
  alt: slide.alt,
}));

const LOCAL_HIGHLIGHTS: readonly HomeMediaHighlight[] = PROTOTYPE_HIGHLIGHTS.map(
  (highlight) => ({
    slug: highlight.slug,
    name: highlight.name,
    brand: highlight.brand,
    image: highlight.image,
    // DD-MEDIA-01 section 4.6.2: without an admin alt the product name is the
    // accessible description (matches the approved HOME-E2E-24 contract).
    alt: highlight.name,
  }),
);

function localMedia(): HomeMedia {
  return {
    source: 'local',
    logo: LOCAL_LOGO,
    ogImage: LOCAL_OG_IMAGE,
    heroes: LOCAL_HEROES,
    highlights: LOCAL_HIGHLIGHTS,
    // The approved local composition has no banner image: EditorialBanner
    // keeps its static slogan + CTA until the admin assigns one.
    banners: [],
  };
}

/**
 * The approved local media without any database read. Root metadata uses it
 * when the env source is not `db` so static routes and the build never touch
 * Postgres (DD-MEDIA-01 section 4.7.1).
 */
export function getLocalHomeMedia(): HomeMedia {
  return localMedia();
}

function safeErrorType(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)
    ? error.name
    : 'UnknownError';
}

/** Structured, PII-free degradation log. Never log error messages. */
function logDegradation(event: string, requestId: string, errorType?: string): void {
  console.warn(
    JSON.stringify({
      component: 'loadHomeMedia',
      event,
      requestId,
      ...(errorType === undefined ? {} : { errorType }),
    }),
  );
}

/** Env default: anything other than `db` is `local` (fail-safe rollback). */
function envSource(): HomeMediaSource {
  return process.env.HOME_MEDIA_SOURCE === 'db' ? 'db' : 'local';
}

/**
 * Reads the `AppConfig.home_media_source` override. Returns null when the
 * database is not configured or the row is absent/invalid: the env default then
 * applies. A read failure is logged and also yields null.
 */
async function readConfiguredSource(requestId: string): Promise<HomeMediaSource | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    const row = await getMediaRuntime().prisma.appConfig.findUnique({
      where: { key: 'home_media_source' },
      select: { value: true },
    });
    const value: unknown = row?.value;
    if (value === 'db' || value === 'local') return value;
    return null;
  } catch (error) {
    logDegradation('home_media_source_read_failed', requestId, safeErrorType(error));
    return null;
  }
}

/** Reads every HOME assignment with its media row, mapped to the public DTO. */
async function readDbAssignments(): Promise<HomeAssignmentDto[]> {
  const rows = await getMediaRuntime().prisma.mediaAssignment.findMany({
    where: { scope: 'HOME' },
    include: { media: true },
    orderBy: [{ slot: 'asc' }, { position: 'asc' }],
  });
  return rows.map((row) =>
    toHomeAssignmentDto({
      mediaId: row.mediaId,
      slot: row.slot,
      position: row.position,
      refKey: row.refKey,
      alt: row.alt,
      media: {
        url: row.media.url,
        mimeType: row.media.mimeType,
        width: row.media.width,
        height: row.media.height,
        bytes: row.media.bytes,
        alt: row.media.alt,
      },
    }),
  );
}

function heroId(position: number): string {
  return `slide-${String(position).padStart(2, '0')}`;
}

function bannerId(position: number): string {
  return `banner-${String(position).padStart(2, '0')}`;
}

/** Builds the Home media from the assignment rows. `effectiveAlt` wins. */
function buildDbMedia(assignments: readonly HomeAssignmentDto[]): HomeMedia {
  const heroesByPosition = new Map<
    number,
    { desktop?: HomeAssignmentDto; mobile?: HomeAssignmentDto }
  >();
  for (const assignment of assignments) {
    if (assignment.slot !== 'HERO_DESKTOP' && assignment.slot !== 'HERO_MOBILE') continue;
    const entry = heroesByPosition.get(assignment.position) ?? {};
    if (assignment.slot === 'HERO_DESKTOP') entry.desktop = assignment;
    else entry.mobile = assignment;
    heroesByPosition.set(assignment.position, entry);
  }

  const heroes: HomeMediaHero[] = [];
  for (const position of [...heroesByPosition.keys()].sort((left, right) => left - right)) {
    const entry = heroesByPosition.get(position);
    if (entry === undefined || entry.desktop === undefined || entry.mobile === undefined) {
      // The API enforces paired heroes; an incomplete pair is skipped rather
      // than rendered half-empty.
      continue;
    }
    heroes.push({
      id: heroId(position),
      src: entry.desktop.url,
      mobileSrc: entry.mobile.url,
      alt: entry.desktop.effectiveAlt ?? entry.mobile.effectiveAlt ?? '',
    });
  }

  const logo = assignments.find((assignment) => assignment.slot === 'LOGO');
  const ogImage = assignments.find((assignment) => assignment.slot === 'OG_IMAGE');

  // Editorial banners keep their admin-defined order. An empty `alt` falls
  // back to the approved slogan at render time, never to a missing image.
  const banners: HomeMediaBanner[] = assignments
    .filter((assignment) => assignment.slot === 'EDITORIAL_BANNER')
    .sort((left, right) => left.position - right.position)
    .map((assignment) => ({
      id: bannerId(assignment.position),
      position: assignment.position,
      refKey: assignment.refKey,
      src: assignment.url,
      alt: assignment.effectiveAlt ?? '',
      width: assignment.width,
      height: assignment.height,
    }));

  const highlights: HomeMediaHighlight[] = PROTOTYPE_HIGHLIGHTS.map((highlight) => {
    const assignment = assignments.find(
      (item) => item.slot === 'HIGHLIGHT' && item.refKey === highlight.slug,
    );
    return {
      slug: highlight.slug,
      name: highlight.name,
      brand: highlight.brand,
      image: assignment?.url ?? highlight.image,
      alt: assignment?.effectiveAlt ?? highlight.name,
    };
  });

  return {
    source: 'db',
    logo: logo
      ? { url: logo.url, alt: logo.effectiveAlt }
      : LOCAL_LOGO,
    ogImage: ogImage
      ? {
          // Absolute by contract: scrapers read the OG URL outside next/image.
          url: ogImage.url,
          alt: ogImage.effectiveAlt ?? LOCAL_OG_IMAGE.alt,
          width: ogImage.width,
          height: ogImage.height,
        }
      : LOCAL_OG_IMAGE,
    heroes,
    highlights,
    banners,
  };
}

/**
 * Resolves the Home media from the active source. Never throws: the storefront
 * must keep rendering the approved local content when the database is absent.
 */
export async function loadHomeMedia(): Promise<HomeMedia> {
  const requestId = crypto.randomUUID();
  const configured = await readConfiguredSource(requestId);
  const source: HomeMediaSource = configured ?? envSource();

  if (source === 'local') return localMedia();

  try {
    const assignments = await readDbAssignments();
    if (assignments.length === 0) {
      // `db` selected but the F3 backfill has not run yet: keep the Home stable.
      logDegradation('home_media_db_empty', requestId);
      return localMedia();
    }
    const media = buildDbMedia(assignments);
    if (media.heroes.length === 0) {
      // `db` selected but no position has both a desktop and a mobile hero
      // (half-finished assignments): a slider with no slides is worse than
      // the approved local content, so degrade with a structured log.
      logDegradation('home_media_db_no_valid_heroes', requestId);
      return localMedia();
    }
    return media;
  } catch (error) {
    logDegradation('home_media_db_failed', requestId, safeErrorType(error));
    return localMedia();
  }
}

/**
 * Per-request memoized loader. The root layout (OG metadata) and the Home page
 * both need the same media; `cache` keeps that to one database read per request.
 */
export const getHomeMedia = cache(loadHomeMedia);
