// Shared home media fixture for the E2E specs (DD-MEDIA-01 §4.7.3).
//
// Single source of truth: the local hero manifest in `lib/hero-slides.ts`.
// The legacy specs hardcoded `5` slides plus `hero-1.png`/`hero-5.jpg`/
// `hero-6.jpg` and dot buttons that the app never rendered; this helper exists
// so the corrected specs derive the slide count and the real control names
// from the manifest instead of duplicating them.
//
// The deck is driven by the previous/next arrow buttons only (there is no
// playback toggle and no dot controls), so every spec navigates with
// `nextLabel`/`prevLabel`.

import { heroSlides, type HeroSlide } from '../../lib/hero-slides';

export type HomeMediaSlide = HeroSlide;

export const homeMediaFixture = {
  slides: heroSlides,
  slideCount: heroSlides.length,
  desktopSources: heroSlides.map((slide) => slide.src),
  mobileSources: heroSlides.map((slide) => slide.mobileSrc),
  prevLabel: 'Diapositiva anterior',
  nextLabel: 'Diapositiva siguiente',
} as const;
