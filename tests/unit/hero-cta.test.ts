import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HeroCopy } from '../../components/Hero';

type HeroFixture = {
  headline: string;
  body: string;
  primaryCta: { label: string; href: string };
};

const heroFixture: HeroFixture = {
  headline: 'Tu belleza, nuestra inspiración.',
  body: 'Descubre productos para cuidar tu piel y cabello con la calidad que mereces.',
  primaryCta: {
    label: 'Explorar catálogo completo',
    href: '#categories-title',
  },
};

describe('HeroCopy CTA alignment', () => {
  it('places the eyebrow and CTA in a full-width row outside the headline column', () => {
    const markup = renderToStaticMarkup(
      React.createElement(HeroCopy, {
        hero: heroFixture as Parameters<typeof HeroCopy>[0]['hero'],
      }),
    );

    // The responsive row must be a sibling that precedes the `md:max-w-3xl`
    // column: nesting it there would stop sm:justify-between from reaching the
    // right edge of the available content width.
    const rowOpenMatch = markup.match(
      /<div class="[^"]*sm:flex-row[^"]*sm:items-center[^"]*sm:justify-between[^"]*">/,
    );
    expect(rowOpenMatch).not.toBeNull();

    const rowOpen = rowOpenMatch?.[0] ?? '';
    const rowIndex = markup.indexOf(rowOpen);
    const columnIndex = markup.indexOf('md:max-w-3xl');
    expect(rowIndex).toBeGreaterThan(-1);
    expect(columnIndex).toBeGreaterThan(-1);
    expect(rowIndex).toBeLessThan(columnIndex);

    const rowCloseIndex = markup.indexOf('</div>', rowIndex);
    expect(rowCloseIndex).toBeLessThan(columnIndex);
    const rowMarkup = markup.slice(rowIndex, rowCloseIndex);
    expect(rowMarkup).not.toContain('md:max-w-3xl');
    expect(rowMarkup).not.toContain('<h1');
    expect(markup.slice(columnIndex)).toContain('<h1 id="hero-title"');

    const eyebrowIndex = rowMarkup.indexOf('Belleza y cuidado personal');
    const ctaIndex = rowMarkup.indexOf('Explorar catálogo completo');
    expect(eyebrowIndex).toBeGreaterThan(-1);
    expect(ctaIndex).toBeGreaterThan(-1);
    expect(eyebrowIndex).toBeLessThan(ctaIndex);

    const anchorMatches = markup.match(/<a\b/g) ?? [];
    expect(anchorMatches).toHaveLength(1);
    expect(markup).toContain('href="#categories-title"');
    expect(markup).toContain('>Explorar catálogo completo</a>');
    for (const className of [
      'bg-primary',
      'hover:bg-primary-hover',
      'shadow-soft',
      'shrink-0',
      'self-start',
      'sm:self-auto',
    ]) {
      expect(rowMarkup).toContain(className);
    }

    const h1Matches = markup.match(/<h1\b/g) ?? [];
    expect(h1Matches).toHaveLength(1);
    expect(markup).toContain('>Tu belleza, nuestra inspiración.</h1>');

    expect(markup).toContain('aria-hidden="true"');
  });
});
